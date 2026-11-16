// M1 of docs/metric-expansion-plan.md: Seasonal Patterns / Upcoming / path (§3.1), Seasonal Rank
// (§3.3) and group calls (§3.5) on any metric.
//   • a planted March rise in a synthetic metric is found as a rising window
//   • a synthetic yield in level mode reports bp (scan values + headers)
//   • direction words + colour orientation: P/FFO vs Dividend Yield vs short interest vs price
//   • Seasonal Rank buildReturnTable in level mode; the calendar placebo and the random-walk null
//     use the same change definition; the Validate outcome follows it
//   • a quarterly series is blocked by the density gate
//   • price output unchanged: toSeasonalBars / buildReturnTable / barsReturnFor / barsPricing /
//     dailyVol / randomWalkBars / minedScoreAt defaults match verbatim copies of the old code
// Run: npx tsx scripts/test-metric-m1.ts
import { changeSpec } from "../shared/metricChange";
import { densityGate } from "../shared/metricDensity";
import { perfFillSeasonalRow, seasonalPricing } from "../server/perfCore";
import { parseSeasonalOpts, scanSeasonalWindows, isoAddDays, SEASONAL_SCAN_DEFAULTS } from "../shared/seasonalScan";
import {
  buildReturnTable, barsReturnFor, dailyVol, randomWalkBars, minedScoreAt, yearAxis, forecastAt, toSeasonalBars, srChange,
  SR_DEFAULTS, type SRBar,
} from "../shared/seasonalRank";
import { barsPricing } from "../shared/seasonalCourse";
import { metricView, PRICE_VIEW, changeTone, fmtChange, groupWords, swCtxOf } from "../client/src/lib/metricView";
import { swHeader } from "../client/src/lib/seasonalWindowColumns";
import { REST_HEADER } from "../client/src/lib/courseColumns";
import { validateSeasonal, rankSeasonal, type SRInput } from "../client/src/lib/seasonalRankRun";
import { seasonalRankScores } from "../client/src/lib/perfGroupScores";
import { excessVsOthersBars, excessVsOthersLevelBars } from "../client/src/lib/excessBars";
import { groupPeriodRange, widenRangeBear, widenRangeBull } from "../client/src/lib/seasonalGroupRange";

let fails = 0;
const check = (name: string, ok: boolean, extra = "") => { console.log(`${ok ? "ok  " : "FAIL"} ${name}${extra ? " — " + extra : ""}`); if (!ok) fails++; };
const near = (a: number | null | undefined, b: number, eps = 1e-9) => a != null && Math.abs(a - b) < eps;

