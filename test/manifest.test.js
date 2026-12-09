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
  assert.ok(manifest.permissions.includes("clipboardWrite"));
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

test("loads native DOM, role and veto contracts before the content script", () => {
  const scripts = manifest.content_scripts[0].js;
  assert.ok(scripts.indexOf("lib/native-dom.js") >= 0);
  assert.ok(scripts.indexOf("lib/native-dom.js") < scripts.indexOf("content.js"));
  assert.ok(scripts.indexOf("lib/roles.js") >= 0);
  assert.ok(scripts.indexOf("lib/roles.js") < scripts.indexOf("content.js"));
  assert.ok(scripts.indexOf("lib/veto.js") >= 0);
  assert.ok(scripts.indexOf("lib/veto.js") < scripts.indexOf("content.js"));
  assert.ok(scripts.indexOf("lib/benchmark.js") >= 0);
  assert.ok(scripts.indexOf("lib/benchmark.js") < scripts.indexOf("content.js"));
  assert.ok(scripts.indexOf("lib/connect.js") >= 0);
  assert.ok(scripts.indexOf("lib/connect.js") < scripts.indexOf("content.js"));
});

test("manifest and package versions agree", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  assert.equal(manifest.version, pkg.version);
});

test("does not create the rejected standalone lobby panel", () => {
  const content = fs.readFileSync(path.join(root, "content.js"), "utf8");
  const styles = fs.readFileSync(path.join(root, "styles.css"), "utf8");
  assert.ok(!content.includes("createPanel"));
  assert.ok(!content.includes("faceit-lobby-plus-root"));
  assert.ok(!styles.includes(".flp-lobby-panel"));
  // Only the cancellable automation notice may float; stats remain native.
  assert.equal((styles.match(/position: fixed/g) || []).length, 1);
});
