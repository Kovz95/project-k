// Builds the alert engine for viz (docs/one-indicator-library-plan.md): stockalert/apps/engine_wasm compiled to
// WebAssembly, and Go's wasm_exec.js from the same toolchain (the two must match), into client/src/lib/engine/.
// Neither is committed. Usage: node scripts/build-engine.mjs
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const viz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const mod = path.resolve(viz, "../stockalert/apps/engine_wasm");
const out = path.join(viz, "client/src/lib/engine");

const t0 = Date.now();
execFileSync("go", ["build", "-trimpath", "-ldflags=-s -w", "-o", path.join(out, "engine.wasm"), "."], {
  cwd: mod,
  env: { ...process.env, GOOS: "js", GOARCH: "wasm" },
  stdio: "inherit",
});
const goroot = execFileSync("go", ["env", "GOROOT"], { cwd: mod, encoding: "utf8" }).trim();
const shim = [path.join(goroot, "lib/wasm/wasm_exec.js"), path.join(goroot, "misc/wasm/wasm_exec.js")].find((p) => fs.existsSync(p));
if (!shim) throw new Error(`no wasm_exec.js under ${goroot}`);
fs.copyFileSync(shim, path.join(out, "wasm_exec.js"));
const version = execFileSync("go", ["env", "GOVERSION"], { cwd: mod, encoding: "utf8" }).trim();
const mb = fs.statSync(path.join(out, "engine.wasm")).size / 2 ** 20;
console.log(`engine.wasm ${mb.toFixed(1)} MB (${version}) in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
