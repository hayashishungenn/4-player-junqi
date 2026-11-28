import { describe, expect, it } from "bun:test";
import { applyEvent, initialState, loadPreferences, preferenceStorageKeys, setClientState, type AppEvent, type AppState } from "./app-state";
import { SnapshotAdapter } from "./adapters/snapshot";
import { NodeAdapter, type NodeTransport, type SocketLike } from "./adapters/node";
import type { ApplicationApi } from "./adapters/api";
import { deriveCapabilities } from "./capabilities";
import { normalizeError } from "./errors";
import { goContractSample } from "./fixtures/go-contract";
import { ScopeRegistry } from "./session-scope";
import {
  applyTerminalToStorage,
  AUTH_STORAGE_KEY,
  clearIdentity,
  readAuth,
  readSeatSession,
  SEAT_SESSION_KEY,
  writeAuth,
  writeSeatSession,
  type StorageLike,
} from "./storage";

type Kind = "node" | "snapshot";
const CONNECTION_ID = "snapshot-conn-1";

class FakeSocket implements SocketLike {
  id = CONNECTION_ID;
  connected = false;
  readonly emitted: Array<[string, unknown[]]> = [];
  private readonly listeners = new Map<string, Array<(...args: unknown[]) => void>>();
  onEmit?: (event: string, args: unknown[]) => void;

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
    this.onEmit?.(event, args);
    return this;
  }

  connect(): void {
    if (this.connected) return;
    this.connected = true;
    this.receive("connect");
  }

  disconnect(): void {
    if (!this.connected) return;
    this.connected = false;
    this.receive("disconnect");
  }

  receive(event: string, ...args: unknown[]): void {
    for (const listener of Array.from(this.listeners.get(event) ?? [])) listener(...args);
  }

  get listenerTotal(): number {
    return Array.from(this.listeners.values()).reduce((sum, list) => sum + list.length, 0);
  }
}

