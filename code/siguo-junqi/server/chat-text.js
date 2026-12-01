// 聊天/评论文本的统一尺度：避免各模块各写一份 8000/100/5 分钟魔法数字。
export const MAX_CHAT_LENGTH = 8000;
export const MAX_CHAT_HISTORY = 100;
export const CHAT_RECALL_WINDOW_MS = 5 * 60 * 1000;
export const CHAT_RATE_LIMIT_MS = 700;

// 服务端与浏览器端使用同一套 @ 提及规则：用户名字符或另一个 @ 之后不接受提及。
const MENTION_PATTERN = /(?:^|[^A-Za-z0-9_一-鿿@])@([A-Za-z0-9_一-鿿]+)/g;

/** 解析文本中的 @ 提及；canonical 用于把提到的人名归一化为账号名。 */
export function parseMentions(text, canonical = value => value) {
  return new Set([...String(text ?? '').matchAll(MENTION_PATTERN)].map(match => canonical(match[1])));
}

/** 去掉控制字符后截断；返回可直接存储或校验的文本。 */
export function cleanChatText(value, max = MAX_CHAT_LENGTH) {
  return String(value ?? "")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
    .trim()
    .slice(0, max);
}
