/* Safe, best-effort extraction of the CS2 server command from FACEIT's own UI. */
(function (root, factory) {
  "use strict";
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.FaceitLobbyConnect = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const OWN = "[data-flp-connect], [data-flp-native-stats], [data-flp-veto-notice]";
  const UNTRUSTED = [
    "[class*='Chat']", "[class*='Message']", "[class*='Nickname']",
    "[class*='TeamName']", "[class*='FactionName']", "[class*='Premade']",
    "[class*='Party']", "[class*='Comment']", "[role='log']",
    "[role='textbox']", "[contenteditable='true']"
  ].join(", ");
  const PASSWORD = "[A-Za-z0-9_.\\-]{1,63}";
  const CONNECT_RE = new RegExp(
    `\\bconnect\\s+((?:\\d{1,3}\\.){3}\\d{1,3}:\\d{2,5})(?:\\s*;\\s*password\\s+(${PASSWORD}))?`,
    "i"
  );
  const STEAM_RE = new RegExp(
    `^steam:\\/\\/connect\\/((?:\\d{1,3}\\.){3}\\d{1,3}):(\\d{2,5})(?:\\/(${PASSWORD}))?`,
    "i"
  );
  const BARE_RE = /^((?:\d{1,3}\.){3}\d{1,3}):(\d{2,5})$/;

  function validHostPort(host, port) {
    const octets = String(host).split(".");
    const number = Number(port);
    return octets.length === 4
      && octets.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255)
      && Number.isInteger(number) && number >= 1 && number <= 65535;
  }

  function command(hostPort, password) {
    return password ? `connect ${hostPort}; password ${password}` : `connect ${hostPort}`;
  }

  function fromText(value) {
    const text = String(value || "");
    const match = CONNECT_RE.exec(text);
    if (!match || !validHostPort(...match[1].split(":"))) return null;
    // A second console command must never be smuggled into the clipboard.
    if (/;/.test(text.slice(match.index + match[0].length))) return null;
    return command(match[1], match[2]);
  }

  function fromHref(value) {
    let href = String(value || "");
    try { href = decodeURIComponent(href); } catch { /* keep the raw URL */ }
    const steam = STEAM_RE.exec(href);
    if (steam) {
      if (!validHostPort(steam[1], steam[2])) return null;
      return command(`${steam[1]}:${steam[2]}`, steam[3]);
    }
    return fromText(href);
  }

  function excluded(node) {
    return !!node?.closest?.(`${OWN}, ${UNTRUSTED}`);
  }

  function textInTree(root) {
    if (!root || excluded(root)) return null;
    const tag = root.tagName?.toLowerCase();
    if (["script", "style", "noscript", "template"].includes(tag)) return null;
    let ownText = "";
    for (const node of root.childNodes || []) {
      if (node.nodeType === 3) ownText += node.nodeValue || "";
    }
    const direct = fromText(ownText);
    if (direct) return direct;
    for (const child of root.children || []) {
      const found = textInTree(child);
      if (found) return found;
    }
    return null;
  }

  function extractConnectCommand(root) {
    if (!root?.querySelectorAll) return null;
    for (const anchor of root.querySelectorAll("a[href^='steam://']")) {
      if (excluded(anchor)) continue;
      const found = fromHref(anchor.getAttribute("href"));
      if (found) return found;
    }
    const text = textInTree(root);
    if (text) return text;
    for (const field of root.querySelectorAll("input, code, textarea")) {
      if (excluded(field)) continue;
      const value = "value" in field ? field.value : field.textContent || "";
      const match = BARE_RE.exec(String(value).trim());
      if (match && validHostPort(match[1], match[2])) return command(match[0]);
    }
    return null;
  }

  async function copyConnectCommand(value) {
    const text = String(value || "");
    if (!text) return false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch { /* fall back for an unfocused FACEIT tab */ }
    const field = document.createElement("textarea");
    field.setAttribute("data-flp-connect", "");
    field.value = text;
    field.style.position = "fixed";
    field.style.opacity = "0";
    document.body.appendChild(field);
    field.select();
    let copied = false;
    try { copied = document.execCommand("copy"); } catch { /* best effort */ }
    field.remove();
    return copied;
  }

  return {
    validHostPort,
    fromText,
    fromHref,
    extractConnectCommand,
    copyConnectCommand
  };
});
