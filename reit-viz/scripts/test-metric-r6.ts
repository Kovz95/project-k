// R6 of docs/metric-expansion-partial-plan.md (optional items, shipped on request).
//   P14 Universal technical-on-metric: the close-only view, refusals, a planted metric dip fires
//   z-score longs whose outcome is price's rally; price rows bit-identical to the pre-change sweep
//   (scripts/fixtures/metric-r6-old/universalSweep.ts); pairs untouched.
//   P15 MTF Setups conditions on a metric: close-only bundle, no high / low families or hourly,
//   refusals, returns on price; price scan bit-identical vs scripts/fixtures/metric-r6-old/mtfEngine.ts.
//   P13 metric features (lib/similarMetricFeatures): keys, labels, z252 / Δ63 math and units,
//   causality, density gate; Setups Screener price-only run bit-identical to the pre-change engine.
//   P12 Fib on a metric: the close-only feed (high = low = close) on a synthetic metric finds the
//   planted swing and lays the ladder in the metric's own values; a pullback to the 50% level
//   reads as touching it; the price path (real highs/lows) is unchanged by the close-only feed.
// Run: npx tsx scripts/test-metric-r6.ts
import { computeFibAnalysis } from "../client/src/lib/fibAnalysis";
import { densityGate } from "../shared/metricDensity";
import { evaluateBundle, techSourceView, DEFAULT_SWEEP_SETTINGS, type SweepSettings } from "../client/src/lib/universalSweep";
import * as OLD_SWEEP from "./fixtures/metric-r6-old/universalSweep";
import * as MF from "../client/src/lib/similarMetricFeatures";
import * as SETUPS from "../client/src/lib/setupsScreenEngine";
import * as OLD_SETUPS from "./fixtures/metric-r6-old/setupsScreenEngine";
import * as MTFD from "../client/src/lib/mtfData";
import * as MTFC from "../client/src/lib/mtfConditions";
import * as MTFE from "../client/src/lib/mtfEngine";
import * as OLD_MTFC from "./fixtures/metric-r6-old/mtfConditions";
import * as OLD_MTFE from "./fixtures/metric-r6-old/mtfEngine";
import { UNIVERSAL_SIGNAL_CATALOG, defaultEnabledSignalIds, type SeriesBundle } from "../client/src/lib/universalSignalCatalog";
import { engineOnNode } from "../server/engine";

// Indicators are the alert engine's (client/src/lib/engine/charts): they compute only where it is on.
await engineOnNode();

let fails = 0;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const check = (name: string, ok: boolean, extra = "") => { console.log(`${ok ? "ok  " : "FAIL"} ${name}${extra ? " — " + extra : ""}`); if (!ok) fails++; };
function weekdays(from: string, n: number): string[] {
  const out: string[] = [];
  for (let t = Date.parse(from + "T00:00:00Z"); out.length < n; t += 864e5) { const d = new Date(t); if (d.getUTCDay() % 6) out.push(d.toISOString().slice(0, 10)); }
  return out;
}

