// R3 of docs/metric-expansion-partial-plan.md: P3 PCA returns mode on metric changes, P10 Analogs
// outcome on a metric.
//   • PCA: a planted common factor in synthetic metric LEVEL changes is recovered as PC1; "pct" on
//     a metric is exactly the price path's log changes; level changes carry the bp scale; thin
//     coverage is caught; the density gate refuses a quarterly series
//   • Analogs: price runs bit-identical to VERBATIM copies of the pre-R3 engine and pool (git HEAD
//     before R3, kept in scripts/fixtures/metric-r3-old/), with and without a benchmark
//   • a planted metric outcome is measured in the metric's own unit (exact % and exact bp), not on
//     price; "vs normal" is the metric's own every-day change; the luck test runs; missing values
//     before the metric starts are skipped, never NaN in the output; the benchmark is ignored
//   • THE ×100 GOTCHA: Dividend Yield in getMetricSeries units (4.5) with the client spec gives bp
//   • the peer pool (analyzeName) follows: same planted outcome, price path bit-identical
// Run: npx tsx scripts/test-metric-r3.ts
import * as NEW_E from "../client/src/lib/analogEngine";
import * as OLD_E from "./fixtures/metric-r3-old/analogEngine";
import * as NEW_P from "../client/src/lib/analogPool";
import * as OLD_P from "./fixtures/metric-r3-old/analogPool";
import { MEASURE_BY_ID, defaultParams } from "../client/src/lib/analogMeasures";
import { computePCA, toLogReturns, toMetricChanges, thinCoverage, alignAndClean } from "../client/src/lib/pcaMath";
import { densityGate } from "../shared/metricDensity";
import { clientSeriesChangeSpec } from "../client/src/lib/metricChangeClient";
import { fmtOutcome, outUnit, diffUnit } from "../client/src/lib/analogOutcome";

let fails = 0;
const check = (name: string, ok: boolean, extra = "") => { console.log(`${ok ? "ok  " : "FAIL"} ${name}${extra ? " — " + extra : ""}`); if (!ok) fails++; };
const near = (a: number | null | undefined, b: number, eps = 1e-9) => a != null && Number.isFinite(a) && Math.abs(a - b) < eps;
const same = (a: unknown, b: unknown) => JSON.stringify(a, (_k, v) => (typeof v === "number" && !Number.isFinite(v) ? `#${v}` : v)) === JSON.stringify(b, (_k, v) => (typeof v === "number" && !Number.isFinite(v) ? `#${v}` : v));

