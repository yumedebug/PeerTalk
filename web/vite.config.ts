import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// GitHub Pages のプロジェクトページ (https://user.github.io/PeerTalk/) では
// ビルド時に VITE_BASE=/PeerTalk/ を指定します。
const base = process.env.VITE_BASE || "/";

export default defineConfig({
  base,
  plugins: [react()],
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
