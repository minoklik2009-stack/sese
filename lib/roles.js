/*
 * Transparent lobby role/strength heuristics.
 * FACEIT does not expose a player's tactical role, so every result is labelled
 * as an estimate. Comparisons are lobby-local and Elo-banded, never global.
 */
(function (root, factory) {
  "use strict";
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.FaceitLobbyRoles = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const ROLE_META = Object.freeze({
    entry: { label: "Энтри", short: "ENT" },
    awp: { label: "AWP", short: "AWP" },
    support: { label: "Поддержка", short: "SUP" },
    lurker: { label: "Люркер", short: "LUR" },
    flex: { label: "Флекс", short: "FLEX" }
  });

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function num(value) {
    if (typeof value === "number") return Number.isFinite(value) ? value : null;
    if (typeof value !== "string" || !value.trim()) return null;
    const parsed = Number(value.trim().replace(",", "."));
    return Number.isFinite(parsed) ? parsed : null;
  }

  function norm(value, min, max) {
    const n = num(value);
    if (n === null) return null;
    return clamp((n - min) / (max - min), 0, 1);
  }

  function average(values) {
    const nums = values.filter((value) => value !== null && Number.isFinite(value));
    return nums.length ? nums.reduce((sum, value) => sum + value, 0) / nums.length : null;
  }

  function round(value, digits = 1) {
    const n = num(value);
    if (n === null) return null;
    const factor = 10 ** digits;
    return Math.round(n * factor) / factor;
  }

  function expectedForElo(elo) {
    const t = clamp((num(elo) || 1000) / 3000, 0, 1);
    return {
      kd: 0.65 + 0.75 * t,
      adr: 50 + 50 * t,
      rating: 0.75 + 0.5 * t
    };
  }

  function analyze(input = {}) {
    const summary = input.summary || {};
    const metrics = {
      kd: num(summary.kd),
      kr: num(summary.kr),
      adr: num(summary.adr),
      hs: num(summary.hs),
      winRate: num(summary.winRate),
      rating: num(input.rating)
    };
    const available = Object.values(metrics).filter((value) => value !== null);
    const recentMatches = num(summary.matches) || 0;
    if (recentMatches < 5 || available.length < 3) {
      return {
        ready: false,
        role: "flex",
        roleLabel: ROLE_META.flex.label,
        roleShort: ROLE_META.flex.short,
        roleLevel: null,
        performanceIndex: null,
        confidence: 0,
        elo: num(input.elo),
        reason: "Нужно хотя бы 5 матчей и 3 показателя."
      };
    }

    const roleScores = {
      entry: average([
        norm(metrics.kr, 0.45, 0.95),
        norm(metrics.adr, 55, 105),
        norm(metrics.kd, 0.7, 1.5)
      ]),
      awp: average([
        norm(metrics.hs, 30, 65),
        norm(metrics.kd, 0.75, 1.55),
        norm(metrics.rating, 0.8, 1.4)
      ]),
      support: average([
        norm(metrics.rating, 0.8, 1.35),
        norm(metrics.winRate, 40, 65),
        norm(metrics.hs, 35, 60)
      ]),
      lurker: average([
        norm(metrics.kd, 0.75, 1.5),
        norm(metrics.winRate, 40, 65),
        norm(metrics.hs, 30, 60)
      ])
    };
    const ranked = Object.entries(roleScores)
      .filter(([, score]) => score !== null)
      .sort((a, b) => b[1] - a[1]);
    if (ranked.length < 2) {
      return {
        ready: false,
        role: "flex",
        roleLabel: ROLE_META.flex.label,
        roleShort: ROLE_META.flex.short,
        roleLevel: null,
        performanceIndex: null,
        confidence: 0,
        elo: num(input.elo),
        reason: "Недостаточно показателей для роли."
      };
    }

    const separation = ranked[0][1] - ranked[1][1];
    const role = separation < 0.035 ? "flex" : ranked[0][0];
    const confidence = Math.round(clamp(
      (available.length >= 4 ? 48 : 34) + separation * 170,
      30,
      96
    ));

    const impact = average([
      norm(metrics.kd, 0.6, 1.6),
      norm(metrics.adr, 50, 110),
      norm(metrics.rating, 0.7, 1.5),
      norm(metrics.kr, 0.5, 1.0)
    ]);
    const roleLevel = round((impact || 0) * 10, 1);

    const expected = expectedForElo(input.elo);
    const ratios = [
      metrics.kd === null ? null : metrics.kd / expected.kd,
      metrics.adr === null ? null : metrics.adr / expected.adr,
      metrics.rating === null ? null : metrics.rating / expected.rating
    ].filter((value) => value !== null).map((value) => clamp(value, 0.4, 1.8));
    const performanceIndex = round(average(ratios), 2);

    return {
      ready: true,
      role,
      roleLabel: ROLE_META[role].label,
      roleShort: ROLE_META[role].short,
      roleLevel,
      performanceIndex,
      confidence,
      elo: num(input.elo),
      separation: round(separation, 3),
      reason: "Оценка по K/D, K/R, ADR, HS%, Win Rate и FACEIT Rating."
    };
  }

  function compareToPeers(analysis, peers = [], eloRange = 150) {
    const empty = { sample: 0, above: null, percentile: null, label: "Мало сравнений" };
    if (!analysis?.ready || analysis.role === "flex") return empty;
    const comparable = peers.filter((peer) => peer?.analysis?.ready
      && peer.analysis.role === analysis.role
      && Math.abs((num(peer.elo) || 0) - (num(analysis.elo) || 0)) <= eloRange);
    if (comparable.length < 2) return { ...empty, sample: comparable.length };
    const above = comparable.filter((peer) => (peer.analysis.roleLevel || 0) < analysis.roleLevel).length;
    const percentile = Math.round((above / comparable.length) * 100);
    return {
      sample: comparable.length,
      above,
      percentile,
      label: `выше ${above} из ${comparable.length}`
    };
  }

  function isStrong(input = {}) {
    const elo = num(input.elo) || 0;
    const analysis = input.analysis;
    const comparison = input.comparison;
    if (elo >= 2600) return true;
    if (input.summary?.matches >= 10 && analysis?.performanceIndex >= 1.25) return true;
    return !!(comparison?.percentile >= 75 && analysis?.roleLevel >= 7.5);
  }

  function daysSince(value) {
    if (!value) return null;
    let timestamp;
    if (typeof value === "number") timestamp = value > 1e12 ? value : value > 1e9 ? value * 1000 : value;
    else timestamp = Date.parse(String(value));
    if (!Number.isFinite(timestamp)) return null;
    return Math.max(0, Math.floor((Date.now() - timestamp) / 86400000));
  }

  function hiddenPoolCandidate(input = {}) {
    const lifetimeMatches = num(input.lifetimeMatches);
    const summary = input.summary || {};
    const recentMatches = num(summary.matches) || 0;
    const elo = num(input.elo) || 0;
    const kd = num(summary.kd);
    const adr = num(summary.adr);
    const rating = num(input.rating);
    const performanceIndex = num(input.analysis?.performanceIndex);
    if (lifetimeMatches === null || lifetimeMatches < 0 || recentMatches < 10 || elo < 1500 || lifetimeMatches > 350) return false;

    const strongStats = kd !== null && kd >= 1.2
      && adr !== null && adr >= 82
      && (rating === null || rating >= 1.12);
    return (elo >= 1800 && strongStats)
      || (elo >= 2200 && performanceIndex !== null && performanceIndex >= 1.3);
  }

  function detectHiddenPool(input = {}) {
    if (!hiddenPoolCandidate(input)) return null;
    const ageDays = daysSince(input.activatedAt);
    if (ageDays === null) return null;
    const lifetimeMatches = num(input.lifetimeMatches);
    const summary = input.summary || {};
    const elo = num(input.elo) || 0;
    const kd = num(summary.kd);
    const adr = num(summary.adr);
    const signals = [
      `аккаунту ${ageDays} дн.`,
      `${lifetimeMatches} матчей за всё время`,
      `K/D ${kd === null ? "—" : kd.toFixed(2)}`,
      `ADR ${adr === null ? "—" : adr.toFixed(1)}`
    ];

    if (ageDays <= 120 && lifetimeMatches <= 200 && elo >= 1800) {
      return { level: "high", label: "HIDDEN POOL?", signals };
    }
    if (ageDays <= 210 && lifetimeMatches <= 350 && elo >= 2200) {
      return { level: "medium", label: "HIDDEN POOL?", signals };
    }
    return null;
  }

  function tooltip(analysis, comparison) {
    if (!analysis?.ready) return analysis?.reason || "Недостаточно данных.";
    const parts = [
      `Роль по статистике: ${analysis.roleLabel}.`,
      `Уровень роли: ${analysis.roleLevel}/10, уверенность ${analysis.confidence}%.`,
      analysis.reason
    ];
    if (comparison?.sample >= 2) {
      parts.push(`Сравнение только внутри лобби: игроки той же роли ±150 Elo.`);
    }
    parts.push("Это эвристика, а не точная игровая роль.");
    return parts.join(" ");
  }

  return {
    ROLE_META,
    analyze,
    compareToPeers,
    isStrong,
    hiddenPoolCandidate,
    detectHiddenPool,
    daysSince,
    tooltip
  };
});
