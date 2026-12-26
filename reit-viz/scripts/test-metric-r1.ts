// R1 of docs/metric-expansion-partial-plan.md: P1 Earnings reaction (post-print path on a
// metric) and P2 Drivers (re-rate as Y).
//   • a planted post-print metric path comes out right: an FFO FY2 revision of +3% within 10
//     days (% change) and a Dividend Yield +25bp (level change), measured from the bar BEFORE
//     the reaction bar, through buildPrintEvents / summarizePrints and the sparse-point alignment
//   • THE ×100 GOTCHA: getMetricSeries hands Dividend Yield over ×100, so 4.00 → 4.40 reads +40bp
//     (clientSeriesChangeSpec / metricView().spec, never the server's decimal spec)
//   • Follow / Fade is hidden on a metric (measureVerdict → null; the page renders no verdict)
//   • Drivers: a synthetic Y = 2 × X-z (planted as a metric jump across the print) recovers a
//     slope of 2 in metric units, per ticker and pooled
//   • no lookahead: the metric is read as of each date, and perturbing the future never changes a
//     past window
//   • price outputs bit-identical to verbatim copies of the pre-R1 code (buildPrintEvents,
//     summarizePrints, Drivers' reactionsOf) and price headers unchanged
// Run: npx tsx scripts/test-metric-r1.ts
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildPrintEvents, summarizePrints, alignMeasure, metricChangeAt, measureVerdict, verdictFor, measureKey, EARNINGS_HORIZONS,
  type PrintEvent, type PrintInputs, type PrintMeasure, type RunUpBars,
} from "../client/src/lib/earningsReaction";
import { computeHorizonStats, type HorizonStats } from "../client/src/lib/eventStudy";
import { computeDrivers, metricReactionsOf, reactionsOf, type DriverInputs, type DriverPrint, type DriverTickerInputs } from "../client/src/lib/fundamentalDrivers";
import { clientSeriesChangeSpec } from "../client/src/lib/metricChangeClient";
import { metricView, upVerb } from "../client/src/lib/metricView";
import { changeBy } from "../shared/metricChange";
import { earnHead, fwdHead } from "../client/src/lib/earningsColumns";
import { fsHead } from "../client/src/lib/forwardStatsColumns";
import { driversHead, driversObsHeads } from "../client/src/lib/driversColumns";

const __dirname = dirname(fileURLToPath(import.meta.url));
let fails = 0;
const check = (name: string, ok: boolean, extra = "") => { console.log(`${ok ? "ok  " : "FAIL"} ${name}${extra ? " — " + extra : ""}`); if (!ok) fails++; };
const near = (a: number | null | undefined, b: number, eps = 1e-9) => a != null && Number.isFinite(a) && Math.abs(a - b) < eps;
const same = (a: unknown, b: unknown) => JSON.stringify(a, (_k, v) => (typeof v === "number" && !Number.isFinite(v) ? `#${v}` : v)) === JSON.stringify(b, (_k, v) => (typeof v === "number" && !Number.isFinite(v) ? `#${v}` : v));

