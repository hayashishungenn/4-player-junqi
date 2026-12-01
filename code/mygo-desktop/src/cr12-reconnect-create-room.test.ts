import { describe, expect, it } from "bun:test";
import { NodeAdapter, type SocketLike } from "./adapters/node";
import { AppError } from "./errors";

class ReproSocket implements SocketLike {
  connected = false;
  id = "repro-1";
  private readonly listeners = new Map<string, Array<(...args: unknown[]) => void>>();
  on(event: string, listener: (...args: unknown[]) => void): void {
    const list = this.listeners.get(event) ?? [];
    list.push(listener);
    this.listeners.set(event, list);
  }
  off(event: string, listener: (...args: unknown[]) => void): void {
    this.listeners.set(event, (this.listeners.get(event) ?? []).filter((x) => x !== listener));
  }
  emit(event: string, ...args: unknown[]): unknown {
    for (const l of Array.from(this.listeners.get(event) ?? [])) l(...args);
    return this;
  }
  connect(): void { this.connected = true; this.receive("connect"); }
  disconnect(): void { this.connected = false; this.receive("disconnect"); }
  receive(event: string, ...args: unknown[]): void {
    for (const l of Array.from(this.listeners.get(event) ?? [])) l(...args);
  }
}

describe("创建房间等待被重连取消时不得伪造房号", () => {
  it("connect 重新触发会拒绝等待，而不是返回空房号", async () => {
    const socket = new ReproSocket();
    const adapter = new NodeAdapter({
      fetch: async () => new Response("[]", { status: 200 }),
      createSocket: () => socket,
    });
    await adapter.connect();
    expect(adapter.pendingWaiterCount).toBe(0);

    const pending = adapter.createRoom({ name: "", capacity: 4, mode: "ffa", visibility: "dark" });
    expect(adapter.pendingWaiterCount).toBe(1);
    socket.receive("connect"); // 模拟 socket.io 自动重连触发同一 connect 监听

    expect(adapter.pendingWaiterCount).toBe(0);
    let caught: unknown = null;
    try {
      await pending;
    } catch (error) {
      caught = error;
    }
    expect(caught instanceof AppError).toBe(true);
    expect((caught as AppError).kind).toBe("reconnect");
    expect((caught as AppError).retryable).toBe(true);
  });
});
