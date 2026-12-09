const test = require("node:test");
const assert = require("node:assert/strict");
const Settings = require("../lib/settings.js");

test("defaults are safe and automation is configurable", () => {
  const settings = Settings.normalizeSettings();
  assert.equal(settings.showStats, true);
  assert.equal(settings.showPeak, true);
  assert.equal(settings.showLevels, true);
  assert.equal(settings.autoAccept, true);
  assert.equal(settings.autoCall, true);
  assert.equal(settings.autoBan, false, "captain auto-ban must be opt-in");
  assert.equal(settings.showRoleAnalysis, true);
  assert.equal(settings.showGlobalBenchmark, true);
  assert.equal(settings.showMapStats, true);
  assert.equal(settings.showEncounters, true);
  assert.equal(settings.showRanks, true);
  assert.equal(settings.highlightStrong, true);
  assert.equal(settings.showHiddenPool, true);
  assert.equal(settings.autoAcceptParty, false);
  assert.equal(settings.autoCopyConnect, false);
  assert.equal(settings.autoAcceptCancelable, true);
  assert.deepEqual(settings.autoBanMaps, ["de_mirage", "de_dust2", "de_inferno"]);
  assert.deepEqual(settings.customCalls, {});
});

test("clamps delays and preserves custom map calls", () => {
  const settings = Settings.normalizeSettings({
    autoAcceptDelayMs: -50,
    autoCallDelayMs: 999999,
    autoAccept: false,
    customCalls: { de_mirage: "hello", bad: 42 }
  });
  assert.equal(settings.autoAcceptDelayMs, 0);
  assert.equal(settings.autoCallDelayMs, 15000);
  assert.equal(settings.autoAccept, false);
  assert.deepEqual(settings.customCalls, { de_mirage: "hello" });
});

test("normalizes captain veto priorities and opt-in analysis settings", () => {
  const settings = Settings.normalizeSettings({
    autoBan: true,
    autoBanDelayMs: 10,
    autoBanMaps: ["de_nuke", "bad_map", "de_nuke", "MIRAGE"],
    showRoleAnalysis: false,
    showLevels: false,
    highlightStrong: false,
    showHiddenPool: false
  });
  assert.equal(settings.autoBan, true);
  assert.equal(settings.autoBanDelayMs, 500);
  assert.deepEqual(settings.autoBanMaps, ["de_nuke", "de_mirage"]);
  assert.equal(settings.showRoleAnalysis, false);
  assert.equal(settings.showLevels, false);
  assert.equal(settings.highlightStrong, false);
  assert.equal(settings.showHiddenPool, false);
  assert.deepEqual(Settings.normalizeSettings({ autoBanMaps: [] }).autoBanMaps, []);
});

test("notifies about live settings changes and normalizes them", () => {
  const previous = global.chrome;
  let listener;
  let received = null;
  global.chrome = {
    storage: {
      sync: {},
      onChanged: {
        addListener(fn) { listener = fn; },
        removeListener(fn) { if (fn === listener) listener = null; }
      }
    }
  };
  try {
    const unsubscribe = Settings.onSettingsChanged((settings) => { received = settings; });
    listener({ [Settings.STORAGE_KEY]: { newValue: { autoAccept: false, autoCallDelayMs: 999999 } } }, "sync");
    assert.equal(received.autoAccept, false);
    assert.equal(received.autoCallDelayMs, 15000);
    unsubscribe();
    assert.equal(listener, null);
  } finally {
    global.chrome = previous;
  }
});
