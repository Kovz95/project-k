import { build as esbuild } from "esbuild";
import { build as viteBuild } from "vite";
import { rm, readFile, copyFile } from "fs/promises";
import { existsSync } from "fs";

// server deps to bundle to reduce openat(2) syscalls
// which helps cold start times
const allowlist = [
  "@google/generative-ai",
  "axios",
  "cors",
  "date-fns",
  "drizzle-orm",
  "drizzle-zod",
  "express",
  "express-rate-limit",
  "express-session",
  "jsonwebtoken",
  "memorystore",
  "multer",
  "nanoid",
  "nodemailer",
  "openai",
  "passport",
  "passport-local",
  "stripe",
  "uuid",
  "ws",
  "xlsx",
  "zod",
  "zod-validation-error",
];

async function buildAll() {
  await rm("dist", { recursive: true, force: true });

  console.log("building client...");
  await viteBuild();

  console.log("building server...");
  const pkg = JSON.parse(await readFile("package.json", "utf-8"));
  const allDeps = [
    ...Object.keys(pkg.dependencies || {}),
    ...Object.keys(pkg.devDependencies || {}),
  ];
  const externals = allDeps.filter((dep) => !allowlist.includes(dep));

  await esbuild({
    entryPoints: ["server/index.ts"],
    platform: "node",
    bundle: true,
    format: "cjs",
    outfile: "dist/index.cjs",
    define: {
      "process.env.NODE_ENV": '"production"',
    },
    minify: true,
    external: externals,
    logLevel: "info",
  });

  // Alert runner worker thread (server/alerts/worker.ts): runs the client's
  // own loaders + screen engines, so it is bundled whole as ESM (client libs
  // use import.meta); loaded by server/alerts/index.ts from next to index.cjs.
  console.log("building alerts worker...");
  await esbuild({
    entryPoints: ["server/alerts/worker.ts"],
    platform: "node",
    bundle: true,
    format: "esm",
    outfile: "dist/alertsWorker.mjs",
    define: {
      "process.env.NODE_ENV": '"production"',
      // Client libs may read Vite's import.meta.env; under Node it is undefined.
      "import.meta.env": '{"DEV":false,"PROD":true,"MODE":"production"}',
    },
    banner: { js: "import { createRequire as __cr } from 'module'; const require = __cr(import.meta.url);" },
    minify: true,
    logLevel: "info",
  });

  // Setups monthly-log worker thread (server/setupsLog/worker.ts): the client's Setups
  // engine, bundled whole the same way; loaded by server/setupsLog/index.ts.
  console.log("building setups-log worker...");
  await esbuild({
    entryPoints: ["server/setupsLog/worker.ts"],
    platform: "node",
    bundle: true,
    format: "esm",
    outfile: "dist/setupsLogWorker.mjs",
    define: {
      "process.env.NODE_ENV": '"production"',
      "import.meta.env": '{"DEV":false,"PROD":true,"MODE":"production"}',
    },
    banner: { js: "import { createRequire as __cr } from 'module'; const require = __cr(import.meta.url);" },
    minify: true,
    logLevel: "info",
  });

  // Weekly Ranks › Vs models nightly worker thread (server/vsModels/worker.ts): the client's
  // model code (lib/vsModelsCompute + the Rank Matrix models), bundled whole the same way.
  console.log("building vs-models worker...");
  await esbuild({
    entryPoints: ["server/vsModels/worker.ts"],
    platform: "node",
    bundle: true,
    format: "esm",
    outfile: "dist/vsModelsWorker.mjs",
    define: {
      "process.env.NODE_ENV": '"production"',
      "import.meta.env": '{"DEV":false,"PROD":true,"MODE":"production"}',
    },
    banner: { js: "import { createRequire as __cr } from 'module'; const require = __cr(import.meta.url);" },
    minify: true,
    logLevel: "info",
  });

  // Daily Ranks worker thread (server/dailyRanks/worker.ts): the client's ranking run
  // (lib/dailyRankRun + Pair Rank's kernel), bundled whole the same way.
  console.log("building daily-ranks worker...");
  await esbuild({
    entryPoints: ["server/dailyRanks/worker.ts"],
    platform: "node",
    bundle: true,
    format: "esm",
    outfile: "dist/dailyRanksWorker.mjs",
    define: {
      "process.env.NODE_ENV": '"production"',
      "import.meta.env": '{"DEV":false,"PROD":true,"MODE":"production"}',
    },
    banner: { js: "import { createRequire as __cr } from 'module'; const require = __cr(import.meta.url);" },
    minify: true,
    logLevel: "info",
  });

  // Direction Ranks worker thread (server/directionRanks/worker.ts): the client's scoring
  // (lib/directionRun), bundled whole the same way.
  console.log("building direction-ranks worker...");
  await esbuild({
    entryPoints: ["server/directionRanks/worker.ts"],
    platform: "node",
    bundle: true,
    format: "esm",
    outfile: "dist/directionRanksWorker.mjs",
    define: {
      "process.env.NODE_ENV": '"production"',
      "import.meta.env": '{"DEV":false,"PROD":true,"MODE":"production"}',
    },
    banner: { js: "import { createRequire as __cr } from 'module'; const require = __cr(import.meta.url);" },
    minify: true,
    logLevel: "info",
  });

  // "Chart says" worker thread (server/absDirection/worker.ts): lib/absDirection over every
  // name's prices from disk; loaded by server/absDirection/index.ts.
  console.log("building abs-direction worker...");
  await esbuild({
    entryPoints: ["server/absDirection/worker.ts"],
    platform: "node",
    bundle: true,
    format: "esm",
    outfile: "dist/absDirectionWorker.mjs",
    define: {
      "process.env.NODE_ENV": '"production"',
      "import.meta.env": '{"DEV":false,"PROD":true,"MODE":"production"}',
    },
    banner: { js: "import { createRequire as __cr } from 'module'; const require = __cr(import.meta.url);" },
    minify: true,
    logLevel: "info",
  });

  // The alert engine for the server's threads (server/engine.ts looks for dist/engine.wasm): Daily Ranks' worker starts
  // it when a list's judge reads one of the engine's own indicators (docs/one-indicator-library-plan.md step 3 part 3b).
  if (existsSync("client/src/lib/engine/engine.wasm")) await copyFile("client/src/lib/engine/engine.wasm", "dist/engine.wasm");
  else console.warn("no client/src/lib/engine/engine.wasm (scripts/build-engine.mjs): the server's threads can't start the engine");
}

buildAll().catch((err) => {
  console.error(err);
  process.exit(1);
});
