import type { AppEvent } from "../app-state";
import type {
  AccountDto,
  AnalysisReportDto,
  ChatMessageDto,
  RatingEntryDto,
  ReplayDto,
  RoomDto,
  RoomSummaryDto,
  Seat,
} from "../dto";

export interface CreateRoomInput {
  capacity: 2 | 3 | 4;
  mode: "ffa" | "alliance" | "random" | "machine_random" | "landlord";
  visibility: "dark" | "semi" | "light";
  name?: string;
}

export interface ApplicationApi {
  readonly kind: "node" | "snapshot" | "go";
  connect(): Promise<void>;
  disconnect(): void;
  subscribe(listener: (event: AppEvent) => void): () => void;
  login(username: string, password: string): Promise<AccountDto>;
  logout(): Promise<void>;
  refreshMe(): Promise<AccountDto | null>;
  fetchLobby(): Promise<RoomSummaryDto[]>;
  createRoom(input: CreateRoomInput): Promise<string>;
  joinRoom(code: string, opts?: { authToken?: string; seatToken?: string }): Promise<void>;
  watchRoom?(code: string): Promise<void>;
  fetchRatings?(kind: "human" | "bot"): Promise<RatingEntryDto[]>;
  fetchAnnouncements?(): Promise<ChatMessageDto[]>;
  takeSeat(seat: Seat): Promise<void>;
  leaveSeat(): Promise<void>;
  leaveRoom?(): Promise<void>;
  swapSetup?(from: string, to: string): Promise<void>;
  saveLayout?(name: string): Promise<void>;
  loadLayout?(index: number): Promise<void>;
  deleteLayout?(index: number): Promise<void>;
  rerollMachineSetup?(): Promise<void>;
  randomizeSetup(): Promise<void>;
  mirrorSetup(): Promise<void>;
  toggleReady(): Promise<void>;
  startGame(): Promise<void>;
  claimLandlord?(): Promise<void>;
  kickMember?(member: { name?: string; seat?: Seat; memberId?: string }): Promise<void>;
  closeRoom?(): Promise<void>;
  adminFinish?(code: string): Promise<void>;
  toggleAdminReveal?(enabled: boolean): Promise<void>;
  setBotDebug?(enabled: boolean): Promise<void>;
  addBot?(seat: Seat, username: string): Promise<void>;
  requestHint?(code: string): Promise<{ text?: string; from?: string; to?: string }>;
  move(from: string, to: string): Promise<void>;
  undo(): Promise<void>;
  resign(): Promise<void>;
  drawVote(accept: boolean, offerId?: string): Promise<void>;
  sendChat(scope: "lobby" | string, text: string): Promise<void>;
  fetchChat(scope: string): Promise<ChatMessageDto[]>;
  uploadImage?(scope: string, data: string): Promise<{ url: string }>;
  requestReplay(code: string, full: boolean): Promise<ReplayDto>;
  requestAnalysis(code: string): Promise<AnalysisReportDto>;
  startAnalysis(code: string): Promise<void>;
}
