const test = require("node:test");
const assert = require("node:assert/strict");
const Api = require("../lib/faceit-api.js");

function installChrome() {
  const previous = global.chrome;
  const values = new Map();
  global.chrome = {
    storage: {
      local: {
        async get(key) {
          if (key === null) return Object.fromEntries(values);
          return typeof key === "string" && values.has(key) ? { [key]: values.get(key) } : {};
        },
        async set(items) {
          for (const [key, value] of Object.entries(items)) values.set(key, value);
        },
        async remove(keys) {
          for (const key of keys) values.delete(key);
        }
      }
    }
  };
  return () => { global.chrome = previous; };
}

test("current-user lookup uses the same-origin session endpoint and cookies", async () => {
  const restore = installChrome();
  const previousFetch = global.fetch;
  let request;
  global.fetch = async (url, options) => {
    request = { url, options };
    return {
      ok: true,
      status: 200,
      headers: new Headers(),
      async json() { return { payload: { id: "self-id" } }; }
    };
  };
  try {
    const result = await Api.getCurrentUser();
    assert.equal(result.data.payload.id, "self-id");
    assert.equal(request.url, "https://www.faceit.com/api/users/v1/sessions/me");
    assert.equal(request.options.credentials, "include");
  } finally {
    global.fetch = previousFetch;
    restore();
  }
});

test("bulk lifetime stats use one roster request and parse player ids", async () => {
  const restore = installChrome();
  const previousFetch = global.fetch;
  let request;
  global.fetch = async (url) => {
    request = url;
    return {
      ok: true,
      status: 200,
      headers: new Headers(),
      async json() {
        return { payload: [{ _id: { playerId: "p1" }, m1: "100" }, { _id: { playerId: "p2" }, lifetime: { m1: "500" } }] };
      }
    };
  };
  try {
    const result = await Api.getLifetimeBundle("match-id", ["p1", "p2", "p1"]);
    const url = new URL(request);
    assert.equal(url.pathname, "/api/stats/v1/stats/users/lifetime");
    assert.equal(url.searchParams.get("match_id"), "match-id");
    assert.equal(url.searchParams.get("game"), "cs2");
    assert.deepEqual(url.searchParams.getAll("player_ids"), ["p1", "p2"]);
    assert.deepEqual(Object.fromEntries(Api.parseLifetimeBulk(result.data)), { p1: 100, p2: 500 });
    assert.deepEqual(Object.fromEntries(Api.parseLifetimeBulk([{ _id: { playerId: "p3" }, m1: null }])), {});
  } finally {
    global.fetch = previousFetch;
    restore();
  }
});

test("lifetime stats use the CS2 endpoint and retain the lifetime block", async () => {
  const restore = installChrome();
  const previousFetch = global.fetch;
  let request;
  global.fetch = async (url) => {
    request = url;
    return {
      ok: true,
      status: 200,
      headers: new Headers(),
      async json() { return { payload: { lifetime: { m1: "123", k5: "1.24" } } }; }
    };
  };
  try {
    const result = await Api.getLifetimeStats("player-id");
    assert.equal(request, "https://www.faceit.com/api/stats/v1/stats/users/player-id/games/cs2");
    assert.equal(result.data.payload.lifetime.m1, "123");
  } finally {
    global.fetch = previousFetch;
    restore();
  }
});

test("bulk player summaries use a same-origin POST and parse current Elo", async () => {
  const restore = installChrome();
  const previousFetch = global.fetch;
  let request;
  global.fetch = async (url, options) => {
    request = { url, options };
    return {
      ok: true,
      status: 200,
      headers: new Headers(),
      async json() {
        return { payload: [{ id: "summary-p1", nickname: "One", games: { cs2: { faceit_elo: 1850, skill_level: 7, region: "EU" } } }] };
      }
    };
  };
  try {
    const result = await Api.getPlayerSummaries(["summary-p1"]);
    assert.equal(request.url, "https://www.faceit.com/api/user-summary/v2/list");
    assert.equal(request.options.method, "POST");
    assert.deepEqual(JSON.parse(request.options.body), { ids: ["summary-p1"] });
    assert.equal(Api.parsePlayerSummaries(result.data).get("summary-p1").elo, 1850);
  } finally {
    global.fetch = previousFetch;
    restore();
  }
});

test("match history requests finished CS2 rosters for encounters and benchmarks", async () => {
  const restore = installChrome();
  const previousFetch = global.fetch;
  let request;
  global.fetch = async (url) => {
    request = new URL(url);
    return { ok: true, status: 200, headers: new Headers(), async json() { return { payload: [] }; } };
  };
  try {
    await Api.getMatchHistory("history-player");
    assert.equal(request.pathname, "/api/match-history/v5/players/history-player/history");
    assert.equal(request.searchParams.get("size"), "100");
    assert.ok(request.searchParams.get("from"));
    assert.ok(request.searchParams.get("to"));
  } finally {
    global.fetch = previousFetch;
    restore();
  }
});

test("ranking parser rejects missing and zero positions", () => {
  assert.equal(Api.parseRanking({ payload: { position: "42" } }), 42);
  assert.equal(Api.parseRanking({ position: 0 }), null);
  assert.equal(Api.parseRanking(null), null);
});

test("bulk lifetime details retain extended fields for role analysis", () => {
  const details = Api.parseLifetimeBulkDetails([{ _id: { playerId: "detail-p1" }, lifetime: { m1: "100", "Sniper Kill Rate": "0.12" } }]);
  assert.equal(details.get("detail-p1")["Sniper Kill Rate"], "0.12");
});
