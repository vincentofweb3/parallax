import { fileURLToPath } from "node:url";

import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Relative base so the built site works from any path (GitHub Pages,
// IPFS, a sub-folder) without rewrites; routes use the URL hash.
export default defineConfig({
  base: "./",
  plugins: [react()],
  resolve: {
    // Use the client's TypeScript source directly, so the app never needs a
    // separate build of the package first and always matches it.
    alias: {
      "@parallax-oracle/client": fileURLToPath(new URL("../packages/parallax-js/src/index.ts", import.meta.url)),
    },
  },
  define: {
    global: "globalThis",
  },
  server: {
    port: 5173,
    fs: { allow: [".."] },
  },
  build: {
    target: "es2022",
    sourcemap: true,
    chunkSizeWarningLimit: 1500,
  },
});
