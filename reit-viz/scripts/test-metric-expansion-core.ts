// M0 foundation of docs/metric-expansion-plan.md (§1.1–1.6): run price-only analyses on any metric.
//   shared/metricChange   changeOf / defaultChangeMode / changeUnit / seriesForWith / carryForwardOntoDates
//   shared/metricDensity  update-frequency classes + densityGate
//   lib/metricDirection   Bullish/Bearish · Cheapening/Richening · Rising/Falling
//   server/perfCore       the /api/performance* helpers: price output identical to the
//                         pre-M0 code (legacy copies below, verbatim from routes.ts @ a826871)
// Run: npx tsx scripts/test-metric-expansion-core.ts
import {
  changeOf, changeSpec, changeUnit, defaultChangeMode, seriesForWith, carryForwardOntoDates, isPriceMetric,
  normalizeMetricParam, parseChangeParam, toMacroChangeUnit, PRICE_CHANGE,
} from "../shared/metricChange";
import { classifyDensity, densityGate } from "../shared/metricDensity";
import { directionWords } from "../client/src/lib/metricDirection";
import {
  perfCloseAt, perfCloseAtForward, perfFindDateIdx, perfMedian, perfPeriodContext, perfReturn,
  perfFillPeriodRow, perfMonthStats, perfFillSeasonalRow, seasonalPricing,
} from "../server/perfCore";
import { periodStartDate } from "../shared/periodStart";
import { parseSeasonalOpts, scanSeasonalWindows, type SeasonalScanOpts } from "../shared/seasonalScan";

let fails = 0;
const check = (name: string, ok: boolean, extra = "") => { console.log(`${ok ? "ok  " : "FAIL"} ${name}${extra ? " — " + extra : ""}`); if (!ok) fails++; };
const near = (a: number | null, b: number, eps = 1e-9) => a !== null && Math.abs(a - b) < eps;

// ── 1. changeOf / defaultChangeMode / changeUnit ──
check("changeOf pct 15 → 16.5 = +10%", near(changeOf(15, 16.5, "pct"), 10));
check("changeOf pct start 0 → null", changeOf(0, 1, "pct") === null);
check("changeOf pct start < 0 → null", changeOf(-1, 1, "pct") === null);
check("changeOf undefined → null", changeOf(undefined, 1, "level") === null && changeOf(1, null, "pct") === null && changeOf(NaN, 1, "level") === null);
check("changeOf level × scale", near(changeOf(4.0, 4.5, "level", 100), 50));
check("changeOf level crosses zero", near(changeOf(-0.2, 0.3, "level", 100), 50));
check("changeOf pct = legacy expression bit-for-bit", changeOf(123.45, 117.89, "pct") === ((117.89 - 123.45) / 123.45) * 100);

const cases: Array<[string, "pct" | "level", string]> = [
  ["close", "pct", "%"],
  ["P/FFO FY2", "pct", "%"],
  ["EV/EBITDA FY2", "pct", "%"],
  ["Dividend Yield", "level", "bp"],
  ["ADC · Acquisition cap rate (Q)", "level", "bp"],
  ["Dividend Yield − 10Y Treasury", "level", "bp"],
  ["2s10s", "level", "bp"],
  ["Short Interest%", "level", "bp"],
  ["FFO FY2", "pct", "%"],
];
for (const [m, mode, unit] of cases) {
  check(`defaultChangeMode(${m}) = ${mode}`, defaultChangeMode(m) === mode, defaultChangeMode(m));
  check(`changeUnit(${m}) = ${unit}`, changeUnit(m) === unit, changeUnit(m));
}
check("missing metric = price", isPriceMetric(undefined) && isPriceMetric("") && isPriceMetric("price") && isPriceMetric("close") && !isPriceMetric("P/FFO FY2"));
check("normalizeMetricParam", normalizeMetricParam(undefined) === "close" && normalizeMetricParam("Price") === "close" && normalizeMetricParam(" P/FFO FY2 ") === "P/FFO FY2");
check("parseChangeParam", parseChangeParam("level") === "level" && parseChangeParam("pct") === "pct" && parseChangeParam("x") === undefined);
check("price ignores a level request", changeSpec("close", "level") === PRICE_CHANGE);
check("P/FFO level mode → raw units", JSON.stringify(changeSpec("P/FFO FY2", "level")) === JSON.stringify({ mode: "level", scale: 1, unit: "" }));
check("Dividend Yield (decimal) → bp scale 10000", changeSpec("Dividend Yield").scale === 10000);
check("Short Interest% (points) → bp scale 100", changeSpec("Short Interest%").scale === 100);
check("Dividend Yield pp option", JSON.stringify(changeSpec("Dividend Yield", undefined, { percentUnit: "pp" })) === JSON.stringify({ mode: "level", scale: 100, unit: "pp" }));
check("yield 4.0% → 4.5% (stored 0.040 → 0.045) = +50bp", near(changeOf(0.040, 0.045, "level", changeSpec("Dividend Yield").scale), 50, 1e-6));
check("values ≤ 0 force level", defaultChangeMode("Some custom series", { values: [1, 2, -0.5] }) === "level");
check("positive values keep pct", defaultChangeMode("Some custom series", { values: [1, 2, 3] }) === "pct");
check("catalog override wins", changeUnit("Occupancy (Q)", undefined, { percentStorage: () => "decimal" }) === "bp" && changeUnit("Occupancy (Q)") === "%");
check("toMacroChangeUnit", toMacroChangeUnit("%") === "%chg" && toMacroChangeUnit("bp") === "bp" && toMacroChangeUnit("") === null);

