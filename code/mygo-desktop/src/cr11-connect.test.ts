import { describe, expect, it } from "bun:test";
import { NodeAdapter, type SocketLike } from "./adapters/node";

class AutoConnectSocket implements SocketLike {
  connected = false;
  id = "auto-1";
  private readonly listeners = new Map<string, Array<(...args: unknown[]) => void>>();

  on(event: string, listener: (...args: unknown[]) => void): void {
    const list = this.listeners.get(event) ?? [];
    list.push(listener);
    this.listeners.set(event, list);
  }

  off(event: string, listener: (...args: unknown[]) => void): void {
    this.listeners.set(event, (this.listeners.get(event) ?? []).filter((item) => item !== listener));
  }

  emit(event: string, ...args: unknown[]): unknown {
    for (const listener of this.listeners.get(event) ?? []) listener(...args);
    return this;
  }

  connect(): void {
    this.connected = true;
    this.emit("connect");
  }

  disconnect(): void {
    this.connected = false;
    this.emit("disconnect");
  }

  scheduleConnect(): void {
    setTimeout(() => this.connect(), 5);
  }
}

describe("CR-11 自动连接与会话失效竞态", () => {
  it("connect() 等待首个 connect 事件，之后的请求不会被旧响应丢弃", async () => {
    const socket = new AutoConnectSocket();
    const adapter = new NodeAdapter({
      fetch: async () => new Response("[]", { status: 200, headers: { "Content-Type": "application/json" } }),
      createSocket: () => socket,
      autoConnect: true,
    });
    const pending = adapter.connect();
    socket.scheduleConnect();
    await pending;
    expect(socket.connected).toBe(true);
    expect(await adapter.fetchLobby()).toEqual([]);
  });
});
