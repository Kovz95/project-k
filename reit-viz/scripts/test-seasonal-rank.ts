// Golden tests for Seasonal Rank (docs/seasonal-rank-plan.md S0). Run: npx tsx scripts/test-seasonal-rank.ts
import {
  doyIndex, mmddOfDoy, spanStart, buildReturnTable, forecastAt, forecastSeries, excessTables, calendarPlacebo,
  randomWalkBars, dailyVol, minedScoreAt, yearAxis, statsOf, calendarOnly, SR_DEFAULTS, type SRBar,
} from "../shared/seasonalRank";
import { scanSeasonalWindows, SEASONAL_SCAN_DEFAULTS } from "../shared/seasonalScan";

let failures = 0;
const check = (c: boolean, m: string) => { console.log(`${c ? "  ok  " : "  FAIL"} ${m}`); if (!c) failures++; };
function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function weekdays(from: string, to: string): string[] {
  const out: string[] = []; for (let t = Date.parse(from + "T00:00:00Z"); t <= Date.parse(to + "T00:00:00Z"); t += 864e5) { const d = new Date(t); if (d.getUTCDay() % 6) out.push(d.toISOString().slice(0, 10)); }
  return out;
}
const DATES = weekdays("2006-01-02", "2025-12-31");
/** Random walk with an optional planted drift inside [MM-DD from, MM-DD to). */
function planted(seed: number, drift = 0, from = "03-01", to = "04-01", vol = 0.012): SRBar[] {
  const r = rng(seed); let px = 100;
  return DATES.map((date, i) => {
    if (i) { const md = date.slice(5); const u = Math.max(r(), 1e-12), v = r(); px *= Math.exp(vol * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v) + (md >= from && md < to ? drift : 0)); }
    return { date, close: px };
  });
}
function spearman(a: number[], b: number[]): number {
  const rank = (v: number[]) => { const idx = v.map((_, i) => i).sort((x, y) => v[x] - v[y]); const r = new Array(v.length); idx.forEach((k, i) => { r[k] = i; }); return r; };
  const ra = rank(a), rb = rank(b); const n = a.length; let s = 0; for (let i = 0; i < n; i++) s += (ra[i] - rb[i]) ** 2; return 1 - (6 * s) / (n * (n * n - 1));
}

console.log("1. calendar");
check(doyIndex("2023-01-01") === 0 && doyIndex("2024-02-29") === 59 && doyIndex("2023-03-01") === 60 && doyIndex("2023-12-31") === 365, "day-of-year on a leap calendar");
check([...Array(366).keys()].every((d) => doyIndex(`2000-${mmddOfDoy(d)}`) === d), "MM-DD ↔ day-of-year round-trips");
check(spanStart(2023, 59) === "2023-02-28" && spanStart(2024, 59) === "2024-02-29", "Feb 29 maps to Feb 28 in common years");

console.log("2. no look-ahead");
{
  const bars = planted(1, 0.002);
  const cut = "2019-06-30";
  const altered = bars.map((b) => (b.date > cut ? { ...b, close: b.close * (1 + 0.5 * Math.sin(+b.date.slice(8, 10))) } : b));
  const ax = yearAxis([bars]);
  const s1 = forecastSeries(buildReturnTable(bars, 30, ax), DATES);
  const s2 = forecastSeries(buildReturnTable(altered, 30, ax), DATES);
  let diff = 0, later = 0;
  DATES.forEach((d, i) => { const same = (Number.isNaN(s1[i]) && Number.isNaN(s2[i])) || s1[i] === s2[i]; if (d <= cut && !same) diff++; if (d > "2021-01-01" && !same) later++; });
  check(diff === 0, `changing bars after ${cut} never changes an earlier forecast (${diff} differ)`);
  check(later > 0, "…and does change later ones (the test can see a difference)");
}

console.log("3. reconciles with Seasonal Patterns (full-sample = the scan's stats)");
{
  const bars = planted(7, 0.0015, "05-01", "06-15");
  const dates = bars.map((b) => b.date);
  const fa = (iso: string) => { let lo = 0, hi = dates.length; while (lo < hi) { const m = (lo + hi) >> 1; if (dates[m] < iso) lo = m + 1; else hi = m; } return lo; };
  const returnFor = (s: string, e: string) => { const si = fa(s), ei = fa(e); if (si >= dates.length || ei >= dates.length || ei <= si) return null; const lim = new Date(Date.parse(s + "T00:00:00Z") + 7 * 864e5).toISOString().slice(0, 10); if (dates[si] > lim) return null; return (bars[ei].close / bars[si].close - 1) * 100; };
  const years = [...new Set(dates.map((d) => +d.slice(0, 4)))];
  const scan = scanSeasonalWindows(years, returnFor, { ...SEASONAL_SCAN_DEFAULTS, grid: "month", minDays: 30, maxDays: 30, steps: 1, top: 50, minYears: 1 });
  const table = buildReturnTable(bars, 30);
  let worst = 0, checked = 0;
  for (const w of [...scan.bullish, ...scan.bearish]) {
    const f = forecastAt(table, `2026-${w.startMMDD}`, { ...SR_DEFAULTS, minYears: 1 });
    worst = Math.max(worst, Math.abs(f.mean - w.avgReturn), Math.abs(f.t - w.tStat), Math.abs(f.win - w.winRate), Math.abs(f.n - w.years), Math.abs(f.median - w.medianReturn));
    checked++;
  }
  check(checked >= 10 && worst < 1e-9, `${checked} month-start 30d windows: avg / median / win / t / years identical (worst ${worst.toExponential(1)})`);
}

