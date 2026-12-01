import { describe, expect, it } from "bun:test";
import { applyEvent, initialState } from "./app-state";
import { applyTerminalToStorage, clearSeatSession, readAuth, readSeatSession, SEAT_SESSION_KEY, writeAuth, writeSeatSession, type IdentityStores, type StorageLike } from "./storage";

declare const Bun: { file(path: URL): { text(): Promise<string> } };

function memory(): StorageLike {
  const data = new Map<string, string>();
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => { data.set(key, value); },
    removeItem: (key) => { data.delete(key); },
  };
}

function seeded() {
  const state = initialState();
  return {
    ...state,
    server: {
      ...state.server,
      account: { username: "north", name: "北家", admin: false, accountType: "human" as const, rating: null, token: "auth-token" },
      session: { code: "ABC123", token: "seat-token", seat: "north" as const },
      chat: { ABC123: [] },
    },
    client: { ...state.client, selectedNode: "n1", replayIndex: 4, pendingActions: { move: true } },
  };
}

describe("CR-06 座位会话与终止路径", () => {
  it("账号级终止清空身份，座位替换、踢出与关房只结束座位", () => {
    for (const kind of ["account-deleted"] as const) {
      const next = applyEvent(seeded(), { type: "terminal", kind });
      expect(next.server.account).toBeNull();
      expect(next.server.session).toBeNull();
      expect(next.server.room).toBeNull();
      expect(next.client.selectedNode).toBeNull();
      expect(next.client.pendingActions).toEqual({});
    }
    for (const kind of ["session-replaced", "kicked", "room-closed"] as const) {
      const next = applyEvent(seeded(), { type: "terminal", kind });
      expect(next.server.account?.username).toBe("north");
      expect(next.server.session).toBeNull();
      expect(next.server.room).toBeNull();
      expect(next.client.replayIndex).toBe(0);
    }
  });

  it("持久化清理按终止级别区分", () => {
    const stores: IdentityStores = { localStorage: memory(), sessionStorage: memory() };
    writeAuth(stores, { username: "north", token: "auth-token" });
    writeSeatSession(stores, "seat-token");
    applyTerminalToStorage(stores, "kicked");
    expect(readAuth(stores)?.token).toBe("auth-token");
    expect(readSeatSession(stores)).toBeNull();
    writeSeatSession(stores, "seat-token");
    applyTerminalToStorage(stores, "session-replaced");
    expect(readAuth(stores)?.token).toBe("auth-token");
    expect(readSeatSession(stores)).toBeNull();
    writeSeatSession(stores, "seat-token");
    applyTerminalToStorage(stores, "account-deleted");
    expect(readAuth(stores)).toBeNull();
    expect(readSeatSession(stores)).toBeNull();
    writeAuth(stores, { username: "north", token: "auth-token" });
    writeSeatSession(stores, "seat-token");
    clearSeatSession(stores);
    expect(readAuth(stores)?.token).toBe("auth-token");
    expect(readSeatSession(stores)).toBeNull();
  });

  it("座位令牌按房间归属，旧裸令牌不能跨房恢复", () => {
    const stores: IdentityStores = { localStorage: memory(), sessionStorage: memory() };
    writeSeatSession(stores, "seat-token", "room01");
    expect(readSeatSession(stores, "ROOM01")).toBe("seat-token");
    expect(readSeatSession(stores, "room02")).toBeNull();
    expect(readSeatSession(stores)).toBe("seat-token");

    stores.sessionStorage.setItem(SEAT_SESSION_KEY, "legacy-bare-token");
    expect(readSeatSession(stores, "room01")).toBeNull();
    expect(readSeatSession(stores)).toBe("legacy-bare-token");
  });

  it("前端在收到 session 事件时写入/撤销座位令牌，并在终止时落盘清理", async () => {
    const app = await Bun.file(new URL("./app.ts", import.meta.url)).text();
    expect(app).toContain('writeSeatSession(stores, event.data.token, event.data.code ?? "")');
    expect(app).toContain("applyTerminalToStorage(stores, event.kind)");
    expect(app).toContain('event.kind === "account-deleted"');
  });
});
