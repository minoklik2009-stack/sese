const test = require("node:test");
const assert = require("node:assert/strict");
const Benchmark = require("../lib/benchmark.js");
const Stats = require("../lib/stats.js");
const Roles = require("../lib/roles.js");

function match(id, ids) {
  return {
    matchId: id,
    game: "cs2",
    state: "finished",
    winner: "faction1",
    teams: {
      faction1: { id: "faction1", roster: [{ id: "self", nickname: "Me" }, ...ids.slice(0, 2).map((playerId) => ({ id: playerId, nickname: playerId }))] },
      faction2: { id: "faction2", roster: ids.slice(2).map((playerId) => ({ id: playerId, nickname: playerId })) }
    }
  };
}

function fixture() {
  const matches = Array.from({ length: 10 }, (_, index) => match(`m${index}`, Array.from({ length: 8 }, (__, player) => `p${index}-${player}`)));
  const summaries = new Map();
  const lifetime = new Map();
  for (const item of matches) {
    for (const team of [item.teams.faction1, item.teams.faction2]) {
      for (const player of team.roster) {
        if (player.id === "self") continue;
        summaries.set(player.id, { id: player.id, nickname: player.id, elo: 1750 + (Number(player.id.split("-")[1]) * 17) });
        lifetime.set(player.id, {
          lifetime: {
            Matches: "150",
            "Average K/D Ratio": "1.1",
            "Entry Rate": "0.18",
            "Entry Success Rate": "0.52",
            "Sniper Kill Rate": "0.08",
            "Flash Success Rate": "0.48",
            "Utility Damage per Round": "4",
            "1v1 Win Rate": "0.38",
            "1v2 Win Rate": "0.2"
          }
        });
      }
    }
  }
  const api = {
    async getMatchHistory() { return { data: { payload: matches } }; },
    async getPlayerSummaries(ids) { return { data: ids.map((id) => summaries.get(id)).filter(Boolean) }; },
    parsePlayerSummaries(data) {
      return new Map(data.map((item) => [item.id, { ...item, elo: Number(item.elo) }]));
    },
    async getLifetimeBundle(_matchId, ids) { return { data: ids.map((id) => lifetime.get(id)).filter(Boolean) }; },
    parseLifetimeBulkDetails(data) {
      return new Map(data.map((item) => [item._id?.playerId || item.playerId || item.id, item.lifetime || item]));
    }
  };
  // Add the id expected by the bulk parser.
  for (const [id, value] of lifetime) value._id = { playerId: id };
  return { api, matches };
}

test("candidate selection is cross-match, unique and excludes the signed-in player", () => {
  const { matches } = fixture();
  const candidates = Benchmark.selectCandidates(matches, "self", 20);
  assert.equal(candidates.length, 20);
  assert.equal(new Set(candidates.map((item) => item.id)).size, 20);
  assert.ok(candidates.every((item) => item.id !== "self"));
  assert.ok(new Set(candidates.map((item) => item.matchId)).size > 1);
});

test("benchmark loads current Elo and lifetime role stats from historical matches", async () => {
  const { api, matches } = fixture();
  const result = await Benchmark.buildBenchmark({ api, stats: Stats, roles: Roles, selfId: "self", selfElo: 1800 });
  assert.equal(result.ready, true);
  assert.equal(result.source, "last-100-matches");
  assert.equal(result.historyMatches, matches.length);
  assert.ok(result.loadedCount >= 5);
  assert.ok(result.peers.every((peer) => peer.analysis.ready));
  const analysis = Roles.analyze({ summary: { matches: 20, kd: 1.2, adr: 85 }, lifetime: result.peers[0].lifetime, elo: 1800 });
  const comparison = Benchmark.compare(analysis, result, Roles);
  assert.ok(comparison.sample >= 5);
  assert.equal(comparison.source, "last-100-matches");
});

test("benchmark fails closed when history or peer data is insufficient", async () => {
  const emptyApi = { async getMatchHistory() { return { data: { payload: [] } }; } };
  const result = await Benchmark.buildBenchmark({ api: emptyApi, stats: Stats, roles: Roles, selfId: "self", selfElo: 1800 });
  assert.equal(result.ready, false);
  assert.deepEqual(result.peers, []);
});
