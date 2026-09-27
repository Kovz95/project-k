import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "path";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "client", "src"),
      "@shared": path.resolve(import.meta.dirname, "shared"),
      "@assets": path.resolve(import.meta.dirname, "attached_assets"),
    },
  },
  root: path.resolve(import.meta.dirname, "client"),
  base: "./",
  build: {
    outDir: path.resolve(import.meta.dirname, "dist/public"),
    emptyOutDir: true,
  },
  // All app workers are spawned with { type: "module" }; ES output lets a
  // worker code-split (workers/pairRank.worker.ts lazy-imports the catalog
  // judges). The default "iife" format rejects any dynamic import() in a
  // worker at build time.
  worker: { format: "es" },
  server: {
    fs: {
      strict: true,
      deny: ["**/.*"],
    },
  },
});
