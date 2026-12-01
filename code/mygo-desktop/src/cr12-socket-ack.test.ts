import { describe, expect, it } from "bun:test";
import { NodeAdapter, type SocketLike } from "./adapters/node";
import { mountApp } from "./app";
import type { AppEvent } from "./app-state";
import { clearRetainedDrafts, renderChat } from "./chat-view";
import { ANALYSIS_STATUSES, ANALYSIS_WARNING_CODES } from "./dto";
import { AppError } from "./errors";
import { readAuth, writeAuth, type StorageLike } from "./storage";
import { normalizeAnalysisReport } from "./u08-replay-model";
import { DEFAULT_PREFERENCES } from "./app-state";

class AckSocket implements SocketLike {
  connected = false;
  id = "ack-1";
  readonly emitted: Array<[string, unknown[]]> = [];
  private readonly listeners = new Map<string, Array<(...args: unknown[]) => void>>();

  on(event: string, listener: (...args: unknown[]) => void): void {
    const list = this.listeners.get(event) ?? [];
    list.push(listener);
    this.listeners.set(event, list);
  }

  off(event: string, listener: (...args: unknown[]) => void): void {
    const list = this.listeners.get(event) ?? [];
    this.listeners.set(event, list.filter((item) => item !== listener));
  }

  emit(event: string, ...args: unknown[]): unknown {
    this.emitted.push([event, args]);
    return this;
  }

  connect(): void { this.connected = true; this.receive("connect"); }
  disconnect(): void { this.connected = false; this.receive("disconnect"); }

  receive(event: string, ...args: unknown[]): void {
    for (const listener of Array.from(this.listeners.get(event) ?? [])) listener(...args);
  }
}

async function connectedAdapter(fetchImpl?: (input: string) => Promise<Response>) {
  const socket = new AckSocket();
  const adapter = new NodeAdapter({
    fetch: fetchImpl ?? (async () => new Response("[]", { status: 200 })),
    createSocket: () => socket,
  });
  await adapter.connect();
  return { socket, adapter };
}

async function caught(task: Promise<unknown>): Promise<AppError | null> {
  try {
    await task;
    return null;
  } catch (error) {
    return error instanceof AppError ? error : null;
  }
}

function memory(): StorageLike {
  const data = new Map<string, string>();
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => { data.set(key, value); },
    removeItem: (key) => { data.delete(key); },
  };
}

class FakeElement {
  children: FakeElement[] = [];
  className = "";
  textContent = "";
  title = "";
  type = "";
  value = "";
  checked = false;
  disabled = false;
  focused = false;
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  files: unknown = null;
  onclick: any = null;
  oninput: any = null;
  onchange: any = null;
  onkeydown: any = null;
  onsubmit: any = null;
  classList = { add() {}, remove() {}, toggle() {}, contains: () => false };

  constructor(readonly tagName: string) {}
  append(...items: FakeElement[]): void { this.children.push(...items); }
  replaceChildren(...items: FakeElement[]): void { this.children = items; }
  add(...items: FakeElement[]): void { this.children.push(...items); }
  remove(): void {}
  addEventListener(): void {}
  removeEventListener(): void {}
  setAttribute(): void {}
  getAttribute(): null { return null; }
  focus(): void { this.focused = true; }
  click(): void {}
  querySelector(): null { return null; }
  querySelectorAll(): FakeElement[] { return []; }
}

class FakeNotification {
  static permission = "default";
  static requests = 0;
  static readonly instances: FakeNotification[] = [];
  static requestPermission = async (): Promise<string> => {
    FakeNotification.requests += 1;
    FakeNotification.permission = "denied";
    return "denied";
  };
  readonly body?: string;
  readonly tag?: string;
  onclick: any = null;

  constructor(readonly title: string, options?: { body?: string; tag?: string }) {
    this.body = options?.body;
    this.tag = options?.tag;
    FakeNotification.instances.push(this);
  }
  close(): void {}
}

