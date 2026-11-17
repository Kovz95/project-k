// Three open gaps closed after docs/metric-expansion-plan.md (2026-11-17):
//   1. ROC Optimizer, timeframe "monthly": runRocSweep used the MONTHLY bar index as a DAILY
//      index into rawCloses / priceCloses, so forward returns started at a date years before
//      the signal. Now weekly and monthly both map through downsampled.dailyIndexMap (the grid
//      sweep always did). Checked on an oscillating synthetic price where the start matters:
//      every 1M return = close[d + 21] / close[d] − 1 with d = the signal bar's own daily
//      index; the old reading (d = monthly index) is reproduced and shown different.
//      Daily and weekly runs: bit-identical to the HEAD-before-fix kernel (golden SHA-256;
//      regenerate: copy the old rocSweep.ts to a dir with "@/" imports rewritten to absolute
//      client/src paths, then OPEN_GAPS_OLD_DIR=<dir> npx tsx this file).
//   2. Opening Performance from a metric alert landed on price: lib/alertApplyMetric picks
//      the metric from the reopen config, else the alert spec's metric / change; absent = price.
//   3. Seasonal window filter labels (lib/seasonalWindows) follow the run's unit like the
//      headers: "(bp)" on a bp run, price labels unchanged.
// Run: npx tsx scripts/test-open-gaps-2026-11.ts
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import * as rocNew from "../client/src/lib/rocSweep";
import { weeklyDownsample } from "../client/src/lib/weeklyDownsample";
import { alertMetricOf, alertSpecMetricHint } from "../client/src/lib/alertApplyMetric";
import { SEASONAL_WINDOW_COLUMNS, seasonalWindowColumns } from "../client/src/lib/seasonalWindows";
import { swFilterLabel, swHeader } from "../client/src/lib/seasonalWindowColumns";

let failures = 0;
const check = (ok: boolean, msg: string) => { console.log(`${ok ? "ok  " : "FAIL"} ${msg}`); if (!ok) failures++; };

function businessDays(n: number, start = "2012-01-02"): string[] {
  const out: string[] = [];
  const d = new Date(start + "T00:00:00Z");
  while (out.length < n) {
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6) out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}
const N = 3000;
const dates = businessDays(N);
// Oscillating price (≈1-year cycle + a faster wiggle): forward returns depend on the start day.
const osc = dates.map((_, i) => 100 * Math.exp(0.25 * Math.sin((2 * Math.PI * i) / 250) + 0.04 * Math.sin(i / 9) + 0.0002 * i));

function rocPayload(series: number[], signalType: string, tf: "daily" | "weekly" | "monthly", extra: Record<string, any> = {}): any {
  const ds = weeklyDownsample({ dates, highs: series, lows: series, closes: series, adjCloses: series }, tf);
  const coarse = tf !== "daily";
  return {
    workingCloses: coarse ? ds.closes : series, workingDates: coarse ? ds.dates : dates, rawCloses: series, downsampled: ds,
    weeklyData: null, benchmarkSeries: null, effectiveFreq: tf, frequency: "daily",
    barMultiplier: tf === "monthly" ? 21 : tf === "weekly" ? 5 : 1, signalType, returnMode: "target", bandMin: 0.02, bandMax: 0.1, targetReturn: 0.05, minHold: 0,
    ...extra,
  };
}
const fwd = (s: number[], d: number, h = 21) => (d + h < s.length ? s[d + h] / s[d] - 1 : null);
const near = (a: number | null | undefined, b: number | null) => a == null || b == null ? a == null && b == null : Math.abs(a - b) < 1e-12;
const dayIdx = new Map(dates.map((d, i) => [d, i] as [string, number]));

