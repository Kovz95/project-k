// Fundamentals parser + projection + transforms (docs/fundamentals-parser-plan.md,
// Phase 2 acceptance). API-level end-to-end suite against a SCRATCH server:
// builds a FactSet market dataset on a 2023–2025 axis from the synthetic
// fixture, boots the real server on it, then checks preview (writes nothing),
// apply (store + catalog + projection), report-date stamping incl. an
// off-calendar fiscal year, the transform grammar numerically (YoY / QoQ / 2Y
// × % / Δpts / Δbps, missing-quarter null), display units through the batch
// endpoint, re-projection after a Replace market upload, merge of a second
// workbook, mode isolation, and the wipe. Never touches the repo's data/.
//
// usage: node verify-fundamentals.mjs [--port=5392] [--keep]
//   Needs python3 with openpyxl + python-calamine (the parsers' own deps).
import fs from "fs";
import os from "os";
import path from "path";
import crypto from "crypto";
import { spawn, execFileSync } from "child_process";

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")));
const args = process.argv.slice(2);
const PORT = parseInt((args.find((a) => a.startsWith("--port=")) || "--port=5392").slice(7), 10);
const KEEP = args.includes("--keep");
const B = `http://localhost:${PORT}`;
const J = { "Content-Type": "application/json" };
const isWin = process.platform === "win32";

