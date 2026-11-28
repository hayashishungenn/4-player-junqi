import { describe, expect, it } from "bun:test";
import { DEFAULT_PREFERENCES } from "./app-state";
import { chatPermission, isMention, notificationKey, shouldNotify, validateChatText, validateImageFile } from "./u07-chat-model";
import type { ChatMessageDto } from "./dto";

declare const Bun: { file(path: URL): { text(): Promise<string> } };

const message = (id: string, text: string): ChatMessageDto => ({ id, name: "东家", text, time: 1 });

describe("CR-09 聊天、图片与通知", () => {
  it("提及按服务端词边界解析并与服务端大小写无关", () => {
    expect(isMention(message("1", "你好 @north 请走棋"), "north")).toBe(true);
    expect(isMention(message("2", "@所有人 集合"), "north")).toBe(false);
    expect(isMention(message("3", "@全体 注意"), "north")).toBe(false);
    expect(isMention(message("4", "@northExtra 请走棋"), "north")).toBe(false);
    expect(isMention(message("5", "north@north Extra"), "north")).toBe(false);
    expect(isMention(message("6", "@所有人等"), "north")).toBe(false);
    expect(isMention(message("7", "@ALICE 请走棋"), "Alice")).toBe(true);
    expect(isMention(message("8", "@alice 请走棋"), "Alice")).toBe(true);
    expect(isMention(message("9", "@ALICECAPTAIN 请走棋"), "Alice")).toBe(false);
  });

  it("通知键按房间、座位、步数与消息身份隔离", () => {
    const base = notificationKey("ABC123", "north", 3, message("m1", "@north"));
    expect(notificationKey("ABC124", "north", 3, message("m1", "@north"))).not.toBe(base);
    expect(notificationKey("ABC123", "south", 3, message("m1", "@north"))).not.toBe(base);
    expect(notificationKey("ABC123", "north", 4, message("m1", "@north"))).not.toBe(base);
    expect(notificationKey("ABC123", "north", 3, message("m2", "@north"))).not.toBe(base);
    expect(notificationKey("ABC123", "north", 3, message("m1", "@north"))).toBe(base);
  });

  it("通知偏好关闭时不通知，打开时只通知提及", () => {
    const off = { ...DEFAULT_PREFERENCES, mentionNotifications: false, turnNotifications: true };
    expect(shouldNotify(off, message("1", "@north"), "north", "mention")).toBe(false);
    expect(shouldNotify(off, message("2", "无关"), "north", "turn")).toBe(true);
    const on = { ...DEFAULT_PREFERENCES, mentionNotifications: true };
    expect(shouldNotify(on, message("3", "@north"), "north", "mention")).toBe(true);
    expect(shouldNotify(on, message("4", "@north"), null, "mention")).toBe(false);
  });

  it("图片限制与观战发言权限在发送前拦住", () => {
    expect(validateImageFile({ size: 8 * 1024 * 1024 + 1, type: "image/png" })).toContain("8 MiB");
    expect(validateImageFile({ size: 1, type: "application/pdf" })).toContain("仅支持");
    expect(validateChatText("ok", 5)).toContain("4 张");
    const spectator = chatPermission({
      connected: true, loggedIn: true, muted: false, globallyMuted: false,
      accountType: "human", spectator: true, scope: "ABC123",
    });
    expect(spectator.canSend).toBe(false);
    expect(chatPermission({
      connected: true, loggedIn: true, muted: false, globallyMuted: false,
      accountType: "human", spectator: true, scope: "lobby",
    }).canSend).toBe(true);
  });

  it("聊天视图在重渲染时销毁旧句柄，通知去重走统一键", async () => {
    const app = await Bun.file(new URL("./app.ts", import.meta.url)).text();
    expect(app).toContain("for (const handle of chatHandles.splice(0)) handle.destroy()");
    expect(app).toContain("notificationKey(scope, room?.viewerSeat ?? null");
    expect(app).toContain("notified.has(key)");
  });
});