function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const gaussOf = (r: () => number) => () => { const u = Math.max(r(), 1e-12), v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
function weekdays(from: string, n: number): string[] {
  const out: string[] = []; for (let t = Date.parse(from + "T00:00:00Z"); out.length < n; t += 864e5) { const d = new Date(t); if (d.getUTCDay() % 6) out.push(d.toISOString().slice(0, 10)); }
  return out;
}

// ════════════════════════════════════════════════════════════════════════════
// Verbatim copies of the pre-R1 code (git HEAD 84d3c48): earningsReaction's buildPrintEvents /
// summarizePrints / reactionBarIndex and fundamentalDrivers' reactionsOf / benchReturn.
// ════════════════════════════════════════════════════════════════════════════
const OLD = (() => {
type ReportTiming = "bmo" | "amc" | "unknown";
type SurpriseBasis = "revision" | "fmp" | "reported";
type ReportedSurpriseKind = "nq" | "fy" | "yoy";
const RUNUP_WINDOWS = [5, 10, 20] as const;
function firstBarAtOrAfter(dates: string[], d: string): number {
  let lo = 0, hi = dates.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (dates[mid] < d) lo = mid + 1; else hi = mid; }
  return lo;
}
function reactionBarIndex(date: string, timing: "bmo" | "amc", dates: string[]): number | null {
  const i = firstBarAtOrAfter(dates, date);
  if (i >= dates.length) return null;
  if (timing === "bmo") return i;
  const j = dates[i] === date ? i + 1 : i;
  return j < dates.length ? j : null;
}
const pct = (a: number, b: number) => (b > 0 && a > 0 ? (a / b - 1) * 100 : NaN);
function buildPrintEvents(input: PrintInputs): PrintEvent[] {
  const horizons = [...(input.horizons ?? EARNINGS_HORIZONS)];
  const maxH = Math.max(...horizons);
  const { dates, closes } = input;
  const n = dates.length;
  const rawCloses = input.rawCloses && input.rawCloses.length === n ? input.rawCloses : null;
  const opens = input.opens && input.opens.length === n ? input.opens : null;
  // Majority timing among known rows (fallback for unknown ones).
  let bmo = 0, amc = 0;
  for (const p of input.prints) { if (p.time === "bmo") bmo++; else if (p.time === "amc") amc++; }
  const majority: "bmo" | "amc" | null = bmo === 0 && amc === 0 ? null : amc >= bmo ? "amc" : "bmo";
  const out: PrintEvent[] = [];
  const seen = new Set<number>();
  const sorted = [...input.prints].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  for (const p of sorted) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(p.date)) continue;
    let timing: ReportTiming = p.time === "bmo" || p.time === "amc" ? p.time : "unknown";
    let inferred = false;
    let r: number | null;
    if (timing !== "unknown") r = reactionBarIndex(p.date, timing, dates);
    else if (majority) { r = reactionBarIndex(p.date, majority, dates); timing = majority; inferred = true; }
    else {
      const a = reactionBarIndex(p.date, "bmo", dates), b = reactionBarIndex(p.date, "amc", dates);
      const mv = (i: number | null) => (i != null && i >= 1 ? Math.abs(pct(closes[i], closes[i - 1])) : -1);
      r = mv(b) > mv(a) ? b : a;
      timing = r === b && b !== a ? "amc" : "bmo";
      inferred = true;
    }
    if (r == null || r < 1 || seen.has(r)) continue;
    const reactionRet = pct(closes[r], closes[r - 1]);
    if (!Number.isFinite(reactionRet)) continue;
    seen.add(r);
    const gapRet = opens ? pct(opens[r], (rawCloses ?? closes)[r - 1]) : NaN;
    const runUp = {} as Record<RunUpBars, number | null>;
    for (const k of RUNUP_WINDOWS) { const v = r - 1 - k >= 0 ? pct(closes[r - 1], closes[r - 1 - k]) : NaN; runUp[k] = Number.isFinite(v) ? v : null; }
    const fwd: Record<number, number | null> = {};
    for (const h of horizons) { const v = r + h < n ? pct(closes[r + h], closes[r]) : NaN; fwd[h] = Number.isFinite(v) ? v : null; }
    const path: number[] = [];
    for (let d = 0; d <= maxH; d++) path.push(r + d < n ? pct(closes[r + d], closes[r]) : NaN);
    const sp = (act: number | null | undefined, est: number | null | undefined) =>
      act != null && est != null && Number.isFinite(act) && Number.isFinite(est) && est !== 0 ? ((act - est) / Math.abs(est)) * 100 : null;
    const epsSurprisePct = sp(p.epsActual, p.epsEstimated);
    let surprisePct: number | null = null, surpriseBars: number | null = null, surprisePre: number | null = null, surprisePost: number | null = null;
    let surpriseKind: ReportedSurpriseKind | null = null;
    const basis: SurpriseBasis = input.surpriseBasis ?? (input.consensus ? "revision" : "fmp");
    if (basis === "fmp") surprisePct = epsSurprisePct;
    else if (basis === "reported") {
      const s = input.reported?.(p.date, r) ?? null;
      if (s) { surprisePct = s.pct; surpriseKind = s.kind; surprisePre = s.base; surprisePost = s.actual; }
    }
    else if (input.consensus && input.consensus.values.length === n) {
      const cv = input.consensus.values;
      const pre = cv[r - 1];
      let j = Math.min(n - 1, r - 1 + Math.max(1, input.consensus.bars));
      while (j >= r && cv[j] == null) j--;
      const post = j >= r ? cv[j] : null;
      if (pre != null && post != null && Number.isFinite(pre) && Number.isFinite(post) && Math.abs(pre) > 1e-9) {
        surprisePct = ((post - pre) / Math.abs(pre)) * 100; surpriseBars = j - (r - 1); surprisePre = pre; surprisePost = post;
      }
    }
    out.push({
      ticker: input.ticker, reportDate: p.date, timing, timingInferred: inferred, reactionIdx: r, reactionDate: dates[r],
      reactionRet, gapRet: Number.isFinite(gapRet) ? gapRet : null, runUp, fwd, path,
      epsSurprisePct, revSurprisePct: sp(p.revenueActual, p.revenueEstimated),
      epsActual: p.epsActual ?? null, epsEstimated: p.epsEstimated ?? null,
      surprisePct, surpriseBars, surprisePre, surprisePost, surpriseKind,
    });
  }
  return out;
}
interface PrintSummary { n: number; stats: HorizonStats[]; baselinePrints: HorizonStats[]; baselineAllDays: HorizonStats[]; avgPath: Array<{ day: number; cumret: number; n: number }>; horizons: number[] }
function summarizePrints(
  matched: PrintEvent[],
  allPrints: PrintEvent[],
  horizons: readonly number[] = EARNINGS_HORIZONS,
  allDays?: { closes: number[] } | null,
): PrintSummary {
  const hs = [...horizons];
  const col = (evs: PrintEvent[], h: number) => evs.map((e) => e.fwd[h]).filter((v): v is number => v != null && Number.isFinite(v));
  const stats = hs.map((h) => computeHorizonStats(col(matched, h), h));
  const baselinePrints = hs.map((h) => computeHorizonStats(col(allPrints, h), h));
  let baselineAllDays: HorizonStats[];
  if (allDays && allDays.closes.length) {
    const c = allDays.closes;
    baselineAllDays = hs.map((h) => {
      const arr: number[] = [];
      for (let i = 0; i + h < c.length; i++) { const v = pct(c[i + h], c[i]); if (Number.isFinite(v)) arr.push(v); }
      return computeHorizonStats(arr, h);
    });
  } else baselineAllDays = hs.map((h) => computeHorizonStats([], h));
  const maxH = Math.max(...hs);
  const avgPath: PrintSummary["avgPath"] = [];
  for (let d = 0; d <= maxH; d++) {
    let sum = 0, cnt = 0;
    for (const e of matched) { const v = e.path[d]; if (v != null && Number.isFinite(v)) { sum += v; cnt++; } }
    avgPath.push({ day: d, cumret: cnt ? sum / cnt : 0, n: cnt });
  }
  return { n: matched.length, stats, baselinePrints, baselineAllDays, avgPath, horizons: hs };
}
// fundamentalDrivers (pre-R1)
type DriverHorizon = "react" | "gap" | "d5" | "d20" | "d60";
const DRIVER_HORIZONS: DriverHorizon[] = ["react", "gap", "d5", "d20", "d60"];
const HORIZON_BARS: Record<DriverHorizon, number | null> = { react: 0, gap: null, d5: 5, d20: 20, d60: 60 };
function benchReturn(bench: { dates: string[]; closes: number[] } | null, reactionDate: string, h: number | null): number | null {
  if (!bench || h == null) return null;
  // the benchmark bar on/just before the reaction date
  let r = -1;
  for (let i = bench.dates.length - 1; i >= 0; i--) if (bench.dates[i] <= reactionDate) { r = i; break; }
  if (r < 1 || r + h >= bench.closes.length) return null;
  const a = bench.closes[r - 1], b = bench.closes[r + h];
  return a > 0 && b > 0 ? (b / a - 1) * 100 : null;
}
function reactionsOf(ev: PrintEvent, bench: { dates: string[]; closes: number[] } | null): { y: DriverPrint["y"]; yExcess: DriverPrint["yExcess"] } {
  const chain = (h: number): number | null => { const f = ev.fwd[h]; return f == null || !Number.isFinite(f) ? null : ((1 + ev.reactionRet / 100) * (1 + f / 100) - 1) * 100; };
  const y: DriverPrint["y"] = { react: ev.reactionRet, gap: ev.gapRet, d5: chain(5), d20: chain(20), d60: chain(60) };
  const yExcess = {} as DriverPrint["yExcess"];
  for (const h of DRIVER_HORIZONS) {
    const v = y[h], b = h === "gap" ? null : benchReturn(bench, ev.reactionDate, HORIZON_BARS[h]);
    yExcess[h] = v == null || b == null ? null : v - b;
  }
  return { y, yExcess };
}
return { buildPrintEvents, summarizePrints, reactionsOf };
})();

