const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));

test("manifest is MV3 and only requests FACEIT access", () => {
  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual(manifest.host_permissions, ["https://www.faceit.com/*", "https://faceit.com/*"]);
  assert.ok(manifest.permissions.includes("storage"));
});

test("all content script files exist", () => {
  for (const script of manifest.content_scripts.flatMap((entry) => entry.js)) {
    assert.ok(fs.existsSync(path.join(root, script)), `missing ${script}`);
  }
  for (const style of manifest.content_scripts.flatMap((entry) => entry.css || [])) {
    assert.ok(fs.existsSync(path.join(root, style)), `missing ${style}`);
  }
});

test("all declared icons and pages exist", () => {
  for (const icon of Object.values(manifest.icons)) assert.ok(fs.existsSync(path.join(root, icon)), `missing ${icon}`);
  assert.ok(fs.existsSync(path.join(root, manifest.options_page)));
  assert.ok(fs.existsSync(path.join(root, manifest.action.default_popup)));
  assert.ok(fs.existsSync(path.join(root, manifest.background.service_worker)));
});
