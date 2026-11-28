import { AppError } from "./errors";

export interface SessionIdentity {
  connectionId: string | null;
  roomCode: string | null;
  account: string | null;
}

export function sameSession(a: SessionIdentity, b: SessionIdentity): boolean {
  return a.connectionId === b.connectionId && a.roomCode === b.roomCode && a.account === b.account;
}

/** Tracks late responses, room images and short-lived UI selections across sessions. */
export class ScopeRegistry {
  private epoch = 0;
  private readonly images = new Map<string, string[]>();

  constructor(private readonly revoke: (url: string) => void = (url) => {
    try { URL.revokeObjectURL(url); } catch { /* no DOM in tests */ }
  }) {}

  begin(): number { return this.epoch; }

  guard(epoch: number): void {
    if (epoch !== this.epoch) throw new AppError("reconnect", "会话已变更，旧响应已丢弃", true);
  }

  trackImages(scope: string, urls: string[]): void {
    for (const url of this.images.get(scope) ?? []) this.revoke(url);
    this.images.set(scope, urls);
  }

  invalidate(): void {
    this.epoch += 1;
    for (const urls of this.images.values()) for (const url of urls) this.revoke(url);
    this.images.clear();
  }

  get imageScopes(): string[] { return Array.from(this.images.keys()); }
  get generation(): number { return this.epoch; }
}