// ── 2. Direction words ──
{
  const p = directionWords("close"), m = directionWords(undefined);
  check("price → Bullish / Bearish", p.up === "Bullish" && p.down === "Bearish" && p.kind === "price" && m.kind === "price");
  const pffo = directionWords("P/FFO FY2");
  check("P/FFO falling = Cheapening", pffo.kind === "valuation" && pffo.down === "Cheapening" && pffo.up === "Richening" && pffo.upGood === false);
  const dy = directionWords("Dividend Yield");
  check("Dividend Yield rising = Cheapening", dy.kind === "valuation" && dy.up === "Cheapening" && dy.upGood === true);
  const cap = directionWords("ADC · Acquisition cap rate (Q)");
  check("a cap rate rising = Cheapening", cap.kind === "valuation" && cap.up === "Cheapening");
  const si = directionWords("Short Interest%"), ffo = directionWords("FFO FY2");
  check("other metrics → Rising / Falling", si.up === "Rising" && si.down === "Falling" && ffo.kind === "other" && si.upGood === null);
}

// ── 3. Carry forward onto price dates, no lookahead ──
{
  const dates = ["2024-01-02", "2024-01-03", "2024-01-04", "2024-01-05", "2024-01-08", "2024-01-09"];
  const pts = [{ time: "2024-01-03", value: 10 }, { time: "2024-01-06", value: 11 }, { time: "2024-01-09", value: 12 }];
  const cf = carryForwardOntoDates(pts, dates);
  check("nothing before the first print", cf[0] === null);
  check("value from its own date on", cf[1] === 10 && cf[2] === 10 && cf[3] === 10);
  check("a weekend print is first used the next trading day", cf[4] === 11);
  check("same-day print used that day, never earlier", cf[5] === 12 && cf[4] !== 12);
  const lag = carryForwardOntoDates(pts, dates, Infinity, 2);
  check("release lag: usable only from date + lag", lag[1] === null && lag[2] === null && lag[3] === 10 && lag[4] === 11 && lag[5] === 11);
  const stale = carryForwardOntoDates([{ time: "2024-01-02", value: 5 }], dates, 2);
  check("maxLag: goes null past the freshness window", stale[2] === 5 && stale[3] === null);
  // No-lookahead property on random data: every carried value was printed on/before that date.
  let ok = true, seed = 11;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const days: string[] = [];
  for (let i = 0; i < 400; i++) days.push(new Date(Date.UTC(2020, 0, 1) + i * 86400000).toISOString().slice(0, 10));
  const sparse = days.filter(() => rnd() < 0.1).map((d, k) => ({ time: d, value: k }));
  const printedOn = new Map(sparse.map((p) => [p.value, p.time]));
  carryForwardOntoDates(sparse, days).forEach((v, i) => { if (v !== null && printedOn.get(v)! > days[i]) ok = false; });
  check("random sparse series: never a future value", ok);
}

