const test = require("node:test");
const assert = require("node:assert/strict");
const Roles = require("../lib/roles.js");

const strongSummary = {
  matches: 20,
  kd: 1.4,
  kr: 0.9,
  adr: 105,
  hs: 45,
  winRate: 60
};

function ageDays(days) {
  return new Date(Date.now() - days * 86400000).toISOString();
}

test("role analysis is an explicit estimate with a 0-100 scale", () => {
  const result = Roles.analyze({ summary: strongSummary, elo: 1800, rating: 1.3 });
  assert.equal(result.ready, true);
  assert.equal(result.role, "entry");
  assert.equal(result.roleLabel, "Энтри");
  assert.ok(result.roleScores.entry >= 0 && result.roleScores.entry <= 100);
  assert.ok(result.roleLevel >= 0 && result.roleLevel <= 10);
  assert.ok(result.confidence >= 30 && result.confidence <= 96);
  assert.ok(result.performanceIndex > 1);
  assert.match(Roles.tooltip(result, { sample: 0 }), /эвристика/);
});

test("role analysis never invents a role from insufficient data", () => {
  for (const summary of [null, {}, { matches: 4, kd: 2, adr: 120, hs: 60 }]) {
    const result = Roles.analyze({ summary, elo: 3000, rating: 2 });
    assert.equal(result.ready, false);
    assert.equal(result.role, "flex");
    assert.equal(result.roleLevel, null);
    assert.equal(result.performanceIndex, null);
  }
});

test("global Elo comparison uses a cross-lobby sample, not the current roster", () => {
  const analysis = Roles.analyze({ summary: strongSummary, elo: 1800, rating: 1.3 });
  const peers = [70, 75, 80, 85, 90, 95].map((entry, index) => ({
    elo: 1750 + index * 20,
    analysis: {
      ready: true,
      role: index % 2 ? "awp" : "support",
      roleScores: { entry, awp: 50, support: 60, clutch: 55 }
    }
  }));
  peers.push({ elo: 2300, analysis: { ready: true, role: "entry", roleScores: { entry: 100, awp: 100, support: 100, clutch: 100 } } });
  const comparison = Roles.compareToEloPeers(analysis, peers, { source: "last-100-matches" });
  assert.equal(comparison.sample, 6);
  assert.equal(comparison.range, 150);
  assert.equal(comparison.source, "last-100-matches");
  assert.equal(comparison.roleComparisons.entry.sample, 6);
  const subjectScore = analysis.roleScores.entry;
  const below = [70, 75, 80, 85, 90, 95].filter((score) => score < subjectScore).length;
  assert.equal(comparison.roleComparisons.entry.percentile, Math.round((below / 6) * 100));
  assert.equal(comparison.roleComparisons.entry.above, [70, 75, 80, 85, 90, 95].filter((score) => score > subjectScore).length);
  assert.match(Roles.tooltip(analysis, comparison), /не только текущее лобби/);
});

test("Elo comparison widens the band transparently when the strict sample is small", () => {
  const analysis = Roles.analyze({ summary: strongSummary, elo: 1800, rating: 1.3 });
  const peers = Array.from({ length: 6 }, (_, index) => ({
    elo: index < 3 ? 1800 : 2100,
    analysis: { ready: true, role: "entry", roleScores: { entry: 70, awp: 60, support: 50, clutch: 40 } }
  }));
  const comparison = Roles.compareToEloPeers(analysis, peers);
  assert.equal(comparison.sample, 6);
  assert.equal(comparison.range, 400);
  assert.equal(comparison.quality, "low");
  assert.equal(Roles.compareToEloPeers(analysis, peers.slice(0, 2)).percentile, null);
});

