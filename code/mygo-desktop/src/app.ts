import { applyEvent, initialState, loadPreferences, savePreferences, setClientState, setPreferences, type AppEvent, type AppState, type Preferences } from "./app-state";
import type { ApplicationApi } from "./adapters/api";
import type { NodeAdapter } from "./adapters/node";
import { renderBoard } from "./board-view";
import { renderChat, clearRetainedDrafts, type ChatViewHandle } from "./chat-view";
import type { AccountDto, AnalysisReportDto, ChatMessageDto, RatingEntryDto, ReplayDto, RoomDto, RoomSummaryDto } from "./dto";
import { renderReplay, type ReplayViewHandle } from "./replay-view";
import { normalizeError } from "./errors";
import { deriveCapabilities, type Capabilities } from "./capabilities";
import { boardViewModel } from "./u06-board-model";
import { chatPermission, notificationKey, recordEmoji, shouldNotify } from "./u07-chat-model";
import { applyTerminalToStorage, clearIdentity, clearSeatSession, readAuth, readSeatSession, writeAuth, writeSeatSession, type IdentityStores, type StoredAuth } from "./storage";
import {
  controlGroups,
  drawOfferText,
  landlordPhase,
  playerCards,
  seatChangeReason,
  settlementText,
  type ControlItem,
} from "./u05-model";
import {
  applyModeConstraint,
  canRestoreSeat,
  groupRooms,
  identityState,
  isValidRoomCode,
  normalizeRoomCode,
  parseRoute,
  roomCardText,
  validateCreateRoom,
  type CreateRoomForm,
  type IdentityState,
  type Route,
} from "./u04-model";

export interface AppOptions {
  root: HTMLElement;
  adapter: ApplicationApi;
  stores: IdentityStores;
}

export interface DesktopApp {
  state(): AppState;
  navigate(path: string): void;
  dispose(): void;
}

const SEAT_LABEL: Record<string, string> = { north: "北", east: "东", south: "南", west: "西" };

const CONNECTION_TEXT: Record<string, string> = {
  idle: "未连接",
  connecting: "连接中…",
  connected: "服务器已连接",
  reconnecting: "正在重连…",
  disconnected: "连接已断开",
};

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = ""): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function action(label: string, onClick: () => void, className = "action"): HTMLButtonElement {
  const node = el("button", className, label);
  node.type = "button";
  node.onclick = () => { void onClick(); };
  return node;
}

function routeFromLocation(): Route {
  return parseRoute(location.pathname, location.search);
}

