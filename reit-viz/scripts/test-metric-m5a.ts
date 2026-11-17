// M5 (part A) of docs/metric-expansion-plan.md: §1.7 signal vs outcome split + §3.10 the six
// optimizers (MA Crossover, ROC, Dual MA, RSI Regime, Momentum, Range) + the Fractal Trendline
// hidden-path fix.
//   • lib/signalSeries: the metric is carried onto PRICE dates as of its own date (no
//     lookahead — truncating the future never changes a past value), bars before the first
//     print are dropped, signal / price / dates stay index-aligned, price stays the traded series
//   • input-selection helpers: price variants / "close" are price (absent metric = price),
//     {kind:"workbook", metric} is a metric; captions, Charts hand-off, persisted form
//   • the per-engine suites (signal planted on a metric + returns on a separate price series →
//     P&L / hit rates from PRICE; the old hidden workbook path traded the metric, the new one
//     trades price; price-only runs bit-identical to verbatim copies of the pre-M5 kernels):
//       scripts/test-metric-m5a-macross-roc.ts
//       scripts/test-metric-m5a-dualma-momentum.ts
//       scripts/test-metric-m5a-rsi-range.ts
//     are run from here too, so this one command covers all of M5a.
// Run: npx tsx scripts/test-metric-m5a.ts
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  inputMetricOf, isMetricInput, signalNote, metricHandoffSeries, persistableInput, splitOntoPrice,
} from "../client/src/lib/signalSeries";
import { parseInputSelection } from "../client/src/lib/inputSeriesSelector";

