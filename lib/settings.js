/*
 * Shared settings for FACEIT Lobby+.
 * Loaded as a classic script in content/options/popup and as CommonJS in tests.
 */
(function (root, factory) {
  "use strict";
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.FaceitLobbySettings = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const STORAGE_KEY = "faceitLobbyPlusSettings";
  const SETTINGS_VERSION = 1;

  const DEFAULT_SETTINGS = Object.freeze({
    version: SETTINGS_VERSION,
    showStats: true,
    showPeak: true,
    showRating: true,
    autoAccept: true,
    autoAcceptDelayMs: 700,
    autoCall: true,
    autoCallDelayMs: 1800,
    notifyAutoAccept: false,
    panelCollapsed: false,
    customCalls: {}
  });

  function isRecord(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
  }

  function clampInt(value, fallback, min, max) {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, Math.round(n)));
  }

  function normalizeSettings(input) {
    const value = isRecord(input) ? input : {};
    const customCalls = {};
    if (isRecord(value.customCalls)) {
      for (const [map, message] of Object.entries(value.customCalls)) {
        if (typeof message === "string") customCalls[map] = message.slice(0, 500);
      }
    }

    return {
      version: SETTINGS_VERSION,
      showStats: value.showStats !== false,
      showPeak: value.showPeak !== false,
      showRating: value.showRating !== false,
      autoAccept: value.autoAccept !== false,
      autoAcceptDelayMs: clampInt(value.autoAcceptDelayMs, DEFAULT_SETTINGS.autoAcceptDelayMs, 0, 10000),
      autoCall: value.autoCall !== false,
      autoCallDelayMs: clampInt(value.autoCallDelayMs, DEFAULT_SETTINGS.autoCallDelayMs, 0, 15000),
      notifyAutoAccept: value.notifyAutoAccept === true,
      panelCollapsed: value.panelCollapsed === true,
      customCalls
    };
  }

  function getChromeStorage() {
    return typeof chrome !== "undefined" && chrome.storage && chrome.storage.sync
      ? chrome.storage.sync
      : null;
  }

  async function getSettings() {
    const storage = getChromeStorage();
    if (!storage) return normalizeSettings(DEFAULT_SETTINGS);
    const data = await storage.get(STORAGE_KEY);
    return normalizeSettings(data?.[STORAGE_KEY]);
  }

  async function saveSettings(settings) {
    const storage = getChromeStorage();
    const normalized = normalizeSettings(settings);
    if (storage) await storage.set({ [STORAGE_KEY]: normalized });
    return normalized;
  }

  async function resetSettings() {
    return saveSettings(DEFAULT_SETTINGS);
  }

  function onSettingsChanged(callback) {
    const storage = getChromeStorage();
    if (!storage || !chrome.storage.onChanged) return () => {};
    const listener = (changes, areaName) => {
      if (areaName !== "sync" || !changes[STORAGE_KEY]) return;
      callback(normalizeSettings(changes[STORAGE_KEY].newValue));
    };
    chrome.storage.onChanged.addListener(listener);
    return () => chrome.storage.onChanged.removeListener(listener);
  }

  return {
    STORAGE_KEY,
    DEFAULT_SETTINGS,
    normalizeSettings,
    getSettings,
    saveSettings,
    resetSettings,
    onSettingsChanged
  };
});
