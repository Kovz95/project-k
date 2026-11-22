// Golden checks for Daily / Weekly / Monthly bars on Event Lab › Performance (shared/barMode).
// Run: npx tsx scripts/test-bar-mode.ts   (uses data/yahoo-cache/O.json + PLD.json)
import fs from "fs";
import path from "path";
import { coarseAxis, coarseIdxMap, resampleBars, resampleSeries, barKey, horizonBars, barsFor } from "../shared/barMode";
import { perfBars, perfMonthStats, perfPeriodContext, perfFillPeriodRow, perfFillSeasonalRow, seasonalPricing, perfFindDateIdx } from "../server/perfCore";
import { periodStartDate } from "../shared/periodStart";
import { afterStats, regimeStats, statesForReturns, dailyReturns, rankToday, regimeCourseAll, AFTER_H, barScale } from "../shared/macroRegimes";
import { buildReturnTable, yearAxis } from "../shared/seasonalRank";
import { fillEventStats } from "../client/src/lib/eventWindowStats";
import { monthDetail, periodDetail, quarterDetail, eventDetail } from "../shared/perfPaths";
import { monthTable, eventReaction, momentumScores } from "../client/src/lib/perfGroupScores";
import { barsPricingOn } from "../shared/seasonalCourse";

let fails = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "PASS" : "FAIL"}  ${msg}`); if (!cond) fails++; };
const close = (a: number | null | undefined, b: number | null | undefined, tol = 1e-9) => a != null && b != null && Math.abs(a - b) <= tol;

function load(sym: string) {
  const y = JSON.parse(fs.readFileSync(path.join("data", "yahoo-cache", `${sym}.json`), "utf8"));
  const dates: string[] = [], closes: number[] = [];
  y.dates.forEach((d: string, i: number) => { const c = y.closes[i]; if (c > 0) { dates.push(d); closes.push(c); } });
  const closeMap = new Map<number, number>(closes.map((c, i) => [i, c]));
  return { dates, closes, closeMap };
}
const O = load("O");

// ── Resampler ──
const axW = coarseAxis(O.dates, "weekly"), axM = coarseAxis(O.dates, "monthly");
ok(axW.dates.every((d, i) => i === 0 || barKey(d, "weekly") !== barKey(axW.dates[i - 1], "weekly")), "weekly axis: one bar per week");
ok(axM.dates.every((d, i) => i === 0 || d.slice(0, 7) !== axM.dates[i - 1].slice(0, 7)), "monthly axis: one bar per month");
ok(axM.dates.slice(0, -1).every((d, i) => axM.dates[i + 1].slice(0, 7) !== d.slice(0, 7) && O.dates.filter((x) => x.slice(0, 7) === d.slice(0, 7)).pop() === d), "monthly bar = the month's last trading day");
ok(axW.dates.every((d) => new Date(d + "T00:00:00Z").getUTCDay() !== 0), "weekly bars never on a Sunday");
ok(axW.dates[axW.dates.length - 1] === O.dates[O.dates.length - 1] && axM.dates[axM.dates.length - 1] === O.dates[O.dates.length - 1], "forming bar = latest close");
const mM = coarseIdxMap(O.closeMap, axM);
ok(mM.size === axM.dates.length && [...mM.entries()].every(([b, c]) => c === O.closes[O.dates.indexOf(axM.dates[b])]), "monthly map = month-end closes");
const rb = resampleBars(O.dates.map((d, i) => ({ date: d, close: O.closes[i] })), "monthly");
ok(rb.length === axM.dates.length && rb.every((b, i) => b.date === axM.dates[i]), "resampleBars matches coarseAxis");
ok(JSON.stringify(resampleBars(rb, "monthly")) === JSON.stringify(rb), "resampleBars is idempotent");
const rs = resampleSeries(["2024-01-02", "2024-01-03", "2024-01-31"], [1, 2, null], "monthly");
ok(rs.dates[0] === "2024-01-31" && rs.values[0] === 2, "resampleSeries keeps the last finite value");
ok(horizonBars(5, "monthly") === 0 && horizonBars(21, "monthly") === 1 && horizonBars(63, "weekly") === 13 && horizonBars(-21, "weekly") === -4, "horizonBars");
ok(barsFor(21, "weekly") === 4 && barsFor(5, "monthly") === 1, "barsFor");

// ── Monthly view: month returns identical on daily vs monthly bars ──
const dS = perfMonthStats(O.closeMap, O.dates);
const mB = perfBars(O.closeMap, O.dates, "monthly");
const mS = perfMonthStats(mB.closeMap, mB.dates);
let same = 0, n = 0;
for (const [ym, r] of dS.ymRet) { n++; if (close(r, mS.ymRet.get(ym), 1e-9)) same++; }
ok(n > 100 && same === n, `Monthly view: ${same}/${n} month returns equal on monthly bars`);
let hitEq = 0; for (const [ym, r] of mS.ymRet) if (close(r, mS.ymMaxRet.get(ym))) hitEq++;
ok(hitEq === mS.ymRet.size, "monthly bars: Hit peak = the month-end return");
const wB = perfBars(O.closeMap, O.dates, "weekly");
const wS = perfMonthStats(wB.closeMap, wB.dates);
// Weekly bars: a month runs from the prior month's last WEEKLY close; its peak is a weekly close.
let ge = 0; for (const [ym, r] of wS.ymRet) if ((wS.ymMaxRet.get(ym) ?? -Infinity) >= r - 1e-9) ge++;
ok(wS.ymRet.size > 100 && ge === wS.ymRet.size, "weekly: month peak ≥ month return, every month");

// ── Periods / Quarterly ──
const rowD: any = {}, rowM: any = {}, rowW: any = {};
perfFillPeriodRow(rowD, O.closeMap, O.dates, perfPeriodContext(O.dates));
perfFillPeriodRow(rowM, mB.closeMap, mB.dates, perfPeriodContext(mB.dates));
perfFillPeriodRow(rowW, wB.closeMap, wB.dates, perfPeriodContext(wB.dates));
console.log("   12M d/w/m", rowD["12M"]?.toFixed(2), rowW["12M"]?.toFixed(2), rowM["12M"]?.toFixed(2), "| Q1 d/m", rowD.Q1?.toFixed(3), rowM.Q1?.toFixed(3));
// Monthly 12M prices from the month-end bar on or before the start date ("bar on or before"),
// not the daily start bar, so compare it with daily closes measured from THAT bar. Comparing
// against the daily 12M (a different start close) made these checks depend on the run date:
// swept over 2,000 end dates, the old Max/Min check failed on 56% and "within 8 pts" on 7%.
const mLast = mB.dates[mB.dates.length - 1], m12Target = periodStartDate(mLast, "12M");
const m12Start = mB.dates[Math.max(0, perfFindDateIdx(mB.dates, m12Target))];
const rowDs: any = {};
perfFillPeriodRow(rowDs, O.closeMap, O.dates, perfPeriodContext(O.dates, m12Start, mLast));
ok(m12Start <= m12Target && O.dates.includes(m12Start),`monthly 12M starts at the month-end bar on or before ${m12Target} (${m12Start})`);
ok(close(rowM["12M"], rowDs.custom, 1e-9), "monthly 12M = daily return from the same bar");
ok(rowM["12MMax"] <= rowDs.customMax + 1e-9 && rowM["12MMin"] >= rowDs.customMin - 1e-9, "monthly Max/Min inside daily Max/Min (same start bar)");
ok(rowW["1W"] != null, "weekly 1W has a value");
// Quarter returns on monthly bars: prior quarter-end close → quarter-end close.
ok(rowM.Q1 != null && rowM.Q4 != null, "quarters on monthly bars");

// ── Seasonal Patterns ──
const opts = { minYears: 5, minDays: 30, maxDays: 180, steps: 3, grid: "semimonth", top: 30, distinct: true } as any;
const sD: any = {}, sM: any = {}, sW: any = {};
perfFillSeasonalRow(sD, O.closeMap, O.dates, opts);
perfFillSeasonalRow(sM, mB.closeMap, mB.dates, opts);
perfFillSeasonalRow(sW, wB.closeMap, wB.dates, opts);
console.log("   windows d/w/m", sD.bullish?.length, sW.bullish?.length, sM.bullish?.length, "| live m", [...(sM.bullish ?? []), ...(sM.bearish ?? [])].filter((w: any) => w.current).length);
ok((sM.bullish?.length ?? 0) > 0 && (sW.bullish?.length ?? 0) > 0, "seasonal windows on weekly + monthly bars");
const pm = seasonalPricing(mB.closeMap, mB.dates);
const prevEnd = mB.dates.filter((d) => d <= "2019-03-01").pop()!, mayEnd = mB.dates.filter((d) => d <= "2019-05-31").pop()!;
const want = (mB.closeMap.get(mB.dates.indexOf(mayEnd))! / mB.closeMap.get(mB.dates.indexOf(prevEnd))! - 1) * 100;
ok(close(pm.returnFor("2019-03-01", "2019-05-31"), want), "monthly window 1 Mar→31 May prices Feb-end → May-end");
ok(pm.returnFor("2019-03-05", "2019-03-20") === null, "window inside one month bar → no value");
const live = [...(sM.bullish ?? []), ...(sM.bearish ?? [])].find((w: any) => w.course);
ok(!live || (live.course.day >= 1 && live.course.n > 0), "course stats on monthly bars");

// ── Regimes ──
const ret = dailyReturns(O.closes);
const lab = new Int8Array(O.closes.length);
for (let i = 0; i < lab.length; i++) lab[i] = Math.floor(i / 300) % 2; // synthetic 2-state timeline
const dAfter = afterStats(O.closes, lab, null, 2);
const mCloses = axM.dates.map((d) => O.closes[O.dates.indexOf(d)]);
const mLab = new Int8Array(axM.dates.map((d) => lab[O.dates.indexOf(d)]));
const mAfter = afterStats(mCloses, mLab, null, 2, null, "monthly");
ok(mAfter.abs[0][0].n === 0 && mAfter.abs[0][0].avg === null, "monthly: +1W after-start is empty");
ok(mAfter.abs[0][1].n > 0 && mAfter.abs[0][3].n > 0, "monthly: +1M / +6M after-start have starts");
ok(dAfter.abs[0][1].n > 0, "daily after-start unchanged shape");
const dStats = regimeStats(ret, statesForReturns(lab), null, { nStates: 2 });
const mStats = regimeStats(dailyReturns(mCloses), statesForReturns(mLab), null, { nStates: 2, bar: "monthly" });
console.log("   ann s0 d/m", dStats.abs[0].ann?.toFixed(2), mStats.abs[0].ann?.toFixed(2), "blocks d/m", dStats.abs[0].blocks, mStats.abs[0].blocks);
ok(mStats.abs[0].ann != null && Math.abs(mStats.abs[0].ann! - dStats.abs[0].ann!) < 6, "monthly annualised return ≈ daily (×12 vs ×252)");
ok(barScale("weekly").block === 4 && barScale("monthly").perYear === 12 && barScale().block === 21, "barScale constants");
const rkM = rankToday(dailyReturns(mCloses), mLab, mLab[mLab.length - 1], 2, undefined, "monthly");
ok(rkM.n > 0, "monthly regime rank has blocks");
const cM = regimeCourseAll(mCloses, null, mLab, mLab[mLab.length - 1], null, "monthly");
ok(Object.keys(cM).length === 0 || (cM[5].abs === null && AFTER_H.every((h) => h in cM)), "monthly course: +1W key present and empty");

// ── Seasonal Rank ──
const bD = O.dates.map((d, i) => ({ date: d, close: O.closes[i] }));
const bM = resampleBars(bD, "monthly");
const ax = yearAxis([bD]);
const tD = buildReturnTable(bD, 30, ax), tM = buildReturnTable(bM, 30, ax, null, "monthly"), tMd = buildReturnTable(bM, 30, ax);
const cnt = (R: Float64Array) => R.reduce((a, v) => a + (Number.isFinite(v) ? 1 : 0), 0);
console.log("   SR spans d / m / m-with-daily-rule", cnt(tD.R), cnt(tM.R), cnt(tMd.R));
ok(cnt(tM.R) > cnt(tD.R) * 0.5, "monthly SR table priced most spans (bar on or before)");

// ── Event windows ──
const evDates = ["2018-02-20", "2019-02-20", "2020-02-20", "2021-02-20", "2022-02-22"];
const row: any = { eventCount: 0, avg: {}, winRate: {}, median: {} };
const idxM = new Map(axM.dates.map((d, i) => [d, i]));
fillEventStats(row, mM, evDates, axM.dates, idxM, [1, 5, 21, 63], null, (w) => horizonBars(w, "monthly"));
ok(row.avg[1] == null && row.avg[5] == null && row.avg[21] != null && row.avg[63] != null, "monthly events: +1D/+1W empty, +1M/+3M filled");
const febEnd = axM.dates.filter((d) => d.startsWith("2019-02")).pop()!, mayE = axM.dates.filter((d) => d.startsWith("2019-05")).pop()!;
const row1: any = { eventCount: 0, avg: {}, winRate: {}, median: {} };
fillEventStats(row1, mM, ["2019-02-20"], axM.dates, idxM, [63], null, (w) => horizonBars(w, "monthly"));
ok(close(row1.avg[63], (mM.get(idxM.get(mayE)!)! / mM.get(idxM.get(febEnd)!)! - 1) * 100), "monthly +3M from the event's month bar");

// ── Path charts on bars (shared/perfPaths on the coarse series = the table cells) ──
{
  const cM = Float64Array.from(mB.dates, (_, i) => mB.closeMap.get(i) ?? NaN);
  const md = monthDetail(mB.dates, cM, 1);
  const jan = [...mS.ymRet.entries()].filter(([ym]) => ym.endsWith("-01"));
  ok(!!md && md.instances.length === jan.length && md.instances.every((ins) => close(ins.final, mS.ymRet.get(`${ins.label}-01`), 1e-9)), "monthly path: every January final = the Monthly table's month return");
  const pd = periodDetail(mB.dates, cM, "12M");
  ok(!!pd && close(pd.instances[0].final, rowM["12M"], 1e-9), "monthly 12M path ends on the Periods cell");
  const qd = quarterDetail(mB.dates, cM, 1);
  ok(!!qd && qd.instances.length > 10, "monthly quarter paths");
  const ev = eventDetail(axM.dates, Float64Array.from(axM.dates, (_, i) => mM.get(i) ?? NaN), ["2019-02-20"], 1, 3, null, "mo");
  ok(!!ev && ev.xLabels[0] === "-1mo" && close(ev.instances[0].points[4], row1.avg[63], 1e-9), "monthly event path +3mo = the Event Returns cell");
}

// ── Group calls on bars ──
{
  const mBars = resampleBars(bD, "monthly");
  const tb = monthTable(mBars, undefined, "monthly");
  let eq = 0, n2 = 0;
  for (const y of tb.years) for (let m = 1; m <= 12; m++) { const v = tb.rets.get(y)![m - 1]; const ref = mS.ymRet.get(`${y}-${String(m).padStart(2, "0")}`); if (Number.isFinite(v) && ref != null) { n2++; if (close(v, ref, 1e-9)) eq++; } }
  ok(n2 > 100 && eq === n2, `group monthTable on monthly bars = Monthly table (${eq}/${n2})`);
  const tbDailyRule = monthTable(mBars);
  ok([...tbDailyRule.rets.values()].flat().filter(Number.isFinite).length < n2 / 2, "daily pricing on monthly bars would lose most months (why bar is needed)");
  // Weekly bars: a week ending ON the 1st belongs to its own month (prior month's last bar → this
  // month's last bar, as the Monthly table). Anchoring on the 1sts mispriced ~56 of 201 months.
  const wTb = monthTable(resampleBars(bD, "weekly"), undefined, "weekly");
  let weq = 0, wn = 0;
  for (const y of wTb.years) for (let m = 1; m <= 12; m++) { const v = wTb.rets.get(y)![m - 1]; const ref = wS.ymRet.get(`${y}-${String(m).padStart(2, "0")}`); if (Number.isFinite(v) && ref != null) { wn++; if (close(v, ref, 1e-9)) weq++; } }
  ok(wn > 100 && weq === wn, `group monthTable on weekly bars = Monthly table (${weq}/${wn})`);
  // The forming monthly bar on a month's first trading day (data ending Wed 1 Oct 2025) must not
  // end September: Sep = Aug month-end close → Sep month-end close.
  if (O.dates.includes("2025-10-01")) {
    const cut = bD.filter((b) => b.date <= "2025-10-01");
    const at = (d: string) => cut.filter((b) => b.date <= d).pop()!.close;
    const sep = monthTable(resampleBars(cut, "monthly"), undefined, "monthly").rets.get(2025)![8];
    ok(close(sep, (at("2025-09-30") / at("2025-08-31") - 1) * 100, 1e-9), `forming bar on the 1st doesn't move the prior month (Sep 2025 ${sep.toFixed(2)}%)`);
  }
  ok(close(eventReaction(mBars, "2019-02-20", 3, undefined, "monthly"), row1.avg[63], 1e-9), "group eventReaction (monthly, 3 bars) = Event Returns +3M");
  ok(eventReaction(mBars, "2019-02-20", 3) === null, "daily 5-day tolerance can't find the monthly event bar");
  const pr = barsPricingOn(mBars, null, "monthly");
  ok(close(pr.returnFor("2019-03-01", "2019-05-31"), want), "barsPricingOn = server seasonal pricing on monthly bars");
  const P = load("PLD");
  const wk = { O: resampleBars(bD, "weekly"), PLD: resampleBars(P.dates.map((d, i) => ({ date: d, close: P.closes[i] })), "weekly") };
  ok(momentumScores(wk, barsFor(63, "weekly")).size === 2, "weekly momentum scores (13-week lookback)");
}

console.log(fails ? `\n${fails} FAILED` : "\nall passed");
process.exit(fails ? 1 : 0);