// ═══ P12 Fib on a metric ═══
{
  // P/FFO-like: 12 → 18 over 150 bars, then a pullback to 15 (the 50% retracement), 100 bars flat-ish.
  const N = 300;
  const dates = weekdays("2024-01-01", N);
  const closes = dates.map((_, i) => {
    if (i < 50) return 12 + 0.01 * Math.sin(i);
    if (i < 200) return 12 + (6 * (i - 50)) / 150;
    if (i < 240) return 18 - (3 * (i - 200)) / 40;
    return 15 + 0.03 * Math.sin(i / 2);
  });
  const a = computeFibAnalysis({ dates, closes, highs: closes.slice(), lows: closes.slice() }, { lookbackBars: 252 });
  check("close-only metric: a fib analysis comes back", !!a);
  if (a) {
    check("swing is the planted 12 → 18 up-move", a.swing.direction === "up" && Math.abs(a.swing.swingLow - 12) < 0.05 && Math.abs(a.swing.swingHigh - 18) < 0.05,
      `${a.swing.swingLow.toFixed(2)} → ${a.swing.swingHigh.toFixed(2)} ${a.swing.direction}`);
    const half = a.levels.find((l) => l.ratio === 0.5)!;
    check("50% level sits at 15 (the metric's own value)", Math.abs(half.price - 15) < 0.05, half.price.toFixed(3));
    const nearest = a.levels.reduce((b, l) => (Math.abs(l.distancePct) < Math.abs(b.distancePct) ? l : b));
    check("nearest level to the last close is the 50% retracement", nearest.ratio === 0.5, `nearest ${nearest.ratio} at ${nearest.distancePct.toFixed(2)}%`);
    check("the 50% level was touched", half.touchCount >= 1, `touches ${half.touchCount}`);
    check("every level is in the metric's range, not price's", a.levels.every((l) => l.price > 5 && l.price < 30));
  }
  // Price path: real highs/lows still drive the swing (close-only isn't forced on price).
  const highs = closes.map((c) => c * 1.02), lows = closes.map((c) => c * 0.98);
  const p = computeFibAnalysis({ dates, closes, highs, lows }, { lookbackBars: 252 });
  check("price path keeps intrabar extremes (swing high from highs)", !!p && Math.abs(p.swing.swingHigh - 18 * 1.02) < 0.05, p ? p.swing.swingHigh.toFixed(3) : "null");
  // Density gate: a quarterly-stepped series is refused.
  const q = dates.map((time, i) => ({ time, value: 10 + Math.floor(i / 63) }));
  check("a quarterly-stepped series is refused", densityGate("seasonal", q).verdict === "block");
}

// ═══ P14 Universal technical signals on a metric ═══
{
  const N = 1400;
  const dates = weekdays("2019-01-01", N);
  const r = (() => { let a = 7; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; })();
  const gs = () => Math.sqrt(-2 * Math.log(Math.max(r(), 1e-12))) * Math.cos(2 * Math.PI * r());
  // Metric: calm around 15 with a sharp dip every 120 bars (a −2σ z extreme), from bar 100 on.
  const metric: (number | null)[] = dates.map((_, i) => {
    if (i < 100) return null;
    const k = (i - 100) % 120;
    return 15 * (1 + 0.004 * gs()) * (k >= 60 && k < 66 ? 0.9 : 1);
  });
  // Price: a random walk that rallies 12% over the 30 bars after each metric dip starts.
  const closes: number[] = [];
  let p = 50;
  for (let i = 0; i < N; i++) {
    const k = (i - 100) % 120;
    const drift = i >= 100 && k >= 60 && k < 90 ? 0.004 : 0;
    p *= Math.exp(drift + 0.003 * gs());
    closes.push(p);
  }
  const bundle: SeriesBundle = { subject: "SYN", dates, closes, opens: closes.map((c) => c * 0.999), highs: closes.map((c) => c * 1.01), lows: closes.map((c) => c * 0.99), volumes: closes.map(() => 1e6), valuation: { "P/FFO FY2": metric } };
  const base: SweepSettings = { ...DEFAULT_SWEEP_SETTINGS, families: ["technical"], enabledSignalIds: defaultEnabledSignalIds(), hitRateThreshold: 0, minOccurrences: 3, freqFloorPerYear: 0 };
  const noYield = async () => {};

  const tv = techSourceView(bundle, "P/FFO FY2");
  check("metric view starts at the metric's first value, close-only", "view" in tv && tv.offset === 100 && tv.view.closes.length === N - 100 && !tv.view.highs && !tv.view.volumes);
  check("a ≤0 metric is refused", "skip" in techSourceView({ ...bundle, valuation: { M: metric.map((v) => (v === null ? null : v - 15)) } }, "M"));
  check("a metric with holes is refused", "skip" in techSourceView({ ...bundle, valuation: { M: metric.map((v, i) => (i === 700 ? null : v)) } }, "M"));
  const q = dates.map((_, i) => 10 + Math.floor(i / 63));
  check("a quarterly-stepped metric is refused", "skip" in techSourceView({ ...bundle, valuation: { M: q } }, "M"));

  const priceRows = await evaluateBundle(bundle, base, noYield);
  const oldRows = await OLD_SWEEP.evaluateBundle(bundle, base as any, noYield);
  check("price run is bit-identical to the pre-change sweep", same(priceRows, oldRows), `${priceRows.length} rows`);
  check("price rows carry no source", priceRows.every((x) => !x.source));

  const metricRows = await evaluateBundle(bundle, { ...base, techSource: "P/FFO FY2" }, noYield);
  check("metric run tags every technical row with its source", metricRows.length > 0 && metricRows.every((x) => x.source === "P/FFO FY2"), `${metricRows.length} rows`);
  const ohlcIds = new Set(UNIVERSAL_SIGNAL_CATALOG.filter((s) => s.requires.ohlc || s.requires.volume).map((s) => s.id));
  check("no OHLC / volume signal runs on the metric", metricRows.every((x) => !ohlcIds.has(x.signalId)));
  const zl = metricRows.find((x) => x.signalId === "tech.zscore_revert" && x.presetId === "w63z2" && x.direction === "long");
  check("z-score long fires on the planted metric dips", !!zl && zl.occurrences >= 8, zl ? `${zl.occurrences} signals` : "missing");
  // Each dip starts at k = 60; the signal must land inside a dip, and its outcome is price's rally.
  const inDip = (d: string) => { const i = dates.indexOf(d); const k = (i - 100) % 120; return i >= 100 && k >= 60 && k < 66; };
  const dipShare = zl ? zl.recentSignalDates.filter(inDip).length / zl.recentSignalDates.length : 0;
  check("its signals land mostly on the metric's dips (not price's)", dipShare >= 0.6, `${(dipShare * 100).toFixed(0)}% in a dip`);
  const h1m = zl?.allHorizons.find((h: any) => h.horizon === "1M");
  check("outcome is measured on price (1M avg return ≈ the planted +rally)", !!h1m && h1m.avgReturn > 5, h1m ? `avg ${h1m.avgReturn.toFixed(2)}%` : "no 1M row");
  const pz = priceRows.find((x) => x.signalId === "tech.zscore_revert" && x.presetId === "w63z2" && x.direction === "long");
  check("the same signal on price does not see those dips", !pz || pz.recentSignalDates.filter(inDip).length / pz.recentSignalDates.length < 0.3);
  // Pairs are untouched.
  const pairB: SeriesBundle = { ...bundle, subject: "A/B", pair: { aCloses: closes, bCloses: closes.map(() => 1) } };
  check("pair bundles ignore the technical source", same(await evaluateBundle(pairB, { ...base, families: ["pair"], techSource: "P/FFO FY2" }, noYield), await evaluateBundle(pairB, { ...base, families: ["pair"] }, noYield)));
}

