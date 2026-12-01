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
  reject: (error: AppError) => void;
  timer: ReturnType<typeof setTimeout>;
  settled: boolean;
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
  private lastRoom: RoomDto | null = null;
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

  /** 每个 waiter 只能结算一次；超时、成功、失败与取消共用同一条清理路径。 */
  private settleWaiter(waiter: Waiter, settle: () => void): void {
    if (waiter.settled) return;
    waiter.settled = true;
    clearTimeout(waiter.timer);
    this.waiters.delete(waiter);
    settle();
  }

  private publish(event: AppEvent): void {
    if (event.type === "session" && event.data.code !== this.lastRoom?.code) this.lastRoom = null;
    // 断线时保留最后一份权威快照作为后续动作的基线；否则重连后的首帧会被
    // 当成新状态，把服务端拒绝的操作误报为成功。只有会话终止/换房才清空。
    if (event.type === "terminal") this.lastRoom = null;
    if (event.type === "room-state") this.lastRoom = event.data;
    if (event.type === "game-error" || event.type === "terminal") {
      // 服务端明确拒绝或会话终止时，与所有在途确认竞速并让调用方收到失败。
      const error = event.type === "game-error"
        ? normalizeError(event.message)
        : new AppError("room-closed", "会话已终止", true);
      for (const waiter of Array.from(this.waiters)) this.settleWaiter(waiter, () => waiter.reject(error));
    } else {
      for (const waiter of Array.from(this.waiters)) {
        if (waiter.match(event)) this.settleWaiter(waiter, () => waiter.resolve(event));
      }
    }
    for (const listener of this.listeners) listener(event);
  }

  /** 先登记 waiter 再发送，确保同步到达的确认/错误不会错过。 */
  private waitFor(match: (event: AppEvent) => boolean, timeoutMs = 8000, send?: () => void): Promise<AppEvent> {
    return new Promise((resolve, reject) => {
      const waiter: Waiter = {
        match, resolve, reject, settled: false,
        timer: setTimeout(() => {
          this.settleWaiter(waiter, () => reject(new AppError("unconfirmed", "等待服务端确认超时", true)));
        }, timeoutMs),
      };
      this.waiters.add(waiter);
      if (send) {
        try { send(); }
        catch (error) { this.settleWaiter(waiter, () => waiter.reject(normalizeError(error))); }
      }
    });
  }

  private cancelWaiters(): void {
    for (const waiter of Array.from(this.waiters)) {
      this.settleWaiter(waiter, () => waiter.reject(new AppError("reconnect", "会话已变更，等待已取消", true)));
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
    // secureSocket() 自带重连定时器：重试时复用同一实例，避免叠加旧连接。
    const socket = this.socket ?? this.transport.createSocket();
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
      // 401 表示令牌已失效：先清空适配器身份，再由调用方清理持久化状态。
      if (error instanceof AppError && error.kind === "unauthorized") {
        this.account = null;
        return null;
      }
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
    const event = await this.waitFor(
      (event) => event.type === "session" && Boolean(event.data.code),
      8000,
      () => this.emit("create-room", {
        authToken: this.account?.token,
        name: input.name ?? "",
        capacity: input.capacity,
        mode: input.mode,
        visibility: input.visibility,
      }),
    );
    return event.type === "session" ? (event.data.code ?? "") : "";
  }

  async joinRoom(code: string, opts: { authToken?: string; seatToken?: string } = {}): Promise<void> {
    const normalized = code.trim().toUpperCase();
    if (!/^[A-Z0-9]{6}$/.test(normalized)) throw new AppError("invalid-input", "请输入六位房间码");
    // 服务端通过 session 确认进场；game-error/terminal 会让等待立即 reject。
    await this.waitFor(
      (event) => event.type === "session" && event.data.code?.toUpperCase() === normalized,
      8000,
      () => this.emit("join-room", {
        code: normalized,
        authToken: opts.authToken ?? this.account?.token,
        ...(opts.seatToken ? { token: opts.seatToken } : {}),
      }),
    );
  }

  async watchRoom(code: string): Promise<void> {
    const normalized = code.trim().toUpperCase();
    if (!/^[A-Z0-9]{6}$/.test(normalized)) throw new AppError("invalid-input", "请输入六位房间码");
    await this.waitFor(
      (event) => event.type === "session" && event.data.code?.toUpperCase() === normalized,
      8000,
      () => this.emit("watch-room", { code: normalized, authToken: this.account?.token }),
    );
  }

  // 以下方法服务端没有逐项 ack：仅发送，不代表成功；失败由 game-error/terminal 事件提示。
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
  // 开局以房间状态进入 playing（或斗地主抢地主阶段）作为服务端确认。
  async startGame(): Promise<void> {
    const before = this.lastRoom;
    await this.waitFor((event) => {
      if (event.type !== "room-state") return false;
      const room = event.data;
      if (before && room.code !== before.code) return false;
      return room.phase === "playing" || room.landlordCalling;
    }, 8000, () => this.emit("start-game"));
  }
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
  // 走棋以服务端回推的 room-state（着法号或最后一步变化）作为确认。
  async move(from: string, to: string): Promise<void> {
    const before = this.lastRoom;
    await this.waitFor((event) => {
      if (event.type !== "room-state") return false;
      const room = event.data;
      // 没有权威基线时绝不把任意 room-state 当成确认：断线重连后的首帧属于
      // 旧局面，接受它会把服务端拒绝的操作误报为成功。
      if (!before || room.code !== before.code) return false;
      const last = room.lastMove;
      if (last?.from !== from || last.to !== to) return false;
      return before.ply !== room.ply || before.lastMove?.from !== last.from || before.lastMove?.to !== last.to;
    }, 8000, () => this.emit("move", { from, to }));
  }
  async undo(): Promise<void> { this.emit("undo-move"); }
  // 认输以服务端回推的 room-state（新增淘汰、结束或胜者变化）作为确认。
  async resign(): Promise<void> {
    const before = this.lastRoom;
    const eliminated = (room: RoomDto): number => room.players.filter((player) => player.eliminated).length;
    await this.waitFor((event) => {
      if (event.type !== "room-state") return false;
      const room = event.data;
      if (!before || room.code !== before.code) return false;
      return eliminated(room) > eliminated(before)
        || (room.phase === "finished" && before.phase !== "finished")
        || room.winner !== before.winner;
    }, 8000, () => this.emit("resign"));
  }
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
