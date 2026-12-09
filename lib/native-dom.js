/*
 * FACEIT native DOM contract for roster cards and profile Elo.
 * Class prefixes are stable; styled-components hashes change between builds.
 */
(function (root, factory) {
  "use strict";
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.FaceitLobbyNativeDom = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const PROFILE_ROUTE = /(?:\/[a-z]{2}(?:-[a-z]{2})?)?\/players\/([^/?#]+)(?:[/?#]|$)/i;
  const ROOM_ROUTE = /(?:\/[a-z]{2}(?:-[a-z]{2})?)?\/(?:cs2\/)?room\/([^/?#]+)(?:[/?#]|$)/i;

  const SELECTORS = Object.freeze({
    nickname: '[class*="Nickname__Name"]',
    row: '[class*="ListContentPlayer__Holder"], [class*="ListContentPlayer__Background"], [class*="StyledListContentPlayer"]',
    elo: '[class*="EloText"], [class*="Subtitle__Holder"], [class*="LevelAndElo"], [class*="SkillLevel__Elo"]',
    nonRoster: [
      "header",
      "nav",
      "aside",
      '[role="menu"]',
      '[role="menubar"]',
      '[role="listbox"]',
      '[role="dialog"]',
      '[aria-modal="true"]',
      '[role="tooltip"]',
      '[role="search"]',
      '[role="banner"]',
      '[role="navigation"]',
      '[class*="Header"]',
      '[class*="Navigation"]',
      '[class*="NavBar"]',
      '[class*="Navbar"]',
      '[class*="Dropdown"]',
      '[class*="DropDown"]',
      '[class*="Popover"]',
      '[class*="Popup"]',
      '[class*="Menu"]',
      '[class*="Modal"]',
      '[class*="Drawer"]',
      '[class*="Tooltip"]',
      '[class*="Sidebar"]',
      '[class*="Search"]',
      '[class*="Notification"]',
      '[class*="Chat"]',
      '[class*="Portal"]',
      "[data-popper-placement]"
    ].join(", ")
  });

  function normalizeNickname(value) {
    return String(value || "").trim().toLowerCase();
  }

  function nicknameKeys(value) {
    const normalized = normalizeNickname(value);
    const keys = [normalized];
    const withoutTeamPrefix = normalized.replace(/^team[_\s-]+/, "");
    if (withoutTeamPrefix && withoutTeamPrefix !== normalized) keys.push(withoutTeamPrefix);
    return keys;
  }

  function numberFromText(value) {
    const raw = String(value || "").replace(/[^\d]/g, "");
    if (!raw) return null;
    const number = Number(raw);
    return Number.isFinite(number) ? number : null;
  }

  function isVisible(node) {
    if (!node || !node.isConnected || !node.getClientRects().length) return false;
    const view = node.ownerDocument?.defaultView;
    if (view && view.getComputedStyle(node).visibility === "hidden") return false;
    return true;
  }

  function inSiteChrome(node) {
    return !!node?.closest?.(SELECTORS.nonRoster);
  }

  function inProfileChrome(node) {
    return !!node?.closest?.([
      "nav",
      '[role="menu"]',
      '[role="menubar"]',
      '[role="listbox"]',
      '[role="dialog"]',
      '[aria-modal="true"]',
      '[role="tooltip"]',
      '[role="search"]',
      '[role="banner"]',
      '[role="navigation"]',
      '[class*="Dropdown"]',
      '[class*="DropDown"]',
      '[class*="Popover"]',
      '[class*="Popup"]',
      '[class*="Menu"]',
      '[class*="Modal"]',
      '[class*="Drawer"]',
      '[class*="Tooltip"]',
      '[class*="Sidebar"]',
      '[class*="Search"]',
      '[class*="Notification"]',
      '[class*="Chat"]',
      '[class*="Navigation"]',
      '[class*="NavBar"]',
      '[class*="Navbar"]',
      "[data-popper-placement]"
    ].join(", "));
  }

  function nicknameElement(row) {
    return row?.querySelector?.(SELECTORS.nickname) || null;
  }

  function nativeRowForNickname(nickname) {
    let row = nickname.closest(SELECTORS.row);
    if (!row) return null;
    // Prefer the outer visual card when FACEIT nests Holder/Body/Background.
    // Stop as soon as the parent contains more than one player.
    let parent = row.parentElement?.closest?.(SELECTORS.row);
    while (parent && parent.querySelectorAll(SELECTORS.nickname).length === 1) {
      row = parent;
      parent = row.parentElement?.closest?.(SELECTORS.row);
    }
    return row;
  }

  function rowsFromRoot(root, doc = document) {
    const nicknames = [...root.querySelectorAll(SELECTORS.nickname)]
      .filter((node) => isVisible(node) && !inSiteChrome(node));
    const rows = [];
    const seen = new Set();
    for (const nickname of nicknames) {
      const row = nativeRowForNickname(nickname);
      if (!row || seen.has(row)) continue;
      seen.add(row);
      rows.push(row);
    }
    return rows;
  }

  function allNativeRows(doc = document) {
    return rowsFromRoot(doc, doc);
  }

  function teamRows(doc, teamIndex, teamSize) {
    const rows = allNativeRows(doc);
    const named = rows.filter((row) => row.closest(`[name="roster${teamIndex + 1}"]`));
    if (named.length) return named;
    if (rows.length === teamSize * 2) return rows.slice(teamIndex * teamSize, (teamIndex + 1) * teamSize);
    const scoped = doc.querySelector(`[name="roster${teamIndex + 1}"]`);
    if (scoped) {
      const scopedRows = rowsFromRoot(scoped, doc);
      if (scopedRows.length) return scopedRows;
    }
    return rows;
  }

  function rowMatchesPlayer(row, player) {
    const element = nicknameElement(row);
    const keys = nicknameKeys(element?.textContent);
    const targetKeys = nicknameKeys(player?.nickname);
    return keys.some((key) => targetKeys.includes(key));
  }

  function findRowForPlayer(player, rows) {
    // Never guess by roster order: a mismatch would show another player's
    // stats. FACEIT's TEAM_ API prefix is normalized by rowMatchesPlayer.
    return rows.find((row) => rowMatchesPlayer(row, player)) || null;
  }

  function findEloElement(row, expectedElo) {
    const candidates = [...row.querySelectorAll(SELECTORS.elo)]
      .filter((node) => isVisible(node) && !node.closest("[data-flp-native-peak]"));
    if (expectedElo !== null && expectedElo !== undefined) {
      return candidates.find((node) => numberFromText(node.textContent) === Number(expectedElo)) || null;
    }
    return candidates.find((node) => {
      const value = numberFromText(node.textContent);
      return value !== null && value >= 100 && value <= 9999;
    }) || null;
  }

  function profileAnchorScore(node) {
    let score = 0;
    let current = node;
    const body = node.ownerDocument?.body;
    while (current && current !== body) {
      const className = String(current.className || "");
      if (/profile/i.test(className)) score += 12;
      if (/player(?:header|info|card|profile)/i.test(className)) score += 8;
      if (/maincontent|contentarea|canvas/i.test(className)) score += 4;
      if (/navigation|navbar|navsection|accountmenu|siteheader/i.test(className)) score -= 12;
      current = current.parentElement;
    }
    if (node.closest("main")) score += 3;
    return score;
  }

  function findProfileEloElement(doc, expectedElo) {
    const candidates = [...doc.querySelectorAll(SELECTORS.elo)]
      .filter((node) => isVisible(node) && !node.closest("[data-flp-profile-peak]") && !inProfileChrome(node));
    const best = (nodes) => nodes
      .map((node, index) => ({ node, index, score: profileAnchorScore(node) }))
      .sort((a, b) => b.score - a.score || a.index - b.index)[0]?.node || null;
    if (expectedElo !== null && expectedElo !== undefined) {
      const exact = candidates.filter((node) => numberFromText(node.textContent) === Number(expectedElo));
      if (exact.length) return best(exact);
    }
    const direct = candidates.filter((node) => {
      const value = numberFromText(node.textContent);
      return value !== null && value >= 100 && value <= 9999;
    });
    if ((expectedElo === null || expectedElo === undefined) && direct.length === 1) return direct[0];

    // Last resort for a redesigned profile: a visible leaf whose entire text is
    // the current Elo. The API value keeps this from matching match counts.
    if (expectedElo === null || expectedElo === undefined) return null;
    const leaves = [...doc.querySelectorAll("*")]
      .filter((node) => node.childElementCount === 0 && isVisible(node) && !inProfileChrome(node));
    return best(leaves.filter((node) => numberFromText(node.textContent) === Number(expectedElo)));
  }

  function parseProfileNickname(url) {
    try {
      const pathname = new URL(url, "https://www.faceit.com").pathname;
      const match = pathname.match(PROFILE_ROUTE);
      return match ? decodeURIComponent(match[1]) : null;
    } catch {
      return null;
    }
  }

  function parseRoomMatchId(url) {
    try {
      const pathname = new URL(url, "https://www.faceit.com").pathname;
      const match = pathname.match(ROOM_ROUTE);
      return match ? decodeURIComponent(match[1]) : null;
    } catch {
      return null;
    }
  }

  return {
    SELECTORS,
    normalizeNickname,
    nicknameKeys,
    numberFromText,
    isVisible,
    inSiteChrome,
    inProfileChrome,
    nicknameElement,
    nativeRowForNickname,
    rowsFromRoot,
    allNativeRows,
    teamRows,
    rowMatchesPlayer,
    findRowForPlayer,
    findEloElement,
    findProfileEloElement,
    parseProfileNickname,
    parseRoomMatchId
  };
});
