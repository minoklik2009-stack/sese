/*
 * Cross-lobby Elo benchmark builder.
 *
 * The sample comes from unique players encountered in the signed-in user's
 * last 100 finished CS2 matches, across all FACEIT regions. It is deliberately
 * not described as the entire FACEIT population or a random global survey.
 * Current Elo is read in bulk, then extended lifetime statistics are loaded in
 * match-grouped batches. All responses use the normal FACEIT cache.
 */
(function (root, factory) {
  "use strict";
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.FaceitLobbyBenchmark = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  function selectCandidates(matches, selfId, limit = 120) {
    const ordered = [];
    const seen = new Set();
    for (const match of Array.isArray(matches) ? matches : []) {
      for (const team of [match.teams?.faction1, match.teams?.faction2]) {
        for (const player of team?.roster || []) {
          if (!player.id || player.id === String(selfId) || seen.has(player.id)) continue;
          seen.add(player.id);
          ordered.push({
            id: player.id,
            nickname: player.nickname || "",
            matchId: match.matchId,
            relation: team.roster.some((item) => item.id === String(selfId)) ? "with" : "against"
          });
        }
      }
    }
    if (ordered.length <= limit) return ordered;
    const selected = [];
    const used = new Set();
    for (let index = 0; index < limit; index += 1) {
      const candidate = ordered[Math.round((index * (ordered.length - 1)) / (limit - 1))];
      if (candidate && !used.has(candidate.id)) {
        used.add(candidate.id);
        selected.push(candidate);
      }
    }
    return selected;
  }

  function choosePeers(candidates, summaries, selfElo, limit = 48) {
    const peers = candidates.flatMap((candidate) => {
      const profile = summaries.get(candidate.id);
      return profile ? [{ ...candidate, ...profile }] : [];
    });
    if (Number.isFinite(selfElo) && selfElo > 0) {
      peers.sort((a, b) => Math.abs(a.elo - selfElo) - Math.abs(b.elo - selfElo));
    }
    return peers.slice(0, limit);
  }

  function unavailable(reason, details = {}) {
    return { ready: false, peers: [], reason, ...details };
  }

  async function buildBenchmark(options = {}) {
    const { api, stats, roles, selfId, selfElo } = options;
    if (!api || !stats || !roles || !selfId) return unavailable("Нужен вход в FACEIT.");
    const summaryLimit = Math.max(20, Math.min(150, Number(options.summaryLimit) || 120));
    const peerLimit = Math.max(12, Math.min(80, Number(options.peerLimit) || 48));
    try {
      const historyResult = await api.getMatchHistory(selfId);
      const matches = stats.parseMatchHistory(historyResult.data);
      if (matches.length < 3) return unavailable("Для глобальной выборки нужно больше завершённых матчей.", { historyMatches: matches.length });
      const candidates = selectCandidates(matches, selfId, summaryLimit);
      if (candidates.length < 5) return unavailable("Слишком мало уникальных игроков в истории.", { historyMatches: matches.length });
      options.onProgress?.({ stage: "summaries", candidates: candidates.length });
      const summaryResult = await api.getPlayerSummaries(candidates.map((candidate) => candidate.id));
      const summaries = api.parsePlayerSummaries(summaryResult.data);
      const selected = choosePeers(candidates, summaries, selfElo, peerLimit);
      if (selected.length < 5) return unavailable("FACEIT вернул слишком мало Elo для выборки.", { historyMatches: matches.length });

      const groups = new Map();
      for (const candidate of selected) {
        if (!groups.has(candidate.matchId)) groups.set(candidate.matchId, []);
        groups.get(candidate.matchId).push(candidate);
      }
      const peers = [];
      let completed = 0;
      for (const [matchId, group] of groups) {
        options.onProgress?.({ stage: "lifetime", completed, total: groups.size });
        try {
          const result = await api.getLifetimeBundle(matchId, group.map((candidate) => candidate.id));
          const details = api.parseLifetimeBulkDetails(result.data);
          for (const candidate of group) {
            const lifetime = stats.parseLifetimeMetrics(details.get(candidate.id));
            if (!lifetime) continue;
            const summary = stats.lifetimeSummary(lifetime);
            const analysis = roles.analyze({ summary, lifetime, elo: candidate.elo });
            if (!analysis.ready) continue;
            peers.push({ ...candidate, lifetime, analysis });
          }
        } catch {
          // One failed batch must not discard the rest of the sample.
        }
        completed += 1;
      }
      if (peers.length < 5) return unavailable("Недостаточно игроков с полной статистикой в вашем Elo.", { historyMatches: matches.length });
      return {
        ready: true,
        peers,
        historyMatches: matches.length,
        candidateCount: candidates.length,
        loadedCount: peers.length,
        extendedCount: peers.filter((peer) => peer.analysis.extended).length,
        source: "last-100-matches",
        builtAt: Date.now(),
        reason: null
      };
    } catch (error) {
      return unavailable(error?.message || String(error));
    }
  }

  function compare(analysis, benchmark, roles) {
    if (!benchmark?.ready) return roles.compareToEloPeers(analysis, []);
    return roles.compareToEloPeers(analysis, benchmark.peers, { source: benchmark.source });
  }

  return {
    selectCandidates,
    choosePeers,
    buildBenchmark,
    compare
  };
});
