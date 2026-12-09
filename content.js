(() => {
  "use strict";

  const Settings = globalThis.FaceitLobbySettings;
  const Stats = globalThis.FaceitLobbyStats;
  const Maps = globalThis.FaceitLobbyMaps;
  const Api = globalThis.FaceitLobbyApi;
  const NativeDom = globalThis.FaceitLobbyNativeDom;
  const Roles = globalThis.FaceitLobbyRoles;
  const Veto = globalThis.FaceitLobbyVeto;
  const Benchmark = globalThis.FaceitLobbyBenchmark;
  const Connect = globalThis.FaceitLobbyConnect;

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
    acceptCancelled: new WeakSet(),
    acceptPending: null,
    notifiedReady: new Set(),
    copiedConnect: new Set(),
    connectAttempts: new Map(),
    autoCallRunning: false,
    retryTimer: null,
    scanTimer: null,
    profile: null,
    profileError: null,
    profilePeakOwner: null,
    profileLevelOwner: null,
    profileRoleOwner: null,
    selfId: null,
    selfProfile: null,
    selfLoading: false,
    selfPromise: null,
    benchmark: null,
    benchmarkPromise: null,
    benchmarkError: null,
    selfHistoryPromise: null,
    encounters: new Map(),
    mappingPromise: null,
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
              level: Stats.displayLevel(Stats.toNumber(player.skillLevel ?? player.skill_level), Stats.toNumber(player.elo)),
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
              lifetime: null,
              encounter: null,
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
    if (player.encounter) {
      parts.push(`Встречи в вашей истории: вместе ${player.encounter.withCount}, против ${player.encounter.againstCount}.`);
    }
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
    const level = Stats.toNumber(payload.games?.cs2?.skill_level ?? payload.games?.cs2?.skillLevel);
    if (level !== null && level >= 1 && level <= 20) player.level = Stats.displayLevel(level, elo ?? player.elo);
  }

  function updateCaptainState() {
    state.isCaptain = Veto.isCaptain(state.payload, state.selfId);
    if (!state.isCaptain) cancelVeto("Капитан изменён.");
  }

  async function ensureSelfId() {
    if (state.selfPromise) return state.selfPromise;
    if (state.selfId) return state.selfId;
    state.selfLoading = true;
    state.selfPromise = (async () => {
      try {
        const result = await Api.getCurrentUser();
        const payload = result.data?.payload || result.data;
        state.selfProfile = payload || null;
        state.selfId = payload?.id || payload?.user?.id || null;
        updateCaptainState();
        return state.selfId;
      } catch {
        state.selfId = null;
        state.isCaptain = false;
        return null;
      } finally {
        state.selfLoading = false;
      }
    })();
    return state.selfPromise;
  }

  function ensureStatMapping() {
    if (state.mappingPromise) return state.mappingPromise;
    state.mappingPromise = Api.getStatMapping()
      .then((result) => Stats.configureMapping(result.data))
      .catch(() => 0);
    return state.mappingPromise;
  }

  function needsLifetimeStats() {
    return !!(state.settings?.showHiddenPool || state.settings?.showRoleAnalysis || state.settings?.highlightStrong);
  }

  function refreshRoleAnalysis(player) {
    if (!player?.summary) return;
    const enabled = state.settings.showRoleAnalysis || state.settings.highlightStrong || state.settings.showHiddenPool;
    player.roleAnalysis = enabled
      ? Roles.analyze({ summary: player.summary, lifetime: player.lifetime, elo: player.elo, rating: player.rating })
      : null;
    if (state.settings.showHiddenPool) {
      player.hiddenPool = Roles.detectHiddenPool({
        activatedAt: player.activatedAt,
        lifetimeMatches: player.lifetimeMatches,
        elo: player.elo,
        summary: player.summary,
        rating: player.rating,
        analysis: player.roleAnalysis
      });
    }
    applyBenchmarkComparisons();
  }

  async function hydrateLifetimeStats(force = false) {
    const matchId = state.matchId;
    const targets = allPlayers().filter((player) => player.id);
    if (!matchId || !targets.length || !needsLifetimeStats()) return;
    if (!force && state.lifetimeStale && targets.every((player) => player.lifetime !== null)) return;
    try {
      const result = await Api.getLifetimeBundle(matchId, targets.map((player) => player.id), { force });
      if (state.matchId !== matchId) return;
      const counts = Api.parseLifetimeBulk(result.data);
      const details = Api.parseLifetimeBulkDetails(result.data);
      state.lifetimeStale = !!result.stale;
      for (const player of targets) {
        if (!isCurrentPlayer(player)) continue;
        const count = counts.get(String(player.id));
        if (Number.isFinite(count)) player.lifetimeMatches = count;
        const lifetime = Stats.parseLifetimeMetrics(details.get(String(player.id)));
        if (lifetime) player.lifetime = lifetime;
      }
    } catch {
      // Missing lifetime evidence must never create a hidden-pool label.
      state.lifetimeStale = false;
    }
  }

  function applyEncounters() {
    for (const player of allPlayers()) {
      player.encounter = state.settings.showEncounters ? state.encounters.get(String(player.id)) || null : null;
    }
  }

  async function ensureSelfHistory() {
    if (!state.settings?.showEncounters && !state.settings?.showGlobalBenchmark) return null;
    const selfId = await ensureSelfId();
    if (!selfId) return null;
    if (state.selfHistoryPromise) return state.selfHistoryPromise;
    state.selfHistoryPromise = (async () => {
      try {
        const result = await Api.getMatchHistory(selfId);
        const matches = Stats.parseMatchHistory(result.data);
        state.encounters = Stats.buildEncounters(matches, selfId);
        applyEncounters();
        renderNativeCards();
        return matches;
      } catch {
        return null;
      }
    })();
    return state.selfHistoryPromise;
  }

  function selfElo() {
    const fromProfile = Stats.toNumber(state.selfProfile?.games?.cs2?.faceit_elo ?? state.selfProfile?.games?.cs2?.faceitElo);
    if (fromProfile !== null) return fromProfile;
    return allPlayers().find((player) => player.id === state.selfId)?.elo ?? null;
  }

  async function ensureBenchmark() {
    if (!state.settings?.showGlobalBenchmark || (!state.settings?.showRoleAnalysis && !state.settings?.highlightStrong)) return;
    const selfId = await ensureSelfId();
    if (!selfId || state.benchmarkPromise) return;
    if (state.benchmark?.ready && Date.now() - state.benchmark.builtAt < 6 * 60 * 60 * 1000) return;
    state.benchmarkPromise = (async () => {
      try {
        await ensureStatMapping();
        const benchmark = await Benchmark.buildBenchmark({
          api: Api,
          stats: Stats,
          roles: Roles,
          selfId,
          selfElo: selfElo()
        });
        state.benchmark = benchmark.ready ? benchmark : null;
        state.benchmarkError = benchmark.ready ? null : benchmark.reason;
        applyBenchmarkComparisons();
        renderNativeCards();
        renderProfileLevel();
        renderProfileRole();
      } catch (error) {
        state.benchmarkError = error?.message || String(error);
      } finally {
        state.benchmarkPromise = null;
      }
    })();
    return state.benchmarkPromise;
  }

  function applyBenchmarkComparisons() {
    for (const player of allPlayers()) {
      player.roleComparison = state.settings?.showGlobalBenchmark && player.roleAnalysis?.ready
        ? Benchmark.compare(player.roleAnalysis, state.benchmark, Roles)
        : Roles.compareToEloPeers(player.roleAnalysis, []);
      player.strong = state.settings?.highlightStrong && Roles.isStrong({
        elo: player.elo,
        summary: player.summary,
        analysis: player.roleAnalysis,
        comparison: player.roleComparison
      });
    }
    if (state.profile?.roleAnalysis) {
      state.profile.roleComparison = state.settings?.showGlobalBenchmark
        ? Benchmark.compare(state.profile.roleAnalysis, state.benchmark, Roles)
        : Roles.compareToEloPeers(state.profile.roleAnalysis, []);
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
      void ensureStatMapping();
      void ensureSelfId().then(() => {
        void ensureSelfHistory();
        void ensureBenchmark();
      });
      state.teams = normalizeTeams(result.data);
      state.players = new Map(allPlayers().map((player) => [player.id, player]));
      state.domPlayers.clear();
      state.lifetimeStale = false;
      state.lifetimePromise = needsLifetimeStats() ? hydrateLifetimeStats(force) : null;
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
      await ensureStatMapping();
      if (!isCurrentPlayer(player)) return;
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
      const parsedLifetime = Stats.parseLifetimeMetrics(bundle.lifetime?.data);
      if (parsedLifetime) player.lifetime = parsedLifetime;
      const analysisEnabled = state.settings.showRoleAnalysis
        || state.settings.highlightStrong
        || state.settings.showHiddenPool;
      player.roleAnalysis = analysisEnabled
        ? Roles.analyze({ summary, lifetime: player.lifetime, elo: player.elo, rating: player.rating })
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
      refreshRoleAnalysis(player);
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
        analysis: player.roleAnalysis,
        comparison: player.roleComparison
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
    const nickname = NativeDom.findAnyNickname(row);
    if (!nickname) return null;
    const key = NativeDom.normalizeNickname(nickname);
    let player = state.domPlayers.get(key);
    const eloNode = NativeDom.findEloElement(row, null);
    const elo = NativeDom.numberFromText(eloNode?.textContent);
    const nativeLevel = NativeDom.findSkillLevel(row);
    const level = Stats.displayLevel(nativeLevel, elo);
    if (!player) {
      player = {
        id: null,
        nickname,
        elo,
        level,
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
        lifetime: null,
        encounter: null,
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
      if (level !== null) player.level = level;
    }
    return player;
  }

  function hydratePlayerFromRow(player, row) {
    if (!player || !row) return;
    const elo = NativeDom.numberFromText(NativeDom.findEloElement(row, player.elo)?.textContent);
    const nativeLevel = NativeDom.findSkillLevel(row);
    if (elo !== null) player.elo = elo;
    if (nativeLevel !== null || elo !== null) player.level = Stats.displayLevel(nativeLevel ?? player.level, elo ?? player.elo);
  }

  function rowsWithPlayers() {
    const rows = NativeDom.allNativeRows(document);
    const bindings = [];
    if (!state.teams.length) {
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
        const row = NativeDom.findRowForPlayer(player, teamRows, document);
        if (!row || used.has(row)) return;
        used.add(row);
        hydratePlayerFromRow(player, row);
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
    if (player.country) badges.push(el("span", {
      class: "flp-player-badge country",
      text: String(player.country).toUpperCase(),
      title: "Страна игрока"
    }));
    if (state.settings.showRoleAnalysis && player.roleAnalysis?.ready) badges.push(el("span", {
      class: "flp-player-badge role",
      text: player.roleAnalysis.roleLabel,
      title: Roles.tooltip(player.roleAnalysis, player.roleComparison)
    }));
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
    if (state.settings.showEncounters && player.encounter) {
      const encounter = player.encounter;
      badges.push(el("span", {
        class: "flp-player-badge encounter",
        text: `ВСТРЕЧА ${encounter.total}×`,
        title: `В вашей истории: вместе ${encounter.withCount} (побед ${encounter.withWins}), против ${encounter.againstCount} (побед ${encounter.againstWins}).`
      }));
    }
    return el("span", { class: "flp-player-badges" }, badges);
  }

  function roleBar(player) {
    const analysis = player.roleAnalysis;
    if (!state.settings.showRoleAnalysis || !analysis?.ready) return null;
    const comparison = player.roleComparison;
    const primaryScore = analysis.roleScores?.[analysis.role] ?? analysis.roleLevel * 10;
    const rows = Roles.ROLE_KEYS.map((role) => {
      const score = analysis.roleScores?.[role];
      if (score === null || score === undefined) return null;
      const peer = comparison?.roleComparisons?.[role];
      return el("div", {
        class: `flp-role-row${role === analysis.role ? " is-primary" : ""}`,
        title: peer
          ? `${Roles.ROLE_META[role].label}: ${score}/100; ${peer.label}; медиана ${peer.median}/100; выборка ${peer.sample}.`
          : `${Roles.ROLE_META[role].label}: ${score}/100. Elo-сравнение пока недоступно.`
      }, [
        el("span", { class: "flp-role-key", text: Roles.ROLE_META[role].short }),
        el("span", { class: "flp-role-mini-track", role: "meter", "aria-label": Roles.ROLE_META[role].label, "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": String(score) }, [
          el("span", { class: "flp-role-mini-fill", style: `width:${score}%` })
        ]),
        el("span", { class: "flp-role-score", text: String(score) }),
        el("span", { class: "flp-role-percentile", text: peer ? peer.label : "—" })
      ]);
    }).filter(Boolean);
    const comparisonText = comparison?.sample >= 5
      ? `FACEIT ±${comparison.range} • n=${comparison.sample}`
      : state.benchmarkPromise ? "строим выборку FACEIT…" : "нет Elo-выборки";
    return el("div", {
      class: "flp-role-block",
      title: Roles.tooltip(analysis, comparison)
    }, [
      el("div", { class: "flp-role-top" }, [
        el("span", { class: "flp-role-name", text: analysis.roleLabel }),
        el("span", { class: "flp-role-level", text: `${Math.round(primaryScore)}/100` }),
        el("span", { class: "flp-role-confidence", text: `${analysis.confidence}%` }),
        el("span", { class: "flp-role-compare", text: comparisonText })
      ]),
      el("div", { class: "flp-role-rows" }, rows)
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
    if (summary) {
      if (state.settings.showStats) {
        cells.push(
          nativeCell("Elo", player.elo, 0, "", "Текущее Elo FACEIT"),
          nativeCell("Avg K", summary.avgKills, 1, "", "Среднее количество убийств за матч"),
          recordCell(summary),
          nativeCell("WR", summary.winRate, 0, "winRate", "Win rate по известным результатам"),
          nativeCell("K/D", summary.kd, 2, "kd", "Суммарные kills / deaths"),
          nativeCell("K/R", summary.kr, 2, "kr", "Суммарные kills / rounds"),
          nativeCell("ADR", summary.adr, 1, "adr", "Average Damage per Round, взвешен по раундам"),
          nativeCell("HS%", summary.hs, 1, "", "Headshots / kills")
        );
      }
      if (state.settings.showMapStats) {
        if (state.mapId) {
          const map = summary.mapStats?.[state.mapId];
          cells.push(nativeCell(
            Maps.mapName(state.mapId),
            map?.winRate,
            0,
            "winRate",
            map ? `На карте: ${map.matches} матчей, K/D ${Stats.format(map.kd, 2)}, ADR ${Stats.format(map.adr, 1)}.` : "На этой карте нет матчей в выборке."
          ));
        }
        if (summary.datedMatches > 0) {
          cells.push(nativeCell("24ч KD", summary.kd24h, 2, "kd", `Матчей за 24 часа: ${summary.matches24h}. ADR: ${Stats.format(summary.adr24h, 1)}.`));
        }
      }
    } else if (state.settings.showStats) {
      for (const label of ["Elo", "Avg K", "W–L", "WR", "K/D", "K/R", "ADR", "HS%"]) {
        cells.push(el("div", { className: "flp-native-cell" }, [
          el("span", { className: "flp-native-value flp-muted", text: "—" }),
          el("span", { className: "flp-native-label", text: label })
        ]));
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

  function levelTitle(level, elo) {
    const meta = Stats.levelMeta(level);
    if (!meta) return "Уровень FACEIT недоступен";
    if (level <= 10) return `Уровень FACEIT: ${level} из 10`;
    const range = meta.max === null ? `${Stats.format(meta.min)}+ Elo` : `${Stats.format(meta.min)}–${Stats.format(meta.max)} Elo`;
    return `Неофициальный EXT-уровень ${level} • ${range}${elo !== null && elo !== undefined ? ` • текущее Elo ${Stats.format(elo)}` : ""}`;
  }

  function renderNativeLevel(row, player) {
    const existing = row.querySelector("[data-flp-native-level]");
    const level = Stats.displayLevel(player?.level, player?.elo);
    if (!state.settings.showLevels || !Number.isInteger(level) || level < 1 || level > 20) {
      existing?.remove();
      return;
    }
    const anchor = NativeDom.findNicknameElement(row, player.nickname) || NativeDom.findAnyNickname(row);
    const anchorElement = typeof anchor === "string" ? null : anchor;
    if (!anchorElement && !row) return;
    if (existing && existing.getAttribute("data-flp-native-level") === playerKey(player)
      && existing.getAttribute("data-level") === String(level)) {
      existing.textContent = `Ур. ${level}`;
      existing.title = levelTitle(level, player.elo);
      existing.style.setProperty("--flp-level-color", Stats.levelColor(level));
      return;
    }
    existing?.remove();
    const marker = el("span", {
      class: `flp-native-level${level > 10 ? " is-extended" : ""}`,
      text: `Ур. ${level}`,
      title: levelTitle(level, player.elo),
      role: "note"
    });
    marker.setAttribute("data-flp-native-level", playerKey(player));
    marker.setAttribute("data-level", String(level));
    marker.setAttribute("aria-label", levelTitle(level, player.elo));
    marker.style.setProperty("--flp-level-color", Stats.levelColor(level));
    if (anchorElement?.parentElement) anchorElement.parentElement.insertBefore(marker, anchorElement.nextSibling);
    else row.appendChild(marker);
  }

  function renderNativeCards() {
    if (!state.matchId || !state.settings) return;
    const showStats = state.settings.showStats || state.settings.showRating || state.settings.showRoleAnalysis
      || state.settings.showMapStats || state.settings.showEncounters || state.settings.showHiddenPool;
    applyBenchmarkComparisons();
    for (const { row, player } of rowsWithPlayers()) {
      const compact = !row.querySelector('[class*="ListContentPlayer__Body"]');
      row.classList.add("flp-native-row");
      row.classList.toggle("flp-strong-player", !!(state.settings.highlightStrong && player.strong));
      row.classList.toggle("flp-compact-row", compact);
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
        host.classList.toggle("is-compact", compact);
        renderNativeStats(host, player);
      } else {
        host?.remove();
      }
      renderNativeLevel(row, player);
      state.rowBindings.set(row, player);
      if (!state.teams.length && !player.loading && !player.loaded) void loadPlayer(player);
    }
    for (const [row, player] of state.rowBindings) {
      if (!row.isConnected || !isCurrentPlayer(player)) state.rowBindings.delete(row);
    }
  }

  function clearNativeDecorations() {
    document.querySelectorAll("[data-flp-native-stats], [data-flp-native-peak], [data-flp-native-level]").forEach((node) => node.remove());
    document.querySelectorAll(".flp-strong-player").forEach((node) => node.classList.remove("flp-strong-player"));
  }

  function clearProfilePeak() {
    state.profilePeakOwner?.element.remove();
    state.profilePeakOwner = null;
  }

  function clearProfileLevel() {
    state.profileLevelOwner?.element.remove();
    state.profileLevelOwner = null;
  }

  function clearProfileRole() {
    state.profileRoleOwner?.element.remove();
    state.profileRoleOwner = null;
  }

  function renderProfilePeak() {
    if (!state.profileNickname || !state.settings?.showPeak) {
      clearProfilePeak();
      return;
    }
    const profile = state.profile;
    if (!profile) return;
    const owner = state.profilePeakOwner;
    let anchor = owner?.anchor.isConnected ? owner.anchor : null;
    if (anchor?.closest('[class*="MatchHistory"], [class*="MatchTable"], table[class*="Match"]')) anchor = null;
    if (!anchor) anchor = NativeDom.findProfileEloElement(document, profile.elo);
    if (!anchor) return;

    if (owner && owner.element.isConnected && owner.nickname === state.profileNickname && owner.anchor === anchor) {
      owner.element.textContent = peakText(profile);
      owner.element.title = peakTitle(profile);
      return;
    }

    clearProfilePeak();
    const marker = el("span", {
      class: "flp-profile-peak is-inline",
      text: peakText(profile),
      title: peakTitle(profile),
      role: "note"
    });
    marker.setAttribute("data-flp-profile-peak", state.profileNickname);
    placeAfterNativeElo(anchor, marker);
    state.profilePeakOwner = { nickname: state.profileNickname, anchor, element: marker };
  }

  function renderProfileLevel() {
    const profile = state.profile;
    const level = Stats.displayLevel(profile?.level, profile?.elo);
    if (!state.profileNickname || !state.settings?.showLevels || !Number.isInteger(level) || level < 1 || level > 20) {
      clearProfileLevel();
      return;
    }
    const header = NativeDom.profileHeaderElement(document);
    const anchor = state.profilePeakOwner?.anchor.isConnected
      ? state.profilePeakOwner.anchor
      : NativeDom.findProfileEloElement(document, profile.elo) || header;
    if (!anchor) return;
    const owner = state.profileLevelOwner;
    if (owner?.element.isConnected && owner.anchor === anchor && owner.nickname === state.profileNickname
      && owner.element.getAttribute("data-level") === String(level)) {
      owner.element.textContent = `Ур. ${level}`;
      owner.element.title = levelTitle(level, profile.elo);
      owner.element.style.setProperty("--flp-level-color", Stats.levelColor(level));
      return;
    }
    clearProfileLevel();
    const marker = el("span", {
      class: `flp-profile-level${level > 10 ? " is-extended" : ""}`,
      text: `Ур. ${level}`,
      title: levelTitle(level, profile.elo),
      role: "note"
    });
    marker.setAttribute("data-flp-profile-level", state.profileNickname);
    marker.setAttribute("data-level", String(level));
    marker.setAttribute("aria-label", levelTitle(level, profile.elo));
    marker.style.setProperty("--flp-level-color", Stats.levelColor(level));
    if (anchor === header) header.appendChild(marker);
    else anchor.insertAdjacentElement("afterend", marker);
    state.profileLevelOwner = { nickname: state.profileNickname, anchor, element: marker };
  }

  function renderProfileRole() {
    const profile = state.profile;
    if (!state.profileNickname || !state.settings?.showRoleAnalysis || !profile?.roleAnalysis?.ready) {
      clearProfileRole();
      return;
    }
    const peak = state.profilePeakOwner?.element.isConnected ? state.profilePeakOwner.element : null;
    const header = NativeDom.profileHeaderElement(document);
    const anchor = header || peak || NativeDom.findProfileEloElement(document, profile.elo);
    if (!anchor) return;
    const analysis = profile.roleAnalysis;
    const comparison = profile.roleComparison;
    const signature = JSON.stringify([
      state.profileNickname, analysis.role, analysis.roleScores, analysis.confidence,
      comparison?.roleComparisons, profile.regionRank, profile.countryRank,
      profile.summary?.matches, profile.summary?.kd, profile.summary?.adr, profile.summary?.hs, profile.summary?.winRate
    ]);
    const owner = state.profileRoleOwner;
    if (owner?.anchor.closest('[class*="MatchHistory"], [class*="MatchTable"], table[class*="Match"]')) clearProfileRole();
    else if (owner?.element.isConnected && owner.anchor === anchor && owner.signature === signature) return;
    clearProfileRole();
    const rows = Roles.ROLE_KEYS.map((role) => {
      const score = analysis.roleScores?.[role];
      if (score === null || score === undefined) return null;
      const peer = comparison?.roleComparisons?.[role];
      return el("div", { class: `flp-profile-role-row${role === analysis.role ? " is-primary" : ""}` }, [
        el("span", { class: "flp-profile-role-name", text: Roles.ROLE_META[role].label }),
        el("span", { class: "flp-profile-role-track", role: "meter", "aria-label": Roles.ROLE_META[role].label, "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": String(score) }, [
          el("span", { class: "flp-profile-role-fill", style: `width:${score}%` })
        ]),
        el("span", { class: "flp-profile-role-score", text: `${score}/100` }),
        el("span", { class: "flp-profile-role-peer", text: peer ? peer.label : "—" })
      ]);
    }).filter(Boolean);
    const benchmarkText = comparison?.sample >= 5
      ? `Сравнение FACEIT: ±${comparison.range} Elo • ${comparison.sample} игроков из последних 100 матчей`
      : state.benchmarkPromise ? "Строим межлоббиную Elo-выборку…" : "Elo-выборка пока недоступна";
    const rankParts = [];
    if (state.settings.showRanks && profile.regionRank) rankParts.push(`регион #${Stats.format(profile.regionRank)}`);
    if (state.settings.showRanks && profile.countryRank) rankParts.push(`страна #${Stats.format(profile.countryRank)}`);
    const summary = profile.summary;
    const summaryParts = summary ? [
      ["K/D", Stats.format(summary.kd, 2)],
      ["ADR", Stats.format(summary.adr, 1)],
      ["HS%", Stats.format(summary.hs, 1)],
      ["WR", Stats.format(summary.winRate, 0)]
    ] : [];
    const block = el("div", {
      class: "flp-profile-roles",
      title: Roles.tooltip(analysis, comparison),
      role: "note"
    }, [
      el("div", { class: "flp-profile-role-head" }, [
        el("strong", { text: profile.id === state.selfId ? "Моя роль по статистике" : "Роль по статистике" }),
        el("span", { text: `${analysis.roleLabel} • ${analysis.confidence}%` })
      ]),
      summaryParts.length ? el("div", { class: "flp-profile-summary" }, [
        el("span", { class: "flp-profile-summary-caption", text: `Последние ${summary.matches} матчей` }),
        ...summaryParts.map(([label, value]) => el("span", { class: "flp-profile-summary-item" }, [
          el("span", { class: "flp-profile-summary-label", text: label }),
          el("strong", { text: value })
        ]))
      ]) : null,
      el("div", { class: "flp-profile-role-rows" }, rows),
      el("div", { class: "flp-profile-role-benchmark", text: benchmarkText }),
      rankParts.length ? el("div", { class: "flp-profile-ranks", text: rankParts.join(" • ") }) : null
    ]);
    block.setAttribute("data-flp-profile-roles", state.profileNickname);
    anchor.insertAdjacentElement("afterend", block);
    state.profileRoleOwner = { nickname: state.profileNickname, anchor, element: block, signature };
  }

  async function loadProfileRanks(profile) {
    const requests = [Api.getRanking(profile.id, profile.region).catch(() => null)];
    if (profile.country) requests.push(Api.getRanking(profile.id, profile.region, { country: true }).catch(() => null));
    const [region, country] = await Promise.all(requests);
    if (state.profile !== profile) return;
    profile.regionRank = region ? Api.parseRanking(region.data) : null;
    profile.countryRank = country ? Api.parseRanking(country.data) : null;
    renderProfileRole();
  }

  async function loadProfile(nickname, force = false) {
    const token = ++state.profileToken;
    state.profile = null;
    state.profileError = null;
    clearProfilePeak();
    clearProfileLevel();
    clearProfileRole();
    const header = NativeDom.profileHeaderElement(document);
    const headerLevel = NativeDom.findSkillLevel(header);
    const domElo = NativeDom.numberFromText(NativeDom.findProfileEloElement(document, null)?.textContent);
    // Paint the level from FACEIT's own header immediately. A slow or failed
    // profile request must not make the extension appear absent.
    state.profile = {
      id: null,
      nickname,
      elo: domElo,
      level: Stats.displayLevel(headerLevel, domElo),
      loading: true,
      loaded: false,
      peak: null,
      peakApproximate: false,
      roleAnalysis: null,
      roleComparison: null,
      error: null,
      partialErrors: [],
      stale: false
    };
    renderProfileLevel();
    try {
      const result = await Api.getPlayerByNickname(nickname, { force });
      if (token !== state.profileToken || state.profileNickname !== nickname) return;
      const payload = result.data?.payload || result.data;
      if (!payload?.id) throw new Error("FACEIT не вернул профиль игрока.");
      const profile = {
        id: payload.id,
        nickname: payload.nickname || nickname,
        elo: Stats.toNumber(payload.games?.cs2?.faceit_elo ?? payload.games?.cs2?.faceitElo),
        level: Stats.displayLevel(
          Stats.toNumber(payload.games?.cs2?.skill_level ?? payload.games?.cs2?.skillLevel) ?? headerLevel,
          Stats.toNumber(payload.games?.cs2?.faceit_elo ?? payload.games?.cs2?.faceitElo) ?? domElo
        ),
        loading: true,
        loaded: false,
        peak: null,
        peakApproximate: false,
        region: payload.games?.cs2?.region || null,
        country: payload.country || null,
        regionRank: null,
        countryRank: null,
        summary: null,
        lifetime: null,
        rating: null,
        roleAnalysis: null,
        roleComparison: null,
        error: null,
        partialErrors: [],
        stale: false
      };
      state.profile = profile;
      renderProfilePeak();
      void ensureSelfId().then(() => {
        if (profile.id === state.selfId) void ensureBenchmark();
      });

      const bundle = await Api.getProfileBundle(profile.id, { force });
      if (token !== state.profileToken || state.profileNickname !== nickname) return;
      await ensureStatMapping();
      if (token !== state.profileToken || state.profileNickname !== nickname) return;
      const seasonPeak = Stats.peakFromSeasons(bundle.seasons.data);
      const historyPeak = Stats.peakFromHistory(bundle.history.data);
      const combined = Stats.combinePeak(seasonPeak, historyPeak, !!bundle.seasons.data);
      profile.peak = Math.max(combined.peak || 0, profile.elo || 0) || null;
      profile.peakApproximate = combined.peak === null
        ? profile.peak !== null
        : combined.approximate;
      profile.summary = bundle.history.data ? Stats.summarizeRecent(bundle.history.data, 30) : null;
      profile.lifetime = Stats.parseLifetimeMetrics(bundle.lifetime?.data);
      profile.rating = Stats.parseMatchRounds(bundle.rounds.data).rating;
      profile.roleAnalysis = Roles.analyze({
        summary: profile.summary,
        lifetime: profile.lifetime,
        elo: profile.elo,
        rating: profile.rating
      });
      profile.partialErrors = [...new Set([
        bundle.history.error, bundle.seasons.error, bundle.rounds.error, bundle.lifetime?.error
      ].filter(Boolean))];
      profile.stale = !!(bundle.history.stale || bundle.seasons.stale || bundle.rounds.stale || bundle.lifetime?.stale);
      profile.loaded = true;
      profile.loading = false;
      applyBenchmarkComparisons();
      renderProfilePeak();
      renderProfileLevel();
      renderProfileRole();
      if (state.settings.showRanks && profile.region) void loadProfileRanks(profile);
    } catch (error) {
      if (token !== state.profileToken || state.profileNickname !== nickname) return;
      state.profileError = error?.message || String(error);
      state.profile = {
        id: null,
        nickname,
        elo: domElo,
        level: Stats.displayLevel(headerLevel, domElo),
        loading: false,
        loaded: true,
        peak: null,
        peakApproximate: false,
        roleAnalysis: null,
        roleComparison: null,
        error: state.profileError,
        partialErrors: [],
        stale: false
      };
      renderProfilePeak();
      renderProfileLevel();
      renderProfileRole();
    }
  }

  function scheduleScan() {
    if (state.scanTimer !== null) return;
    state.scanTimer = setTimeout(() => {
      state.scanTimer = null;
      renderNativeCards();
      renderProfilePeak();
      renderProfileLevel();
      renderProfileRole();
    }, SCAN_DEBOUNCE_MS);
  }

  function notify(message) {
    try {
      chrome.runtime.sendMessage({ type: "notify", title: "FACEIT Lobby+", message }).catch(() => {});
    } catch {
      // Notifications are optional; automation must continue without them.
    }
  }

  function cancelAutoAccept(markCancelled = false) {
    const pending = state.acceptPending;
    if (!pending) return;
    clearTimeout(pending.timeout);
    clearInterval(pending.interval);
    pending.notice?.remove();
    state.acceptPending = null;
    if (markCancelled) state.acceptCancelled.add(pending.button);
  }

  function clickAccept(pending) {
    if (state.acceptPending !== pending || !NativeDom.isVisible(pending.button) || !state.settings?.autoAccept) return;
    pending.button.click();
    state.acceptPending = null;
    pending.notice?.remove();
    if (state.settings.notifyAutoAccept) notify("Матч принят автоматически.");
  }

  function scheduleAccept(button) {
    if (!button || state.accepting.has(button) || state.acceptCancelled.has(button) || state.acceptPending) return;
    state.accepting.add(button);
    const pending = { button, timeout: null, interval: null, notice: null, deadline: 0 };
    const delay = Math.max(0, Number(state.settings.autoAcceptDelayMs) || 0);
    if (!state.settings.autoAcceptCancelable || delay < 300) {
      pending.timeout = setTimeout(() => clickAccept(pending), delay);
      state.acceptPending = pending;
      return;
    }
    const notice = el("div", { class: "flp-accept-notice", role: "status" }, [
      el("span", { class: "flp-accept-text", text: "Авто-принятие матча" }),
      el("span", { class: "flp-accept-countdown", text: `${Math.ceil(delay / 1000)}с` }),
      el("button", {
        type: "button",
        class: "flp-accept-cancel",
        text: "Отмена",
        onClick: (event) => {
          event.preventDefault();
          event.stopPropagation();
          cancelAutoAccept(true);
        }
      })
    ]);
    (button.closest('[role="dialog"], .FuseModalPortal') || document.body).appendChild(notice);
    pending.notice = notice;
    pending.deadline = Date.now() + delay;
    state.acceptPending = pending;
    pending.interval = setInterval(() => {
      const countdown = notice.querySelector(".flp-accept-countdown");
      if (countdown) countdown.textContent = `${Math.max(0, Math.ceil((pending.deadline - Date.now()) / 1000))}с`;
    }, 200);
    pending.timeout = setTimeout(() => clickAccept(pending), delay);
  }

  function autoAcceptPartyTick() {
    if (!state.settings?.autoAcceptParty) return;
    const popups = [...document.querySelectorAll('[role="dialog"], [class*="Snackbar"], [class*="Toast"]')]
      .filter(NativeDom.isVisible);
    for (const popup of popups) {
      const text = (popup.textContent || "").replace(/\s+/g, " ").trim();
      if (/MatchCheckInModal|match\s*(found|ready)|принять\s*матч|матч\s*готов/i.test(text)) continue;
      if (!/party\s*(invite|invitation)|invited\s*you\s*to\s*(a\s*)?party|приглашени[ея]\s*(в\s*)?(группу|пати)|пригласил[а]?\s*(в\s*)?(группу|пати)/i.test(text)) continue;
      const accept = [...popup.querySelectorAll("button")].filter(NativeDom.isVisible).find((button) => {
        const label = (button.textContent || button.getAttribute("aria-label") || "").trim();
        return /^(accept|принять|join|присоединиться)$/i.test(label) && !button.disabled;
      });
      if (!accept || state.accepting.has(accept)) continue;
      state.accepting.add(accept);
      setTimeout(() => {
        if (state.settings.autoAcceptParty && NativeDom.isVisible(accept) && !accept.disabled) accept.click();
      }, 400);
    }
  }

  function autoAcceptTick() {
    autoAcceptPartyTick();
    if (!state.settings?.autoAccept) cancelAutoAccept();
    const modals = [...document.querySelectorAll('.FuseModalPortal, [role="dialog"], [class*="MatchCheckInModal"]')]
      .filter(NativeDom.isVisible);
    for (const modal of modals) {
      const classText = `${modal.className || ""} ${modal.querySelector("[class*='MatchCheckInModal']")?.className || ""}`;
      const text = (modal.textContent || "").replace(/\s+/g, " ").trim();
      const isCheckIn = /MatchCheckInModal/i.test(classText)
        || /match\s*(found|ready)|ready\s*check|accept\s*(the\s*)?match|принять\s*матч|подтвердить\s*участие|матч\s*готов/i.test(text);
      if (!isCheckIn) continue;
      if (state.settings.notifyMatchReady && state.matchId && !state.notifiedReady.has(state.matchId)) {
        state.notifiedReady.add(state.matchId);
        notify("Матч найден — открой FACEIT и подтверди готовность.");
      }
      const accept = [...modal.querySelectorAll("button")].filter(NativeDom.isVisible).find((button) => {
        const label = (button.textContent || button.getAttribute("aria-label") || button.title || "").replace(/\s+/g, " ").trim().toLowerCase();
        if (!label || /decline|cancel|отказ|отклон|позже/.test(label)) return false;
        return /^(accept|ready|ready up|accept match|принять|принять матч|готов|готов к матчу|готовность|подтвердить|подтвердить участие|в бой)$/.test(label);
      });
      if (state.settings.autoAccept) scheduleAccept(accept);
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

  async function autoCopyConnectTick() {
    if (!state.settings?.autoCopyConnect || !state.matchId) return;
    const command = Connect.extractConnectCommand(document);
    if (!command || state.copiedConnect.has(command)) return;
    const lastAttempt = state.connectAttempts.get(command) || 0;
    if (Date.now() - lastAttempt < 5000) return;
    state.connectAttempts.set(command, Date.now());
    const copied = await Connect.copyConnectCommand(command);
    if (copied && !state.copiedConnect.has(command)) {
      state.copiedConnect.add(command);
      notify("Connect-команда сервера скопирована.");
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
      clearProfileLevel();
      clearProfileRole();
      if (profileNickname) loadProfile(profileNickname);
    }

    if (matchId) {
      if (!state.loading && !state.teams.length && !state.matchError) loadMatch();
      if (!state.loading && !state.payload && !state.matchError && Date.now() - state.lastMetaRefreshAt > 10000) refreshMatchMetadata();
      autoCallTick();
      if (!state.rowBindings.size) scheduleScan();
      void autoCopyConnectTick();
    }
    if (profileNickname) {
      renderProfilePeak();
      renderProfileLevel();
      renderProfileRole();
    }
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
    for (const player of allPlayers()) {
      player.encounter = null;
      if (!settings.showRoleAnalysis && !settings.highlightStrong && !settings.showHiddenPool) {
        player.roleAnalysis = null;
        player.hiddenPool = null;
        player.strong = false;
      }
    }
    if (!settings.autoBan) cancelVeto();
    else void ensureSelfId();
    if (!settings.autoAccept || !settings.autoAcceptCancelable) cancelAutoAccept();
    renderNativeCards();
    renderProfilePeak();
    renderProfileLevel();
    renderProfileRole();
    if (settings.showGlobalBenchmark && (settings.showRoleAnalysis || settings.highlightStrong)) void ensureBenchmark();
    if (settings.showEncounters) void ensureSelfHistory();
    if (settings.showRating && previous && !previous.showRating) {
      for (const player of allPlayers()) {
        if (player.loaded && !player.ratingLoaded) loadPlayer(player);
      }
    }
    if (previous) {
      if (!needsLifetimeStats() || state.lifetimeStale) {
        for (const player of allPlayers()) {
          if (!player.loaded) continue;
          player.roleAnalysis = (settings.showRoleAnalysis || settings.highlightStrong || settings.showHiddenPool)
            ? Roles.analyze({ summary: player.summary, lifetime: player.lifetime, elo: player.elo, rating: player.rating })
            : null;
          player.hiddenPool = settings.showHiddenPool
            ? Roles.detectHiddenPool({
                activatedAt: player.activatedAt,
                lifetimeMatches: player.lifetimeMatches,
                elo: player.elo,
                summary: player.summary,
                rating: player.rating,
                analysis: player.roleAnalysis
              })
            : null;
        }
      }
      const needsAnalysis = settings.showRoleAnalysis || settings.highlightStrong || settings.showHiddenPool;
      const hadAnalysis = previous.showRoleAnalysis || previous.highlightStrong || previous.showHiddenPool;
      if ((needsAnalysis && !hadAnalysis) || (settings.showHiddenPool && !previous.showHiddenPool)) {
        if (needsLifetimeStats() && state.teams.length) state.lifetimePromise = hydrateLifetimeStats();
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
        if (target?.closest?.("[data-flp-native-stats], [data-flp-native-peak], [data-flp-native-level], [data-flp-profile-peak], [data-flp-profile-level], [data-flp-profile-roles], [data-flp-accept-notice], [data-flp-connect]")) return false;
        return [...mutation.addedNodes].some((node) => {
          if (!(node instanceof Element)) return false;
          if (node.matches("[data-flp-native-stats], [data-flp-native-peak], [data-flp-native-level], [data-flp-profile-peak], [data-flp-profile-level], [data-flp-profile-roles], [data-flp-accept-notice], [data-flp-connect]")) return false;
          return !node.querySelector("[data-flp-native-stats], [data-flp-native-peak], [data-flp-native-level], [data-flp-profile-peak], [data-flp-profile-level], [data-flp-profile-roles], [data-flp-accept-notice], [data-flp-connect]");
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