function installDom(pathname = "/") {
  const g = globalThis as any;
  const keys = ["document", "window", "location", "history", "navigator", "Option", "Notification"];
  const previous: Record<string, unknown> = {};
  for (const key of keys) previous[key] = g[key];
  const created: FakeElement[] = [];
  const element = (tag: string): FakeElement => {
    const node = new FakeElement(tag);
    created.push(node);
    return node;
  };
  g.document = {
    createElement: element,
    createElementNS: (_ns: string, tag: string) => element(tag),
    querySelector: () => null,
  };
  g.window = { addEventListener() {}, removeEventListener() {}, focus() {}, confirm: () => true, prompt: () => null };
  g.location = { pathname, search: "", origin: "http://localhost", assign() {} };
  g.history = { pushState() {} };
  g.navigator = { clipboard: { writeText: async () => {} } };
  g.Option = class { constructor(public text: string, public value: string) {} };
  g.Notification = FakeNotification;
  return { created, restore: () => { for (const key of keys) g[key] = previous[key]; } };
}

function fakeAdapter(overrides: Record<string, any> = {}) {
  let listener: ((event: AppEvent) => void) | null = null;
  const adapter: any = {
    kind: "snapshot",
    connect: async () => {},
    disconnect: () => {},
    subscribe(fn: (event: AppEvent) => void) { listener = fn; return () => { listener = null; }; },
    refreshMe: async () => null,
    fetchLobby: async () => [],
    fetchRatings: async () => [],
    fetchAnnouncements: async () => [],
    setAccount: () => {},
    ...overrides,
  };
  return { adapter, emit: (event: AppEvent): void => listener?.(event) };
}

function roomFrame(overrides: Record<string, unknown> = {}): any {
  return {
    code: "GO1234", name: "测试房间", phase: "playing", turn: "east",
    viewerSeat: "north", viewerName: "north", ply: 1, spectator: false,
    players: [], pieces: [], logs: [], lastMove: null,
    ...overrides,
  };
}

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 5));

