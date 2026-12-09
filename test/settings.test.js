const test = require("node:test");
const assert = require("node:assert/strict");
const Settings = require("../lib/settings.js");

test("defaults are safe and automation is configurable", () => {
  const settings = Settings.normalizeSettings();
  assert.equal(settings.showStats, true);
  assert.equal(settings.showPeak, true);
  assert.equal(settings.autoAccept, true);
  assert.equal(settings.autoCall, true);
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
