importScripts("lib/settings.js");

const Settings = globalThis.FaceitLobbySettings;

chrome.runtime.onInstalled.addListener(async (details) => {
  try {
    if (details.reason === "install") await Settings.resetSettings();
  } catch (error) {
    console.error("[FACEIT Lobby+] settings init failed", error);
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== "notify") return;
  (async () => {
    try {
      await chrome.notifications.create(`faceit-lobby-plus-${Date.now()}`, {
        type: "basic",
        iconUrl: chrome.runtime.getURL("icons/icon128.png"),
        title: String(message.title || "FACEIT Lobby+").slice(0, 120),
        message: String(message.message || "").slice(0, 500),
        priority: 0
      });
      sendResponse({ ok: true });
    } catch (error) {
      sendResponse({ ok: false, error: error?.message || String(error) });
    }
  })();
  return true;
});
