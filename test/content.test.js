const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const content = fs.readFileSync(path.join(root, "content.js"), "utf8");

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
  assert.match(content, /Roles\.compareToPeers/);
  assert.match(content, /Roles\.detectHiddenPool/);
  assert.ok(!content.includes("faceit-lobby-plus-root"));
});