// ── 4. Density classes + gate ──
{
  const bdays = (n: number, start = Date.UTC(2019, 0, 1)) => {
    const out: string[] = [];
    for (let t = start; out.length < n; t += 86400000) { const wd = new Date(t).getUTCDay(); if (wd !== 0 && wd !== 6) out.push(new Date(t).toISOString().slice(0, 10)); }
    return out;
  };
  const d = bdays(1300);
  let x = 100, seed = 3;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
  const daily = d.map((t) => ({ time: t, value: (x *= 1 + rnd() * 0.02) }));
  // Step-held, forward-filled onto every trading day.
  const held = (key: (t: string) => string) => { let last = ""; let v = 1; return d.map((t) => { const k = key(t); if (k !== last) { last = k; v += 1 + Math.abs(rnd()); } return { time: t, value: v }; }); };
  const semi = held((t) => t.slice(0, 7) + (+t.slice(8) >= 15 ? "b" : "a"));
  const monthly = held((t) => t.slice(0, 7));
  const quarterly = held((t) => t.slice(0, 4) + Math.floor((+t.slice(5, 7) - 1) / 3));
  const quarterlySparse = quarterly.filter((p, i) => i === 0 || p.value !== quarterly[i - 1].value);
  check("daily series → daily", classifyDensity(daily).freq === "daily", classifyDensity(daily).freq);
  check("semi-monthly series → semi-monthly", classifyDensity(semi).freq === "semi-monthly", classifyDensity(semi).freq);
  check("monthly series → monthly", classifyDensity(monthly).freq === "monthly", classifyDensity(monthly).freq);
  check("quarterly (forward-filled) → quarterly", classifyDensity(quarterly).freq === "quarterly", classifyDensity(quarterly).freq);
  check("quarterly (print dates only) → quarterly", classifyDensity(quarterlySparse).freq === "quarterly");
  check("non-zero share: daily ≈ 1, monthly ≈ 1/21", classifyDensity(daily).nonZeroShare > 0.95 && classifyDensity(monthly).nonZeroShare < 0.1);
  const g = (k: "seasonal" | "sigma" | "monthly-view", s: Array<{ time: string; value: number }>) => densityGate(k, s).verdict;
  check("daily: allow everywhere", g("seasonal", daily) === "allow" && g("sigma", daily) === "allow" && g("monthly-view", daily) === "allow");
  check("semi-monthly: seasonal warns, monthly view allows", g("seasonal", semi) === "warn" && g("monthly-view", semi) === "allow");
  check("monthly: monthly view only", g("seasonal", monthly) === "block" && g("sigma", monthly) === "block" && g("monthly-view", monthly) === "allow");
  check("quarterly: blocked everywhere", g("seasonal", quarterly) === "block" && g("sigma", quarterly) === "block" && g("monthly-view", quarterlySparse) === "block");
  check("sigma needs ≥ 60 non-zero changes", g("sigma", daily.slice(0, 40)) === "block" && g("sigma", daily.slice(0, 200)) === "allow");
  const sparseDaily = daily.map((p, i) => ({ time: p.time, value: Math.floor(i / 3) })); // changes every 3rd day: daily class, 33% non-zero
  check("step-held daily series warns (< 50% non-zero)", classifyDensity(sparseDaily).freq === "daily" && g("seasonal", sparseDaily) === "warn");
  check("gate carries a reason when not allowed", densityGate("seasonal", quarterly).reason.length > 20);
}

// ── 5. seriesFor: price returns raw.close itself ──
{
  const raw = { close: [1, 2, "~3", 4], "P/FFO FY2": [15, 16] } as Record<string, any>;
  let calls = 0;
  const enc = (r: Record<string, any>, m: string) => { calls++; return r[m]; };
  check("seriesFor(raw) is raw.close (same array)", seriesForWith(raw, undefined, enc) === raw.close);
  check("seriesFor(raw, 'close' / 'price' / '') is raw.close", seriesForWith(raw, "close", enc) === raw.close && seriesForWith(raw, "price", enc) === raw.close && seriesForWith(raw, "", enc) === raw.close);
  check("price never calls the encoder", calls === 0);
  check("a metric goes through the encoder", seriesForWith(raw, "P/FFO FY2", enc) === raw["P/FFO FY2"] && calls === 1);
  check("a missing metric is undefined (no price fallback)", seriesForWith(raw, "Dividend Yield", enc) === undefined);
}

