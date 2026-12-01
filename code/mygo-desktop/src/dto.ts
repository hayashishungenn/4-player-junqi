export const DTO_VERSION = 1 as const;

export type Seat = "north" | "east" | "south" | "west";
export type Phase = "setup" | "playing" | "finished";
export type Visibility = "dark" | "semi" | "light";
export type RoomMode = "ffa" | "alliance" | "random" | "machine_random" | "landlord";

export interface Envelope<T> {
  version: typeof DTO_VERSION;
  data: T;
}

export function envelope<T>(data: T): Envelope<T> {
  return { version: DTO_VERSION, data };
}

export interface AccountDto {
  username: string;
  name: string;
  admin: boolean;
  accountType: "human" | "bot";
  rating: number | null;
  ratingPool?: string | null;
  token?: string;
  tokenExpiresAt?: number | null;
  status?: string;
  blocked?: boolean;
  ratedGames?: number;
}

export interface ConnectionDto {
  status: "idle" | "connecting" | "connected" | "reconnecting" | "disconnected";
  transport?: "websocket" | "polling" | "unknown";
  connectionId?: string | null;
  reason?: string;
}

export interface RoomSummaryDto {
  code: string;
  name: string;
  capacity: number;
  players: number;
  spectators: number;
  mode: RoomMode;
  visibility: Visibility;
  bots: number;
  rated: boolean;
  phase: Phase;
  createdAt: number;
  finishedAt: number | null;
}

export interface PlayerDto {
  seat: Seat;
  name: string;
  username: string;
  empty: boolean;
  ready: boolean;
  isBot: boolean;
  online: boolean;
  eliminated: boolean;
  rating: number | null;
  ratingClass?: string;
  ratingPool?: string | null;
  botTurnLimitMs?: number | null;
}

export interface PieceDto {
  id: string;
  owner: Seat;
  type: string | null;
  position: string | null;
  revealed: boolean;
}

export interface DrawOfferDto {
  id: string;
  proposer: Seat;
  accepted: Seat[];
  required: number;
  time: number;
}

export interface LogEntryDto {
  text: string;
  tone?: string;
  private?: boolean;
}

export interface RoomDto {
  code: string;
  name: string;
  capacity: number;
  mode: RoomMode;
  visibility: Visibility;
  landlordSeat: Seat | null;
  landlordCalling: boolean;
  chatMuted: string[];
  rated: boolean;
  phase: Phase;
  turn: Seat | null;
  ply: number;
  winner: string | null;
  hostSeat: Seat | null;
  hostName: string;
  viewerName: string | null;
  viewerSeat: Seat | null;
  viewerIsAdmin: boolean;
  canUndo: boolean;
  canRerollMachineSetup: boolean;
  drawOffer: DrawOfferDto | null;
  drawn: boolean;
  aborted: boolean;
  layouts: Array<{ name: string; index: number }>;
  adminRevealEnabled: boolean;
  canToggleAdminReveal: boolean;
  spectator: boolean;
  activeSeats: Seat[];
  lastMove: { from: string; to: string } | null;
  ratingChanges: Record<string, number> | null;
  botDebugEnabled: boolean;
  canToggleBotDebug: boolean;
  pieces: PieceDto[];
  players: PlayerDto[];
  logs: LogEntryDto[];
  isHost: boolean;
}

export interface BoardNodeDto {
  id: string;
  seat: Seat | null;
  row: number;
  col: number;
  x: number;
  y: number;
  kind: "station" | "camp" | "hq";
}

export interface BoardMetaDto {
  nodes: BoardNodeDto[];
  roads: string[][];
  rails: string[][];
  seatNames: Record<Seat, string>;
  pieceNames?: Record<string, string>;
}

export interface RatingEntryDto {
  username: string;
  rating: number | null;
  rank?: string | null;
  ratedGames?: number;
  accountType?: "human" | "bot";
}

export interface ChatMessageDto {
  id: string;
  name: string;
  text: string;
  time: number;
  admin?: boolean;
  blocked?: boolean;
  globallyMuted?: boolean;
  avatar?: string | null;
  signature?: string;
  accountType?: "human" | "bot";
  rating?: number | null;
  ratedGames?: number;
  images?: string[];
  recalled?: boolean;
}

export interface ReplayFrameDto {
  frameIndex: number;
  moveNumber: number | null;
  time: number;
  state: {
    pieces: PieceDto[];
    turn: Seat | null;
    phase: Phase;
    lastMove: { from: string; to: string } | null;
    players: Array<{ name: string; seat: Seat; eliminated: boolean }>;
  };
}

export interface ReplayDto {
  code: string;
  completed: boolean;
  winner: string | null;
  live?: boolean;
  frames: ReplayFrameDto[];
}

export interface AnalysisMoveDto {
  frameIndex: number;
  moveNumber?: number | null;
  move?: { from: string; to: string };
  score?: number | null;
  bestScore?: number | null;
  loss?: number | null;
  status?: "analyzed" | "unknown" | "unanalyzed";
  explanation?: string;
  samples?: number;
  depth?: number;
  candidates?: Array<{ move: { from: string; to: string }; score: number | null }>;
}

export interface AnalysisReportDto {
  code: string;
  status: AnalysisStatus;
  moves: AnalysisMoveDto[];
  error?: string;
  curve?: Array<{ frameIndex?: number; ply?: number; loss: number | null }>;
  blunders?: Array<{ frameIndex?: number; ply?: number; seat?: Seat | string; errorClass?: string; loss?: number | null; explanation?: string }>;
  summary?: { totalMoves?: number; analyzedMoves?: number };
  warningCodes?: string[];
  coverage?: { analyzedMoves: number; totalMoves: number; limited: boolean };
}

/** 分析报告状态与告警码的单一枚举来源，前端归一化与展示共用。 */
export const ANALYSIS_STATUSES = ["missing", "pending", "partial", "ready", "failed"] as const;
export type AnalysisStatus = typeof ANALYSIS_STATUSES[number];

export const ANALYSIS_WARNING_CODES = [
  "legacy-replay",
  "frame-shortage",
  "budget-exhausted",
  "missing-frames",
  "missing-frame",
  "uncompared-move",
  "analysis-truncated",
] as const;
export type AnalysisWarningCode = typeof ANALYSIS_WARNING_CODES[number];

export interface SessionDto {
  code: string | null;
  token: string | null;
  seat: Seat | null;
}