// ── synthetic market: ~3 years of bars, a print every ~63 bars ───────────────
const N = 800;
const dates = weekdays("2021-01-04", N);
const r1 = rng(7), g1 = gaussOf(r1);
const closes: number[] = []; const opens: number[] = []; const rawCloses: number[] = [];
{ let p = 50; for (let i = 0; i < N; i++) { opens.push(p * (1 + 0.003 * g1())); p *= Math.exp(0.015 * g1()); closes.push(p * 0.98); rawCloses.push(p); } }
const printIdx: number[] = []; for (let i = 40; i < N - 70; i += 63) printIdx.push(i);
const prints: PrintInputs["prints"] = printIdx.map((i, k) => ({ date: dates[i], time: (k % 3 === 0 ? "amc" : k % 3 === 1 ? "bmo" : null) as "amc" | "bmo" | null, epsActual: 1 + 0.1 * g1(), epsEstimated: 1 }));
const consensus = { values: closes.map((c, i) => (i % 7 === 3 ? null : 3 + i * 0.001)), bars: 3 };
const baseInput: PrintInputs = { ticker: "TST", dates, closes, rawCloses, opens, prints, consensus };

// ════════════════════════════════════════════════════════════════════════════
// 1. Price bit-identical (Earnings + Drivers)
// ════════════════════════════════════════════════════════════════════════════
{
  const oldEv = OLD.buildPrintEvents(baseInput);
  const newEv = buildPrintEvents(baseInput);
  check("price: buildPrintEvents bit-identical to pre-R1", same(oldEv, newEv), `${newEv.length} prints`);
  check("price: measure null / length-mismatched measure → still bit-identical",
    same(oldEv, buildPrintEvents({ ...baseInput, measure: null })) && same(oldEv, buildPrintEvents({ ...baseInput, measure: { values: [1, 2, 3], spec: clientSeriesChangeSpec("P/FFO FY2") } })));
  const fmpOnly = { ...baseInput, consensus: null, surpriseBasis: "fmp" as const };
  check("price: buildPrintEvents (FMP basis) bit-identical", same(OLD.buildPrintEvents(fmpOnly), buildPrintEvents(fmpOnly)));
  const half = newEv.filter((_, i) => i % 2 === 0);
  check("price: summarizePrints (all-days baseline) bit-identical", same(OLD.summarizePrints(half, newEv, EARNINGS_HORIZONS, { closes }), summarizePrints(half, newEv, EARNINGS_HORIZONS, { closes })));
  check("price: summarizePrints (no baseline, one horizon) bit-identical", same(OLD.summarizePrints(half, newEv, [14]), summarizePrints(half, newEv, [14])));
  check("price: summarizePrints with measure=null bit-identical", same(OLD.summarizePrints(half, newEv, EARNINGS_HORIZONS, { closes }), summarizePrints(half, newEv, EARNINGS_HORIZONS, { closes }, null)));
  const bench = { dates, closes: closes.map((c, i) => c * (1 + 0.0005 * i)) };
  check("price: Drivers reactionsOf bit-identical (with and without benchmark)",
    newEv.every((e) => same(OLD.reactionsOf(e, bench), reactionsOf(e, bench)) && same(OLD.reactionsOf(e, null), reactionsOf(e, null))));
  check("price: measureKey empty on price (price cache keys unchanged)", measureKey(null) === "" && measureKey({ metric: "close" }) === "" && measureKey({ metric: "P/FFO FY2", mode: "pct" }) === "P/FFO FY2|pct");
  check("price: measureVerdict(price) = verdictFor", half.every((e) => {
    const s = summarizePrints(half, newEv, [14]).stats[0];
    return measureVerdict(false, e.reactionRet, s, 3) === verdictFor(e.reactionRet, s, 3);
  }));
}

