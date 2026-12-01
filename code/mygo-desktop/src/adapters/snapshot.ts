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
import { AppError } from "../errors";
import { ScopeRegistry } from "../session-scope";
import type { ApplicationApi, CreateRoomInput } from "./api";

export interface SnapshotSample {
  account?: AccountDto | null;
  session?: SessionDto | null;
  room?: RoomDto | null;
  boardMeta?: BoardMetaDto | null;
  lobby?: RoomSummaryDto[];
  chat?: Record<string, ChatMessageDto[]>;
  replay?: ReplayDto | null;
  analysis?: AnalysisReportDto | null;
}

/** Test-only adapter: emits authoritative events without any network or real transport. */
export class SnapshotAdapter implements ApplicationApi {
  readonly kind = "snapshot" as const;
  readonly scope = new ScopeRegistry();
  private readonly listeners = new Set<(event: AppEvent) => void>();
  private readonly emitted: AppEvent[] = [];
  private readonly actions: string[] = [];
  private chat: Record<string, ChatMessageDto[]> = {};
  private account: AccountDto | null = null;
  private room: RoomDto | null = null;
  private replay: ReplayDto | null = null;
  private analysis: AnalysisReportDto | null = null;
  private connected = false;
  private connectionId = "snapshot-conn-1";

  constructor(sample: SnapshotSample = {}) {
    this.load(sample);
  }

  load(sample: SnapshotSample): void {
    this.account = sample.account ?? null;
    this.room = sample.room ?? null;
    this.replay = sample.replay ?? null;
    this.analysis = sample.analysis ?? null;
    this.chat = Object.fromEntries(Object.entries(sample.chat ?? {}).map(([scope, messages]) => [scope, [...messages]]));
    if (sample.lobby) this.push({ type: "room-list", data: sample.lobby });
    if (sample.account) this.push({ type: "lobby-auth", data: sample.account });
    if (sample.boardMeta) this.push({ type: "board-meta", data: sample.boardMeta });
    if (sample.session || sample.room) {
      this.push({
        type: "session",
        roomCode: sample.session?.code ?? sample.room?.code ?? null,
        connectionId: this.connectionId,
        data: sample.session ?? { code: sample.room?.code ?? null, token: null, seat: sample.room?.viewerSeat ?? null },
      });
    }
    if (sample.room) this.push({ type: "room-state", roomCode: sample.room.code, connectionId: this.connectionId, data: sample.room });
    for (const [scope, messages] of Object.entries(this.chat)) this.push({ type: "chat", scope, data: messages });
  }

  /** Inject a server event from the test, including deliberately late/stale ones. */
  push(event: AppEvent): void {
    this.emitted.push(event);
    if (event.type === "room-state") this.room = event.data;
    if (event.type === "chat") {
      this.chat[event.scope] = event.data;
      this.scope.trackImages(event.scope, event.data.flatMap((item) => item.images ?? []));
    }
    if (event.type === "session" || event.type === "terminal") {
      this.scope.invalidate();
      this.chat = {};
    }
    for (const listener of Array.from(this.listeners)) listener(event);
  }

