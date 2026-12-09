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
  const SETTINGS_VERSION = 4;
  const MAP_IDS = Object.freeze([
    "de_mirage", "de_inferno", "de_dust2", "de_nuke", "de_overpass",
    "de_ancient", "de_anubis", "de_vertigo", "de_train"
  ]);

  const DEFAULT_SETTINGS = Object.freeze({
    version: SETTINGS_VERSION,
    showStats: true,
    showPeak: true,
    showLevels: true,
    showRating: true,
    showRoleAnalysis: true,
    showGlobalBenchmark: true,
    showMapStats: true,
    showEncounters: true,
    showRanks: true,
    highlightStrong: true,
    showHiddenPool: true,
    autoAccept: true,
    autoAcceptDelayMs: 700,
    autoAcceptCancelable: true,
    autoAcceptParty: false,
    autoCall: true,
    autoCallDelayMs: 1800,
    autoCopyConnect: false,
    autoBan: false,
    autoBanDelayMs: 2500,
    autoBanMaps: Object.freeze(["de_mirage", "de_dust2", "de_inferno"]),
    notifyAutoAccept: false,
    notifyMatchReady: false,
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

  function normalizeBanMap(value) {
    const raw = String(value || "").trim().toLowerCase();
    const key = raw.replace(/^de[_\s-]*/, "").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
    const candidate = key === "dust_2" ? "dust2" : key;
    return MAP_IDS.includes(`de_${candidate}`) ? `de_${candidate}` : null;
  }

  function normalizeSettings(input) {
    const value = isRecord(input) ? input : {};
    const customCalls = {};
    if (isRecord(value.customCalls)) {
      for (const [map, message] of Object.entries(value.customCalls)) {
        if (typeof message === "string") customCalls[map] = message.slice(0, 500);
      }
    }

    const autoBanMaps = (Array.isArray(value.autoBanMaps) ? value.autoBanMaps : DEFAULT_SETTINGS.autoBanMaps)
      .map(normalizeBanMap)
      .filter(Boolean);

    return {
      version: SETTINGS_VERSION,
      showStats: value.showStats !== false,
      showPeak: value.showPeak !== false,
      showLevels: value.showLevels !== false,
      showRating: value.showRating !== false,
      showRoleAnalysis: value.showRoleAnalysis !== false,
      showGlobalBenchmark: value.showGlobalBenchmark !== false,
      showMapStats: value.showMapStats !== false,
      showEncounters: value.showEncounters !== false,
      showRanks: value.showRanks !== false,
      highlightStrong: value.highlightStrong !== false,
      showHiddenPool: value.showHiddenPool !== false,
      autoAccept: value.autoAccept !== false,
      autoAcceptDelayMs: clampInt(value.autoAcceptDelayMs, DEFAULT_SETTINGS.autoAcceptDelayMs, 0, 10000),
      autoAcceptCancelable: value.autoAcceptCancelable !== false,
      autoAcceptParty: value.autoAcceptParty === true,
      autoCall: value.autoCall !== false,
      autoCallDelayMs: clampInt(value.autoCallDelayMs, DEFAULT_SETTINGS.autoCallDelayMs, 0, 15000),
      autoCopyConnect: value.autoCopyConnect === true,
      autoBan: value.autoBan === true,
      autoBanDelayMs: clampInt(value.autoBanDelayMs, DEFAULT_SETTINGS.autoBanDelayMs, 500, 15000),
      autoBanMaps: [...new Set(autoBanMaps)],
      notifyAutoAccept: value.notifyAutoAccept === true,
      notifyMatchReady: value.notifyMatchReady === true,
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
    MAP_IDS,
    DEFAULT_SETTINGS,
    normalizeSettings,
    getSettings,
    saveSettings,
    resetSettings,
    onSettingsChanged
  };
});