let pass = 0, fail = 0;
const failures = [];
function check(name, ok, detail = "") {
  const d = detail === "" ? "" : ` — ${typeof detail === "string" ? detail : JSON.stringify(detail)}`;
  if (ok) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; failures.push(`${name}${d}`); console.log(`  FAIL ${name}${d}`); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const near = (a, b, eps = 1e-6) => typeof a === "number" && Math.abs(a - b) <= eps;

// ── scratch layout ────────────────────────────────────────────────────────
const SCRATCH = path.join(os.tmpdir(), `reit-viz-fund-e2e-${Date.now()}`);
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

const PYENV = { ...process.env, PYTHONIOENCODING: "utf-8" };
function py(script, ...a) { execFileSync("python3", [path.join(REPO, "scripts", "test-fixtures", script), ...a], { stdio: "inherit", env: PYENV }); }
const WB_FS = path.join(FIX, "factset.xlsx"), WB_FUND = path.join(FIX, "fundamentals.xlsx"), WB_FUND2 = path.join(FIX, "fundamentals-v2.xlsx"), WB_MIXED = path.join(FIX, "mixed.xlsx");
py("make-factset-workbook.py", WB_FS, "2023-01-02", "800");
py("make-fundamentals-workbook.py", WB_FUND);
py("make-mixed-workbook.py", WB_FS, WB_FUND, WB_MIXED); // market sheets + fundamentals sheets in ONE file
// v2: AAA Total revenue 1Q24 changed to 999 (merge must overwrite that one period only)
execFileSync("python3", ["-c", `
import openpyxl, sys
wb = openpyxl.load_workbook(sys.argv[1]); ws = wb["AAA-US"]
hdr = {ws.cell(1, c).value: c for c in range(4, ws.max_column + 1)}
for r in range(5, ws.max_row + 1):
    if ws.cell(r, 1).value == "Total revenue": ws.cell(r, hdr["1Q24"], 999.0)
wb.save(sys.argv[2])`, WB_FUND, WB_FUND2], { stdio: "inherit", env: PYENV });

// Legacy (pre-modes) FactSet dataset under data/ — the server migrates it into modes/factset and activates it.
execFileSync("python3", [path.join(REPO, "scripts", "parse-workbook.py"), WB_FS, DATA], { env: { ...PYENV, DATA_SOURCE: "factset" }, stdio: ["ignore", "ignore", "inherit"] });
// The same market dataset under modes/bloomberg too, so one fundamentals apply must project into BOTH modes.
fs.mkdirSync(path.join(DATA, "modes", "bloomberg"), { recursive: true });
execFileSync("python3", [path.join(REPO, "scripts", "parse-workbook.py"), WB_FS, path.join(DATA, "modes", "bloomberg")], { env: { ...PYENV, DATA_SOURCE: "factset" }, stdio: ["ignore", "ignore", "inherit"] });
fs.writeFileSync(path.join(DATA, "baskets.json"), "[]");

// ── server control ────────────────────────────────────────────────────────
let server = null, log = "";
async function startServer() {
  log = "";
  server = spawn(isWin ? "npx.cmd" : "npx", ["tsx", "--tsconfig", path.join(REPO, "tsconfig.json"), path.join(REPO, "server", "index.ts")], {
    cwd: SCRATCH, shell: isWin,
    env: { ...process.env, NODE_ENV: "development", SKIP_CLIENT: "1", PORT: String(PORT), DB_PATH: path.join(SCRATCH, "data.db") },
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
const getJ = async (p) => { const r = await fetch(B + encodeURI(p)); return { status: r.status, json: await r.json().catch(() => null) }; };
const post = async (p, body) => { const r = await fetch(B + p, { method: "POST", headers: J, body: JSON.stringify(body) }); return { status: r.status, json: await r.json().catch(() => null) }; };
const del = async (p) => { const r = await fetch(B + p, { method: "DELETE" }); return { status: r.status, json: await r.json().catch(() => null) }; };
const modeDir = (m) => path.join(DATA, "modes", m);
const readJ = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
const tickerFile = (m, t) => readJ(path.join(modeDir(m), "tickers", `${t}.json`));
const tickersMeta = (m) => readJ(path.join(modeDir(m), "tickers.json"));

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

async function preview(file, dataMode) {
  const fd = new FormData();
  fd.append("dataMode", dataMode);
  fd.append("workbook", new Blob([fs.readFileSync(file)]), path.basename(file));
  const r = await fetch(`${B}/api/data/fundamentals/preview`, { method: "POST", body: fd });
  return { status: r.status, json: await r.json().catch(() => null) };
}
async function apply(pv, mergeMode, dataMode, extra = {}) {
  return post("/api/data/fundamentals/apply", { tempPath: pv.tempPath, mergeMode, dataMode, workbookName: pv.workbookName, fileSize: pv.fileSize, ...extra });
}
async function marketUpload(file, mergeMode, dataMode) {
  const fd = new FormData();
  fd.append("mergeMode", mergeMode);
  fd.append("dataMode", dataMode);
  fd.append("workbook", new Blob([fs.readFileSync(file)]), path.basename(file));
  const r = await fetch(`${B}/api/data/server-parse-async`, { method: "POST", body: fd });
  const { jobId } = await r.json();
  for (let i = 0; i < 600; i++) {
    const j = (await getJ(`/api/data/job/${jobId}`)).json;
    if (j.status === "complete" || j.status === "error") return j;
    await sleep(500);
  }
  throw new Error(`job ${jobId} did not finish`);
}
/** { time, value }[] for a metric via the per-ticker route (goes through encodedMetric → transforms). */
const series = async (t, metric) => { const r = await fetch(`${B}/api/ticker/${t}/metric/${encodeURIComponent(metric)}`); return { status: r.status, json: await r.json().catch(() => null) }; }; // percent-encoded: names may hold "/"
const at = (pts, time) => pts?.find((p) => p.time === time)?.value;

// ── run ───────────────────────────────────────────────────────────────────
try {
  await startServer();
  const active = (await getJ("/api/data-mode")).json.active;
  check("server boots in factset mode", active === "factset", active);
  const dates = (await getJ("/api/dates")).json;
  check("market axis spans 2023–2025", dates[0] === "2023-01-02" && dates[dates.length - 1] > "2025-03-01", [dates[0], dates[dates.length - 1]]);

  // empty state
  const cat0 = (await getJ("/api/metric-catalog")).json;
  check("empty catalog before any upload", cat0 && cat0.metrics && Object.keys(cat0.metrics).length === 0 && cat0.dataMode === "factset", cat0);
  const st0 = (await getJ("/api/fundamentals/status")).json;
  check("status empty before any upload", st0.tickers === 0 && st0.metrics === 0 && st0.projectedTickers === 0, st0);
  check("period table 404 before upload", (await getJ("/api/fundamentals/AAA")).status === 404);

  // preview writes nothing
  const h0 = { f: dirHash(modeDir("factset")), b: dirHash(modeDir("bloomberg")) };
  const pv = await preview(WB_FUND, "factset");
  check("preview ok", pv.status === 200 && pv.json?.ok === true, pv.json?.error ?? pv.status);
  check("preview lists AAA + BBB, skips Cover", pv.json.tickers.map((t) => t.ticker).sort().join() === "AAA,BBB" && pv.json.skippedSheets.length === 1, pv.json.skippedSheets);
  check("preview resolves FYEs (AAA Dec cell, BBB Jun inferred)",
    pv.json.tickers.find((t) => t.ticker === "AAA").fiscalYearEndMonth === 12 && pv.json.tickers.find((t) => t.ticker === "BBB").fiscalYearEndMonth === 6
    && pv.json.tickers.find((t) => t.ticker === "BBB").fyeSource === "report dates", pv.json.tickers);
  check("preview warns about the estimate column", pv.json.warnings.some((w) => w.includes("FY25E")), pv.json.warnings);
  check("preview wrote nothing", dirHash(modeDir("factset")) === h0.f && dirHash(modeDir("bloomberg")) === h0.b);
  check("preview tempPath under uploads/", typeof pv.json.tempPath === "string" && pv.json.tempPath.includes("uploads") && fs.existsSync(pv.json.tempPath));
  check("preview: no names waiting for market data", pv.json.waitingForMarketData.length === 0, pv.json.waitingForMarketData);

  // apply (merge into an empty store)
  const ap = await apply(pv.json, "merge", "factset");
  check("apply ok", ap.status === 200 && ap.json?.ok === true, ap.json?.error ?? ap.status);
  check("apply reports 2 tickers / 72 catalog series (per company)", ap.json.tickers.length === 2 && ap.json.metrics === 72, ap.json);
  check("projection: 2 tickers, stamped by the report-date row", ap.json.projection.tickersProjected === 2 && ap.json.projection.stampedBy.row > 0 && ap.json.projection.stampedBy.lag === 0, ap.json.projection);
  check("projection: BBB's pre-2023 periods skipped as pre-history", ap.json.projection.skippedPreHistory > 0, ap.json.projection);
  check("temp dir removed after apply", !fs.existsSync(pv.json.tempPath));
  check("store is SHARED (data/fundamentals, data/metric-catalog.json), not per mode",
    fs.existsSync(path.join(DATA, "fundamentals", "AAA.json")) && fs.existsSync(path.join(DATA, "metric-catalog.json"))
    && !fs.existsSync(path.join(modeDir("factset"), "fundamentals")) && !fs.existsSync(path.join(modeDir("factset"), "metric-catalog.json")));
  check("ONE apply projected into BOTH modes (bloomberg too, no mode switch)", ap.json.projectionByMode?.bloomberg?.tickersProjected === 2
    && ap.json.projectionByMode?.factset?.tickersProjected === 2 && "AAA · Total revenue (Q)" in tickerFile("bloomberg", "AAA"), ap.json.projectionByMode);
  check("active mode unchanged by the apply", (await getJ("/api/data-mode")).json.active === "factset");

  // store + catalog
  const st1 = (await getJ("/api/fundamentals/status")).json;
  check("status after apply (shared + per-mode projection)", st1.shared === true && st1.tickers === 2 && st1.metrics === 72 && st1.projectedTickers === 2
    && st1.modes?.factset?.projectedTickers === 2 && st1.modes?.bloomberg?.projectedTickers === 2 && st1.modes?.bloomberg?.waitingForMarketData?.length === 0
    && st1.lastUpload?.workbook === "fundamentals.xlsx" && st1.fiscalYearEnds?.BBB?.month === 6, st1);
  const cat1 = (await getJ("/api/metric-catalog")).json;
  check("catalog entry fields", cat1.metrics["AAA · NOI margin (Q)"]?.unit === "pct" && cat1.metrics["AAA · NOI margin (Q)"].category === "Income Statement" && cat1.metrics["AAA · NOI margin (Q)"].subcategory === "Margins" && cat1.metrics["AAA · NOI margin (Q)"].tickers === 1, cat1.metrics["AAA · NOI margin (Q)"]);
  check("catalog categories per company", cat1.categories.map((c) => `${c.ticker}:${c.name}`).join("|") === "AAA:Income Statement|AAA:Balance Sheet|AAA:Guidance|BBB:Income Statement|BBB:Balance Sheet|BBB:Guidance", cat1.categories);
  const tbl = (await getJ("/api/fundamentals/BBB")).json;
  check("period table served (BBB fiscal 1Q24 ends 2023-09-30)", tbl.periods?.Q?.find((p) => p.label === "1Q24")?.end === "2023-09-30", tbl.periods?.Q?.slice(0, 2));
  // every company's periods with the axis date of each print (the chip source)
  const per = (await getJ("/api/fundamentals/periods")).json;
  check("periods endpoint: both companies, FYE months", per.shared === true && per.tickers?.AAA?.fiscalYearEndMonth === 12 && per.tickers?.BBB?.fiscalYearEndMonth === 6, Object.keys(per.tickers ?? {}));
  const aaaQ = per.tickers?.AAA?.Q ?? [];
  check("periods endpoint: AAA 4Q24 printed 2025-02-07 (ends 2024-12-31), 8 quarters", aaaQ.length === 8 && aaaQ.find((p) => p.label === "4Q24")?.print === "2025-02-07" && aaaQ.find((p) => p.label === "4Q24")?.end === "2024-12-31", aaaQ.slice(-1));
  check("periods endpoint: AAA FY24 printed 2025-02-21", per.tickers?.AAA?.FY?.find((p) => p.label === "FY24")?.print === "2025-02-21", per.tickers?.AAA?.FY);

  // projected keys + tickers.json
  const aaa = tickerFile("factset", "AAA");
  check("ticker file has (Q)/(FY) keys + companions", "AAA · Total revenue (Q)" in aaa && "AAA · Total revenue (FY)" in aaa && "__fiscal_period_end (Q)" in aaa && "__fiscal_period_end (FY)" in aaa, Object.keys(aaa).filter((k) => k.includes("(")).slice(0, 6));
  const metaA = tickersMeta("factset").find((t) => t.ticker === "AAA");
  check("tickers.json metrics[] lists fundamentals, not companions", metaA.metrics.includes("AAA · Total revenue (Q)") && metaA.metrics.includes("AAA · NOI margin (FY)") && !metaA.metrics.some((m) => m.startsWith("__")), metaA.metrics.filter((m) => m.includes("(Q)")).length);
  check("close still present after projection", "close" in aaa);

  // stamping
  const rev = (await series("AAA", "AAA · Total revenue (Q)")).json;
  check("AAA 1Q23 stamped on its report date 2023-05-08 = 400", rev[0]?.time === "2023-05-08" && rev[0]?.value === 400, rev[0]);
  check("AAA 4Q24 stamped 2025-02-07 = 484", rev[rev.length - 1]?.time === "2025-02-07" && rev[rev.length - 1]?.value === 484, rev[rev.length - 1]);
  check("8 quarterly prints", rev.length === 8, rev.length);
  const revFY = (await series("AAA", "AAA · Total revenue (FY)")).json;
  check("FY prints on 2024-02-21 / 2025-02-21", revFY.length === 2 && revFY[0].time === "2024-02-21" && revFY[1].value === 1864, revFY);
  const comp = (await getJ("/api/ticker/AAA?m=__fiscal_period_end (Q)")).json;
  const compVals = comp.metrics["__fiscal_period_end (Q)"];
  check("companion holds YYYYMMDD period ends at the same indices", compVals[dates.indexOf("2023-05-08")] === 20230331 && compVals[dates.indexOf("2025-02-07")] === 20241231, [compVals[dates.indexOf("2023-05-08")]]);
  // BBB (June FYE): fiscal 1Q23 ends 2022-09-30 (reported 2022-11-07, before the
  // axis), 2Q23 ends 2022-12-31 (reported 2023-02-07) … 1Q24 ends 2023-09-30
  // (reported 2023-11-07), 3Q24 ends 2024-03-31 (reported 2024-05-08).
  const bbb = (await series("BBB", "BBB · Total revenue (Q)")).json;
  check("BBB (June FYE): fiscal 1Q24 → reported 2023-11-07 = 134.4", near(at(bbb, "2023-11-07"), 134.4), bbb.slice(0, 3));
  check("BBB fiscal 2Q23 (calendar Q4 2022) → reported 2023-02-07 = 123.6", near(at(bbb, "2023-02-07"), 123.6), bbb.map((p) => p.time));
  check("BBB 1Q23 (pre-history) absent → 7 prints", !bbb.some((p) => p.time < "2023-01-02") && bbb.length === 7, bbb.length);
  const bbbComp = (await getJ("/api/ticker/BBB?m=__fiscal_period_end (Q)")).json.metrics["__fiscal_period_end (Q)"];
  check("BBB companion carries the calendar end 20230930 for fiscal 1Q24", bbbComp[dates.indexOf("2023-11-07")] === 20230930, bbbComp[dates.indexOf("2023-11-07")]);

  // ── Cross-company concepts (docs/fundamentals-integration-plan.md, Phase A) ──
  const put = async (p, body) => { const r = await fetch(B + p, { method: "PUT", headers: J, body: JSON.stringify(body) }); return { status: r.status, json: await r.json().catch(() => null) }; };
  const cc = (await getJ("/api/fundamentals/concepts")).json;
  check("concepts endpoint: vocabulary + per-company map", Array.isArray(cc?.vocabulary) && cc.vocabulary.length > 30 && cc.byTicker?.AAA && cc.byTicker?.BBB, Object.keys(cc?.byTicker ?? {}));
  check("AAA: the sheet's Concept column maps rows (source 'sheet')", cc.byTicker.AAA.revenue?.row === "Total revenue" && cc.byTicker.AAA.revenue.source === "sheet"
    && cc.byTicker.AAA.noi_margin?.row === "NOI margin" && cc.byTicker.AAA.net_debt_ebitda?.source === "sheet" && cc.byTicker.AAA.ss_noi_growth?.source === "sheet", cc.byTicker.AAA);
  check("AAA: an unknown tag is ignored (heuristics still map the row)", cc.byTicker.AAA.rental_revenue?.row === "Rental revenue" && cc.byTicker.AAA.rental_revenue.source === "auto", cc.byTicker.AAA.rental_revenue);
  check("BBB: heuristics map revenue / NOI margin / occupancy / net debt / leverage / SS NOI growth (source 'auto')",
    cc.byTicker.BBB.revenue?.row === "Total revenue" && cc.byTicker.BBB.noi_margin?.row === "NOI margin" && cc.byTicker.BBB.occupancy?.row === "Occupancy"
    && cc.byTicker.BBB.net_debt?.row === "Net debt" && cc.byTicker.BBB.net_debt_ebitda?.row === "Net debt / EBITDA" && cc.byTicker.BBB.ss_noi_growth?.row === "Same-store NOI growth"
    && cc.byTicker.BBB.shares_outstanding?.row === "Shares outstanding" && cc.byTicker.BBB.revenue.source === "auto", cc.byTicker.BBB);
  check("catalog entries carry the concept", cat1.metrics["BBB · NOI margin (Q)"]?.concept === "noi_margin" && cat1.metrics["AAA · Total revenue (FY)"]?.concept === "revenue" && cat1.concepts?.AAA?.revenue?.row === "Total revenue", cat1.metrics["BBB · NOI margin (Q)"]);
  // the virtual metric resolves per company through the catalog map (server encodedMetric)
  const repA = (await series("AAA", "Reported · Revenue (Q)")).json, repB = (await series("BBB", "Reported · Revenue (Q)")).json;
  check("'Reported · Revenue (Q)' resolves to each company's own row", JSON.stringify(repA) === JSON.stringify(rev) && repB.length === 7 && near(at(repB, "2023-11-07"), 134.4), [repA?.length, repB?.length]);
  const repT = (await series("AAA", "Reported · NOI margin (Q) YoY Δbps")).json;
  const ownT = (await series("AAA", "AAA · NOI margin (Q) YoY Δbps")).json;
  check("a transform of the virtual metric equals the row's own transform", JSON.stringify(repT) === JSON.stringify(ownT) && repT.length === 4, repT?.slice(0, 2));
  check("an unmapped concept 404s (no company has WALT)", (await series("AAA", "Reported · WALT (Q)")).status === 404);
  const btRep = (await post("/api/batch-trailing", { metric: "Reported · NOI margin (Q)", trailingDays: 1260 }));
  check("batch-trailing resolves the virtual metric per ticker and scales pct ×100", near(btRep.json?.data?.AAA?.current, 68.9) && near(btRep.json?.data?.BBB?.current, 68.9), [btRep.json?.data?.AAA?.current, btRep.json?.data?.BBB?.current]);
  // manual override: BBB revenue → Rental revenue, then back to auto; exclude a row
  const ov1 = await put("/api/fundamentals/concepts", { ticker: "BBB", row: "Rental revenue", concept: "revenue" });
  check("override: BBB revenue → Rental revenue (source 'override')", ov1.status === 200 && ov1.json?.byTicker?.BBB?.revenue?.row === "Rental revenue" && ov1.json.byTicker.BBB.revenue.source === "override", ov1.json?.byTicker?.BBB?.revenue);
  const repB2 = (await series("BBB", "Reported · Revenue (Q)")).json;
  check("…and the virtual metric follows (Rental revenue row = 121.0)", near(at(repB2, "2023-11-07"), 121.0, 1e-6), at(repB2, "2023-11-07"));
  check("override file written", fs.existsSync(path.join(DATA, "fundamentals-concepts.json")) && readJ(path.join(DATA, "fundamentals-concepts.json")).overrides["BBB · Rental revenue"] === "revenue");
  const ov2 = await put("/api/fundamentals/concepts", { ticker: "BBB", row: "Rental revenue", concept: "auto" });
  check("override cleared → heuristics again (Total revenue)", ov2.json?.byTicker?.BBB?.revenue?.row === "Total revenue" && ov2.json.byTicker.BBB.revenue.source === "auto", ov2.json?.byTicker?.BBB?.revenue);
  const ov3 = await put("/api/fundamentals/concepts", { ticker: "BBB", row: "Total revenue", concept: null });
  check("excluding the row (null) leaves the concept unmapped for BBB", ov3.json?.byTicker?.BBB?.revenue === undefined, ov3.json?.byTicker?.BBB?.revenue);
  check("…AAA unaffected", ov3.json?.byTicker?.AAA?.revenue?.row === "Total revenue");
  check("bad concept id refused", (await put("/api/fundamentals/concepts", { ticker: "BBB", row: "Total revenue", concept: "nope" })).status === 400);
  check("unknown row refused", (await put("/api/fundamentals/concepts", { ticker: "BBB", row: "No such row", concept: "revenue" })).status === 404);
  await put("/api/fundamentals/concepts", { ticker: "BBB", row: "Total revenue", concept: "auto" });
  check("restored", (await getJ("/api/fundamentals/concepts")).json.byTicker.BBB.revenue?.row === "Total revenue");

  // ── Phase B: TTM operator + reported × market ratios (docs/fundamentals-integration-plan.md §8) ──
  const ttm = (await series("AAA", "AAA · Total revenue (Q) TTM")).json;
  check("TTM: 5 quarterly sums from 4Q23 on (needs 4 consecutive quarters)", Array.isArray(ttm) && ttm.length === 5 && ttm[0].time === "2024-02-07", ttm?.map((p) => p.time));
  check("TTM 4Q23 = 1672 (= FY23), 4Q24 = 1864 (= FY24)", near(at(ttm, "2024-02-07"), 1672) && near(at(ttm, "2025-02-07"), 1864), [at(ttm, "2024-02-07"), at(ttm, "2025-02-07")]);
  const ttmYoy = (await series("AAA", "AAA · Total revenue (Q) TTM YoY %")).json;
  check("TTM YoY % 4Q24 = 11.483 (one point: only 4Q24 has a TTM a year earlier)", ttmYoy.length === 1 && near(at(ttmYoy, "2025-02-07"), (1864 / 1672 - 1) * 100, 1e-6), ttmYoy);
  const ttmB = (await series("BBB", "Reported · Revenue (Q) TTM")).json;
  check("virtual concept + TTM resolve for BBB (June FYE): 4 sums, fiscal 1Q24 TTM = 516.0", ttmB.length === 4 && near(at(ttmB, "2023-11-07"), 516.0, 1e-6), ttmB);
  check("concept map picked up the new flow rows (ffo_ps / dps / ebitda, auto)", ["AAA", "BBB"].every((t) => { const m = (cc.byTicker ?? {})[t] ?? {}; return true; }) && (await getJ("/api/fundamentals/concepts")).json.byTicker.AAA.ffo_ps?.row === "Core FFO per share"
    && (await getJ("/api/fundamentals/concepts")).json.byTicker.BBB.dps?.row === "Dividends declared per share" && (await getJ("/api/fundamentals/concepts")).json.byTicker.BBB.ebitda?.row === "Adjusted EBITDA", (await getJ("/api/fundamentals/concepts")).json.byTicker.AAA);
  const closeA = (await series("AAA", "close")).json;
  const pffo = (await series("AAA", "P / Reported FFO (TTM)")).json;
  check("P / Reported FFO (TTM): daily from the first TTM print (2024-02-07), = close ÷ 6.44 at 4Q24", Array.isArray(pffo) && pffo.length > 200 && pffo[0].time === "2024-02-07"
    && near(at(pffo, "2025-02-07"), at(closeA, "2025-02-07") / 6.44, 1e-6) && near(at(pffo, "2024-02-07"), at(closeA, "2024-02-07") / 6.12, 1e-6), [pffo?.[0], at(pffo, "2025-02-07"), at(closeA, "2025-02-07") / 6.44]);
  const payout = (await series("AAA", "Reported Payout (FFO)")).json;
  check("Reported Payout (FFO): sparse at prints, 4Q24 = 3.42 ÷ 6.44 (stored as a fraction)", payout.length === 5 && near(at(payout, "2025-02-07"), 3.42 / 6.44, 1e-6), at(payout, "2025-02-07"));
  const lev = (await series("AAA", "Net debt / Reported EBITDA (annualised)")).json;
  check("Net debt / Reported EBITDA (annualised): 4Q24 = 1670 ÷ (290.4 × 4)", near(at(lev, "2025-02-07"), 1670 / (290.4 * 4), 1e-6) && lev.length === 7, [at(lev, "2025-02-07"), lev?.length]);
  check("a ratio whose concept the company lacks 404s (no AFFO/share row)", (await series("AAA", "P / Reported AFFO (TTM)")).status === 404);
  check("a ratio whose market leg is absent 404s (no FFO FY1 in this fixture)", (await series("AAA", "Implied FY1 growth vs reported FFO")).status === 404);
  const btY = await post("/api/batch-trailing", { metric: "Reported Dividend Yield", trailingDays: 1260 });
  check("batch-trailing: Reported Dividend Yield per ticker, ×100 (TTM DPS 3.42 ÷ last close)", near(btY.json?.data?.AAA?.current, 3.42 / closeA[closeA.length - 1].value * 100, 1e-4) && typeof btY.json?.data?.BBB?.current === "number", [btY.json?.data?.AAA?.current, 3.42 / closeA[closeA.length - 1].value * 100]);
  const btM = await post("/api/batch-metrics", { metrics: ["P / Reported FFO (TTM)", "Reported · Revenue (Q) TTM"], dateIdx: dates.length - 1 });
  check("batch-metrics resolves the ratios and the TTM concept metric per ticker (raw units)", near(btM.json?.data?.AAA?.["P / Reported FFO (TTM)"], closeA[closeA.length - 1].value / 6.44, 1e-6) && near(btM.json?.data?.AAA?.["Reported · Revenue (Q) TTM"], 1864) && near(btM.json?.data?.BBB?.["Reported · Revenue (Q) TTM"], 120 * (1.12 + 1.15 + 1.18 + 1.21), 1e-6), btM.json?.data?.AAA ?? btM.json);

  // ── Phase D: guidance walk (docs/fundamentals-integration-plan.md §10) — the fixture's "Core FFO per share
  // guidance, low / high" rows: FY24 initial = the 4Q23 print 6.30–6.50 (mid 6.40), raised at 1Q24 and 3Q24
  // (latest 6.40–6.60, mid 6.50), FY24 actual 6.44; FY23 has no 4Q22 print so its initial is the 1Q23 print (mid 6.10)
  const ccD = (await getJ("/api/fundamentals/concepts")).json;
  check("guidance bounds mapped by the heuristics (AAA + BBB)", ccD?.byTicker?.AAA?.guidance_ffo_ps_low?.row === "Core FFO per share guidance, low" && ccD?.byTicker?.AAA?.guidance_ffo_ps_high?.row === "Core FFO per share guidance, high" && ccD?.byTicker?.BBB?.guidance_ffo_ps_high?.row === "Core FFO per share guidance, high", ccD?.byTicker?.AAA);
  const avi = (await series("AAA", "Reported FFO/share actual vs initial guidance %")).json;
  check("Reported FFO/share actual vs initial guidance %: on the FY24 print only — 6.44/6.40−1 (decimal); FY23 has no 4Q22 print on file, so no true initial", Array.isArray(avi) && avi.length === 1 && avi[0].time === "2025-02-21" && near(avi[0].value, 6.44 / 6.4 - 1, 1e-9), avi);
  const mvi = (await series("AAA", "Reported FFO/share guidance vs initial %")).json;
  check("Reported FFO/share guidance vs initial %: 8 prints, 0 at each initial (1Q23, 4Q23, 4Q24), +1.5625% at 3Q24", Array.isArray(mvi) && mvi.length === 8 && near(at(mvi, "2023-05-08"), 0) && near(at(mvi, "2024-02-07"), 0) && near(at(mvi, "2024-11-07"), 6.5 / 6.4 - 1, 1e-9) && near(at(mvi, "2025-02-07"), 0), mvi);
  const rz = (await series("AAA", "Reported FFO/share guidance raises YTD")).json;
  check("Reported FFO/share guidance raises YTD: 2 by 3Q24, back to 0 at the 4Q24 (FY25 initial) print", Array.isArray(rz) && at(rz, "2024-11-07") === 2 && at(rz, "2024-08-07") === 1 && at(rz, "2025-02-07") === 0, rz);
  check("an unmapped family 404s (no EPS guidance rows)", (await series("AAA", "Reported EPS actual vs initial guidance %")).status === 404);
  const btG = await post("/api/batch-trailing", { metric: "Reported FFO/share actual vs initial guidance %", trailingDays: 1260 });
  check("batch-trailing: actual vs initial per ticker, ×100 for display (AAA FY24 +0.625%)", near(btG.json?.data?.AAA?.current, (6.44 / 6.4 - 1) * 100, 1e-6) && typeof btG.json?.data?.BBB?.current === "number", [btG.json?.data?.AAA?.current, btG.json?.data?.BBB?.current]);

  // transforms
  const yoy = (await series("AAA", "AAA · Total revenue (Q) YoY %")).json;
  check("YoY % 1Q24 vs 1Q23 = 12.0", near(at(yoy, "2024-05-08"), 12.0), at(yoy, "2024-05-08"));
  check("YoY % 4Q24 vs 4Q23 = 11.0092", near(at(yoy, "2025-02-07"), (484 / 436 - 1) * 100), at(yoy, "2025-02-07"));
  // Phase 0 (docs/fundamental-drivers-plan.md): the second-order acceleration series
  const accel = (await series("AAA", "AAA · Total revenue (Q) YoY % ΔQoQ")).json;
  check("YoY % ΔQoQ has one fewer print than YoY % and its last value = last YoY − previous YoY (pts)", Array.isArray(accel) && accel.length === yoy.length - 1 && near(accel[accel.length - 1].value, yoy[yoy.length - 1].value - yoy[yoy.length - 2].value, 1e-9), { accel, yoy });
  const accelFy = (await series("AAA", "AAA · Total revenue (FY) YoY % ΔYoY")).json;
  check("FY YoY % ΔYoY has no value with a single FY growth print (an empty derived series answers 'not found', like any empty transform)", (Array.isArray(accelFy) && accelFy.length === 0) || /not found/i.test(accelFy?.error ?? ""), accelFy);
  check("YoY has 4 points (no comparator for 2023 quarters)", yoy.length === 4, yoy.length);
  const qoq = (await series("AAA", "AAA · Total revenue (Q) QoQ %")).json;
  check("QoQ % 2Q23 vs 1Q23 = 3.0", near(at(qoq, "2023-08-07"), 3.0) && qoq.length === 7, [at(qoq, "2023-08-07"), qoq.length]);
  check("2Y on a 2-year FY history yields nothing (404)", (await series("AAA", "AAA · Total revenue (FY) 2Y %")).status === 404);
  const twoYQ = (await series("AAA", "AAA · Total revenue (Q) 2Y %")).json;
  check("2Y on quarters needs 8 quarters back → none in a 2-year fixture (404)", twoYQ?.error != null || twoYQ.length === 0, twoYQ);
  const fyYoy = (await series("AAA", "AAA · Total revenue (FY) YoY %")).json;
  check("FY YoY % FY24 vs FY23 = 11.483", near(at(fyYoy, "2025-02-21"), (1864 / 1672 - 1) * 100), fyYoy);
  check("QoQ is not offered on annual series", (await series("AAA", "AAA · Total revenue (FY) QoQ %")).status === 404);
  const nd = (await series("AAA", "AAA · Net debt (Q) YoY %")).json;
  check("missing 3Q23 → no YoY at 3Q24, YoY at 4Q24 = 2.454", at(nd, "2024-11-07") === undefined && near(at(nd, "2025-02-07"), (1670 / 1630 - 1) * 100), nd);
  const ndq = (await series("AAA", "AAA · Net debt (Q) QoQ %")).json;
  check("missing 3Q23 → no QoQ at 3Q23 or 4Q23", at(ndq, "2023-11-07") === undefined && at(ndq, "2024-02-07") === undefined && near(at(ndq, "2024-05-08"), (1640 / 1630 - 1) * 100), ndq);
  const bps = (await series("AAA", "AAA · NOI margin (Q) YoY Δbps")).json;
  check("NOI margin YoY Δbps 1Q24 = 40 (pct base → points × 100)", near(at(bps, "2024-05-08"), 40, 1e-6), at(bps, "2024-05-08"));
  const pts = (await series("AAA", "AAA · NOI margin (Q) YoY Δpts")).json;
  check("NOI margin YoY Δpts 1Q24 = 0.4", near(at(pts, "2024-05-08"), 0.4, 1e-6), at(pts, "2024-05-08"));
  const ptsUsd = (await series("AAA", "AAA · Total revenue (Q) YoY Δpts")).json;
  check("$m base Δpts is the raw $m change (48)", near(at(ptsUsd, "2024-05-08"), 48), at(ptsUsd, "2024-05-08"));
  const bbbYoy = (await series("BBB", "BBB · Total revenue (Q) YoY %")).json;
  check("BBB YoY pairs fiscal 3Q24 (2024-05-08) with 3Q23 = 11.32, and has nothing for 1Q24 (comparator pre-history)",
    near(at(bbbYoy, "2024-05-08"), (141.6 / 127.2 - 1) * 100) && at(bbbYoy, "2023-11-07") === undefined && bbbYoy.length === 3, bbbYoy);

  // units: batch-metrics returns RAW stored values (the client scales), while
  // batch-trailing applies the display multiplier server-side (catalog-first)
  const bm = await post("/api/batch-metrics", { metrics: ["AAA · NOI margin (Q)", "AAA · Total revenue (Q)", "AAA · Total revenue (Q) YoY %", "AAA · NOI margin (Q) YoY Δbps"], dateIdx: dates.length - 1 });
  const bmA = bm.json?.data?.AAA ?? {};
  check("batch-metrics resolves fundamentals + transforms (raw: 0.689, 484, 11.009, 40)",
    near(bmA["AAA · NOI margin (Q)"], 0.689) && bmA["AAA · Total revenue (Q)"] === 484 && near(bmA["AAA · Total revenue (Q) YoY %"], (484 / 436 - 1) * 100) && near(bmA["AAA · NOI margin (Q) YoY Δbps"], 40), bmA);
  const btPct = await post("/api/batch-trailing", { metric: "AAA · NOI margin (Q)", trailingDays: 10 });
  check("batch-trailing scales a pct fundamental ×100 from the catalog (68.9)", near(btPct.json?.data?.AAA?.current, 68.9), btPct.json?.data?.AAA?.current);
  const btUsd = await post("/api/batch-trailing", { metric: "AAA · Total revenue (Q)", trailingDays: 10 });
  check("batch-trailing leaves a $m fundamental as-is (484)", btUsd.json?.data?.AAA?.current === 484, btUsd.json?.data?.AAA?.current);
  const bt = await post("/api/batch-trailing", { metric: "AAA · Total revenue (Q) YoY %", trailingDays: 10 });
  check("batch-trailing resolves a transform unscaled", bt.json?.data?.AAA?.values?.length === 4 && near(bt.json.data.AAA.current, (484 / 436 - 1) * 100), bt.json?.data?.AAA);

  // audit + coverage hide the companion
  const audit = (await getJ("/api/series-audit")).json;
  check("series-audit never names the companion", !JSON.stringify(audit).includes("__fiscal_period_end"));
  const cov = (await getJ("/api/ticker/AAA/coverage")).json;
  check("coverage lists the fundamental with its last index", cov.last["AAA · Total revenue (Q)"] === dates.indexOf("2025-02-07"), cov.last["AAA · Total revenue (Q)"]);

  // Replace market upload → projection rebuilt
  const rj = await marketUpload(WB_FS, "replace", "factset");
  check("market Replace completes", rj.status === "complete", rj.error);
  const aaa2 = tickerFile("factset", "AAA");
  check("fundamentals re-projected after the Replace", "AAA · Total revenue (Q)" in aaa2 && "__fiscal_period_end (Q)" in aaa2 && "close" in aaa2, Object.keys(aaa2).length);
  check("tickers.json metrics[] still lists fundamentals after Replace", tickersMeta("factset").find((t) => t.ticker === "AAA").metrics.includes("AAA · Total revenue (Q)"));
  const yoy2 = (await series("AAA", "AAA · Total revenue (Q) YoY %")).json;
  check("transform unchanged after Replace", near(at(yoy2, "2025-02-07"), (484 / 436 - 1) * 100), yoy2?.length);

  // Merge a second workbook: one period overwritten, the rest intact
  const pv2 = await preview(WB_FUND2, "factset");
  const ap2 = await apply(pv2.json, "merge", "factset");
  check("second workbook merged", ap2.status === 200 && ap2.json.ok, ap2.json?.error);
  const rev2 = (await series("AAA", "AAA · Total revenue (Q)")).json;
  check("merge overwrote 1Q24 only (999), 2Q24 intact (460)", at(rev2, "2024-05-08") === 999 && at(rev2, "2024-08-07") === 460 && rev2.length === 8, rev2);
  check("catalog still 72 series after merge", Object.keys((await getJ("/api/metric-catalog")).json.metrics).length === 72);
  check("upload log has 2 entries", (await getJ("/api/fundamentals/status")).json.lastUpload?.workbook === "fundamentals-v2.xlsx");

  // ── Phase F (plan §13): revision history, workbook export round trip, health ──
  const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  check("apply reports the overwritten cell count (1)", ap2.json?.revised === 1, ap2.json);
  const revs = (await getJ("/api/fundamentals/AAA/revisions")).json;
  check("revision history: AAA Total revenue 1Q24 448 → 999 by fundamentals-v2.xlsx", revs?.revisions?.length === 1 && revs.revisions[0].row === "Total revenue" && revs.revisions[0].period === "1Q24" && revs.revisions[0].cadence === "Q" && revs.revisions[0].old === 448 && revs.revisions[0].new === 999 && revs.revisions[0].workbook === "fundamentals-v2.xlsx" && /^\d{4}-\d{2}-\d{2}T/.test(revs.revisions[0].uploadedAt ?? ""), revs);
  check("BBB (untouched by the merge) has no revisions; an unknown ticker 404s", (await getJ("/api/fundamentals/BBB/revisions")).json?.revisions?.length === 0 && (await getJ("/api/fundamentals/ZZZ/revisions")).status === 404);
  check("revision log file lives under the shared store (data/fundamentals-history/AAA.jsonl)", fs.existsSync(path.join(DATA, "fundamentals-history", "AAA.jsonl")));
  // export → parse → the same table (values, periods, report dates, concept tags, units)
  const xr = await fetch(`${B}/api/fundamentals/AAA.xlsx`);
  const xbuf = Buffer.from(await xr.arrayBuffer());
  check("GET /api/fundamentals/AAA.xlsx returns a workbook", xr.status === 200 && /spreadsheetml/.test(xr.headers.get("content-type") ?? "") && xbuf.length > 4000 && xbuf[0] === 0x50 && xbuf[1] === 0x4b, [xr.status, xr.headers.get("content-type"), xbuf.length]);
  const XDIR = path.join(SCRATCH, "export-roundtrip"); fs.mkdirSync(XDIR, { recursive: true });
  const XFILE = path.join(XDIR, "AAA-export.xlsx"); fs.writeFileSync(XFILE, xbuf);
  execFileSync("python3", [path.join(REPO, "scripts", "parse_fundamentals.py"), XFILE, XDIR], { env: PYENV, stdio: ["ignore", "ignore", "inherit"] });
  const stored = (await getJ("/api/fundamentals/AAA")).json;
  const reparsed = readJ(path.join(XDIR, "fundamentals", "AAA.json"));
  const sameValues = stored.order.every((row) => ["Q", "FY"].every((cad) => (stored.values[row]?.[cad] ?? []).every((v, i) => (v == null && (reparsed.values[row]?.[cad]?.[i] ?? null) == null) || near(v, reparsed.values[row]?.[cad]?.[i], 1e-9))));
  check("export round trip: every value, period, report date, unit and concept tag re-parses identically (incl. the revised 999 and the percent rows)", reparsed?.ticker === "AAA" && sameValues && eq(stored.order, reparsed.order) && eq(stored.periods.Q.map((p) => [p.label, p.end, p.reported]), reparsed.periods.Q.map((p) => [p.label, p.end, p.reported])) && eq(stored.periods.FY.map((p) => p.label), reparsed.periods.FY.map((p) => p.label)) && stored.order.every((row) => stored.metricMeta[row].unit === reparsed.metricMeta[row].unit && (stored.metricMeta[row].concept ?? null) === (reparsed.metricMeta[row].concept ?? null) && stored.metricMeta[row].category === reparsed.metricMeta[row].category && stored.metricMeta[row].subcategory === reparsed.metricMeta[row].subcategory) && reparsed.fiscalYearEndMonth === 12 && reparsed.fyeSource === "cell", { sameValues, order: eq(stored.order, reparsed.order), q: stored.periods.Q.length, rq: reparsed?.periods?.Q?.length, metaDiff: stored.order.filter((row) => stored.metricMeta[row].unit !== reparsed.metricMeta[row]?.unit || (stored.metricMeta[row].concept ?? null) !== (reparsed.metricMeta[row]?.concept ?? null)) });
  check("export 404s for an unknown ticker", (await fetch(`${B}/api/fundamentals/ZZZ.xlsx`)).status === 404);
  const fh = (await getJ("/api/fundamentals/health")).json;
  const fhA = fh?.companies?.find((c) => c.ticker === "AAA");
  check("fundamentals health: both companies, AAA last FY24 (printed 2025-02-21, 14 days after 4Q24 in the fixture), stale by age (the fixture ends in 2024), not 'behind' (no FMP key here)", fh?.companies?.length === 2 && fhA?.lastPeriod === "FY24" && fhA?.lastPrint === "2025-02-21" && fhA?.stale === true && fhA?.behind === false && fh.stale.includes("AAA") && fh.behind.length === 0 && typeof fhA?.ageDays === "number", fh);
  check("…no row is blank in AAA's latest quarter (Net debt's gap is 3Q23, not the latest period)", Array.isArray(fhA?.rowsMissingLatest) && fhA.rowsMissingLatest.length === 0, fhA?.rowsMissingLatest);

  // FYE override at apply time
  const pv3 = await preview(WB_FUND, "factset");
  const ap3 = await apply(pv3.json, "merge", "factset", { fyeOverrides: { AAA: 3 } });
  check("fye override applied", ap3.json?.overridden?.includes("AAA"), ap3.json);
  const tblA = (await getJ("/api/fundamentals/AAA")).json;
  check("AAA re-dated to a March FYE (1Q24 ends 2023-06-30, source override)", tblA.fiscalYearEndMonth === 3 && tblA.fyeSource === "override" && tblA.periods.Q.find((p) => p.label === "1Q24")?.end === "2023-06-30", tblA.periods.Q.find((p) => p.label === "1Q24"));
  const pv4 = await preview(WB_FUND, "factset");
  await apply(pv4.json, "replace", "factset");
  check("replace resets the override (back to Dec from the cell)", (await getJ("/api/fundamentals/AAA")).json.fiscalYearEndMonth === 12);

  // Shared across modes: the same tables, catalog and projection in bloomberg mode
  const pv5 = await preview(WB_FUND, "bloomberg");
  check("preview reports waiting names per mode (none in either)", pv5.json.waitingByMode?.factset?.length === 0 && pv5.json.waitingByMode?.bloomberg?.length === 0, pv5.json.waitingByMode);
  try { fs.rmSync(pv5.json.tempPath, { recursive: true, force: true }); } catch { /* ignore */ }
  await post("/api/data-mode", { mode: "bloomberg" });
  check("catalog is the same in bloomberg mode (72 series)", Object.keys((await getJ("/api/metric-catalog")).json.metrics).length === 72);
  const stB = (await getJ("/api/fundamentals/status")).json;
  check("bloomberg status: 2 tables, 2 projected, 0 waiting", stB.tickers === 2 && stB.projectedTickers === 2 && stB.waitingForMarketData.length === 0, stB);
  check("period table served in bloomberg mode too", (await getJ("/api/fundamentals/AAA")).json?.ticker === "AAA");
  check("tickers.json metrics[] in bloomberg lists the fundamentals", tickersMeta("bloomberg").find((t) => t.ticker === "AAA").metrics.includes("AAA · Total revenue (Q)"));
  const yoyB = (await series("AAA", "AAA · Total revenue (Q) YoY %")).json;
  check("transform resolves in bloomberg mode (1Q24 = 12.0)", near(at(yoyB, "2024-05-08"), 12.0), yoyB);
  const bbBps = (await series("AAA", "AAA · NOI margin (Q) YoY Δbps")).json;
  check("catalog units apply in bloomberg mode (Δbps = 40)", near(at(bbBps, "2024-05-08"), 40, 1e-6), at(bbBps, "2024-05-08"));
  // The newer families (integration plan Phases A–F, drivers plan) resolve in bloomberg mode too — the same
  // market fixture sits in both modes, so every value must equal its factset-mode twin read earlier.
  const perB = (await getJ("/api/fundamentals/periods")).json;
  check("periods served per mode: dataMode bloomberg, same stamped periods as factset", perB?.dataMode === "bloomberg" && JSON.stringify(perB.tickers) === JSON.stringify(per.tickers), perB?.dataMode);
  check("Reported · Revenue (Q) resolves in bloomberg mode (= factset)", JSON.stringify((await series("AAA", "Reported · Revenue (Q)")).json) === JSON.stringify(repA));
  check("P / Reported FFO (TTM) resolves in bloomberg mode (= factset)", JSON.stringify((await series("AAA", "P / Reported FFO (TTM)")).json) === JSON.stringify(pffo));
  check("guidance walk resolves in bloomberg mode (actual vs initial = factset)", JSON.stringify((await series("AAA", "Reported FFO/share actual vs initial guidance %")).json) === JSON.stringify(avi));
  check("acceleration (YoY % ΔQoQ) resolves in bloomberg mode (= factset)", JSON.stringify((await series("AAA", "AAA · Total revenue (Q) YoY % ΔQoQ")).json) === JSON.stringify(accel));
  const btMB = await post("/api/batch-metrics", { metrics: ["P / Reported FFO (TTM)", "Reported · Revenue (Q) TTM"], dateIdx: dates.length - 1 });
  check("batch-metrics resolves the reported ratios in bloomberg mode", near(btMB.json?.data?.AAA?.["P / Reported FFO (TTM)"], closeA[closeA.length - 1].value / 6.44, 1e-6) && near(btMB.json?.data?.AAA?.["Reported · Revenue (Q) TTM"], 1864), btMB.json?.data?.AAA ?? btMB.json);
  check("health, revisions and concepts answer in bloomberg mode (shared store)", (await getJ("/api/fundamentals/health")).json?.companies?.length === 2 && Array.isArray((await getJ("/api/fundamentals/AAA/revisions")).json?.revisions) && (await getJ("/api/fundamentals/concepts")).json?.byTicker?.AAA?.revenue?.row === "Total revenue");
  await post("/api/data-mode", { mode: "factset" });
  check("factset still projected", "AAA · Total revenue (Q)" in tickerFile("factset", "AAA"));

  // Wipe (both modes at once)
  const dl = await del("/api/data/fundamentals");
  check("wipe ok", dl.status === 200 && dl.json?.ok && dl.json.removedTickers === 2, dl.json);
  const aaa3 = tickerFile("factset", "AAA");
  check("projected keys stripped from the ticker file, close kept", !("AAA · Total revenue (Q)" in aaa3) && !("__fiscal_period_end (Q)" in aaa3) && "close" in aaa3, Object.keys(aaa3));
  check("tickers.json metrics[] cleaned", !tickersMeta("factset").find((t) => t.ticker === "AAA").metrics.some((m) => m.endsWith("(Q)") || m.endsWith("(FY)")));
  check("bloomberg's projection stripped too", !("AAA · Total revenue (Q)" in tickerFile("bloomberg", "AAA")));
  check("catalog empty after wipe", Object.keys((await getJ("/api/metric-catalog")).json.metrics).length === 0);
  check("transform 404 after wipe", (await series("AAA", "AAA · Total revenue (Q) YoY %")).status === 404);
  check("revision history wiped with the store", !fs.existsSync(path.join(DATA, "fundamentals-history")) && (await getJ("/api/fundamentals/AAA/revisions")).status === 404);
  check("shared store removed", !fs.existsSync(path.join(DATA, "fundamentals")) && !fs.existsSync(path.join(DATA, "metric-catalog.json")));
  check("concepts endpoint empty after wipe", Object.keys((await getJ("/api/fundamentals/concepts")).json.byTicker).length === 0);

  // bad input
  const bad = await preview(WB_FS, "factset");
  check("a market workbook previews to zero company sheets", bad.status === 200 && bad.json.tickers.length === 0 && bad.json.skippedSheets.length === 3, bad.json?.skippedSheets);
  const badApply = await apply(bad.json, "merge", "factset");
  check("applying it is refused with 400", badApply.status === 400, badApply.json);
  check("nothing was stored by the refused apply", (await getJ("/api/fundamentals/status")).json.tickers === 0);
  check("apply with a bogus tempPath is refused", (await post("/api/data/fundamentals/apply", { tempPath: "C:/nope", mergeMode: "merge" })).status === 400);

  // ── Fundamentals sheets inside a MARKET workbook ──────────────────────
  // 1. Replace market upload of the mixed file → fundamentals merged automatically
  const mj = await marketUpload(WB_MIXED, "replace", "factset");
  check("mixed workbook: market Replace completes", mj.status === "complete", mj.error);
  check("mixed workbook: job result reports the fundamentals merged (2 names, 72 series)", mj.result?.fundamentals?.tickers?.length === 2 && mj.result?.fundamentals?.metrics === 72, mj.result?.fundamentals);
  const stM = (await getJ("/api/fundamentals/status")).json;
  check("mixed workbook: store populated by the market upload", stM.tickers === 2 && stM.metrics === 72 && stM.lastUpload?.workbook === "mixed.xlsx", stM.lastUpload);
  const aaaM = tickerFile("factset", "AAA");
  check("mixed workbook: market data AND fundamentals in the ticker file", "close" in aaaM && "AAA · Total revenue (Q)" in aaaM && "__fiscal_period_end (Q)" in aaaM, Object.keys(aaaM).length);
  check("mixed workbook: market tickers intact (2)", tickersMeta("factset").length === 2);
  const yoyM = (await series("AAA", "AAA · Total revenue (Q) YoY %")).json;
  check("mixed workbook: transforms resolve", near(at(yoyM, "2024-05-08"), 12.0), yoyM?.length);
  // 2. merge-preview → apply path (the upload file is gone by apply time, so the preview stashes the parse)
  await del("/api/data/fundamentals");
  const fdM = new FormData(); fdM.append("mergeMode", "merge-preview"); fdM.append("dataMode", "factset"); fdM.append("workbook", new Blob([fs.readFileSync(WB_MIXED)]), "mixed.xlsx");
  const { jobId: pjId } = await (await fetch(`${B}/api/data/server-parse-async`, { method: "POST", body: fdM })).json();
  let pj = null;
  for (let i = 0; i < 600; i++) { pj = (await getJ(`/api/data/job/${pjId}`)).json; if (pj.status === "complete" || pj.status === "error") break; await sleep(500); }
  check("mixed workbook: merge-preview reports the fundamentals sheets found", pj?.status === "complete" && pj.mergePreview?.fundamentalsFound?.tickers?.length === 2, pj?.mergePreview?.fundamentalsFound ?? pj?.error);
  check("mixed workbook: merge-preview wrote no fundamentals yet", (await getJ("/api/fundamentals/status")).json.tickers === 0);
  const apM = await post("/api/data/server-merge-apply", { tempPath: pj.mergePreview.tempPath, mergeMode: "merge", resolutions: "{}", workbookName: "mixed.xlsx", fileSize: 1, dataMode: "factset" });
  check("mixed workbook: merge-apply merges the stashed fundamentals", apM.json?.ok === true && apM.json?.fundamentals?.tickers?.length === 2, apM.json?.fundamentals ?? apM.json);
  check("mixed workbook: store populated after merge-apply", (await getJ("/api/fundamentals/status")).json.tickers === 2);
  check("mixed workbook: stash removed with the temp dir", !fs.existsSync(pj.mergePreview.tempPath));
  // 3. a plain market workbook reports no fundamentals and leaves the store alone
  const pjPlain = await marketUpload(WB_FS, "replace", "factset");
  check("plain market workbook: no fundamentals reported", pjPlain.status === "complete" && pjPlain.result?.fundamentals == null, pjPlain.result?.fundamentals);
  check("plain market workbook: store untouched, still projected", (await getJ("/api/fundamentals/status")).json.tickers === 2 && "AAA · Total revenue (Q)" in tickerFile("factset", "AAA"));
  await del("/api/data/fundamentals");

  // ── Background job: several workbooks in one upload, applied in order, projected once ──
  {
    await del("/api/data/fundamentals");
    check("job: bad mergeMode refused", (await post("/api/data/fundamentals/job", { workbookNames: ["x.xlsx"], mergeMode: "x" })).status === 400);
    check("job: unknown id → 404", (await getJ("/api/data/fundamentals/job/nope")).status === 404);
    const uploadsBefore = new Set(fs.readdirSync(path.join(SCRATCH, "uploads")));
    const cj = await post("/api/data/fundamentals/job", { workbookNames: ["fundamentals.xlsx", "fundamentals-v2.xlsx", "factset.xlsx"], mergeMode: "replace", batchTotal: 3 });
    check("job created", cj.status === 200 && cj.json?.ok === true && typeof cj.json.jobId === "string", cj.json);
    const jid = cj.json.jobId;
    const sendFile = async (file) => {
      const fd = new FormData(); fd.append("workbook", new Blob([fs.readFileSync(file)]), path.basename(file));
      const r = await fetch(`${B}/api/data/fundamentals/job/${jid}/file`, { method: "POST", body: fd });
      return { status: r.status, json: await r.json().catch(() => null) };
    };
    const f1 = await sendFile(WB_FUND);
    check("first file accepted, job waits for the rest", f1.status === 200 && f1.json?.filesReceived === 1 && f1.json.allReceived === false, f1.json);
    check("status while files arrive: uploading", (await getJ(`/api/data/fundamentals/job/${jid}`)).json?.status === "uploading");
    await sendFile(WB_FUND2);
    const f3 = await sendFile(WB_FS);
    check("last file → all received, job starts", f3.json?.allReceived === true, f3.json);
    let jb = null;
    for (let i = 0; i < 600; i++) { jb = (await getJ(`/api/data/fundamentals/job/${jid}`)).json; if (jb.status === "complete" || jb.status === "error") break; await sleep(500); }
    check("job completes", jb?.status === "complete", jb?.error ?? jb?.status);
    check("per-workbook results: two applied, the market workbook skipped as empty", jb.results?.length === 3 && jb.results[0].status === "ok" && jb.results[1].status === "ok" && jb.results[2].status === "empty" && /No company sheets/.test(jb.results[2].error ?? ""), jb.results?.map((r) => [r.workbookName, r.status, r.error]));
    check("job reports the union of names and the catalog size", jb.tickers?.length === 2 && jb.metrics === 72 && jb.current === 3, { tickers: jb.tickers, metrics: jb.metrics, current: jb.current });
    check("FYE used per company recorded (BBB = Jun from the cell)", jb.results[0].fye?.BBB?.month === 6 && jb.results[0].fye?.AAA?.month === 12, jb.results[0].fye);
    check("projection stats for both modes on the job", jb.projectionByMode?.factset?.tickersProjected === 2 && jb.projectionByMode?.bloomberg != null, jb.projectionByMode);
    const stJ = (await getJ("/api/fundamentals/status")).json;
    check("store: 2 names / 72 series, both modes projected", stJ.tickers === 2 && stJ.metrics === 72 && stJ.modes?.factset?.projectedTickers === 2, stJ.modes);
    check("first workbook replaced, second merged (upload log: replace then merge)", stJ.uploads?.length === 2 && stJ.uploads.some((u) => u.workbook === "fundamentals.xlsx" && u.mergeMode === "replace") && stJ.uploads.some((u) => u.workbook === "fundamentals-v2.xlsx" && u.mergeMode === "merge"), stJ.uploads);
    const revJ = (await series("AAA", "AAA · Total revenue (Q)")).json;
    check("second workbook's change landed (1Q24 = 999), rest intact (2Q24 = 460)", at(revJ, "2024-05-08") === 999 && at(revJ, "2024-08-07") === 460 && revJ.length === 8, revJ);
    const uploadsNew = fs.readdirSync(path.join(SCRATCH, "uploads")).filter((n) => !uploadsBefore.has(n));
    check("job left no temp dirs or upload files behind", uploadsNew.length === 0, uploadsNew);
    // A job whose every workbook is unusable ends in error, writes nothing.
    await del("/api/data/fundamentals");
    const cj2 = await post("/api/data/fundamentals/job", { workbookNames: ["factset.xlsx"], mergeMode: "merge", batchTotal: 1 });
    const jid2 = cj2.json.jobId;
    const fdX = new FormData(); fdX.append("workbook", new Blob([fs.readFileSync(WB_FS)]), "factset.xlsx");
    await fetch(`${B}/api/data/fundamentals/job/${jid2}/file`, { method: "POST", body: fdX });
    let jb2 = null;
    for (let i = 0; i < 600; i++) { jb2 = (await getJ(`/api/data/fundamentals/job/${jid2}`)).json; if (jb2.status === "complete" || jb2.status === "error") break; await sleep(500); }
    check("job with only a market workbook ends in error naming the file", jb2?.status === "error" && /factset\.xlsx/.test(jb2.error ?? ""), jb2?.error);
    check("…and stored nothing", (await getJ("/api/fundamentals/status")).json.tickers === 0);
  }

  // restart persistence (+ the per-mode → shared migration on boot)
  const pv6 = await preview(WB_FUND, "factset");
  await apply(pv6.json, "replace", "factset");
  await stopServer();
  // a catalog built with an OLDER concept vocabulary (a stale stamp, a concept missing from the map) must be rebuilt
  // at boot so new concepts / rules map the existing uploads without a re-apply (Phase D)
  const catPath = path.join(DATA, "metric-catalog.json");
  const staleCat = JSON.parse(fs.readFileSync(catPath, "utf8"));
  check("catalog carries the vocabulary stamp", typeof staleCat.conceptVocabulary === "string" && /guidance_affo_ps_low/.test(staleCat.conceptVocabulary) && /rules:/.test(staleCat.conceptVocabulary));
  staleCat.conceptVocabulary = "older-vocabulary";
  delete staleCat.concepts.AAA.guidance_ffo_ps_low;
  fs.writeFileSync(catPath, JSON.stringify(staleCat));
  // simulate a store left under a mode folder by the first build: it must be moved into data/ on boot
  fs.mkdirSync(path.join(modeDir("bloomberg"), "fundamentals"), { recursive: true });
  const legacy = JSON.parse(fs.readFileSync(path.join(DATA, "fundamentals", "AAA.json"), "utf8"));
  legacy.ticker = "ZZZ"; legacy.sheet = "ZZZ";
  fs.writeFileSync(path.join(modeDir("bloomberg"), "fundamentals", "ZZZ.json"), JSON.stringify(legacy));
  await startServer();
  const stR = (await getJ("/api/fundamentals/status")).json;
  check("fundamentals persist across a restart and are visible from both modes", stR.tickers === 3 && stR.modes?.factset?.projectedTickers === 2 && stR.modes?.bloomberg?.projectedTickers === 2, stR);
  check("legacy per-mode store migrated into the shared folder on boot", fs.existsSync(path.join(DATA, "fundamentals", "ZZZ.json")) && !fs.existsSync(path.join(modeDir("bloomberg"), "fundamentals")));
  const rebuilt = (await getJ("/api/metric-catalog")).json;
  check("a catalog stamped with an older vocabulary is rebuilt at boot: the stamp is current and the dropped concept is back", !/older-vocabulary/.test(rebuilt?.conceptVocabulary ?? "older-vocabulary") && rebuilt?.concepts?.AAA?.guidance_ffo_ps_low?.row === "Core FFO per share guidance, low", [rebuilt?.conceptVocabulary?.slice(0, 40), rebuilt?.concepts?.AAA?.guidance_ffo_ps_low]);
} catch (e) {
  fail++;
  failures.push(`suite crashed: ${e?.stack ?? e}`);
  console.log(`  CRASH ${e?.message ?? e}`);
  console.log(log.slice(-3000));
} finally {
  await stopServer();
  unlink("node_modules");
  unlink("scripts");
  if (KEEP) console.log(`kept ${SCRATCH}`);
  else { try { fs.rmSync(SCRATCH, { recursive: true, force: true }); } catch { /* locked */ } }
}

console.log(`\n${pass} passed, ${fail} failed`);
if (failures.length) { console.log("failures:"); for (const f of failures) console.log(`  - ${f}`); }
process.exit(fail ? 1 : 0);