let failures = 0;
const check = (name: string, ok: boolean, detail = "") => {
  if (!ok) failures++;
  console.log(`  ${ok ? "ok  " : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
};

// ── input-selection helpers ──
console.log("input selection");
check("Close (close kind) is price", inputMetricOf({ kind: "close", series: "close" }) === null);
check("HL/2 (ohlcv kind) is price", inputMetricOf({ kind: "ohlcv", series: "hl2" }) === null);
check("null / undefined is price", inputMetricOf(null) === null && inputMetricOf(undefined) === null);
check("workbook 'close' is price", inputMetricOf({ kind: "workbook", metric: "close" }) === null);
check("workbook '' is price", inputMetricOf({ kind: "workbook", metric: "" }) === null);
check("workbook P/FFO FY2 is a metric", inputMetricOf({ kind: "workbook", metric: "P/FFO FY2" }) === "P/FFO FY2" && isMetricInput({ kind: "workbook", metric: "P/FFO FY2" }));
check("caption on a metric", signalNote({ kind: "workbook", metric: "Dividend Yield" }) === "Signal on Dividend Yield · returns on price");
check("no caption on price", signalNote({ kind: "close", series: "close" }) === null);
check("Charts series on a metric", JSON.stringify(metricHandoffSeries({ kind: "workbook", metric: "P/FFO FY2" })) === JSON.stringify({ kind: "metric", metric: "P/FFO FY2" }));
check("no Charts series on price", metricHandoffSeries({ kind: "ohlcv", series: "close" }) === undefined);
{
  const price = { kind: "close" as const, series: "hl2" as const };
  check("persisted price selection unchanged (same object)", persistableInput(price) === price);
  check("persisted metric selection = {kind, metric}", JSON.stringify(persistableInput({ kind: "workbook", metric: "P/FFO FY2", series: "close" } as any)) === JSON.stringify({ kind: "workbook", metric: "P/FFO FY2" }));
  // Saved presets load unchanged: every pre-M5 shape parses exactly as before.
  check("saved {kind:close} restores", JSON.stringify(parseInputSelection({ kind: "close" })) === JSON.stringify({ kind: "close" }));
  check("saved {kind:close, series:hl2} restores", JSON.stringify(parseInputSelection({ kind: "close", series: "hl2" })) === JSON.stringify({ kind: "close", series: "hl2" }));
  check("saved {kind:ohlcv, series:log} restores", JSON.stringify(parseInputSelection({ kind: "ohlcv", series: "log" })) === JSON.stringify({ kind: "ohlcv", series: "log" }));
  check("saved metric restores", JSON.stringify(parseInputSelection({ kind: "workbook", metric: "Dividend Yield" })) === JSON.stringify({ kind: "workbook", metric: "Dividend Yield" }));
}

// ── splitOntoPrice: carry forward, no lookahead, alignment ──
console.log("signal / price split");
{
  // Weekday price dates 2024-01-01 … ; a metric that prints every 5th calendar day (step-held).
  const dates: string[] = [];
  const price: number[] = [];
  for (let d = new Date("2024-01-01T00:00:00Z"), i = 0; dates.length < 120; d.setUTCDate(d.getUTCDate() + 1)) {
    const wd = d.getUTCDay();
    if (wd === 0 || wd === 6) continue;
    dates.push(d.toISOString().slice(0, 10));
    price.push(100 + i++);
  }
  const pts: { time: string; value: number }[] = [];
  for (let d = new Date("2024-01-10T00:00:00Z"), k = 0; d.toISOString().slice(0, 10) <= dates[dates.length - 1]; d.setUTCDate(d.getUTCDate() + 5)) {
    pts.push({ time: d.toISOString().slice(0, 10), value: 10 + k++ });
  }
  const s = splitOntoPrice(pts, dates, price, { metric: "P/FFO FY2" });
  check("bars before the first print dropped", s.dates[0] === "2024-01-10", s.dates[0]);
  check("signal / price / dates aligned", s.dates.length === s.signal.length && s.dates.length === s.price.length && s.dates.length === s.volumes.length);
  check("price is the traded series (unchanged values)", s.dates.every((d, i) => s.price[i] === price[dates.indexOf(d)]));
  // Every carried value is the latest print on or before the bar's date.
  let asOfOk = true;
  for (let i = 0; i < s.dates.length; i++) {
    const latest = pts.filter((p) => p.time <= s.dates[i]).pop();
    if (!latest || latest.value !== s.signal[i]) { asOfOk = false; break; }
  }
  check("each bar reads the latest print ON OR BEFORE its date", asOfOk);
  // No lookahead: cutting the future (prices and prints) never changes a past bar.
  const cut = dates[70];
  const s2 = splitOntoPrice(pts.filter((p) => p.time <= cut), dates.slice(0, 71), price.slice(0, 71));
  check("truncating the future leaves the past identical", s2.signal.every((v, i) => v === s.signal[i] && s2.dates[i] === s.dates[i]));
  // A print dated on a weekend lands on the NEXT weekday, never the Friday before.
  const wk = splitOntoPrice([{ time: "2024-01-01", value: 1 }, { time: "2024-01-06", value: 2 }], dates, price);
  const fri = wk.dates.indexOf("2024-01-05"), mon = wk.dates.indexOf("2024-01-08");
  check("weekend print first used the next Monday", wk.signal[fri] === 1 && wk.signal[mon] === 2, `${wk.signal[fri]} / ${wk.signal[mon]}`);
  // Non-finite / non-positive prices drop the bar (no outcome can be read there).
  const bad = price.slice(); bad[20] = NaN; bad[21] = 0;
  const s3 = splitOntoPrice(pts, dates, bad);
  check("bad price bars dropped", !s3.dates.includes(dates[20]) && !s3.dates.includes(dates[21]));
  // maxLag: a metric that stopped printing goes stale instead of being carried forever.
  const s4 = splitOntoPrice([{ time: "2024-01-02", value: 5 }], dates, price, { maxLag: 10 });
  check("maxLag drops a stale metric", s4.dates.length === 11, String(s4.dates.length));
  // Signal on the metric, outcome on price: a forward return read off `price` is the stock's.
  const k = 10, h = 5;
  check("forward return reads price, not the metric", Math.abs((s.price[k + h] / s.price[k] - 1) - (price[dates.indexOf(s.dates[k + h])] / price[dates.indexOf(s.dates[k])] - 1)) < 1e-12 && s.price[k + h] / s.price[k] !== s.signal[k + h] / s.signal[k]);
}

// ── per-engine suites ──
const __dirname = dirname(fileURLToPath(import.meta.url));
for (const part of ["test-metric-m5a-macross-roc.ts", "test-metric-m5a-dualma-momentum.ts", "test-metric-m5a-rsi-range.ts"]) {
  const p = resolve(__dirname, part);
  console.log(`\n── ${part} ──`);
  if (!existsSync(p)) { check(`${part} present`, false); continue; }
  const before = process.exitCode;
  process.exitCode = 0;
  try { await import(pathToFileURL(p).href); } catch (e: any) { check(`${part} ran`, false, e?.message ?? String(e)); }
  if (process.exitCode) failures++;
  process.exitCode = before;
}

console.log(failures ? `\n${failures} failure(s)` : "\nall M5a checks passed");
if (failures) process.exitCode = 1;