// Price headers unchanged.
{
  const pc = { h: 14, sLabel: "FFO FY1 revision +3d", upcoming: false };
  check("price headers: Earnings Screen / matched unchanged",
    earnHead("median", pc).label === "Median fwd 14d %" && earnHead("pUp", pc).label === "% up 14d" && earnHead("edge", pc).label === "vs all prints 14d (pp)"
    && earnHead("driftSoFar", pc).label === "Since reaction %" && earnHead("runUp10", pc).label === "10d before %" && earnHead("reactionRet", pc).label === "Reaction day %"
    && fwdHead(10).label === "Fwd 10d %" && fwdHead(10, null).label === "Fwd 10d %",
    [earnHead("median", pc).label, earnHead("pUp", pc).label, earnHead("edge", pc).label].join(" | "));
  check("price hints: reaction day / gap / timing hints unchanged (no price-only note)",
    same(earnHead("reactionRet", pc).hint, { does: "Return from the close before the report to the close of the reaction bar (BMO: the report day; AMC: the next trading day).", read: "The print's verdict from the market; matching uses this." })
    && same(earnHead("gapRet", pc).hint, { does: "Gap from the prior close to the reaction bar's open." }));
  const fc = { counted: "matched prints with this horizon available", from: "the reaction close" };
  check("price headers: Playbook stats unchanged",
    fsHead("anyDayMedian", fc).label === "Any-day median %" && fsHead("allPrintsMedian", fc).label === "All-prints median %" && fsHead("vsAllPrints", fc).label === "vs all prints (pp)"
    && fsHead("median", fc).label === "Median return %" && fsHead("pUp", fc).label === "% up");
  check("price headers: Drivers unchanged",
    driversHead("slope", { y: "Reaction day", pooled: false }).label === "Reaction per +1σ %" && driversHead("implied", { y: "Reaction day", pooled: false }).label === "Implied reaction %"
    && driversObsHeads("%", "Reaction day", false).y.label === "Reaction %" && same(driversObsHeads("%", "Reaction day", false), driversObsHeads("%", "Reaction day", false, null)));
}

