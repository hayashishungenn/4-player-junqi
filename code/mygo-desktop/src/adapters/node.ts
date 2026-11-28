import type { AppEvent } from "../app-state";
import type {
  AccountDto,
  AnalysisReportDto,
  BoardMetaDto,
  ChatMessageDto,
  ReplayDto,
  RoomDto,
  RoomSummaryDto,
  RatingEntryDto,
  SessionDto,
  Seat,
} from "../dto";
import { AppError, normalizeError } from "../errors";
import { ScopeRegistry } from "../session-scope";
import { normalizeAnalysisReport, normalizeReplay } from "../u08-replay-model";
import type { ApplicationApi, CreateRoomInput } from "./api";

export interface SocketLike {
  id?: string;
  connected: boolean;
  on(event: string, listener: (...args: unknown[]) => void): void;
  off?(event: string, listener: (...args: unknown[]) => void): void;
  emit(event: string, ...args: unknown[]): unknown;
  connect(): void;
  disconnect(): void;
}

export interface NodeTransport {
  fetch(input: string, init?: RequestInit): Promise<Response>;
  createSocket(): SocketLike;
  /** secureSocket() connects by itself; injected test transports do not. */
  autoConnect?: boolean;
}

interface Waiter {
  match: (event: AppEvent) => boolean;
  resolve: (event: AppEvent) => void;
  timer: ReturnType<typeof setTimeout>;
}

const EVENT_MAP: Record<string, (args: unknown[]) => AppEvent | null> = {
  "room-state": (a) => {
    const room = a[0] as (RoomDto & { connectionId?: string }) | undefined;
    return room ? { type: "room-state", roomCode: room.code, connectionId: room.connectionId, data: room } : null;
  },
  "board-meta": (a) => ({ type: "board-meta", data: a[0] as BoardMetaDto }),
  "room-list": (a) => ({ type: "room-list", data: a[0] as RoomSummaryDto[] }),
  session: (a) => {
    const session = a[0] as (SessionDto & { connectionId?: string }) | undefined;
    return session ? { type: "session", roomCode: session.code, connectionId: session.connectionId, data: session } : null;
  },
  "game-error": (a) => ({ type: "game-error", message: String(a[0] ?? "操作失败") }),
  "moderation-state": (a) => {
    const value = (a[0] ?? {}) as { muted?: string[]; banned?: string[] };
    return { type: "moderation-state", data: { muted: value.muted ?? [], banned: value.banned ?? [] } };
  },
  "lobby-chat": (a) => ({ type: "chat", scope: "lobby", data: a[0] as ChatMessageDto[] }),
  chat: (a) => {
    const payload = a[0] as { code?: string; messages?: ChatMessageDto[] } | undefined;
    return payload?.code ? { type: "chat", scope: payload.code, data: payload.messages ?? [] } : null;
  },
};

const TERMINAL = new Set(["session-replaced", "account-deleted", "room-closed", "kicked"]);

export class NodeAdapter implements ApplicationApi {
  readonly kind = "node" as const;
  private readonly transport: NodeTransport;
  private readonly listeners = new Set<(event: AppEvent) => void>();
  private readonly waiters = new Set<Waiter>();
  private readonly socketListeners: Array<[string, (...args: unknown[]) => void]> = [];
  private readonly connectionWaiters: Array<() => void> = [];
  private socket: SocketLike | null = null;
  private account: AccountDto | null = null;
  private chatCache: Record<string, ChatMessageDto[]> = {};
  readonly scope = new ScopeRegistry();

  constructor(transport: NodeTransport) {
    this.transport = transport;
  }

  /** Restore a persisted account so /api/me carries the Authorization header. */
  setAccount(account: AccountDto | null): void {
    this.account = account;
  }

  /** Verify module order: secure.js must be imported before this adapter. */
  static assertSecureFetchInstalled(expected: unknown): void {
    if (typeof window === "undefined" || window.fetch !== expected) {
      throw new AppError("reconnect", "secure.js 必须先于 Node 适配器加载，且必须接管 window.fetch", true);
    }
  }

