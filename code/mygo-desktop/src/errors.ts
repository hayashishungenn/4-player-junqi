export type AppErrorKind =
  | "unauthorized"
  | "forbidden"
  | "reconnect"
  | "unconfirmed"
  | "room-closed"
  | "service-unavailable"
  | "analysis-failed"
  | "invalid-input"
  | "unknown";

export class AppError extends Error {
  readonly kind: AppErrorKind;
  readonly retryable: boolean;

  constructor(kind: AppErrorKind, message: string, retryable = false) {
    super(message);
    this.name = "AppError";
    this.kind = kind;
    this.retryable = retryable;
  }
}

const patterns: Array<[AppErrorKind, RegExp, boolean]> = [
  ["unauthorized", /登录|令牌|token|未登录|失效/i, true],
  ["forbidden", /权限|无权|管理员|不能攻击盟友|不能进入无人阵营/i, false],
  ["room-closed", /房间已关闭|房间不存在|已被房主踢出|已关闭/i, false],
  ["reconnect", /reconnect|连接已断开|socket|websocket|polling/i, true],
  ["service-unavailable", /服务不可用|网络|请求失败|502|503|504|network|fetch failed/i, true],
  ["analysis-failed", /分析失败|analysis/i, true],
  ["invalid-input", /无效|格式|必须|缺少|超过|不足/i, false],
];

export function normalizeError(value: unknown): AppError {
  if (value instanceof AppError) return value;
  const raw = value instanceof Error ? value.message : typeof value === "string" ? value : JSON.stringify(value);
  for (const [kind, pattern, retryable] of patterns) {
    if (pattern.test(raw)) return new AppError(kind, raw, retryable);
  }
  return new AppError("unknown", raw || "未知错误", false);
}