test("extended FACEIT metrics distinguish sniper, entry, support and clutch proficiency", () => {
  const sniper = Roles.analyze({
    summary: strongSummary,
    lifetime: { matches: 200, sniperKillRate: 18, entryRate: 8, kd: 1.3, hs: 42 },
    rating: 1.25,
    elo: 2000
  });
  assert.equal(sniper.ready, true);
  assert.equal(sniper.extended, true);
  assert.equal(sniper.role, "awp");
  assert.ok(sniper.roleScores.awp > sniper.roleScores.support);
  assert.ok(sniper.confidence >= 40);
});

test("hidden-pool candidate prefilter avoids profile requests for ordinary players", () => {
  const input = {
    activatedAt: null,
    lifetimeMatches: 100,
    elo: 1800,
    summary: strongSummary,
    rating: 1.3
  };
  assert.equal(Roles.hiddenPoolCandidate(input), true);
  assert.equal(Roles.hiddenPoolCandidate({ ...input, lifetimeMatches: null }), false);
  assert.equal(Roles.hiddenPoolCandidate({ ...input, lifetimeMatches: 900 }), false);
  assert.equal(Roles.hiddenPoolCandidate({ ...input, summary: { matches: 2 } }), false);
});

test("hidden pool requires multiple positive signals", () => {
  const input = {
    activatedAt: ageDays(30),
    lifetimeMatches: 100,
    elo: 1800,
    summary: strongSummary,
    rating: 1.3
  };
  const detected = Roles.detectHiddenPool(input);
  assert.equal(detected.level, "high");
  assert.equal(detected.label, "HIDDEN POOL?");
  assert.equal(detected.signals.length, 4);
  assert.match(Roles.detectHiddenPool({ ...input, elo: 3000 }).label, /HIDDEN POOL/);
});

test("Elo, anonymity or missing data alone never creates a hidden-pool label", () => {
  const base = {
    activatedAt: ageDays(30),
    lifetimeMatches: 100,
    elo: 1800,
    summary: strongSummary,
    rating: 1.3
  };
  const cases = [
    { ...base, activatedAt: ageDays(400) },
    { ...base, activatedAt: null },
    { ...base, lifetimeMatches: null },
    { ...base, lifetimeMatches: 900 },
    { ...base, summary: { ...strongSummary, matches: 3 } },
    { ...base, summary: { ...strongSummary, kd: 0.9, adr: 65 } },
    { ...base, elo: 1200 },
    { ...base, rating: 0.9 }
  ];
  for (const input of cases) assert.equal(Roles.detectHiddenPool(input), null, JSON.stringify(input));
});

test("medium hidden-pool evidence still requires age, experience and overperformance", () => {
  const input = {
    activatedAt: ageDays(180),
    lifetimeMatches: 300,
    elo: 2300,
    summary: { matches: 20, kd: 1.8, kr: 1.1, adr: 130, hs: 55, winRate: 65 },
    rating: 1.6
  };
  const analysis = Roles.analyze(input);
  assert.ok(analysis.performanceIndex >= 1.3);
  assert.equal(Roles.detectHiddenPool({ ...input, analysis }).level, "medium");
  assert.equal(Roles.detectHiddenPool({ ...input, analysis, lifetimeMatches: 900 }), null);
});

test("strong highlighting uses Elo or measured overperformance, not missing data", () => {
  const analysis = Roles.analyze({ summary: strongSummary, elo: 1800, rating: 1.3 });
  assert.equal(Roles.isStrong({ elo: 2700, summary: null, analysis: null }), true);
  assert.equal(Roles.isStrong({ elo: 1000, summary: null, analysis: null }), false);
  assert.equal(Roles.isStrong({ elo: 1800, summary: strongSummary, analysis }), true);
  assert.equal(Roles.isStrong({
    elo: 1800,
    summary: strongSummary,
    analysis,
    comparison: { percentile: 80 }
  }), true);
});

test("account age parsing rejects unknown dates", () => {
  assert.ok(Roles.daysSince(ageDays(2)) >= 1);
  assert.equal(Roles.daysSince(null), null);
  assert.equal(Roles.daysSince("not-a-date"), null);
});
