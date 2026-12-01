import { defineConfig } from "vite";

// Development uses one Vite port and proxies the isolated Node service.
// Both ports can be overridden without editing source; production always
// loads SIGUO_DESKTOP_URL (default: the service origin).
const servicePort = process.env.SIGUO_DESKTOP_PORT || "3107";
const devPort = Number(process.env.SIGUO_DESKTOP_DEV_PORT || "5173");
const target = `http://127.0.0.1:${servicePort}`;

export default defineConfig({
  server: {
    port: devPort,
    strictPort: true,
    watch: { ignored: ["**/.mygo/**", "**/build/**"] },
    proxy: {
      "/api": target,
      "/secure.js": target,
      "/secure-events.js": target,
      "/socket.io": { target, ws: true },
    },
  },
  build: {
    target: "es2022",
    minify: true,
    cssCodeSplit: true,
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("node_modules/mygo-runtime")) return "vendor";
          return undefined;
        },
      },
    },
  },
});
