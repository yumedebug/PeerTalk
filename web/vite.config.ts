import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// GitHub Pages のプロジェクトページ (https://user.github.io/PeerTalk/) では
// ビルド時に VITE_BASE=/PeerTalk/ を指定します。
const base = process.env.VITE_BASE || "/";

/**
 * GitHub Pages は SPA のフォールバックを持たないため、ビルド後の
 * index.html を 404.html として複製します。これにより /PeerTalk/terms や
 * /PeerTalk/privacy へ直接アクセスしても React 側でルートを解決できます。
 */
function spaFallback() {
  return {
    name: "peertalk-spa-fallback",
    apply: "build" as const,
    async closeBundle() {
      const { copyFile, access } = await import("node:fs/promises");
      const { resolve } = await import("node:path");
      const dist = resolve(process.cwd(), "dist");
      const index = resolve(dist, "index.html");
      try {
        await access(index);
        await copyFile(index, resolve(dist, "404.html"));
      } catch {
        // index.html が無い場合は何もしない。
      }
    },
  };
}

export default defineConfig({
  base,
  plugins: [react(), spaFallback()],
  server: {
    port: 5173,
    proxy: {
      "/ws": { target: "http://localhost:8080", ws: true },
      "/api": { target: "http://localhost:8080" },
    },
  },
  build: {
    sourcemap: true,
  },
});
