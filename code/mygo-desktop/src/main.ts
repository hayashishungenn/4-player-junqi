import { Desktop } from "./mygo";
import { mountApp } from "./app";
import { createLiveAdapter } from "./transport";

const root = document.querySelector<HTMLElement>("#app");
const footer = document.querySelector<HTMLElement>("#desktop-status");

if (footer) {
  try {
    const info = await Desktop.status();
    footer.textContent = `${info.state} · ${info.url} · pid=${info.pid || "-"}`;
  } catch (error) {
    footer.textContent = `状态读取失败：${String(error)}`;
  }
}

if (root) {
  try {
    const adapter = await createLiveAdapter();
    mountApp({
      root,
      adapter,
      stores: { localStorage: window.localStorage, sessionStorage: window.sessionStorage },
    });
  } catch (error) {
    root.replaceChildren();
    const heading = document.createElement("h1");
    heading.textContent = "前端初始化失败";
    const detail = document.createElement("p");
    detail.textContent = error instanceof Error ? error.message : String(error);
    root.append(heading, detail);
  }
}