  subscribe(listener: (event: AppEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async connect(): Promise<void> {
    this.connected = true;
    this.scope.invalidate();
    this.push({ type: "connection", data: { status: "connected", transport: "websocket", connectionId: this.connectionId } });
  }

  disconnect(): void {
    this.connected = false;
    this.scope.invalidate();
    this.push({ type: "connection", data: { status: "disconnected", connectionId: this.connectionId } });
  }

  private requireConnection(): void {
    if (!this.connected) throw new AppError("reconnect", "连接未建立", true);
  }

  private act(name: string): void {
    this.requireConnection();
    this.actions.push(name);
  }

  private nextRoom(): RoomDto | null {
    if (!this.room) return null;
    const turn = this.room.turn === "north" ? "east" : this.room.turn === "east" ? "south" : this.room.turn === "south" ? "west" : "north";
    return { ...this.room, turn };
  }

  async login(username: string, password: string): Promise<AccountDto> {
    if (!username || !password) throw new AppError("invalid-input", "账号与密码不能为空");
    const epoch = this.scope.begin();
    const account: AccountDto = { username, name: username, admin: false, accountType: "human", rating: null };
    this.scope.guard(epoch);
    this.account = account;
    this.push({ type: "lobby-auth", data: account });
    return account;
  }

  async logout(): Promise<void> {
    this.account = null;
    this.scope.invalidate();
  }

  async refreshMe(): Promise<AccountDto | null> { return this.account; }
  async fetchLobby(): Promise<RoomSummaryDto[]> {
    this.requireConnection();
    const epoch = this.scope.begin();
    const rooms = this.emitted.filter((event) => event.type === "room-list").flatMap((event) => (event.type === "room-list" ? event.data : []));
    this.scope.guard(epoch);
    return rooms;
  }

  async createRoom(input: CreateRoomInput): Promise<string> {
    this.act(`create-room:${input.mode}:${input.capacity}`);
    const code = `SNAP${input.capacity}`;
    this.push({ type: "session", roomCode: code, connectionId: this.connectionId, data: { code, token: "synthetic-seat", seat: "north" } });
    return code;
  }

  async joinRoom(code: string, opts: { authToken?: string; seatToken?: string } = {}): Promise<void> {
    const normalized = code.trim().toUpperCase();
    if (!/^[A-Z0-9]{6}$/.test(normalized)) throw new AppError("invalid-input", "请输入六位房间码");
    const seatToken = opts.seatToken ?? "synthetic-seat";
    this.act(`join-room:${normalized}:${opts.authToken || seatToken ? "token" : "none"}`);
    this.push({ type: "session", roomCode: normalized, connectionId: this.connectionId, data: { code: normalized, token: seatToken, seat: "north" } });
  }

  async watchRoom(code: string): Promise<void> {
    const normalized = code.trim().toUpperCase();
    if (!/^[A-Z0-9]{6}$/.test(normalized)) throw new AppError("invalid-input", "请输入六位房间码");
    this.act(`watch-room:${normalized}`);
  }

  async fetchRatings(): Promise<RatingEntryDto[]> { return []; }
  async fetchAnnouncements(): Promise<ChatMessageDto[]> { return this.chat.announcements ?? []; }

  async takeSeat(seat: Seat): Promise<void> { this.act(`take-seat:${seat}`); }
  async leaveSeat(): Promise<void> { this.act("leave-seat"); }
  async leaveRoom(): Promise<void> { this.act("leave-room"); }
  async swapSetup(from: string, to: string): Promise<void> { this.act(`swap:${from}:${to}`); }
  async saveLayout(name: string): Promise<void> { this.act(`save-layout:${name}`); }
  async loadLayout(index: number): Promise<void> { this.act(`load-layout:${index}`); }
  async deleteLayout(index: number): Promise<void> { this.act(`delete-layout:${index}`); }
  async rerollMachineSetup(): Promise<void> { this.act("reroll-machine-setup"); }
  async randomizeSetup(): Promise<void> { this.act("randomize-setup"); }
  async mirrorSetup(): Promise<void> { this.act("mirror-setup"); }
  async toggleReady(): Promise<void> { this.act("toggle-ready"); }
  async startGame(): Promise<void> { this.act("start-game"); }
  async claimLandlord(): Promise<void> { this.act("claim-landlord"); }
  async kickMember(member: { name?: string; seat?: Seat; memberId?: string }): Promise<void> { this.act(`kick:${member.seat ?? member.name ?? member.memberId ?? ""}`); }
  async closeRoom(): Promise<void> { this.act("close-room"); }
  async adminFinish(code: string): Promise<void> { this.act(`admin-finish:${code}`); }
  async toggleAdminReveal(enabled: boolean): Promise<void> { this.act(`admin-reveal:${enabled}`); }
  async setBotDebug(enabled: boolean): Promise<void> { this.act(`bot-debug:${enabled}`); }
  async addBot(seat: Seat, username: string): Promise<void> { this.act(`add-bot:${seat}:${username}`); }
  async requestHint(): Promise<{ text?: string; from?: string; to?: string }> { this.requireConnection(); return { text: "快照提示" }; }
  async move(from: string, to: string): Promise<void> {
    this.act(`move:${from}:${to}`);
    const room = this.nextRoom();
    if (!room) throw new AppError("room-closed", "房间已关闭");
    this.push({ type: "room-state", roomCode: room.code, connectionId: this.connectionId, data: { ...room, lastMove: { from, to }, ply: room.ply + 1 } });
  }

  async undo(): Promise<void> { this.act("undo"); }
  async resign(): Promise<void> { this.act("resign"); }
  async drawVote(accept: boolean, offerId?: string): Promise<void> { this.act(`draw-vote:${accept}:${offerId ?? ""}`); }
  async sendChat(scope: string, text: string): Promise<void> { this.act(`chat:${scope}:${text}`); }
  async fetchChat(scope: string): Promise<ChatMessageDto[]> { return this.chat[scope] ?? []; }
  async uploadImage(scope: string): Promise<{ url: string }> {
    this.act(`upload-image:${scope}`);
    return { url: `/api/images/synthetic-${scope}` };
  }

  async requestReplay(code: string, full: boolean): Promise<ReplayDto> {
    this.requireConnection();
    const epoch = this.scope.begin();
    const result = this.replay ?? { code, completed: false, winner: null, frames: [] };
    this.scope.guard(epoch);
    return full ? result : { ...result, frames: result.frames.slice(0, 1) };
  }

  async requestAnalysis(code: string): Promise<AnalysisReportDto> {
    this.requireConnection();
    const epoch = this.scope.begin();
    const result = this.analysis ?? { code, status: "missing", moves: [] };
    this.scope.guard(epoch);
    return result;
  }

  async startAnalysis(code: string): Promise<void> { this.act(`start-analysis:${code}`); }

  get eventLog(): readonly AppEvent[] { return this.emitted; }
  get actionLog(): readonly string[] { return this.actions; }
  get listenerCount(): number { return this.listeners.size; }
}