// ── 1a. monthly: every dated signal's 1M return starts at the signal bar's daily close ──
{
  const ST = ["zero_cross", "threshold_cross", "threshold_reversion", "fast_slow_cross", "slope_curvature"];
  let total = 0, oldDiffer = 0, bad = 0;
  for (const st of ST) {
    const res: any = await rocNew.runRocSweep(rocPayload(osc, st, "monthly"));
    if (!res) continue;
    const ds = weeklyDownsample({ dates, closes: osc }, "monthly");
    for (const cfg of res.configs) for (const cat of cfg.categories) for (const sd of cat.signalDates) {
      const d = dayIdx.get(sd.date);
      const k = ds.dates.indexOf(sd.date); // the monthly bar index (what the old code used as a daily index)
      if (d == null || k < 0) { bad++; continue; }
      total++;
      if (!near(sd.ret1m, fwd(osc, d))) bad++;
      if (!near(fwd(osc, k), fwd(osc, d))) oldDiffer++;
    }
  }
  check(total > 50 && bad === 0, `ROC monthly: ${total} dated signals, each 1M return = close[d+21]/close[d]−1 at the signal bar's daily index (${bad} wrong)`);
  check(oldDiffer > total * 0.9, `ROC monthly: the old reading (monthly bar index used as a daily index) gives a different return for ${oldDiffer}/${total}`);

  // Metric runs (M5): outcomes on priceCloses get the same mapping.
  const metricSig = osc.map((v, i) => 20 + 4 * Math.sin((2 * Math.PI * i) / 300));
  const px = dates.map((_, i) => 50 * Math.exp(0.15 * Math.cos((2 * Math.PI * i) / 200)));
  const res: any = await rocNew.runRocSweep(rocPayload(metricSig, "zero_cross", "monthly", { priceCloses: px }));
  let n = 0, wrong = 0;
  for (const cfg of res?.configs ?? []) for (const cat of cfg.categories) for (const sd of cat.signalDates) {
    const d = dayIdx.get(sd.date)!;
    n++;
    if (!near(sd.ret1m, fwd(px, d))) wrong++;
  }
  check(n > 10 && wrong === 0, `ROC monthly on a metric: ${n} 1M returns read priceCloses from the signal bar's daily close (${wrong} wrong)`);

  // Profiles agree with signal dates, and the grid path (always mapped) agrees with the sweep.
  const one: any = await rocNew.runRocSweep(rocPayload(osc, "zero_cross", "monthly"));
  const c5 = one.configs.find((c: any) => c.config.period === 5); // the grid starts at period + 126 BARS, so only a short period fires on ~143 monthly bars
  const grid: any = await rocNew.runRocGridSweep({ ...rocPayload(osc, "zero_cross", "monthly"), gridConfigs: [{ signalType: "zero_cross", period: 5 }] } as any);
  const gDates = new Map<string, number | null>();
  for (const g of grid ?? []) for (const e of [...(g.bullDates ?? []), ...(g.bearDates ?? [])]) gDates.set(e.date, e.ret1m ?? null);
  let agree = 0, cmp = 0;
  for (const cat of c5?.categories ?? []) for (const sd of cat.signalDates) if (gDates.has(sd.date)) { cmp++; if (near(sd.ret1m, gDates.get(sd.date)!)) agree++; }
  check(cmp > 0 && agree === cmp, `ROC monthly: sweep and grid sweep give the same 1M return on shared signal dates (${agree}/${cmp})`);
}

// ── 1b. daily and weekly: bit-identical to the pre-fix kernel ──
let seed = 777;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const walk: number[] = [];
{ let p = 40; for (let i = 0; i < N; i++) { p *= Math.exp((rand() - 0.49) * 0.03); walk.push(p); } }
async function priceRuns(roc: typeof rocNew): Promise<Record<string, string>> {
  const out: Record<string, any> = {};
  for (const st of ["zero_cross", "threshold_cross", "threshold_reversion", "fast_slow_cross", "slope_curvature"]) {
    out[`${st}-d`] = await roc.runRocSweep(rocPayload(walk, st, "daily"));
    out[`${st}-w`] = await roc.runRocSweep(rocPayload(walk, st, "weekly"));
    out[`${st}-osc-w`] = await roc.runRocSweep(rocPayload(osc, st, "weekly"));
  }
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, createHash("sha256").update(JSON.stringify(v)).digest("hex").slice(0, 16)]));
}
// From rocSweep.ts at 5ae23b4 (before this fix).
const GOLDEN: Record<string, string> = {
  "zero_cross-d": "a2d8cff901027c54", "zero_cross-w": "1ca6a4def880c1ad", "zero_cross-osc-w": "af95352b5966dd7d",
  "threshold_cross-d": "d4ef6fccc9b8b3ce", "threshold_cross-w": "fb5f9c7e93ab1d0b", "threshold_cross-osc-w": "d9dcb3894e4713bc",
  "threshold_reversion-d": "55a9095807995d1e", "threshold_reversion-w": "066db4871e2927a3", "threshold_reversion-osc-w": "e57711865a5456c8",
  "fast_slow_cross-d": "d65d3b898d532056", "fast_slow_cross-w": "3e1641709814c49e", "fast_slow_cross-osc-w": "52ecb6764803d4a0",
  "slope_curvature-d": "b1f20856772014c8", "slope_curvature-w": "f1445fd02f58fbab", "slope_curvature-osc-w": "95d97fb7857fe817",
};
if (process.env.OPEN_GAPS_OLD_DIR) {
  const old = await import(pathToFileURL(resolve(process.env.OPEN_GAPS_OLD_DIR, "rocSweep.ts")).href);
  const oldH = await priceRuns(old as any);
  const newH = await priceRuns(rocNew);
  console.log("GOLDEN = " + JSON.stringify(oldH, null, 2));
  for (const k of Object.keys(oldH)) check(oldH[k] === newH[k], `ROC ${k}: new kernel == pre-fix kernel`);
} else {
  const newH = await priceRuns(rocNew);
  for (const k of Object.keys(newH)) check(GOLDEN[k] === newH[k], `ROC ${k}: bit-identical to the pre-fix kernel (${newH[k]})`);
}