// ═══ P13 Similar Setups / Setups Screener metric features ═══
{
  const N = 800;
  const dates = weekdays("2022-01-03", N);
  const key = MF.metricFeatureKey("z252", "P/FFO FY2");
  check("feature key round-trips", same(MF.parseMetricFeatureKey(key), { kind: "z252", metric: "P/FFO FY2" }) && MF.parseMetricFeatureKey("smaDist50") === null);
  check("at most two metric features, price keys ignored", same(MF.metricFeatureKeys(["rsi14", "m:z252:A", "m:chg63:B", "m:z252:C"]), ["m:chg63:B", "m:z252:A"]));
  check("labels: z and the change unit", MF.metricFeatureLabel(key) === "P/FFO FY2 z(252)" && /Dividend Yield Δ63 \(bp\)/.test(MF.metricFeatureLabel(MF.metricFeatureKey("chg63", "Dividend Yield"))), MF.metricFeatureLabel(MF.metricFeatureKey("chg63", "Dividend Yield")));
  // A daily metric starting at bar 50 (points), carried onto the price dates.
  const pts = dates.slice(50).map((time, i) => ({ time, value: 15 + Math.sin(i / 40) + 0.01 * i }));
  const { cols, skipped } = MF.metricColsFromPoints(dates, { "P/FFO FY2": pts, "Dividend Yield": dates.map((time, i) => ({ time, value: 4.5 + 0.001 * i })), Q: dates.filter((_, i) => i % 63 === 0).map((time, i) => ({ time, value: 10 + i })) });
  check("metric carried onto price dates (null before its first value)", cols["P/FFO FY2"]?.[49] === null && cols["P/FFO FY2"]?.[50] === pts[0].value);
  check("a quarterly metric is left out with a reason", !cols.Q && /Q/.test(skipped.Q ?? ""), skipped.Q);
  const z = MF.computeMetricFeature(key, cols)!;
  // Naive trailing z at bar 600.
  const win = (cols["P/FFO FY2"] as number[]).slice(600 - 251, 601);
  const mean = win.reduce((s, x) => s + x, 0) / 252, sd = Math.sqrt(win.reduce((s, x) => s + (x - mean) ** 2, 0) / 252);
  check("z252 equals the naive trailing z", Math.abs(z[600] - ((win[251] - mean) / sd)) < 1e-9, `${z[600].toFixed(6)} vs ${((win[251] - mean) / sd).toFixed(6)}`);
  check("z252 is NaN until 252 bars of the metric exist", Number.isNaN(z[50 + 250]) && Number.isFinite(z[50 + 251]));
  const dy = MF.computeMetricFeature(MF.metricFeatureKey("chg63", "Dividend Yield"), cols)!;
  check("Dividend Yield Δ63 is in bp (client units ×100: 0.063 pts = 6.3bp)", Math.abs(dy[200] - 6.3) < 1e-6, dy[200].toFixed(4));
  const pf = MF.computeMetricFeature(MF.metricFeatureKey("chg63", "P/FFO FY2"), cols)!;
  const v = cols["P/FFO FY2"] as number[];
  check("P/FFO FY2 Δ63 is a % change", Math.abs(pf[400] - (v[400] / v[337] - 1) * 100) < 1e-9);
  // Causal: cutting the future off leaves every earlier value unchanged.
  const cut = MF.computeMetricFeature(key, { "P/FFO FY2": v.slice(0, 500) })!;
  check("metric features are causal (truncation-invariant)", cut.every((x, i) => (Number.isNaN(x) && Number.isNaN(z[i])) || x === z[i]));
  check("a missing metric gives no feature", MF.computeMetricFeature(MF.metricFeatureKey("z252", "EV/EBITDA FY2"), cols) === null);

  // Setups Screener engine: a price-only run is bit-identical to the pre-change engine.
  const r = (() => { let a = 99; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; })();
  let px = 40; const closes = dates.map(() => (px *= Math.exp(0.012 * (r() - 0.5))));
  const ohlc = { times: dates, closes, highs: closes.map((c) => c * 1.01), lows: closes.map((c) => c * 0.99), opens: closes.slice(), volumes: closes.map(() => 1e6), hasVolume: true };
  const args = { ticker: "SYN", benchDates: [], benchClosesArr: [], enabled: new Set(["smaDist50", "smaDist200", "ret20", "ret63", "vol30", "rsi14"]), algo: "knn" as any, algoParams: { n: 20, dtwWindow: 60, kernelH: 0, regimeK: 4 }, exclusion: 63, preFetched: ohlc as any };
  const a1 = await SETUPS.analyzeOneTicker(args);
  const a0 = await OLD_SETUPS.analyzeOneTicker(args as any);
  check("Setups Screener price-only run is bit-identical to the pre-change engine", same(a1, a0) && a1.status === "ok", `${a1.status} n=${a1.matchN}`);
  // A pair subject never loads a metric (no network call, no note).
  const ap = await SETUPS.analyzeOneTicker({ ...args, ticker: "A/B", enabled: new Set([...args.enabled, key]) });
  check("a pair skips metric features (same result as price-only)", same({ ...ap, ticker: "SYN" }, a1));
}

