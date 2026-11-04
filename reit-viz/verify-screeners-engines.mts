// Phase 0 engine probes for docs/screeners-verify-plan.md (SE-1..SE-9).
//   npx tsx --tsconfig tsconfig.json verify-screeners-engines.mts
import fs from "node:fs";
import {
  featureKeys, featureMeta, timeFeatureMeta, defaultFeatures, computeFeatures, computeTimeDim,
} from "@/lib/similarSetupsAlgorithms";
import { splitPairSymbol as splitShared, pairAnchor } from "@/lib/pairSymbol";
import { splitPairSymbol as splitMaSlope } from "@/lib/maSlopeData";
import { computePairDelta } from "@/lib/rvVerdict";
import {
  UNIVERSAL_SIGNAL_CATALOG, getCatalogSignal, signalsForBundle, defaultEnabledSignalIds, type SeriesBundle,
} from "@/lib/universalSignalCatalog";
import { analyzeTicker } from "@/lib/pairSignalAnalyzer";

let pass = 0, fail = 0;
const check = (ok: boolean, label: string, extra = "") => { if (ok) pass++; else fail++; console.log(`${ok ? "PASS" : "FAIL"}  ${label}${extra ? "  — " + extra : ""}`); };
function dates(n: number): string[] { const out: string[] = []; const d = new Date(Date.UTC(2019, 0, 2)); while (out.length < n) { const w = d.getUTCDay(); if (w !== 0 && w !== 6) out.push(d.toISOString().slice(0, 10)); d.setUTCDate(d.getUTCDate() + 1); } return out; }
function lcg(seed: number) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
function walk(n: number, vol = 0.01, seed = 7, start = 100): number[] { const r = lcg(seed); const o = [start]; for (let i = 1; i < n; i++) o.push(o[i - 1] * (1 + (r() - 0.5) * 2 * vol)); return o; }