// ── 2. alert-apply metric ──
{
  const price = alertMetricOf({ lookaheadDays: 30 });
  check(price.metric === "close" && price.changeMode === undefined, "alert config without a metric, no spec hint → price");
  check(alertMetricOf(null).metric === "close" && alertMetricOf(undefined, undefined).metric === "close", "missing config → price");
  const fromCfg = alertMetricOf({ lookaheadDays: 30, metric: "P/FFO FY2", changeMode: "pct" });
  check(fromCfg.metric === "P/FFO FY2" && fromCfg.changeMode === "pct", "config.metric + changeMode restored");
  const lvl = alertMetricOf({ metric: "Dividend Yield", changeMode: "level" }, { metric: "P/FFO FY2", change: "pct" });
  check(lvl.metric === "Dividend Yield" && lvl.changeMode === "level", "config wins over the spec hint");
  const legacy = alertMetricOf({ lookaheadDays: 14 }, alertSpecMetricHint({ tickers: ["O"], metric: "Dividend Yield", change: "level", unit: "bp", words: { up: "Rising", down: "Falling" } }));
  check(legacy.metric === "Dividend Yield" && legacy.changeMode === "level", "M1-era alert (metric only in the spec) reopens on its metric + change");
  check(alertMetricOf({ metric: "close" }).metric === "close" && alertMetricOf({ metric: "Price" }).metric === "close", "price-like names → price");
  check(alertMetricOf({ metric: "P/FFO FY2", changeMode: "bogus" }).changeMode === undefined, "unknown change mode → the metric's default");
  check(alertSpecMetricHint({ tickers: ["O"] }) === undefined && alertSpecMetricHint({ metric: "close" }) === undefined && alertSpecMetricHint(null) === undefined, "spec hint absent for price specs");
  const big = { rows: new Array(5000).fill({ x: 1 }), metric: "P/FFO FY2", change: "pct" };
  check(JSON.stringify(alertSpecMetricHint(big)) === JSON.stringify({ metric: "P/FFO FY2", change: "pct" }), "spec hint carries only metric + change (large specs never reach sessionStorage)");
  const regime = alertMetricOf({ regimes: { basis: "rel" } }, alertSpecMetricHint({ spec: {}, basis: "rel", metric: "P/FFO FY2", change: "pct" }));
  check(regime.metric === "P/FFO FY2" && regime.changeMode === "pct", "regime-flip spec ({ metric, change }) → metric restored");
}

// ── 3. seasonal window filter labels follow the unit ──
{
  const priceCols = seasonalWindowColumns();
  check(JSON.stringify(priceCols.map((c) => [c.key, c.label])) === JSON.stringify(SEASONAL_WINDOW_COLUMNS.map((c) => [c.key, c.label])), "no ctx = SEASONAL_WINDOW_COLUMNS (price labels unchanged)");
  check(seasonalWindowColumns({}).every((c, i) => c.label === SEASONAL_WINDOW_COLUMNS[i].label && c.key === SEASONAL_WINDOW_COLUMNS[i].key), "empty ctx (swCtxOf on price) = price labels");
  const avgPrice = SEASONAL_WINDOW_COLUMNS.find((c) => c.key === "avg")!.label;
  check(/%/.test(avgPrice), `price Avg label keeps "%" (${avgPrice})`);
  const ctx = { unit: "bp" as const, metric: "Dividend Yield", words: { up: "Rising", down: "Falling" } };
  const bp = seasonalWindowColumns(ctx);
  const lab = (k: string) => bp.find((c) => c.key === k)!.label;
  for (const k of ["avg", "med", "rest"]) check(/\(bp\)/.test(lab(k)) && !/%/.test(lab(k)), `bp run: ${k} filter label "${lab(k)}"`);
  check(lab("avg") === swFilterLabel("avg", ctx) && lab("avg") === swHeader("avg", ctx), `bp Avg filter label = header (${swHeader("avg", ctx)})`);
  check(bp.map((c) => c.key).join() === SEASONAL_WINDOW_COLUMNS.map((c) => c.key).join(), "keys unchanged (saved filter state still applies)");
  const w: any = { startLabel: "Jan 1", endLabel: "Feb 1", startMMDD: "01-01", calendarDays: 31, avgReturn: 12, medianReturn: 10, winRate: 70, years: 10, tStat: 2.1, course: null };
  check(bp.every((c, i) => JSON.stringify(c.get(w)) === JSON.stringify(SEASONAL_WINDOW_COLUMNS[i].get(w))), "getters unchanged");
  const pp = seasonalWindowColumns({ unit: "pp", metric: "Short Interest %" }).find((c) => c.key === "avg")!.label;
  check(/\(pp\)/.test(pp), `pp run: Avg filter label "${pp}"`);
}

console.log(failures ? `\n${failures} FAILED` : "\nall ok");
process.exit(failures ? 1 : 0);
