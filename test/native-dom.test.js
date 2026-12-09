const test = require("node:test");
const assert = require("node:assert/strict");
const NativeDom = require("../lib/native-dom.js");

function rowWithNickname(nickname) {
  return {
    querySelector(selector) {
      return selector === NativeDom.SELECTORS.nickname ? { textContent: nickname } : null;
    }
  };
}

test("parses localized FACEIT profile and room URLs", () => {
  assert.equal(NativeDom.parseProfileNickname("https://www.faceit.com/en/players/SomePlayer/stats/cs2"), "SomePlayer");
  assert.equal(NativeDom.parseProfileNickname("https://www.faceit.com/ru-RU/players/%D0%98%D0%B3%D1%80%D0%BE%D0%BA"), "Игрок");
  assert.equal(NativeDom.parseProfileNickname("https://www.faceit.com/en/matchmaking"), null);
  assert.equal(NativeDom.parseRoomMatchId("https://www.faceit.com/en/cs2/room/1-abc-def"), "1-abc-def");
  assert.equal(NativeDom.parseRoomMatchId("https://www.faceit.com/en/cs2/match/1-abc-def"), "1-abc-def");
  assert.equal(NativeDom.parseRoomMatchId("https://www.faceit.com/en/players/SomePlayer"), null);
});

test("matches FACEIT API TEAM_ nicknames to native short nicknames", () => {
  const row = rowWithNickname("shortNick");
  assert.equal(NativeDom.rowMatchesPlayer(row, { nickname: "shortNick" }), true);
  assert.equal(NativeDom.rowMatchesPlayer(row, { nickname: "TEAM_shortNick" }), true);
  assert.equal(NativeDom.rowMatchesPlayer(row, { nickname: "someoneElse" }), false);
  assert.deepEqual(NativeDom.nicknameKeys(" TEAM_ShortNick "), ["team_shortnick", "shortnick"]);
});

test("never binds another player's stats by roster order", () => {
  const rows = Array.from({ length: 5 }, (_, index) => rowWithNickname(`p${index}`));
  assert.equal(NativeDom.findRowForPlayer({ nickname: "TEAM_unknown" }, rows), null);
  assert.equal(NativeDom.findRowForPlayer({ nickname: "p3" }, rows), rows[3]);
});

test("reads localized Elo numbers without inventing values", () => {
  assert.equal(NativeDom.numberFromText("1 234"), 1234);
  assert.equal(NativeDom.numberFromText("2\u00a0345"), 2345);
  assert.equal(NativeDom.numberFromText("—"), null);
  assert.equal(NativeDom.numberFromText("Level 10"), 10);
});

test("native roster selectors exclude site chrome contexts", () => {
  for (const selector of ['[role="menu"]', '[class*="Dropdown"]', '[class*="Chat"]', '[class*="SiteHeader"]']) {
    assert.ok(NativeDom.SELECTORS.nonRoster.includes(selector));
  }
  assert.ok(!NativeDom.SELECTORS.nonRoster.includes('[class*="Header"]'), "player-card headers must remain discoverable");
  assert.ok(NativeDom.SELECTORS.row.includes("ListContentPlayer__Background"));
  assert.ok(NativeDom.SELECTORS.row.includes("MatchRoom"));
  assert.ok(NativeDom.SELECTORS.row.includes("PlayerRow"));
  assert.ok(NativeDom.SELECTORS.nickname.includes("Nickname__Name"));
  assert.equal(typeof NativeDom.findRowByNickname, "function");
  assert.equal(typeof NativeDom.findAnyNickname, "function");
  assert.equal(typeof NativeDom.findSkillLevel, "function");
  assert.equal(typeof NativeDom.profileHeaderElement, "function");
});