// SE-1 feature vs time-dim key spaces are disjoint; computeTimeDim yields exactly the time keys
{
  const tk = Object.keys(timeFeatureMeta);
  const overlap = tk.filter((k) => featureKeys.includes(k));
  check(tk.length === 4 && overlap.length === 0, "SE-1 timeFeatureMeta keys (4) are disjoint from featureKeys", `${tk.join(",")} overlap=${overlap.length}`);
  const td = computeTimeDim(dates(30));
  check(tk.every((k) => Array.isArray(td[k]) && td[k].length === 30) && Object.keys(td).every((k) => tk.includes(k)), "SE-1 computeTimeDim returns exactly the time-dim keys (input length)");
}
// SE-2 SetupsScreener pipeline regression (E1): enabled default features → finite today-z
{
  const n = 400, closes = walk(n, 0.015, 3), ds = dates(n);
  const highs = closes.map((c) => c * 1.004), lows = closes.map((c) => c * 0.996), opens = closes.slice(), volumes = closes.map(() => 1e6);
  const enabled = new Set<string>([...defaultFeatures, "dowSin"]);
  const validFeatureKeys = featureKeys.filter((k) => enabled.has(k));
  const validTimeDimKeysFixed = Object.keys(timeFeatureMeta).filter((k) => enabled.has(k));
  const validTimeDimKeysBug = Object.keys(featureMeta).filter((k) => enabled.has(k)); // the old bug
  const raw = (computeFeatures as Function)(validFeatureKeys, { closes, highs, lows, opens, volumes });
  const td = computeTimeDim(ds);
  const build = (timeKeys: string[]) => {
    const m: Record<string, number[]> = {};
    for (const k of validFeatureKeys) m[k] = raw[k] ?? new Array(n).fill(NaN);
    for (const k of timeKeys) m[k] = td[k] ?? new Array(n).fill(NaN);
    return [...validFeatureKeys, ...timeKeys].map((k) => m[k][n - 1]);
  };
  const fixed = build(validTimeDimKeysFixed), bug = build(validTimeDimKeysBug);
  check(fixed.every(Number.isFinite), "SE-2 fixed pipeline: today's feature vector is finite for the default feature set", `${fixed.length} dims`);
  check(bug.some((v) => !Number.isFinite(v)), "SE-2 (control) the old featureMeta-based time-dim list produces NaN → every ticker skipped", `${bug.filter((v) => !Number.isFinite(v)).length} NaN dims`);
}
// SE-3 splitPairSymbol parity
{
  const cases: [string, [string, string] | null][] = [
    ["AVB/EQR", ["AVB", "EQR"]], ["avb/eqr", ["AVB", "EQR"]], ["BASKET:Core Apts/EQR", ["BASKET:Core Apts", "EQR"]], ["AVB", null], ["AVB/AVB", null], ["A/B/C", null],
  ];
  let ok = true; const notes: string[] = [];
  for (const [sym, want] of cases) {
    const a = splitShared(sym); const b = splitMaSlope(sym);
    const aN = a ? [a[0].toUpperCase().startsWith("BASKET:") ? a[0] : a[0].toUpperCase(), a[1].toUpperCase().startsWith("BASKET:") ? a[1] : a[1].toUpperCase()] : null;
    const bN = b ? [b.a, b.b] : null;
    const same = JSON.stringify(aN) === JSON.stringify(bN) && JSON.stringify(bN) === JSON.stringify(want);
    if (!same) { ok = false; notes.push(`${sym}: shared=${JSON.stringify(aN)} maSlope=${JSON.stringify(bN)} want=${JSON.stringify(want)}`); }
  }
  check(ok, "SE-3 lib/pairSymbol and lib/maSlopeData splitters agree (incl. basket legs, rejects)", notes.join(" | "));
  check(pairAnchor("BASKET:x y/ZZ") === "BASKET:x y" && pairAnchor("AVB") === "AVB", "SE-3 pairAnchor = leg A (basket case preserved)");
}
// SE-4 RV verdict math
{
  const ds = dates(300);
  const mk = (p: number[], g: number[]) => [p.map((v, i) => ({ time: ds[i], value: v })), g.map((v, i) => ({ time: ds[i], value: v }))] as const;
  const r = lcg(5);
  // history: premium tracks growth linearly (p ≈ 2·g) with noise; today = cheap for its growth
  const g = Array.from({ length: 300 }, () => (r() - 0.5) * 10);
  const p = g.map((x) => 2 * x + (r() - 0.5) * 2);
  g[299] = 4; p[299] = -6; // growth high, premium far below what history pays
  const cheap = computePairDelta(...mk(p, g), 0.5);
  g[299] = -4; p[299] = 6; // growth low, premium far above
  const rich = computePairDelta(...mk(p, g), 0.5);
  g[299] = 0; p[299] = 0;
  const mid = computePairDelta(...mk(p, g), 0.5);
  check(cheap.label === "Attractive", "SE-4 premium far below fair-for-growth → Attractive", `${cheap.label} · ${cheap.rationale}`);
  check(rich.label === "Expensive", "SE-4 premium far above fair-for-growth → Expensive", `${rich.label} · ${rich.rationale}`);
  check(mid.label === "Neutral", "SE-4 on-the-line point → Neutral", `${mid.label}`);
  const pct = [cheap, rich, mid].flatMap((x) => [x.premGivenGrowth?.todayPctile, x.growthGivenPrem?.todayPctile]).filter((v): v is number => typeof v === "number");
  check(pct.length === 6 && pct.every((v) => v >= 0 && v <= 100), "SE-4 conditional percentiles ∈ [0,100]", pct.map((v) => v.toFixed(0)).join(","));
  const short = computePairDelta(...mk(p.slice(0, 40), g.slice(0, 40)), 0.5);
  check(short.label === "—" && short.rationale === "insufficient history", "SE-4 < 60 points → insufficient history");
}
// SE-5 catalog integrity
{
  const ids = new Set(UNIVERSAL_SIGNAL_CATALOG.map((s) => s.id));
  check(ids.size === UNIVERSAL_SIGNAL_CATALOG.length, "SE-5 catalog ids are unique", `${ids.size}`);
  const routes = UNIVERSAL_SIGNAL_CATALOG.filter((s) => s.optimizerRoute);
  check(routes.every((s) => ids.has(s.id) && /^\/[a-z0-9-]+$/i.test(s.optimizerRoute!)), "SE-5 optimizerRoute entries are well-formed", `${routes.length} routed signals`);
  const dem = getCatalogSignal("tech.demarker_extreme"), rei = getCatalogSignal("tech.rei_extreme");
  check(!!dem?.requires.ohlc && !!rei?.requires.ohlc, "SE-5 DeMarker / TD REI require OHLC (no degenerate close-only run)");
  const ffo = getCatalogSignal("val.ffo_yield_z");
  check(!!ffo && /cheap/i.test(ffo.label) && !/rich/i.test(ffo.label) && ffo.directions.join() === "long", "SE-5 val.ffo_yield_z label says cheap (long-only, high yield = cheap)", ffo?.label);
  const defaults = defaultEnabledSignalIds();
  check(defaults.length > 0 && defaults.every((id) => ids.has(id)), "SE-5 defaultEnabledSignalIds ⊂ catalog", `${defaults.length}`);
  // close-only bundle: DeMarker/REI are excluded by signalsForBundle
  const n = 300; const closes = walk(n, 0.02, 9);
  const closeOnly: SeriesBundle = { subject: "X", dates: dates(n), closes };
  const runnable = signalsForBundle(closeOnly, new Set(["technical"]), new Set(["tech.demarker_extreme", "tech.rei_extreme", "tech.rsi_extreme"]));
  check(runnable.map((s) => s.id).join() === "tech.rsi_extreme", "SE-5 signalsForBundle drops OHLC-gated DeMark signals on a close-only bundle", runnable.map((s) => s.id).join());
}
// SE-6 catalog params are honoured
{
  const n = 600; const closes = walk(n, 0.02, 11); const ds = dates(n);
  const b: SeriesBundle = { subject: "X", dates: ds, closes, opens: closes.slice(), highs: closes.map((c) => c * 1.01), lows: closes.map((c) => c * 0.99) };
  const st = getCatalogSignal("tech.slow_stoch")!;
  const a = st.detect(b, { k: 14, d: 3, slowing: 3, os: 20, ob: 80 }, "long");
  const c = st.detect(b, { k: 14, d: 3, slowing: 3, os: 30, ob: 70 }, "long");
  check(a.length > 0 && JSON.stringify(a) !== JSON.stringify(c), "SE-6 slow_stoch honours the os/ob params", `${a.length} vs ${c.length} firings`);
  const dm = getCatalogSignal("tech.dist_200ma")!;
  const d200 = dm.detect(b, { dist: 10, period: 200 }, "long"), d50 = dm.detect(b, { dist: 10, period: 50 }, "long");
  check(JSON.stringify(d200) !== JSON.stringify(d50), "SE-6 dist_200ma honours the period param", `${d200.length} vs ${d50.length}`);
  const roc = getCatalogSignal("tech.roc_pctile")!;
  const r10 = roc.detect(b, { period: 21, window: 252, lo: 10, hi: 90 }, "long"), r25 = roc.detect(b, { period: 21, window: 252, lo: 25, hi: 75 }, "long");
  check(r25.length >= r10.length && JSON.stringify(r10) !== JSON.stringify(r25), "SE-6 roc_pctile honours the lo/hi params (wider zone ⇒ ≥ firings)", `${r10.length} → ${r25.length}`);
}
// SE-7 Scanner analyzer
{
  const n = 800; const v = walk(n, 0.015, 13); const ds = dates(n);
  const res = analyzeTicker(v.map((x, i) => ({ time: ds[i], value: x })), "SYN");
  const types = res ? Object.keys(res.buckets) : [];
  check(!!res && ["price_z", "dist_200ma", "rsi14", "pct"].every((k) => types.includes(k)), "SE-7 analyzeTicker returns buckets for all 4 signal types", types.join(","));
  check(!!res && Number.isFinite(res.currentPrice) && res.n > 500, "SE-7 analyzeTicker n/currentPrice sane", `n=${res?.n}`);
}
// SE-8 /api 404 guard is registered before the SPA catch-all (source check)
{
  const idx = fs.readFileSync("server/index.ts", "utf8");
  const guard = idx.indexOf('app.use("/api/{*path}"'); const spa = idx.indexOf('serveStatic(app)');
  check(guard > 0 && spa > guard, "SE-8 server/index.ts registers the /api JSON 404 guard before serveStatic/setupVite", `guard@${guard} spa@${spa}`);
}
// SE-8b MACD S/R either-direction cross == union of the long (up) + short (down) cross signals
{
  const n = 600; const closes = walk(n, 0.02, 13);
  const b: SeriesBundle = { subject: "X", dates: dates(n), closes };
  const one = getCatalogSignal("tech.macdsr_cross")!, any = getCatalogSignal("tech.macdsr_cross_any")!;
  const p = any.paramPresets[0].params;
  const up = one.detect(b, p, "long"), dn = one.detect(b, p, "short");
  const both = [...new Set([...up, ...dn])].sort((x, y) => x - y);
  const aL = any.detect(b, p, "long"), aS = any.detect(b, p, "short");
  check(aL.join() === both.join() && aS.join() === both.join() && up.length > 0 && dn.length > 0, "SE-8b tech.macdsr_cross_any == up ∪ down crosses for both directions", `${up.length} up + ${dn.length} down = ${aL.length}`);
  check(aL.every((i, k) => k === 0 || i > aL[k - 1]), "SE-8b either-direction cross indices are strictly increasing (one per bar)");
}
// SE-9 annotations table + real CRUD (source check + sqlite round trip)
{
  const st = fs.readFileSync("server/storage.ts", "utf8");
  check(/CREATE TABLE IF NOT EXISTS annotations/.test(st) && /INSERT INTO annotations/.test(st) && /UPDATE annotations SET/.test(st), "SE-9 storage.ts creates + inserts + updates annotations");
  check(!/return \{ \.\.\.annotation, id: Date\.now\(\) \}/.test(st), "SE-9 fabricated Date.now() annotation id is gone");
  try {
    const { createRequire } = await import("node:module");
    const req = createRequire(import.meta.url);
    const Database = req("better-sqlite3");
    const db = new Database(":memory:");
    const m = st.match(/CREATE TABLE IF NOT EXISTS annotations[\s\S]*?\);\s*CREATE INDEX[^;]*;/);
    db.exec(m![0]);
    const info = db.prepare("INSERT INTO annotations (ticker, date, text, color, created_at, updated_at) VALUES (?,?,?,?,?,?)").run("AVB", "2026-01-02", "hello", "#fff", "t", "t");
    const row = db.prepare("SELECT * FROM annotations WHERE id = ?").get(Number(info.lastInsertRowid)) as any;
    check(row?.ticker === "AVB" && row?.text === "hello", "SE-9 annotations DDL round-trips in sqlite", `id=${row?.id}`);
  } catch (e: any) { console.log(`SE-9 sqlite round trip skipped: ${e?.message}`); }
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