// ── 6. Perf route helpers: price output identical to the pre-M0 code ──
// Legacy copies (routes.ts @ a826871), verbatim apart from indentation.
function legacyPerfReturn(closeMap: Map<number, number>, fromIdx: number, toIdx: number): number | null {
  const f = perfCloseAtForward(closeMap, fromIdx);
  const t = perfCloseAt(closeMap, toIdx);
  if (f === null || t === null || f === 0) return null;
  return ((t - f) / f) * 100;
}
function legacyPerfFillPeriodRow(row: any, closeMap: Map<number, number>, dates: string[], ctx: ReturnType<typeof perfPeriodContext>): Map<string, number> {
  const yqRet = new Map<string, number>();
  let lastIdx = -1;
  for (const idx of closeMap.keys()) if (idx > lastIdx) lastIdx = idx;
  if (lastIdx < 0) return yqRet;
  row.lastClose = closeMap.get(lastIdx) ?? null;
  const tickerLastDate = lastIdx < dates.length ? dates[lastIdx] : ctx.lastDate;
  const sortedPts = [...closeMap.entries()].sort((a, b) => a[0] - b[0]);
  const excursion = (startIdx: number, endIdx: number): { max: number; min: number } | null => {
    const startClose = perfCloseAtForward(closeMap, startIdx);
    if (startClose === null || startClose === 0) return null;
    let max = -Infinity, min = Infinity;
    for (const [idx, close] of sortedPts) {
      if (idx <= startIdx || idx > endIdx) continue;
      const r = ((close - startClose) / startClose) * 100;
      if (r > max) max = r;
      if (r < min) min = r;
    }
    return max === -Infinity ? null : { max, min };
  };
  for (const key of Object.keys(ctx.periodOffsets)) {
    const startIdx = Math.max(0, perfFindDateIdx(dates, periodStartDate(tickerLastDate, key)));
    row[key] = legacyPerfReturn(closeMap, startIdx, lastIdx);
    const exc = excursion(startIdx, lastIdx);
    row[`${key}Max`] = exc ? exc.max : null;
    row[`${key}Min`] = exc ? exc.min : null;
  }
  if (ctx.customFromIdx >= 0 && ctx.customToIdx >= 0) {
    row.custom = legacyPerfReturn(closeMap, ctx.customFromIdx, ctx.customToIdx);
    const exc = excursion(ctx.customFromIdx, ctx.customToIdx);
    row.customMax = exc ? exc.max : null;
    row.customMin = exc ? exc.min : null;
  }
  const qReturns: Record<number, number[]> = { 1: [], 2: [], 3: [], 4: [] };
  for (const qr of ctx.qRanges) {
    const ret = legacyPerfReturn(closeMap, qr.fromIdx, qr.toIdx);
    if (ret !== null) { qReturns[qr.quarter].push(ret); yqRet.set(`${qr.year}-Q${qr.quarter}`, ret); }
  }
  for (const q of [1, 2, 3, 4]) {
    const arr = qReturns[q];
    if (arr.length) row[`Q${q}`] = arr.reduce((s, v) => s + v, 0) / arr.length;
    row[`Q${q}Med`] = perfMedian(arr);
  }
  return yqRet;
}
function legacyPerfMonthStats(closeMap: Map<number, number>, dates: string[]) {
  const monthEnd = new Map<string, { idx: number; close: number }>();
  const monthHigh = new Map<string, number>();
  const years = new Set<number>();
  for (const [idx, close] of closeMap.entries()) {
    if (idx >= dates.length) continue;
    const d = dates[idx];
    const ym = d.slice(0, 7);
    const prev = monthEnd.get(ym);
    if (!prev || idx > prev.idx) monthEnd.set(ym, { idx, close });
    const hi = monthHigh.get(ym);
    if (hi === undefined || close > hi) monthHigh.set(ym, close);
    years.add(parseInt(d.slice(0, 4)));
  }
  const ymRet = new Map<string, number>();
  const ymMaxRet = new Map<string, number>();
  const sortedKeys = [...monthEnd.keys()].sort();
  for (let i = 1; i < sortedKeys.length; i++) {
    const cur = monthEnd.get(sortedKeys[i])!;
    const prv = monthEnd.get(sortedKeys[i - 1])!;
    if (!prv.close) continue;
    ymRet.set(sortedKeys[i], (cur.close / prv.close - 1) * 100);
    const hi = monthHigh.get(sortedKeys[i]);
    if (hi !== undefined) ymMaxRet.set(sortedKeys[i], (hi / prv.close - 1) * 100);
  }
  return { ymRet, ymMaxRet, years: years.size };
}
function legacySeasonalRow(row: any, closeMap: Map<number, number>, dates: string[], opts: SeasonalScanOpts): void {
  const yearSet = new Set<number>();
  let lastIdx = -1;
  for (const idx of closeMap.keys()) if (idx < dates.length) { yearSet.add(parseInt(dates[idx].slice(0, 4))); if (idx > lastIdx) lastIdx = idx; }
  const years = [...yearSet].sort();
  const asOf = lastIdx >= 0 ? dates[lastIdx] : "";
  const returnFor = (sDate: string, eDate: string): number | null => {
    if (eDate > asOf) return null;
    const si = perfFindDateIdx(dates, sDate);
    const ei = perfFindDateIdx(dates, eDate);
    if (si < 0 || ei <= si) return null;
    return legacyPerfReturn(closeMap, si, ei);
  };
  row.yearsOfData = years.length;
  if (years.length < opts.minYears) return;
  const { bullish, bearish } = scanSeasonalWindows(years, returnFor, opts, asOf || undefined);
  row.bullish = bullish;
  row.bearish = bearish;
}
{
  // Workbook-like axis: business days 2011–2025, a priced name with holes and a late start.
  const dates: string[] = [];
  for (let t = Date.UTC(2011, 0, 3); t <= Date.UTC(2025, 9, 31); t += 86400000) { const wd = new Date(t).getUTCDay(); if (wd !== 0 && wd !== 6) dates.push(new Date(t).toISOString().slice(0, 10)); }
  let seed = 42, px = 37.5;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
  const closeMap = new Map<number, number>();
  for (let i = 40; i < dates.length - 3; i++) { px *= 1 + rnd() * 0.03 + (dates[i].slice(5, 7) === "03" ? 0.002 : 0); if (rnd() > -0.45) closeMap.set(i, Math.round(px * 100) / 100); }
  const ctx = perfPeriodContext(dates, "2019-02-01", "2023-06-30");
  const a: any = {}, b: any = {};
  const yqA = legacyPerfFillPeriodRow(a, closeMap, dates, ctx);
  const yqB = perfFillPeriodRow(b, closeMap, dates, ctx);
  check("periods/quarterly row: price output identical", JSON.stringify(a) === JSON.stringify(b) && JSON.stringify([...yqA]) === JSON.stringify([...yqB]), `${Object.keys(b).length} fields`);
  const mA = legacyPerfMonthStats(closeMap, dates), mB = perfMonthStats(closeMap, dates);
  check("monthly stats: price output identical", JSON.stringify([[...mA.ymRet], [...mA.ymMaxRet], mA.years]) === JSON.stringify([[...mB.ymRet], [...mB.ymMaxRet], mB.years]), `${mB.ymRet.size} months`);
  const opts = parseSeasonalOpts({}, { minDays: 5, maxDays: 30 });
  const sA: any = { bullish: [], bearish: [] }, sB: any = { bullish: [], bearish: [] };
  legacySeasonalRow(sA, closeMap, dates, opts);
  perfFillSeasonalRow(sB, closeMap, dates, opts);
  check("seasonal windows: price output identical", JSON.stringify(sA) === JSON.stringify(sB) && sB.bullish.length > 0, `${sB.bullish.length} bullish`);
  let same = true;
  for (let k = 0; k < 2000; k++) { const f = 40 + Math.floor((k * 7919) % (dates.length - 50)), t = f + 1 + (k % 300); if (legacyPerfReturn(closeMap, f, t) !== perfReturn(closeMap, f, t)) { same = false; break; } }
  check("perfReturn: 2000 random windows identical", same);
  const { returnFor } = seasonalPricing(closeMap, dates, PRICE_CHANGE);
  check("seasonalPricing with explicit PRICE_CHANGE matches default", returnFor("2015-03-01", "2015-03-31") === seasonalPricing(closeMap, dates).returnFor("2015-03-01", "2015-03-31"));

  // Level mode on a synthetic yield (stored as a decimal): month changes in bp.
  const yieldMap = new Map<number, number>();
  for (let i = 0; i < dates.length; i++) yieldMap.set(i, 0.04 + (dates[i].slice(5, 7) === "03" ? 0.005 * ((+dates[i].slice(8)) / 31) : 0));
  const ys = perfMonthStats(yieldMap, dates, changeSpec("Dividend Yield"));
  const mar = ys.ymRet.get("2015-03")!, apr = ys.ymRet.get("2015-04")!;
  check("level mode: March rise in bp, April reverses", mar > 40 && mar <= 50 && apr < -40, `Mar ${mar.toFixed(1)}bp Apr ${apr.toFixed(1)}bp`);
  const lv: any = {};
  perfFillPeriodRow(lv, new Map([[0, -0.5], [dates.length - 1, 0.25]]), dates, perfPeriodContext(dates, dates[0], dates[dates.length - 1]), changeSpec("2s10s"));
  check("level mode across zero (2s10s −0.50 → +0.25 = +75bp)", near(lv.custom, 75, 1e-9), String(lv.custom));
}

console.log(fails ? `\n${fails} failure(s)` : "\nall metric-expansion core checks passed");
process.exit(fails ? 1 : 0);