console.log("4. finds a planted seasonality; random walks don't rank");
{
  const names = Array.from({ length: 24 }, (_, i) => planted(100 + i, i < 12 ? 0.0025 : 0));
  const ax = yearAxis(names);
  const tables = names.map((b) => buildReturnTable(b, 30, ax));
  const scores = tables.map((t) => forecastAt(t, "2026-03-01").score ?? 0);
  const planted12 = scores.slice(0, 12), plain = scores.slice(12);
  check(Math.min(...planted12) > Math.max(...plain), `on Mar 1 all 12 planted names outrank the 12 plain ones (min ${Math.min(...planted12).toFixed(2)} vs max ${Math.max(...plain).toFixed(2)})`);
  // Pure random walks: IC of the forecast vs the realised next 30d over month starts ≈ 0.
  const rw = Array.from({ length: 30 }, (_, i) => planted(500 + i, 0));
  const ax2 = yearAxis(rw); const tb = rw.map((b) => buildReturnTable(b, 30, ax2));
  const ics: number[] = [];
  for (let y = 2016; y <= 2024; y++) for (let m = 1; m <= 12; m++) {
    const iso = `${y}-${String(m).padStart(2, "0")}-01`; const yi = y - ax2.firstYear; const d = doyIndex(iso);
    const f = tb.map((t) => forecastAt(t, iso).score ?? NaN), real = tb.map((t) => t.R[d * t.Y + yi]);
    const ok = f.map((v, i) => Number.isFinite(v) && Number.isFinite(real[i]));
    if (ok.filter(Boolean).length >= 10) ics.push(spearman(f.filter((_, i) => ok[i]), real.filter((_, i) => ok[i])));
  }
  const mIC = ics.reduce((s, v) => s + v, 0) / ics.length;
  check(Math.abs(mIC) < 0.05, `random walks: mean IC over ${ics.length} month starts = ${mIC.toFixed(3)} (≈ 0)`);
}

console.log("5. peer excess removes the common seasonal move");
{
  const common = Array.from({ length: 8 }, (_, i) => planted(900 + i, 0.003)); // everyone up in March
  const ax = yearAxis(common); const tables = common.map((b) => buildReturnTable(b, 30, ax));
  const raw = tables.map((t) => forecastAt(t, "2026-03-01").score ?? 0);
  const ex = excessTables(tables, tables.map(() => 0)).map((t) => forecastAt(t, "2026-03-01").score ?? 0);
  check(Math.min(...raw) > 2 && Math.max(...ex.map(Math.abs)) < Math.min(...raw) / 2, `raw scores all high (min ${Math.min(...raw).toFixed(1)}); excess scores small (max |${Math.max(...ex.map(Math.abs)).toFixed(2)}|)`);
  // Self-excluded mean on a hand example.
  const mk = (v: number[]) => ({ firstYear: 2000, Y: 1, R: Float64Array.from({ length: 366 }, (_, d) => (d === 0 ? v[0] : NaN)), horizonDays: 30 });
  const e = excessTables([mk([10]), mk([4]), mk([2]), mk([0])], [0, 0, 0, 0]);
  check(Math.abs(e[0].R[0] - (10 - 2)) < 1e-12 && Math.abs(e[3].R[0] - (0 - 16 / 3)) < 1e-12, "excess = own − mean of the OTHER peers");
  const few = excessTables([mk([10]), mk([4]), mk([2])], [0, 0, 0]);
  check(Number.isNaN(few[0].R[0]), "fewer than 3 other peers → no excess");
}

console.log("6. calendar placebo keeps each year's returns but kills the planted effect");
{
  const names = Array.from({ length: 12 }, (_, i) => planted(1200 + i, 0.003));
  const ax = yearAxis(names); const t0 = buildReturnTable(names[0], 30, ax); const p0 = calendarPlacebo(t0, 7);
  const L = 366 - 30;
  const col = (t: typeof t0, yi: number) => [...Array(L).keys()].map((d) => t.R[d * t.Y + yi]).filter(Number.isFinite).sort((a, b) => a - b).join(",");
  check(col(t0, 8) === col(p0, 8), "a year's in-year spans are the same multiset after the rotation");
  const inYear = new Set([...Array(L).keys()].map((d) => t0.R[d * t0.Y + 8]).filter(Number.isFinite));
  check([...Array(366).keys()].every((d) => { const v = p0.R[d * p0.Y + 8]; return !Number.isFinite(v) || inYear.has(v); }), "every placebo value is a span that finished inside its own year (no recent-return leak)");
  const real = names.map((b) => forecastAt(buildReturnTable(b, 30, ax), "2026-03-01").score ?? 0);
  const plac = names.map((b, i) => forecastAt(calendarPlacebo(buildReturnTable(b, 30, ax), 31 + i), "2026-03-01").score ?? 0);
  const mean = (v: number[]) => v.reduce((s, x) => s + x, 0) / v.length;
  check(mean(real) > 3 && Math.abs(mean(plac)) < 1.2, `planted March score ${mean(real).toFixed(2)} → placebo ${mean(plac).toFixed(2)}`);
}

