const test = require("node:test");
const assert = require("node:assert/strict");
const Maps = require("../lib/maps.js");

test("normalizes FACEIT map names and aliases", () => {
  assert.equal(Maps.normalizeMap("de_mirage"), "de_mirage");
  assert.equal(Maps.normalizeMap("Mirage"), "de_mirage");
  assert.equal(Maps.normalizeMap("Dust 2"), "de_dust2");
  assert.equal(Maps.normalizeMap({ game_map_id: "de_nuke" }), "de_nuke");
  assert.equal(Maps.normalizeMap("not_a_map"), null);
});

test("extracts a map pick directly or through veto entities", () => {
  assert.equal(Maps.extractPickedMap({ payload: { voting: { map: { pick: ["de_inferno"] } } } }), "de_inferno");
  const payload = {
    payload: {
      voting: {
        map: {
          pick: ["map-guid-1"],
          entities: [{ guid: "map-guid-1", game_map_id: "de_ancient", name: "Ancient" }]
        }
      }
    }
  };
  assert.equal(Maps.extractPickedMap(payload), "de_ancient");
  assert.equal(Maps.extractPickedMap({ payload: { voting: { map: { pick: [] } }, map: "de_vertigo" } }), "de_vertigo");
});

test("uses custom calls and supports the map placeholder", () => {
  assert.match(Maps.getCallText("de_mirage", {}), /^Mirage:/);
  assert.equal(Maps.getCallText("de_nuke", { de_nuke: "{map}: мой колл" }), "Nuke: мой колл");
});

test("DOM map fallback ignores ambiguous veto lists", () => {
  const node = (text) => ({ textContent: text, getClientRects: () => [{}] });
  const docFor = (text) => ({ querySelectorAll: (selector) => selector === '[name="info"]' ? [node(text)] : [] });
  assert.equal(Maps.detectMapFromDom(docFor("Map: Mirage")), "de_mirage");
  assert.equal(Maps.detectMapFromDom(docFor("Mirage Inferno Nuke Ancient")), null);
});
