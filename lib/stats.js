/*
 * Pure FACEIT payload parsers and recent-window aggregation.
 * The web API uses compact field ids (i6 kills, i8 deaths, i10 win,
 * i12 rounds, i13 headshots, c10 ADR). FACEIT's stats/mapping endpoint is
 * used for extended fields when it is available; named fields remain a
 * fallback so a mapping failure never removes the core statistics.
 */
(function (root, factory) {
  "use strict";
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.FaceitLobbyStats = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const compactLabels = Object.create(null);
  const DAY_MS = 24 * 60 * 60 * 1000;

  function toNumber(value) {
    if (typeof value === "number") return Number.isFinite(value) ? value : null;
    if (typeof value !== "string" || !value.trim()) return null;
    const normalized = value.trim().replace(",", ".");
    const n = Number(normalized);
    return Number.isFinite(n) ? n : null;
  }

  function round(value, digits) {
    if (value === null || value === undefined || !Number.isFinite(Number(value))) return null;
    const factor = 10 ** digits;
    return Math.round(Number(value) * factor) / factor;
  }

  function average(values) {
    const nums = values.map(toNumber).filter((value) => value !== null);
    if (!nums.length) return null;
    return nums.reduce((sum, value) => sum + value, 0) / nums.length;
  }

  function labelKey(value) {
    return String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
  }

  function configureMapping(payload) {
    const found = new Map();
    const visit = (value) => {
      if (!value || typeof value !== "object") return;
      for (const [key, item] of Object.entries(value)) {
        if (/^[ic]\d+$/.test(key) && typeof item === "string" && item.trim()) {
          found.set(key, item.trim());
        } else if (item && typeof item === "object") {
          visit(item);
        }
      }
    };
    visit(payload);
    for (const [code, label] of found) compactLabels[code] = label;
    return found.size;
  }

  function namedValue(raw, label) {
    if (!raw || typeof raw !== "object") return undefined;
    if (raw[label] !== undefined) return raw[label];
    const wanted = labelKey(label);
    for (const [key, value] of Object.entries(raw)) {
      if (labelKey(key) === wanted) return value;
    }
    return undefined;
  }

  function field(raw, label, fallbackCode) {
    const named = namedValue(raw, label);
    if (named !== undefined) return named;
    if (fallbackCode && raw?.[fallbackCode] !== undefined) return raw[fallbackCode];
    if (raw && typeof raw === "object") {
      const wanted = labelKey(label);
      for (const [code, mappedLabel] of Object.entries(compactLabels)) {
        if (labelKey(mappedLabel) === wanted && raw[code] !== undefined) return raw[code];
      }
    }
    return undefined;
  }

  // FACEIT's extended rates are fractions (0.53), while HS% is already a
  // percentage (53). A value in [0,1] is therefore converted for role rates.
  function percent(value) {
    const n = toNumber(value);
    if (n === null) return null;
    return n >= 0 && n <= 1 ? n * 100 : n;
  }

  function timestamp(value) {
    const n = toNumber(value);
    if (n !== null) {
      if (n > 1e12) return n;
      if (n > 1e9) return n * 1000;
      return null;
    }
    if (typeof value !== "string" || !value.trim()) return null;
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }

  function isFiveVFive(item) {
    if (!item || typeof item !== "object") return false;
    const mode = item.gameMode ?? item.game_mode ?? item.mode ?? field(item, "Game Mode");
    if (mode === null || mode === undefined || mode === "") return true;
    const normalized = String(mode).toLowerCase().replace(/\s+/g, "");
    return normalized.includes("5v5");
  }

  function parseWin(item) {
    const raw = item?.i10 ?? item?.result ?? item?.Result ?? field(item, "Result");
    if (raw === 1 || raw === "1" || raw === true || raw === "true") return true;
    if (raw === 0 || raw === "0" || raw === false || raw === "false") return false;
    if (item?.i2 !== undefined && item?.teamId !== undefined && String(item.i2) === String(item.teamId)) return true;
    if (item?.i2 !== undefined && item?.teamId !== undefined) return false;
    return null;
  }

  function parseHistoryItem(raw) {
    if (!raw || typeof raw !== "object") return null;
    const kills = toNumber(raw.i6 ?? raw.Kills ?? field(raw, "Kills", "i6"));
    const deaths = toNumber(raw.i8 ?? raw.Deaths ?? field(raw, "Deaths", "i8"));
    const rounds = toNumber(raw.i12 ?? raw.Rounds ?? field(raw, "Rounds", "i12"));
    const headshots = toNumber(raw.i13 ?? raw.Headshots ?? field(raw, "Headshots", "i13"));
    const adr = toNumber(raw.c10 ?? raw.ADR ?? field(raw, "ADR", "c10"));
    const kd = toNumber(raw.c2 ?? raw["K/D Ratio"] ?? field(raw, "K/D Ratio", "c2"));
    const kr = toNumber(raw.c3 ?? raw["K/R Ratio"] ?? field(raw, "K/R Ratio", "c3"));
    const hs = toNumber(raw.c4 ?? raw["Headshots %"] ?? field(raw, "Headshots %", "c4"));
    const elo = toNumber(raw.elo ?? raw.Elo ?? field(raw, "Elo"));
    const date = timestamp(raw.date ?? raw["Match Finished At"] ?? field(raw, "Match Finished At"));
    const map = typeof raw.i1 === "string" ? raw.i1 : typeof raw.Map === "string" ? raw.Map : field(raw, "Map", "i1");
    const gameMode = raw.gameMode ?? raw.game_mode ?? raw["Game Mode"] ?? field(raw, "Game Mode") ?? null;
    const matchId = raw.matchId ?? raw.match_id ?? raw["Match Id"] ?? field(raw, "Match Id") ?? null;
    const advanced = {
      assists: toNumber(field(raw, "Assists")),
      entryRate: percent(field(raw, "Entry Rate")),
      entrySuccessRate: percent(field(raw, "Entry Success Rate")),
      sniperKillRate: percent(field(raw, "Sniper Kill Rate")),
      flashSuccessRate: percent(field(raw, "Flash Success Rate")),
      utilityDamagePerRound: toNumber(field(raw, "Utility Damage per Round")),
      oneVOneWinRate: percent(field(raw, "1v1 Win Rate")),
      oneVTwoWinRate: percent(field(raw, "1v2 Win Rate")),
      tripleKills: toNumber(field(raw, "Triple Kills")),
      quadroKills: toNumber(field(raw, "Quadro Kills")),
      pentaKills: toNumber(field(raw, "Penta Kills"))
    };

    if ([kills, deaths, rounds, headshots, adr, kd, kr, hs, elo, ...Object.values(advanced)]
      .every((value) => value === null)) return null;
    return {
      matchId: matchId === null || matchId === undefined ? null : String(matchId),
      map: typeof map === "string" && map ? map : null,
      gameMode,
      date,
      win: parseWin(raw),
      kills,
      deaths,
      rounds,
      headshots,
      adr,
      kd,
      kr,
      hs,
      elo,
      ...advanced
    };
  }

  function historyItems(payload) {
    const list = Array.isArray(payload)
      ? payload
      : Array.isArray(payload?.payload)
        ? payload.payload
        : Array.isArray(payload?.items)
          ? payload.items
          : [];
    return list.filter(isFiveVFive).map(parseHistoryItem).filter(Boolean);
  }

  function basicSummary(rows) {
    const totals = {
      matches: rows.length,
      kills: 0,
      deaths: 0,
      rounds: 0,
      killsWithRounds: 0,
      headshots: 0,
      headshotKills: 0,
      damage: 0,
      adrRounds: 0,
      wins: 0,
      knownResults: 0
    };
    for (const row of rows) {
      if (row.kills !== null) totals.kills += row.kills;
      if (row.deaths !== null) totals.deaths += row.deaths;
      if (row.headshots !== null) totals.headshots += row.headshots;
      if (row.kills !== null && row.kills > 0 && row.headshots !== null) {
        totals.headshotKills += row.kills;
      }
      if (row.rounds !== null && row.rounds > 0) {
        totals.rounds += row.rounds;
        if (row.kills !== null) totals.killsWithRounds += row.kills;
        if (row.adr !== null) {
          totals.damage += row.adr * row.rounds;
          totals.adrRounds += row.rounds;
        }
      }
      if (row.win !== null) {
        totals.knownResults += 1;
        if (row.win) totals.wins += 1;
      }
    }
    const fallbackKd = average(rows.map((row) => row.kd));
    const fallbackKr = average(rows.map((row) => row.kr));
    const fallbackHs = average(rows.map((row) => row.hs));
    const kd = totals.deaths > 0
      ? totals.kills / totals.deaths
      : rows.some((row) => row.kd !== null) ? fallbackKd : null;
    const kr = totals.rounds > 0
      ? totals.killsWithRounds / totals.rounds
      : rows.some((row) => row.kr !== null) ? fallbackKr : null;
    const hs = totals.headshotKills > 0
      ? (totals.headshots / totals.headshotKills) * 100
      : rows.some((row) => row.hs !== null) ? fallbackHs : null;
    const kdValues = rows.map((row) => row.kd).filter((value) => value !== null);
    const meanKd = kdValues.length ? kdValues.reduce((sum, value) => sum + value, 0) / kdValues.length : null;
    const variance = meanKd === null || kdValues.length < 2
      ? null
      : kdValues.reduce((sum, value) => sum + (value - meanKd) ** 2, 0) / (kdValues.length - 1);

    return {
      matches: totals.matches,
      wins: totals.wins,
      losses: Math.max(0, totals.knownResults - totals.wins),
      knownResults: totals.knownResults,
      winRate: totals.knownResults ? (totals.wins / totals.knownResults) * 100 : null,
      kd: round(kd, 2),
      kr: round(kr, 2),
      adr: round(totals.adrRounds ? totals.damage / totals.adrRounds : null, 1),
      hs: round(hs, 1),
      avgKills: round(totals.matches ? totals.kills / totals.matches : null, 1),
      avgAssists: round(average(rows.map((row) => row.assists)), 2),
      avgTripleKills: round(average(rows.map((row) => row.tripleKills)), 2),
      kdDeviation: variance === null ? null : round(Math.sqrt(variance), 2),
      entryRate: round(average(rows.map((row) => row.entryRate)), 1),
      entrySuccessRate: round(average(rows.map((row) => row.entrySuccessRate)), 1),
      sniperKillRate: round(average(rows.map((row) => row.sniperKillRate)), 1),
      flashSuccessRate: round(average(rows.map((row) => row.flashSuccessRate)), 1),
      utilityDamagePerRound: round(average(rows.map((row) => row.utilityDamagePerRound)), 2),
      oneVOneWinRate: round(average(rows.map((row) => row.oneVOneWinRate)), 1),
      oneVTwoWinRate: round(average(rows.map((row) => row.oneVTwoWinRate)), 1)
    };
  }

  function summarizeRecent(payload, limit = 30) {
    const rows = historyItems(payload).slice(0, Math.max(1, Math.min(100, Number(limit) || 30)));
    if (!rows.length) return emptySummary(0);
    const summary = basicSummary(rows);
    const cutoff = Date.now() - DAY_MS;
    const last24h = rows.filter((row) => row.date !== null && row.date >= cutoff);
    const day = basicSummary(last24h);
    const maps = Object.create(null);
    for (const row of rows) {
      if (!row.map) continue;
      const key = row.map.toLowerCase();
      if (!maps[key]) maps[key] = [];
      maps[key].push(row);
    }
    const mapStats = Object.create(null);
    for (const [map, mapRows] of Object.entries(maps)) mapStats[map] = basicSummary(mapRows);

    return {
      ...summary,
      matches24h: last24h.length,
      datedMatches: rows.filter((row) => row.date !== null).length,
      kd24h: day.kd,
      adr24h: day.adr,
      winRate24h: day.winRate,
      mapStats,
      form: rows.slice(0, 10).map((row) => row.win === true ? "W" : row.win === false ? "L" : "?").join(""),
      streak: currentStreak(rows)
    };
  }

  function currentStreak(rows) {
    let type = null;
    let length = 0;
    for (const row of rows) {
      if (row.win === null) break;
      if (type === null) {
        type = row.win;
        length = 1;
      } else if (type === row.win) {
        length += 1;
      } else {
        break;
      }
    }
    return { type: type === null ? null : type ? "W" : "L", length };
  }

  function emptySummary(matches) {
    return {
      matches,
      wins: 0,
      losses: 0,
      knownResults: 0,
      winRate: null,
      kd: null,
      kr: null,
      adr: null,
      hs: null,
      avgKills: null,
      avgAssists: null,
      avgTripleKills: null,
      kdDeviation: null,
      entryRate: null,
      entrySuccessRate: null,
      sniperKillRate: null,
      flashSuccessRate: null,
      utilityDamagePerRound: null,
      oneVOneWinRate: null,
      oneVTwoWinRate: null,
      matches24h: 0,
      datedMatches: 0,
      kd24h: null,
      adr24h: null,
      winRate24h: null,
      mapStats: Object.create(null),
      form: "",
      streak: { type: null, length: 0 }
    };
  }

  function parseSeasons(payload) {
    const list = Array.isArray(payload)
      ? payload
      : payload?.payload?.cs2?.seasons ?? payload?.cs2?.seasons ?? payload?.seasons;
    if (!Array.isArray(list)) return [];
    return list
      .filter((season) => season && typeof season === "object")
      .map((season) => ({
        id: season.season_id ?? season.seasonId ?? season.id ?? null,
        peak: toNumber(season.elo_highest ?? season.eloHighest),
        start: toNumber(season.elo_start ?? season.eloStart),
        end: toNumber(season.elo_end ?? season.eloEnd),
        matches: toNumber(season.matches) || 0
      }))
      .filter((season) => season.peak !== null || season.end !== null || season.start !== null);
  }

  function peakFromSeasons(payload) {
    const peaks = parseSeasons(payload).map((season) => season.peak).filter((value) => value !== null && value > 0);
    return peaks.length ? Math.max(...peaks) : null;
  }

  function peakFromHistory(payload) {
    const values = historyItems(payload).map((row) => row.elo).filter((value) => value !== null && value > 0);
    return values.length ? Math.max(...values) : null;
  }

  function combinePeak(seasonPeak, historyPeak, seasonsAvailable) {
    const values = [seasonPeak, historyPeak].filter((value) => value !== null && value > 0);
    return {
      peak: values.length ? Math.max(...values) : null,
      approximate: values.length > 0 && (!seasonsAvailable || seasonPeak === null)
    };
  }

  function parseMatchRounds(payload) {
    const list = payload?.payload?.cs2?.match_rounds
      ?? payload?.payload?.cs2?.matchRounds
      ?? payload?.cs2?.match_rounds
      ?? payload?.cs2?.matchRounds;
    if (!Array.isArray(list)) return { rating: null, swing: null, matches: 0 };
    const rows = list.filter((row) => {
      if (!row || typeof row !== "object") return false;
      const mode = row.game_mode ?? row.gameMode;
      return mode === null || mode === undefined || mode === "" || String(mode).toLowerCase() === "5v5";
    });
    const ratings = rows.map((row) => toNumber(row.faceit_rating ?? row.faceitRating)).filter((value) => value !== null);
    const swings = rows.map((row) => toNumber(row.faceit_round_swing_avg ?? row.faceitRoundSwingAvg)).filter((value) => value !== null);
    return {
      rating: round(average(ratings), 2),
      swing: round(average(swings), 4),
      matches: rows.length
    };
  }

  function unwrapLifetime(payload) {
    const data = payload?.payload ?? payload;
    return data?.lifetime ?? data?.cs2?.lifetime ?? data ?? null;
  }

  function parseLifetimeMetrics(payload) {
    const raw = unwrapLifetime(payload);
    if (!raw || typeof raw !== "object") return null;
    const metrics = {
      matches: toNumber(field(raw, "Matches", "m1")),
      wins: toNumber(field(raw, "Wins")),
      winRate: percent(field(raw, "Win Rate %")),
      kd: toNumber(field(raw, "Average K/D Ratio", "k5")),
      kr: toNumber(field(raw, "K/R Ratio")),
      adr: toNumber(field(raw, "ADR")),
      hs: toNumber(field(raw, "Average Headshots %")),
      avgAssists: toNumber(field(raw, "Average Assists")),
      avgTripleKills: toNumber(field(raw, "Average Triple Kills")),
      entryRate: percent(field(raw, "Entry Rate")),
      entrySuccessRate: percent(field(raw, "Entry Success Rate")),
      sniperKillRate: percent(field(raw, "Sniper Kill Rate")),
      flashSuccessRate: percent(field(raw, "Flash Success Rate")),
      utilityDamagePerRound: toNumber(field(raw, "Utility Damage per Round")),
      oneVOneWinRate: percent(field(raw, "1v1 Win Rate")),
      oneVTwoWinRate: percent(field(raw, "1v2 Win Rate"))
    };
    if (Object.values(metrics).every((value) => value === null)) return null;
    return metrics;
  }

  function lifetimeSummary(metrics) {
    if (!metrics) return null;
    return {
      matches: metrics.matches || 0,
      wins: metrics.wins || 0,
      losses: null,
      knownResults: metrics.wins === null || metrics.wins === undefined ? 0 : null,
      winRate: metrics.winRate ?? null,
      kd: metrics.kd ?? null,
      kr: metrics.kr ?? null,
      adr: metrics.adr ?? null,
      hs: metrics.hs ?? null,
      avgKills: null,
      avgAssists: metrics.avgAssists ?? null,
      avgTripleKills: metrics.avgTripleKills ?? null,
      kdDeviation: null,
      entryRate: metrics.entryRate ?? null,
      entrySuccessRate: metrics.entrySuccessRate ?? null,
      sniperKillRate: metrics.sniperKillRate ?? null,
      flashSuccessRate: metrics.flashSuccessRate ?? null,
      utilityDamagePerRound: metrics.utilityDamagePerRound ?? null,
      oneVOneWinRate: metrics.oneVOneWinRate ?? null,
      oneVTwoWinRate: metrics.oneVTwoWinRate ?? null,
      matches24h: 0,
      datedMatches: 0,
      kd24h: null,
      adr24h: null,
      winRate24h: null,
      mapStats: Object.create(null),
      form: "",
      streak: { type: null, length: 0 }
    };
  }

  function parseHistoryTeam(raw) {
    if (!raw || typeof raw !== "object") return null;
    const roster = Array.isArray(raw.roster) ? raw.roster : [];
    return {
      id: String(raw.id ?? ""),
      name: typeof raw.name === "string" ? raw.name : "",
      roster: roster.flatMap((player) => {
        if (!player || typeof player !== "object") return [];
        const id = player.id ?? player.playerId ?? player.player_id ?? player.guid;
        if (id === null || id === undefined || id === "") return [];
        return [{
          id: String(id),
          nickname: typeof player.nickname === "string" ? player.nickname : ""
        }];
      })
    };
  }

  function parseMatchHistory(payload) {
    const data = payload?.payload ?? payload;
    const list = Array.isArray(data) ? data : Array.isArray(data?.items) ? data.items : [];
    const matches = [];
    for (const raw of list) {
      if (!raw || typeof raw !== "object") continue;
      const game = raw.game ?? raw.game_id ?? raw.gameId;
      if (game && String(game).toLowerCase() !== "cs2") continue;
      const state = raw.state ?? raw.status;
      if (state && String(state).toLowerCase() !== "finished") continue;
      const teamsRaw = raw.teams;
      const faction1 = parseHistoryTeam(teamsRaw?.faction1);
      const faction2 = parseHistoryTeam(teamsRaw?.faction2);
      const matchId = raw.matchId ?? raw.match_id ?? raw.id;
      if (!faction1 || !faction2 || !matchId) continue;
      matches.push({
        matchId: String(matchId),
        game: game ? String(game).toLowerCase() : "cs2",
        startedAt: raw.startedAt ?? raw.started_at ?? null,
        finishedAt: raw.finishedAt ?? raw.finished_at ?? null,
        winner: raw.winner === null || raw.winner === undefined ? "" : String(raw.winner),
        teams: { faction1, faction2 }
      });
    }
    return matches;
  }

  function buildEncounters(matches, selfId) {
    const result = new Map();
    if (!selfId || !Array.isArray(matches)) return result;
    for (const match of matches) {
      const ownTeam = [match.teams.faction1, match.teams.faction2]
        .find((team) => team.roster.some((player) => player.id === String(selfId)));
      const enemyTeam = ownTeam === match.teams.faction1 ? match.teams.faction2 : match.teams.faction1;
      if (!ownTeam || !enemyTeam) continue;
      const ownWon = match.winner === String(ownTeam.id);
      const add = (team, relation) => {
        for (const player of team.roster) {
          if (!player.id || player.id === String(selfId)) continue;
          let entry = result.get(player.id);
          if (!entry) {
            entry = {
              id: player.id,
              nickname: player.nickname,
              withCount: 0,
              withWins: 0,
              againstCount: 0,
              againstWins: 0,
              lastAt: match.finishedAt || match.startedAt || null,
              matchIds: []
            };
            result.set(player.id, entry);
          }
          if (relation === "with") {
            entry.withCount += 1;
            if (ownWon) entry.withWins += 1;
          } else {
            entry.againstCount += 1;
            if (!ownWon && match.winner) entry.againstWins += 1;
          }
          if (entry.matchIds.length < 10) entry.matchIds.push(match.matchId);
          if (timestamp(match.finishedAt || match.startedAt) > timestamp(entry.lastAt)) {
            entry.lastAt = match.finishedAt || match.startedAt || entry.lastAt;
          }
        }
      };
      add(ownTeam, "with");
      add(enemyTeam, "against");
    }
    for (const entry of result.values()) {
      entry.total = entry.withCount + entry.againstCount;
      entry.wins = entry.withWins + entry.againstWins;
      entry.winRate = entry.total ? (entry.wins / entry.total) * 100 : null;
    }
    return result;
  }

  function grade(key, value) {
    const thresholds = {
      kd: { good: 1.1, bad: 0.9 },
      kr: { good: 0.8, bad: 0.65 },
      adr: { good: 85, bad: 70 },
      hs: { good: 50, bad: 35 },
      winRate: { good: 55, bad: 45 },
      rating: { good: 1.1, bad: 0.9 }
    };
    const rule = thresholds[key];
    const n = toNumber(value);
    if (!rule || n === null) return "";
    if (n >= rule.good) return "flp-good";
    if (n < rule.bad) return "flp-bad";
    return "";
  }

  function format(value, digits = 0) {
    const n = toNumber(value);
    if (n === null) return "—";
    return n.toLocaleString("ru-RU", {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits
    });
  }

  // FACEIT's public ladder ends at level 10 (2,001+ Elo). EXT-style displays
  // split the top bracket into unofficial 11-20 tiers. Keep FACEIT's own
  // 1-10 boundaries and use 235-Elo bands above 2,150, with the published
  // 3,001 boundary before level 15 and an open-ended level 20.
  const LEVEL_BANDS = Object.freeze([
    { level: 1, min: 100, max: 500, color: "#9ca3af" },
    { level: 2, min: 501, max: 750, color: "#a8a29e" },
    { level: 3, min: 751, max: 900, color: "#d6d3d1" },
    { level: 4, min: 901, max: 1050, color: "#f5a623" },
    { level: 5, min: 1051, max: 1200, color: "#f59e0b" },
    { level: 6, min: 1201, max: 1350, color: "#fb923c" },
    { level: 7, min: 1351, max: 1530, color: "#f97316" },
    { level: 8, min: 1531, max: 1750, color: "#ef4444" },
    { level: 9, min: 1751, max: 2000, color: "#dc2626" },
    { level: 10, min: 2001, max: 2150, color: "#f5a623" },
    { level: 11, min: 2151, max: 2385, color: "#facc15" },
    { level: 12, min: 2386, max: 2620, color: "#a3e635" },
    { level: 13, min: 2621, max: 2855, color: "#34d399" },
    { level: 14, min: 2856, max: 3000, color: "#22d3ee" },
    { level: 15, min: 3001, max: 3235, color: "#38bdf8" },
    { level: 16, min: 3236, max: 3470, color: "#818cf8" },
    { level: 17, min: 3471, max: 3705, color: "#a78bfa" },
    { level: 18, min: 3706, max: 3940, color: "#e879f9" },
    { level: 19, min: 3941, max: 4175, color: "#fb7185" },
    { level: 20, min: 4176, max: null, color: "#fde68a" }
  ]);

  function levelFromElo(value) {
    const elo = toNumber(value);
    if (elo === null || elo < 100) return null;
    return LEVEL_BANDS.find((band) => elo >= band.min && (band.max === null || elo <= band.max))?.level || 20;
  }

  function levelMeta(level) {
    const n = toNumber(level);
    if (n === null) return null;
    return LEVEL_BANDS.find((band) => band.level === Math.trunc(n)) || null;
  }

  function displayLevel(officialLevel, elo) {
    const official = toNumber(officialLevel);
    const officialLevelNumber = official !== null && Number.isInteger(official) && official >= 1 && official <= 20
      ? official
      : null;
    const rating = toNumber(elo);
    if (rating !== null && rating >= 2151) return levelFromElo(rating);
    if (officialLevelNumber !== null) return officialLevelNumber;
    return levelFromElo(rating);
  }

  function levelColor(level) {
    return levelMeta(level)?.color || "#f5a623";
  }

  return {
    DAY_MS,
    toNumber,
    configureMapping,
    field,
    parseWin,
    parseHistoryItem,
    historyItems,
    summarizeRecent,
    emptySummary,
    parseSeasons,
    peakFromSeasons,
    peakFromHistory,
    combinePeak,
    parseMatchRounds,
    parseLifetimeMetrics,
    lifetimeSummary,
    parseMatchHistory,
    buildEncounters,
    grade,
    format,
    LEVEL_BANDS,
    levelFromElo,
    levelMeta,
    displayLevel,
    levelColor
  };
});
