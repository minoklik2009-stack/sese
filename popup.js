(() => {
  "use strict";
  const Settings = globalThis.FaceitLobbySettings;
  const status = document.getElementById("status");
  const manifest = chrome.runtime.getManifest();
  document.getElementById("version").textContent = `v${manifest.version} • Chrome / Edge / Yandex`;

  async function refresh() {
    const settings = await Settings.getSettings();
    for (const input of document.querySelectorAll("[data-setting]")) input.checked = settings[input.dataset.setting] !== false;
  }

  for (const input of document.querySelectorAll("[data-setting]")) {
    input.addEventListener("change", async () => {
      const settings = await Settings.getSettings();
      settings[input.dataset.setting] = input.checked;
      await Settings.saveSettings(settings);
      status.textContent = "Сохранено";
      setTimeout(() => { status.textContent = ""; }, 1200);
    });
  }

  document.getElementById("options").addEventListener("click", () => chrome.runtime.openOptionsPage());
  refresh();
})();
