(() => {
  "use strict";

  const Settings = globalThis.FaceitLobbySettings;
  const Stats = globalThis.FaceitLobbyStats;
  const Maps = globalThis.FaceitLobbyMaps;
  const Api = globalThis.FaceitLobbyApi;
  const NativeDom = globalThis.FaceitLobbyNativeDom;
  const Roles = globalThis.FaceitLobbyRoles;
  const Veto = globalThis.FaceitLobbyVeto;

  const SENT_PREFIX = "flp:sent:";
  const MAX_SENT_AGE_MS = 30 * 24 * 60 * 60 * 1000;
  const SCAN_DEBOUNCE_MS = 200;

  const state = {
    settings: null,
    matchId: null,
    profileNickname: null,
    payload: null,
    teams: [],
    players: new Map(),
    domPlayers: new Map(),
    rowBindings: new Map(),
    loadToken: 0,
    profileToken: 0,
    loading: false,
    metaLoading: false,
    matchError: null,
    lastMetaRefreshAt: 0,
    mapId: null,
    mapSince: 0,
    sentCalls: new Set(),
    accepting: new WeakSet(),
    autoCallRunning: false,
    retryTimer: null,
    scanTimer: null,
    profile: null,
    profileError: null,
    profilePeakOwner: null,
    selfId: null,
    selfLoading: false,
    isCaptain: false,
    vetoPending: null,
    vetoBanKeys: new Set(),
    vetoCancelledKeys: new Set(),
    lifetimePromise: null,
    lifetimeStale: false
  };

  function el(tag, attributes = {}, children = []) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attributes)) {
      if (value === null || value === undefined) continue;
      if (key === "className") node.className = value;
      else if (key === "text") node.textContent = value;
      else if (key === "style") node.setAttribute("style", value);
      else if (key.startsWith("on") && typeof value === "function") node.addEventListener(key.slice(2).toLowerCase(), value);
      else if (key === "dataset") {
        for (const [dataKey, dataValue] of Object.entries(value)) node.dataset[dataKey] = dataValue;
      } else node.setAttribute(key, value);
    }
    for (const child of children.flat()) {
      if (child === null || child === undefined || child === false) continue;
      node.appendChild(child instanceof Node ? child : document.createTextNode(String(child)));
    }
    return node;
  }

  function normalizeTeams(payload) {
    const data = payload?.payload || payload || {};
    const teams = data.teams || {};
    return ["faction1", "faction2"]
      .filter((key) => teams[key])
      .map((key) => {
        const team = teams[key];
        const roster = Array.isArray(team.roster) ? team.roster : [];
        return {
          key,
          name: team.name || (key === "faction1" ? "Team 1" : "Team 2"),
          leader: team.leader || null,
          players: roster
            .filter((player) => player && (player.id || player.playerId) && player.nickname)
            .map((player) => ({
              id: player.id || player.playerId,
              nickname: player.nickname,
              elo: Stats.toNumber(player.elo),
              avatar: player.avatar || "",
              level: Stats.toNumber(player.skillLevel ?? player.skill_level),
              loading: false,
              loaded: false,
              ratingLoaded: false,
              ratingRequested: false,
              error: null,
              summary: null,
              peak: null,
              peakApproximate: false,
              rating: null,
              swing: null,
              activatedAt: player.activated_at || player.activatedAt || null,
              lifetimeMatches: null,
              roleAnalysis: null,
              roleComparison: null,
              hiddenPool: null,
              strong: false,
              stale: false,
              partialErrors: []
            }))
        };
      });
  }

  function allPlayers() {
    return state.teams.flatMap((team) => team.players);
  }

  function isCurrentPlayer(player) {
    return allPlayers().includes(player)
      || (!state.teams.length && [...state.domPlayers.values()].includes(player));
  }

  function playerKey(player) {
    return player?.id || `nick:${NativeDom.normalizeNickname(player?.nickname)}`;
  }

  function lookupNickname(player) {
    return String(player?.nickname || "").trim().replace(/^team[_\s-]+/i, "");
  }

  function playerTitle(player) {
    const parts = [];
    if (player.summary) parts.push(`Последние ${player.summary.matches} матчей 5v5 FACEIT.`);
    if (player.peak !== null) {
      parts.push(player.peakApproximate
        ? "Максимальный Elo — нижняя оценка по доступной истории: полная статистика сезонов недоступна."
        : "Максимальный Elo по elo_highest сезонов FACEIT и последним 100 матчам.");
    }
    if (player.roleAnalysis?.ready) parts.push(Roles.tooltip(player.roleAnalysis, player.roleComparison));
    if (player.hiddenPool) parts.push(`Возможен hidden pool: ${player.hiddenPool.signals.join(", ")}. Это не доказательство.`);
    if (player.stale) parts.push("Часть данных взята из локального кэша.");
    if (player.error) parts.push(player.error);
    parts.push(...player.partialErrors);
    return parts.join(" ");
  }

  function applyProfileData(player, payload) {
    if (!player || !payload) return;
    player.activatedAt = payload.activated_at || payload.activatedAt || player.activatedAt || null;
    player.country = payload.country || player.country || null;
    const elo = Stats.toNumber(payload.games?.cs2?.faceit_elo ?? payload.games?.cs2?.faceitElo);
    if (elo !== null) player.elo = elo;
  }

  function updateCaptainState() {
    state.isCaptain = Veto.isCaptain(state.payload, state.selfId);
    if (!state.isCaptain) cancelVeto("Капитан изменён.");
  }

  async function ensureSelfId() {
    if (state.selfId || state.selfLoading) return;
    state.selfLoading = true;
    try {
      const result = await Api.getCurrentUser();
      const payload = result.data?.payload || result.data;
      state.selfId = payload?.id || payload?.user?.id || null;
      updateCaptainState();
    } catch {
      state.selfId = null;
      state.isCaptain = false;
    } finally {
      state.selfLoading = false;
    }
  }

  async function hydrateLifetimeStats(force = false) {
    const matchId = state.matchId;
    const targets = allPlayers().filter((player) => player.id);
    if (!matchId || !targets.length || !state.settings?.showHiddenPool) return;
    try {
      const result = await Api.getLifetimeBundle(matchId, targets.map((player) => player.id), { force });
      if (state.matchId !== matchId) return;
      const matches = Api.parseLifetimeBulk(result.data);
      state.lifetimeStale = !!result.stale;
      for (const player of targets) {
        if (!isCurrentPlayer(player)) continue;
        const count = matches.get(String(player.id));
        if (Number.isFinite(count)) player.lifetimeMatches = count;
      }
    } catch {
      // Missing lifetime evidence must never create a hidden-pool label.
      state.lifetimeStale = false;
    }
  }

  async function loadMatch(force = false, silent = false) {
    const matchId = state.matchId;
    if (!matchId || (state.loading && !force)) return;
    const token = ++state.loadToken;
    state.loading = true;
    state.matchError = null;
    try {
      const result = await Api.getMatch(matchId, { force });
      if (token !== state.loadToken || state.matchId !== matchId) return;
      state.payload = result.data;
      updateCaptainState();
      void ensureSelfId();
      state.teams = normalizeTeams(result.data);
      state.players = new Map(allPlayers().map((player) => [player.id, player]));
      state.domPlayers.clear();
      state.lifetimeStale = false;
      state.lifetimePromise = state.settings.showHiddenPool ? hydrateLifetimeStats(force) : null;
      state.mapId = Maps.extractPickedMap(result.data) || Maps.detectMapFromDom(document);
      state.mapSince = state.mapId ? Date.now() : 0;
      if (!state.teams.length) {
        state.matchError = "FACEIT не вернул состав матча.";
        clearTimeout(state.retryTimer);
        state.retryTimer = setTimeout(() => loadMatch(false, true), 30000);
      }
      renderNativeCards();
      await Promise.allSettled(allPlayers().map((player) => loadPlayer(player, force)));
    } catch (error) {
      if (token !== state.loadToken || state.matchId !== matchId) return;
      state.matchError = error?.message || String(error);
      // The native cards can still be hydrated by nickname when the match
      // endpoint is unavailable. No separate panel or overlay is created.
      renderNativeCards();
      if (Number.isFinite(error?.retryAt)) {
        clearTimeout(state.retryTimer);
        state.retryTimer = setTimeout(() => loadMatch(false, true), Math.min(60000, Math.max(2000, error.retryAt - Date.now())));
      }
    } finally {
      if (token === state.loadToken) state.loading = false;
    }
  }

  async function loadPlayer(player, force = false) {
    if (!player || player.loading || !isCurrentPlayer(player)) return;
    player.loading = true;
    player.error = null;
    renderNativeCards();
    try {
      if (!player.id) {
        const result = await Api.getPlayerByNickname(lookupNickname(player), { force });
        if (!isCurrentPlayer(player)) return;
        const profile = result.data?.payload || result.data;
        if (!profile?.id) throw new Error("FACEIT не вернул ID игрока.");
        player.id = profile.id;
        player.nickname = profile.nickname || player.nickname;
        applyProfileData(player, profile);
        state.players.set(player.id, player);
      }
      const includeRounds = state.settings.showRating;
      // Normal rosters use one bulk lifetime request. The per-player lifetime
      // fallback is only for nickname-hydrated cards when match data is absent.
      const includeLifetime = state.settings.showHiddenPool && !state.teams.length;
      player.ratingRequested = includeRounds;
      const bundle = await Api.getPlayerBundle(player.id, {
        force,
        includeRounds,
        includeLifetime
      });
      if (!isCurrentPlayer(player)) return;
      const history = bundle.history.data;
      const seasons = bundle.seasons.data;
      const summary = history ? Stats.summarizeRecent(history, 30) : null;
      const seasonPeak = Stats.peakFromSeasons(seasons);
      const historyPeak = Stats.peakFromHistory(history);
      const combined = Stats.combinePeak(seasonPeak, historyPeak, !!seasons);
      const roundStats = Stats.parseMatchRounds(bundle.rounds.data);
      const lifetime = bundle.lifetime?.data?.payload?.lifetime
        || bundle.lifetime?.data?.lifetime
        || null;
      const errors = [bundle.history.error, bundle.seasons.error]
        .concat(includeLifetime && bundle.lifetime?.error ? [bundle.lifetime.error] : [])
        .filter(Boolean);

      player.summary = summary;
      player.peak = Math.max(combined.peak || 0, player.elo || 0) || null;
      player.peakApproximate = combined.peak === null
        ? player.peak !== null
        : combined.approximate;
      player.rating = roundStats.rating;
      player.swing = roundStats.swing;
      player.ratingLoaded = includeRounds;
      const fallbackLifetime = Stats.toNumber(lifetime?.m1);
      if (Number.isFinite(fallbackLifetime)) player.lifetimeMatches = fallbackLifetime;
      const analysisEnabled = state.settings.showRoleAnalysis
        || state.settings.highlightStrong
        || state.settings.showHiddenPool;
      player.roleAnalysis = analysisEnabled
        ? Roles.analyze({ summary, elo: player.elo, rating: player.rating })
        : null;
      player.roleComparison = null;
      player.hiddenPool = null;
      player.strong = state.settings.highlightStrong && Roles.isStrong({
        elo: player.elo,
        summary,
        analysis: player.roleAnalysis
      });
      player.partialErrors = [...new Set(errors)];
      player.stale = !!(bundle.history.stale || bundle.seasons.stale || bundle.rounds.stale
        || bundle.lifetime?.stale || state.lifetimeStale);
      player.loaded = true;
      if (!history && !seasons) player.error = player.partialErrors[0] || "Нет данных";
      // Core statistics must not wait for optional hidden-pool evidence.
      renderNativeCards();
      if (state.lifetimePromise) await state.lifetimePromise;
      if (!isCurrentPlayer(player)) return;
      const hiddenInput = {
        activatedAt: player.activatedAt,
        lifetimeMatches: player.lifetimeMatches,
        elo: player.elo,
        summary,
        rating: player.rating,
        analysis: player.roleAnalysis
      };
      if (state.settings.showHiddenPool && !player.activatedAt && Roles.hiddenPoolCandidate(hiddenInput)) {
        // Account age is the last required piece of evidence. Fetch it only
        // for plausible candidates instead of every player in the lobby.
        const profileResult = await Api.getPlayerByNickname(lookupNickname(player), { force }).catch(() => null);
        if (!isCurrentPlayer(player)) return;
        if (profileResult) applyProfileData(player, profileResult.data?.payload || profileResult.data);
        hiddenInput.activatedAt = player.activatedAt;
      }
      player.hiddenPool = state.settings.showHiddenPool
        ? Roles.detectHiddenPool(hiddenInput)
        : null;
      player.strong = state.settings.highlightStrong && Roles.isStrong({
        elo: player.elo,
        summary,
        analysis: player.roleAnalysis
      });
      player.stale = !!(bundle.history.stale || bundle.seasons.stale || bundle.rounds.stale
        || bundle.lifetime?.stale || state.lifetimeStale);
    } catch (error) {
      if (!isCurrentPlayer(player)) return;
      player.error = error?.message || String(error);
      player.loaded = true;
    } finally {
      if (!isCurrentPlayer(player)) return;
      const needsRating = state.settings.showRating && !player.ratingRequested && !!player.id;
      player.loading = false;
      renderNativeCards();
      if (needsRating && player.loaded) void loadPlayer(player);
    }
  }

  function resetMatchState() {
    clearTimeout(state.retryTimer);
    state.loadToken += 1;
    state.payload = null;
    state.teams = [];
    state.players.clear();
    state.domPlayers.clear();
    state.rowBindings.clear();
    state.loading = false;
    state.metaLoading = false;
    state.matchError = null;
    state.mapId = null;
    state.mapSince = 0;
    state.lastMetaRefreshAt = 0;
    state.isCaptain = false;
    state.vetoBanKeys.clear();
    state.vetoCancelledKeys.clear();
    state.lifetimePromise = null;
    state.lifetimeStale = false;
    cancelVeto("");
    clearNativeDecorations();
  }

  async function refreshMatchMetadata() {
    if (!state.matchId || state.metaLoading || state.mapId) return;
    state.metaLoading = true;
    state.lastMetaRefreshAt = Date.now();
    try {
      const result = await Api.getMatch(state.matchId, { force: true });
      if (!state.matchId) return;
      state.payload = result.data;
      updateCaptainState();
      const mapId = Maps.extractPickedMap(result.data) || Maps.detectMapFromDom(document);
      if (mapId && mapId !== state.mapId) {
        state.mapId = mapId;
        state.mapSince = Date.now();
      }
    } catch {
      // Map detection retries on a later tick; player data remains usable.
    } finally {
      state.metaLoading = false;
    }
  }

  function domPlayerForRow(row) {
    const nickname = NativeDom.nicknameElement(row)?.textContent?.trim();
    if (!nickname) return null;
    const key = NativeDom.normalizeNickname(nickname);
    let player = state.domPlayers.get(key);
    const eloNode = NativeDom.findEloElement(row, null);
    const elo = NativeDom.numberFromText(eloNode?.textContent);
    if (!player) {
      player = {
        id: null,
        nickname,
        elo,
        loading: false,
        loaded: false,
        ratingLoaded: false,
        ratingRequested: false,
        error: null,
        summary: null,
        peak: null,
        peakApproximate: false,
        rating: null,
        swing: null,
        activatedAt: null,
        lifetimeMatches: null,
        roleAnalysis: null,
        roleComparison: null,
        hiddenPool: null,
        strong: false,
        stale: false,
        partialErrors: []
      };
      state.domPlayers.set(key, player);
    } else {
      player.nickname = nickname;
      if (elo !== null) player.elo = elo;
    }
    return player;
  }

  function rowsWithPlayers() {
    const rows = NativeDom.allNativeRows(document);
    const bindings = [];
    if (!state.teams.length) {
      if (state.loading) return bindings;
      for (const row of rows) {
        const player = domPlayerForRow(row);
        if (player) bindings.push({ row, player });
      }
      return bindings;
    }

    const used = new Set();
    for (let teamIndex = 0; teamIndex < state.teams.length; teamIndex += 1) {
      const team = state.teams[teamIndex];
      const teamRows = NativeDom.teamRows(document, teamIndex, team.players.length || 5);
      team.players.forEach((player) => {
        const row = NativeDom.findRowForPlayer(player, teamRows);
        if (!row || used.has(row)) return;
        used.add(row);
        bindings.push({ row, player });
      });
    }
    return bindings;
  }

  function nativeCell(label, value, digits = 0, gradeKey = "", title = "") {
    const formatted = Stats.format(value, digits);
    return el("div", { className: "flp-native-cell", title: title || undefined }, [
      el("span", {
        className: `flp-native-value ${Stats.grade(gradeKey, value)}`,
        text: formatted
      }),
      el("span", { className: "flp-native-label", text: label })
    ]);
  }

  function formBadges(form) {
    if (!form) return el("span", { className: "flp-native-form", text: "—", title: "Последние результаты ещё неизвестны" });
    const wrap = el("span", { className: "flp-native-form", title: "Последние результаты: слева самые новые" });
    for (const result of form.split("").slice(0, 10)) {
      const kind = result === "W" ? "win" : result === "L" ? "loss" : "unknown";
      wrap.appendChild(el("span", { className: `flp-form-badge ${kind}`, text: result }));
    }
    return wrap;
  }

  function recordCell(summary) {
    return el("div", { className: "flp-native-cell", title: `${summary.wins} побед / ${summary.losses} поражений` }, [
      el("span", { className: "flp-native-value" }, [
        el("span", { className: "flp-win", text: String(summary.wins) }),
        el("span", { className: "flp-record-sep", text: "–" }),
        el("span", { className: "flp-loss", text: String(summary.losses) })
      ]),
      el("span", { className: "flp-native-label", text: "W–L" })
    ]);
  }

  function playerBadges(player) {
    const badges = [];
    if (state.settings.highlightStrong && player.strong) {
      badges.push(el("span", {
        class: "flp-player-badge strong",
        text: "STRONG",
        title: "Высокий Elo или результат заметно выше ожидаемого для своего уровня."
      }));
    }
    if (state.settings.showHiddenPool && player.hiddenPool) {
      badges.push(el("span", {
        class: `flp-player-badge hidden ${player.hiddenPool.level}`,
        text: player.hiddenPool.label,
        title: `Возможные признаки: ${player.hiddenPool.signals.join(", ")}. Это не доказательство.`
      }));
    }
    return el("span", { class: "flp-player-badges" }, badges);
  }

  function roleBar(player) {
    const analysis = player.roleAnalysis;
    if (!state.settings.showRoleAnalysis || !analysis?.ready) return null;
    const comparison = player.roleComparison;
    const width = `${Math.round((analysis.roleLevel || 0) * 10)}%`;
    return el("div", {
      class: "flp-role-block",
      title: Roles.tooltip(analysis, comparison)
    }, [
      el("div", { class: "flp-role-top" }, [
        el("span", { class: "flp-role-name", text: analysis.roleLabel }),
        el("span", { class: "flp-role-level", text: `Role ${analysis.roleLevel.toFixed(1)}/10` }),
        el("span", {
          class: "flp-role-compare",
          text: comparison?.sample >= 2 ? `${comparison.label} • ±150` : "мало данных"
        })
      ]),
      el("div", { class: "flp-role-track", role: "meter", "aria-valuemin": "0", "aria-valuemax": "10", "aria-valuenow": String(analysis.roleLevel) }, [
        el("span", { class: "flp-role-fill", style: `width:${width}` })
      ])
    ]);
  }

  function renderNativeStats(host, player) {
    const summary = player.summary;
    const loading = player.loading && !summary;
    const unavailable = !loading && !summary;
    const sample = summary ? `${summary.matches}/30` : unavailable ? "нет данных" : "…";
    const header = el("div", { className: "flp-native-header" }, [
      el("span", {
        className: "flp-native-caption",
        text: state.matchError ? "FACEIT Lobby+ • по карточке" : "FACEIT Lobby+ • 30 матчей"
      }),
      el("span", { className: "flp-native-sample", text: sample }),
      formBadges(summary?.form),
      playerBadges(player),
      el("button", {
        type: "button",
        className: "flp-native-refresh",
        text: "↻",
        title: "Обновить статистику игрока",
        "aria-label": "Обновить статистику игрока",
        onClick: (event) => {
          event.preventDefault();
          event.stopPropagation();
          loadPlayer(player, true);
        }
      })
    ]);

    const cells = [];
    if (state.settings.showStats) {
      if (summary) {
        cells.push(
          recordCell(summary),
          nativeCell("WR", summary.winRate, 0, "winRate", "Win rate по известным результатам"),
          nativeCell("K/D", summary.kd, 2, "kd", "Суммарные kills / deaths"),
          nativeCell("K/R", summary.kr, 2, "kr", "Суммарные kills / rounds"),
          nativeCell("ADR", summary.adr, 1, "adr", "Average Damage per Round, взвешен по раундам"),
          nativeCell("HS%", summary.hs, 1, "", "Headshots / kills")
        );
      } else {
        for (const label of ["W–L", "WR", "K/D", "K/R", "ADR", "HS%"]) {
          cells.push(el("div", { className: "flp-native-cell" }, [
            el("span", { className: "flp-native-value flp-muted", text: "—" }),
            el("span", { className: "flp-native-label", text: label })
          ]));
        }
      }
    }
    if (state.settings.showRating) {
      if (!loading && player.ratingLoaded) {
        cells.push(nativeCell("Rating", player.rating, 2, "rating", "Средний FACEIT Rating за последние 30 матчей"));
      } else {
        cells.push(el("div", { className: "flp-native-cell" }, [
          el("span", { className: "flp-native-value flp-muted", text: loading || !player.ratingLoaded ? "…" : "—" }),
          el("span", { className: "flp-native-label", text: "Rating" })
        ]));
      }
    }

    const grid = el("div", { className: "flp-native-grid" }, cells);
    const coverage = summary?.matches < 30 && summary
      ? ` • доступно ${summary.matches} из 30`
      : "";
    host.classList.toggle("is-loading", loading);
    host.classList.toggle("is-error", unavailable);
    host.setAttribute("aria-label", `FACEIT Lobby+: статистика ${player.nickname}`);
    host.title = [playerTitle(player), state.matchError].filter(Boolean).join(" ") || `Статистика FACEIT${coverage}`;
    const role = roleBar(player);
    host.replaceChildren(...[header, role, grid].filter(Boolean));
  }

  function peakText(player) {
    if (!player || (player.loading && player.peak === null)) return "Макс. Elo: …";
    if (player.peak === null) return "Макс. Elo: —";
    return `Макс. Elo: ${player.peakApproximate ? "≥" : ""}${Stats.format(player.peak)}`;
  }

  function peakTitle(player) {
    if (player?.peakApproximate) {
      return "Нижняя оценка максимума Elo по доступной истории. FACEIT не отдал полный elo_highest по сезонам.";
    }
    if (player?.peak !== null && player?.peak !== undefined) {
      return "Максимальный Elo по elo_highest сезонов FACEIT и последним 100 матчам.";
    }
    return player?.error || "Максимальный Elo пока недоступен.";
  }

  function placeAfterNativeElo(anchor, marker) {
    const parent = anchor.parentElement;
    const view = anchor.ownerDocument.defaultView;
    const style = view?.getComputedStyle(parent);
    if (style?.display.includes("flex") && style.flexDirection !== "column") {
      marker.classList.add("is-inline");
    }
    anchor.insertAdjacentElement("afterend", marker);
  }

  function renderNativePeak(row, player) {
    const existing = row.querySelector("[data-flp-native-peak]");
    if (!state.settings.showPeak) {
      existing?.remove();
      return;
    }
    const anchor = NativeDom.findEloElement(row, player.elo);
    if (!anchor) {
      existing?.remove();
      return;
    }
    if (existing
      && existing.getAttribute("data-flp-native-peak") === playerKey(player)
      && existing.previousElementSibling === anchor) {
      existing.textContent = peakText(player);
      existing.title = peakTitle(player);
      return;
    }
    existing?.remove();
    const marker = el("span", {
      class: "flp-native-peak",
      dataset: { flpNativePeak: playerKey(player) },
      text: peakText(player),
      title: peakTitle(player),
      role: "note"
    });
    marker.setAttribute("data-flp-native-peak", playerKey(player));
    placeAfterNativeElo(anchor, marker);
  }

  function renderNativeCards() {
    if (!state.matchId || !state.settings) return;
    const showStats = state.settings.showStats || state.settings.showRating;
    const players = allPlayers();
    for (const player of players) {
      if (!player.roleAnalysis?.ready) continue;
      const peers = players
        .filter((peer) => peer !== player)
        .map((peer) => ({ elo: peer.elo, analysis: peer.roleAnalysis }));
      player.roleComparison = Roles.compareToPeers(player.roleAnalysis, peers);
      player.strong = state.settings.highlightStrong && Roles.isStrong({
        elo: player.elo,
        summary: player.summary,
        analysis: player.roleAnalysis,
        comparison: player.roleComparison
      });
    }
    for (const { row, player } of rowsWithPlayers()) {
      row.classList.toggle("flp-strong-player", !!(state.settings.highlightStrong && player.strong));
      let host = row.querySelector("[data-flp-native-stats]");
      if (host && host.getAttribute("data-flp-native-stats") !== playerKey(player)) {
        host.remove();
        host = null;
      }
      if (showStats) {
        if (!host) {
          host = el("div", {
            class: "flp-native-stats",
            dataset: { flpNativeStats: playerKey(player) },
            role: "note"
          });
          host.setAttribute("data-flp-native-stats", playerKey(player));
          host.addEventListener("click", (event) => event.stopPropagation());
          row.appendChild(host);
        }
        renderNativeStats(host, player);
      } else {
        host?.remove();
      }
      renderNativePeak(row, player);
      state.rowBindings.set(row, player);
      if (!state.teams.length && !player.loading && !player.loaded) void loadPlayer(player);
    }
    for (const [row, player] of state.rowBindings) {
      if (!row.isConnected || !isCurrentPlayer(player)) state.rowBindings.delete(row);
    }
  }

  function clearNativeDecorations() {
    document.querySelectorAll("[data-flp-native-stats], [data-flp-native-peak]").forEach((node) => node.remove());
    document.querySelectorAll(".flp-strong-player").forEach((node) => node.classList.remove("flp-strong-player"));
  }

  function clearProfilePeak() {
    state.profilePeakOwner?.element.remove();
    state.profilePeakOwner = null;
  }

  function renderProfilePeak() {
    if (!state.profileNickname || !state.settings?.showPeak) {
      clearProfilePeak();
      return;
    }
    const profile = state.profile;
    if (!profile) return;
    const owner = state.profilePeakOwner;
    const anchor = owner?.anchor.isConnected
      ? owner.anchor
      : NativeDom.findProfileEloElement(document, profile.elo);
    if (!anchor) return;

    if (owner && owner.element.isConnected && owner.nickname === state.profileNickname && owner.anchor === anchor) {
      owner.element.textContent = peakText(profile);
      owner.element.title = peakTitle(profile);
      return;
    }

    clearProfilePeak();
    const marker = el("span", {
      class: "flp-profile-peak",
      text: peakText(profile),
      title: peakTitle(profile),
      role: "note"
    });
    marker.setAttribute("data-flp-profile-peak", state.profileNickname);
    placeAfterNativeElo(anchor, marker);
    state.profilePeakOwner = { nickname: state.profileNickname, anchor, element: marker };
  }

  async function loadProfile(nickname, force = false) {
    const token = ++state.profileToken;
    state.profile = null;
    state.profileError = null;
    clearProfilePeak();
    try {
      const result = await Api.getPlayerByNickname(nickname, { force });
      if (token !== state.profileToken || state.profileNickname !== nickname) return;
      const payload = result.data?.payload || result.data;
      if (!payload?.id) throw new Error("FACEIT не вернул профиль игрока.");
      const profile = {
        id: payload.id,
        nickname: payload.nickname || nickname,
        elo: Stats.toNumber(payload.games?.cs2?.faceit_elo ?? payload.games?.cs2?.faceitElo),
        loading: true,
        loaded: false,
        peak: null,
        peakApproximate: false,
        error: null,
        partialErrors: [],
        stale: false
      };
      state.profile = profile;
      renderProfilePeak();

      const bundle = await Api.getPeakBundle(profile.id, { force });
      if (token !== state.profileToken || state.profileNickname !== nickname) return;
      const seasonPeak = Stats.peakFromSeasons(bundle.seasons.data);
      const historyPeak = Stats.peakFromHistory(bundle.history.data);
      const combined = Stats.combinePeak(seasonPeak, historyPeak, !!bundle.seasons.data);
      profile.peak = Math.max(combined.peak || 0, profile.elo || 0) || null;
      profile.peakApproximate = combined.peak === null
        ? profile.peak !== null
        : combined.approximate;
      profile.partialErrors = [...new Set([bundle.history.error, bundle.seasons.error].filter(Boolean))];
      profile.stale = !!(bundle.history.stale || bundle.seasons.stale);
      profile.loaded = true;
      profile.loading = false;
      renderProfilePeak();
    } catch (error) {
      if (token !== state.profileToken || state.profileNickname !== nickname) return;
      state.profileError = error?.message || String(error);
      state.profile = {
        id: null,
        nickname,
        elo: null,
        loading: false,
        loaded: true,
        peak: null,
        peakApproximate: false,
        error: state.profileError,
        partialErrors: [],
        stale: false
      };
      renderProfilePeak();
    }
  }

  function scheduleScan() {
    if (state.scanTimer !== null) return;
    state.scanTimer = setTimeout(() => {
      state.scanTimer = null;
      renderNativeCards();
      renderProfilePeak();
    }, SCAN_DEBOUNCE_MS);
  }

  function autoAcceptTick() {
    if (!state.settings?.autoAccept) return;
    const modals = [...document.querySelectorAll('.FuseModalPortal, [role="dialog"], [class*="MatchCheckInModal"]')]
      .filter(NativeDom.isVisible);
    for (const modal of modals) {
      const classText = `${modal.className || ""} ${modal.querySelector("[class*='MatchCheckInModal']")?.className || ""}`;
      const text = (modal.textContent || "").replace(/\s+/g, " ").trim();
      const isCheckIn = /MatchCheckInModal/i.test(classText)
        || /match\s*(found|ready)|ready\s*check|accept\s*(the\s*)?match|принять\s*матч|подтвердить\s*участие|матч\s*готов/i.test(text);
      if (!isCheckIn) continue;

      const buttons = [...modal.querySelectorAll("button")].filter(NativeDom.isVisible);
      const accept = buttons.find((button) => {
        const label = (button.textContent || button.getAttribute("aria-label") || button.title || "").replace(/\s+/g, " ").trim().toLowerCase();
        if (!label || /decline|cancel|отказ|отклон|позже/.test(label)) return false;
        return /^(accept|ready|ready up|accept match|принять|принять матч|готов|готов к матчу|готовность|подтвердить|подтвердить участие|в бой)$/.test(label);
      });
      if (!accept || state.accepting.has(accept)) continue;
      state.accepting.add(accept);
      setTimeout(() => {
        if (!NativeDom.isVisible(accept) || !state.settings?.autoAccept) return;
        accept.click();
        if (state.settings.notifyAutoAccept) {
          chrome.runtime.sendMessage({
            type: "notify",
            title: "FACEIT Lobby+",
            message: "Матч принят автоматически."
          }).catch(() => {});
        }
      }, state.settings.autoAcceptDelayMs);
    }
  }

  function cancelVeto() {
    const pending = state.vetoPending;
    if (!pending) return;
    clearTimeout(pending.timeout);
    clearInterval(pending.interval);
    pending.notice?.remove();
    state.vetoPending = null;
  }

  function scheduleVeto(target) {
    if (state.vetoPending) return;
    const key = `${state.matchId}:${target.mapId}`;
    if (state.vetoBanKeys.has(key) || state.vetoCancelledKeys.has(key)) return;
    const mapName = Maps.mapName(target.mapId);
    const notice = el("div", { class: "flp-veto-notice" }, [
      el("span", { class: "flp-veto-text", text: `Авто-бан ${mapName}` }),
      el("span", { class: "flp-veto-countdown", text: `${Math.ceil(state.settings.autoBanDelayMs / 1000)}с` }),
      el("button", {
        type: "button",
        class: "flp-veto-cancel",
        text: "Отмена",
        onClick: (event) => {
          event.preventDefault();
          event.stopPropagation();
          state.vetoCancelledKeys.add(key);
          cancelVeto();
        }
      })
    ]);
    target.item.appendChild(notice);
    const delay = state.settings.autoBanDelayMs;
    const pending = {
      key,
      matchId: state.matchId,
      mapId: target.mapId,
      item: target.item,
      button: target.button,
      notice,
      deadline: Date.now() + delay,
      timeout: null,
      interval: null
    };
    state.vetoPending = pending;
    pending.interval = setInterval(() => {
      const left = Math.max(0, pending.deadline - Date.now());
      const countdown = notice.querySelector(".flp-veto-countdown");
      if (countdown) countdown.textContent = `${Math.ceil(left / 1000)}с`;
    }, 200);
    pending.timeout = setTimeout(async () => {
      clearInterval(pending.interval);
      if (state.vetoPending !== pending) return;
      const countdown = notice.querySelector(".flp-veto-countdown");
      if (countdown) countdown.textContent = "проверка";
      try {
        // Re-check both identities immediately before the click. Cached lobby
        // data is not sufficient proof of captaincy at the moment of a ban.
        const [matchResult, selfResult] = await Promise.all([
          Api.getMatch(pending.matchId, { force: true }),
          Api.getCurrentUser({ force: true })
        ]);
        if (state.vetoPending !== pending) return;
        if (!state.settings.autoBan || state.matchId !== pending.matchId) {
          cancelVeto();
          return;
        }
        state.payload = matchResult.data;
        const selfPayload = selfResult.data?.payload || selfResult.data;
        state.selfId = selfPayload?.id || selfPayload?.user?.id || null;
        updateCaptainState();
        if (state.vetoPending !== pending || !state.isCaptain) return;
        const stillEnabled = pending.button.isConnected
          && !pending.button.disabled
          && NativeDom.isVisible(pending.button)
          && NativeDom.isVisible(pending.item);
        if (!stillEnabled) {
          cancelVeto();
          return;
        }
        state.vetoBanKeys.add(key);
        pending.button.click();
        state.vetoPending = null;
        notice.remove();
      } catch {
        // A failed identity/captain check must never result in a ban.
        cancelVeto();
      }
    }, delay);
  }

  function autoBanTick() {
    if (!state.settings?.autoBan || !state.matchId || state.vetoPending) return;
    if (NativeDom.parseRoomMatchId(location.href) !== state.matchId) return;
    if (!state.selfId) {
      void ensureSelfId();
      return;
    }
    if (!state.isCaptain) return;
    const items = [...document.querySelectorAll('div[data-testid="matchPreference"]')]
      .filter(NativeDom.isVisible);
    if (!items.length) return;
    const target = Veto.pickTarget(items, state.settings.autoBanMaps, Maps.MAPS, NativeDom.isVisible);
    if (target) scheduleVeto(target);
  }

  function findTeamChatInput() {
    const exact = document.querySelector('textarea[placeholder^="Message team"]');
    if (NativeDom.isVisible(exact)) return exact;

    const candidates = [
      ...document.querySelectorAll("textarea, [contenteditable='true'], [role='textbox']")
    ].filter(NativeDom.isVisible);
    return candidates.find((node) => {
      const hint = [
        node.getAttribute("placeholder"),
        node.getAttribute("aria-label"),
        node.getAttribute("data-placeholder"),
        node.getAttribute("title")
      ].filter(Boolean).join(" ");
      return /message\s*team|team\s*chat|командн\s*чат|чат\s*команды|сообщение\s*команде/i.test(hint);
    }) || null;
  }

  function setInputValue(input, value) {
    if (input instanceof HTMLTextAreaElement || input instanceof HTMLInputElement) {
      const prototype = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(prototype, "value")?.set;
      if (setter) setter.call(input, value);
      else input.value = value;
    } else {
      input.textContent = value;
    }
    input.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: value }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function inputValue(input) {
    return input instanceof HTMLTextAreaElement || input instanceof HTMLInputElement
      ? input.value
      : input.textContent || "";
  }

  function findSendButton(input) {
    const container = input.closest("form") || input.parentElement?.parentElement || input.parentElement;
    if (!container) return null;
    return [...container.querySelectorAll("button")]
      .filter(NativeDom.isVisible)
      .find((button) => {
        const label = [
          button.textContent,
          button.getAttribute("aria-label"),
          button.getAttribute("title"),
          button.getAttribute("data-testid")
        ].filter(Boolean).join(" ").trim().toLowerCase();
        return /^(send|отправить|отправка|→|➤)$/.test(label) || /send|отправ/i.test(label);
      }) || null;
  }

  function pressEnter(input) {
    const init = { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true };
    input.dispatchEvent(new KeyboardEvent("keydown", init));
    input.dispatchEvent(new KeyboardEvent("keypress", init));
    input.dispatchEvent(new KeyboardEvent("keyup", init));
  }

  async function sendTeamChatMessage(message) {
    const input = findTeamChatInput();
    if (!input || inputValue(input).trim()) return false;
    input.focus();
    setInputValue(input, message);
    await new Promise((resolve) => setTimeout(resolve, 100));
    const sendButton = findSendButton(input);
    if (sendButton) sendButton.click();
    else pressEnter(input);
    return true;
  }

  async function hasSentCall(key) {
    if (state.sentCalls.has(key)) return true;
    try {
      const data = await chrome.storage.local.get(key);
      return Number.isFinite(data?.[key]);
    } catch {
      return false;
    }
  }

  async function markCallSent(key) {
    state.sentCalls.add(key);
    try {
      await chrome.storage.local.set({ [key]: Date.now() });
    } catch {
      // In-memory state still prevents duplicates for this page load.
    }
  }

  async function autoCallTick() {
    if (!state.settings?.autoCall || !state.matchId || state.autoCallRunning) return;
    state.autoCallRunning = true;
    try {
      const mapId = state.mapId || Maps.extractPickedMap(state.payload) || Maps.detectMapFromDom(document);
      if (!mapId) return;
      if (mapId !== state.mapId) {
        state.mapId = mapId;
        state.mapSince = Date.now();
      }
      if (!state.mapSince) state.mapSince = Date.now();
      if (Date.now() - state.mapSince < state.settings.autoCallDelayMs) return;

      const key = `${SENT_PREFIX}${state.matchId}:${mapId}`;
      if (await hasSentCall(key)) return;
      const message = Maps.getCallText(mapId, state.settings.customCalls);
      if (!message) return;
      if (await sendTeamChatMessage(message)) await markCallSent(key);
    } finally {
      state.autoCallRunning = false;
    }
  }

  function tick() {
    autoAcceptTick();
    autoBanTick();
    const matchId = NativeDom.parseRoomMatchId(location.href);
    const profileNickname = NativeDom.parseProfileNickname(location.href);

    if (matchId !== state.matchId) {
      state.matchId = matchId;
      resetMatchState();
      if (matchId) loadMatch();
    }

    if (profileNickname !== state.profileNickname) {
      state.profileNickname = profileNickname;
      state.profileToken += 1;
      state.profile = null;
      state.profileError = null;
      clearProfilePeak();
      if (profileNickname) loadProfile(profileNickname);
    }

    if (matchId) {
      if (!state.loading && !state.teams.length && !state.matchError) loadMatch();
      if (!state.loading && !state.payload && !state.matchError && Date.now() - state.lastMetaRefreshAt > 10000) refreshMatchMetadata();
      autoCallTick();
      if (!state.rowBindings.size) scheduleScan();
    }
    if (profileNickname) renderProfilePeak();
  }

  async function pruneSentMarkers() {
    try {
      const all = await chrome.storage.local.get(null);
      const keys = Object.keys(all).filter((key) => key.startsWith(SENT_PREFIX));
      const expired = keys.filter((key) => !Number.isFinite(all[key]) || Date.now() - all[key] > MAX_SENT_AGE_MS);
      if (expired.length) await chrome.storage.local.remove(expired);
    } catch {
      // Storage may be unavailable in private contexts; duplication is still
      // prevented by state.sentCalls for the current page.
    }
  }

  function installNavigationHooks() {
    const schedule = () => setTimeout(tick, 0);
    for (const method of ["pushState", "replaceState"]) {
      const original = history[method].bind(history);
      history[method] = (...args) => {
        const result = original(...args);
        schedule();
        return result;
      };
    }
    window.addEventListener("popstate", schedule);
    if (window.navigation) window.navigation.addEventListener("currententrychange", schedule);
  }

  function applySettings(settings) {
    const previous = state.settings;
    state.settings = settings;
    if (!settings.autoBan) cancelVeto();
    else void ensureSelfId();
    renderNativeCards();
    renderProfilePeak();
    if (settings.showRating && previous && !previous.showRating) {
      for (const player of allPlayers()) {
        if (player.loaded && !player.ratingLoaded) loadPlayer(player);
      }
    }
    if (previous) {
      const needsAnalysis = settings.showRoleAnalysis || settings.highlightStrong || settings.showHiddenPool;
      const hadAnalysis = previous.showRoleAnalysis || previous.highlightStrong || previous.showHiddenPool;
      if ((needsAnalysis && !hadAnalysis) || (settings.showHiddenPool && !previous.showHiddenPool)) {
        if (settings.showHiddenPool && state.teams.length) state.lifetimePromise = hydrateLifetimeStats();
        for (const player of allPlayers()) {
          if (player.loaded) loadPlayer(player);
        }
      }
    }
  }

  async function init() {
    state.settings = await Settings.getSettings();
    if (state.settings.autoBan) void ensureSelfId();
    Settings.onSettingsChanged(applySettings);
    installNavigationHooks();

    const observer = new MutationObserver((mutations) => {
      const relevant = mutations.some((mutation) => {
        const target = mutation.target;
        if (target?.closest?.("[data-flp-native-stats], [data-flp-native-peak], [data-flp-profile-peak]")) return false;
        return [...mutation.addedNodes].some((node) => {
          if (!(node instanceof Element)) return false;
          if (node.matches("[data-flp-native-stats], [data-flp-native-peak], [data-flp-profile-peak]")) return false;
          return !node.querySelector("[data-flp-native-stats], [data-flp-native-peak], [data-flp-profile-peak]");
        });
      });
      if (relevant) scheduleScan();
    });
    observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });

    pruneSentMarkers();
    tick();
    setInterval(tick, 1000);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();
})();