// ════════════════════════════════════════════════════════════════════════════
// 2. ×100 yield gotcha
// ════════════════════════════════════════════════════════════════════════════
{
  const spec = clientSeriesChangeSpec("Dividend Yield");
  check("×100: Dividend Yield (client units) 4.00 → 4.40 = +40bp", spec.mode === "level" && spec.unit === "bp" && near(changeBy(4.0, 4.4, spec), 40, 1e-6), `${changeBy(4.0, 4.4, spec)} ${spec.unit}`);
  check("×100: metricView('Dividend Yield').spec is the same client spec", same(metricView("Dividend Yield").spec, spec));
  const ms: PrintMeasure = { values: [4.0, 4.0, 4.4], spec };
  check("×100: metricChangeAt on client units = +40bp", near(metricChangeAt(ms, 0, 2), 40, 1e-6));
}

// ════════════════════════════════════════════════════════════════════════════
// 3. Planted post-print paths: FY2 revision +3% within 10d (%), Dividend Yield +25bp (bp)
// ════════════════════════════════════════════════════════════════════════════
{
  const events = buildPrintEvents(baseInput);
  const rIdx = events.map((e) => e.reactionIdx);
  // FFO FY2 stored as SPARSE points (only when it changes, like a step-held estimate): flat before
  // each print, +1% two bars after the reaction bar, +3% total (vs the pre-print value) by bar +6.
  const ffoPts: { time: string; value: number }[] = [{ time: dates[0], value: 3 }];
  let lvl = 3;
  for (const r of rIdx) {
    const pre = lvl;
    ffoPts.push({ time: dates[r + 2], value: pre * 1.01 });
    lvl = pre * 1.03; ffoPts.push({ time: dates[r + 6], value: lvl });
  }
  const ffoSpec = clientSeriesChangeSpec("FFO FY2");
  check("FY2: default change rule is % change", ffoSpec.mode === "pct" && ffoSpec.unit === "%");
  const ffoVals = alignMeasure(dates, ffoPts);
  const ffoMs: PrintMeasure = { values: ffoVals, spec: ffoSpec };
  const evM = buildPrintEvents({ ...baseInput, measure: ffoMs });
  const full = evM.filter((e) => e.fwd[10] != null);
  check("FY2: same prints / reaction bars as price (print dates stay authoritative)", same(evM.map((e) => [e.reportDate, e.reactionIdx, e.reactionRet, e.gapRet, e.timing]), events.map((e) => [e.reportDate, e.reactionIdx, e.reactionRet, e.gapRet, e.timing])));
  check("FY2: Fwd 10d = +3% on every print", full.length >= 8 && full.every((e) => near(e.fwd[10], 3, 1e-9)), `${full.length} prints, e.g. ${full[0]?.fwd[10]}`);
  check("FY2: Fwd 1d = 0 (revision not yet in), path day 2 = +1%, day 6 = +3%", full.every((e) => near(e.fwd[1], 0) && near(e.path[2], 1, 1e-9) && near(e.path[6], 3, 1e-9) && near(e.path[0], 0)));
  check("FY2: run-up stays the PRICE run-up", same(evM.map((e) => e.runUp), events.map((e) => e.runUp)));
  const sum = summarizePrints(full, evM, EARNINGS_HORIZONS, null, ffoMs);
  const s10 = sum.stats.find((s) => s.horizon === 10)!;
  check("FY2: matched median 10d = +3%, % rose = 100%", near(s10.median, 3, 1e-9) && s10.pUp === 1, `median ${s10.median} pUp ${s10.pUp}`);
  check("FY2: avg path day 10 = +3%", near(sum.avgPath[10].cumret, 3, 1e-9));
  const bd10 = sum.baselineAllDays.find((s) => s.horizon === 10)!;
  check("FY2: any-day baseline reads the METRIC (mostly 0 change, median 0)", bd10.count > 500 && near(bd10.median, 0), `n ${bd10.count} median ${bd10.median}`);

  // Dividend Yield in client units (×100: 4.00 = 4.00%), +25bp across each print by bar +3.
  const dyVals: Array<number | null> = new Array(N).fill(null);
  let y = 4.0; let k = 0;
  for (let i = 0; i < N; i++) { if (k < rIdx.length && i === rIdx[k] + 3) { y += 0.25; k++; } dyVals[i] = y; }
  const dySpec = clientSeriesChangeSpec("Dividend Yield");
  const evY = buildPrintEvents({ ...baseInput, measure: { values: dyVals, spec: dySpec } }).filter((e) => e.fwd[10] != null);
  check("Yield: Fwd 10d = +25bp on every print", evY.length >= 8 && evY.every((e) => near(e.fwd[10], 25, 1e-6)), `e.g. ${evY[0]?.fwd[10]}bp`);
  check("Yield: Fwd 1d = 0bp, path day 3 = +25bp", evY.every((e) => near(e.fwd[1], 0, 1e-9) && near(e.path[3], 25, 1e-6)));

  // Headers on a metric.
  const v = metricView("Dividend Yield");
  const mc = { h: 10, sLabel: "x", upcoming: false, metric: v.metric, unit: v.unit, upVerb: upVerb(v) };
  check("headers: Fwd 10d (bp) / Median fwd 10d (bp) / % cheapened 10d / vs all prints 10d (bp)",
    fwdHead(10, mc).label === "Fwd 10d (bp)" && earnHead("median", mc).label === "Median fwd 10d (bp)" && earnHead("pUp", mc).label === `% ${upVerb(v)} 10d` && earnHead("edge", mc).label === "vs all prints 10d (bp)",
    [fwdHead(10, mc).label, earnHead("pUp", mc).label].join(" | "));
  check("headers: price-only columns carry the price-only note; run-up says (price)",
    /Price only/.test(earnHead("reactionRet", mc).hint.note ?? "") && /Price only/.test(earnHead("gapRet", mc).hint.note ?? "") && /Price only/.test(earnHead("timing", mc).hint.note ?? "") && earnHead("runUp10", mc).label === "10d before % (price)");
  const pv = metricView("P/FFO FY2");
  check("headers: P/FFO → '% richened' and Fwd 10d %", earnHead("pUp", { ...mc, metric: pv.metric, unit: pv.unit, upVerb: upVerb(pv) }).label === "% richened 10d" && fwdHead(10, { metric: pv.metric, unit: pv.unit }).label === "Fwd 10d %");
  const fcM = { from: "the close before the reaction bar", metric: v.metric, unit: v.unit, upVerb: upVerb(v) };
  check("headers: Playbook stats in bp", fsHead("median", fcM).label === "Median change (bp)" && fsHead("anyDayMedian", fcM).label === "Any-day median (bp)" && fsHead("allPrintsMedian", fcM).label === "All-prints median (bp)" && fsHead("vsAllPrints", fcM).label === "vs all prints (bp)");
}

