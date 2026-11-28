import type {
  AccountDto,
  BoardMetaDto,
  ChatMessageDto,
  ConnectionDto,
  RoomDto,
  RoomSummaryDto,
  SessionDto,
} from "./dto";
import { AppError, normalizeError } from "./errors";

export type TerminalKind = "session-replaced" | "account-deleted" | "room-closed" | "kicked";

export type AppEvent =
  | { type: "connection"; data: ConnectionDto }
  | { type: "lobby-auth"; data: AccountDto }
  | { type: "auth-cleared" }
  | { type: "session"; roomCode?: string | null; connectionId?: string; data: SessionDto }
  | { type: "room-state"; roomCode: string; connectionId?: string; data: RoomDto }
  | { type: "board-meta"; connectionId?: string; data: BoardMetaDto }
  | { type: "room-list"; data: RoomSummaryDto[] }
  | { type: "game-error"; roomCode?: string; message: string }
  | { type: "chat"; scope: string; data: ChatMessageDto[] }
  | { type: "moderation-state"; data: { muted: string[]; banned: string[] } }
  | { type: "terminal"; kind: TerminalKind; roomCode?: string };

export interface ServerState {
  account: AccountDto | null;
  connection: ConnectionDto;
  lobby: RoomSummaryDto[];
  room: RoomDto | null;
  boardMeta: BoardMetaDto | null;
  session: SessionDto | null;
  chat: Record<string, ChatMessageDto[]>;
  mutedUsers: string[];
  bannedUsers: string[];
  lastError: AppError | null;
}

export interface ClientState {
  selectedNode: string | null;
  chatDrafts: Record<string, string>;
  openPanels: string[];
  replayIndex: number;
  pendingActions: Record<string, boolean>;
}

export interface Preferences {
  theme: "dark" | "light";
  language: "zh" | "en";
  boardOpacity: number;
  turnNotifications: boolean;
  mentionNotifications: boolean;
  avatarVisible: boolean;
  chatAvatars: boolean;
  pieceMarks: boolean;
  recentEmoji: string[];
}

export interface AppState {
  version: 1;
  server: ServerState;
  client: ClientState;
  preferences: Preferences;
}

export const DEFAULT_PREFERENCES: Preferences = {
  theme: "dark",
  language: "zh",
  boardOpacity: 100,
  turnNotifications: false,
  mentionNotifications: false,
  avatarVisible: true,
  chatAvatars: true,
  pieceMarks: true,
  recentEmoji: [],
};

export function initialState(preferences: Preferences = DEFAULT_PREFERENCES): AppState {
  return {
    version: 1,
    server: {
      account: null,
      connection: { status: "idle", connectionId: null },
      lobby: [],
      room: null,
      boardMeta: null,
      session: null,
      chat: {},
      mutedUsers: [],
      bannedUsers: [],
      lastError: null,
    },
    client: {
      selectedNode: null,
      chatDrafts: {},
      openPanels: [],
      replayIndex: 0,
      pendingActions: {},
    },
    preferences,
  };
}

function clearRoomScope(client: ClientState): ClientState {
  return { ...client, selectedNode: null, replayIndex: 0, pendingActions: {} };
}

/** Room-scoped chat (including image URLs) must not outlive its session. */
function clearChatScopes(chat: Record<string, ChatMessageDto[]>, ...codes: Array<string | null | undefined>): Record<string, ChatMessageDto[]> {
  const next = { ...chat };
  for (const code of codes) if (code) delete next[code];
  return next;
}

function staleConnection(state: AppState, event: { connectionId?: string }): boolean {
  const current = state.server.connection.connectionId;
  return Boolean(event.connectionId && current && event.connectionId !== current);
}