export function mountApp(options: AppOptions): DesktopApp {
  const { root, adapter, stores } = options;
  let state: AppState = initialState(loadPreferences(stores.localStorage));
  let target: HTMLElement = root;
  let checking = true;
  let busy = false;
  let notice = "";
  let ratings: RatingEntryDto[] = [];
  let announcements: ChatMessageDto[] = [];
  let panelsLoaded = false;
  let disposed = false;

  const createDraft: CreateRoomForm = { capacity: 4, mode: "ffa", visibility: "dark", name: "" };
  const loginDraft = { username: "", password: "" };
  let joinDraft = "";
  const pieceMarks: Record<string, Record<string, string>> = {};
  const chatDrafts: Record<string, string> = {};
  const chatHandles: ChatViewHandle[] = [];
  const notified = new Set<string>();
  const activeNotifications = new Map<string, Notification>();
  let lastTurnFrame: { code: string; viewerSeat: string | null; turn: string | null; ply: number } | null = null;
  let replayData: ReplayDto | null = null;
  let replayReport: AnalysisReportDto | null = null;
  let replayOpen = false;
  let replayHandle: ReplayViewHandle | null = null;

  function withTarget(node: HTMLElement, fn: () => void): void {
    const previous = target;
    target = node;
    try { fn(); } finally { target = previous; }
  }

  function setAccount(account: AccountDto | null): void {
    (adapter as NodeAdapter).setAccount?.(account);
  }

  const unsubscribe = adapter.subscribe((event: AppEvent) => {
    state = applyEvent(state, event);
    if (event.type === "lobby-auth" || event.type === "auth-cleared") checking = false;
    if (event.type === "game-error") notice = event.message;
    if (event.type === "session") {
      if (event.data.token) writeSeatSession(stores, event.data.token, event.data.code ?? "");
      else clearSeatSession(stores);
    }
    if (event.type === "terminal") {
      applyTerminalToStorage(stores, event.kind);
      if (event.kind === "account-deleted") setAccount(null);
    }
    if (event.type === "session" || event.type === "terminal" || event.type === "auth-cleared"
      || (event.type === "connection" && event.data.status === "disconnected")) {
      for (const key of Object.keys(pieceMarks)) delete pieceMarks[key];
      clearNotifications();
      lastTurnFrame = null;
      clearRetainedDrafts();
      replayData = null;
      replayReport = null;
      replayOpen = false;
    }
    if (event.type === "chat") {
      maybeNotify(event.scope, event.data);
      // 聊天事件只增量追加消息：不重建输入框，保留草稿、焦点、光标与待发送图片。
      for (const handle of chatHandles) if (handle.scope === event.scope) handle.updateMessages(event.data);
      return;
    }
    if (event.type === "room-state") maybeNotifyTurn(event.data);
    render();
  });

  function navigate(path: string): void {
    history.pushState({}, "", path);
    notice = "";
    render();
    void refreshLobby();
  }

  function renderHeader(route: Route): void {
    const header = el("header", "app-header");
    const nav = el("nav", "app-nav");
    nav.append(
      action("大厅", () => navigate("/"), route.name === "home" ? "action active" : "action"),
      action("赛事", () => navigate("/contests.html"), route.name === "contests" ? "action active" : "action"),
      action("设置", () => navigate("/settings.html"), route.name === "settings" ? "action active" : "action"),
      action("规则", () => { location.assign("/rules.html"); }, "action"),
    );
    const identity = identityState(state.server.account, checking);
    const labels: Record<IdentityState, string> = {
      checking: "身份校验中…",
      guest: "游客",
      pending: "账号审批中",
      restricted: "账号受限",
      expired: "登录已失效",
      bot: "BOT 账号",
      "logged-out": "已退出",
      ready: state.server.account?.name || state.server.account?.username || "已登录",
    };
    const box = el("div", "identity");
    box.append(el("span", `identity-state identity-${identity}`, labels[identity]));
    if (identity === "ready") {
      box.append(action("退出", () => {
        busy = true;
        notice = "";
        render();
        void adapter.logout().then(() => {
          clearIdentity(stores);
          setAccount(null);
          state = applyEvent(state, { type: "auth-cleared" });
          busy = false;
          navigate("/");
        }).catch((error) => { busy = false; notice = normalizeError(error).message; render(); });
      }, "action subtle"));
    } else if (identity !== "checking") {
      const back = route.name === "home" ? "/" : location.pathname;
      box.append(action("登录", () => navigate(`/login.html?next=${encodeURIComponent(back)}`), "action subtle"));
    }
    header.append(el("div", "brand", "四国军棋 · 桌面"), nav, box);
    target.append(header);
  }

  function renderConnection(): void {
    const status = state.server.connection.status;
    const bar = el("div", `connection connection-${status}`);
    bar.append(el("span", "connection-dot"), el("span", "connection-label", CONNECTION_TEXT[status] ?? status));
    if (status === "disconnected" || status === "reconnecting") {
      bar.append(action("重试连接", () => {
        void adapter.connect().catch((error) => { notice = normalizeError(error).message; render(); });
      }, "action subtle"));
    }
    target.append(bar);
  }

  function renderNotice(): void {
    const message = notice || state.server.lastError?.message || "";
    if (message) {
      const node = el("div", "notice", message);
      node.setAttribute("role", "alert");
      node.setAttribute("aria-live", "assertive");
      target.append(node);
    }
  }

  function renderCreateForm(): void {
    const form = el("form", "card create-form");
    form.append(el("h2", "", "新建房间"));
    const name = el("input", "text-input");
    name.type = "text";
    name.maxLength = 40;
    name.value = createDraft.name;
    name.placeholder = "房名（可选）";
    name.oninput = () => { createDraft.name = name.value; };

    const capacity = el("select", "select-input");
    for (const value of ["2", "3", "4"]) capacity.add(new Option(`${value} 人`, value));
    capacity.value = String(createDraft.capacity);
    capacity.onchange = () => {
      createDraft.capacity = Number(capacity.value) as 2 | 3 | 4;
      applyInPlace(createDraft);
      render();
    };

    const mode = el("select", "select-input");
    for (const [value, label] of [["ffa", "四方混战"], ["alliance", "对家结盟"], ["random", "半随机"], ["machine_random", "机房随机"], ["landlord", "斗地主"]]) {
      const option = new Option(label, value);
      option.disabled = value === "alliance" || value === "landlord" ? createDraft.capacity !== 4 : false;
      mode.add(option);
    }
    mode.value = createDraft.mode;
    mode.onchange = () => {
      createDraft.mode = mode.value as CreateRoomForm["mode"];
      applyInPlace(createDraft);
      render();
    };

    const visibility = el("select", "select-input");
    for (const [value, label] of [["dark", "暗棋"], ["semi", "半明"], ["light", "明棋"]]) visibility.add(new Option(label, value));
    visibility.value = createDraft.visibility;
    visibility.onchange = () => { createDraft.visibility = visibility.value as CreateRoomForm["visibility"]; render(); };

    const fields: Array<[string, HTMLElement]> = [["房名", name], ["人数", capacity], ["玩法", mode], ["可见性", visibility]];
    for (const [label, input] of fields) {
      const node = el("label", "field");
      node.append(el("span", "field-label", label), input);
      form.append(node);
    }

    const submit = action(busy ? "创建中…" : "创建房间", () => {
      const error = validateCreateRoom(createDraft);
      if (error) { notice = error; render(); return; }
      busy = true;
      render();
      void adapter.createRoom({ ...createDraft }).then((code) => {
        busy = false;
        navigate(`/room/${code}`);
      }).catch((error) => { busy = false; notice = normalizeError(error).message; render(); });
    }, "action primary");
    submit.type = "submit";
    form.onsubmit = (event) => { event.preventDefault(); submit.click(); };
    form.append(submit);
    target.append(form);
  }

  function applyInPlace(form: CreateRoomForm): void {
    const next = applyModeConstraint(form);
    form.mode = next.mode;
    form.visibility = next.visibility;
  }

  function renderJoinForm(): void {
    const form = el("form", "card join-form");
    form.append(el("h2", "", "加入房间"));
    const input = el("input", "text-input");
    input.type = "text";
    input.maxLength = 6;
    input.placeholder = "六位房号";
    input.value = joinDraft;
    input.oninput = () => { joinDraft = normalizeRoomCode(input.value); input.value = joinDraft; };
    const submit = action("加入", () => {
      if (!isValidRoomCode(joinDraft)) { notice = "请输入六位房间码"; render(); return; }
      busy = true;
      render();
      void adapter.joinRoom(joinDraft).then(() => {
        // joinRoom 只在收到服务端 session 确认后 resolve，失败走 catch 不跳转。
        busy = false;
        navigate(`/room/${joinDraft}`);
      }).catch((error) => { busy = false; notice = normalizeError(error).message; render(); });
    }, "action primary");
    submit.type = "submit";
    form.onsubmit = (event) => { event.preventDefault(); submit.click(); };
    form.append(input, submit);
    target.append(form);
  }

  function renderLobby(container: HTMLElement): void {
    const groups = groupRooms(state.server.lobby);
    withTarget(container, () => {
      container.append(el("h2", "", "对局大厅"));
      const titles = { setup: "布阵中", playing: "对局中", finished: "已完成" } as const;
      for (const key of ["setup", "playing", "finished"] as const) {
        const group = el("div", `room-group room-group-${key}`);
        group.append(el("h3", "", `${titles[key]}（${groups[key].length}）`));
        if (!groups[key].length) group.append(el("p", "muted", "暂无房间"));
        for (const room of groups[key]) group.append(renderRoomCard(room));
        container.append(group);
      }
    });
  }

  function renderRoomCard(room: RoomSummaryDto): HTMLElement {
    const text = roomCardText(room);
    const card = el("article", "room-card");
    const info = el("div", "room-info");
    info.append(el("strong", "", text.title), el("small", "", text.code), el("span", "muted", text.detail));
    const seatToken = readSeatSession(stores, room.code);
    const canRestore = canRestoreSeat(seatToken ? { [room.code]: seatToken } : {}, room.code);
    const enter = action(canRestore ? "继续对局" : text.action, () => {
      if (!state.server.account?.token) { navigate(`/login.html?next=${encodeURIComponent(`/room/${room.code}`)}`); return; }
      busy = true;
      render();
      const task = canRestore
        ? adapter.joinRoom(room.code, { seatToken: seatToken ?? undefined })
        : adapter.watchRoom ? adapter.watchRoom(room.code) : Promise.resolve();
      void task.then(() => {
        // 进场/观战确认到达后才解除 busy 并跳转；game-error 由 catch 呈现。
        busy = false;
        navigate(`/room/${room.code}`);
      }).catch((error) => { busy = false; notice = normalizeError(error).message; render(); });
    });
    card.append(info, enter);
    return card;
  }

  function renderPanels(container: HTMLElement): void {
    withTarget(container, () => {
      const news = el("section", "card panel");
      news.append(el("h2", "", "公告"));
      if (!announcements.length) news.append(el("p", "muted", "暂无公告，不影响建房"));
      else for (const item of announcements.slice(-8).reverse()) news.append(el("p", "panel-item", `${item.name}：${item.text}`));

      const rank = el("section", "card panel");
      rank.append(el("h2", "", "排名"));
      rank.append(
        action("人类", () => loadRatings("human"), "action subtle"),
        action("BOT", () => loadRatings("bot"), "action subtle"),
      );
      if (!ratings.length) rank.append(el("p", "muted", "暂无榜单，不影响建房"));
      else ratings.slice(0, 10).forEach((item, index) => rank.append(el("p", "panel-item", `${index + 1}. ${item.username} · ${item.rating ?? "未评级"}`)));
      container.append(news, rank);
    });
    if (!panelsLoaded) {
      panelsLoaded = true;
      void Promise.all([
        (adapter.fetchAnnouncements ? adapter.fetchAnnouncements() : Promise.resolve([])).then((items) => { announcements = items; }),
        (adapter.fetchRatings ? adapter.fetchRatings("human") : Promise.resolve([])).then((items) => { ratings = items; }),
      ]).then(() => { render(); }).catch(() => { /* panels are optional */ });
    }
  }

  function loadRatings(kind: "human" | "bot"): void {
    const task = adapter.fetchRatings ? adapter.fetchRatings(kind) : Promise.resolve([]);
    void task.then((items) => { ratings = items; render(); }).catch((error) => { notice = normalizeError(error).message; render(); });
  }

  function clearNotifications(): void {
    for (const item of activeNotifications.values()) item.close();
    activeNotifications.clear();
    notified.clear();
  }

  function maybeNotify(scope: string, messages: readonly ChatMessageDto[]): void {
    if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
    const room = state.server.room;
    for (const message of messages.slice(-20)) {
      const key = notificationKey(scope, room?.viewerSeat ?? null, room?.ply ?? 0, message);
      if (notified.has(key)) continue;
      notified.add(key);
      const kind = shouldNotify(state.preferences, message, state.server.account?.username ?? null, "mention") ? "mention" : null;
      if (!kind) continue;
      const item = new Notification("四国军棋 · 有人 @ 你", { body: `${message.name}：${message.text}`, tag: key });
      activeNotifications.set(key, item);
      item.onclick = () => { window.focus(); item.close(); activeNotifications.delete(key); };
    }
  }

  function maybeNotifyTurn(room: RoomDto): void {
    const previous = lastTurnFrame;
    lastTurnFrame = { code: room.code, viewerSeat: room.viewerSeat, turn: room.turn, ply: room.ply };
    if (!room.turn || !room.viewerSeat || room.turn !== room.viewerSeat) return;
    if (!previous || previous.code !== room.code || previous.viewerSeat !== room.viewerSeat || previous.turn === room.turn) return;
    if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
    const message: ChatMessageDto = {
      id: `turn:${room.code}:${room.ply}:${room.turn}`,
      name: "对局",
      text: "轮到你走棋",
      time: Date.now(),
    };
    const key = notificationKey(room.code, room.viewerSeat, room.ply, message);
    if (notified.has(key)) return;
    notified.add(key);
    if (!shouldNotify(state.preferences, message, state.server.account?.username ?? null, "turn")) return;
    const item = new Notification("四国军棋 · 轮到你走棋", { body: `${room.name || room.code}：${message.text}`, tag: key });
    activeNotifications.set(key, item);
    item.onclick = () => { window.focus(); item.close(); activeNotifications.delete(key); };
  }

  function renderChatPanel(container: HTMLElement, scope: string): void {
    const username = state.server.account?.username ?? "";
    const permission = chatPermission({
      connected: state.server.connection.status === "connected",
      loggedIn: Boolean(state.server.account?.token),
      muted: state.server.mutedUsers.includes(username),
      globallyMuted: state.server.bannedUsers.includes(username),
      accountType: state.server.account?.accountType ?? "human",
      spectator: state.server.room?.spectator ?? false,
      scope,
    });
    const handle = renderChat(container, {
      scope,
      messages: state.server.chat[scope] ?? [],
      account: state.server.account,
      preferences: state.preferences,
      permission,
      draft: chatDrafts[scope] ?? "",
      onDraft: (text) => { chatDrafts[scope] = text; },
      onSend: (text) => adapter.sendChat(scope, text),
      onUploadImage: (target, data) => {
        if (!adapter.uploadImage) throw new Error("当前适配器不支持图片上传");
        return adapter.uploadImage(target, data);
      },
      onEmoji: (emoji) => {
        state = setPreferences(state, { recentEmoji: recordEmoji(state.preferences, emoji) });
        savePreferences(stores.localStorage, state.preferences);
      },
      onError: (message) => { notice = message; render(); },
    });
    chatHandles.push(handle);
  }

  function updatePreference<K extends keyof Preferences>(key: K, value: Preferences[K]): void {
    state = setPreferences(state, { [key]: value } as Partial<Preferences>);
    savePreferences(stores.localStorage, state.preferences);
    render();
  }

  async function requestNotificationPermission(): Promise<boolean> {
    if (typeof Notification === "undefined") { notice = "当前环境不支持系统通知"; render(); return false; }
    if (Notification.permission === "granted") return true;
    try {
      const permission = await Notification.requestPermission();
      notice = permission === "granted" ? "通知权限已开启" : "通知权限未开启，请在系统设置中允许";
      render();
      return permission === "granted";
    } catch {
      notice = "通知权限请求失败，请在系统设置中允许";
      render();
      return false;
    }
  }

  function renderSettings(): void {
    const card = el("section", "card settings-card");
    card.append(el("h1", "", "设置"), el("p", "muted", "偏好只写入当前 origin；令牌与座位令牌单独管理。"));
    const options: Array<{ key: keyof Preferences; label: string; notification?: boolean }> = [
      { key: "theme", label: "浅色主题" },
      { key: "language", label: "英文界面" },
      { key: "avatarVisible", label: "显示头像" },
      { key: "chatAvatars", label: "显示聊天头像" },
      { key: "pieceMarks", label: "显示棋子标记" },
      { key: "turnNotifications", label: "走棋提醒", notification: true },
      { key: "mentionNotifications", label: "@ 提醒", notification: true },
    ];
    for (const option of options) {
      const input = el("input");
      input.type = "checkbox";
      input.checked = option.key === "theme" ? state.preferences.theme === "light"
        : option.key === "language" ? state.preferences.language === "en"
        : Boolean(state.preferences[option.key]);
      input.onchange = () => {
        const value = option.key === "theme" ? (input.checked ? "light" : "dark")
          : option.key === "language" ? (input.checked ? "en" : "zh")
          : input.checked;
        void (async () => {
          // 权限被拒绝或请求失败时不写入 true，复选框状态也一并回退。
          if (option.notification && input.checked && !(await requestNotificationPermission())) {
            input.checked = false;
            return;
          }
          updatePreference(option.key, value as never);
        })();
      };
      const label = el("label", "field");
      label.append(input, el("span", "field-label", option.label));
      card.append(label);
    }
    const opacity = el("input");
    opacity.type = "range";
    opacity.min = "20";
    opacity.max = "100";
    opacity.value = String(state.preferences.boardOpacity);
    opacity.onchange = () => updatePreference("boardOpacity", Number(opacity.value));
    const opacityLabel = el("label", "field");
    opacityLabel.append(el("span", "field-label", "棋盘透明度"), opacity);
    card.append(opacityLabel);
    card.append(el("p", "muted", `最近表情：${state.preferences.recentEmoji.join(" ") || "暂无"}`));
    card.append(action("返回大厅", () => navigate("/"), "action subtle"));
    target.append(card);
  }

  function renderHome(title = "大厅", subtitle = "创建房间、加入对局或浏览正在进行与已完成的比赛。"): void {
    target.append(el("h1", "hero-title", title));
    target.append(el("p", "hero-subtitle", subtitle));
    renderConnection();
    renderNotice();

    const grid = el("div", "home-grid");
    const left = el("div", "home-left");
    withTarget(left, () => { renderCreateForm(); renderJoinForm(); });
    const panels = el("aside", "side-panels");
    renderPanels(panels);
    const lobby = el("section", "lobby");
    renderLobby(lobby);
    const chat = el("aside", "chat-shell");
    renderChatPanel(chat, "lobby");
    grid.append(left, panels, lobby, chat);
    target.append(grid);
  }

  function renderLogin(route: Route): void {
    const card = el("section", "card login-card");
    card.append(el("h1", "", "登录"), el("p", "muted", `登录后将返回：${route.next}`));
    const form = el("form");
    const username = el("input", "text-input");
    username.type = "text";
    username.autocomplete = "username";
    username.value = loginDraft.username;
    username.oninput = () => { loginDraft.username = username.value; };
    const password = el("input", "text-input");
    password.type = "password";
    password.autocomplete = "current-password";
    password.value = loginDraft.password;
    password.oninput = () => { loginDraft.password = password.value; };
    const field = (label: string, input: HTMLElement): HTMLElement => {
      const node = el("label", "field");
      node.append(el("span", "field-label", label), input);
      return node;
    };
    const submit = action(busy ? "登录中…" : "登录", () => {
      if (!loginDraft.username || !loginDraft.password) { notice = "请输入账号和密码"; render(); return; }
      busy = true;
      render();
      void adapter.login(loginDraft.username, loginDraft.password).then((account) => {
        busy = false;
        writeAuth(stores, { ...account } as StoredAuth);
        setAccount(account);
        loginDraft.password = "";
        if (account.accountType === "bot") { location.assign("/bot-studio.html"); return; }
        navigate(route.next);
      }).catch((error) => { busy = false; notice = normalizeError(error).message; render(); });
    }, "action primary");
    submit.type = "submit";
    form.onsubmit = (event) => { event.preventDefault(); submit.click(); };
    form.append(field("账号", username), field("密码", password), submit);
    card.append(form, action("注册账号", () => { location.assign("/register.html"); }, "action subtle"));
    target.append(card);
  }

  function runAction(task: Promise<unknown> | void, success?: (value: unknown) => void): void {
    busy = true;
    render();
    Promise.resolve(task).then((value) => {
      // 这里的 task 已包含服务端确认（走棋/开局/认输）；确认到达前 busy 不清空。
      if (disposed) return;
      busy = false;
      success?.(value);
      render();
    }).catch((error) => {
      if (disposed) return;
      busy = false;
      notice = normalizeError(error).message;
      render();
    });
  }

  async function openReplay(full: boolean): Promise<void> {
    const room = state.server.room;
    if (!room) return;
    busy = true;
    render();
    try {
      replayData = await adapter.requestReplay(room.code, full);
      try { replayReport = await adapter.requestAnalysis(room.code); }
      catch { replayReport = null; }
      replayOpen = true;
    } catch (error) {
      notice = normalizeError(error).message;
    } finally {
      busy = false;
      render();
    }
  }

  async function startAnalysis(): Promise<void> {
    const room = state.server.room;
    if (!room) return;
    try {
      await adapter.startAnalysis(room.code);
      replayReport = await adapter.requestAnalysis(room.code);
      render();
    } catch (error) {
      notice = normalizeError(error).message;
      render();
    }
  }

  function invokeControl(item: ControlItem, caps: Capabilities): void {
    if (!item.enabled) return;
    if (item.confirm && !window.confirm(item.confirm)) return;
    const room = state.server.room;
    if (!room) return;
    const code = room.code;
    const viewer = room.viewerSeat;
    switch (item.id) {
      case "take-seat":
        if (viewer) { notice = seatChangeReason(room, viewer) ?? ""; render(); if (notice) return; }
        runAction(adapter.takeSeat(room.players.find((player) => player.empty)?.seat ?? "north")); return;
      case "leave-seat": runAction(adapter.leaveSeat()); return;
      case "randomize": runAction(adapter.randomizeSetup()); return;
      case "mirror": runAction(adapter.mirrorSetup()); return;
      case "reroll": runAction(adapter.rerollMachineSetup?.()); return;
      case "ready": runAction(adapter.toggleReady()); return;
      case "claim": runAction(adapter.claimLandlord?.()); return;
      case "start": runAction(adapter.startGame()); return;
      case "undo": runAction(adapter.undo()); return;
      case "resign": runAction(adapter.resign()); return;
      case "draw": runAction(adapter.drawVote(true)); return;
      case "vote-draw": runAction(adapter.drawVote(true, room.drawOffer?.id)); return;
      case "hint":
        runAction(adapter.requestHint?.(code), (value) => {
          const hint = value as { text?: string } | undefined;
          notice = hint?.text || "提示已生成，请在棋盘高亮中查看";
        });
        return;
      case "configure": notice = "房间设置由 U05 后续表单接入"; render(); return;
      case "kick": notice = "踢出成员需选择具体席位，将在成员卡接入"; render(); return;
      case "close-room": runAction(adapter.closeRoom?.()); return;
      case "admin-finish": runAction(adapter.adminFinish?.(code)); return;
      case "admin-reveal": runAction(adapter.toggleAdminReveal?.(!room.adminRevealEnabled)); return;
      case "bot-debug": runAction(adapter.setBotDebug?.(!room.botDebugEnabled)); return;
      case "add-bot": notice = "添加 BOT 需选择席位与账号，将在成员卡接入"; render(); return;
      case "download": void openReplay(true); return;
      case "replay": void openReplay(false); return;
      default: break;
    }
    const match = /^(save|load|delete)-layout-(\d+)$/.exec(item.id);
    if (match?.[1] && match[2]) {
      const index = Number(match[2]);
      const task = match[1] === "save" ? adapter.saveLayout?.(`阵型 ${index + 1}`)
        : match[1] === "load" ? adapter.loadLayout?.(index)
        : adapter.deleteLayout?.(index);
      runAction(task);
    }
  }

  function handleBoardNode(id: string): void {
    const room = state.server.room;
    if (!room) return;
    if (!id || state.client.selectedNode === id) {
      state = setClientState(state, { selectedNode: null });
      render();
      return;
    }
    const selected = state.client.selectedNode;
    if (!selected) {
      state = setClientState(state, { selectedNode: id });
      render();
      return;
    }
    const caps = deriveCapabilities(room, state.server.connection.status);
    const task = room.phase === "setup"
      ? (caps.mirrorSetup ? adapter.swapSetup?.(selected, id) : undefined)
      : (caps.move ? adapter.move(selected, id) : undefined);
    if (!task) {
      notice = room.phase === "setup" ? "当前不能交换阵型" : "现在不是你的回合或没有走棋权限";
      state = setClientState(state, { selectedNode: null });
      render();
      return;
    }
    state = setClientState(state, { selectedNode: null });
    runAction(task);
  }

  function handleBoardMark(pieceId: string): void {
    const room = state.server.room;
    const meta = state.server.boardMeta;
    if (!room || !meta) return;
    const names = meta.pieceNames ?? {};
    const choices = Object.keys(names).slice(0, 12);
    const current = pieceMarks[room.code]?.[pieceId] ?? "";
    const answer = window.prompt("标记这枚暗棋（只影响你的视角）", current);
    if (answer === null) return;
    pieceMarks[room.code] ??= {};
    if (!answer.trim()) delete pieceMarks[room.code]![pieceId];
    else if (!choices.length || choices.includes(answer.trim())) pieceMarks[room.code]![pieceId] = answer.trim();
    else { notice = `未知标记：${answer.trim()}`; }
    render();
  }

  function renderBoardSection(container: HTMLElement, room: RoomDto, caps: Capabilities): void {
    const meta = state.server.boardMeta;
    if (!meta) {
      container.append(el("p", "muted", "尚未收到棋盘几何数据（board-meta）。"));
      return;
    }
    const wrapper = el("div", "board-wrapper");
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.classList.add("game-board");
    wrapper.append(svg);
    container.append(wrapper);
    renderBoard(svg, boardViewModel(meta, room, {
      instanceId: `room-${room.code}`,
      selectedNode: state.client.selectedNode,
      marks: pieceMarks[room.code] ?? {},
      interactive: caps.move || caps.mirrorSetup,
    }), { onNode: handleBoardNode, onMark: handleBoardMark });
  }

  function renderRoomWorkspace(container: HTMLElement, room: RoomDto, caps: Capabilities): void {
    const header = el("div", "room-header");
    header.append(
      el("strong", "", room.name || room.code),
      el("small", "", room.code),
      el("span", "muted", `视角：${room.viewerSeat ? SEAT_LABEL[room.viewerSeat] : "观战"} · ${room.phase === "setup" ? "布阵" : room.phase === "playing" ? "对局" : "结束"}`),
    );
    header.append(action("复制邀请", () => {
      void navigator.clipboard?.writeText(`${location.origin}/room/${room.code}`).then(() => { notice = "邀请链接已复制"; render(); }).catch(() => { notice = "复制失败，请手动复制地址"; render(); });
    }, "action subtle"));
    container.append(header);
    renderBoardSection(container, room, caps);

    const landlord = landlordPhase(room);
    if (landlord !== "none") {
      container.append(el("p", "notice", landlord === "calling" ? "等待玩家抢地主" : landlord === "setup" ? "抢地主完成，请继续布阵" : "等待房主开始抢地主"));
    }
    const offer = drawOfferText(room);
    if (offer) container.append(el("p", "notice", offer));
    const settlement = settlementText(room);
    if (settlement) {
      const panel = el("section", "settlement");
      panel.append(el("h2", "", settlement.title), el("p", "", settlement.detail));
      container.append(panel);
    }

    const seats = el("div", "seat-grid");
    for (const card of playerCards(room)) {
      const node = el("article", `seat-card${card.activeTurn ? " active-turn" : ""}${card.eliminated ? " eliminated" : ""}`);
      node.append(el("strong", "", `${SEAT_LABEL[card.seat]} · ${card.name}`));
      if (card.tags.length) node.append(el("span", "seat-tags", card.tags.join(" / ")));
      if (card.rating) node.append(el("span", "muted", card.rating));
      if (card.ratingDelta) node.append(el("span", "rating-delta", card.ratingDelta));
      seats.append(node);
    }
    container.append(seats);
    container.append(el("p", "muted", "点击己方棋子选择起点，再点击目标点；可用方向键移动焦点、Enter/Space 确认、Esc 取消，暗棋按 M 标记。"));

    for (const group of controlGroups(room, caps)) {
      const section = el("section", "card control-group");
      section.append(el("h3", "", group.title));
      const row = el("div", "control-row");
      for (const item of group.items) {
        const node = action(item.label, () => invokeControl(item, caps), item.enabled ? "action" : "action disabled");
        node.disabled = !item.enabled;
        if (item.confirm) node.title = item.confirm;
        row.append(node);
      }
      section.append(row);
      container.append(section);
    }
  }

  function renderRoom(route: Route): void {
    const room = state.server.room?.code === route.code ? state.server.room : null;
    const card = el("section", "card room-entry");
    card.append(el("h1", "", `房间 ${route.code ?? "-"}`));
    if (room) {
      renderRoomWorkspace(card, room, deriveCapabilities(room, state.server.connection.status));
    } else {
      card.append(el("p", "muted", "尚未收到该房间的权威快照，可继续等待或重新进入。"));
    }
    const code = route.code;
    const seatToken = readSeatSession(stores, code ?? undefined);
    if (seatToken && code) {
      card.append(action("继续对局", () => {
        busy = true;
        render();
        void adapter.joinRoom(code, { seatToken }).then(() => { busy = false; render(); }).catch((error) => { busy = false; notice = normalizeError(error).message; render(); });
      }, "action primary"));
    }
    if (code) {
      card.append(action("观战进入", () => {
        busy = true;
        render();
        const task = adapter.watchRoom ? adapter.watchRoom(code) : Promise.resolve();
        void task.then(() => { busy = false; render(); }).catch((error) => { busy = false; notice = normalizeError(error).message; render(); });
      }, "action"));
    }
    card.append(action("返回大厅", () => navigate("/"), "action subtle"));
    target.append(card);
    if (code) {
      const chat = el("aside", "chat-shell room-chat");
      renderChatPanel(chat, code);
      target.append(chat);
    }
    if (replayOpen && replayData && room) {
      const panel = el("div", "replay-shell");
      replayHandle = renderReplay(panel, {
        replay: replayData,
        report: replayReport,
        room,
        boardMeta: state.server.boardMeta,
        index: state.client.replayIndex,
        onIndex: (value) => { state = setClientState(state, { replayIndex: value }); },
        onStartAnalysis: startAnalysis,
        onError: (message) => { notice = message; render(); },
      });
      target.append(panel);
    }
  }

  function renderContests(): void {
    renderHome("比赛", "这里沿用服务端的 /contests.html 入口，房间列表与大厅保持同一份权威数据。");
  }

  function render(): void {
    if (disposed) return;
    target = root;
    for (const handle of chatHandles.splice(0)) handle.destroy();
    replayHandle?.destroy();
    replayHandle = null;
    root.replaceChildren();
    const route = routeFromLocation();
    renderHeader(route);
    if (route.name === "home") renderHome();
    else if (route.name === "login") { renderConnection(); renderNotice(); renderLogin(route); }
    else if (route.name === "room") { renderConnection(); renderNotice(); renderRoom(route); }
    else if (route.name === "contests") { renderConnection(); renderNotice(); renderContests(); }
    else if (route.name === "settings") { renderConnection(); renderNotice(); renderSettings(); }
    else {
      renderNotice();
      const card = el("section", "card");
      card.append(el("h1", "", "页面不存在"), el("p", "muted", location.pathname));
      card.append(action("返回大厅", () => navigate("/"), "action"));
      root.append(card);
    }
  }

  async function refreshLobby(): Promise<void> {
    if (!["home", "contests"].includes(routeFromLocation().name)) return;
    try {
      const rooms = await adapter.fetchLobby();
      state = applyEvent(state, { type: "room-list", data: rooms });
      render();
    } catch (error) {
      notice = normalizeError(error).message;
      render();
    }
  }

  const onPopState = (): void => { render(); void refreshLobby(); };
  window.addEventListener("popstate", onPopState);

  void (async () => {
    render();
    const stored = readAuth(stores);
    if (stored) setAccount(stored as unknown as AccountDto);
    try {
      await adapter.connect();
      if (stored) {
        try {
          const refreshed = await adapter.refreshMe();
          if (refreshed) {
            setAccount(refreshed);
          } else {
            // 服务端返回 null（401）表示身份已失效：清理本地身份并广播 auth-cleared。
            clearIdentity(stores);
            setAccount(null);
            state = applyEvent(state, { type: "auth-cleared" });
          }
        } catch (error) {
          // 只在此处保留网络/重连错误：令牌可能仍有效，等待下次重试；其他错误交外层提示。
          const normalized = normalizeError(error);
          if (normalized.kind !== "reconnect" && normalized.kind !== "service-unavailable") throw error;
          notice = normalized.message;
        }
      }
    } catch (error) {
      notice = normalizeError(error).message;
    }
    checking = false;
    render();
    await refreshLobby();
  })();

  return {
    state: () => state,
    navigate,
    dispose: () => {
      disposed = true;
      clearRetainedDrafts();
      unsubscribe();
      window.removeEventListener("popstate", onPopState);
      adapter.disconnect();
    },
  };
}