function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const gauss = (r: () => number) => { const u = Math.max(r(), 1e-12), v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
function weekdays(from: string, to: string): string[] {
  const out: string[] = []; for (let t = Date.parse(from + "T00:00:00Z"); t <= Date.parse(to + "T00:00:00Z"); t += 864e5) { const d = new Date(t); if (d.getUTCDay() % 6) out.push(d.toISOString().slice(0, 10)); }
  return out;
}
const DATES = weekdays("2008-01-01", "2025-12-31");
const inMarch = (d: string) => d.slice(5, 7) === "03";

// ── 1. Planted March rise in a synthetic MULTIPLE (P/FFO-like, % change) ─────
console.log("\n1. planted March rise (P/FFO-like multiple, % change)");
{
  const r = rng(11);
  let v = 15;
  const closeMap = new Map<number, number>();
  DATES.forEach((d, i) => { if (i) v *= Math.exp(0.006 * gauss(r) + (inMarch(d) ? 0.004 : 0)); closeMap.set(i, v); });
  const cs = changeSpec("P/FFO FY2");
  check("P/FFO change spec = % change", cs.mode === "pct" && cs.unit === "%");
  const opts = parseSeasonalOpts({ minYears: 5, minDays: 20, maxDays: 40, steps: 3, top: 10 }, { minDays: 5, maxDays: 30 });
  const row: any = { bullish: [], bearish: [] };
  perfFillSeasonalRow(row, closeMap, DATES, opts, cs);
  const top = row.bullish[0];
  check("the top RISING window starts in late Feb / March", !!top && /^(02-(1|2)\d|03-)/.test(top.startMMDD), top ? `${top.startLabel} → ${top.endLabel}` : "none");
  check("…with a strong t and an average of several %", !!top && top.tStat > 3 && top.avgReturn > 4, top ? `t ${top.tStat.toFixed(2)} avg ${top.avgReturn.toFixed(2)}%` : "");
  const mv = metricView("P/FFO FY2");
  check("on P/FFO the rising side reads 'Richening' (and is red)", mv.words.up === "Richening" && mv.upGreen === false);
  check("its header reads 'Avg window %'", swHeader("avg", swCtxOf(mv)) === "Avg window %");
}

// ── 2. Synthetic yield in LEVEL mode reports bp ─────────────────────────────
console.log("\n2. synthetic yield, level change in bp");
{
  const r = rng(5);
  // Dividend Yield is stored as a decimal (0.045 = 4.5%): +40bp across every March, given back in April.
  const closeMap = new Map<number, number>();
  DATES.forEach((d, i) => {
    const md = +d.slice(5, 7), day = +d.slice(8, 10);
    const bump = md === 3 ? 0.004 * (day / 31) : md === 4 ? 0.004 * (1 - day / 30) : 0;
    closeMap.set(i, 0.045 + bump + 0.0002 * gauss(r));
  });
  const cs = changeSpec("Dividend Yield");
  check("Dividend Yield → level mode, bp, scale 10000", cs.mode === "level" && cs.unit === "bp" && cs.scale === 10000);
  const opts = parseSeasonalOpts({ minYears: 5, minDays: 25, maxDays: 35, steps: 3, top: 10 }, { minDays: 5, maxDays: 30 });
  const row: any = { bullish: [], bearish: [] };
  perfFillSeasonalRow(row, closeMap, DATES, opts, cs);
  const top = row.bullish[0];
  check("top rising window ≈ +40bp over March (level change × 10000)", !!top && top.avgReturn > 25 && top.avgReturn < 45 && /^(02-|03-0)/.test(top.startMMDD), top ? `${top.startLabel} → ${top.endLabel} avg ${top.avgReturn.toFixed(1)}bp` : "none");
  const { returnFor } = seasonalPricing(closeMap, DATES, cs);
  const v = returnFor("2015-03-02", "2015-03-31");
  check("seasonalPricing level: one March ≈ +40bp", v != null && v > 30 && v < 50, String(v?.toFixed(1)));
  const mv = metricView("Dividend Yield");
  check("metricView(Dividend Yield): level, bp", mv.mode === "level" && mv.unit === "bp" && mv.params.metric === "Dividend Yield" && mv.params.change === "level");
  check("headers carry bp: 'Avg window (bp)', 'Median window (bp)', 'Change so far (bp)'", swHeader("avg", swCtxOf(mv)) === "Avg window (bp)" && swHeader("med", swCtxOf(mv)) === "Median window (bp)" && swHeader("now", swCtxOf(mv)) === "Change so far (bp)", swHeader("now", swCtxOf(mv)));
  check("Rest of window header in bp", swHeader("rest", swCtxOf(mv)) === "Rest of window avg (bp)", swHeader("rest", swCtxOf(mv)));
  check("fmtChange in bp", fmtChange(37.26, "bp") === "+37.3bp" && fmtChange(-5, "bp", 1) === "-5bp" && fmtChange(1.234, "%") === "+1.23%");
  check("title names the metric", mv.label === "Dividend Yield (level change, bp)" && metricView("P/FFO FY2").label === "P/FFO FY2 (% change)");
  check("a % override on a yield gives % units", metricView("Dividend Yield", "pct").unit === "%");
}

// ── 3. Direction words + colour orientation ─────────────────────────────────
console.log("\n3. direction words and colours");
{
  const p = PRICE_VIEW, pffo = metricView("P/FFO FY2"), dy = metricView("Dividend Yield"), si = metricView("Short Interest%");
  check("price: Bullish / Bearish, green = up", p.words.up === "Bullish" && p.words.down === "Bearish" && p.upGreen);
  check("P/FFO: up = Richening (red), down = Cheapening (green)", pffo.words.up === "Richening" && pffo.words.down === "Cheapening" && !pffo.upGreen);
  check("Dividend Yield: up = Cheapening (green)", dy.words.up === "Cheapening" && dy.words.down === "Richening" && dy.upGreen);
  check("Short interest: Rising / Falling, green = up (neutral)", si.words.up === "Rising" && si.words.down === "Falling" && si.upGreen);
  check("changeTone: a falling P/FFO is green, a rising one red", changeTone(-1, pffo.upGreen) === "text-emerald-400" && changeTone(1, pffo.upGreen) === "text-red-400");
  check("changeTone: a rising yield is green", changeTone(1, dy.upGreen) === "text-emerald-400" && changeTone(-1, dy.upGreen) === "text-red-400");
  check("changeTone: price unchanged (up green, 0 neutral)", changeTone(2, true) === "text-emerald-400" && changeTone(-2, true) === "text-red-400" && changeTone(0, true) === "text-foreground");
  check("table titles: 'Top Cheapening Windows' on P/FFO's falling side", `Top ${pffo.words.down} Windows` === "Top Cheapening Windows" && `Top ${si.words.up} Windows` === "Top Rising Windows" && `Top ${p.words.up} Windows` === "Top Bullish Windows");
  const gp = groupWords(p), gf = groupWords(pffo);
  check("group calls: price outperform / underperform; P/FFO richening vs rest (red)", gp.out === "outperform" && gp.under === "underperform" && gp.outGreen && gf.out === "richening vs rest" && gf.under === "cheapening vs rest" && !gf.outGreen);
  check("price headers unchanged", swHeader("avg") === "Avg window %" && swHeader("med") === "Median window %" && swHeader("now") === "Return so far %" && swHeader("rest") === REST_HEADER && swHeader("exp") === "Expected (span) %"
    && swHeader("avg", swCtxOf(p)) === "Avg window %" && swHeader("now", swCtxOf(p)) === "Return so far %");
}

// ── 4. Seasonal Rank: level mode, placebo + random walk on the same rule ────
console.log("\n4. Seasonal Rank in level mode");
{
  // A spread around zero (can be ≤ 0, so % change is undefined): +30 units × 0.01 every March.
  const spread = (seed: number, drift: number): SRBar[] => {
    const r = rng(seed); let v = 0.1 * gauss(r);
    return DATES.map((date, i) => { if (i) v += 0.01 * gauss(r) + (inMarch(date) ? drift : 0); return { date, close: v }; });
  };
  const level = { mode: "level" as const, scale: 100 };
  const b0 = spread(3, 0.002);
  check("the series crosses zero", b0.some((b) => b.close < 0) && b0.some((b) => b.close > 0));
  const tL = buildReturnTable(b0, 30, undefined, level), tP = buildReturnTable(b0, 30);
  const finite = (R: Float64Array) => R.reduce((n, x) => n + (Number.isFinite(x) ? 1 : 0), 0);
  check("level table prices spans that start ≤ 0 (pct can't)", finite(tL.R) > finite(tP.R) + 500, `${finite(tL.R)} vs ${finite(tP.R)}`);
  {
    const d = 59 + 1; // Mar 1 on the leap calendar index (60) → doy 60 = "03-01"
    const yi = 2015 - tL.firstYear;
    const bars = barsReturnFor(b0, level);
    const s = `2015-03-01`, e = isoAddDays(s, 30);
    check("level table = (b − a) × scale, same pricing as barsReturnFor", near(tL.R[d * tL.Y + yi], bars.returnFor(s, e)!, 1e-9), `${tL.R[d * tL.Y + yi]} vs ${bars.returnFor(s, e)}`);
  }
  check("srChange level/pct", near(srChange(-0.2, 0.3, level), 50) && srChange(-0.2, 0.3) === null && near(srChange(10, 11), 10));
  // Planted rise ranks top; the placebo and random walks are flat.
  const names = Array.from({ length: 10 }, (_, i) => `S${i}`);
  const bars = names.map((_, i) => spread(100 + i, i < 3 ? 0.0025 : 0));
  const input: SRInput = { names, bars, groups: names.map(() => 0), opts: { ...SR_DEFAULTS, horizonDays: 30 }, peers: false, minPeers: 3, calendarOnly: true, change: level };
  const res = rankSeasonal(input, "2025-02-27");
  const ranked = [...res.rows].sort((a, b) => (b.score ?? -9) - (a.score ?? -9)).map((r) => r.name);
  check("planted names rank top in-sample (level mode)", ranked.slice(0, 3).sort().join(",") === "S0,S1,S2", ranked.join(" "));
  // The random-walk null on the same rule: additive, σ of daily differences.
  const sigma = dailyVol(bars[5], level);
  const diffs = bars[5].slice(1).map((b, i) => b.close - bars[5][i].close);
  const m = diffs.reduce((a, x) => a + x, 0) / diffs.length;
  const sd = Math.sqrt(diffs.reduce((a, x) => a + x * x, 0) / diffs.length - m * m);
  check("dailyVol(level) = σ of daily differences", near(sigma, sd, 1e-12), sigma.toFixed(5));
  const rw = randomWalkBars(DATES, sigma, 9, level);
  check("randomWalkBars(level) is additive from 0 with that σ", rw[0].close === 0 && rw.some((b) => b.close < 0) && Math.abs(dailyVol(rw, level) - sigma) / sigma < 0.05, dailyVol(rw, level).toFixed(5));
  // Validate needs a signal at EVERY month-end: S0–S2 rise in odd months and fall in even ones,
  // S3–S5 the reverse, the rest pure noise (all level walks around zero).
  const zig = (seed: number, sign: number): SRBar[] => {
    const rr = rng(seed); let v = 0.05 * gauss(rr);
    return DATES.map((date, i) => { if (i) v += 0.01 * gauss(rr) + sign * 0.002 * (+date.slice(5, 7) % 2 ? 1 : -1); return { date, close: v }; });
  };
  const vIn: SRInput = { ...input, bars: names.map((_, i) => zig(300 + i, i < 3 ? 1 : i < 6 ? -1 : 0)) };
  const val = validateSeasonal(vIn, { years: 8, every: 1, horizons: [21], nBuckets: 5, withinGroups: false, placebo: true, randomWalk: true, mined: false });
  const realIc = val.real.summaries[0]?.icMean ?? NaN, plIc = val.placebo?.summaries[0]?.icMean ?? NaN, rwIc = val.randomWalk?.summaries[0]?.icMean ?? NaN;
  check("Validate real rank corr. clearly positive (planted, level outcomes)", realIc > 0.2, realIc.toFixed(3));
  check("calendar placebo ≈ 0", Math.abs(plIc) < 0.12, plIc.toFixed(3));
  check("random walks ≈ 0 and actually ran (level walks have rows)", Number.isFinite(rwIc) && Math.abs(rwIc) < 0.15 && (val.randomWalk?.rows.length ?? 0) > 20, `${rwIc.toFixed(3)} · ${val.randomWalk?.rows.length} rebalances`);
  const sp = val.real.summaries[0]?.lsMean;
  check("Validate spread is a level change (×100 → bp-sized, not a % of a near-zero level)", sp != null && Number.isFinite(sp) && Math.abs(sp * 100) < 200, String(sp != null ? (sp * 100).toFixed(2) : sp));
  // Price default untouched by the new field: the same input without `change` = the old pct tables.
  const pIn: SRInput = { ...input, bars: names.map((_, i) => bars[i].map((b) => ({ date: b.date, close: 50 + b.close }))), change: undefined };
  const pRes = rankSeasonal(pIn, "2025-02-27"), pRes2 = rankSeasonal({ ...pIn, change: { mode: "pct", scale: 1 } }, "2025-02-27");
  check("change omitted = explicit pct (price path)", JSON.stringify(pRes) === JSON.stringify(pRes2));
  // Group-calls Seasonal Rank scores carry the rule too.
  const bo = Object.fromEntries(names.map((n, i) => [n, bars[i]]));
  const gL = seasonalRankScores(bo, "2025-02-27", { horizonDays: 30, minYears: 5, lookback: 0, shrinkK: 5, change: level });
  check("seasonalRankScores(level) scores the planted names highest", [...gL.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map((e) => e[0]).sort().join(",") === "S0,S1,S2");
  const fa = forecastAt(buildReturnTable(bars[0], 30, yearAxis(bars), level), "2025-02-27", { ...SR_DEFAULTS, horizonDays: 30 });
  check("…and S0's own level forecast is positive", (fa.score ?? 0) > 1, String(fa.score?.toFixed(2)));
}

// ── 5. Group-call excess on a level metric ──────────────────────────────────
console.log("\n5. vs-scope excess for a level metric");
{
  const r = rng(77);
  const series = new Map<string, { time: string; value: number }[]>();
  for (let k = 0; k < 6; k++) { let v = 0.02 * k - 0.05; series.set(`N${k}`, DATES.map((time, i) => { if (i) v += 0.01 * gauss(r); return { time, value: v }; })); }
  const ex = excessVsOthersLevelBars(series);
  const s = "2016-05-02", e = "2016-06-01";
  const at = (arr: { time: string; value: number }[], d: string) => arr.find((p) => p.time >= d)!.value;
  const own = at(series.get("N0")!, e) - at(series.get("N0")!, s);
  const others = [1, 2, 3, 4, 5].map((k) => at(series.get(`N${k}`)!, e) - at(series.get(`N${k}`)!, s));
  const exN0 = ex.get("N0")!;
  const exChg = exN0.find((b) => b.date >= e)!.close - exN0.find((b) => b.date >= s)!.close;
  check("level excess change = own change − others' mean change", near(exChg, own - others.reduce((a, x) => a + x, 0) / 5, 1e-9), `${exChg.toFixed(5)}`);
  check("the ratio version still drops values ≤ 0 (so level runs must not use it)", (excessVsOthersBars(series).get("N0")?.length ?? 0) < exN0.length);
  const level = { mode: "level" as const, scale: 100 };
  const bars = Object.fromEntries(ex);
  const rg = groupPeriodRange(bars, ["N0", "N1", "N2"], "2025-03-01", "2025-03-31", "2025-03-01", 0.2, 5, 15, level);
  check("groupPeriodRange prices level changes", !!rg && Number.isFinite(rg.bear) && Number.isFinite(rg.bull) && rg.n >= 5, rg ? `bear ${rg.bear.toFixed(2)} bull ${rg.bull.toFixed(2)} n ${rg.n}` : "null");
  check("level widening is linear; % widening unchanged", widenRangeBear(-10, 2, true) === -20 && widenRangeBull(8, 1.5, true) === 12 && near(widenRangeBull(10, 2), 21, 1e-9));
}

// ── 6. Density gate: quarterly blocked ──────────────────────────────────────
console.log("\n6. density gate");
{
  // Quarterly print forward-filled onto every trading day (reads as quarterly).
  let lastQ = "", qv = 10;
  const quarterly = DATES.map((time) => { const q = `${time.slice(0, 4)}-${Math.floor((+time.slice(5, 7) - 1) / 3)}`; if (q !== lastQ) { lastQ = q; qv += 0.3; } return { time, value: qv }; });
  const g = densityGate("seasonal", quarterly);
  check("quarterly series → seasonal blocked", g.verdict === "block" && g.info.freq === "quarterly", g.reason);
  const r = rng(1); let dv = 15;
  const daily = DATES.map((time) => { dv *= 1 + 0.01 * gauss(r); return { time, value: dv }; });
  check("daily multiple → allowed", densityGate("seasonal", daily).verdict === "allow");
  let si = 5; let k = 0;
  const semi = DATES.map((time) => { if (++k % 10 === 0) si += 0.1 * gauss(r); return { time, value: si }; });
  check("semi-monthly (short interest) → warned", densityGate("seasonal", semi).verdict === "warn", densityGate("seasonal", semi).info.freq);
}

// ── 7. Price output unchanged (verbatim copies of the pre-M1 code) ──────────
console.log("\n7. price unchanged");
{
  const r = rng(42); let px = 37;
  const bars: SRBar[] = DATES.map((date, i) => { if (i) px *= Math.exp(0.012 * gauss(r) + (inMarch(date) ? 0.001 : 0)); return { date, close: px }; });
  // seasonalBars: old inline step.
  const pts = [...bars.map((b) => ({ time: b.date, value: b.close })), { time: "2009-01-05", value: 0 }, { time: "2009-01-06", value: NaN }].reverse();
  const oldStep = pts.filter((q) => Number.isFinite(q.value) && q.value > 0).map((q) => ({ date: q.time.slice(0, 10), close: q.value })).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  check("toSeasonalBars(price) = the old seasonalBars filter / sort", JSON.stringify(toSeasonalBars(pts)) === JSON.stringify(oldStep) && JSON.stringify(toSeasonalBars(pts, "close")) === JSON.stringify(oldStep));
  check("toSeasonalBars(metric) keeps 0 / negative values", toSeasonalBars([{ time: "2020-01-02", value: -1 }, { time: "2020-01-01", value: 0 }], "2s10s").length === 2);
  // buildReturnTable: old code.
  const firstAtOrAfter = (dates: string[], iso: string) => { let lo = 0, hi = dates.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (dates[mid] < iso) lo = mid + 1; else hi = mid; } return lo; };
  const CUM = [0, 31, 60, 91, 121, 152, 182, 213, 244, 274, 305, 335];
  const mmddOfDoy = (doy: number) => { let m = 11; while (m > 0 && CUM[m] > doy) m--; return `${String(m + 1).padStart(2, "0")}-${String(doy - CUM[m] + 1).padStart(2, "0")}`; };
  const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  const spanStart = (y: number, doy: number) => { const mmdd = mmddOfDoy(doy); return mmdd === "02-29" && !isLeap(y) ? `${y}-02-28` : `${y}-${mmdd}`; };
  function legacyTable(b: SRBar[], horizonDays: number) {
    const ax = yearAxis([b]); const Y = Math.max(0, ax.lastYear - ax.firstYear + 1); const R = new Float64Array(366 * Y).fill(NaN); const n = b.length; const dates = b.map((x) => x.date);
    const y0 = Math.max(ax.firstYear, +dates[0].slice(0, 4)), y1 = Math.min(ax.lastYear, +dates[n - 1].slice(0, 4));
    for (let y = y0; y <= y1; y++) { const yi = y - ax.firstYear; for (let d = 0; d < 366; d++) { const s = spanStart(y, d); const si = firstAtOrAfter(dates, s); if (si >= n || dates[si] > isoAddDays(s, 7)) continue; const ei = firstAtOrAfter(dates, isoAddDays(s, horizonDays)); if (ei >= n || ei <= si) continue; const a = b[si].close, c = b[ei].close; if (a > 0 && c > 0) R[d * Y + yi] = (c / a - 1) * 100; } }
    return { firstYear: ax.firstYear, Y, R, horizonDays };
  }
  const tNew = buildReturnTable(bars, 30), tOld = legacyTable(bars, 30);
  check("buildReturnTable default = the old code bit-for-bit", tNew.Y === tOld.Y && tNew.R.every((v, i) => (Number.isNaN(v) && Number.isNaN(tOld.R[i])) || v === tOld.R[i]));
  check("buildReturnTable explicit pct = default", buildReturnTable(bars, 61, undefined, { mode: "pct", scale: 1 }).R.every((v, i, R) => { const d = buildReturnTable(bars, 61).R[i]; return (Number.isNaN(v) && Number.isNaN(d)) || v === d; }));
  // barsReturnFor / barsPricing: old code.
  const dates = bars.map((b) => b.date);
  const legacyRF = (s: string, e: string) => { const si = firstAtOrAfter(dates, s), ei = firstAtOrAfter(dates, e); if (si >= dates.length || ei >= dates.length || ei <= si || dates[si] > isoAddDays(s, 7)) return null; const a = bars[si].close, b = bars[ei].close; return a > 0 && b > 0 ? (b / a - 1) * 100 : null; };
  const rf = barsReturnFor(bars).returnFor, bp = barsPricing(bars).returnFor;
  let same = true;
  for (let k = 0; k < 500; k++) { const s = isoAddDays("2009-01-01", (k * 37) % 6000), e = isoAddDays(s, 5 + (k % 120)); if (rf(s, e) !== legacyRF(s, e) || bp(s, e) !== legacyRF(s, e)) { same = false; break; } }
  check("barsReturnFor / barsPricing default = the old pricing (500 spans)", same);
  // dailyVol / randomWalkBars: old code.
  const legacyVol = (b: SRBar[]) => { let s = 0, s2 = 0, c = 0; for (let i = 1; i < b.length; i++) { const v = Math.log(b[i].close / b[i - 1].close); if (!Number.isFinite(v)) continue; s += v; s2 += v * v; c++; } if (c < 2) return 0.015; const m = s / c; return Math.sqrt(Math.max(0, s2 / c - m * m)); };
  check("dailyVol default = the old code", dailyVol(bars) === legacyVol(bars) && dailyVol([bars[0]]) === 0.015);
  const prng = (seed: number) => { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
  const legacyRW = (ds: string[], vol: number, seed: number) => { const rr = prng(seed); let p = 100; return ds.map((date, i) => { if (i) { const u = Math.max(rr(), 1e-12), v = rr(); p *= Math.exp(vol * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)); } return { date, close: p }; }); };
  check("randomWalkBars default = the old code", JSON.stringify(randomWalkBars(DATES, 0.013, 5003)) === JSON.stringify(legacyRW(DATES, 0.013, 5003)));
  check("minedScoreAt default = explicit pct", minedScoreAt(bars, "2024-03-05", SEASONAL_SCAN_DEFAULTS, true) === minedScoreAt(bars, "2024-03-05", SEASONAL_SCAN_DEFAULTS, true, { mode: "pct", scale: 1 }));
  // The scan on composite bars (PerfFamily basket / ex rows) = shared pricing on price.
  const years = [...new Set(dates.map((d) => +d.slice(0, 4)))];
  const a = scanSeasonalWindows(years, barsPricing(bars).returnFor, { ...SEASONAL_SCAN_DEFAULTS, minYears: 5 });
  const b = scanSeasonalWindows(years, legacyRF, { ...SEASONAL_SCAN_DEFAULTS, minYears: 5 });
  check("composite scan on price unchanged", JSON.stringify(a) === JSON.stringify(b) && a.bullish.length > 0);
}

console.log(fails ? `\n${fails} failure(s)` : "\nall metric M1 checks passed");
process.exit(fails ? 1 : 0);
