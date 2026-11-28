import { describe, expect, it } from "bun:test";
import type { RoomSummaryDto } from "./dto";
import {
  applyModeConstraint,
  canRestoreSeat,
  groupRooms,
  identityState,
  isValidRoomCode,
  normalizeRoomCode,
  parseRoute,
  roomCardText,
  safeNext,
  validateCreateRoom,
} from "./u04-model";

function room(code: string, phase: RoomSummaryDto["phase"], createdAt: number, overrides: Partial<RoomSummaryDto> = {}): RoomSummaryDto {
  return {
    code, name: code, capacity: 4, players: 2, spectators: 0, mode: "ffa", visibility: "dark",
    bots: 0, rated: false, phase, createdAt, finishedAt: null, ...overrides,
  };
}

describe("U04 路由、身份与大厅模型", () => {
  it("保留既有路由并只允许安全相对返回地址", () => {
    expect(parseRoute("/", "").name).toBe("home");
    expect(parseRoute("/index.html", "").name).toBe("home");
    expect(parseRoute("/contests.html", "").name).toBe("contests");
    expect(parseRoute("/settings.html", "").name).toBe("settings");
    expect(parseRoute("/login.html", "?next=%2Froom%2FABC123").next).toBe("/room/ABC123");
    expect(parseRoute("/room/abc123", "").code).toBe("ABC123");
    expect(parseRoute("/unknown", "").name).toBe("unknown");
    expect(safeNext("//evil.example/path")).toBe("/");
    expect(safeNext("/\\evil")).toBe("/");
    expect(safeNext("/ok\u0000path")).toBe("/");
    expect(safeNext("/room/ABC123")).toBe("/room/ABC123");
  });

  it("房号统一大写并截取六位，服务端仍负责有效性", () => {
    expect(normalizeRoomCode(" ab-12 34xx")).toBe("AB1234");
    expect(isValidRoomCode(normalizeRoomCode("ab1234"))).toBeTruthy();
    expect(isValidRoomCode("ABC12")).toBeFalsy();
    expect(isValidRoomCode("AB!123")).toBeFalsy();
  });

  it("身份区分游客、审批、受限、BOT、过期与就绪", () => {
    expect(identityState(null)).toBe("guest");
    expect(identityState(null, true)).toBe("checking");
    expect(identityState({ username: "a", name: "A", admin: false, accountType: "human", rating: null, status: "pending" })).toBe("pending");
    expect(identityState({ username: "a", name: "A", admin: false, accountType: "human", rating: null, blocked: true })).toBe("restricted");
    expect(identityState({ username: "b", name: "B", admin: false, accountType: "bot", rating: null })).toBe("bot");
    expect(identityState({ username: "a", name: "A", admin: false, accountType: "human", rating: null, tokenExpiresAt: 1 })).toBe("expired");
    expect(identityState({ username: "a", name: "A", admin: false, accountType: "human", rating: null, tokenExpiresAt: Date.now() + 60000 })).toBe("ready");
  });

  it("大厅按阶段分组，重复房号只保留首份且排序稳定", () => {
    const groups = groupRooms([
      room("SET02", "setup", 2),
      room("PLY01", "playing", 10, { bots: 2, rated: true }),
      room("SET02", "setup", 99),
      room("FIN01", "finished", 1, { mode: "landlord" }),
      room("SET01", "setup", 3),
    ]);
    expect(groups.setup.map((item) => item.code)).toEqual(["SET01", "SET02"]);
    expect(groups.playing.map((item) => item.code)).toEqual(["PLY01"]);
    expect(groups.finished.map((item) => item.code)).toEqual(["FIN01"]);
    const card = roomCardText(groups.playing[0]!);
    expect(card.title).toBe("PLY01");
    expect(card.detail).toContain("2/4 人（2 BOT）");
    expect(card.detail).toContain("计分");
    expect(card.action).toBe("进入");
    expect(roomCardText(room("FIN01", "finished", 1)).action).toBe("查看 / 复盘");
  });

  it("建房校验限制人数、玩法组合和房名长度", () => {
    const base = { capacity: 4 as const, mode: "ffa" as const, visibility: "dark" as const, name: "" };
    expect(validateCreateRoom(base)).toBeNull();
    expect(validateCreateRoom({ ...base, capacity: 5 as never })).not.toBeNull();
    expect(validateCreateRoom({ ...base, mode: "alliance", capacity: 2 })).toContain("4 人");
    expect(validateCreateRoom({ ...base, mode: "landlord", capacity: 3 })).toContain("4 人");
    expect(validateCreateRoom({ ...base, name: "x".repeat(41) })).toContain("40");
    expect(applyModeConstraint({ ...base, mode: "machine_random", visibility: "light" }).visibility).toBe("semi");
    expect(applyModeConstraint({ ...base, mode: "alliance", capacity: 2 }).mode).toBe("ffa");
  });

  it("座位令牌按房间判断恢复，不跨房复用", () => {
    expect(canRestoreSeat({ ABC123: "seat-token" }, "ABC123")).toBeTruthy();
    expect(canRestoreSeat({ ABC123: "seat-token" }, "DEF456")).toBeFalsy();
    expect(canRestoreSeat({}, "ABC123")).toBeFalsy();
  });
});
