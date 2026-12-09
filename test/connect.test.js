const test = require("node:test");
const assert = require("node:assert/strict");
const Connect = require("../lib/connect.js");

test("connect parser validates addresses and rejects command injection", () => {
  assert.equal(Connect.fromText("connect 192.168.1.10:27015; password secret_1"), "connect 192.168.1.10:27015; password secret_1");
  assert.equal(Connect.fromText("connect 999.1.1.1:27015"), null);
  assert.equal(Connect.fromText("connect 1.2.3.4:27015; password x; quit"), null);
  assert.equal(Connect.fromHref("steam://connect/1.2.3.4:27015/pass"), "connect 1.2.3.4:27015; password pass");
  assert.equal(Connect.validHostPort("1.2.3.4", "65536"), false);
});

function node(tag, attrs = {}, children = [], excluded = false) {
  return {
    tagName: tag,
    attrs,
    children,
    childNodes: children,
    textContent: "",
    getAttribute(name) { return this.attrs[name] ?? null; },
    closest(selector) { return excluded && /Chat|Message|Nickname|data-flp/.test(selector) ? {} : null; }
  };
}

function rootWith(children, anchors = [], fields = []) {
  const root = node("div", {}, children);
  root.querySelectorAll = (selector) => {
    if (selector === "a[href^='steam://']") return anchors;
    if (selector === "input, code, textarea") return fields;
    return [];
  };
  return root;
}

test("connect extraction prefers trusted steam links and ignores chat text", () => {
  const trusted = node("a", { href: "steam://connect/1.2.3.4:27015/pass" });
  const malicious = node("div", {}, [{ nodeType: 3, nodeValue: "connect 9.9.9.9:27015; password evil" }], true);
  const root = rootWith([trusted, malicious], [trusted]);
  assert.equal(Connect.extractConnectCommand(root), "connect 1.2.3.4:27015; password pass");
});

test("connect extraction accepts visible room text but not extension-owned text", () => {
  const text = { nodeType: 3, nodeValue: "Server: connect 5.6.7.8:27015" };
  assert.equal(Connect.extractConnectCommand(rootWith([node("code", {}, [text])])), "connect 5.6.7.8:27015");
  assert.equal(Connect.extractConnectCommand(rootWith([node("div", {}, [text], true)])), null);
  assert.equal(Connect.extractConnectCommand(null), null);
});
