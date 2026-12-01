/** Identity is deliberately separate from the preference keys in app-state.ts. */

export const AUTH_STORAGE_KEY = "junqi-auth";
export const SEAT_SESSION_KEY = "junqi-session";

/** WebView origins that may legitimately own the desktop preferences. */
export const PREFERENCE_ORIGINS = [
  "http://127.0.0.1:3107",
  "http://localhost:3107",
  "http://127.0.0.1:5173",
  "http://localhost:5173",
] as const;

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface IdentityStores {
  localStorage: StorageLike;
  sessionStorage: StorageLike;
}

export interface StoredAuth {
  username: string;
  token: string;
  [key: string]: unknown;
}

export function readAuth(stores: IdentityStores): StoredAuth | null {
  try {
    const raw = stores.localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return null;
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object" || typeof (value as StoredAuth).token !== "string") return null;
    return value as StoredAuth;
  } catch {
    return null;
  }
}

export function writeAuth(stores: IdentityStores, auth: StoredAuth): void {
  stores.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(auth));
}

/** Seat sessions are origin/tab scoped; never write them to localStorage. */
export interface StoredSeat {
  code: string;
  token: string;
}

export function readSeatSession(stores: IdentityStores, code?: string): string | null {
  try {
    const raw = stores.sessionStorage.getItem(SEAT_SESSION_KEY);
    if (!raw) return null;
    // 旧格式只存裸 token，无房间归属：按房查询时不得把它当成任意房间的可恢复会话。
    if (!raw.startsWith("{")) return code ? null : raw;
    const value = JSON.parse(raw) as StoredSeat;
    if (!value || typeof value.token !== "string" || typeof value.code !== "string") return null;
    if (code && value.code.toUpperCase() !== code.toUpperCase()) return null;
    return value.token;
  } catch {
    return null;
  }
}

export function writeSeatSession(stores: IdentityStores, token: string, code = ""): void {
  stores.sessionStorage.setItem(SEAT_SESSION_KEY, JSON.stringify({ code: code.toUpperCase(), token }));
}

/** Used by logout and account-level termination only. */
export function clearIdentity(stores: IdentityStores): void {
  stores.localStorage.removeItem(AUTH_STORAGE_KEY);
  stores.sessionStorage.removeItem(SEAT_SESSION_KEY);
}

/** Seat-only endings (kick / room close) must not log the account out. */
export function clearSeatSession(stores: IdentityStores): void {
  stores.sessionStorage.removeItem(SEAT_SESSION_KEY);
}

/** session-replaced is a connection/seat replacement, not an account logout. */
export function applyTerminalToStorage(stores: IdentityStores, kind: "session-replaced" | "account-deleted" | "room-closed" | "kicked"): void {
  if (kind === "account-deleted") clearIdentity(stores);
  else clearSeatSession(stores);
}

export function redactIdentity(value: unknown): string {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return text.replace(/"(token|authToken|sessionToken)"\s*:\s*"[^"]*"/gi, '"$1":"[redacted]"');
}