/** Pure reducer: server facts replace the server slice; UI intent stays in client. */
export function applyEvent(state: AppState, event: AppEvent): AppState {
  if ("connectionId" in event && staleConnection(state, event)) return state;
  switch (event.type) {
    case "connection": {
      const dropped = event.data.status === "disconnected";
      return {
        ...state,
        server: { ...state.server, connection: event.data, chat: dropped ? {} : state.server.chat, lastError: dropped ? new AppError("reconnect", "连接已断开", true) : state.server.lastError },
        client: dropped ? clearRoomScope(state.client) : state.client,
      };
    }
    case "auth-cleared":
      return {
        ...state,
        server: { ...state.server, account: null, room: null, boardMeta: null, session: null, chat: {}, mutedUsers: [], bannedUsers: [] },
        client: clearRoomScope(state.client),
      };
    case "lobby-auth": {
      const changed = state.server.account?.username !== event.data.username;
      return {
        ...state,
        server: { ...state.server, account: event.data, room: changed ? null : state.server.room, boardMeta: changed ? null : state.server.boardMeta, session: changed ? null : state.server.session, chat: changed ? {} : state.server.chat },
        client: changed ? clearRoomScope(state.client) : state.client,
      };
    }
    case "session": {
      const previous = state.server.room?.code ?? state.server.session?.code;
      const nextRoom = event.roomCode === null || !event.data.code ? null : state.server.room?.code === event.data.code ? state.server.room : null;
      return {
        ...state,
        server: {
          ...state.server,
          session: event.data,
          room: nextRoom,
          boardMeta: state.server.boardMeta,
          chat: clearChatScopes(state.server.chat, previous, event.data.code),
        },
        client: nextRoom ? state.client : clearRoomScope(state.client),
      };
    }
    case "room-state": {
      if (state.server.room && state.server.room.code !== event.roomCode) return state;
      return {
        ...state,
        server: { ...state.server, room: event.data, lastError: null },
      };
    }
    case "board-meta":
      return { ...state, server: { ...state.server, boardMeta: event.data } };
    case "room-list":
      return { ...state, server: { ...state.server, lobby: event.data } };
    case "game-error":
      if (event.roomCode && state.server.room && event.roomCode !== state.server.room.code) return state;
      return { ...state, server: { ...state.server, lastError: normalizeError(event.message) } };
    case "chat":
      return { ...state, server: { ...state.server, chat: { ...state.server.chat, [event.scope]: event.data } } };
    case "moderation-state":
      return { ...state, server: { ...state.server, mutedUsers: event.data.muted ?? [], bannedUsers: event.data.banned ?? [] } };
    case "terminal": {
      const room = state.server.room;
      const affected = !event.roomCode || !room || room.code === event.roomCode;
      if (!affected) return state;
      // Account deletion ends identity; session-replaced / kick / room-close only end the seat.
      const identityEnded = event.kind === "account-deleted";
      return {
        ...state,
        server: {
          ...state.server,
          account: identityEnded ? null : state.server.account,
          room: null,
          boardMeta: null,
          session: null,
          chat: clearChatScopes(state.server.chat, event.roomCode ?? room?.code),
        },
        client: clearRoomScope(state.client),
      };
    }
  }
}

export function setClientState(state: AppState, patch: Partial<ClientState>): AppState {
  return { ...state, client: { ...state.client, ...patch } };
}

export function setPreferences(state: AppState, patch: Partial<Preferences>): AppState {
  return { ...state, preferences: { ...state.preferences, ...patch } };
}

const PREFERENCE_KEYS: Record<keyof Preferences, { current: string; legacy: string }> = {
  theme: { current: "desktop.theme", legacy: "junqi-theme" },
  language: { current: "desktop.language", legacy: "junqi-language" },
  boardOpacity: { current: "desktop.board-opacity", legacy: "junqi-board-opacity" },
  turnNotifications: { current: "desktop.turn-notifications", legacy: "junqi-turn-notifications" },
  mentionNotifications: { current: "desktop.mention-notifications", legacy: "junqi-mention-notifications" },
  avatarVisible: { current: "desktop.avatar-visible", legacy: "junqi-avatar-display" },
  chatAvatars: { current: "desktop.chat-avatars", legacy: "junqi-chat-avatars" },
  pieceMarks: { current: "desktop.piece-marks", legacy: "junqi-piece-marks" },
  recentEmoji: { current: "desktop.recent-emoji", legacy: "junqi-recent-emojis" },
};

function parsePreference(key: keyof Preferences, raw: string): Preferences[keyof Preferences] {
  switch (key) {
    case "boardOpacity": {
      const value = Number(raw);
      return Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : DEFAULT_PREFERENCES.boardOpacity;
    }
    case "turnNotifications":
    case "mentionNotifications":
    case "avatarVisible":
    case "chatAvatars":
    case "pieceMarks":
      return raw === "1" || raw === "true";
    case "theme":
      return raw === "light" ? "light" : "dark";
    case "language":
      return raw === "en" ? "en" : "zh";
    case "recentEmoji": {
      try {
        const parsed: unknown = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        return parsed.filter((item): item is string => typeof item === "string").slice(0, 24);
      } catch {
        return [];
      }
    }
  }
}

/** Preferences only; tokens and seat sessions are never migrated here. */
export function loadPreferences(storage: Pick<Storage, "getItem">): Preferences {
  const result = { ...DEFAULT_PREFERENCES };
  for (const key of Object.keys(PREFERENCE_KEYS) as Array<keyof Preferences>) {
    const { current, legacy } = PREFERENCE_KEYS[key];
    const raw = storage.getItem(current) ?? storage.getItem(legacy);
    if (raw !== null) Object.assign(result, { [key]: parsePreference(key, raw) });
  }
  return result;
}

export function preferenceStorageKeys(): string[] {
  return Object.values(PREFERENCE_KEYS).flatMap(({ current, legacy }) => [current, legacy]);
}

/** Only current keys are written; legacy keys remain readable but are never rewritten. */
export function savePreferences(storage: Pick<Storage, "setItem">, preferences: Preferences): void {
  for (const key of Object.keys(PREFERENCE_KEYS) as Array<keyof Preferences>) {
    const value = preferences[key];
    const raw = Array.isArray(value) ? JSON.stringify(value) : typeof value === "boolean" ? (value ? "1" : "0") : String(value);
    storage.setItem(PREFERENCE_KEYS[key].current, raw);
  }
}