console.log("7. shrinkage, lookback, min years");
{
  const s5 = statsOf([1, 2, 3, 2, 1], { minYears: 5, shrinkK: 5 });
  check(Math.abs((s5.score ?? 0) - s5.t * Math.sqrt(5 / 10)) < 1e-12, "score = t · √(n/(n+k))");
  check(statsOf([1, 2, 3], { minYears: 5, shrinkK: 5 }).score === null, "fewer than min years → no score");
  const t = buildReturnTable(planted(3, 0.001), 30);
  check(forecastAt(t, "2026-03-01", { ...SR_DEFAULTS, lookback: 8 }).n === 8, "lookback keeps the last 8 years");
  check(forecastAt(t, "2026-03-01", SR_DEFAULTS, true).years!.every((y) => y < 2026), "only prior years are used");
}

console.log("8. mined-window score: out-of-sample uses no future");
{
  const bars = planted(77, 0.002);
  const scanOpts = { ...SEASONAL_SCAN_DEFAULTS, top: 10 };
  const iso = "2018-03-05";
  const altered = bars.map((b) => (b.date > iso ? { ...b, close: b.close * 1.3 } : b));
  check(minedScoreAt(bars, iso, scanOpts, true) === minedScoreAt(altered, iso, scanOpts, true), "OOS mined score ignores bars after the date");
  check(minedScoreAt(bars, iso, scanOpts, false) !== minedScoreAt(altered.map((b, i) => (b.date > iso ? { ...b, close: b.close * (1 + 0.2 * Math.sin(i)) } : b)), iso, scanOpts, false), "in-sample mined score does see the future (look-ahead)");
  check(Math.abs(dailyVol(randomWalkBars(DATES, 0.015, 3)) - 0.015) < 0.001, "random-walk control matches the target volatility");
}

console.log("9. calendar only: drift out, seasonality in, still causal");
{
  // Drifters: steady outperformance all year, no seasonality.
  const drift = Array.from({ length: 10 }, (_, i) => planted(2000 + i, 0, "03-01", "04-01", 0.012).map((b, k) => ({ ...b, close: b.close * Math.exp((i - 4.5) * 0.0006 * k) })));
  const ax = yearAxis(drift); const raw = drift.map((b) => buildReturnTable(b, 30, ax));
  const rawS = raw.map((t) => forecastAt(t, "2026-03-01").score ?? 0);
  const coS = raw.map((t) => forecastAt(calendarOnly(t), "2026-03-01").score ?? 0);
  const order = rawS.map((_, i) => i);
  const rRaw = spearman(rawS, order), rCo = spearman(coS, order);
  check(rRaw > 0.9 && Math.abs(rCo) < 0.6, `raw score lines up with drift (ρ ${rRaw.toFixed(2)}); calendar-only doesn't (ρ ${rCo.toFixed(2)})`);
  const seas = Array.from({ length: 12 }, (_, i) => planted(2100 + i, i < 6 ? 0.0025 : 0));
  const ax2 = yearAxis(seas); const co = seas.map((b) => forecastAt(calendarOnly(buildReturnTable(b, 30, ax2)), "2026-03-01").score ?? 0);
  check(Math.min(...co.slice(0, 6)) > Math.max(...co.slice(6)), "planted March seasonality still ranks first under calendar-only");
  // Causality with a long span early in the year (the year mean must not peek past the as-of date).
  const bars = planted(9, 0.002);
  const cut = "2019-02-15";
  const altered = bars.map((b) => (b.date > cut ? { ...b, close: b.close * (1 + 0.4 * Math.cos(+b.date.slice(5, 7))) } : b));
  const a1 = forecastSeries(calendarOnly(buildReturnTable(bars, 91, yearAxis([bars]))), DATES);
  const a2 = forecastSeries(calendarOnly(buildReturnTable(altered, 91, yearAxis([bars]))), DATES);
  let diff = 0; DATES.forEach((d, i) => { if (d <= cut && !((Number.isNaN(a1[i]) && Number.isNaN(a2[i])) || a1[i] === a2[i])) diff++; });
  check(diff === 0, `calendar-only 91d forecast never changes before ${cut} when later bars change (${diff} differ)`);
}

console.log(failures ? `\n${failures} FAILURE(S)` : "\nall passed");
process.exit(failures ? 1 : 0);
