// Reclassifications flow to every page (2026-12-01): the user moved OHI/SBRA/… from
// "NNN Equity REITs" to Healthcare on Universe › Workbook, and Ranking kept grouping them as
// NNN because its rows were built from the RAW /api/tickers list. Covers:
//   A. server/classificationOverrides — apply, and the one-time merge of the old per-mode
//      files into the shared store (newer file wins a conflict), which ensureModeLayout must
//      then leave alone;
//   B. client getTickers() = workbook + overrides (getTickersRaw() = upload), live on edit,
//      waiting for the first server hydrate; fetchWorkbookTickers() and the Ranking row
//      builder (getMultiMetricForAllTickers) follow it;
//   C. lib/classOverrideSync's "does this query carry classifications" predicate.
// Run from reit-viz/: npx tsx --tsconfig tsconfig.json scripts/test-class-overrides-flow.ts
import fs from "fs";
import os from "os";
import path from "path";

let fails = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) fails++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name} ${detail === "" ? "" : JSON.stringify(detail)}`);
};

// ── A. Server ──────────────────────────────────────────────────────────────
// dataMode resolves data/ from the cwd at import time: work in a temp folder.
const repoCwd = process.cwd();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "class-ov-"));
process.chdir(tmp);
const modes = path.join(tmp, "data", "modes");
for (const m of ["bloomberg", "factset"]) fs.mkdirSync(path.join(modes, m), { recursive: true });
const bbgFile = path.join(modes, "bloomberg", "classification-overrides.json");
const fdsFile = path.join(modes, "factset", "classification-overrides.json");
fs.writeFileSync(bbgFile, JSON.stringify({
  VNO: { subindustry: "Office Equity REITs" },
  OHI: { subindustry: "Bloomberg Healthcare (older)", sector: "Health" },
  bad: { subindustry: "" }, // empty → dropped
}));
fs.writeFileSync(fdsFile, JSON.stringify({
  OHI: { subindustry: "Healthcare and Life Sciences Equity REITs" },
  glpi: { subindustry: "NNN Equity REITs" }, // lower-case key → upper-cased
}));
// FactSet's file is the newer one → it wins the OHI.subindustry conflict.
fs.utimesSync(bbgFile, new Date("2026-10-01"), new Date("2026-10-01"));
fs.utimesSync(fdsFile, new Date("2026-11-30"), new Date("2026-11-30"));

const srv = await import("../server/classificationOverrides");
const dm = await import("../server/dataMode");
const res1 = srv.migrateClassOverridesToShared();
const shared = JSON.parse(fs.readFileSync(path.join(tmp, "data", "classification-overrides.json"), "utf8"));
check("migrate: ran", res1.migrated && res1.sources.length === 2, res1);
check("migrate: union of both modes", Object.keys(shared).sort().join(",") === "GLPI,OHI,VNO", Object.keys(shared));
check("migrate: newer file wins a conflict", shared.OHI.subindustry === "Healthcare and Life Sciences Equity REITs", shared.OHI);
check("migrate: non-conflicting field of the older file kept", shared.OHI.sector === "Health", shared.OHI);
check("migrate: conflict reported", res1.conflicts.length === 1 && res1.conflicts[0].includes("OHI.subindustry"), res1.conflicts);
check("migrate: empty values dropped", !("BAD" in shared) && !("bad" in shared));
check("migrate: per-mode files renamed, not deleted",
  !fs.existsSync(bbgFile) && !fs.existsSync(fdsFile) && fs.existsSync(bbgFile + ".pre-shared") && fs.existsSync(fdsFile + ".pre-shared"));
const res2 = srv.migrateClassOverridesToShared();
check("migrate: second boot is a no-op", !res2.migrated);
dm.ensureModeLayout();
check("ensureModeLayout leaves the shared file in data/", fs.existsSync(path.join(tmp, "data", "classification-overrides.json")) &&
  !fs.existsSync(path.join(modes, "factset", "classification-overrides.json")) && !fs.existsSync(path.join(modes, "bloomberg", "classification-overrides.json")));

const metas = [
  { ticker: "OHI", subindustry: "NNN Equity REITs", sector: "Real Estate", name: "Omega" },
  { ticker: "O", subindustry: "NNN Equity REITs", sector: "Real Estate", name: "Realty Income" },
  { ticker: "Vno", subindustry: "Multi-Type Equity REITs", name: "Vornado" },
];
const eff = srv.applyClassOverrides(metas);
check("apply: overridden fields replaced", eff[0].subindustry === "Healthcare and Life Sciences Equity REITs" && eff[0].sector === "Health");
check("apply: other fields kept", eff[0].name === "Omega");
check("apply: rows without an override keep identity", eff[1] === metas[1]);
check("apply: key lookup ignores case", eff[2].subindustry === "Office Equity REITs");
check("apply: input not mutated", metas[0].subindustry === "NNN Equity REITs");
check("apply: no overrides → same array", srv.applyClassOverrides(metas, {}) === metas);
const m1 = srv.loadClassOverrides();
srv.saveClassOverrides({ ...m1, O: { subindustry: "Free Standing" } });
check("load: sees a save at once (cache dropped on write)", srv.loadClassOverrides().O?.subindustry === "Free Standing");
check("sanitize: unknown + empty fields dropped", JSON.stringify(srv.sanitizeOverride({ subindustry: "X", foo: "y", sector: " " })) === '{"subindustry":"X"}');
process.chdir(repoCwd);

// ── B. Client ──────────────────────────────────────────────────────────────
const BASE = "http://overrides.test";
const g = globalThis as any;
const mem = new Map<string, string>();
g.localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) };
g.sessionStorage = g.localStorage;
// Inherits from globalThis: tsx's loader reads typed arrays off `window` once one exists.
g.window = Object.assign(Object.create(globalThis), { location: { pathname: "/", origin: BASE, href: `${BASE}/`, search: "", hash: "", host: "overrides.test" }, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => true, setTimeout, clearTimeout, localStorage: g.localStorage });
g.self = g.window;

const WORKBOOK = [
  { ticker: "OHI", name: "Omega Healthcare", sector: "Real Estate", industry: "REITs", subindustry: "NNN Equity REITs", metrics: ["P/FFO FY2"] },
  { ticker: "SBRA", name: "Sabra", sector: "Real Estate", industry: "REITs", subindustry: "NNN Equity REITs", metrics: ["P/FFO FY2"] },
  { ticker: "O", name: "Realty Income", sector: "Real Estate", industry: "REITs", subindustry: "NNN Equity REITs", metrics: ["P/FFO FY2"] },
  { ticker: "WELL", name: "Welltower", sector: "Real Estate", industry: "REITs", subindustry: "Healthcare and Life Sciences Equity REITs", metrics: ["P/FFO FY2"] },
];
const HC = "Healthcare and Life Sciences Equity REITs";
// The server copy arrives a little late — getTickers() must wait for it.
let releaseOverrides!: () => void;
const overridesGate = new Promise<void>((r) => { releaseOverrides = r; });
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } });
let tickersFetches = 0;
g.fetch = async (u: any) => {
  const url = new URL(String(u), `${BASE}/`);
  const p = url.pathname;
  if (p === "/api/tickers") { tickersFetches++; return json(WORKBOOK); }
  if (p === "/api/classification-overrides") {
    await overridesGate;
    return json({ overrides: { OHI: { subindustry: HC }, SBRA: { subindustry: HC } } });
  }
  if (p === "/api/dates") return json(["2026-11-27", "2026-11-30"]);
  if (p === "/api/batch-metrics") return json({ data: { OHI: { "P/FFO FY2": 10 }, SBRA: { "P/FFO FY2": 9 }, O: { "P/FFO FY2": 13 }, WELL: { "P/FFO FY2": 25 } } });
  if (p === "/api/excluded-tickers/workbook") return json({ tickers: ["O"] });
  if (p === "/api/metric-catalog" || p.startsWith("/api/fundamentals")) return json({});
  return json({ error: "not stubbed", p }, 404);
};

const ds = await import("../client/src/lib/dataService");
const ovr = await import("../client/src/lib/reclassificationOverrides");
let settled = false;
const pending = ds.getTickers().then((t) => { settled = true; return t; });
await new Promise((r) => setTimeout(r, 150));
check("getTickers waits for the first server hydrate", !settled);
releaseOverrides();
const t1 = await pending;
const by = (rows: any[], t: string) => rows.find((r) => r.ticker === t);
check("getTickers: OHI in its new group", by(t1, "OHI")?.subindustry === HC, by(t1, "OHI")?.subindustry);
check("getTickers: SBRA in its new group", by(t1, "SBRA")?.subindustry === HC);
check("getTickers: untouched name unchanged", by(t1, "O")?.subindustry === "NNN Equity REITs");
const raw = await ds.getTickersRaw();
check("getTickersRaw: the upload, untouched", by(raw, "OHI")?.subindustry === "NNN Equity REITs");
check("getTickersRawCacheSync = raw, getTickersCacheSync = effective",
  by(ds.getTickersRawCacheSync()!, "OHI")?.subindustry === "NNN Equity REITs" && by(ds.getTickersCacheSync()!, "OHI")?.subindustry === HC);
check("getTickers is memoised (same array while nothing changes)", (await ds.getTickers()) === t1);
check("one /api/tickers fetch for all of that", tickersFetches === 1, tickersFetches);

// The Ranking table's rows (Ranking.tsx → getMultiMetricForAllTickers).
const rows = await ds.getMultiMetricForAllTickers(["P/FFO FY2"]);
check("Ranking rows: OHI subindustry = Healthcare", by(rows, "OHI")?.subindustry === HC, by(rows, "OHI")?.subindustry);
check("Ranking rows: values intact", by(rows, "OHI")?.values?.["P/FFO FY2"] === 10);
const hcGroup = rows.filter((r) => r.subindustry === HC).map((r) => r.ticker).sort().join(",");
check("Ranking group: Healthcare = OHI,SBRA,WELL", hcGroup === "OHI,SBRA,WELL", hcGroup);

// fetchWorkbookTickers (≈20 screeners, auto baskets): effective AND minus the hidden names.
const { fetchWorkbookTickers } = await import("../client/src/lib/fetchWorkbookTickers");
const fw = await fetchWorkbookTickers();
check("fetchWorkbookTickers: reclassified", by(fw, "OHI")?.subindustry === HC);
check("fetchWorkbookTickers: excluded name still hidden", !by(fw, "O"));

// A live edit (what the Universe grid does) and a revert.
ovr.commitClassificationOverride("O", "subindustry", "Free Standing", "NNN Equity REITs");
const t2 = await ds.getTickers();
check("edit: next getTickers() sees it", by(t2, "O")?.subindustry === "Free Standing");
check("edit: new array (memo keyed on the stored map)", t2 !== t1);
ovr.revertClassificationOverride("OHI");
const t3 = await ds.getTickers();
check("revert: back to the workbook class", by(t3, "OHI")?.subindustry === "NNN Equity REITs");
check("revert: raw still raw", by(await ds.getTickersRaw(), "O")?.subindustry === "NNN Equity REITs");

// ── C. Query-cache predicate (lib/classOverrideSync) ───────────────────────
const { carriesClassifications } = await import("../client/src/lib/classOverrideSync");
check("predicate: ticker rows with classes", carriesClassifications([{ ticker: "OHI", subindustry: "NNN" }]));
check("predicate: wrapped rows ({ data: rows })", carriesClassifications({ data: [{ ticker: "OHI", sector: "RE" }], meta: 1 }));
check("predicate: group rows ({ sector, n })", carriesClassifications({ sectors: [{ sector: "Office", n: 4 }] }));
check("predicate: price series ignored", !carriesClassifications([{ time: "2026-01-01", value: 1 }]));
check("predicate: per-ticker series map ignored", !carriesClassifications({ OHI: [[0, 1], [1, 2]], O: [[0, 3]] }));
check("predicate: typed arrays / null / numbers ignored", !carriesClassifications(new Float64Array(10)) && !carriesClassifications(null) && !carriesClassifications(3));
check("predicate: empty array ignored", !carriesClassifications([]));

fs.rmSync(tmp, { recursive: true, force: true });
console.log(fails ? `\n${fails} FAILED` : "\nall passed");
process.exit(fails ? 1 : 0);
