/*
 * Map normalization and editable per-map position calls.
 */
(function (root, factory) {
  "use strict";
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.FaceitLobbyMaps = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const MAPS = Object.freeze({
    de_mirage: {
      name: "Mirage",
      call: "Mirage: A — Palace / Connector, B — Apps, mid — Window / Short. Entry — первый, AWP — mid, support — utility, lurker — B, IGL — коллы."
    },
    de_inferno: {
      name: "Inferno",
      call: "Inferno: A — Long / Short, B — Bananas, mid — Apartments. Entry — A, AWP — Long, support — utility, lurker — B, IGL — коллы."
    },
    de_dust2: {
      name: "Dust2",
      call: "Dust2: A — Long / Cat, B — Tunnels, mid — Mid Doors. Entry — Long, AWP — Cat / mid, support — utility, lurker — B, IGL — коллы."
    },
    de_nuke: {
      name: "Nuke",
      call: "Nuke: A — Outside / Ramp, B — Lower / Vents, mid — Heaven. Entry — Ramp, AWP — Outside, support — utility, lurker — A, IGL — коллы."
    },
    de_overpass: {
      name: "Overpass",
      call: "Overpass: A — Long / Toilets, B — Short / B, mid — Monster. Entry — Long, AWP — Monster, support — utility, lurker — B, IGL — коллы."
    },
    de_ancient: {
      name: "Ancient",
      call: "Ancient: A — Long / Cave, B — Tunnel, mid — Mid. Entry — Long, AWP — Cave / mid, support — utility, lurker — B, IGL — коллы."
    },
    de_anubis: {
      name: "Anubis",
      call: "Anubis: A — Long / Mid, B — Canal, mid — Mid. Entry — A, AWP — mid, support — utility, lurker — B, IGL — коллы."
    },
    de_vertigo: {
      name: "Vertigo",
      call: "Vertigo: A — Ramp / Stairs, B — B site, mid — Pedestal. Entry — Ramp, AWP — Pedestal, support — utility, lurker — B, IGL — коллы."
    },
    de_train: {
      name: "Train",
      call: "Train: A — Long / Ivy, B — Lower / Popdog, mid — Mid. Entry — Long, AWP — Ivy, support — utility, lurker — B, IGL — коллы."
    }
  });

  const ALIASES = Object.freeze({
    mirage: "de_mirage",
    inferno: "de_inferno",
    dust2: "de_dust2",
    dust_2: "de_dust2",
    nuke: "de_nuke",
    overpass: "de_overpass",
    ancient: "de_ancient",
    anubis: "de_anubis",
    vertigo: "de_vertigo",
    train: "de_train"
  });

  function compact(value) {
    return String(value || "")
      .toLowerCase()
      .trim()
      .replace(/^de[_\s-]*/, "")
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "");
  }

  function normalizeMap(value) {
    let candidate = value;
    if (candidate && typeof candidate === "object") {
      candidate = candidate.game_map_id || candidate.gameMapId || candidate.map || candidate.name || candidate.id;
    }
    if (typeof candidate !== "string" || !candidate.trim()) return null;
    const key = compact(candidate);
    if (Object.prototype.hasOwnProperty.call(MAPS, `de_${key}`)) return `de_${key}`;
    if (Object.prototype.hasOwnProperty.call(ALIASES, key)) return ALIASES[key];
    return null;
  }

  function mapName(mapId) {
    return MAPS[mapId]?.name || mapId || "";
  }

  function getCallText(mapId, customCalls) {
    const custom = customCalls && typeof customCalls[mapId] === "string" ? customCalls[mapId].trim() : "";
    const template = custom || MAPS[mapId]?.call || `${mapName(mapId)}: A — main, B — flank, mid — middle. Entry — первый, AWP — mid, support — utility, lurker — B, IGL — коллы.`;
    return template.replaceAll("{map}", mapName(mapId)).slice(0, 500);
  }

  function firstDefined(...values) {
    return values.find((value) => value !== null && value !== undefined && value !== "" && !(Array.isArray(value) && value.length === 0));
  }

  function extractPickedMap(matchPayload) {
    const payload = matchPayload?.payload || matchPayload;
    const voting = payload?.voting || {};
    const mapVoting = voting.map || {};
    const entities = Array.isArray(mapVoting.entities) ? mapVoting.entities : [];
    const byGuid = new Map();
    const byName = new Map();
    for (const entity of entities) {
      if (!entity || typeof entity !== "object") continue;
      const id = normalizeMap(entity.game_map_id || entity.gameMapId || entity.name || entity.map);
      if (!id) continue;
      if (entity.guid) byGuid.set(entity.guid, id);
      if (entity.name) byName.set(String(entity.name).toLowerCase(), id);
      if (entity.game_map_id) byName.set(String(entity.game_map_id).toLowerCase(), id);
    }

    const pick = firstDefined(mapVoting.pick, payload?.pickedMap, payload?.map, payload?.mapName);
    const picks = Array.isArray(pick) ? pick : [pick];
    for (const item of picks) {
      if (item && typeof item === "object") {
        const direct = normalizeMap(item.game_map_id || item.gameMapId || item.name || item.map);
        if (direct) return direct;
        if (item.guid && byGuid.has(item.guid)) return byGuid.get(item.guid);
      } else if (typeof item === "string") {
        const direct = normalizeMap(item);
        if (direct) return direct;
        if (byGuid.has(item)) return byGuid.get(item);
        if (byName.has(item.toLowerCase())) return byName.get(item.toLowerCase());
      }
    }
    return null;
  }

  function detectMapFromDom(doc) {
    if (!doc || !doc.querySelectorAll) return null;
    const roots = [
      ...doc.querySelectorAll('[name="info"]'),
      ...doc.querySelectorAll("matchroom-versus-status"),
      ...doc.querySelectorAll('[class*="MatchRoom" i]')
    ].filter((node) => node.getClientRects().length > 0);
    for (const root of roots) {
      const text = (root.textContent || "").replace(/\s+/g, " ").trim();
      const found = new Set();
      for (const [mapId, meta] of Object.entries(MAPS)) {
        const escaped = meta.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        if (new RegExp(`(?:^|\\s|:)${escaped}(?:$|\\s|:)`, "i").test(text)) found.add(mapId);
      }
      // A veto screen can list every map. Only trust an unambiguous DOM fallback.
      if (found.size === 1) return [...found][0];
    }
    return null;
  }

  return {
    MAPS,
    normalizeMap,
    mapName,
    getCallText,
    extractPickedMap,
    detectMapFromDom
  };
});
