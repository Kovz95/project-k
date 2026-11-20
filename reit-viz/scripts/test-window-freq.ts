// Frequency plan F1-C / F1-D: completed periods, windows in a series' own bars, Universal hand-off.
// Run from reit-viz/: npx tsx --tsconfig tsconfig.json scripts/test-window-freq.ts
import { isPeriodComplete, coarseAxis, coarseIdxMap, horizonBars } from "../shared/barMode";
import { fillEventStats } from "../client/src/lib/eventWindowStats";
import { computeReturns } from "../client/src/components/valuation/DistributionViews";
import { computeTailStats } from "../client/src/lib/valuationContext";
const close = (a: number, b: number, tol = 1e-9) => Math.abs(a - b) <= tol;
import { derivedPairs, isDerivedSeriesMetric } from "../shared/derivedMetrics";
import { percentStorageByName } from "../shared/metricChange";
import { weeklySeries, weeklyPriceMatrix } from "../client/src/lib/pcaMath";
import { periodStamp, resampleStamped, isPeriodComplete } from "../shared/barMode";
import { scanSeries, weeklyScanSeries, DEFAULT_WALL_SCAN } from "../client/src/lib/wallScan";
import { computeIndicatorSeries, makeCache, getIndicatorLabel } from "../client/src/lib/rangeEngine";
import { monthlyBarsFromDaily, projectCompletedWeeks } from "../client/src/lib/completedWeeks";
import { windowInBars, barsPerTradingDay } from "../client/src/lib/transforms";
import { universalChartConfig } from "../client/src/lib/universalChartHandoff";
import { resampleBundle } from "../client/src/lib/universalSweep";
import { paramsForBars, getCatalogSignal } from "../client/src/lib/universalSignalCatalog";
import { toMonthly, monthEnding } from "../client/src/lib/groupMatrix";
import { JUDGE_PRESETS, specsForFreq, minBarsForFreq, scoreSeries } from "../client/src/lib/pairRank";