describe("CR-12 Socket 确认、身份与通知回归", () => {
  it("refreshMe 遇到 401 返回 null 并清空适配器身份", async () => {
    const { adapter } = await connectedAdapter(async (input) => String(input) === "/api/me"
      ? new Response(JSON.stringify({ error: "令牌已失效" }), { status: 401 })
      : new Response("[]", { status: 200 }));
    adapter.setAccount({ username: "north", name: "北", admin: false, accountType: "human", rating: null, token: "expired" });
    expect(await adapter.refreshMe()).toBeNull();
    expect((adapter as any).account).toBeNull();
  });

  it("joinRoom/watchRoom 只在 session 确认后完成，game-error 立即 reject 且清理 waiter", async () => {
    for (const method of ["joinRoom", "watchRoom"] as const) {
      const { socket, adapter } = await connectedAdapter();
      const pending = adapter[method]("go1234");
      expect(adapter.pendingWaiterCount).toBe(1);
      socket.receive("game-error", "没有找到这个房间");
      expect(await caught(pending) instanceof AppError).toBe(true);
      expect(adapter.pendingWaiterCount).toBe(0);
      adapter.disconnect();
    }
    const { socket, adapter } = await connectedAdapter();
    const pending = adapter.joinRoom("go1234");
    socket.receive("session", { code: "GO1234", token: null, seat: null });
    await pending;
    expect(adapter.pendingWaiterCount).toBe(0);
    expect(socket.emitted.some(([event]) => event === "join-room")).toBe(true);
    adapter.disconnect();
  });

  it("terminal 事件让在途 Socket 操作立即失败", async () => {
    const { socket, adapter } = await connectedAdapter();
    const pending = adapter.joinRoom("GO1234");
    socket.receive("kicked");
    expect(await caught(pending) instanceof AppError).toBe(true);
    expect(adapter.pendingWaiterCount).toBe(0);
    adapter.disconnect();
  });

  it("move/startGame/resign 与服务端错误竞速，失败时 reject 不泄漏计时器", async () => {
    const actions: Array<(adapter: NodeAdapter) => Promise<void>> = [
      (adapter) => adapter.move("n1", "e1"),
      (adapter) => adapter.startGame(),
      (adapter) => adapter.resign(),
    ];
    for (const action of actions) {
      const { socket, adapter } = await connectedAdapter();
      const pending = action(adapter);
      socket.receive("game-error", "你没有权限执行该操作");
      const error = await caught(pending);
      expect(error instanceof AppError).toBe(true);
      expect(error?.kind).toBe("forbidden");
      expect(adapter.pendingWaiterCount).toBe(0);
      adapter.disconnect();
    }
  });

  it("走棋与认输在权威 room-state 到达后才 resolve", async () => {
    const { socket, adapter } = await connectedAdapter();
    socket.receive("session", { code: "GO1234", token: "seat", seat: "north" });
    socket.receive("room-state", roomFrame());
    const move = adapter.move("n1", "e1");
    socket.receive("room-state", roomFrame({ ply: 2, turn: "east", lastMove: { from: "n1", to: "e1" } }));
    await move;
    expect(adapter.pendingWaiterCount).toBe(0);

    const resign = adapter.resign();
    socket.receive("room-state", roomFrame({
      ply: 3, phase: "finished", winner: "east",
      players: [{ seat: "north", name: "北", eliminated: true }],
    }));
    await resign;
    expect(adapter.pendingWaiterCount).toBe(0);
    adapter.disconnect();
  });

  it("启动 refreshMe 返回 null 时清身份并应用 auth-cleared", async () => {
    const dom = installDom();
    try {
      const stores = { localStorage: memory(), sessionStorage: memory() };
      writeAuth(stores, { username: "north", token: "expired" });
      const { adapter, emit } = fakeAdapter({ refreshMe: async () => null });
      const app = mountApp({ root: new FakeElement("div") as any, adapter, stores });
      emit({ type: "room-state", roomCode: "GO1234", data: roomFrame() });
      await flush();
      expect(app.state().server.room).toBeNull();
      expect(app.state().server.account).toBeNull();
      expect(readAuth(stores)).toBeNull();
      app.dispose();
    } finally {
      dom.restore();
    }
  });

  it("启动 refreshMe 网络错误时保留本地身份", async () => {
    const dom = installDom();
    try {
      const stores = { localStorage: memory(), sessionStorage: memory() };
      writeAuth(stores, { username: "north", token: "still-valid" });
      const { adapter } = fakeAdapter({
        refreshMe: async () => { throw new AppError("service-unavailable", "network down", true); },
      });
      const app = mountApp({ root: new FakeElement("div") as any, adapter, stores });
      await flush();
      expect(readAuth(stores)?.token).toBe("still-valid");
      app.dispose();
    } finally {
      dom.restore();
    }
  });

  it("chat 事件只增量更新消息，不重建输入框或清空草稿", async () => {
    const dom = installDom();
    try {
      const { adapter, emit } = fakeAdapter();
      mountApp({ root: new FakeElement("div") as any, adapter, stores: { localStorage: memory(), sessionStorage: memory() } });
      await flush();
      const textarea = dom.created.find((node) => node.tagName === "textarea");
      expect(textarea).toBeTruthy();
      textarea!.value = "未发送草稿";
      textarea!.focus();
      dom.created.length = 0; // 只观察 chat 事件之后是否重建输入框
      emit({
        type: "chat", scope: "lobby",
        data: [{ id: "m1", name: "东家", text: "新消息", time: 1 }],
      });
      await flush();
      expect(dom.created.filter((node) => node.tagName === "textarea").length).toBe(0);
      expect(dom.created.find((node) => node.tagName === "textarea")).toBeUndefined();
      expect(textarea!.value).toBe("未发送草稿");
      expect(textarea!.focused).toBe(true);
    } finally {
      dom.restore();
    }
  });

  it("轮到 viewer 且 turn 变化时发通知并按 notificationKey 去重", async () => {
    const dom = installDom();
    FakeNotification.permission = "granted";
    FakeNotification.requests = 0;
    FakeNotification.instances.length = 0;
    try {
      const local = memory();
      local.setItem("desktop.turn-notifications", "1");
      const { adapter, emit } = fakeAdapter();
      const app = mountApp({ root: new FakeElement("div") as any, adapter, stores: { localStorage: local, sessionStorage: memory() } });
      await flush();
      expect(FakeNotification.instances.length).toBe(0);
      emit({ type: "room-state", roomCode: "GO1234", data: roomFrame() });
      emit({ type: "room-state", roomCode: "GO1234", data: roomFrame({ turn: "north", ply: 2 }) });
      expect(FakeNotification.instances.length).toBe(1);
      expect(FakeNotification.instances[0]?.title).toContain("轮到你");
      emit({ type: "room-state", roomCode: "GO1234", data: roomFrame({ turn: "north", ply: 2 }) });
      emit({ type: "room-state", roomCode: "GO1234", data: roomFrame({ turn: "east", ply: 3 }) });
      emit({ type: "room-state", roomCode: "GO1234", data: roomFrame({ turn: "north", ply: 2 }) });
      expect(FakeNotification.instances.length).toBe(1);
      app.dispose();
    } finally {
      dom.restore();
    }
  });

  it("通知权限被拒绝时不写入 true 并回退复选框", async () => {
    const dom = installDom("/settings.html");
    FakeNotification.permission = "default";
    FakeNotification.requests = 0;
    try {
      const local = memory();
      const { adapter } = fakeAdapter();
      const app = mountApp({ root: new FakeElement("div") as any, adapter, stores: { localStorage: local, sessionStorage: memory() } });
      await flush();
      const checkboxes = dom.created.filter((node) => node.tagName === "input" && node.type === "checkbox").slice(-7);
      expect(checkboxes.length).toBe(7);
      const turnBox = checkboxes[5]!;
      turnBox.checked = true;
      turnBox.onchange();
      await flush();
      expect(FakeNotification.requests).toBe(1);
      expect(turnBox.checked).toBe(false);
      expect(local.getItem("desktop.turn-notifications")).not.toBe("1");
      app.dispose();
    } finally {
      dom.restore();
    }
  });

  it("聊天视图 destroy 保留草稿图片 URL，显式清理时才撤销", async () => {
    const dom = installDom();
    const g = globalThis as any;
    const previousCreate = g.URL?.createObjectURL;
    const previousRevoke = g.URL?.revokeObjectURL;
    const revoked: string[] = [];
    let createdUrl = 0;
    try {
      g.URL.createObjectURL = () => { createdUrl += 1; return `blob:draft-${createdUrl}`; };
      g.URL.revokeObjectURL = (url: string) => { revoked.push(url); };
      const host = new FakeElement("div");
      const options: any = {
        scope: "lobby", messages: [], account: null,
        preferences: DEFAULT_PREFERENCES,
        permission: { canSend: true, canRecall: false, canMute: false, reason: null },
        draft: "草稿文本", onDraft: () => {}, onSend: async () => {},
        onUploadImage: async () => ({ url: "/api/images/x" }), onEmoji: () => {}, onError: () => {},
      };
      const handle = renderChat(host as any, options);
      const textarea = dom.created.find((node) => node.tagName === "textarea")!;
      expect(textarea.value).toBe("草稿文本");
      const fileInput = dom.created.find((node) => node.tagName === "input" && node.type === "file")!;
      fileInput.files = [{ name: "a.png", type: "image/png", size: 10 }];
      fileInput.onchange();
      expect(createdUrl).toBe(1);
      textarea.value = "草稿文本未发送";
      handle.updateMessages([{ id: "m1", name: "东家", text: "新消息", time: 1 }]);
      await flush();
      expect(textarea.value).toBe("草稿文本未发送");
      handle.destroy();
      expect(revoked).toEqual([]);
      const restored = renderChat(new FakeElement("div") as any, { ...options, draft: "" });
      expect(createdUrl).toBe(1);
      restored.destroy();
      expect(revoked).toEqual([]);
      clearRetainedDrafts("lobby");
      expect(revoked).toEqual(["blob:draft-1"]);
    } finally {
      if (previousCreate) g.URL.createObjectURL = previousCreate;
      else delete g.URL.createObjectURL;
      if (previousRevoke) g.URL.revokeObjectURL = previousRevoke;
      else delete g.URL.revokeObjectURL;
      dom.restore();
    }
  });

  it("分析状态与告警码共用 dto 单一枚举", () => {
    expect(ANALYSIS_STATUSES).toEqual(["missing", "pending", "partial", "ready", "failed"]);
    expect(ANALYSIS_WARNING_CODES).toContain("legacy-replay");
    const report = normalizeAnalysisReport({ code: "GO1234", moves: [], warnings: ["旧棋谱缺少逐帧索引"] });
    expect(report?.status).toBe("partial");
  });
});
