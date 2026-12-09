(() => {
  "use strict";
  const Settings = globalThis.FaceitLobbySettings;
  const Maps = globalThis.FaceitLobbyMaps;
  const status = document.getElementById("status");
  const mapCalls = document.getElementById("map-calls");
  const banPriorities = document.getElementById("ban-priorities");
  const banRows = new Map();

  for (const tab of document.querySelectorAll("[data-option-tab]")) {
    tab.addEventListener("click", () => {
      const name = tab.dataset.optionTab;
      for (const item of document.querySelectorAll("[data-option-tab]")) {
        const active = item === tab;
        item.classList.toggle("active", active);
        item.setAttribute("aria-selected", String(active));
      }
      for (const panel of document.querySelectorAll("[data-option-panel]")) {
        panel.classList.toggle("active", panel.dataset.optionPanel === name);
      }
    });
  }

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

  function buildBanFields() {
    for (const [mapId, meta] of Object.entries(Maps.MAPS)) {
      const row = document.createElement("div");
      row.className = "ban-row";
      row.dataset.banRow = mapId;
      const label = document.createElement("label");
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.dataset.banMap = mapId;
      const name = document.createElement("span");
      name.textContent = meta.name;
      label.append(checkbox, name);

      const up = document.createElement("button");
      up.type = "button";
      up.className = "ban-move";
      up.textContent = "↑";
      up.title = "Выше в очереди";
      up.addEventListener("click", () => {
        const previous = row.previousElementSibling;
        if (previous) banPriorities.insertBefore(row, previous);
      });
      const down = document.createElement("button");
      down.type = "button";
      down.className = "ban-move";
      down.textContent = "↓";
      down.title = "Ниже в очереди";
      down.addEventListener("click", () => {
        const next = row.nextElementSibling;
        if (next) banPriorities.insertBefore(next, row);
      });
      row.append(label, up, down);
      banPriorities.appendChild(row);
      banRows.set(mapId, row);
    }
  }

  function orderBanRows(settings) {
    const selected = Array.isArray(settings.autoBanMaps) ? settings.autoBanMaps : [];
    const order = [
      ...selected,
      ...Object.keys(Maps.MAPS).filter((mapId) => !selected.includes(mapId))
    ];
    for (const mapId of order) {
      const row = banRows.get(mapId);
      if (row) banPriorities.appendChild(row);
    }
  }

  function fill(settings) {
    for (const input of document.querySelectorAll("[data-setting]")) {
      const key = input.dataset.setting;
      if (input.type === "checkbox") input.checked = settings[key] !== false;
      else input.value = settings[key];
    }
    for (const checkbox of document.querySelectorAll("[data-ban-map]")) {
      checkbox.checked = settings.autoBanMaps.includes(checkbox.dataset.banMap);
    }
    orderBanRows(settings);
    for (const textarea of document.querySelectorAll("textarea[data-map]")) {
      textarea.value = settings.customCalls?.[textarea.dataset.map] || "";
    }
  }

  function collect() {
    const raw = { customCalls: {}, autoBanMaps: [] };
    for (const input of document.querySelectorAll("[data-setting]")) {
      raw[input.dataset.setting] = input.type === "checkbox" ? input.checked : Number(input.value);
    }
    for (const checkbox of document.querySelectorAll("[data-ban-map]")) {
      if (checkbox.checked) raw.autoBanMaps.push(checkbox.dataset.banMap);
    }
    for (const textarea of document.querySelectorAll("textarea[data-map]")) {
      const value = textarea.value.trim();
      if (value) raw.customCalls[textarea.dataset.map] = value;
    }
    return Settings.normalizeSettings(raw);
  }

  function setStatus(message, error = false) {
    status.textContent = message;
    status.style.color = error ? "#fb7185" : "#6ee7b7";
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
  buildBanFields();
  Settings.getSettings().then(fill).catch((error) => setStatus(`Ошибка загрузки: ${error.message || error}`, true));
})();
