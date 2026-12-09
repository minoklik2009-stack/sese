const test = require("node:test");
const assert = require("node:assert/strict");
const Stats = require("../lib/stats.js");

function row(overrides = {}) {
  return {
    gameMode: "5v5",
    i1: "de_mirage",
    i2: "faction1",
    teamId: "faction1",
    i6: 20,
    i8: 10,
    i10: 1,
    i12: 24,
    i13: 8,
    c2: 2,
    c3: 0.83,
    c4: 40,
    c10: 80,
    elo: 1500,
    date: 1700000000000,
    ...overrides
  };
}

test("maps official and EXT-style post-10 levels at every boundary", () => {
  const cases = [
    [500, 1], [501, 2], [750, 2], [751, 3], [900, 3], [901, 4],
    [1050, 4], [1051, 5], [1200, 5], [1201, 6], [1350, 6], [1351, 7],
    [1530, 7], [1531, 8], [1750, 8], [1751, 9], [2000, 9], [2001, 10],
    [2150, 10], [2151, 11], [2385, 11], [2386, 12], [2620, 12], [2621, 13],
    [2855, 13], [2856, 14], [3000, 14], [3001, 15], [3235, 15], [3236, 16],
    [3470, 16], [3471, 17], [3705, 17], [3706, 18], [3940, 18], [3941, 19],
    [4175, 19], [4176, 20], [9000, 20]
  ];
  for (const [elo, level] of cases) assert.equal(Stats.levelFromElo(elo), level, `${elo} Elo`);
  assert.equal(Stats.displayLevel(10, 2400), 12);
  assert.equal(Stats.displayLevel(7, null), 7);
  assert.equal(Stats.displayLevel(null, 1800), 9);
  assert.equal(Stats.levelMeta(20).max, null);
  assert.notEqual(Stats.levelColor(11), Stats.levelColor(20));
});

test("summarizes the last 30 with weighted ADR and ratio totals", () => {
  const result = Stats.summarizeRecent([
    row(),
    row({ i6: 10, i8: 20, i10: 0, i12: 20, i13: 2, c10: 60, elo: 1400 })
  ], 30);
  assert.equal(result.matches, 2);
  assert.equal(result.wins, 1);
  assert.equal(result.losses, 1);
  assert.equal(result.winRate, 50);
  assert.equal(result.kd, 1);
  assert.equal(result.kr, 0.68);
  assert.equal(result.adr, 70.9);
  assert.equal(result.hs, 33.3);
  assert.equal(result.avgKills, 15);
  assert.equal(result.form, "WL");
  assert.deepEqual(result.streak, { type: "W", length: 1 });
});

test("filters non-5v5 modes before applying the 30 match window", () => {
  const rows = [row({ gameMode: "Wingman" }), ...Array.from({ length: 35 }, (_, i) => row({ elo: 1000 + i }))];
  const result = Stats.summarizeRecent(rows, 30);
  assert.equal(result.matches, 30);
  assert.equal(result.wins, 30);
});

test("supports FACEIT team-id win fallback", () => {
  const item = row({ i10: undefined, i2: "faction1", teamId: "faction1" });
  assert.equal(Stats.parseWin(item), true);
  assert.equal(Stats.parseWin(row({ i10: undefined, i2: "faction2", teamId: "faction1" })), false);
});

test("parses season peaks and combines them with history", () => {
  const seasons = {
    payload: {
      cs2: {
        seasons: [
          { season_id: "s1", elo_highest: 1800, elo_end: 1700 },
          { season_id: "s2", elo_highest: 2200, elo_end: 2100 }
        ]
      }
    }
  };
  assert.equal(Stats.peakFromSeasons(seasons), 2200);
  assert.equal(Stats.peakFromHistory([row({ elo: 2250 })]), 2250);
  assert.deepEqual(Stats.combinePeak(2200, 2250, true), { peak: 2250, approximate: false });
  assert.deepEqual(Stats.combinePeak(null, 2250, false), { peak: 2250, approximate: true });
  assert.deepEqual(Stats.combinePeak(null, 2250, true), { peak: 2250, approximate: true });
});