// ════════════════════════════════════════════════════════════════════════════
// 4. Follow / Fade hidden on a metric
// ════════════════════════════════════════════════════════════════════════════
{
  const strong = computeHorizonStats(Array.from({ length: 30 }, (_, i) => 5 + (i % 3)), 14);
  check("Follow/Fade: a strong 'follow' sample on price…", verdictFor(3, strong, 10) === "follow" && measureVerdict(false, 3, strong, 10) === "follow");
  check("Follow/Fade: …is hidden (null) on a metric", measureVerdict(true, 3, strong, 10) === null && measureVerdict(true, -3, strong, 10) === null);
  const src = readFileSync(resolve(__dirname, "..", "client", "src", "pages", "eventlab", "EarningsFamily.tsx"), "utf8");
  check("Follow/Fade: page hides the Playbook badge and the Screen column on a metric, and blocks the alert",
    /runIsM \? \(\s*<span[^>]*data-testid="earnings-verdict-hidden"/.test(src) && /filter\(\(\[k\]\) => !\(scrIsM && k === "verdict"\)\)/.test(src) && /\{!scrIsM && <td/.test(src) && /!pairMode && !mView\.isPrice\) return \{ error:/.test(src));
}

// ════════════════════════════════════════════════════════════════════════════
// 5. Drivers: synthetic Y = 2 × X-z on a metric recovers slope ≈ 2 in metric units
// ════════════════════════════════════════════════════════════════════════════
{
  const spec = clientSeriesChangeSpec("Dividend Yield"); // bp: 0.01 points = 1bp
  const mkTicker = (ticker: string, seed: number, xScale: number): DriverTickerInputs => {
    const g = gaussOf(rng(seed));
    const P = 16, step = 40;
    const zs = Array.from({ length: P }, () => g());
    const m = zs.reduce((s, v) => s + v, 0) / P, sd = Math.sqrt(zs.reduce((s, v) => s + (v - m) ** 2, 0) / (P - 1));
    const z = zs.map((v) => (v - m) / sd); // standardised: sample σ = 1
    const vals: number[] = []; let lvl = 4.0; const rs: number[] = [];
    for (let k = 0; k < P; k++) rs.push(30 + k * step);
    let k = 0;
    for (let i = 0; i < 30 + P * step + 70; i++) { if (k < P && i === rs[k]) { lvl += (2 * z[k]) / 100; k++; } vals.push(lvl); }
    const ms: PrintMeasure = { values: vals, spec };
    const prints: DriverPrint[] = rs.map((r, j) => ({
      reportDate: `20${10 + Math.floor(j / 4)}-0${(j % 4) * 3 + 1}-15`.replace(/-0(1[0-2])-/, "-$1-"), reactionDate: "", period: "",
      ...{ y: metricReactionsOf(ms, r), yExcess: { react: null, gap: null, d5: null, d20: null, d60: null } },
      x: { occupancy: { yoy: 90 + xScale * z[j] } },
    }));
    return { ticker, concepts: { occupancy: { id: "occupancy", label: "Occupancy", group: "Operations" } }, headline: null, prints };
  };
  const A = mkTicker("AAA", 11, 1.5), B = mkTicker("BBB", 12, 6);
  check("Drivers: y on the reaction day = 2·z bp, gap null (price only)", A.prints.every((p) => p.y.gap === null && p.y.react != null) && near(A.prints[0].y.react, A.prints[0].y.d5!, 1e-9));
  const inputs: DriverInputs = { tickers: [A], benchmark: null, skipped: [], measure: { metric: "Dividend Yield", mode: "level", unit: "bp" } };
  const res = computeDrivers(inputs, { measure: "yoy", horizon: "react", control: false, minN: 6 });
  const row = res.rows.find((r) => r.concept === "occupancy")!;
  check("Drivers: slope ≈ 2 bp per +1σ, r = 1, t huge", row && near(row.slope, 2, 1e-6) && near(row.r, 1, 1e-9), `slope ${row?.slope} r ${row?.r}`);
  check("Drivers: implied re-rate for the latest reading = 2·z_latest bp", near(row.latest!.implied, row.obs[row.obs.length - 1].y, 1e-6));
  const res5 = computeDrivers(inputs, { measure: "yoy", horizon: "d5", control: false, minN: 6 });
  check("Drivers: +5d horizon (jump persists) also slope ≈ 2", near(res5.rows[0]?.slope, 2, 1e-6));
  const pooled = computeDrivers({ ...inputs, tickers: [A, B] }, { measure: "yoy", horizon: "react", control: false, minN: 6, pooled: true });
  const prow = pooled.rows.find((r) => r.concept === "occupancy")!;
  check("Drivers: pooled (within-name z) slope ≈ 2 bp; obs keep RAW readings", near(prow.slope, 2, 1e-6) && prow.obs.some((o) => Math.abs(o.x - 90) > 3), `slope ${prow?.slope}`);
  const v = metricView("Dividend Yield");
  check("Drivers headers: 'Re-rate per +1σ (bp)' / 'Implied re-rate (bp)' / obs 'Re-rate (bp)'",
    driversHead("slope", { y: "Dividend Yield change to Reaction day", pooled: false, metric: v.metric, unit: v.unit }).label === "Re-rate per +1σ (bp)"
    && driversHead("implied", { y: "x", pooled: false, metric: v.metric, unit: v.unit }).label === "Implied re-rate (bp)"
    && driversObsHeads("pts", "x", false, { metric: v.metric, unit: v.unit }).y.label === "Re-rate (bp)");
  const pv = metricView("P/FFO FY2");
  check("Drivers headers: P/FFO → 'Re-rate per +1σ (%)'", driversHead("slope", { y: "x", pooled: false, metric: pv.metric, unit: pv.unit }).label === "Re-rate per +1σ (%)");
}

// ════════════════════════════════════════════════════════════════════════════
// 6. No lookahead
// ════════════════════════════════════════════════════════════════════════════
{
  const pts = [{ time: dates[10], value: 1 }, { time: dates[20], value: 2 }, { time: dates[30], value: 3 }];
  const al = alignMeasure(dates, pts);
  check("lookahead: a point is first usable ON its own date, never the bar before", al[9] === null && al[10] === 1 && al[19] === 1 && al[20] === 2 && al[29] === 2 && al[30] === 3);
  const cut = alignMeasure(dates.slice(0, 25), pts);
  check("lookahead: cutting the dates (asOf) never reads a later point", same(cut, al.slice(0, 25)));
  // Perturb the metric's FUTURE after bar K: every forward window that ends before K is unchanged.
  const spec = clientSeriesChangeSpec("P/FFO FY2");
  const vals = closes.map((c) => c / 3);
  const K = 500;
  const pert = vals.map((v, i) => (i >= K ? v * 1.5 : v));
  const a = buildPrintEvents({ ...baseInput, measure: { values: vals, spec } });
  const b = buildPrintEvents({ ...baseInput, measure: { values: pert, spec } });
  let okWin = true, nCmp = 0;
  for (let i = 0; i < a.length; i++) for (const h of EARNINGS_HORIZONS) if (a[i].reactionIdx + h < K) { nCmp++; if (a[i].fwd[h] !== b[i].fwd[h]) okWin = false; }
  check("lookahead: perturbing the metric after bar K never changes a window ending before K", okWin && nCmp > 30, `${nCmp} windows`);
  const ys = a.map((e) => metricReactionsOf({ values: vals, spec }, e.reactionIdx)), yb = b.map((e) => metricReactionsOf({ values: pert, spec }, e.reactionIdx));
  check("lookahead: Drivers y windows ending before K unchanged", a.every((e, i) => (["react", "d5", "d20", "d60"] as const).every((h) => {
    const bars = h === "react" ? 0 : Number(h.slice(1));
    return e.reactionIdx + bars >= K || ys[i][h] === yb[i][h];
  })));
}

console.log(fails ? `\n${fails} FAIL` : "\nall R1 checks passed");
process.exit(fails ? 1 : 0);
