import { describe, expect, it } from "bun:test";
import { parseRoute, safeNext } from "./u04-model";

declare const Bun: { file(path: URL): { text(): Promise<string> } };

describe("CR-10 旧路由与桌面布局", () => {
  it("旧站点路由映射到桌面视图，房间码统一大写", () => {
    expect(parseRoute("/").name).toBe("home");
    expect(parseRoute("/index.html").name).toBe("home");
    expect(parseRoute("/contests.html").name).toBe("contests");
    expect(parseRoute("/settings.html").name).toBe("settings");
    expect(parseRoute("/login.html", "?next=/room/abc123").next).toBe("/room/abc123");
    expect(parseRoute("/room/abc123").code).toBe("ABC123");
    expect(parseRoute("/rules.html").name).toBe("unknown");
  });

  it("登录后跳转不接受外部地址、协议相对地址或反斜杠", () => {
    expect(safeNext("https://example.com")).toBe("/");
    expect(safeNext("//example.com")).toBe("/");
    expect(safeNext("/\\example.com")).toBe("/");
    expect(safeNext("/room/ABC123")).toBe("/room/ABC123");
  });

  it("赛事路由复用大厅数据而不是占位页", async () => {
    const app = await Bun.file(new URL("./app.ts", import.meta.url)).text();
    expect(app).toContain('renderHome("比赛"');
    expect(app).toContain('["home", "contests"].includes(routeFromLocation().name)');
    expect(app.includes("赛事列表与次级页面由 U09 接齐")).toBe(false);
  });

  it("小屏布局有独立断点，棋盘与曲线不横向溢出", async () => {
    const css = await Bun.file(new URL("./style.css", import.meta.url)).text();
    expect(css).toContain("@media (max-width: 480px)");
    expect(css).toContain(".game-board, .replay-board-svg { width: 100%; }");
  });
});
