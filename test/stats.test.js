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
