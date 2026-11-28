import type { ChatMessageDto } from "./dto";
import type { Preferences } from "./app-state";

export const IMAGE_LIMITS = {
  maxCount: 4,
  maxBytes: 8 * 1024 * 1024,
  maxText: 8000,
} as const;

const ALLOWED_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

export function validateImageFile(file: { size: number; type: string }): string | null {
  if (!ALLOWED_IMAGE_TYPES.has(file.type)) return "仅支持 PNG、JPEG、GIF 与 WebP 图片";
  if (file.size > IMAGE_LIMITS.maxBytes) return "单张图片不能超过 8 MiB";
  return null;
}

export function validateChatText(text: string, imageCount: number): string | null {
  if (imageCount > IMAGE_LIMITS.maxCount) return "每次最多发送 4 张图片";
  if (text.length > IMAGE_LIMITS.maxText) return "文字和图片引用合计不能超过 8000 字符";
  return null;
}

export function composeChatText(text: string, imageUrls: readonly string[]): string {
  return [text.trim(), ...imageUrls.filter(Boolean)].filter(Boolean).join("\n");
}

export function escapeChatText(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char] ?? char);
}

/** Notification identity includes the room, seat and ply so old games never dedupe new ones. */
export function notificationKey(scope: string, viewerSeat: string | null, ply: number, message: ChatMessageDto): string {
  return `${scope}|${viewerSeat ?? "spectator"}|${ply}|${message.id || `${message.name}:${message.time}:${message.text}`}`;
}

/** Mirrors the server: only real usernames are collected for chat-mention. */
export function isMention(message: ChatMessageDto, username: string): boolean {
  const text = message.text ?? "";
  if (!username) return false;
  const escaped = username.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // Server usernames are case-insensitive canonicalized; @north must not match @northExtra.
  const pattern = new RegExp(`(?:^|[^A-Za-z0-9_\\u4e00-\\u9fff@])@${escaped}(?![A-Za-z0-9_\\u4e00-\\u9fff])`, "iu");
  return pattern.test(text);
}

export function shouldNotify(preferences: Preferences, message: ChatMessageDto, username: string | null, kind: "mention" | "turn"): boolean {
  if (kind === "turn") return preferences.turnNotifications;
  if (!preferences.mentionNotifications || !username) return false;
  return isMention(message, username);
}

export function recordEmoji(preferences: Preferences, emoji: string): string[] {
  return [emoji, ...preferences.recentEmoji.filter((item) => item !== emoji)].slice(0, 24);
}

export interface ChatPermission {
  canSend: boolean;
  canRecall: boolean;
  canMute: boolean;
  reason: string | null;
}

/** Server-side moderation stays authoritative; this only avoids offering impossible actions. */
export function chatPermission(options: {
  connected: boolean;
  loggedIn: boolean;
  muted: boolean;
  globallyMuted: boolean;
  accountType: "human" | "bot";
  spectator: boolean;
  scope: string;
}): ChatPermission {
  if (!options.connected) return { canSend: false, canRecall: false, canMute: false, reason: "连接已断开" };
  if (!options.loggedIn) return { canSend: false, canRecall: false, canMute: false, reason: "请先登录账号" };
  if (options.accountType === "bot") return { canSend: false, canRecall: false, canMute: false, reason: "BOT 账号仅可使用工作台" };
  if (options.globallyMuted) return { canSend: false, canRecall: false, canMute: false, reason: "账号已全站禁言" };
  if (options.muted) return { canSend: false, canRecall: false, canMute: false, reason: "当前范围已禁言" };
  if (options.scope !== "lobby" && options.spectator) return { canSend: false, canRecall: false, canMute: false, reason: "观战者不能发言" };
  return { canSend: true, canRecall: true, canMute: false, reason: null };
}
