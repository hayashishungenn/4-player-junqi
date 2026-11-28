import { NodeAdapter, createBrowserTransport, type SocketLike } from "./adapters/node";

declare global {
  interface Window {
    io?: () => SocketLike;
    secureFetch?: unknown;
  }
}

function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${src}"]`);
    if (existing?.dataset.loaded === "1") return resolve();
    const script = existing ?? document.createElement("script");
    script.src = src;
    script.addEventListener("load", () => {
      script.dataset.loaded = "1";
      resolve();
    }, { once: true });
    script.addEventListener("error", () => reject(new Error(`无法加载 ${src}`)), { once: true });
    if (!existing) document.head.append(script);
  });
}

/** Production: same-origin Node service. Dev: Vite proxies /api, /secure.js and /socket.io to 3107. */
export async function createLiveAdapter(): Promise<NodeAdapter> {
  if (typeof window.io !== "function") await loadScript("/socket.io/socket.io.js");
  const secureModule = "/secure.js";
  const secure = await import(/* @vite-ignore */ secureModule) as {
    secureFetch: unknown;
    secureSocket?: () => SocketLike;
  };
  NodeAdapter.assertSecureFetchInstalled(secure.secureFetch);
  if (typeof secure.secureSocket !== "function") {
    throw new Error("secure.js 未提供加密 Socket.IO 入口");
  }
  // The service rejects plain Socket.IO handshakes ("需要加密连接"). Create
  // the socket through secure.js so the handshake carries the sealed proof.
  return new NodeAdapter(createBrowserTransport(() => {
    if (typeof window.io !== "function") throw new Error("Socket.IO 客户端未就绪");
    return secure.secureSocket!();
  }));
}