let fails = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) fails++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name} ${typeof detail === "string" ? detail : JSON.stringify(detail)}`);
};

// ── isPeriodComplete: no weekday left in the week / month after the date ──
check("weekly: Friday closes the week", isPeriodComplete("2026-11-20", "weekly"));
check("weekly: Thursday does not", !isPeriodComplete("2026-11-19", "weekly"));
check("weekly: a Thursday before a Friday holiday waits a session (never early)", !isPeriodComplete("2026-07-02", "weekly"));
check("monthly: last weekday closes the month (Mon 2026-11-30)", isPeriodComplete("2026-11-30", "monthly"));
check("monthly: Fri 2026-11-27 does not", !isPeriodComplete("2026-11-27", "monthly"));
check("monthly: Fri 2026-07-31 closes July", isPeriodComplete("2026-07-31", "monthly"));
check("daily is always complete", isPeriodComplete("2026-11-19", "daily"));

// ── windowInBars: a trading-day window in the series' own bars ──
const axis = (stepDays: number, n: number) => Array.from({ length: n }, (_, i) => ({ time: new Date(Date.UTC(2015, 0, 5) + i * stepDays * 86400000).toISOString().slice(0, 10), value: i }));
const daily: { time: string; value: number }[] = [];
for (const d = new Date("2020-01-06T00:00:00Z"); daily.length < 400; d.setUTCDate(d.getUTCDate() + 1)) if (d.getUTCDay() % 6) daily.push({ time: d.toISOString().slice(0, 10), value: daily.length });
const hourly = Array.from({ length: 300 }, (_, i) => ({ time: 1_700_000_000 + Math.floor(i / 7) * 86400 + (i % 7) * 3600, value: i }));
const got = { daily: windowInBars(252, daily), weekly: windowInBars(252, axis(7, 300)), monthly: windowInBars(252, axis(30.4, 200)), quarterly: windowInBars(252, axis(91, 80)), hourly: windowInBars(252, hourly), expanding: windowInBars(0, axis(7, 300)) };
check("1Y window: daily 252 · weekly 50 · monthly 12 · quarterly 4 · hourly 1764 · All stays 0",
  got.daily === 252 && got.weekly === 50 && got.monthly === 12 && got.quarterly === 4 && got.hourly === 1764 && got.expanding === 0, got);
check("63d window on weekly = 13 bars", windowInBars(63, axis(7, 300)) === 13, windowInBars(63, axis(7, 300)));
check("barsPerTradingDay on a short series defaults to daily", barsPerTradingDay(axis(7, 2)) === 1);

// ── Universal hand-off: indicators compute on the library's bars ──
const d = universalChartConfig("tech.ma_cross", "s20_50", "O", "single");
const w = universalChartConfig("tech.ma_cross", "s20_50", "O", "single", "weekly");
check("hand-off daily: no freq (unchanged)", d.indicators.length > 0 && d.indicators.every((i) => !i.freq), d.indicators);
check("hand-off weekly: every indicator on weekly bars", w.indicators.length > 0 && w.indicators.every((i) => i.freq === "weekly"), w.indicators);
const pb = universalChartConfig("tech.harsi_pullback", "wred14", "O", "single", "monthly");
check("hand-off keeps an indicator's own frequency (HARSI weekly pane)", pb.indicators.some((i) => i.freq === "weekly") && pb.indicators.some((i) => i.freq === "monthly"), pb.indicators.map((i) => i.freq));

// ── resampleBundle: the forming week / month is dropped until it closes ──
const mk = (end: string) => {
  const dates: string[] = [];
  for (const dd = new Date("2025-01-06T00:00:00Z"); dd.toISOString().slice(0, 10) <= end; dd.setUTCDate(dd.getUTCDate() + 1)) if (dd.getUTCDay() % 6) dates.push(dd.toISOString().slice(0, 10));
  return { subject: "T", dates, closes: dates.map((_, i) => 100 + i), highs: dates.map((_, i) => 101 + i), lows: dates.map((_, i) => 99 + i) } as any;
};
const wkThu = resampleBundle(mk("2026-11-19"), "weekly"), wkFri = resampleBundle(mk("2026-11-20"), "weekly");
check("weekly bundle ending Thursday: last bar is the previous Friday", wkThu.dates[wkThu.dates.length - 1] === "2026-11-13", wkThu.dates.slice(-2));
check("weekly bundle ending Friday: last bar is that Friday", wkFri.dates[wkFri.dates.length - 1] === "2026-11-20", wkFri.dates.slice(-2));
check("every aligned series is trimmed with the dates", wkThu.closes.length === wkThu.dates.length && wkThu.highs.length === wkThu.dates.length && wkThu.lows.length === wkThu.dates.length);
const moMid = resampleBundle(mk("2026-11-20"), "monthly");
check("monthly bundle mid-month: last bar is October's close", moMid.dates[moMid.dates.length - 1] === "2026-10-30", moMid.dates.slice(-2));

// ── Pair Rank: judge lengths + min bars are trading days, converted to the run's bars ──
{
  const trend = JUDGE_PRESETS.find((p) => p.id === "trend")!.specs;
  check("Pair Rank daily specs come back untouched", specsForFreq(trend, "daily") === trend);
  const m = specsForFreq(trend, "monthly");
  const ma = m.find((s) => s.id === "maTrend")!.params!, mom = m.find((s) => s.id === "mom")!.params!;
  check("monthly: 50/200-day MA → 2/10 months, 3/6/12M momentum → 3/6/12 bars", ma.fast === 2 && ma.slow === 10 && mom.l1 === 3 && mom.l2 === 6 && mom.l3 === 12, { ma, mom });
  const w = specsForFreq(trend, "weekly").find((s) => s.id === "maTrend")!.params!;
  check("weekly: 50/200-day MA → 10/40 weeks", w.fast === 10 && w.slow === 40, w);
  check("min bars 126 days: weekly 25 · monthly 12 (floor) · hourly 882", minBarsForFreq(126, "weekly") === 25 && minBarsForFreq(126, "monthly") === 12 && minBarsForFreq(126, "hourly") === 882 && minBarsForFreq(126, "daily") === 126,
    [minBarsForFreq(126, "weekly"), minBarsForFreq(126, "monthly"), minBarsForFreq(126, "hourly")]);
  // 12 years of monthly bars on a trending ratio: the MA-trend judge used to need 221 bars.
  const x = Float64Array.from({ length: 144 }, (_, i) => 0.004 * i + 0.02 * Math.sin(i / 5));
  const maSpec = [{ id: "maTrend", weight: 1, sign: 1 as const }];
  const before = scoreSeries(x, maSpec), after = scoreSeries(x, specsForFreq(maSpec, "monthly"));
  check("monthly MA-trend judge votes on 12 years of bars (was 'short history')", before.conf === 0 && after.conf === 1 && after.s > 0, { before: before.why, after: after.why });
}

// ── Event Returns on weekly bars: anchored on the last bar BEFORE the event ──
{
  // Flat at 100, +10% on Wed 2026-03-11 (the event day), flat after.
  const dd: string[] = [];
  for (const t = new Date("2026-01-05T00:00:00Z"); dd.length < 80; t.setUTCDate(t.getUTCDate() + 1)) if (t.getUTCDay() % 6) dd.push(t.toISOString().slice(0, 10));
  const px = dd.map((d) => (d >= "2026-03-11" ? 110 : 100));
  const ax = coarseAxis(dd, "weekly");
  const closeMap = new Map<number, number>(); px.forEach((v, i) => closeMap.set(i, v));
  const coarseMap = coarseIdxMap(closeMap, ax);
  const idx = new Map(ax.dates.map((d, i) => [d, i] as const));
  const row = { eventCount: 0, avg: {}, winRate: {}, median: {} } as any;
  fillEventStats(row, coarseMap, ["2026-03-11"], ax.dates, idx, [-5, 5], null, (w) => horizonBars(w, "weekly"), "before");
  check("weekly event: +1W holds the event-week reaction, −1W is the run-up", Math.abs(row.avg[5] - 10) < 1e-9 && Math.abs(row.avg[-5]) < 1e-9, row.avg);
}

// ── Universal catalog on weekly / monthly bundles: day windows become bars ──
{
  check("paramsForBars: daily untouched", paramsForBars("tech.zscore_revert", { window: 252, z: 2 }, "daily").window === 252);
  check("paramsForBars: 252d z window → 50 weekly / 12 monthly; z untouched",
    paramsForBars("tech.zscore_revert", { window: 252, z: 2 }, "weekly").window === 50 && paramsForBars("tech.zscore_revert", { window: 252, z: 2 }, "monthly").window === 12 && paramsForBars("tech.zscore_revert", { window: 252, z: 2 }, "monthly").z === 2);
  check("paramsForBars: every val.* window scales; RSI length doesn't",
    paramsForBars("val.pffo_z", { window: 252, z: 2 }, "monthly").window === 12 && paramsForBars("tech.rsi_extreme", { period: 14, low: 30, high: 70 }, "monthly").period === 14);
  // 16 years of daily bars, a mean-reverting P/FFO with multi-month swings.
  const dd: string[] = [];
  for (const t = new Date("2010-01-04T00:00:00Z"); dd.length < 252 * 16; t.setUTCDate(t.getUTCDate() + 1)) if (t.getUTCDay() % 6) dd.push(t.toISOString().slice(0, 10));
  const val = dd.map((_, i) => 16 + 3 * Math.sin(i / 90) + 1.2 * Math.sin(i / 23));
  const b: any = { subject: "T", dates: dd, closes: dd.map((_, i) => 50 + i * 0.01), valuation: { "P/FFO FY2": val } };
  const m = resampleBundle(b, "monthly");
  const sig = getCatalogSignal("val.pffo_z")!;
  const preset = sig.paramPresets[0];
  const raw = sig.detect(m, preset.params, "long").length + sig.detect(m, preset.params, "short").length;
  const scaled = sig.detect(m, paramsForBars(sig.id, preset.params, "monthly"), "long").length + sig.detect(m, paramsForBars(sig.id, preset.params, "monthly"), "short").length;
  check("val.pffo_z on monthly bars: fires with the window in bars (was dead: 252 monthly bars ≈ 21y)", raw === 0 && scaled > 3, { raw, scaled, bars: m.dates.length });
  check("resampled bundles carry their bar size", m.barMode === "monthly");
  const dd2 = getCatalogSignal("event.drawdown_extreme")!;
  const crash = { ...m, closes: m.closes.map((c: number, i: number) => (i > m.closes.length - 20 && i < m.closes.length - 10 ? c * 0.6 : c)) };
  check("drawdown signal works on monthly bars (a year = 12 bars, not 252)", dd2.detect(crash, { dd: 25 }, "long").length >= 1);
}

// ── Re-Rate Tails on weekly / monthly returns ──
{
  const vals = Array.from({ length: 253 }, (_, i) => 100 * Math.exp(0.001 * i)); // +0.1% a day
  const d = computeReturns(vals), w = computeReturns(vals, 5), m = computeReturns(vals, 21);
  check("returns: daily 252, weekly ≈ 50 (every 5 back from the latest), monthly 12", d.length === 252 && w.length === 50 && m.length === 12, [d.length, w.length, m.length]);
  check("returns: weekly / monthly steps are 5 / 21 days of drift", close(w[w.length - 1], 0.005, 1e-12) && close(m[m.length - 1], 0.021, 1e-12));
  const noisy = Array.from({ length: 300 }, (_, i) => (i % 2 ? 0.01 : -0.01));
  check("tail σ annualises on the bars' year (√52 on weekly)", close(computeTailStats(noisy, 52).annVol, 0.01 * Math.sqrt(52), 1e-12) && close(computeTailStats(noisy).annVol, 0.01 * Math.sqrt(252), 1e-12));
}

// ── Weekly / monthly-return vol + 12-1 momentum (derived metrics) ──
{
  // Price alternating +2% / −2% every 5 days (a weekly zig-zag): weekly log returns ±ln(1.02).
  const px: [number, number][] = [];
  let p = 100;
  for (let i = 0; i < 400; i++) { if (i > 0 && i % 5 === 0) p *= (i / 5) % 2 ? 1.02 : 1 / 1.02; px.push([i, p]); }
  const hv = derivedPairs("HV 52W", (k) => (k === "close" ? px : undefined))!;
  const want = Math.log(1.02) * Math.sqrt(52 / 51 * 52) * 100; // sample sd of ±r over 52 returns, × √52
  check("HV 52W: weekly-return sd × √52 in percent", !!hv && close(hv[hv.length - 1][1], want, 1e-6), { got: hv?.[hv.length - 1]?.[1], want });
  check("HV 52W / HV 36M / momentum are derived, point units", isDerivedSeriesMetric("HV 36M") && isDerivedSeriesMetric("12-1M Price Chg%") && percentStorageByName("HV 52W") === "points" && percentStorageByName("12-1M Price Chg%") === "points");
  const lin: [number, number][] = Array.from({ length: 300 }, (_, i) => [i, 100 + i]);
  const mom = derivedPairs("12-1M Price Chg%", (k) => (k === "close" ? lin : undefined))!;
  const last = mom[mom.length - 1];
  check("12-1 momentum = close 21 days ago ÷ close 252 days ago − 1", close(last[1], ((100 + 299 - 21) / (100 + 299 - 252) - 1) * 100), last);
}

// ── PCA weekly returns: week-end closes dated Friday line up different calendars ──
{
  // A US name trades Mon–Fri; a name on another calendar misses some Fridays (holiday) — weekly
  // rows still land on the same Friday for both.
  const us = { dates: ["2026-11-09", "2026-11-13", "2026-11-16", "2026-11-20"], values: [1, 2, 3, 4] };
  const other = { dates: ["2026-11-12", "2026-11-19"], values: [10, 20] }; // Thursdays (Friday holidays)
  const wu = weeklySeries(us), wo = weeklySeries(other);
  check("weekly series stamp each week on its Friday", JSON.stringify(wu.dates) === JSON.stringify(["2026-11-13", "2026-11-20"]) && JSON.stringify(wo.dates) === JSON.stringify(["2026-11-13", "2026-11-20"]) && JSON.stringify(wu.values) === JSON.stringify([2, 4]), [wu, wo]);
  const pm = weeklyPriceMatrix({ dates: ["2026-11-12", "2026-11-13", "2026-11-19", "2026-11-20"], tickers: ["US", "XX"], prices: [[1, 10], [2, null], [3, 20], [4, null]] });
  check("weekly price matrix: one row per week, each column's last value in it", JSON.stringify(pm.dates) === JSON.stringify(["2026-11-13", "2026-11-20"]) && JSON.stringify(pm.prices) === JSON.stringify([[2, 10], [4, 20]]), pm);
}

// ── Macro W/M display: period-end values on one shared stamp ──
{
  check("periodStamp: weekly → Friday (Sat/Sun fold back), monthly → the 1st",
    periodStamp("2026-11-16", "weekly") === "2026-11-20" && periodStamp("2026-11-21", "weekly") === "2026-11-20"
    && periodStamp("2026-11-22", "weekly") === "2026-11-20" && periodStamp("2026-11-30", "monthly") === "2026-11-01");
  // A daily rate and a monthly print (FRED stamps the 1st) land on the same monthly bar.
  const rate = [{ time: "2026-10-29", value: 4.1 }, { time: "2026-10-30", value: 4.2 }, { time: "2026-11-02", value: 4.3 }];
  const cpi = [{ time: "2026-10-01", value: 320 }, { time: "2026-11-01", value: 321 }];
  const rm = resampleStamped(rate, "monthly"), cm = resampleStamped(cpi, "monthly");
  check("monthly display: rate's month-end value and the print share the month's 1st",
    JSON.stringify(rm) === JSON.stringify([{ time: "2026-10-01", value: 4.2 }, { time: "2026-11-01", value: 4.3 }]) && cm[0].time === rm[0].time, [rm, cm]);
  const claims = [{ time: "2026-11-14", value: 220 }]; // a Saturday week-ending stamp
  check("weekly display: a Saturday-stamped weekly print joins that week's Friday", resampleStamped(claims, "weekly")[0].time === resampleStamped([{ time: "2026-11-13", value: 4 }], "weekly")[0].time);
}

// ── Wall scan weekly: completed weeks' last values, real dates ──
{
  const pts: { time: string; value: number }[] = [];
  let v = 100, s = 3; const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647 - 0.5; };
  for (let d = new Date("2020-01-06T00:00:00Z"); pts.length < 900; d = new Date(d.getTime() + 864e5)) {
    if (d.getUTCDay() % 6 === 0) continue;
    v *= Math.exp(0.015 * rnd()); pts.push({ time: d.toISOString().slice(0, 10), value: v });
  }
  const wk = weeklyScanSeries(pts);
  const lastDaily = pts[pts.length - 1].time;
  const formingDropped = !isPeriodComplete(lastDaily, "weekly") ? wk[wk.length - 1].time < lastDaily : wk[wk.length - 1].time === lastDaily;
  check("wall scan weekly: one value per completed week, dated its last trading day", wk.length > 170 && wk.every((p) => pts.some((q) => q.time === p.time && q.value === p.value)) && formingDropped, { weeks: wk.length });
  const opts = { ...DEFAULT_WALL_SCAN, macdSr: false };
  const hw = scanSeries("X", pts, { ...opts, bars: "weekly" });
  const wkDates = new Set(wk.map((p) => p.time));
  check("wall scan weekly: hits are dated on weekly bars", hw.every((h) => wkDates.has(h.date)), { hits: hw.length });
}

// ── Range optimizer monthly feature timeframe: last COMPLETED month's value ──
{
  const ds: string[] = [], cs: number[] = [];
  let v = 100, s2 = 21; const rnd = () => { s2 = (s2 * 16807) % 2147483647; return s2 / 2147483647 - 0.5; };
  for (let d = new Date("2018-01-01T00:00:00Z"); ds.length < 1500; d = new Date(d.getTime() + 864e5)) {
    if (d.getUTCDay() % 6 === 0) continue;
    v *= Math.exp(0.015 * rnd()); ds.push(d.toISOString().slice(0, 10)); cs.push(v);
  }
  const ind = { kind: "rsi", period: 6, timeframe: "monthly" } as any;
  const got = computeIndicatorSeries(ind, cs, cs, cs, makeCache(), ds);
  const mb = monthlyBarsFromDaily(ds, cs, cs, cs);
  const want = projectCompletedWeeks(computeIndicatorSeries({ ...ind, timeframe: undefined }, mb.closes, mb.closes, mb.closes, makeCache()), mb);
  let changesMidMonth = 0;
  for (let i = 1; i < ds.length; i++) if (got[i] !== got[i - 1] && ds[i].slice(0, 7) === ds[i - 1].slice(0, 7)) changesMidMonth++;
  check("range monthly timeframe: the last completed month's RSI, constant within each month", JSON.stringify(got) === JSON.stringify(want) && changesMidMonth === 0 && got.some((x) => x != null));
  check("range monthly timeframe label [M]", getIndicatorLabel(ind).endsWith("[M]"));
}

// ── Correlation matrix monthly bars: one bar per month, dated the month's last calendar day ──
const ms = toMonthly({ label: "X", dates: ["2026-01-29", "2026-01-30", "2026-02-02", "2026-02-27", "2026-03-02"], values: [1, 2, 3, 4, 5] });
check("matrix monthly: last value per month on the calendar month-end", JSON.stringify(ms.dates) === JSON.stringify(["2026-01-31", "2026-02-28", "2026-03-31"]) && JSON.stringify(ms.values) === JSON.stringify([2, 4, 5]), ms);
check("monthEnding handles leap years", monthEnding("2028-02-10") === "2028-02-29");

console.log(fails ? `\n${fails} FAILED` : "\nall passed");
process.exit(fails ? 1 : 0);
