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
  const ROOM_ROUTE = /(?:\/[a-z]{2}(?:-[a-z]{2})?)?\/(?:cs2\/)?(?:room|match)\/([^/?#]+)(?:[/?#]|$)/i;
  const PROFILE_HEADER = '[class*="ProfileHeader"], [class*="PlayerHeader"], [class*="ProfileInfo"]';
  const MATCH_HISTORY = '[class*="MatchHistory"], [class*="MatchTable"], table[class*="Match"], a[href*="/room/"], a[href*="/match/"]';
  const OWN_UI = "[data-flp-native-stats], [data-flp-native-peak], [data-flp-native-level], [data-flp-profile-peak], [data-flp-profile-level], [data-flp-profile-roles], [data-flp-accept-notice], [data-flp-connect], [data-flp-veto-notice]";

  const SELECTORS = Object.freeze({
    nickname: '[class*="Nickname__Name"]',
    row: '[class*="ListContentPlayer__Holder"], [class*="ListContentPlayer__Background"], [class*="StyledListContentPlayer"], [class*="MatchRoom"][class*="Player"], [class*="MatchPlayer"], [class*="PlayerRow"], [class*="RosterPlayer"], [class*="PlayerCard"]',
    elo: '[class*="EloText"], [class*="Subtitle__Holder"], [class*="LevelAndElo"], [class*="SkillLevel__Elo"], [class*="Elo"], [data-testid*="elo" i], [aria-label*="Elo" i]',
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
      '[class*="SiteHeader"]',
      '[class*="AppHeader"]',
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
      '[class*="MatchHistory"]',
      '[class*="MatchTable"]',
      "table[class*='Match']",
      "[data-popper-placement]",
      OWN_UI
    ].join(", "));
  }

  function nicknameElement(row) {
    return row?.querySelector?.(SELECTORS.nickname) || null;
  }

  function nicknameFromHref(href) {
    try {
      const pathname = new URL(href, "https://www.faceit.com").pathname;
      const match = pathname.match(PROFILE_ROUTE);
      return match ? decodeURIComponent(match[1]) : "";
    } catch {
      return "";
    }
  }

  function ownNode(node) {
    return !!node?.closest?.(OWN_UI);
  }

  function visibleNicknameLeaves(root, nickname) {
    const wanted = normalizeNickname(nickname);
    if (!wanted || !root?.querySelectorAll) return [];
    return [...root.querySelectorAll("*")].filter((node) => {
      if (node.childElementCount || !isVisible(node) || inSiteChrome(node) || ownNode(node)) return false;
      return normalizeNickname(node.textContent) === wanted;
    });
  }

  function semanticRowForNickname(leaf) {
    if (!leaf) return null;
    const known = leaf.closest(SELECTORS.row);
    if (known) return known;
    const link = leaf.closest('a[href*="/players/"]');
    let current = link || leaf.parentElement;
    for (let depth = 0; current && depth < 7; depth += 1) {
      if (current === current.ownerDocument?.body || current === current.ownerDocument?.documentElement) break;
      const controls = current.querySelectorAll?.('img, svg, button, [role="button"]').length || 0;
      const links = current.querySelectorAll?.('a[href*="/players/"]').length || 0;
      if ((controls > 0 || links > 0) && links <= 1 && String(current.textContent || "").trim().length < 300) {
        return current;
      }
      current = current.parentElement;
    }
    return known || leaf.parentElement;
  }

  function findNicknameElement(row, nickname) {
    const direct = nicknameElement(row);
    if (direct) {
      const keys = nicknameKeys(direct.textContent);
      if (keys.some((key) => nicknameKeys(nickname).includes(key))) return direct;
    }
    return visibleNicknameLeaves(row, nickname)[0] || null;
  }

  function looksLikeNickname(value) {
    const text = String(value || "").trim();
    if (text.length < 2 || text.length > 32 || /\s/.test(text)) return false;
    if (!/[\p{L}]/u.test(text) || /^\d+$/.test(text)) return false;
    return !/^(elo|level|skilllevel|ready|accept|ban|veto|captain|online|offline|уровень|готов|принять|бан|вето)$/i.test(text);
  }

  function findAnyNickname(row) {
    if (!row) return "";
    const direct = nicknameElement(row);
    if (direct && looksLikeNickname(direct.textContent)) return direct.textContent.trim();
    const link = row.querySelector?.('a[href*="/players/"]');
    if (link) {
      const fromHref = nicknameFromHref(link.getAttribute("href"));
      if (looksLikeNickname(fromHref)) return fromHref;
      if (looksLikeNickname(link.textContent)) return link.textContent.trim();
    }
    const leaves = [...row.querySelectorAll("*")].filter((node) => node.childElementCount === 0
      && isVisible(node) && !inSiteChrome(node) && !ownNode(node) && looksLikeNickname(node.textContent));
    leaves.sort((a, b) => {
      const aLinked = a.closest('a[href*="/players/"]') ? 1 : 0;
      const bLinked = b.closest('a[href*="/players/"]') ? 1 : 0;
      return bLinked - aLinked;
    });
    return leaves[0]?.textContent?.trim() || "";
  }

  function rowFromAvatar(image) {
    if (!image || !isVisible(image) || inSiteChrome(image) || ownNode(image)) return null;
    let current = image.parentElement;
    for (let depth = 0; current && depth < 7; depth += 1) {
      if (current === current.ownerDocument?.body || current === current.ownerDocument?.documentElement) break;
      const images = current.querySelectorAll?.("img").length || 0;
      const text = String(current.textContent || "").trim();
      if (images === 1 && text.length > 0 && text.length < 160 && findAnyNickname(current)) return current;
      current = current.parentElement;
    }
    return null;
  }

  function findRowByNickname(doc, nickname) {
    for (const leaf of visibleNicknameLeaves(doc, nickname)) {
      const row = semanticRowForNickname(leaf);
      if (row) return row;
    }
    return null;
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
    const seenNicknames = new Set();
    const addRow = (row) => {
      if (!row || seen.has(row) || !isVisible(row) || inSiteChrome(row) || ownNode(row)) return;
      const nickname = normalizeNickname(findAnyNickname(row));
      if (!nickname || seenNicknames.has(nickname)) return;
      seen.add(row);
      seenNicknames.add(nickname);
      rows.push(row);
    };
    for (const nickname of nicknames) addRow(nativeRowForNickname(nickname));
    // Newer match-room layouts do not always use Nickname__Name. Profile
    // links still provide an unambiguous nickname-to-row binding.
    let pathname = "";
    try { pathname = new URL(doc.location?.href || doc.URL, "https://www.faceit.com").pathname; } catch { /* no-op */ }
    if (/\/(?:cs2\/)?(?:room|match)\//i.test(pathname)) {
      for (const link of root.querySelectorAll('a[href*="/players/"]')) {
        if (!isVisible(link) || inSiteChrome(link) || ownNode(link)) continue;
        const nickname = nicknameFromHref(link.getAttribute("href"));
        const leaf = visibleNicknameLeaves(link, nickname)[0]
          || visibleNicknameLeaves(link.parentElement, nickname)[0]
          || (normalizeNickname(link.textContent) === normalizeNickname(nickname) ? link : null);
        addRow(semanticRowForNickname(leaf || link));
      }
      // Class prefixes also churn. Candidate rows and avatar-adjacent containers
      // provide a DOM-only fallback, so stats do not depend on the match API.
      // Nickname de-duplication prevents nested FACEIT wrappers from receiving
      // the same card twice.
      for (const candidate of root.querySelectorAll(SELECTORS.row)) addRow(candidate);
      for (const image of root.querySelectorAll("img")) addRow(rowFromAvatar(image));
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
    const element = findNicknameElement(row, player?.nickname);
    const keys = nicknameKeys(element?.textContent);
    const targetKeys = nicknameKeys(player?.nickname);
    return keys.some((key) => targetKeys.includes(key));
  }

  function findRowForPlayer(player, rows, doc = typeof document !== "undefined" ? document : null) {
    // Never guess by roster order: a mismatch would show another player's
    // stats. FACEIT's TEAM_ API prefix is normalized by rowMatchesPlayer.
    const matched = rows.find((row) => rowMatchesPlayer(row, player));
    if (matched) return matched;
    // The completed-match screen has changed its row markup several times.
    // Exact visible nickname matching is safe even when styled-component
    // class prefixes disappear; roster order is never used as a fallback.
    return findRowByNickname(doc, player?.nickname);
  }

  function findEloElement(row, expectedElo) {
    if (!row) return null;
    const usable = (node) => isVisible(node) && !ownNode(node);
    const named = [...row.querySelectorAll(SELECTORS.elo)].filter(usable);
    const candidates = named.length ? named : [...row.querySelectorAll("*")].filter((node) => {
      if (node.childElementCount || !usable(node)) return false;
      if (node.closest('svg, [class*="SkillLevel"], [class*="SkillIcon"], [data-flp-native-level]')) return false;
      const text = String(node.textContent || "").trim();
      return /^\d[\d\s\u00a0.,]{2,5}$/.test(text);
    });
    if (expectedElo !== null && expectedElo !== undefined) {
      const exact = candidates.find((node) => numberFromText(node.textContent) === Number(expectedElo));
      if (exact) return exact;
    }
    return candidates.find((node) => {
      const value = numberFromText(node.textContent);
      return value !== null && value >= 100 && value <= 9999;
    }) || null;
  }

  function findSkillLevel(row) {
    if (!row) return null;
    const parse = (value) => {
      const match = String(value || "").match(/(?:skill\s*level|skill\s*lvl|уровень|level)\s*[:#]?\s*(\d{1,2})/i);
      const level = match ? Number(match[1]) : null;
      return level !== null && level >= 1 && level <= 20 ? level : null;
    };
    // SVG <title> has no title attribute in Chromium, so read its text too.
    for (const node of row.querySelectorAll('title, [title], [aria-label], [data-tooltip]')) {
      if (ownNode(node)) continue;
      const level = parse(node.getAttribute?.("title") || node.getAttribute?.("aria-label")
        || node.getAttribute?.("data-tooltip") || node.textContent);
      if (level !== null) return level;
    }
    for (const node of row.querySelectorAll('svg text, [class*="SkillLevel"], [class*="SkillIcon"]')) {
      if (!isVisible(node) || ownNode(node)) continue;
      const direct = String(node.textContent || "").trim().match(/^(\d{1,2})$/);
      const level = direct ? Number(direct[1]) : parse(node.textContent);
      if (level !== null && level >= 1 && level <= 20) return level;
    }
    return null;
  }

  function profileAnchorScore(node) {
    let score = 0;
    let current = node;
    const body = node.ownerDocument?.body;
    while (current && current !== body) {
      const className = String(current.className || "");
      if (/profileheader|playerheader|profileinfo/i.test(className)) score += 120;
      else if (/profile/i.test(className)) score += 12;
      if (/player(?:header|info|card|profile)/i.test(className)) score += 8;
      if (/maincontent|contentarea|canvas/i.test(className)) score += 4;
      if (/matchhistory|matchtable/i.test(className)) score -= 1000;
      if (/navigation|navbar|navsection|accountmenu|siteheader/i.test(className)) score -= 12;
      current = current.parentElement;
    }
    if (node.closest("main")) score += 3;
    return score;
  }

  function profileHeaderElement(doc) {
    const headers = [...doc.querySelectorAll(PROFILE_HEADER)]
      .filter((node) => isVisible(node) && !inProfileChrome(node));
    if (headers.length) {
      return headers
        .map((node, index) => ({ node, index, score: profileAnchorScore(node) }))
        .sort((a, b) => b.score - a.score || a.index - b.index)[0]?.node || null;
    }
    // FACEIT periodically removes styled-component prefixes. A visible heading
    // in <main> is still a safe profile anchor when its surrounding section
    // contains the player's Elo and no match-history table.
    const headings = [...doc.querySelectorAll('main h1, main h2, main [role="heading"]')]
      .filter((node) => isVisible(node) && !inProfileChrome(node));
    const candidates = [];
    for (const heading of headings) {
      let current = heading.parentElement;
      for (let depth = 0; current && depth < 5; current = current.parentElement, depth += 1) {
        if (current === current.ownerDocument?.body || current === current.ownerDocument?.documentElement) break;
        if (current.closest(MATCH_HISTORY) || inProfileChrome(current)) continue;
        const text = String(current.textContent || "");
        if (!/\d[\d\s\u00a0.,]{2,5}/.test(text) || text.length > 1200) continue;
        candidates.push({ node: current, index: candidates.length, score: profileAnchorScore(current) + (4 - depth) });
        break;
      }
    }
    return candidates.sort((a, b) => b.score - a.score || a.index - b.index)[0]?.node || null;
  }

  function findProfileEloElement(doc, expectedElo) {
    const usable = (node) => isVisible(node)
      && !node.closest("[data-flp-profile-peak]")
      && !node.closest(MATCH_HISTORY)
      && !inProfileChrome(node);
    const best = (nodes) => nodes
      .map((node, index) => ({ node, index, score: profileAnchorScore(node) }))
      .sort((a, b) => b.score - a.score || a.index - b.index)[0]?.node || null;
    const header = profileHeaderElement(doc);
    const scopes = header ? [header, doc] : [doc];
    for (const scope of scopes) {
      const candidates = [...scope.querySelectorAll(SELECTORS.elo)].filter(usable);
      if (expectedElo !== null && expectedElo !== undefined) {
        const exact = candidates.filter((node) => numberFromText(node.textContent) === Number(expectedElo));
        if (exact.length) return best(exact);
      }
      const direct = candidates.filter((node) => {
        const value = numberFromText(node.textContent);
        return value !== null && value >= 100 && value <= 9999;
      });
      if (direct.length) return best(direct);
    }

    // Redesigned headers may use a plain numeric leaf instead of an Elo class.
    // Search only inside the profile header first; match-history rows are
    // explicitly excluded so Max Elo can never land next to a historical match.
    if (header) {
      const leaves = [...header.querySelectorAll("*")]
        .filter((node) => node.childElementCount === 0 && usable(node));
      const exact = leaves.filter((node) => expectedElo !== null && expectedElo !== undefined
        && numberFromText(node.textContent) === Number(expectedElo));
      if (exact.length) return best(exact);
      const plausible = leaves.filter((node) => {
        const value = numberFromText(node.textContent);
        return value !== null && value >= 100 && value <= 9999;
      });
      if (plausible.length === 1) return plausible[0];
    }
    return null;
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
    findNicknameElement,
    findAnyNickname,
    findSkillLevel,
    findRowByNickname,
    profileHeaderElement,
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