  private publish(event: AppEvent): void {
    for (const waiter of Array.from(this.waiters)) {
      if (waiter.match(event)) {
        clearTimeout(waiter.timer);
        this.waiters.delete(waiter);
        waiter.resolve(event);
      }
    }
    for (const listener of this.listeners) listener(event);
  }

  private waitFor(match: (event: AppEvent) => boolean, timeoutMs = 8000): Promise<AppEvent> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiters.delete(waiter);
        reject(new AppError("unconfirmed", "等待服务端确认超时", true));
      }, timeoutMs);
      const waiter: Waiter = { match, resolve, timer };
      this.waiters.add(waiter);
    });
  }

  private cancelWaiters(): void {
    for (const waiter of Array.from(this.waiters)) {
      clearTimeout(waiter.timer);
      this.waiters.delete(waiter);
      waiter.resolve({ type: "game-error", message: "会话已变更，等待已取消" });
    }
  }

  get listenerCount(): number { return this.listeners.size; }
  get pendingWaiterCount(): number { return this.waiters.size; }
  get socketListenerCount(): number { return this.socketListeners.length; }

  private bindSocket(socket: SocketLike, event: string, listener: (...args: unknown[]) => void): void {
    socket.on(event, listener);
    this.socketListeners.push([event, listener]);
  }

  private unbindSocketListeners(): void {
    const socket = this.socket;
    if (socket?.off) for (const [event, listener] of this.socketListeners) socket.off(event, listener);
    this.socketListeners.length = 0;
  }

  private settleConnection(): void {
    const waiters = this.connectionWaiters.splice(0);
    for (const resolve of waiters) resolve();
  }

  subscribe(listener: (event: AppEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async connect(): Promise<void> {
    if (this.socket?.connected) return;
    this.publish({ type: "connection", data: { status: "connecting" } });
    this.unbindSocketListeners();
    const socket = this.transport.createSocket();
    this.socket = socket;
    this.bindSocket(socket, "connect", () => {
      this.scope.invalidate();
      this.cancelWaiters();
      this.publish({
        type: "connection",
        data: { status: "connected", transport: "websocket", connectionId: socket.id ?? null },
      });
      if (this.account?.token) this.emit("lobby-auth", { authToken: this.account.token });
      this.settleConnection();
    });
    this.bindSocket(socket, "connect_error", () => {
      this.publish({ type: "connection", data: { status: "reconnecting", reason: "connect_error" } });
      this.settleConnection();
    });
    this.bindSocket(socket, "disconnect", () => this.publish({ type: "connection", data: { status: "disconnected" } }));
    for (const [event, toAppEvent] of Object.entries(EVENT_MAP)) {
      this.bindSocket(socket, event, (...args) => {
        const mapped = toAppEvent(args);
        if (!mapped) return;
        if (mapped.type === "chat") {
          if (mapped.data.length) this.chatCache[mapped.scope] = mapped.data;
          this.scope.trackImages(mapped.scope, mapped.data.flatMap((item) => item.images ?? []));
        }
        if (mapped.type === "session") {
          this.scope.invalidate();
          this.chatCache = {};
        }
        this.publish(mapped);
      });
    }
    for (const event of TERMINAL) {
      this.bindSocket(socket, event, () => {
        this.scope.invalidate();
        this.cancelWaiters();
        this.chatCache = {};
        this.publish({ type: "terminal", kind: event as never });
      });
    }
    if (!this.transport.autoConnect) {
      socket.connect();
      return;
    }
    // secureSocket() connects on its own. Wait for the first connect/error so
    // the startup HTTP reads start after the scope invalidation of that event;
    // otherwise their responses are discarded as "旧响应已丢弃".
    if (!socket.connected) {
      await new Promise<void>((resolve) => {
        const settle = (): void => {
          clearTimeout(timer);
          const index = this.connectionWaiters.indexOf(settle);
          if (index >= 0) this.connectionWaiters.splice(index, 1);
          resolve();
        };
        const timer = setTimeout(settle, 8000);
        this.connectionWaiters.push(settle);
      });
    }
  }

  disconnect(): void {
    this.unbindSocketListeners();
    this.socket?.disconnect();
    this.socket = null;
    this.scope.invalidate();
    this.cancelWaiters();
    this.settleConnection();
    this.chatCache = {};
    this.publish({ type: "connection", data: { status: "disconnected" } });
  }

  private emit(event: string, payload: Record<string, unknown> = {}): void {
    if (!this.socket?.connected) throw new AppError("reconnect", "连接未建立", true);
    this.socket.emit(event, payload);
  }

  private async json<T>(url: string, init?: RequestInit): Promise<T> {
    if (!url.startsWith("/api/")) throw new AppError("invalid-input", "适配器仅允许 /api/ 路径");
    const epoch = this.scope.begin();
    const headers = new Headers(init?.headers);
    if (this.account?.token && !headers.has("Authorization")) headers.set("Authorization", `Bearer ${this.account.token}`);
    let response: Response;
    try {
      response = await this.transport.fetch(url, { ...init, headers });
    } catch (error) {
      throw new AppError("service-unavailable", normalizeError(error).message, true);
    }
    const text = await response.text();
    let body: unknown;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      throw new AppError("service-unavailable", "服务返回了非 JSON 数据", true);
    }
    if (!response.ok) {
      const message = body && typeof body === "object" && "error" in body ? String((body as { error: unknown }).error) : `HTTP ${response.status}`;
      this.scope.guard(epoch);
      throw normalizeError(message);
    }
    this.scope.guard(epoch);
    return body as T;
  }

  async login(username: string, password: string): Promise<AccountDto> {
    const body = await this.json<AccountDto>("/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    });
    const changed = this.account?.username !== body.username;
    this.account = body;
    if (changed) {
      this.scope.invalidate();
      this.chatCache = {};
    }
    this.publish({ type: "lobby-auth", data: body });
    if (this.socket?.connected) this.emit("lobby-auth", { authToken: body.token ?? "" });
    return body;
  }

  async logout(): Promise<void> {
    await this.json("/api/logout", { method: "POST" });
    this.account = null;
  }

  async refreshMe(): Promise<AccountDto | null> {
    try {
      const account = await this.json<AccountDto>("/api/me");
      this.account = account;
      return account;
    } catch (error) {
      if (error instanceof AppError && error.kind === "unauthorized") return null;
      throw error;
    }
  }

  async fetchLobby(): Promise<RoomSummaryDto[]> {
    return this.json<RoomSummaryDto[]>("/api/rooms");
  }

  async fetchRatings(kind: "human" | "bot"): Promise<RatingEntryDto[]> {
    return this.json<RatingEntryDto[]>(`/api/ratings?type=${kind}`);
  }

  async fetchAnnouncements(): Promise<ChatMessageDto[]> {
    return this.json<ChatMessageDto[]>("/api/announcements");
  }

  async createRoom(input: CreateRoomInput): Promise<string> {
    const sessionWait = this.waitFor((event) => event.type === "session" && Boolean(event.data.code));
    this.emit("create-room", {
      authToken: this.account?.token,
      name: input.name ?? "",
      capacity: input.capacity,
      mode: input.mode,
      visibility: input.visibility,
    });
    const event = await sessionWait;
    return event.type === "session" ? (event.data.code ?? "") : "";
  }

  async joinRoom(code: string, authToken?: string): Promise<void> {
    const normalized = code.trim().toUpperCase();
    if (!/^[A-Z0-9]{6}$/.test(normalized)) throw new AppError("invalid-input", "请输入六位房间码");
    this.emit("join-room", { code: normalized, authToken: authToken ?? this.account?.token });
  }

  async watchRoom(code: string): Promise<void> {
    const normalized = code.trim().toUpperCase();
    if (!/^[A-Z0-9]{6}$/.test(normalized)) throw new AppError("invalid-input", "请输入六位房间码");
    this.emit("watch-room", { code: normalized, authToken: this.account?.token });
  }

  async takeSeat(seat: Seat): Promise<void> { this.emit("take-seat", { seat }); }
  async leaveSeat(): Promise<void> { this.emit("leave-seat"); }
  async leaveRoom(): Promise<void> { this.emit("leave-room"); }
  async swapSetup(from: string, to: string): Promise<void> { this.emit("swap-setup", { from, to }); }
  async saveLayout(name: string): Promise<void> { this.emit("layout-save", { name }); }
  async loadLayout(index: number): Promise<void> { this.emit("layout-load", { index }); }
  async deleteLayout(index: number): Promise<void> { this.emit("layout-delete", { index }); }
  async rerollMachineSetup(): Promise<void> { this.emit("reroll-machine-setup"); }
  async randomizeSetup(): Promise<void> { this.emit("randomize-setup"); }
  async mirrorSetup(): Promise<void> { this.emit("mirror-setup"); }
  async toggleReady(): Promise<void> { this.emit("toggle-ready"); }
  async startGame(): Promise<void> { this.emit("start-game"); }
  async claimLandlord(): Promise<void> { this.emit("claim-landlord"); }
  async kickMember(member: { name?: string; seat?: Seat; memberId?: string }): Promise<void> { this.emit("kick-member", member); }
  async closeRoom(): Promise<void> { this.emit("close-room"); }
  async adminFinish(code: string): Promise<void> { this.emit("admin-finish-room", { code }); }
  async toggleAdminReveal(enabled: boolean): Promise<void> { this.emit("toggle-admin-reveal", { enabled }); }
  async setBotDebug(enabled: boolean): Promise<void> { this.emit("set-bot-debug", { enabled }); }
  async addBot(seat: Seat, username: string): Promise<void> { this.emit("add-bot", { seat, username }); }
  async requestHint(code: string): Promise<{ text?: string; from?: string; to?: string }> {
    return this.json(`/api/rooms/${encodeURIComponent(code)}/hint`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
  }
  async move(from: string, to: string): Promise<void> { this.emit("move", { from, to }); }
  async undo(): Promise<void> { this.emit("undo-move"); }
  async resign(): Promise<void> { this.emit("resign"); }
  async drawVote(accept: boolean, offerId?: string): Promise<void> {
    this.emit("draw-vote", offerId ? { accept, offerId } : { accept });
  }

  async sendChat(scope: string, text: string): Promise<void> {
    if (scope === "lobby") this.emit("lobby-chat-message", { text, authToken: this.account?.token });
    else this.emit("chat-message", { text, authToken: this.account?.token });
  }

  async fetchChat(scope: string): Promise<ChatMessageDto[]> {
    return this.chatCache[scope] ?? [];
  }

  async uploadImage(scope: string, data: string): Promise<{ url: string }> {
    return this.json<{ url: string }>("/api/images", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scope, data }),
    });
  }

  async requestReplay(code: string, full: boolean): Promise<ReplayDto> {
    const raw = await this.json<unknown>(`/api/rooms/${encodeURIComponent(code)}/replay${full ? "?full=1" : ""}`);
    return normalizeReplay(raw) ?? { code, completed: false, winner: null, frames: [] };
  }

  async requestAnalysis(code: string): Promise<AnalysisReportDto> {
    return normalizeAnalysisReport(await this.json<unknown>(`/api/rooms/${encodeURIComponent(code)}/analysis`)) ?? {
      code,
      status: "missing",
      moves: [],
    };
  }

  async startAnalysis(code: string): Promise<void> {
    await this.json(`/api/rooms/${encodeURIComponent(code)}/analysis`, { method: "POST" });
  }
}

/** Browser entry: secure.js must already have replaced window.fetch. */
export function createBrowserTransport(ioFactory: () => SocketLike): NodeTransport {
  return {
    fetch: (input, init) => window.fetch(input, init),
    createSocket: ioFactory,
    autoConnect: true,
  };
}
