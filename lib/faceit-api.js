/*
 * Small client for FACEIT's same-origin web API.
 * Calls are made from the content script so the existing FACEIT session/cookies
 * are available. No API key, OAuth token or third-party proxy is used.
 */
(function (root, factory) {
  "use strict";
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.FaceitLobbyApi = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const ORIGIN = "https://www.faceit.com";
  const CACHE_VERSION = "v5";
  const TTL = Object.freeze({
    match: 60 * 1000,
    player: 10 * 60 * 1000,
    self: 10 * 60 * 1000,
    history: 10 * 60 * 1000,
    lifetime: 60 * 60 * 1000,
    seasons: 6 * 60 * 60 * 1000,
    rounds: 10 * 60 * 1000
  });

  const memoryCache = new Map();

  function storageArea() {
    return typeof chrome !== "undefined" && chrome.storage && chrome.storage.local
      ? chrome.storage.local
      : null;
  }

  async function readLocal(key) {
    const storage = storageArea();
    if (!storage) return memoryCache.get(key) || null;
    const data = await storage.get(key);
    return data?.[key] || memoryCache.get(key) || null;
  }

  async function writeLocal(key, value) {
    memoryCache.set(key, value);
    const storage = storageArea();
    if (storage) await storage.set({ [key]: value });
  }

  async function removeLocal(keys) {
    for (const key of keys) memoryCache.delete(key);
    const storage = storageArea();
    if (storage && keys.length) await storage.remove(keys);
  }

  function createGate(maxConcurrent, minGapMs) {
    let active = 0;
    let nextAt = 0;
    let timer = null;
    const queue = [];

    function pump() {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      while (active < maxConcurrent && queue.length) {
        const wait = nextAt - Date.now();
        if (wait > 0) {
          timer = setTimeout(pump, wait);
          return;
        }
        active += 1;
        nextAt = Date.now() + minGapMs;
        const job = queue.shift();
        Promise.resolve()
          .then(job.task)
          .then(job.resolve, job.reject)
          .finally(() => {
            active -= 1;
            pump();
          });
      }
    }

    return {
      run(task) {
        return new Promise((resolve, reject) => {
          queue.push({ task, resolve, reject });
          pump();
        });
      },
      defer(ms) {
        nextAt = Math.max(nextAt, Date.now() + Math.max(0, ms));
        pump();
      }
    };
  }

  const gates = {
    match: createGate(2, 200),
    player: createGate(2, 200),
    self: createGate(1, 200),
    history: createGate(4, 120),
    lifetime: createGate(3, 180),
    seasons: createGate(3, 180),
    rounds: createGate(3, 180)
  };

  function headerNumber(response, name) {
    const raw = response.headers.get(name);
    if (raw === null || raw === "") return null;
    const value = Number(raw);
    return Number.isFinite(value) ? value : null;
  }

  function retryAfterMs(response) {
    const raw = response.headers.get("retry-after")?.trim();
    if (!raw) return null;
    if (/^\d+$/.test(raw)) return Number(raw) * 1000;
    const until = Date.parse(raw);
    if (!Number.isFinite(until)) return null;
    return Math.max(0, until - Date.now());
  }

  function cooldownMs(response, retryable) {
    const retryAfter = retryable ? retryAfterMs(response) : null;
    if (retryAfter !== null) return retryAfter;
    const reset = headerNumber(response, "ratelimit-reset");
    if (reset === null) return 5000;
    return Math.min(60000, Math.max(0, reset * 1000 + 200));
  }

  function makeError(message, response, retryAt) {
    const error = new Error(message);
    error.status = response?.status || 0;
    if (retryAt) error.retryAt = retryAt;
    return error;
  }

  async function requestJson(path, route) {
    const gate = gates[route];
    return gate.run(async () => {
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 15000);
        let response;
        try {
          response = await fetch(`${ORIGIN}${path}`, {
            method: "GET",
            credentials: "include",
            cache: "no-store",
            headers: { Accept: "application/json" },
            signal: controller.signal
          });
        } catch (error) {
          clearTimeout(timeout);
          if (error?.name === "AbortError") throw makeError("FACEIT не ответил вовремя.");
          throw error;
        }
        clearTimeout(timeout);

        const retryable = response.status === 429 || response.status === 503;
        const remaining = headerNumber(response, "ratelimit-remaining");
        if (retryable || (remaining !== null && remaining <= 0)) {
          const delay = cooldownMs(response, retryable);
          gate.defer(delay);
          if (attempt < 3 && delay <= 20000) {
            await new Promise((resolve) => setTimeout(resolve, delay));
            continue;
          }
          throw makeError(
            response.status === 429 ? "FACEIT временно ограничил запросы." : "FACEIT временно недоступен.",
            response,
            Date.now() + delay
          );
        }

        if (!response.ok) {
          if (response.status === 401 || response.status === 403) {
            throw makeError("Войдите в FACEIT на этой вкладке и обновите страницу.", response);
          }
          if (response.status === 404) throw makeError("FACEIT не нашёл данные для этого игрока.", response);
          throw makeError(`Ошибка FACEIT: HTTP ${response.status}.`, response);
        }

        try {
          return await response.json();
        } catch {
          throw makeError("FACEIT вернул некорректный ответ.", response);
        }
      }
      throw makeError("Не удалось получить данные FACEIT.");
    });
  }

  function cacheKey(kind, id) {
    return `flp:${CACHE_VERSION}:${kind}:${id}:cs2`;
  }

  async function loadCached(kind, id, ttl, loader, force) {
    const key = cacheKey(kind, id);
    let entry = null;
    try {
      entry = await readLocal(key);
    } catch {
      entry = memoryCache.get(key) || null;
    }
    const fresh = !force && entry && Number.isFinite(entry.ts) && Date.now() - entry.ts < ttl;
    if (fresh) return { data: entry.data, stale: false, error: null, ts: entry.ts };

    try {
      const data = await loader();
      const ts = Date.now();
      try {
        await writeLocal(key, { data, ts });
      } catch {
        // A storage quota/error must not discard a successful FACEIT response.
      }
      return { data, stale: false, error: null, ts };
    } catch (error) {
      if (entry && entry.data !== undefined) {
        return { data: entry.data, stale: true, error: error?.message || String(error), ts: entry.ts };
      }
      throw error;
    }
  }

  async function getMatch(matchId, options = {}) {
    return loadCached("match", matchId, TTL.match, () => requestJson(
      `/api/match/v2/match/${encodeURIComponent(matchId)}`,
      "match"
    ), !!options.force);
  }

  async function getPlayerByNickname(nickname, options = {}) {
    return loadCached("player", String(nickname || "").trim().toLowerCase(), TTL.player, () => requestJson(
      `/api/users/v1/nicknames/${encodeURIComponent(String(nickname || "").trim())}`,
      "player"
    ), !!options.force);
  }

  async function getCurrentUser(options = {}) {
    return loadCached("self", "me", TTL.self, () => requestJson(
      "/api/users/v1/sessions/me",
      "self"
    ), !!options.force);
  }

  async function getHistory(playerId, options = {}) {
    return loadCached("history", playerId, TTL.history, () => requestJson(
      `/api/stats/v1/stats/time/users/${encodeURIComponent(playerId)}/games/cs2?page=0&size=100`,
      "history"
    ), !!options.force);
  }

  async function getLifetimeStats(playerId, options = {}) {
    return loadCached("lifetime", playerId, TTL.lifetime, () => requestJson(
      `/api/stats/v1/stats/users/${encodeURIComponent(playerId)}/games/cs2`,
      "lifetime"
    ), !!options.force);
  }

  async function getLifetimeBundle(matchId, playerIds, options = {}) {
    const ids = [...new Set((playerIds || []).filter(Boolean))];
    const params = new URLSearchParams({ match_id: matchId, game: "cs2" });
    for (const id of ids) params.append("player_ids", id);
    return loadCached("lifetime-bulk", matchId, TTL.lifetime, () => requestJson(
      `/api/stats/v1/stats/users/lifetime?${params.toString()}`,
      "lifetime"
    ), !!options.force);
  }

  function parseLifetimeBulk(data) {
    const items = Array.isArray(data) ? data : Array.isArray(data?.payload) ? data.payload : [];
    const byPlayer = new Map();
    for (const item of items) {
      if (!item || typeof item !== "object") continue;
      const id = item?._id?.playerId || item?.playerId || item?.player_id || item?.id;
      const lifetime = item.lifetime || item;
      const rawMatches = lifetime?.m1;
      const matches = rawMatches === null || rawMatches === undefined || rawMatches === ""
        ? NaN
        : Number(rawMatches);
      if (id && Number.isFinite(matches)) byPlayer.set(String(id), matches);
    }
    return byPlayer;
  }

  async function getSeasons(playerId, options = {}) {
    return loadCached("seasons", playerId, TTL.seasons, () => requestJson(
      `/api/statistics/v1/cs2/players/${encodeURIComponent(playerId)}/seasons`,
      "seasons"
    ), !!options.force);
  }

  async function getMatchRounds(playerId, options = {}) {
    return loadCached("rounds", playerId, TTL.rounds, () => requestJson(
      `/api/statistics/v1/cs2/players/${encodeURIComponent(playerId)}/match-rounds?limit=30`,
      "rounds"
    ), !!options.force);
  }

  async function getPlayerBundle(playerId, options = {}) {
    const includeRounds = options.includeRounds !== false;
    const includeLifetime = options.includeLifetime === true;
    const [history, seasons, rounds, lifetime] = await Promise.allSettled([
      getHistory(playerId, options),
      getSeasons(playerId, options),
      includeRounds ? getMatchRounds(playerId, options) : Promise.resolve({ data: null, stale: false, error: null }),
      includeLifetime ? getLifetimeStats(playerId, options) : Promise.resolve({ data: null, stale: false, error: null })
    ]);
    return {
      history: history.status === "fulfilled" ? history.value : { data: null, stale: false, error: history.reason?.message || String(history.reason) },
      seasons: seasons.status === "fulfilled" ? seasons.value : { data: null, stale: false, error: seasons.reason?.message || String(seasons.reason) },
      rounds: rounds.status === "fulfilled" ? rounds.value : { data: null, stale: false, error: rounds.reason?.message || String(rounds.reason) },
      lifetime: lifetime.status === "fulfilled" ? lifetime.value : { data: null, stale: false, error: lifetime.reason?.message || String(lifetime.reason) }
    };
  }

  async function getPeakBundle(playerId, options = {}) {
    return getPlayerBundle(playerId, { ...options, includeRounds: false });
  }

  async function clearCache() {
    const storage = storageArea();
    if (!storage) {
      memoryCache.clear();
      return;
    }
    const all = await storage.get(null);
    const keys = Object.keys(all).filter((key) => key.startsWith(`flp:${CACHE_VERSION}:`));
    await removeLocal(keys);
  }

  return {
    ORIGIN,
    TTL,
    getMatch,
    getPlayerByNickname,
    getCurrentUser,
    getHistory,
    getLifetimeStats,
    getLifetimeBundle,
    parseLifetimeBulk,
    getSeasons,
    getMatchRounds,
    getPlayerBundle,
    getPeakBundle,
    clearCache
  };
});
