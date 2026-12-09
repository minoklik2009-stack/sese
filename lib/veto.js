/*
 * Captain/veto helpers. Auto-ban always clicks FACEIT's own enabled button;
 * this module never calls a veto API directly.
 */
(function (root, factory) {
  "use strict";
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.FaceitLobbyVeto = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  function isCaptain(payload, selfId) {
    if (!selfId || !payload) return false;
    const data = payload?.payload || payload;
    return ["faction1", "faction2"].some((key) => {
      const team = data?.teams?.[key];
      if (!team || String(team.leader || "") !== String(selfId)) return false;
      const roster = Array.isArray(team.roster) ? team.roster : [];
      return roster.some((player) => String(player?.id || player?.playerId || "") === String(selfId));
    });
  }

  function normalizePriority(value) {
    const list = Array.isArray(value) ? value : String(value || "").split(",");
    return [...new Set(list.map((item) => String(item || "").trim().toLowerCase()).filter(Boolean))];
  }

  function mapFromText(text, maps) {
    const source = String(text || "").toLowerCase();
    for (const [mapId, meta] of Object.entries(maps || {})) {
      const name = String(meta?.name || mapId).toLowerCase();
      const compactName = name.replace(/[^a-z0-9]/g, "");
      const compactSource = source.replace(/[^a-z0-9]/g, "");
      if (source.includes(name) || source.includes(mapId.toLowerCase()) || compactSource.includes(compactName)) {
        return mapId;
      }
    }
    return null;
  }

  function enabledButton(item, isVisible) {
    if (!item?.querySelectorAll) return null;
    const buttons = [...item.querySelectorAll("button")].filter((button) => !button.disabled);
    return buttons.find((button) => !isVisible || isVisible(button)) || null;
  }

  function pickTarget(items, priority, maps, isVisible) {
    const order = normalizePriority(priority);
    for (const mapId of order) {
      for (const item of items || []) {
        if (mapFromText(item?.textContent, maps) !== mapId) continue;
        const button = enabledButton(item, isVisible);
        if (button) return { item, mapId, button };
      }
    }
    return null;
  }

  return {
    isCaptain,
    normalizePriority,
    mapFromText,
    enabledButton,
    pickTarget
  };
});
