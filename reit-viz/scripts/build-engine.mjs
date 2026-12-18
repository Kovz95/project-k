// Builds the alert engine for viz (docs/one-indicator-library-plan.md): stockalert/apps/engine_wasm compiled to
// WebAssembly, and Go's wasm_exec.js from the same toolchain (the two must match), into client/src/lib/engine/.
// Neither is committed. Usage: node scripts/build-engine.mjs (npm's predev and prebuild run it; CI sets up Go for it).
// Without Go it keeps the files there are, and warns: nothing imports the engine until Charts moves onto it (step 3),
// so a build without Go (reit-viz/Dockerfile) still works until then.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const viz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const mod = path.resolve(viz, "../stockalert/apps/engine_wasm");
const out = path.join(viz, "client/src/lib/engine");

let hasGo = true;
try {
  execFileSync("go", ["version"], { stdio: "ignore" });
} catch {
  hasGo = false;
}
if (!hasGo) {
  const have = ["engine.wasm", "wasm_exec.js"].every((f) => fs.existsSync(path.join(out, f)));
  console.warn(`build-engine: no Go here, so the engine isn't built${have ? " (the files from an earlier build are kept)" : ""}`);
  process.exit(0);
}

const t0 = Date.now();
execFileSync("go", ["build", "-trimpath", "-ldflags=-s -w", "-o", path.join(out, "engine.wasm"), "."], {
  cwd: mod,
  env: { ...process.env, GOOS: "js", GOARCH: "wasm" },
  stdio: "inherit",
});
const goroot = execFileSync("go", ["env", "GOROOT"], { cwd: mod, encoding: "utf8" }).trim();
const shim = [path.join(goroot, "lib/wasm/wasm_exec.js"), path.join(goroot, "misc/wasm/wasm_exec.js")].find((p) => fs.existsSync(p));
if (!shim) throw new Error(`no wasm_exec.js under ${goroot}`);
// A toolchain Go downloaded (GOTOOLCHAIN) lives in the read-only module cache, and a copy keeps its mode: made writable
// before and after, or the next build can't write over it.
const shimOut = path.join(out, "wasm_exec.js");
if (fs.existsSync(shimOut)) fs.chmodSync(shimOut, 0o644);
fs.copyFileSync(shim, shimOut);
fs.chmodSync(shimOut, 0o644);
const version = execFileSync("go", ["env", "GOVERSION"], { cwd: mod, encoding: "utf8" }).trim();
const mb = fs.statSync(path.join(out, "engine.wasm")).size / 2 ** 20;
console.log(`engine.wasm ${mb.toFixed(1)} MB (${version}) in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
