(() => {
  "use strict";
  const Settings = globalThis.FaceitLobbySettings;
  const status = document.getElementById("status");
  const manifest = chrome.runtime.getManifest();
  document.getElementById("version").textContent = `v${manifest.version} • Chromium`;

  const tabs = [...document.querySelectorAll("[data-tab]")];
  const panels = [...document.querySelectorAll("[data-panel]")];
  for (const tab of tabs) {
    tab.addEventListener("click", () => {
      const name = tab.dataset.tab;
      for (const item of tabs) {
        const active = item === tab;
        item.classList.toggle("active", active);
        item.setAttribute("aria-selected", String(active));
      }
      for (const panel of panels) panel.classList.toggle("active", panel.dataset.panel === name);
    });
  }

  async function refresh() {
    const settings = await Settings.getSettings();
    for (const input of document.querySelectorAll("[data-setting]")) input.checked = settings[input.dataset.setting] !== false;
  }

  for (const input of document.querySelectorAll("[data-setting]")) {
    input.addEventListener("change", async () => {
      try {
        const settings = await Settings.getSettings();
        settings[input.dataset.setting] = input.checked;
        await Settings.saveSettings(settings);
        status.textContent = "Сохранено";
        setTimeout(() => { status.textContent = ""; }, 1200);
      } catch {
        status.textContent = "Ошибка";
      }
    });
  }

  for (const id of ["options", "options-bottom"]) {
    document.getElementById(id).addEventListener("click", () => chrome.runtime.openOptionsPage());
  }
  refresh();
})();
