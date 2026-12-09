(() => {
  "use strict";
  const Settings = globalThis.FaceitLobbySettings;
  const Maps = globalThis.FaceitLobbyMaps;
  const status = document.getElementById("status");
  const mapCalls = document.getElementById("map-calls");

  function buildMapFields() {
    for (const [mapId, meta] of Object.entries(Maps.MAPS)) {
      const field = document.createElement("div");
      field.className = "map-field";
      const label = document.createElement("label");
      const title = document.createElement("span");
      title.textContent = meta.name;
      const reset = document.createElement("button");
      reset.type = "button";
      reset.className = "reset-map";
      reset.textContent = "Стандартный";
      reset.addEventListener("click", () => {
        textarea.value = "";
        textarea.placeholder = meta.call;
      });
      label.append(title, reset);
      const textarea = document.createElement("textarea");
      textarea.dataset.map = mapId;
      textarea.maxLength = 500;
      textarea.placeholder = meta.call;
      field.append(label, textarea);
      mapCalls.appendChild(field);
    }
  }

  function fill(settings) {
    for (const input of document.querySelectorAll("[data-setting]")) {
      const key = input.dataset.setting;
      if (input.type === "checkbox") input.checked = settings[key] !== false;
      else input.value = settings[key];
    }
    for (const textarea of document.querySelectorAll("textarea[data-map]")) {
      textarea.value = settings.customCalls?.[textarea.dataset.map] || "";
    }
  }

  function collect() {
    const raw = { customCalls: {} };
    for (const input of document.querySelectorAll("[data-setting]")) {
      raw[input.dataset.setting] = input.type === "checkbox" ? input.checked : Number(input.value);
    }
    for (const textarea of document.querySelectorAll("textarea[data-map]")) {
      const value = textarea.value.trim();
      if (value) raw.customCalls[textarea.dataset.map] = value;
    }
    return Settings.normalizeSettings(raw);
  }

  function setStatus(message, error = false) {
    status.textContent = message;
    status.style.color = error ? "#ff6577" : "#55d17b";
  }

  document.getElementById("save").addEventListener("click", async () => {
    try {
      await Settings.saveSettings(collect());
      setStatus("Сохранено");
    } catch (error) {
      setStatus(`Ошибка: ${error.message || error}`, true);
    }
  });

  document.getElementById("reset").addEventListener("click", async () => {
    if (!confirm("Сбросить все настройки FACEIT Lobby+?")) return;
    const settings = await Settings.resetSettings();
    fill(settings);
    setStatus("Настройки сброшены");
  });

  buildMapFields();
  Settings.getSettings().then(fill).catch((error) => setStatus(`Ошибка загрузки: ${error.message || error}`, true));
})();