test("parses optional FACEIT rating and round swing", () => {
  const result = Stats.parseMatchRounds({
    payload: {
      cs2: {
        match_rounds: [
          { game_mode: "5v5", faceit_rating: 1.1, faceit_round_swing_avg: 0.02 },
          { game_mode: "5v5", faceit_rating: 1.3, faceit_round_swing_avg: 0.04 },
          { game_mode: "Wingman", faceit_rating: 9 }
        ]
      }
    }
  });
  assert.deepEqual(result, { rating: 1.2, swing: 0.03, matches: 2 });
});

test("handles empty and partial payloads without inventing stats", () => {
  const result = Stats.summarizeRecent([], 30);
  assert.equal(result.matches, 0);
  assert.equal(result.winRate, null);
  assert.equal(result.kd, null);
  assert.equal(Stats.peakFromSeasons(null), null);
  assert.equal(Stats.peakFromHistory(null), null);
});

test("mapping labels unlock extended role metrics without changing core fields", () => {
  Stats.configureMapping({ payload: { i20: "Entry Rate", i21: "Entry Success Rate", i22: "Sniper Kill Rate" } });
  const result = Stats.summarizeRecent([row({ i20: "0.22", i21: "0.55", i22: "0.12" })], 30);
  assert.equal(result.entryRate, 22);
  assert.equal(result.entrySuccessRate, 55);
  assert.equal(result.sniperKillRate, 12);
  assert.equal(result.kd, 2);
});

test("recent summary includes 24-hour activity and per-map performance", () => {
  const now = Date.now();
  const result = Stats.summarizeRecent([
    row({ date: now - 60 * 60 * 1000, i1: "de_mirage", i6: 20, i8: 10, i10: 1 }),
    row({ date: now - 2 * 60 * 60 * 1000, i1: "de_mirage", i6: 10, i8: 10, i10: 0 }),
    row({ date: now - 3 * 86400000, i1: "de_inferno", i6: 30, i8: 10, i10: 1 })
  ], 30);
  assert.equal(result.matches24h, 2);
  assert.equal(result.kd24h, 1.5);
  assert.equal(result.mapStats.de_mirage.matches, 2);
  assert.equal(result.mapStats.de_mirage.winRate, 50);
  assert.equal(result.mapStats.de_inferno.matches, 1);
});

test("lifetime metrics preserve opening, sniper, utility and clutch evidence", () => {
  const metrics = Stats.parseLifetimeMetrics({
    payload: {
      lifetime: {
        Matches: "200",
        "Average K/D Ratio": "1.2",
        "Entry Rate": "0.2",
        "Entry Success Rate": "0.55",
        "Sniper Kill Rate": "0.1",
        "Flash Success Rate": "0.5",
        "Utility Damage per Round": "4.2",
        "1v1 Win Rate": "0.4",
        "1v2 Win Rate": "0.2"
      }
    }
  });
  assert.equal(metrics.matches, 200);
  assert.equal(metrics.entryRate, 20);
  assert.equal(metrics.sniperKillRate, 10);
  assert.equal(metrics.oneVOneWinRate, 40);
  assert.equal(Stats.lifetimeSummary(metrics).matches, 200);
});

test("match history builds teammate and opponent encounter evidence", () => {
  const history = Stats.parseMatchHistory({ payload: [{
    match_id: "m1",
    game: "cs2",
    state: "finished",
    winner: "faction1",
    teams: {
      faction1: { id: "faction1", roster: [{ id: "self", nickname: "me" }, { id: "friend", nickname: "Friend" }] },
      faction2: { id: "faction2", roster: [{ id: "rival", nickname: "Rival" }] }
    }
  }] });
  assert.equal(history.length, 1);
  const encounters = Stats.buildEncounters(history, "self");
  assert.equal(encounters.get("friend").withCount, 1);
  assert.equal(encounters.get("friend").withWins, 1);
  assert.equal(encounters.get("rival").againstCount, 1);
  assert.equal(encounters.get("rival").againstWins, 0);
});
