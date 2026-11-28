import type { AccountDto, RoomSummaryDto, Seat } from "./dto";

export type RouteName = "home" | "contests" | "login" | "settings" | "room" | "unknown";

export interface Route {
  name: RouteName;
  code: string | null;
  next: string;
}

export type IdentityState = "guest" | "checking" | "pending" | "restricted" | "expired" | "bot" | "logged-out" | "ready";

export interface CreateRoomForm {
  capacity: 2 | 3 | 4;
  mode: "ffa" | "alliance" | "random" | "machine_random" | "landlord";
  visibility: "dark" | "semi" | "light";
  name: string;
}

/** Only same-origin absolute paths may be used as a post-login destination. */
export function safeNext(raw: string | null | undefined): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.includes("\\")) return "/";
  if (/[\u0000-\u001f\u007f]/.test(raw)) return "/";
  return raw;
}

export function parseRoute(pathname: string, search = ""): Route {
  const path = pathname.split("?")[0] ?? "/";
  const next = new URLSearchParams(search).get("next");
  if (path === "/" || path === "/index.html") return { name: "home", code: null, next: safeNext(next) };
  if (path === "/contests.html") return { name: "contests", code: null, next: safeNext(next) };
  if (path === "/settings.html") return { name: "settings", code: null, next: safeNext(next) };
  if (path === "/login.html") return { name: "login", code: null, next: safeNext(next) };
  const match = /^\/room\/([A-Za-z0-9]{1,32})\/?$/.exec(path);
  if (match?.[1]) return { name: "room", code: match[1].toUpperCase(), next: safeNext(next) };
  return { name: "unknown", code: null, next: safeNext(next) };
}

export function normalizeRoomCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
}

export function isValidRoomCode(code: string): boolean {
  return /^[A-Z0-9]{6}$/.test(code);
}

export function identityState(account: AccountDto | null, checking = false): IdentityState {
  if (checking) return "checking";
  if (!account) return "guest";
  if (account.status === "pending") return "pending";
  if (account.blocked) return "restricted";
  if (account.accountType === "bot") return "bot";
  if (typeof account.tokenExpiresAt === "number" && account.tokenExpiresAt <= Date.now()) return "expired";
  return "ready";
}

export interface RoomGroups {
  setup: RoomSummaryDto[];
  playing: RoomSummaryDto[];
  finished: RoomSummaryDto[];
}

/** Duplicate snapshots are ignored; ordering is stable by createdAt desc then code. */
export function groupRooms(rooms: readonly RoomSummaryDto[]): RoomGroups {
  const unique = new Map<string, RoomSummaryDto>();
  for (const room of rooms) if (!unique.has(room.code)) unique.set(room.code, room);
  const sorted = Array.from(unique.values()).sort((a, b) => b.createdAt - a.createdAt || a.code.localeCompare(b.code));
  const groups: RoomGroups = { setup: [], playing: [], finished: [] };
  for (const room of sorted) {
    if (room.phase === "setup") groups.setup.push(room);
    else if (room.phase === "playing") groups.playing.push(room);
    else if (room.phase === "finished") groups.finished.push(room);
  }
  return groups;
}

export function validateCreateRoom(form: CreateRoomForm): string | null {
  if (![2, 3, 4].includes(form.capacity)) return "人数只能是 2、3 或 4";
  if (!["ffa", "alliance", "random", "machine_random", "landlord"].includes(form.mode)) return "未知的玩法";
  if (!["dark", "semi", "light"].includes(form.visibility)) return "未知的可见性";
  if (["alliance", "landlord"].includes(form.mode) && form.capacity !== 4) return "结盟与斗地主需要 4 人";
  if (form.name.length > 40) return "房名不能超过 40 字";
  return null;
}

export function applyModeConstraint(form: CreateRoomForm): CreateRoomForm {
  const next = { ...form };
  if (next.mode === "machine_random") next.visibility = "semi";
  if (next.capacity !== 4 && ["alliance", "landlord"].includes(next.mode)) next.mode = "ffa";
  return next;
}

export function roomCardText(room: RoomSummaryDto): { title: string; code: string; detail: string; action: string } {
  const phases = { setup: "布阵中", playing: "对局中", finished: "已结束" } as const;
  const modes = { ffa: "四方混战", alliance: "对家结盟", random: "半随机", machine_random: "机房随机", landlord: "斗地主" } as const;
  const rating = room.phase === "setup" ? "自动计分" : room.rated ? "计分" : "不计分";
  const bots = room.bots ? `（${room.bots} BOT）` : "";
  return {
    title: room.name || room.code,
    code: room.code,
    detail: `${rating} · ${modes[room.mode] ?? room.mode} · ${room.players}/${room.capacity} 人${bots} · ${phases[room.phase] ?? room.phase}`,
    action: room.phase === "finished" ? "查看 / 复盘" : "进入",
  };
}

export function canRestoreSeat(tokens: Record<string, string>, code: string): boolean {
  return Boolean(tokens[code.toUpperCase()]);
}

export const SEAT_NAMES: Record<Seat, string> = { north: "北", east: "东", south: "南", west: "西" };
