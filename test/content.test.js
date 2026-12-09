const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const content = fs.readFileSync(path.join(root, "content.js"), "utf8");
const nativeDom = fs.readFileSync(path.join(root, "lib/native-dom.js"), "utf8");

test("DOM event helpers register standard lowercase event names", () => {
  assert.match(content, /key\.slice\(2\)\.toLowerCase\(\)/);
});

test("captain veto re-checks match and session immediately before clicking", () => {
  assert.match(content, /Api\.getMatch\(pending\.matchId, \{ force: true \}\)/);
  assert.match(content, /Api\.getCurrentUser\(\{ force: true \}\)/);
  assert.match(content, /state\.vetoPending !== pending/);
  assert.match(content, /!state\.isCaptain/);
  assert.match(content, /pending\.button\.click\(\)/);
});

test("role and hidden-pool rendering remain inside native card hosts", () => {
  assert.match(content, /row\.appendChild\(host\)/);
  assert.match(content, /Roles\.compareToEloPeers/);
  assert.match(content, /Roles\.detectHiddenPool/);
  assert.ok(!content.includes("faceit-lobby-plus-root"));
});

test("role comparison is backed by the cross-lobby benchmark, never roster peers", () => {
  assert.match(content, /Benchmark\.buildBenchmark/);
  assert.match(content, /Benchmark\.compare/);
  assert.ok(!content.includes("Roles.compareToPeers"));
  assert.ok(!/const peers = players\s*\.filter\(\(peer\) => peer !== player\)/.test(content));
});

test("native profile includes own-role analysis and optional ranks", () => {
  assert.match(content, /data-flp-profile-roles/);
  assert.match(content, /Моя роль по статистике/);
  assert.match(content, /Api\.getRanking/);
});

test("new automation is opt-in where it changes external state", () => {
  assert.match(content, /autoAcceptParty/);
  assert.match(content, /autoCopyConnect/);
  assert.match(content, /Connect\.extractConnectCommand/);
  assert.match(content, /state\.acceptCancelled/);
});

test("match-ready notifications do not depend on auto-accept being enabled", () => {
  assert.match(content, /if \(!state\.settings\?\.autoAccept\) cancelAutoAccept\(\);/);
  assert.match(content, /if \(state\.settings\.autoAccept\) scheduleAccept\(accept\);/);
  assert.ok(content.indexOf("notifyMatchReady") < content.indexOf("if (state.settings.autoAccept) scheduleAccept(accept)"));
});

test("map stats and encounters can render without the core stats toggle", () => {
  assert.match(content, /state\.settings\.showMapStats \|\| state\.settings\.showEncounters/);
  assert.match(content, /if \(state\.settings\.showMapStats\)/);
});

test("completed-match rows get compact native stats even without legacy classes", () => {
  assert.match(content, /NativeDom\.findRowForPlayer\(player, teamRows, document\)/);
  assert.match(content, /flp-compact-row/);
  assert.match(content, /host\.classList\.toggle\("is-compact", compact\)/);
});

test("profile Max Elo and role panel are anchored to the header, never match history", () => {
  assert.match(content, /NativeDom\.profileHeaderElement\(document\)/);
  assert.match(content, /MatchHistory/);
  assert.match(content, /flp-profile-summary/);
  assert.ok(content.indexOf("const header = NativeDom.profileHeaderElement(document)") < content.indexOf("anchor.insertAdjacentElement(\"afterend\", block)"));
});

test("DOM-only player discovery keeps stats visible when the match API fails", () => {
  assert.match(content, /NativeDom\.findAnyNickname\(row\)/);
  assert.ok(!/if \(!state\.teams\.length\) \{\s*if \(state\.loading\) return bindings;/.test(content));
  assert.match(nativeDom, /rowFromAvatar/);
  assert.match(nativeDom, /findAnyNickname/);
});

test("FACEIT levels 1-10 and EXT-style 11-20 render independently in rows and profiles", () => {
  assert.match(content, /renderNativeLevel/);
  assert.match(content, /renderProfileLevel/);
  assert.match(content, /Stats\.displayLevel/);
  assert.match(content, /level > 10/);
  assert.match(content, /showLevels/);
  assert.match(nativeDom, /findSkillLevel/);
  assert.match(nativeDom, /title, \[title\]/);
});
