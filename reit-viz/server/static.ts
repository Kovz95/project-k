import express, { type Express } from "express";
import fs from "fs";
import path from "path";

export function serveStatic(app: Express, distPath = path.resolve(__dirname, "public")) {
  if (!fs.existsSync(distPath)) {
    throw new Error(
      `Could not find the build directory: ${distPath}, make sure to build the client first`,
    );
  }

  app.use(express.static(distPath, {
    setHeaders(res, filePath) {
      // Vite's build output under /assets is content-hashed (name-<hash>.js / .css): a file never
      // changes under its name, so browsers keep it for a year without re-asking. Everything else
      // (index.html, /data/*.json) revalidates every load, so a deploy is picked up at once.
      // It used to be max-age=0 for all, so every page load re-checked ~80 chunks with the server.
      res.setHeader("Cache-Control", /[\\/]assets[\\/]/.test(filePath) ? "public, max-age=31536000, immutable" : "no-cache");
    },
  }));

  // fall through to index.html if the file doesn't exist
  app.use("/{*path}", (_req, res) => {
    res.setHeader("Cache-Control", "no-cache");
    res.sendFile(path.resolve(distPath, "index.html"));
  });
}
