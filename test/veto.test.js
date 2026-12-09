const test = require("node:test");
const assert = require("node:assert/strict");
const Veto = require("../lib/veto.js");
const Maps = require("../lib/maps.js");

const captainPayload = {
  payload: {
    teams: {
      faction1: {
        leader: "captain",
        roster: [{ id: "captain", nickname: "Me" }, { id: "mate", nickname: "Mate" }]
      },
      faction2: {
        leader: "other",
        roster: [{ id: "other", nickname: "Other" }]
      }
    }
  }
};

function button(disabled = false, isVisible = true) {
  return { disabled, visible: isVisible, isConnected: true };
}

function item(text, buttons, visible = true) {
  return {
    textContent: text,
    visible,
    querySelectorAll(selector) {
      return selector === "button" ? buttons : [];
    }
  };
}

const visible = (node) => node?.visible !== false && !node?.hidden;

test("captain detection requires the authenticated user to lead their own roster", () => {
  assert.equal(Veto.isCaptain(captainPayload, "captain"), true);
  assert.equal(Veto.isCaptain(captainPayload.payload, "captain"), true);
  assert.equal(Veto.isCaptain(captainPayload, "mate"), false);
  assert.equal(Veto.isCaptain(captainPayload, "other"), true);
  assert.equal(Veto.isCaptain(captainPayload, "stranger"), false);
  assert.equal(Veto.isCaptain(captainPayload, null), false);
  assert.equal(Veto.isCaptain(null, "captain"), false);
});

test("a leader id absent from that faction roster is not trusted", () => {
  const payload = {
    teams: {
      faction1: { leader: "captain", roster: [{ id: "someone-else" }] }
    }
  };
  assert.equal(Veto.isCaptain(payload, "captain"), false);
});

test("map priority is normalized without duplicates or empty entries", () => {
  assert.deepEqual(Veto.normalizePriority(" Mirage, de_dust2, MIRAGE, ,inferno "), [
    "mirage", "de_dust2", "inferno"
  ]);
  assert.deepEqual(Veto.normalizePriority(null), []);
});

test("map matching accepts Dust 2 and native map names", () => {
  assert.equal(Veto.mapFromText("Dust 2", Maps.MAPS), "de_dust2");
  assert.equal(Veto.mapFromText("de_nuke", Maps.MAPS), "de_nuke");
  assert.equal(Veto.mapFromText("Ancient", Maps.MAPS), "de_ancient");
  assert.equal(Veto.mapFromText("Server: Frankfurt", Maps.MAPS), null);
});

test("veto targets follow priority and skip disabled or invisible buttons", () => {
  const mirageButton = button();
  const dustButton = button(true);
  const infernoButton = button(false, false);
  const items = [
    item("Mirage", [mirageButton]),
    item("Dust 2", [dustButton]),
    item("Inferno", [infernoButton]),
    item("Nuke", [button()])
  ];
  const target = Veto.pickTarget(items, ["de_inferno", "de_dust2", "de_mirage"], Maps.MAPS, visible);
  assert.equal(target.mapId, "de_mirage");
  assert.equal(target.button, mirageButton);
});

test("no target is returned when the map is not votable", () => {
  const items = [item("Mirage", [button(true)])];
  assert.equal(Veto.pickTarget(items, ["de_mirage"], Maps.MAPS, visible), null);
  assert.equal(Veto.pickTarget([], ["de_mirage"], Maps.MAPS, visible), null);
  assert.equal(Veto.pickTarget([item("Mirage", [])], ["de_mirage"], Maps.MAPS, visible), null);
});
