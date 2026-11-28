import { describe, expect, it } from "bun:test";
import { DEFAULT_PREFERENCES, loadPreferences, preferenceStorageKeys, savePreferences } from "./app-state";
import type { ChatMessageDto } from "./dto";
import {
  chatPermission,
  composeChatText,
  escapeChatText,
  notificationKey,
  recordEmoji,
  shouldNotify,
  validateChatText,
  validateImageFile,
} from "./u07-chat-model";

function message(id: string, text: string, time = 1): ChatMessageDto {
  return { id, name: "东家", text, time };
}

class StorageStub {
  readonly values = new Map<string, string>();
  getItem(key: string): string | null { return this.values.get(key) ?? null; }
  setItem(key: string, value: string): void { this.values.set(key, value); }
}

describe("U07 聊天、图片、通知与偏好", () => {
  it("图片限制沿用最多 4 张、单张 8 MiB 与 8000 字符", () => {
    expect(validateImageFile({ type: "image/png", size: 1024 })).toBeNull();
    expect(validateImageFile({ type: "image/svg+xml", size: 10 })).toContain("PNG");
    expect(validateImageFile({ type: "image/webp", size: 8 * 1024 * 1024 + 1 })).toContain("8 MiB");
    expect(validateChatText("hello", 4)).toBeNull();
    expect(validateChatText("hello", 5)).toContain("4 张");
    expect(validateChatText("x".repeat(8001), 0)).toContain("8000");
    expect(composeChatText(" hi ", ["/api/images/a", "/api/images/b"])).toBe("hi\n/api/images/a\n/api/images/b");
  });

  it("富文本降级路径使用安全文本，不注入 HTML", () => {
    expect(escapeChatText('<img src=x onerror="alert(1)">')).toBe("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
  });

  it("通知键包含房间、座位、步数与消息标识", () => {
    const m = message("c1", "@north 轮到你");
    const base = notificationKey("ROOM1", "north", 5, m);
    expect(notificationKey("ROOM2", "north", 5, m)).not.toBe(base);
    expect(notificationKey("ROOM1", "south", 5, m)).not.toBe(base);
    expect(notificationKey("ROOM1", "north", 6, m)).not.toBe(base);
    expect(notificationKey("ROOM1", "north", 5, message("c2", m.text))).not.toBe(base);
    expect(notificationKey("ROOM1", "north", 5, m)).toBe(base);
  });

  it("提醒按偏好、@ 对象与类型区分", () => {
    const prefs = { ...DEFAULT_PREFERENCES, mentionNotifications: true, turnNotifications: true };
    expect(shouldNotify(prefs, message("c1", "@north 请走棋"), "north", "mention")).toBeTruthy();
    expect(shouldNotify(prefs, message("c2", "@所有人 集合"), "north", "mention")).toBeFalsy();
    expect(shouldNotify(prefs, message("c2b", "@ALICE 请走棋"), "Alice", "mention")).toBeTruthy();
    expect(shouldNotify(prefs, message("c3", "闲聊"), "north", "mention")).toBeFalsy();
    expect(shouldNotify(prefs, message("c4", "轮到你"), "north", "turn")).toBeTruthy();
    expect(shouldNotify({ ...prefs, turnNotifications: false }, message("c4", "轮到你"), "north", "turn")).toBeFalsy();
    expect(shouldNotify(prefs, message("c1", "@north"), null, "mention")).toBeFalsy();
  });

  it("最近表情去重并限制到 24 个", () => {
    const first = recordEmoji(DEFAULT_PREFERENCES, "🙂");
    expect(first).toEqual(["🙂"]);
    expect(recordEmoji({ ...DEFAULT_PREFERENCES, recentEmoji: first }, "🙂")).toEqual(["🙂"]);
    const many = Array.from({ length: 30 }, (_, index) => `e${index}`);
    expect(recordEmoji({ ...DEFAULT_PREFERENCES, recentEmoji: many }, "new")).toHaveLength(24);
  });

  it("聊天权限区分断线、未登录、BOT、禁言与观战", () => {
    const base = { connected: true, loggedIn: true, muted: false, globallyMuted: false, accountType: "human" as const, spectator: false, scope: "ROOM1" };
    expect(chatPermission(base).canSend).toBeTruthy();
    expect(chatPermission({ ...base, connected: false }).reason).toContain("连接");
    expect(chatPermission({ ...base, loggedIn: false }).reason).toContain("登录");
    expect(chatPermission({ ...base, accountType: "bot" }).reason).toContain("BOT");
    expect(chatPermission({ ...base, globallyMuted: true }).reason).toContain("全站");
    expect(chatPermission({ ...base, muted: true }).reason).toContain("禁言");
    expect(chatPermission({ ...base, spectator: true }).reason).toContain("观战");
    expect(chatPermission({ ...base, scope: "lobby", spectator: true }).canSend).toBeTruthy();
  });

  it("偏好迁移包含聊天头像且只写当前键", () => {
    const storage = new StorageStub();
    storage.setItem("junqi-chat-avatars", "0");
    storage.setItem("junqi-theme", "light");
    const loaded = loadPreferences(storage as unknown as Pick<Storage, "getItem">);
    expect(loaded.chatAvatars).toBeFalsy();
    expect(loaded.theme).toBe("light");
    savePreferences(storage as unknown as Pick<Storage, "setItem">, { ...loaded, recentEmoji: ["🙂"] });
    expect(storage.getItem("desktop.chat-avatars")).toBe("0");
    expect(storage.getItem("junqi-chat-avatars")).toBe("0");
    expect(storage.getItem("desktop.recent-emoji")).toBe('["🙂"]');
    expect(preferenceStorageKeys()).not.toContain("junqi-auth");
  });
});
