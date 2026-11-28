import { defineConfig } from "mygo-cli";

// mygo dev waits for the Vite server, not for the isolated Node service.
// Keep its URL in sync with vite.config.ts. In dev set
// SIGUO_DESKTOP_SKIP_SERVICE=1 so only the Vite port is opened; the proxy
// target is read from SIGUO_DESKTOP_PORT by vite.config.ts.
const devPort = process.env.SIGUO_DESKTOP_DEV_PORT || "5173";
const devUrl = process.env.SIGUO_DESKTOP_DEV_URL || `http://127.0.0.1:${devPort}`;

export default defineConfig({
  name: "siguo-junqi-desktop",
  identifier: "com.bitbybit.siguo-junqi-desktop",
  version: "0.1.0",
  devUrl,
  devCommand: "bun run dev:web",
  buildCommand: "bun run build:web",
  frontendDist: "dist",
  bindings: "src/mygo.ts",
  out: "build",
});
