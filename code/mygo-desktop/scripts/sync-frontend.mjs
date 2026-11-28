// Mirror the Vite build into the embed directory used by the Go launcher.
// Generated files stay git-ignored; only the .gitignore inside the target is
// tracked, so a clean checkout still compiles before the frontend is built.
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");
const target = join(root, "internal", "desktopfrontend", "embedded");

if (!existsSync(join(dist, "index.html"))) {
  throw new Error("dist/index.html 不存在；请先运行 vite build");
}
mkdirSync(target, { recursive: true });
for (const name of readdirSync(target)) {
  if (name === ".gitignore") continue;
  rmSync(join(target, name), { recursive: true, force: true });
}
cpSync(dist, target, { recursive: true });
console.log(`[sync-frontend] ${dist} -> ${target}`);