function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const gauss = (r: () => number) => { const u = Math.max(r(), 1e-12), v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
function weekdays(from: string, n: number): string[] {
  const out: string[] = [];
  for (let t = Date.parse(from + "T00:00:00Z"); out.length < n; t += 864e5) { const d = new Date(t); if (d.getUTCDay() % 6) out.push(d.toISOString().slice(0, 10)); }
  return out;
}
function gbm(n: number, seed: number, start = 50, vol = 0.015): number[] {
  const r = rng(seed); const out: number[] = []; let p = start;
  for (let i = 0; i < n; i++) { p *= Math.exp(gauss(r) * vol); out.push(p); }
  return out;
}

// ═══ PCA (P3) ═══
{
  const T = 600, names = ["A", "B", "C", "D", "E", "F"];
  const r = rng(7);
  const f = Array.from({ length: T }, () => gauss(r));
  const beta = [1.0, 0.8, 1.2, 0.9, 1.1, 0.7];
  // Levels in getMetricSeries units of a yield (4.5 = 4.5%), driven by the common factor.
  const levels: number[][] = [];
  const cur = names.map(() => 4.5);
  for (let t = 0; t < T; t++) {
    for (let j = 0; j < names.length; j++) cur[j] += 0.01 * (beta[j] * f[t] + 0.15 * gauss(r));
    levels.push([...cur]);
  }
  const spec = clientSeriesChangeSpec("Dividend Yield", "level");
  check("×100 gotcha: Dividend Yield level spec is bp on getMetricSeries units (scale 100)", spec.mode === "level" && spec.scale === 100 && spec.unit === "bp", JSON.stringify(spec));
  const ch = toMetricChanges(levels, spec);
  check("level changes = (cur − prev) × 100 (bp)", near(ch[0][0], (levels[1][0] - levels[0][0]) * 100) && near(ch[10][3], (levels[11][3] - levels[10][3]) * 100));
  const pca = computePCA({ rowLabels: Array.from({ length: T - 1 }, (_, i) => String(i)), colLabels: names, matrix: ch }, { mode: "correlation", maxComponents: 6 });
  const pc1 = pca.scores.map((row) => row[0]);
  const fx = f.slice(1);
  const corr = (a: number[], b: number[]) => { const ma = a.reduce((s, v) => s + v, 0) / a.length, mb = b.reduce((s, v) => s + v, 0) / b.length; let sab = 0, sa = 0, sb = 0; for (let i = 0; i < a.length; i++) { sab += (a[i] - ma) * (b[i] - mb); sa += (a[i] - ma) ** 2; sb += (b[i] - mb) ** 2; } return sab / Math.sqrt(sa * sb); };
  const c = Math.abs(corr(pc1, fx));
  check("planted common factor in metric changes recovered as PC1", c > 0.97 && pca.varianceExplained[0] > 0.8, `|corr| ${c.toFixed(3)}, PC1 explains ${(pca.varianceExplained[0] * 100).toFixed(1)}%`);
  const signs = pca.loadings.map((row) => Math.sign(row[0]));
  check("every name loads on PC1 with the same sign", signs.every((s) => s === signs[0]));
  // Same factor stored as decimals (0.045) with the server scale (10000) → identical bp changes.
  const dec = levels.map((row) => row.map((v) => v / 100));
  const ch2 = toMetricChanges(dec, { mode: "level", scale: 10000 });
  check("×100 gotcha: 0.045 × 10000 and 4.5 × 100 give the same bp changes", ch.every((row, i) => row.every((v, j) => near(v, ch2[i][j], 1e-6))));

  const px = names.map((_, j) => gbm(T, 100 + j));
  const pxRows = Array.from({ length: T }, (_, t) => px.map((s) => s[t]));
  check("pct mode on a metric is exactly the price path's log changes", same(toMetricChanges(pxRows, { mode: "pct", scale: 1 }), toLogReturns(pxRows)));

  // Coverage: column B observed on only every other date; the others fully.
  const dates = weekdays("2020-01-06", T);
  const pm = { dates, tickers: names, prices: Array.from({ length: T }, (_, t) => names.map((_, j) => (j === 1 && t % 2 ? null : levels[t][j]))) };
  const cleaned = alignAndClean(pm, 120);
  const thin = thinCoverage(pm, cleaned.dates, cleaned.tickers, 0.7);
  check("thin coverage: a name observed on 50% of the common dates is flagged, full names aren't", same(thin, ["B"]), JSON.stringify(thin));

  // Density: a quarterly-stepped series is refused; a daily one is allowed.
  const q = dates.map((time, i) => ({ time, value: 10 + Math.floor(i / 63) }));
  const d = dates.map((time, i) => ({ time, value: levels[i][0] }));
  check("density gate refuses a quarterly series", densityGate("seasonal", q).verdict === "block");
  check("density gate allows a daily series", densityGate("seasonal", d).verdict === "allow");
}

// ═══ Analogs (P10) ═══
const N = 1500;
const times = weekdays("2018-01-01", N);
const close = gbm(N, 11, 60);
const r2 = rng(12);
const bars = close.map((c, i) => ({ time: times[i], open: c, high: c * (1 + 0.01 * r2()), low: c * (1 - 0.01 * r2()), close: c }));
const prices = gbm(N, 13, 60).map((v, i) => v * 0 + close[i] * (1 + 0.0005 * Math.sin(i / 9)));
const bench = gbm(N, 17, 300);
const cond = (id: string) => { const m = MEASURE_BY_ID.get(id)!; return { id: `${id}-x`, measure: m.id, params: defaultParams(m), mode: m.mode, width: m.width, lo: null, hi: null, direction: "any" as const }; };
const conditions = [cond("rsi"), cond("madist")];
const horizons = [5, 21, 63];

{
  const req = { bars, prices, conditions, horizons, trials: 300 } as any;
  check("price run bit-identical to the pre-R3 engine", same(NEW_E.runAnalogs(req), OLD_E.runAnalogs(req)));
  const withBench = { ...req, bench };
  check("price run with a benchmark bit-identical to the pre-R3 engine", same(NEW_E.runAnalogs(withBench), OLD_E.runAnalogs(withBench)));
}

{
  // Planted outcome: the metric compounds +0.1% a bar, so EVERY h-bar change is (1.001^h − 1) × 100.
  const g = 1.001;
  const metric = close.map((_, i) => (i < 200 ? NaN : 10 * g ** i));
  const req = { bars, prices: metric, change: { mode: "pct", scale: 1 }, bench, conditions, horizons, trials: 300 } as any;
  const out = NEW_E.runAnalogs(req);
  const together = out.sets.find((s) => s.kind === "together")!;
  const normal = out.sets.find((s) => s.kind === "normal")!;
  const ok = horizons.every((h, k) => near(together.rows[k].median, (g ** h - 1) * 100, 1e-6) && near(normal.rows[k].median, (g ** h - 1) * 100, 1e-6));
  check("planted % outcome: every median is the metric's exact change, setup and normal", ok, horizons.map((h, k) => `${h}: ${together.rows[k].median?.toFixed(4)}`).join(", "));
  check("'vs normal' is against the metric's own every-day change (0 here)", horizons.every((_, k) => together.rows[k].n === 0 || near(together.rows[k].vsNormal, 0, 1e-6)));
  const priceRun = NEW_E.runAnalogs({ bars, prices, conditions, horizons, trials: 300 } as any).sets.find((s) => s.kind === "together")!;
  check("the metric outcome is not the price outcome", !near(priceRun.rows[1].median, together.rows[1].median ?? NaN, 1e-6));
  const noNaN = JSON.stringify(out.sets.map((s) => s.rows), (_k, v) => (typeof v === "number" && Number.isNaN(v) ? "NaN!" : v)).includes("NaN!") === false;
  check("values before the metric starts are skipped, never NaN in the output", noNaN);
  check("the benchmark is ignored on a metric outcome", same(out, NEW_E.runAnalogs({ ...req, bench: null })));
  check("paths measure the metric (path at d = 21 is the planted change)", together.path.some((p) => p.d > 0 && near(p.median, (g ** p.d - 1) * 100, 1e-6)));
}

{
  // Planted level outcome: a yield in getMetricSeries units rises 0.01 a bar = 1bp a bar.
  const spec = clientSeriesChangeSpec("Dividend Yield", "level");
  const metric = close.map((_, i) => 4.5 + 0.01 * i);
  const out = NEW_E.runAnalogs({ bars, prices: metric, change: { mode: spec.mode, scale: spec.scale }, conditions, horizons, trials: 300 } as any);
  const together = out.sets.find((s) => s.kind === "together")!;
  check("planted bp outcome: the h-bar median is exactly h bp (×100 gotcha)", horizons.every((h, k) => near(together.rows[k].median, h, 1e-6)), horizons.map((h, k) => `${h}: ${together.rows[k].median?.toFixed(4)}`).join(", "));
  // Noisy metric: the luck test runs.
  const noisy = gbm(N, 41, 15, 0.01);
  const o2 = NEW_E.runAnalogs({ bars, prices: noisy, change: { mode: "pct", scale: 1 }, conditions, horizons, trials: 300 } as any);
  check("luck odds run on a metric outcome", o2.sets.some((s) => s.kind !== "normal" && s.rows.some((rw) => rw.luck != null)));
}

{
  // Peer pool: price path bit-identical; a metric outcome gives the planted change.
  const readings = NEW_E.readToday(bars as any, conditions as any);
  const bands = NEW_P.bandsFrom(conditions as any, readings);
  const shifts = NEW_P.makeShifts(200, 63, 1000);
  const a = NEW_P.analyzeName({ label: "X", bars: bars as any, prices }, bands, horizons, 3, shifts);
  const b = OLD_P.analyzeName({ label: "X", bars: bars as any, prices }, bands as any, horizons, 3, shifts);
  check("peer pool price path bit-identical to the pre-R3 pool", same(a, b));
  const g = 1.002;
  const metric = close.map((_, i) => 20 * g ** i);
  const m = NEW_P.analyzeName({ label: "X", bars: bars as any, prices: metric, change: { mode: "pct", scale: 1 } }, bands, horizons, 3, shifts);
  check("peer pool on a metric: medians are the planted change", !!m && horizons.every((h, k) => m.horizons[k].n === 0 || near(m.horizons[k].median, (g ** h - 1) * 100, 1e-6)), m ? m.horizons.map((x) => x.median?.toFixed(4)).join(", ") : "null");
}

// ═══ Outcome formatting ═══
check("price formatting unchanged (+1.2%, —)", fmtOutcome(1.234) === "+1.2%" && fmtOutcome(-0.5) === "-0.5%" && fmtOutcome(null) === "—" && fmtOutcome(2, "%", 2) === "+2.00%");
check("metric formatting in its unit (bp, own units)", fmtOutcome(12.34, "bp") === "+12.3bp" && fmtOutcome(0.1234, "") === "+0.12");
check("header units: % / pp on price, bp / Δ on metrics", outUnit() === "%" && diffUnit() === "pp" && outUnit("bp") === "bp" && diffUnit("bp") === "bp" && outUnit("") === "Δ");

console.log(fails ? `\n${fails} FAILED` : "\nall passed");
process.exit(fails ? 1 : 0);
