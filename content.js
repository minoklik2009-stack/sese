(() => {
  "use strict";

  const Settings = globalThis.FaceitLobbySettings;
  const Stats = globalThis.FaceitLobbyStats;
  const Maps = globalThis.FaceitLobbyMaps;
  const Api = globalThis.FaceitLobbyApi;

  const ROOT_ID = "faceit-lobby-plus-root";
  const MATCH_ID_RE = /\/cs2\/room\/(1-[0-9a-f-]+)/i;
  const SENT_PREFIX = "flp:sent:";
  const MAX_SENT_AGE_MS = 30 * 24 * 60 * 60 * 1000;

  const state = {
    settings: null,
    matchId: null,
    payload: null,
    teams: [],
    players: new Map(),
    loadToken: 0,
    loading: false,
    metaLoading: false,
    lastMetaRefreshAt: 0,
    mapId: null,
    mapSince: 0,
    sentCalls: new Set(),
    accepting: new WeakSet(),
    autoCallRunning: false,
    retryTimer: null,
    root: null,
    panel: null,
    content: null,
    notice: null,
    updated: null,
    matchTitle: null,
    collapseButton: null
  };

  function el(tag, attributes = {}, children = []) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attributes)) {
      if (value === null || value === undefined) continue;
      if (key === "className") node.className = value;
      else if (key === "text") node.textContent = value;
      else if (key === "html") node.innerHTML = value;
      else if (key === "style") node.setAttribute("style", value);
      else if (key.startsWith("on") && typeof value === "function") node.addEventListener(key.slice(2), value);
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

  function isVisible(node) {
    return !!node && node.isConnected && node.getClientRects().length > 0 && getComputedStyle(node).visibility !== "hidden";
  }

  function currentMatchId() {
    const match = location.pathname.match(MATCH_ID_RE);
    return match ? match[1] : null;
  }

  function createPanel() {
    if (state.root) return;
    const iconUrl = chrome.runtime.getURL("icons/icon32.png");
    state.root = el("div", { id: ROOT_ID, className: "flp-root flp-hidden" });
    state.panel = el("div", { className: "flp-panel" });
    state.collapseButton = el("button", {
      type: "button",
      className: "flp-icon-btn",
      title: "Свернуть / развернуть",
      text: "−",
      onClick: () => {
        state.settings.panelCollapsed = !state.settings.panelCollapsed;
        Settings.saveSettings(state.settings);
        applySettings();
      }
    });

    const header = el("div", { className: "flp-header" }, [
      el("div", { className: "flp-brand" }, [
        el("img", { src: iconUrl, alt: "", className: "flp-logo" }),
        el("div", {}, [
          el("div", { className: "flp-title", text: "FACEIT Lobby+" }),
          el("div", { className: "flp-subtitle", text: "форма за 30 матчей • пиковый Elo" })
        ])
      ]),
      el("div", { className: "flp-actions" }, [
        el("button", {
          type: "button",
          className: "flp-icon-btn",
          title: "Обновить данные",
          text: "↻",
          onClick: () => loadMatch(true)
        }),
        state.collapseButton,
        el("button", {
          type: "button",
          className: "flp-icon-btn",
          title: "Настройки",
          text: "⚙",
          onClick: () => chrome.runtime.openOptionsPage()
        })
      ])
    ]);

    state.matchTitle = el("span", { className: "flp-match-title", text: "Матч-лобби" });
    state.updated = el("span", { className: "flp-updated", text: "" });
    state.notice = el("div", { className: "flp-notice", hidden: true });
    state.content = el("div", { className: "flp-content" });

    state.panel.append(
      header,
      el("div", { className: "flp-subbar" }, [state.matchTitle, state.updated]),
      state.notice,
      state.content,
      el("div", { className: "flp-footer" }, [
        el("span", { text: "Данные FACEIT • только ваша вкладка" }),
        el("button", {
          type: "button",
          className: "flp-link-btn",
          text: "Настройки",
          onClick: () => chrome.runtime.openOptionsPage()
        })
      ])
    );
    state.root.appendChild(state.panel);
    (document.body || document.documentElement).appendChild(state.root);
  }

  function applySettings() {
    if (!state.root || !state.settings) return;
    const hidden = !state.matchId || (!state.settings.showStats && !state.settings.showPeak);
    state.root.classList.toggle("flp-hidden", hidden);
    state.panel.classList.toggle("flp-collapsed", !!state.settings.panelCollapsed);
    if (state.collapseButton) state.collapseButton.textContent = state.settings.panelCollapsed ? "+" : "−";
    if (state.matchId && state.teams.length) renderPanel();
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
              error: null,
              summary: null,
              peak: null,
              peakApproximate: false,
              rating: null,
              swing: null,
              stale: false,
              partialErrors: []
            }))
        };
      });
  }

  function allPlayers() {
    return state.teams.flatMap((team) => team.players);
  }

  function findPlayer(playerId) {
    return allPlayers().find((player) => player.id === playerId) || null;
  }

  async function loadMatch(force = false, silent = false) {
    const matchId = state.matchId;
    if (!matchId) return;
    if (state.loading && !force) return;
    const token = ++state.loadToken;
    state.loading = true;
    if (!silent) {
      showNotice("");
      renderLoading("Загружаем состав матча…");
    }
    try {
      const result = await Api.getMatch(matchId, { force });
      if (token !== state.loadToken || state.matchId !== matchId) return;
      state.payload = result.data;
      state.teams = normalizeTeams(result.data);
      state.players = new Map(allPlayers().map((player) => [player.id, player]));
      state.mapId = Maps.extractPickedMap(result.data) || Maps.detectMapFromDom(document);
      state.mapSince = state.mapId ? Date.now() : 0;
      updateMatchHeader();
      renderPanel();
      if (result.stale) showNotice("Показаны сохранённые данные: FACEIT сейчас не ответил. Нажмите ↻ для повтора.", "warning");

      await Promise.allSettled(allPlayers().map((player) => loadPlayer(player, force)));
    } catch (error) {
      if (token !== state.loadToken || state.matchId !== matchId) return;
      if (!silent) renderError(error?.message || String(error));
      else showNotice(error?.message || String(error), "error");
      if (Number.isFinite(error?.retryAt)) {
        clearTimeout(state.retryTimer);
        state.retryTimer = setTimeout(() => loadMatch(false, true), Math.min(60000, Math.max(2000, error.retryAt - Date.now())));
      }
    } finally {
      if (token === state.loadToken) state.loading = false;
    }
  }

  async function loadPlayer(player, force) {
    if (!player || player.loading) return;
    player.loading = true;
    player.error = null;
    renderPanel();
    try {
      const bundle = await Api.getPlayerBundle(player.id, { force });
      if (findPlayer(player.id) !== player) return;
      const history = bundle.history.data;
      const seasons = bundle.seasons.data;
      const rounds = bundle.rounds.data;
      const summary = history ? Stats.summarizeRecent(history, 30) : null;
      const seasonPeak = Stats.peakFromSeasons(seasons);
      const historyPeak = Stats.peakFromHistory(history);
      const combined = Stats.combinePeak(seasonPeak, historyPeak, !!seasons);
      const roundStats = Stats.parseMatchRounds(rounds);
      // Rating is optional: a match-rounds outage should not mark the whole row as incomplete.
      const errors = [bundle.history.error, bundle.seasons.error].filter(Boolean);

      player.summary = summary;
      player.peak = Math.max(combined.peak || 0, player.elo || 0) || null;
      player.peakApproximate = combined.approximate;
      player.rating = roundStats.rating;
      player.swing = roundStats.swing;
      player.partialErrors = [...new Set(errors)];
      player.stale = !!(bundle.history.stale || bundle.seasons.stale || bundle.rounds.stale);
      player.loaded = true;
      if (!history && !seasons) player.error = player.partialErrors[0] || "Нет данных";
    } catch (error) {
      if (findPlayer(player.id) !== player) return;
      player.error = error?.message || String(error);
      player.loaded = true;
    } finally {
      player.loading = false;
      renderPanel();
    }
  }

  function updateMatchHeader() {
    if (!state.matchTitle) return;
    const payload = state.payload?.payload || state.payload || {};
    const competition = payload.competitionName || payload.competition?.name || "CS2 Matchmaking";
    const region = payload.region ? ` • ${payload.region}` : "";
    state.matchTitle.textContent = `${competition}${region}`;
  }

  function renderLoading(message) {
    if (!state.content) return;
    state.content.replaceChildren(el("div", { className: "flp-empty" }, [
      el("div", { className: "flp-spinner" }),
      el("div", { text: message })
    ]));
  }

  function renderError(message) {
    if (!state.content) return;
    state.content.replaceChildren(el("div", { className: "flp-empty flp-error" }, [
      el("div", { className: "flp-empty-title", text: "Не удалось загрузить лобби" }),
      el("div", { text: message }),
      el("button", { type: "button", className: "flp-secondary-btn", text: "Повторить", onClick: () => loadMatch(true) })
    ]));
  }

  function showNotice(message, kind = "info") {
    if (!state.notice) return;
    state.notice.textContent = message || "";
    state.notice.className = `flp-notice flp-notice-${kind}`;
    state.notice.hidden = !message;
  }

  function statCell(value, digits, gradeKey, title) {
    const text = Stats.format(value, digits);
    return el("td", {
      className: `flp-stat ${Stats.grade(gradeKey, value)}`,
      text,
      title: title || ""
    });
  }

  function loadingCell() {
    return el("td", { className: "flp-stat flp-muted", text: "…" });
  }

  function renderPlayerRow(player) {
    const avatar = el("img", {
      className: "flp-avatar",
      alt: "",
      src: player.avatar || chrome.runtime.getURL("icons/icon32.png"),
      loading: "lazy",
      referrerpolicy: "no-referrer"
    });
    avatar.addEventListener("error", () => {
      avatar.src = chrome.runtime.getURL("icons/icon32.png");
    }, { once: true });

    const profileHref = `https://www.faceit.com/en/players/${encodeURIComponent(player.nickname)}`;
    const playerCell = el("td", { className: "flp-player-cell" }, [
      el("div", { className: "flp-player" }, [
        avatar,
        el("div", { className: "flp-player-meta" }, [
          el("a", {
            className: "flp-nick",
            href: profileHref,
            target: "_blank",
            rel: "noopener noreferrer",
            text: player.nickname,
            title: `Открыть профиль ${player.nickname}`
          }),
          player.summary?.form
            ? el("span", { className: "flp-form", text: player.summary.form, title: "Последние результаты: слева самые новые" })
            : el("span", { className: "flp-form flp-muted", text: player.loading ? "загрузка…" : "нет формы" })
        ])
      ])
    ]);

    const eloChildren = [el("div", { className: "flp-elo", text: Stats.format(player.elo) })];
    if (state.settings.showPeak) {
      const peakText = player.peak === null ? "Пик: —" : `${player.peakApproximate ? "≥" : ""}Пик: ${Stats.format(player.peak)}`;
      eloChildren.push(el("div", {
        className: `flp-peak ${player.peak !== null && player.elo !== null && player.peak > player.elo + 50 ? "flp-peak-high" : ""}`,
        text: peakText,
        title: player.peakApproximate
          ? "Пик вычислен по доступной истории. FACEIT не отдал полную статистику по сезонам, поэтому это нижняя оценка."
          : "Максимальный Elo: elo_highest по сезонам FACEIT и Elo из последних 100 матчей."
      }));
    }
    const eloCell = el("td", { className: "flp-elo-cell" }, eloChildren);
    const cells = [playerCell, eloCell];

    if (state.settings.showStats) {
      if (player.loading && !player.summary) {
        cells.push(loadingCell(), loadingCell(), loadingCell(), loadingCell(), loadingCell(), loadingCell());
      } else if (player.summary) {
        const summary = player.summary;
        const record = el("td", { className: "flp-stat flp-record", title: `${summary.wins} побед / ${summary.losses} поражений` }, [
          el("span", { className: "flp-win", text: String(summary.wins) }),
          el("span", { className: "flp-record-sep", text: "–" }),
          el("span", { className: "flp-loss", text: String(summary.losses) })
        ]);
        cells.push(
          record,
          statCell(summary.winRate, 0, "winRate", "Win rate по известным результатам"),
          statCell(summary.kd, 2, "kd", "Kills / Deaths за выбранные матчи"),
          statCell(summary.kr, 2, "kr", "Kills / Rounds за выбранные матчи"),
          statCell(summary.adr, 1, "adr", "Average Damage per Round, взвешен по раундам"),
          statCell(summary.hs, 0, "hs", "Headshots / Kills")
        );
      } else {
        for (let i = 0; i < 6; i += 1) cells.push(el("td", { className: "flp-stat flp-muted", text: "—", title: player.error || "Нет данных" }));
      }
    }

    if (state.settings.showRating) {
      if (player.loading && player.rating === null) cells.push(loadingCell());
      else cells.push(statCell(player.rating, 2, "rating", "Средний FACEIT Rating за последние 30 матчей"));
    }

    const row = el("tr", { className: player.loading ? "flp-row flp-row-loading" : "flp-row" }, cells);
    if (player.error || player.partialErrors.length) {
      row.title = [...(player.error ? [player.error] : []), ...player.partialErrors].join("\n");
    }
    return row;
  }

  function teamAverages(team) {
    const players = team.players;
    const elos = players.map((player) => player.elo).filter((value) => value !== null);
    const kds = players.map((player) => player.summary?.kd).filter((value) => value !== null);
    const avg = (values) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
    return { elo: avg(elos), kd: avg(kds) };
  }

  function renderPanel() {
    if (!state.content || !state.root || !state.settings) return;
    applySettingsVisibilityOnly();
    if (!state.matchId) return;
    if (!state.teams.length) {
      renderLoading("Загружаем состав матча…");
      return;
    }

    const columnCount = 2
      + (state.settings.showStats ? 6 : 0)
      + (state.settings.showRating ? 1 : 0);
    const headerCells = [
      el("th", { className: "flp-player-head", text: "Игрок" }),
      el("th", { text: "Elo / пик" })
    ];
    if (state.settings.showStats) {
      headerCells.push(
        el("th", { text: "W–L" }),
        el("th", { text: "WR" }),
        el("th", { text: "K/D" }),
        el("th", { text: "K/R" }),
        el("th", { text: "ADR" }),
        el("th", { text: "HS%" })
      );
    }
    if (state.settings.showRating) headerCells.push(el("th", { text: "Rating" }));

    const table = el("table", { className: "flp-table" }, [
      el("thead", {}, [el("tr", {}, headerCells)])
    ]);
    const tbody = el("tbody");

    for (const team of state.teams) {
      const averages = teamAverages(team);
      const teamLabel = [
        team.name,
        averages.elo !== null ? `avg Elo ${Stats.format(averages.elo)}` : null,
        state.settings.showStats && averages.kd !== null ? `avg K/D ${Stats.format(averages.kd, 2)}` : null
      ].filter(Boolean).join(" • ");
      tbody.appendChild(el("tr", { className: "flp-team-row" }, [
        el("td", { colSpan: String(columnCount), text: teamLabel })
      ]));
      for (const player of team.players) tbody.appendChild(renderPlayerRow(player));
    }
    table.appendChild(tbody);
    const scrollTop = state.content.scrollTop;
    state.content.replaceChildren(table);
    state.content.scrollTop = scrollTop;

    const loaded = allPlayers().filter((player) => player.loaded).length;
    state.updated.textContent = `обновлено ${new Date().toLocaleTimeString("ru-RU")} • ${loaded}/${allPlayers().length}`;
    const partial = allPlayers().filter((player) => player.partialErrors.length || player.stale).length;
    if (partial) showNotice(`Часть данных загружена из кэша или недоступна (${partial}). Наведите на строку для подробностей.`, "warning");
    else showNotice("");
  }

  function applySettingsVisibilityOnly() {
    const hidden = !state.matchId || (!state.settings.showStats && !state.settings.showPeak);
    state.root.classList.toggle("flp-hidden", hidden);
    state.panel.classList.toggle("flp-collapsed", !!state.settings.panelCollapsed);
    if (state.collapseButton) state.collapseButton.textContent = state.settings.panelCollapsed ? "+" : "−";
  }

  function resetMatchState() {
    clearTimeout(state.retryTimer);
    state.loadToken += 1;
    state.payload = null;
    state.teams = [];
    state.players.clear();
    state.loading = false;
    state.metaLoading = false;
    state.mapId = null;
    state.mapSince = 0;
    state.lastMetaRefreshAt = 0;
    if (state.content) state.content.replaceChildren();
    showNotice("");
  }

  async function refreshMatchMetadata() {
    if (!state.matchId || state.metaLoading || state.mapId) return;
    state.metaLoading = true;
    state.lastMetaRefreshAt = Date.now();
    try {
      const result = await Api.getMatch(state.matchId, { force: true });
      if (!state.matchId) return;
      state.payload = result.data;
      const mapId = Maps.extractPickedMap(result.data) || Maps.detectMapFromDom(document);
      if (mapId && mapId !== state.mapId) {
        state.mapId = mapId;
        state.mapSince = Date.now();
      }
      updateMatchHeader();
    } catch {
      // The next tick retries; the existing panel remains usable.
    } finally {
      state.metaLoading = false;
    }
  }

  function autoAcceptTick() {
    if (!state.settings?.autoAccept) return;
    const modals = [...document.querySelectorAll('.FuseModalPortal, [role="dialog"], [class*="MatchCheckInModal"]')]
      .filter(isVisible);
    for (const modal of modals) {
      const classText = `${modal.className || ""} ${modal.querySelector("[class*='MatchCheckInModal']")?.className || ""}`;
      const text = (modal.textContent || "").replace(/\s+/g, " ").trim();
      const isCheckIn = /MatchCheckInModal/i.test(classText)
        || /match\s*(found|ready)|ready\s*check|accept\s*(the\s*)?match|принять\s*матч|подтвердить\s*участие|матч\s*готов/i.test(text);
      if (!isCheckIn) continue;

      const buttons = [...modal.querySelectorAll("button")].filter(isVisible);
      const accept = buttons.find((button) => {
        const label = (button.textContent || button.getAttribute("aria-label") || button.title || "").replace(/\s+/g, " ").trim().toLowerCase();
        if (!label || /decline|cancel|отказ|отклон|позже/.test(label)) return false;
        return /^(accept|ready|ready up|accept match|принять|принять матч|готов|готов к матчу|готовность|подтвердить|подтвердить участие|в бой)$/.test(label);
      });
      if (!accept || state.accepting.has(accept)) continue;
      state.accepting.add(accept);
      setTimeout(() => {
        if (!isVisible(accept) || !state.settings?.autoAccept) return;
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

  function findTeamChatInput() {
    const exact = document.querySelector('textarea[placeholder^="Message team"]');
    if (isVisible(exact)) return exact;

    const candidates = [
      ...document.querySelectorAll("textarea, [contenteditable='true'], [role='textbox']")
    ].filter(isVisible);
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
      .filter(isVisible)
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
    const matchId = currentMatchId();
    if (matchId !== state.matchId) {
      state.matchId = matchId;
      resetMatchState();
      if (matchId) {
        createPanel();
        applySettings();
        loadMatch();
      } else {
        applySettings();
      }
    }

    if (!matchId || !state.payload) return;
    if (!state.mapId && Date.now() - state.lastMetaRefreshAt > 10000) refreshMatchMetadata();
    autoCallTick();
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

  async function init() {
    createPanel();
    state.settings = await Settings.getSettings();
    applySettings();
    Settings.onSettingsChanged((settings) => {
      state.settings = settings;
      applySettings();
    });
    pruneSentMarkers();
    tick();
    setInterval(tick, 1000);
    window.addEventListener("popstate", () => setTimeout(tick, 50));
    if (window.navigation) window.navigation.addEventListener("currententrychange", () => setTimeout(tick, 50));
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();
})();
