// Data modes (docs/data-source-modes-plan.md, verify plan Phase B): API-level
// end-to-end suite against a SCRATCH server. Builds a legacy (pre-modes) FactSet
// dataset from the synthetic fixtures, boots the real server on it, and checks
// migration, mode switching, upload isolation/refusal, the empty-mode route
// sweep, saved-item tagging and restart persistence. Never touches the repo's
// data/ or any production host.
//
// usage: node verify-data-modes.mjs [--port=5391] [--keep]
//   Needs python3 with openpyxl + python-calamine (the parser's own deps).
import fs from "fs";
import os from "os";
import path from "path";
import crypto from "crypto";
import { spawn, execFileSync } from "child_process";

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")));
const args = process.argv.slice(2);
const PORT = parseInt((args.find((a) => a.startsWith("--port=")) || "--port=5391").slice(7), 10);
const KEEP = args.includes("--keep");
const B = `http://localhost:${PORT}`;
const J = { "Content-Type": "application/json" };
const isWin = process.platform === "win32";

let pass = 0, fail = 0;
const failures = [];
function check(name, ok, detail = "") {
  if (ok) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; failures.push(`${name}${detail ? ` — ${detail}` : ""}`); console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ""}`); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── scratch layout ────────────────────────────────────────────────────────
const SCRATCH = path.join(os.tmpdir(), `reit-viz-modes-e2e-${Date.now()}`);
const DATA = path.join(SCRATCH, "data");
const FIX = path.join(SCRATCH, "fixtures");
fs.mkdirSync(FIX, { recursive: true });
fs.mkdirSync(DATA, { recursive: true });

function link(name) {
  const target = path.join(REPO, name), at = path.join(SCRATCH, name);
  if (isWin) execFileSync("cmd", ["/c", "mklink", "/J", at, target], { stdio: "ignore" });
  else fs.symlinkSync(target, at, "dir");
}
function unlink(name) {
  const at = path.join(SCRATCH, name);
  try { if (isWin) execFileSync("cmd", ["/c", "rmdir", at], { stdio: "ignore" }); else fs.unlinkSync(at); } catch { /* gone */ }
}
link("node_modules");
link("scripts");

function py(script, ...a) { execFileSync("python3", [path.join(REPO, "scripts", "test-fixtures", script), ...a], { stdio: "inherit" }); }
const WB_FS = path.join(FIX, "factset.xlsx"), WB_BBG = path.join(FIX, "bloomberg.xlsx"), WB_BLANK = path.join(FIX, "blank.xlsx");
py("make-factset-workbook.py", WB_FS);
py("make-bloomberg-workbook.py", WB_BBG);
py("make-blank-workbook.py", WB_BLANK);

// Legacy (pre-modes) FactSet dataset straight under data/, as prod had before e95b468.
execFileSync("python3", [path.join(REPO, "scripts", "parse-workbook.py"), WB_FS, DATA], { env: { ...process.env, DATA_SOURCE: "factset" }, stdio: ["ignore", "ignore", "inherit"] });
fs.writeFileSync(path.join(DATA, "excluded-tickers.json"), JSON.stringify({ workbook: ["AAA"] }));
fs.writeFileSync(path.join(DATA, "baskets.json"), "[]");

// ── server control ────────────────────────────────────────────────────────
let server = null, log = "";
async function startServer(extraEnv = {}) {
  log = "";
  server = spawn(isWin ? "npx.cmd" : "npx", ["tsx", "--tsconfig", path.join(REPO, "tsconfig.json"), path.join(REPO, "server", "index.ts")], {
    cwd: SCRATCH, shell: isWin,
    env: { ...process.env, NODE_ENV: "development", SKIP_CLIENT: "1", PORT: String(PORT), DB_PATH: path.join(SCRATCH, "data.db"), ...extraEnv },
    stdio: ["ignore", "pipe", "pipe"],
  });
  server.stdout.on("data", (d) => { log += d; });
  server.stderr.on("data", (d) => { log += d; });
  const t0 = Date.now();
  while (!/serving on port/.test(log)) {
    if (Date.now() - t0 > 90_000) throw new Error(`server did not start:\n${log.slice(-2000)}`);
    await sleep(300);
  }
}
async function stopServer() {
  if (!server) return;
  if (isWin) { try { execFileSync("taskkill", ["/F", "/T", "/PID", String(server.pid)], { stdio: "ignore" }); } catch { /* gone */ } }
  else server.kill("SIGKILL");
  server = null;
  await sleep(800);
}

// ── helpers ───────────────────────────────────────────────────────────────
const get = async (p) => { const r = await fetch(B + p); return { status: r.status, ct: r.headers.get("content-type") || "", body: await r.text() }; };
const getJ = async (p) => JSON.parse((await get(p)).body);
const post = async (p, body) => { const r = await fetch(B + p, { method: "POST", headers: J, body: JSON.stringify(body) }); return { status: r.status, json: await r.json().catch(() => null) }; };
const mode = async () => (await getJ("/api/data-mode")).active;
const switchTo = (m) => post("/api/data-mode", { mode: m });
const modeDir = (m) => path.join(DATA, "modes", m);

function dirHash(dir) {
  const h = crypto.createHash("sha1");
  const walk = (d) => {
    if (!fs.existsSync(d)) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (e.name === "audit") continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p); else { h.update(path.relative(dir, p)); h.update(fs.readFileSync(p)); }
    }
  };
  walk(dir);
  return h.digest("hex").slice(0, 12);
}
const hashes = () => ({ bloomberg: dirHash(modeDir("bloomberg")), factset: dirHash(modeDir("factset")) });

async function upload(file, mergeMode, dataMode, extra = {}) {
  const fd = new FormData();
  fd.append("mergeMode", mergeMode);
  if (dataMode) fd.append("dataMode", dataMode);
  for (const [k, v] of Object.entries(extra)) fd.append(k, v);
  fd.append("workbook", new Blob([fs.readFileSync(file)]), path.basename(file));
  const r = await fetch(`${B}/api/data/server-parse-async`, { method: "POST", body: fd });
  const { jobId } = await r.json();
  return waitJob(jobId);
}
async function waitJob(jobId) {
  for (let i = 0; i < 600; i++) {
    const j = await getJ(`/api/data/job/${jobId}`);
    if (j.status === "complete" || j.status === "error") return j;
    await sleep(500);
  }
  throw new Error(`job ${jobId} did not finish`);
}

// Every literal GET route in routes.ts without a path param, for the sweep.
function literalGetRoutes() {
  const src = fs.readFileSync(path.join(REPO, "server", "routes.ts"), "utf8");
  const out = new Set();
  for (const m of src.matchAll(/app\.get\(\s*"(\/api\/[^":*]+)"/g)) out.add(m[1]);
  return [...out];
}
const SWEEP_POSTS = [
  ["/api/batch-metrics", { metrics: ["close"], dateIdx: -1 }],
  ["/api/batch-trailing-multi", { metrics: ["close"], windows: [20] }],
  ["/api/batch-series", { metrics: ["close"] }],
  ["/api/batch-performance", {}],
  ["/api/liquidity/adv", { tickers: ["AAA"] }],
];
async function sweep(label) {
  let bad = 0;
  for (const p of literalGetRoutes()) {
    const r = await get(p);
    const html = /text\/html/.test(r.ct);
    if (r.status >= 500 || html) { bad++; console.log(`    ${label}: ${r.status}${html ? " HTML" : ""} GET ${p} ${r.body.slice(0, 80).replace(/\n/g, " ")}`); }
  }
  for (const [p, body] of SWEEP_POSTS) {
    const r = await post(p, body);
    if (r.status >= 500) { bad++; console.log(`    ${label}: ${r.status} POST ${p}`); }
  }
  return bad;
}

// ── run ───────────────────────────────────────────────────────────────────
let exitCode = 1;
try {
  console.log(`scratch: ${SCRATCH}`);
  await startServer();

  console.log("B1 migration");
  check("legacy FactSet layout moved into modes/factset", fs.existsSync(path.join(modeDir("factset"), "tickers.json")) && !fs.existsSync(path.join(DATA, "tickers.json")));
  check("active mode detected as factset", (await mode()) === "factset");
  const marker = path.join(modeDir("bloomberg"), "audit", "migrations.json");
  check("empty bloomberg mode has migrations marked not applicable", fs.existsSync(marker) && /not applicable/.test(fs.readFileSync(marker, "utf8")));
  check("boot log says what moved", /\[data-mode\] moved the existing dataset into data\/modes\/factset/.test(log));
  const st0 = await getJ("/api/data-mode");
  check("status lists both modes with counts", st0.modes.factset.tickers === 2 && st0.modes.bloomberg.tickers === 0);

  console.log("B2 switch + isolation");
  let h = hashes();
  check("400 on unknown mode", (await switchTo("x")).status === 400);
  check("switch to bloomberg", (await switchTo("bloomberg")).json?.active === "bloomberg");
  check("empty mode: /api/tickers is []", (await get("/api/tickers")).body === "[]");
  check("empty mode: /api/dates is []", (await get("/api/dates")).body === "[]");
  check("empty mode: /api/data/status 200", (await get("/api/data/status")).status === 200);
  check("exclusions are per mode (bloomberg empty)", (await getJ("/api/excluded-tickers/workbook")).tickers.length === 0);
  await post("/api/excluded-tickers/workbook/ZZZ", {});
  check("switch back to factset", (await switchTo("factset")).json?.active === "factset");
  check("factset exclusions intact", JSON.stringify((await getJ("/api/excluded-tickers/workbook")).tickers) === '["AAA"]');
  let h2 = hashes();
  check("factset data unchanged across switches", h.factset === h2.factset, `${h.factset} vs ${h2.factset}`);
  check("only bloomberg changed (its exclusion)", h.bloomberg !== h2.bloomberg);
  check("same-mode switch is a no-op", (await switchTo("factset")).json?.changed === false);
  check("empty-mode route sweep: no 500 / HTML", (await (async () => { await switchTo("bloomberg"); const n = await sweep("empty"); await switchTo("factset"); return n; })()) === 0);
  check("populated-mode route sweep: no 500 / HTML", (await sweep("populated")) === 0);

  console.log("B3 uploads");
  h = hashes();
  let j = await upload(WB_FS, "merge", "bloomberg");
  check("FactSet workbook into Bloomberg mode refused", j.status === "error" && /FactSet workbook/.test(j.error), j.error);
  j = await upload(WB_BBG, "merge", "factset");
  check("Bloomberg workbook into FactSet mode refused", j.status === "error" && /FactSet mode/.test(j.error), j.error);
  check("refusals wrote nothing", JSON.stringify(hashes()) === JSON.stringify(h));
  check("refusals did not switch", (await mode()) === "factset");
  j = await upload(WB_BLANK, "replace", "bloomberg");
  check("empty Replace refused", j.status === "error" && /Replace refused/.test(j.error), j.error);
  check("refused Replace did not switch", (await mode()) === "factset");
  j = await upload(WB_BBG, "replace", "bloomberg");
  check("Bloomberg replace from FactSet mode completes", j.status === "complete" && j.result?.tickers === 2, j.error);
  check("…and switched to bloomberg", (await mode()) === "bloomberg");
  h2 = hashes();
  check("…factset untouched", h.factset === h2.factset);
  check("…bloomberg tickers are BICS-classified", (await getJ("/api/tickers")).every((t) => t.classSource === "bloomberg-bics"));
  // merge-preview looks at the target mode without switching; apply switches
  const fd = new FormData(); fd.append("mergeMode", "merge-preview"); fd.append("dataMode", "factset"); fd.append("workbook", new Blob([fs.readFileSync(WB_FS)]), "factset.xlsx");
  const pv = await waitJob((await (await fetch(`${B}/api/data/server-parse-async`, { method: "POST", body: fd })).json()).jobId);
  check("merge-preview reports conflicts against the target mode", pv.mergePreview?.conflicts?.length === 2, JSON.stringify(pv.mergePreview));
  check("merge-preview did not switch", (await mode()) === "bloomberg");
  const ap = await post("/api/data/server-merge-apply", { tempPath: pv.mergePreview.tempPath, mergeMode: "merge", resolutions: "{}", workbookName: "factset.xlsx", fileSize: 1, dataMode: "factset" });
  check("merge-apply ok", ap.json?.ok === true, JSON.stringify(ap.json).slice(0, 100));
  check("merge-apply switched to factset", (await mode()) === "factset");
  // batch job, update-dates mode, into the other mode
  const cb = await post("/api/data/batch-job", { workbookNames: ["bloomberg.xlsx"], mergeMode: "update", dataMode: "bloomberg", batchTotal: 1 });
  const bfd = new FormData(); bfd.append("workbook", new Blob([fs.readFileSync(WB_BBG)]), "bloomberg.xlsx");
  await fetch(`${B}/api/data/batch-job/${cb.json.jobId}/file`, { method: "POST", body: bfd });
  const bj = await waitJob(cb.json.jobId);
  check("batch Update Dates into bloomberg ok", bj.status === "complete" && bj.batchResults?.[0]?.status === "ok", JSON.stringify(bj.batchResults));
  check("…switched to bloomberg", (await mode()) === "bloomberg");
  h = hashes();
  j = await upload(WB_BBG, "compare", "bloomberg");
  check("compare-only completes and writes nothing", j.status === "complete" && j.result?.compareOnly === true && hashes().bloomberg === h.bloomberg);
  // 409 while a job runs: fire an upload and switch immediately
  const rfd = new FormData(); rfd.append("mergeMode", "merge"); rfd.append("dataMode", "bloomberg"); rfd.append("workbook", new Blob([fs.readFileSync(WB_BBG)]), "bloomberg.xlsx");
  const racing = fetch(`${B}/api/data/server-parse-async`, { method: "POST", body: rfd }).then((r) => r.json());
  await sleep(150);
  const sw = await switchTo("factset");
  check("switch refused (409) while an upload runs", sw.status === 409, `got ${sw.status}`);
  await waitJob((await racing).jobId);

  console.log("B6 saved items (API)");
  await switchTo("bloomberg");
  const w1 = await post("/api/workspaces", { name: "W-bbg", state: { v: 1, tabs: {} } });
  await post("/api/workspaces", { name: "__autosave__", state: { v: 1, tabs: {} } });
  await switchTo("factset");
  const w2 = await post("/api/workspaces", { name: "W-fs", state: { v: 1, tabs: {} } });
  await post("/api/workspaces", { name: "__autosave__", state: { v: 1, tabs: {} } });
  let list = await getJ("/api/workspaces");
  check("workspaces tagged with their mode", w1.json.dataMode === "bloomberg" && w2.json.dataMode === "factset");
  check("only the active mode's __autosave__ is listed", list.filter((w) => w.name === "__autosave__").length === 1 && list.find((w) => w.name === "__autosave__").dataMode === "factset");
  await post(`/api/workspaces/${w1.json.id}/update`, { state: { v: 1, tabs: { x: 1 } } });
  list = await getJ("/api/workspaces");
  check("overwriting a workspace retags it to the active mode", list.find((w) => w.id === w1.json.id)?.dataMode === "factset");
  const bk = await post("/api/baskets", { id: "tb1", name: "TB", tickers: ["AAA"], createdAt: 1, updatedAt: 1, weighting: "equal", rebalance: "none", customWeights: {}, volLookback: 60 });
  check("basket tagged on create", bk.json?.basket?.dataMode === "factset");
  await switchTo("bloomberg");
  const bk2 = await post("/api/baskets", { id: "tb1", name: "TB2", tickers: ["AAA"], createdAt: 1, updatedAt: 2, weighting: "equal", rebalance: "none", customWeights: {}, volLookback: 60 });
  check("basket keeps its tag when edited in the other mode", bk2.json?.basket?.dataMode === "factset");
  const al = await post("/api/alerts", { name: "BBG alert", screenId: "ma-slope", route: "/ma-slope", spec: {} });
  check("alert tagged on create", al.json?.alert?.dataMode === "bloomberg");
  await switchTo("factset");
  const run = await post("/api/alerts/run", { ids: [al.json.alert.id] });
  check("running another mode's alert is refused with a message", run.json?.started === false && /Bloomberg data/.test(run.json?.message || ""), JSON.stringify(run.json).slice(0, 120));
  const v = await post("/api/chart-view-templates", { label: "V", metrics: ["close"] });
  const c = await post("/api/custom-charts", { name: "C", state: {} });
  check("view + custom chart tagged", v.json?.dataMode === "factset" && c.json?.dataMode === "factset");
  const cu = await post(`/api/custom-charts/${c.json.id}/update`, { state: { a: 1 } });
  check("custom-chart update answers with dataMode", cu.json?.dataMode === "factset");
  check("series-audit / source-health report the mode", (await getJ("/api/series-audit")).dataMode === "factset" && (await getJ("/api/source-health")).dataMode === "factset");

  console.log("B7 background hooks after a switch");
  await switchTo("bloomberg");
  // price extension for the INACTIVE mode: writes only its own state file
  {
    const before = hashes();
    const r = await post("/api/price-extension/run", { force: true, mode: "factset" });
    const after = hashes();
    check("price extension can run for the inactive mode", r.status === 200 && !!r.json?.state?.lastRun, JSON.stringify(r.json).slice(0, 120));
    check("…and leaves the active mode's files alone", before.bloomberg === after.bloomberg);
    check("…its state landed in the inactive mode's folder", fs.existsSync(path.join(modeDir("factset"), "price-extension.json")));
  }
  // auto-exclusion: ZZB's closes stop 20+ days before the axis end; if Yahoo also
  // reports it as unknown ("No data found"), the run hides it in this mode only.
  {
    const r = await post("/api/price-extension/run", { force: true, mode: "bloomberg" });
    const why = r.json?.state?.skipped?.ZZB ?? "";
    const excl = (await getJ("/api/excluded-tickers/workbook")).tickers;
    if (/no data found|delisted/i.test(why)) {
      check("delisted + stale name auto-excluded in its mode", excl.includes("ZZB") && !!r.json?.state?.autoExcluded?.ZZB, JSON.stringify(r.json?.state?.autoExcluded));
      await switchTo("factset");
      check("…not in the other mode's exclusions", !(await getJ("/api/excluded-tickers/workbook")).tickers.includes("ZZB"));
      await switchTo("bloomberg");
    } else {
      check(`auto-exclusion not triggered without a Yahoo 'no data' answer (Yahoo said: ${why.slice(0, 50)})`, !excl.includes("ZZB"));
    }
  }
  await sleep(1500);
  const pw = await getJ("/api/prewarm-status");
  check("prewarm re-armed after the switch", pw.pending === true || pw.running === true || !!pw.lastRun, JSON.stringify(pw).slice(0, 100));
  check("switch log line present", /\[data-mode\] factset → bloomberg/.test(log));

  console.log("B8 restart persistence");
  await stopServer();
  await startServer();
  check("mode persists across restart", (await mode()) === "bloomberg");
  check("second boot moves nothing", !/moved the existing dataset/.test(log));
  check("bloomberg data intact after restart", (await getJ("/api/tickers")).length === 2);

  exitCode = fail ? 1 : 0;
} catch (e) {
  console.error("SUITE ERROR:", e?.stack || e);
  console.error(log.slice(-3000));
} finally {
  await stopServer();
  unlink("node_modules");
  unlink("scripts");
  if (!KEEP) { try { fs.rmSync(SCRATCH, { recursive: true, force: true }); } catch { /* locked */ } }
  else console.log(`kept: ${SCRATCH}`);
}
console.log(`\n${pass} passed, ${fail} failed`);
for (const f of failures) console.log(`  - ${f}`);
process.exit(exitCode);
