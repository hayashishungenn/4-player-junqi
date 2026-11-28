import { describe, expect, it } from "bun:test";
import { NodeAdapter } from "./adapters/node";

declare const Bun: { file(path: URL): { text(): Promise<string> } };

describe("CR-05 同源通信与 MyGo binding", () => {
  it("secure.js 必须先接管 window.fetch", () => {
    const scope = globalThis as unknown as Record<string, unknown>;
    const previous = scope.window;
    const installed = () => Promise.resolve(new Response("{}"));
    scope.window = { fetch: installed };
    try {
      expect(() => NodeAdapter.assertSecureFetchInstalled(installed)).not.toThrow();
      expect(() => NodeAdapter.assertSecureFetchInstalled(() => Promise.resolve(new Response("{}")))).toThrow("secure.js");
    } finally {
      if (previous === undefined) delete scope.window;
      else scope.window = previous;
    }
  });

  it("适配器拒绝非 /api 路径，不把外部地址交给 fetch", async () => {
    const requested: string[] = [];
    const adapter = new NodeAdapter({
      fetch: async (input) => {
        requested.push(String(input));
        return new Response("{}", { status: 200 });
      },
      createSocket: () => { throw new Error("不应创建 socket"); },
    });
    const internal = adapter as unknown as { json: (url: string) => Promise<unknown> };
    await expect(internal.json("../secret")).rejects.toThrow("仅允许 /api/");
    await expect(internal.json("https://example.com/api/rooms")).rejects.toThrow("仅允许 /api/");
    expect(requested.length).toBe(0);
  });

  it("生成的 binding 只暴露桌面状态与重试，不使用隐藏入口", async () => {
    const generated = await Bun.file(new URL("./mygo.ts", import.meta.url)).text();
    expect(generated).toContain('bind<[], boolean>("Desktop.Retry"');
    expect(generated).toContain('bind<[], Status>("Desktop.Status"');
    for (const forbidden of ["Greeter", "Report", "shutdown", "token", "ServerDir"]) {
      expect(generated.includes(forbidden)).toBe(false);
    }
  });

  it("窗口只信任服务 origin 与显式 Dev origin", async () => {
    const main = await Bun.file(new URL("../main.go", import.meta.url)).text();
    expect(main).toContain("TrustedOrigins: trusted");
    expect(main.includes("AllowAllOrigins")).toBe(false);
    const config = await Bun.file(new URL("../internal/launcher/config.go", import.meta.url)).text();
    expect(config).toContain("trustedOrigins");
    expect(config).toContain("SIGUO_DESKTOP_SKIP_SERVICE=1");
  });

  it("Socket.IO 握手使用 secure.js 的加密入口，不用裸 io()", async () => {
    const transport = await Bun.file(new URL("./transport.ts", import.meta.url)).text();
    expect(transport).toContain("secureSocket?: () => SocketLike");
    expect(transport).toContain("secure.secureSocket!()");
    expect(transport.includes("return window.io();")).toBe(false);
  });

  it("Vite 代理目标来自服务端口，不写死 3107", async () => {
    const vite = await Bun.file(new URL("../vite.config.ts", import.meta.url)).text();
    expect(vite).toContain('process.env.SIGUO_DESKTOP_PORT || "3107"');
    expect(vite).toContain("ws: true");
  });
});