class MemoryStorage implements StorageLike {
  private readonly values = new Map<string, string>();
  getItem(key: string): string | null { return this.values.get(key) ?? null; }
  setItem(key: string, value: string): void { this.values.set(key, value); }
  removeItem(key: string): void { this.values.delete(key); }
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

interface Harness {
  kind: Kind;
  adapter: ApplicationApi & { listenerCount: number; scope: ScopeRegistry; pendingWaiterCount?: number; socketListenerCount?: number };
  push(event: AppEvent): void;
  state(): AppState;
  events(): AppEvent[];
  select(node: string): void;
  unsubscribe(): void;
  socket?: FakeSocket;
}

function nodePush(socket: FakeSocket, event: AppEvent): void {
  if (event.type === "connection") {
    if (event.data.status === "disconnected") socket.disconnect();
    else socket.connect();
    return;
  }
  switch (event.type) {
    case "room-list": socket.receive("room-list", event.data); break;
    case "board-meta": socket.receive("board-meta", event.data); break;
    case "lobby-auth": break; // identity comes from the HTTP login response
    case "session": socket.receive("session", { ...event.data, connectionId: event.connectionId ?? socket.id }); break;
    case "room-state": socket.receive("room-state", { ...event.data, connectionId: event.connectionId ?? socket.id }); break;
    case "game-error": socket.receive("game-error", event.message); break;
    case "chat":
      if (event.scope === "lobby") socket.receive("lobby-chat", event.data);
      else socket.receive("chat", { code: event.scope, messages: event.data });
      break;
    case "terminal": socket.receive(event.kind); break;
  }
}

async function setup(kind: Kind, code: string): Promise<Harness> {
  const sample = goContractSample(code);
  let state: AppState = initialState();
  const events: AppEvent[] = [];
  let adapter: Harness["adapter"];
  let push: Harness["push"];
  let socket: FakeSocket | undefined;

  if (kind === "node") {
    socket = new FakeSocket();
    const transport: NodeTransport = {
      fetch: async (input) => {
        const url = String(input);
        if (url === "/api/login") return jsonResponse(sample.account);
        if (url === "/api/rooms") return jsonResponse(sample.lobby);
        if (url.includes("/replay")) return jsonResponse(sample.replay);
        if (url.includes("/analysis")) return jsonResponse(sample.analysis);
        return jsonResponse({});
      },
      createSocket: () => socket!,
    };
    adapter = new NodeAdapter(transport) as Harness["adapter"];
    push = (event) => nodePush(socket!, event);
    socket.onEmit = (event, args) => {
      if (event === "move") {
        const payload = args[0] as { from: string; to: string };
        socket!.receive("room-state", {
          ...sample.room!,
          turn: "east",
          ply: sample.room!.ply + 1,
          lastMove: { from: payload.from, to: payload.to },
          connectionId: socket!.id,
        });
      }
      if (event === "create-room") socket!.receive("session", { code: "NEW123", token: null, seat: "north", connectionId: socket!.id });
    };
  } else {
    adapter = new SnapshotAdapter() as Harness["adapter"];
    push = (event) => (adapter as SnapshotAdapter).push(event);
  }

  const unsubscribe = adapter.subscribe((event) => {
    events.push(event);
    state = applyEvent(state, event);
  });
  await adapter.connect();
  await adapter.login("north", "test-password");

  if (kind === "node") {
    nodePush(socket!, { type: "room-list", data: sample.lobby! });
    nodePush(socket!, { type: "board-meta", data: sample.boardMeta! });
    nodePush(socket!, { type: "session", roomCode: code, data: sample.session! });
    nodePush(socket!, { type: "room-state", roomCode: code, data: sample.room! });
    nodePush(socket!, { type: "chat", scope: "lobby", data: sample.chat?.lobby ?? [] });
    nodePush(socket!, { type: "chat", scope: code, data: [] });
  } else {
    const snapshot = adapter as SnapshotAdapter;
    snapshot.push({ type: "room-list", data: sample.lobby! });
    snapshot.push({ type: "board-meta", data: sample.boardMeta! });
    snapshot.push({ type: "session", roomCode: code, connectionId: CONNECTION_ID, data: sample.session! });
    snapshot.push({ type: "room-state", roomCode: code, connectionId: CONNECTION_ID, data: sample.room! });
    snapshot.push({ type: "chat", scope: "lobby", data: sample.chat?.lobby ?? [] });
    snapshot.push({ type: "chat", scope: code, data: [] });
  }

  return {
    kind,
    adapter,
    push,
    state: () => state,
    events: () => events,
    select: (node) => { state = setClientState(state, { selectedNode: node }); },
    unsubscribe,
    socket,
  };
}

function count(events: readonly AppEvent[], type: AppEvent["type"]): number {
  return events.filter((event) => event.type === type).length;
}

describe("U03 双适配器视图契约", () => {
  for (const kind of ["snapshot", "node"] as Kind[]) {
    it(`${kind}: Go 合约样本渲染同一份权威状态与能力`, async () => {
      const code = "GO1234";
      const h = await setup(kind, code);
      const view = h.state();
      expect(view.server.room?.code).toBe(code);
      expect(view.server.room?.pieces.length).toBe(4);
      expect(view.server.room?.pieces.find((piece) => piece.id === "p2")?.type).toBeNull();
      expect(view.server.room?.players.find((player) => player.seat === "south")?.empty).toBeTruthy();
      expect(view.server.room?.players.find((player) => player.seat === "west")?.eliminated).toBeTruthy();
      expect(view.server.boardMeta?.nodes.length).toBe(4);

      const caps = deriveCapabilities(view.server.room, view.server.connection.status);
      expect(caps.move).toBeTruthy();
      expect(caps.hint).toBeTruthy();
      expect(caps.undo).toBeFalsy();
      expect(caps.replay).toBeTruthy();
      expect(caps.downloadReplay).toBeFalsy();

      const before = count(h.events(), "room-state");
      await h.adapter.move("n1", "e1");
      expect(count(h.events(), "room-state") - before).toBe(1);
      expect(h.state().server.room?.ply).toBe(4);
      expect(h.state().server.room?.turn).toBe("east");
      expect(h.state().server.lastError).toBeNull();
      h.unsubscribe();
    });

    it(`${kind}: 断线重连后一次动作只产生一次反馈`, async () => {
      const h = await setup(kind, "GO1234");
      h.select("n1");
      h.adapter.disconnect();
      expect(h.state().server.connection.status).toBe("disconnected");
      expect(h.state().client.selectedNode).toBeNull();

      await h.adapter.connect();
      const roomBefore = count(h.events(), "room-state");
      const errorBefore = count(h.events(), "game-error");
      await h.adapter.move("n1", "e1");
      expect(count(h.events(), "room-state") - roomBefore).toBe(1);
      expect(count(h.events(), "game-error") - errorBefore).toBe(0);
      h.unsubscribe();
    });

    it(`${kind}: 换房清理旧房间图片、聊天与选择，旧连接消息失效`, async () => {
      const h = await setup(kind, "GO1234");
      h.select("n1");
      h.adapter.scope.trackImages("GO1234", ["blob:old-room-picture"]);
      expect(h.adapter.scope.imageScopes).toContain("GO1234");
      expect(h.state().server.chat.GO1234).toEqual([]);

      h.push({
        type: "session",
        roomCode: "OTHER1",
        connectionId: CONNECTION_ID,
        data: { code: "OTHER1", token: "synthetic-seat", seat: "north" },
      });
      expect(h.state().server.room).toBeNull();
      expect(h.state().server.chat.GO1234).toBeUndefined();
      expect(h.state().client.selectedNode).toBeNull();
      expect(h.adapter.scope.imageScopes).not.toContain("GO1234");

      const view = h.state();
      h.push({
        type: "room-state",
        roomCode: "GO1234",
        connectionId: "old-connection",
        data: { ...goContractSample("GO1234").room! },
      });
      expect(h.state()).toBe(view);
      h.unsubscribe();
    });

    it(`${kind}: 重复断连与关闭页面后监听器和计时器不增长`, async () => {
      const h = await setup(kind, "GO1234");
      const listeners = h.adapter.listenerCount;
      const socketListeners = h.socket?.listenerTotal ?? 0;
      for (let index = 0; index < 10; index += 1) {
        h.adapter.disconnect();
        await h.adapter.connect();
      }
      expect(h.adapter.listenerCount).toBe(listeners);
      expect(h.socket?.listenerTotal ?? 0).toBe(socketListeners);
      if (h.kind === "node") expect(h.adapter.pendingWaiterCount).toBe(0);
      h.unsubscribe();
      h.adapter.disconnect();
      expect(h.adapter.listenerCount).toBe(0);
      expect(h.adapter.pendingWaiterCount ?? 0).toBe(0);
      expect(h.socket?.listenerTotal ?? 0).toBe(0);
    });
  }

  it("统一错误模型区分权限、重连、未确认、房间关闭与服务不可用", () => {
    expect(normalizeError("请先登录账号").kind).toBe("unauthorized");
    expect(normalizeError("你没有权限执行该操作").kind).toBe("forbidden");
    expect(normalizeError("连接已断开").kind).toBe("reconnect");
    expect(normalizeError("房间已关闭").kind).toBe("room-closed");
    expect(normalizeError("网络请求失败").kind).toBe("service-unavailable");
    expect(normalizeError("分析失败：预算耗尽").kind).toBe("analysis-failed");
  });

  it("401 刷新身份返回 null，403 请求映射为无权限", async () => {
    const socket = new FakeSocket();
    const transport: NodeTransport = {
      fetch: async (input) => String(input) === "/api/rooms"
        ? jsonResponse({ error: "你没有权限查看大厅" }, 403)
        : jsonResponse({ error: "令牌已失效" }, 401),
      createSocket: () => socket,
    };
    const adapter = new NodeAdapter(transport);
    expect(await adapter.refreshMe()).toBeNull();
    await expect(adapter.fetchLobby()).rejects.toThrow("没有权限");
  });

  it("偏好键迁移不携带令牌，删号清理 sessionStorage 座位键", () => {
    const local = new MemoryStorage();
    const session = new MemoryStorage();
    const legacy: Record<string, string> = {
      "junqi-theme": "light",
      "junqi-language": "en",
      "junqi-board-opacity": "70",
      "junqi-turn-notifications": "1",
      "junqi-mention-notifications": "true",
      "junqi-avatar-display": "0",
      "junqi-piece-marks": "0",
      "junqi-recent-emojis": JSON.stringify(["🙂", 42]),
    };
    for (const [key, value] of Object.entries(legacy)) local.setItem(key, value);
    const preferences = loadPreferences(local);
    expect(preferences.theme).toBe("light");
    expect(preferences.language).toBe("en");
    expect(preferences.boardOpacity).toBe(70);
    expect(preferences.turnNotifications).toBeTruthy();
    expect(preferences.mentionNotifications).toBeTruthy();
    expect(preferences.avatarVisible).toBeFalsy();
    expect(preferences.pieceMarks).toBeFalsy();
    expect(preferences.recentEmoji).toEqual(["🙂"]);
    expect(preferenceStorageKeys()).not.toContain(AUTH_STORAGE_KEY);
    expect(preferenceStorageKeys()).not.toContain(SEAT_SESSION_KEY);

    writeAuth({ localStorage: local, sessionStorage: session }, { username: "north", token: "secret-token" });
    writeSeatSession({ localStorage: local, sessionStorage: session }, "seat-token");
    expect(local.getItem(SEAT_SESSION_KEY)).toBeNull();
    expect(session.getItem(AUTH_STORAGE_KEY)).toBeNull();
    expect(readAuth({ localStorage: local, sessionStorage: session })?.token).toBe("secret-token");
    expect(readSeatSession({ localStorage: local, sessionStorage: session })).toBe("seat-token");
    applyTerminalToStorage({ localStorage: local, sessionStorage: session }, "account-deleted");
    expect(local.getItem(AUTH_STORAGE_KEY)).toBeNull();
    expect(session.getItem(SEAT_SESSION_KEY)).toBeNull();
    clearIdentity({ localStorage: local, sessionStorage: session });
  });

  it("ScopeRegistry 在会话失效时撤销旧图片 URL", () => {
    const revoked: string[] = [];
    const scope = new ScopeRegistry((url) => revoked.push(url));
    const epoch = scope.begin();
    scope.trackImages("GO1234", ["blob:a", "blob:b"]);
    scope.trackImages("GO1234", ["blob:c"]);
    expect(revoked).toEqual(["blob:a", "blob:b"]);
    scope.invalidate();
    expect(() => scope.guard(epoch)).toThrow("会话已变更");
    expect(revoked).toEqual(["blob:a", "blob:b", "blob:c"]);
    expect(scope.imageScopes).toEqual([]);
  });
});

