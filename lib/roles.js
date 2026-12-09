/*
 * Transparent, explainable CS2 role estimates.
 *
 * FACEIT does not publish a tactical role. Extended FACEIT statistics (opening
 * duels, sniper share, flashes/utility and clutches) are therefore used when
 * available, with a clearly lower-confidence fallback to basic recent stats.
 * Proficiency is a 0-100 heuristic; its percentile is calculated against a
 * cross-lobby sample of players in the same current-Elo band, never against
 * only the ten players in the current lobby.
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
    awp: { label: "Снайпер", short: "AWP" },
    support: { label: "Поддержка", short: "SUP" },
    clutch: { label: "Клатчер", short: "CLT" },
    flex: { label: "Флекс", short: "FLEX" }
  });
  const ROLE_KEYS = Object.freeze(["entry", "awp", "support", "clutch"]);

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

  function weighted(values, minAvailable = 1) {
    const available = values.filter((item) => item.value !== null && Number.isFinite(item.value));
    if (available.length < minAvailable) return null;
    const weight = available.reduce((sum, item) => sum + item.weight, 0);
    return available.reduce((sum, item) => sum + item.value * item.weight, 0) / weight;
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

  function notReady(elo, reason) {
    return {
      ready: false,
      role: "flex",
      roleLabel: ROLE_META.flex.label,
      roleShort: ROLE_META.flex.short,
      roleLevel: null,
      roleScores: {},
      roleFit: {},
      performanceIndex: null,
      confidence: 0,
      elo: num(elo),
      reason
    };
  }

  function analyze(input = {}) {
    const summary = input.summary || {};
    const lifetime = input.lifetime || {};
    const recentMatches = num(summary.matches) || 0;
    const lifetimeMatches = num(lifetime.matches) || 0;
    const style = (key) => {
      const longTerm = num(lifetime[key]);
      return longTerm !== null ? longTerm : num(summary[key]);
    };
    const metrics = {
      kd: style("kd"),
      kr: style("kr"),
      adr: style("adr"),
      hs: style("hs"),
      winRate: style("winRate"),
      rating: num(input.rating),
      assists: style("avgAssists"),
      entryRate: style("entryRate"),
      entrySuccessRate: style("entrySuccessRate"),
      sniperKillRate: style("sniperKillRate"),
      flashSuccessRate: style("flashSuccessRate"),
      utilityDamagePerRound: style("utilityDamagePerRound"),
      oneVOneWinRate: style("oneVOneWinRate"),
      oneVTwoWinRate: style("oneVTwoWinRate")
    };
    const available = Object.values(metrics).filter((value) => value !== null);
    if ((recentMatches < 5 && lifetimeMatches < 20) || available.length < 3) {
      return notReady(input.elo, "Нужно хотя бы 5 недавних матчей (или 20 за всё время) и 3 показателя.");
    }

    const extendedKeys = [
      "entryRate", "entrySuccessRate", "sniperKillRate", "flashSuccessRate",
      "utilityDamagePerRound", "oneVOneWinRate", "oneVTwoWinRate"
    ];
    const extendedCount = extendedKeys.filter((key) => metrics[key] !== null).length;
    const extended = extendedCount >= 2;

    const fallbackScores = {
      entry: weighted([
        { value: norm(metrics.kr, 0.45, 0.95), weight: 0.4 },
        { value: norm(metrics.adr, 55, 105), weight: 0.35 },
        { value: norm(metrics.kd, 0.7, 1.5), weight: 0.25 }
      ]),
      awp: weighted([
        { value: norm(metrics.hs, 30, 65), weight: 0.35 },
        { value: norm(metrics.kd, 0.75, 1.55), weight: 0.35 },
        { value: norm(metrics.rating, 0.8, 1.4), weight: 0.3 }
      ]),
      support: weighted([
        { value: norm(metrics.rating, 0.8, 1.35), weight: 0.4 },
        { value: norm(metrics.winRate, 40, 65), weight: 0.3 },
        { value: norm(metrics.hs, 35, 60), weight: 0.3 }
      ]),
      clutch: weighted([
        { value: norm(metrics.kd, 0.75, 1.5), weight: 0.4 },
        { value: norm(metrics.rating, 0.8, 1.4), weight: 0.35 },
        { value: norm(metrics.winRate, 40, 65), weight: 0.25 }
      ])
    };
    const extendedScores = {
      entry: weighted([
        { value: norm(metrics.entrySuccessRate, 35, 65), weight: 0.45 },
        { value: norm(metrics.entryRate, 5, 25), weight: 0.2 },
        { value: norm(metrics.adr, 55, 105), weight: 0.2 },
        { value: norm(metrics.rating, 0.8, 1.4), weight: 0.15 }
      ], 2),
      awp: weighted([
        { value: norm(metrics.sniperKillRate, 2, 20), weight: 0.45 },
        { value: norm(metrics.kd, 0.75, 1.55), weight: 0.25 },
        { value: norm(metrics.rating, 0.8, 1.4), weight: 0.2 },
        { value: norm(metrics.hs, 30, 60), weight: 0.1 }
      ], 2),
      support: weighted([
        { value: norm(metrics.flashSuccessRate, 30, 60), weight: 0.35 },
        { value: norm(metrics.utilityDamagePerRound, 1, 8), weight: 0.3 },
        { value: norm(metrics.assists, 2, 7), weight: 0.25 },
        { value: norm(metrics.rating, 0.8, 1.4), weight: 0.1 }
      ], 2),
      clutch: weighted([
        { value: norm(metrics.oneVOneWinRate, 20, 50), weight: 0.45 },
        { value: norm(metrics.oneVTwoWinRate, 5, 35), weight: 0.35 },
        { value: norm(metrics.rating, 0.8, 1.4), weight: 0.2 }
      ])
    };
    const roleScores = {};
    for (const role of ROLE_KEYS) {
      const score = extended ? (extendedScores[role] ?? fallbackScores[role]) : fallbackScores[role];
      roleScores[role] = score === null ? null : Math.round(score * 100);
    }

    // Fit answers "what does this player usually do?" Proficiency above
    // answers "how well do they do it?". Keeping them separate prevents a
    // low-volume support from being called bad merely for having few kills.
    const roleFit = {
      entry: weighted([
        { value: norm(metrics.entryRate, 5, 25), weight: 0.45 },
        { value: norm(metrics.entrySuccessRate, 35, 65), weight: 0.35 },
        { value: norm(metrics.kr, 0.55, 0.9), weight: 0.2 }
      ], 2) ?? fallbackScores.entry,
      awp: weighted([
        { value: norm(metrics.sniperKillRate, 2, 20), weight: 0.7 },
        { value: norm(metrics.kd, 0.75, 1.55), weight: 0.2 },
        { value: norm(metrics.hs, 30, 60), weight: 0.1 }
      ], 2) ?? fallbackScores.awp,
      support: weighted([
        { value: norm(metrics.flashSuccessRate, 30, 60), weight: 0.35 },
        { value: norm(metrics.utilityDamagePerRound, 1, 8), weight: 0.3 },
        { value: norm(metrics.assists, 2, 7), weight: 0.2 },
        { value: metrics.entryRate === null ? null : 1 - norm(metrics.entryRate, 5, 25), weight: 0.15 }
      ], 2) ?? fallbackScores.support,
      clutch: weighted([
        { value: norm(metrics.oneVOneWinRate, 20, 50), weight: 0.5 },
        { value: norm(metrics.oneVTwoWinRate, 5, 35), weight: 0.35 },
        { value: norm(metrics.kd, 0.75, 1.5), weight: 0.15 }
      ], 2) ?? fallbackScores.clutch
    };
    const ranked = Object.entries(roleFit)
      .filter(([, score]) => score !== null)
      .sort((a, b) => b[1] - a[1]);
    if (ranked.length < 2) return notReady(input.elo, "Недостаточно показателей для роли.");

    const separation = ranked[0][1] - ranked[1][1];
    const role = separation < 0.035 ? "flex" : ranked[0][0];
    const sample = Math.max(recentMatches, Math.min(lifetimeMatches, 100));
    const confidence = Math.round(clamp(
      (extended ? 52 : 30) + Math.min(22, sample / 5) + separation * 120,
      extended ? 40 : 30,
      extended ? 95 : 62
    ));
    const primaryScore = role === "flex" ? average(ROLE_KEYS.map((key) => roleScores[key])) : roleScores[role];
    const roleLevel = round((primaryScore || 0) / 10, 1);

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
      roleScores,
      roleFit: Object.fromEntries(Object.entries(roleFit).map(([key, value]) => [key, round(value, 3)])),
      performanceIndex,
      confidence,
      elo: num(input.elo),
      sample: { recent: recentMatches, lifetime: lifetimeMatches },
      extended,
      separation: round(separation, 3),
      metrics: Object.fromEntries(Object.entries(metrics).map(([key, value]) => [key, round(value, 2)])),
      reason: extended
        ? "Оценка по opening duels, sniper kill rate, flashes/utility, assists и clutches."
        : "Расширенные метрики FACEIT недоступны: роль оценена по K/D, K/R, ADR, HS%, Win Rate и Rating с низкой уверенностью."
    };
  }

  function emptyComparison() {
    return {
      sample: 0,
      range: 150,
      above: null,
      percentile: null,
      label: "Elo-сравнение недоступно",
      roleComparisons: {},
      quality: "none"
    };
  }

  function compareToEloPeers(analysis, peers = [], options = {}) {
    if (!analysis?.ready) return emptyComparison();
    const elo = num(analysis.elo);
    if (elo === null) return emptyComparison();
    const ranges = Array.isArray(options.ranges) && options.ranges.length ? options.ranges : [150, 250, 400];
    const minSample = Math.max(3, Number(options.minSample) || 5);
    let range = ranges[0];
    let comparable = [];
    for (const candidate of ranges) {
      const width = Math.max(50, Number(candidate) || 150);
      comparable = (Array.isArray(peers) ? peers : []).filter((peer) => {
        const peerElo = num(peer?.elo);
        return peer?.analysis?.ready && peerElo !== null && Math.abs(peerElo - elo) <= width;
      });
      range = width;
      if (comparable.length >= minSample) break;
    }
    if (comparable.length < minSample) return { ...emptyComparison(), sample: comparable.length, range };

    const roleComparisons = {};
    for (const role of ROLE_KEYS) {
      const subjectScore = num(analysis.roleScores?.[role]);
      const values = comparable
        .map((peer) => num(peer.analysis.roleScores?.[role]))
        .filter((value) => value !== null);
      if (subjectScore === null || values.length < 3) continue;
      const less = values.filter((value) => value < subjectScore).length;
      const equal = values.filter((value) => value === subjectScore).length;
      const percentile = Math.round(((less + equal * 0.5) / values.length) * 100);
      const sorted = [...values].sort((a, b) => a - b);
      const middle = Math.floor(sorted.length / 2);
      const median = sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
      roleComparisons[role] = {
        sample: values.length,
        above: values.filter((value) => value > subjectScore).length,
        percentile,
        median: round(median, 0),
        average: round(average(values), 0),
        label: `топ ${Math.max(1, 100 - percentile)}%`
      };
    }
    const primary = roleComparisons[analysis.role];
    return {
      sample: comparable.length,
      range,
      above: primary?.above ?? null,
      percentile: primary?.percentile ?? null,
      median: primary?.median ?? null,
      label: primary ? `${primary.label} • n=${primary.sample}` : "мало сравнений",
      roleComparisons,
      quality: comparable.length >= 20 ? "good" : comparable.length >= 8 ? "ok" : "low",
      source: options.source || "cross-lobby"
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
      `Уровень роли: ${analysis.roleLevel}/10 (${analysis.roleScores?.[analysis.role] ?? "—"}/100), уверенность ${analysis.confidence}%.`,
      analysis.reason
    ];
    if (comparison?.sample >= 5) {
      parts.push(`Сравнение с межлоббиной выборкой FACEIT: ±${comparison.range} Elo, ${comparison.sample} игроков; не только текущее лобби.`);
      const role = comparison.roleComparisons?.[analysis.role];
      if (role) parts.push(`По основной роли: ${role.label}, медиана ${role.median}/100.`);
    } else if (comparison?.sample) {
      parts.push(`В выборке пока только ${comparison.sample} игроков нужного Elo — процент не показан.`);
    }
    parts.push("Это эвристика, а не точная игровая роль или оценка FACEIT.");
    return parts.join(" ");
  }

  return {
    ROLE_META,
    ROLE_KEYS,
    analyze,
    compareToEloPeers,
    isStrong,
    hiddenPoolCandidate,
    detectHiddenPool,
    daysSince,
    tooltip
  };
});