// ═══ P15 MTF Setups conditions on a metric ═══
{
  const N = 1500;
  const dates = weekdays("2019-01-01", N);
  const r = (() => { let a = 5; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; })();
  let px = 50; const closes = dates.map(() => (px *= Math.exp(0.012 * (r() - 0.5))));
  const price: MTFD.DailySeriesInput = { dates, opens: closes, highs: closes.map((c) => c * 1.01), lows: closes.map((c) => c * 0.99), closes, adjCloses: closes, volumes: closes.map(() => 1e6) };
  // A metric that starts at bar 40, daily, mean-reverting around 15.
  let m = 15; const pts = dates.slice(40).map((time) => ({ time, value: (m = 15 + 0.95 * (m - 15) + 0.3 * (r() - 0.5)) }));
  const b = MTFD.metricMtfBundleFrom("SYN", "P/FFO FY2", price, pts);
  check("metric bundle: close-only, no hourly, from the metric's first value", b.closeOnly === "P/FFO FY2" && !b.hourly && b.daily.keys[0] === dates[40] && b.daily.bars.every((x) => x.high === x.close && x.low === x.close));
  check("outcome is the price on the same daily / monthly bars", b.outcome!.daily.length === b.daily.keys.length && b.outcome!.daily[10] === closes[50] && b.outcome!.monthly.length === b.monthly.keys.length && b.outcome!.monthly.every((v, i) => v === b.outcome!.daily[b.monthlyDailyIndexMap[i]]));
  const inst = MTFC.conditionInstances(b);
  check("no high / low families and no hourly legs on a metric", inst.length > 0 && inst.every((i) => !MTFC.OHLC_FAMILIES.has(i.def.family) && i.tf !== "H"), `${inst.length} legs`);
  const priceLike: any = { ...b }; delete priceLike.closeOnly; delete priceLike.outcome;
  check("the same bars without closeOnly offer the high / low families too", OLD_MTFC.conditionInstances(priceLike).length > inst.length);
  const throws = (fn: () => unknown) => { try { fn(); return false; } catch { return true; } };
  check("a ≤0 metric is refused", throws(() => MTFD.metricMtfBundleFrom("SYN", "M", price, pts.map((p) => ({ ...p, value: p.value - 15 })))));
  check("a quarterly metric is refused", throws(() => MTFD.metricMtfBundleFrom("SYN", "M", price, dates.filter((_, i) => i % 63 === 0).map((time, i) => ({ time, value: 10 + i })))));
  check("a name without the metric is refused", throws(() => MTFD.metricMtfBundleFrom("SYN", "M", price, [])));

  const settings = { ...MTFE.DEFAULT_MTF_SETTINGS, deepScan: false, hitRateThreshold: 0, minOccurrences: 5, freqFloorPerYear: 0 };
  const cancelRef = { current: false };
  const res = await MTFE.runMtfScan({ bundle: b, settings, onProgress: () => {}, cancelRef });
  check("metric scan finds setups, each tagged with the metric", res.qualified.length > 0 && res.qualified.every((x) => x.source === "P/FFO FY2"), `${res.qualified.length} rows`);
  // Re-derive one row's stats on price (outcome) and on the metric: they must match price.
  const row = res.qualified[0];
  const matrix = MTFC.computeConditionMatrix(b, "D", row.legs);
  const { entries } = MTFE.conjunctionEntries(row.legs.map((l) => matrix.get(l.key)!));
  const onPrice = MTFE.evaluateForwardStats(b.outcome!.daily, entries, row.direction, settings.targetPct / 100, settings.cooldownBars, MTFE.DAILY_MTF_HORIZONS).rows;
  const onMetric = MTFE.evaluateForwardStats(b.daily.closes, entries, row.direction, settings.targetPct / 100, settings.cooldownBars, MTFE.DAILY_MTF_HORIZONS).rows;
  check("its returns are measured on price, not the metric", same(row.rows, onPrice) && !same(row.rows, onMetric));
  // Price path: on a bundle without closeOnly the scan is bit-identical to the pre-change engine.
  const nNew = await MTFE.runMtfScan({ bundle: priceLike, settings, onProgress: () => {}, cancelRef });
  const nOld = await OLD_MTFE.runMtfScan({ bundle: priceLike, settings: settings as any, onProgress: () => {}, cancelRef });
  check("price scan is bit-identical to the pre-change engine", same(nNew, nOld) && nNew.qualified.every((x) => !x.source), `${nNew.qualified.length} rows`);
}

console.log(fails ? `\n${fails} FAILED` : "\nall passed");
process.exit(fails ? 1 : 0);
