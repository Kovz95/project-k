// Golden tests for the Performance path charts (docs/perf-path-charts-plan.md P0).
// The acceptance rule: every path ends exactly on its table cell. The table
// code is copied here verbatim (server/routes.ts perf* helpers, client
// dataService.fillEventStats, the server seasonal scan) and compared against
// shared/perfPaths on synthetic prices with gaps. Run: npx tsx scripts/test-perf-paths.ts
import {
  periodsSpark, periodDetail, quarterDetail, monthDetail, quarterSpark, monthSpark, eventDetail, seasonalSpark,
  serverSeasonalPricing, resample, PERIOD_KEYS, EVENT_PRE,
  periodsSparkComposite, periodDetailComposite, calendarDetailComposite, quarterSparkComposite, monthSparkComposite, seasonalSparkComposite, compositeSeasonalPricing,
} from "../shared/perfPaths";
import { periodStartDate, quarterBounds } from "../shared/periodStart";
import { scanSeasonalWindows, SEASONAL_SCAN_DEFAULTS } from "../shared/seasonalScan";

let failures = 0;
const check = (c: boolean, m: string) => { console.log(`${c ? "  ok  " : "  FAIL"} ${m}`); if (!c) failures++; };
function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
// Global date axis (weekdays) and a name with random gaps + a missing stretch.
const dates: string[] = []; for (let t = Date.parse("2010-01-04T00:00:00Z"); dates.length < 4100; t += 864e5) { const d = new Date(t); if (d.getUTCDay() % 6) dates.push(d.toISOString().slice(0, 10)); }
const r = rng(11); const c = new Float64Array(dates.length).fill(NaN); let px = 50;
for (let i = 0; i < dates.length; i++) { px *= 1 + (r() - 0.49) * 0.03; if (r() < 0.03 || (i > 1500 && i < 1512)) continue; c[i] = px; }
const closeMap = new Map<number, number>(); c.forEach((v, i) => { if (Number.isFinite(v)) closeMap.set(i, v); });
const near = (a: number | null | undefined, b: number | null | undefined) => a != null && b != null && Math.abs(a - b) < 1e-9;

// ── Server copies (routes.ts) ──
function perfFindDateIdx(target: string): number { let lo = 0, hi = dates.length - 1, best = -1; while (lo <= hi) { const mid = (lo + hi) >> 1; if (dates[mid] <= target) { best = mid; lo = mid + 1; } else hi = mid - 1; } return best; }
function perfCloseAt(i: number, back = 20) { for (let k = i; k >= Math.max(0, i - back); k--) if (closeMap.has(k)) return closeMap.get(k)!; return null; }
function perfCloseAtForward(i: number, fwd = 20) { for (let k = i; k <= i + fwd; k++) if (closeMap.has(k)) return closeMap.get(k)!; return null; }
function perfReturn(f: number, t: number) { const a = perfCloseAtForward(f), b = perfCloseAt(t); if (a === null || b === null || a === 0) return null; return ((b - a) / a) * 100; }

console.log("1. Periods: path end = each period cell; ticks inside 0..1");
{
  let lastIdx = -1; for (const k of closeMap.keys()) if (k > lastIdx) lastIdx = k;
  const tickerLastDate = dates[lastIdx];
  const sp = periodsSpark(dates, c)!;
  for (const key of PERIOD_KEYS) {
    const startIdx = Math.max(0, perfFindDateIdx(periodStartDate(tickerLastDate, key)));
    const cell = perfReturn(startIdx, lastIdx);
    check(near(sp.finals[key], cell), `${key}: spark final ${sp.finals[key]?.toFixed(4)} = cell ${cell?.toFixed(4)}`);
    const d = periodDetail(dates, c, key)!;
    check(near(d.instances[0].final, cell), `${key}: detail path ends on the cell`);
  }
  check(near(sp.path[sp.path.length - 1], sp.finals["12M"]), "sparkline ends on the 12M cell");
  check(sp.ticks.every((t) => t.frac >= 0 && t.frac <= 1) && sp.ticks.map((t) => t.frac).every((f, i, a) => i === 0 || f <= a[i - 1]), "period ticks sit right-to-left 1W, 1M, 3M, 6M along the 12M line");
  const cu = periodsSpark(dates, c, 64, { from: "2015-03-02", to: "2016-02-26" })!;
  check(near(cu.finals.custom, perfReturn(perfFindDateIdx("2015-03-02"), perfFindDateIdx("2016-02-26"))) && near(cu.path[cu.path.length - 1], cu.finals.custom), "custom range: path ends on the custom cell");
}

console.log("2. Quarterly: mean path end = Avg Qn (server qRanges = quarterBounds: prior quarter-end close → quarter end, incl. the open quarter)");
{
  const firstYear = +dates[0].slice(0, 4), lastYear = +dates[dates.length - 1].slice(0, 4);
  const qRet: Record<number, number[]> = { 1: [], 2: [], 3: [], 4: [] };
  for (let y = firstYear; y <= lastYear; y++) for (const [q, from, to] of quarterBounds(y)) {
    const fi = perfFindDateIdx(from), ti = perfFindDateIdx(to); if (fi >= 0 && ti > fi) { const v = perfReturn(fi, ti); if (v !== null) qRet[q].push(v); }
  }
  const qs = quarterSpark(dates, c);
  for (const q of [1, 2, 3, 4]) {
    const cell = qRet[q].reduce((s, v) => s + v, 0) / qRet[q].length;
    const d = quarterDetail(dates, c, q)!;
    check(near(d.mean[d.mean.length - 1], cell) && d.instances.length === qRet[q].length, `Q${q}: ${d.instances.length} years, mean end ${d.mean[d.mean.length - 1].toFixed(4)} = cell ${cell.toFixed(4)}`);
    check(near(qs.segments[q - 1].final, cell), `Q${q}: chained spark segment final = cell`);
  }
}

console.log("3. Monthly: mean path end = the month's Avg (server perfMonthStats)");
{
  const monthEnd = new Map<string, { idx: number; close: number }>();
  for (const [idx, close] of closeMap) { const ym = dates[idx].slice(0, 7); const prev = monthEnd.get(ym); if (!prev || idx > prev.idx) monthEnd.set(ym, { idx, close }); }
  const keys = [...monthEnd.keys()].sort(); const byMonth: Record<number, number[]> = {};
  for (let i = 1; i < keys.length; i++) { const cur = monthEnd.get(keys[i])!, prv = monthEnd.get(keys[i - 1])!; (byMonth[+keys[i].slice(5, 7)] ||= []).push((cur.close / prv.close - 1) * 100); }
  const ms = monthSpark(dates, c);
  let worst = 0, nOk = 0;
  for (let m = 1; m <= 12; m++) {
    const cell = byMonth[m].reduce((s, v) => s + v, 0) / byMonth[m].length;
    const d = monthDetail(dates, c, m)!;
    worst = Math.max(worst, Math.abs(d.mean[d.mean.length - 1] - cell), Math.abs((ms.segments[m - 1].final ?? NaN) - cell));
    if (d.instances.length === byMonth[m].length) nOk++;
  }
  check(worst < 1e-9 && nOk === 12, `12 months: mean ends = cells (worst ${worst.toExponential(1)}), year counts match`);
  check(ms.path.length > 12 && Number.isFinite(ms.path[ms.path.length - 1]), "chained average year is drawable");
}

console.log("4. Event Returns: path at +k = the +k cell; pre-event points invert to the −k cell");
{
  // Client fillEventStats copy.
  const dateToIdx = new Map(dates.map((d, i) => [d, i] as [string, number]));
  const evs = ["2012-03-14", "2013-07-20", "2015-11-03", "2017-02-08", "2019-08-01", "2020-12-25", "2021-12-28", dates[dates.length - 30]];
  const W = [-21, -10, -5, -1, 1, 5, 10, 21, 63];
  const wr: Record<number, number[]> = {}; for (const w of W) wr[w] = [];
  for (const ed of evs) {
    let ei = dateToIdx.get(ed);
    if (ei === undefined) { const f = perfFindDateIdx(ed); if (f < 0) continue; ei = f; if (dates[f] < ed && f + 1 < dates.length) ei = f + 1; }
    let ec: number | undefined; for (let i = ei; i <= Math.min(ei + 3, dates.length - 1); i++) if (closeMap.has(i)) { ec = closeMap.get(i)!; ei = i; break; }
    if (ec === undefined) continue;
    for (const w of W) {
      if (w > 0) { const fi = ei + w; if (fi >= dates.length) continue; let fc: number | undefined; for (let i = fi; i >= Math.max(fi - 3, ei + 1); i--) if (closeMap.has(i)) { fc = closeMap.get(i)!; break; } if (fc !== undefined) wr[w].push(((fc - ec) / ec) * 100); }
      else { const pi = ei + w; if (pi < 0) continue; let pc: number | undefined; for (let i = pi; i <= Math.min(pi + 3, ei - 1); i++) if (closeMap.has(i)) { pc = closeMap.get(i)!; break; } if (pc !== undefined) wr[w].push(((ec - pc) / pc) * 100); }
    }
  }
  const d = eventDetail(dates, c, evs)!;
  let worstPost = 0;
  for (const w of [1, 5, 10, 21, 63]) { const cell = wr[w].reduce((s, v) => s + v, 0) / wr[w].length; worstPost = Math.max(worstPost, Math.abs(d.mean[EVENT_PRE + w] - cell)); }
  check(worstPost < 1e-9, `post windows +1…+63: mean path = cells (worst ${worstPost.toExponential(1)})`);
  let worstPre = 0;
  for (const w of [-21, -10, -5, -1]) {
    const inv = d.instances.map((ins) => ins.points[EVENT_PRE + w]).filter(Number.isFinite).map((v) => 100 / (1 + v / 100) - 100);
    const cell = wr[w].reduce((s, v) => s + v, 0) / wr[w].length;
    worstPre = Math.max(worstPre, Math.abs(inv.reduce((s, v) => s + v, 0) / inv.length - cell));
  }
  check(worstPre < 1e-9, `pre windows −21…−1: per-event points invert to the cells (worst ${worstPre.toExponential(1)})`);
  check(d.mean[EVENT_PRE] === 0 && d.zeroIndex === EVENT_PRE, "day 0 is the reference (0%)");
  check(d.instances.length === evs.length, `every event counted (${d.instances.length}); the last one is live (short of +63)`);
  check(d.instances[d.instances.length - 1].live === true, "an event within 63 bars of the end is flagged live");
}

console.log("5. Seasonal: the window's average path ends on the scan's Avg");
{
  const { years, asOf, returnFor } = serverSeasonalPricing(dates, c);
  const scan = scanSeasonalWindows(years, returnFor, { ...SEASONAL_SCAN_DEFAULTS, top: 10 }, asOf);
  let worst = 0, n = 0;
  for (const w of [...scan.bullish, ...scan.bearish]) { const p = seasonalSpark(dates, c, w.startMMDD, w.calendarDays)!; worst = Math.max(worst, Math.abs(p[p.length - 1] - w.avgReturn)); n++; }
  check(n >= 10 && worst < 1e-9, `${n} windows: average path end = Avg (worst ${worst.toExponential(1)})`);
}

console.log("6. resample keeps the ends");
{
  const v = [0, 1, 4, 2, 7, 3];
  const r5 = resample(v, 4), r20 = resample(v, 20);
  check(r5[0] === 0 && r5[3] === 3 && r20[0] === 0 && r20[19] === 3, "first and last points exact at any length");
}

console.log("7. Composite rows (baskets / pairs): the client's composite pricing");
{
  // Dense composite bars (a pair ratio / basket index).
  const bars = dates.map((d, i) => ({ date: d, close: Number.isFinite(c[i]) ? c[i] : NaN })).filter((b) => Number.isFinite(b.close));
  const bd = bars.map((b) => b.date), bc = Float64Array.from(bars, (b) => b.close);
  // PerfFamily copies (server rules since 2026-11-20: last bar ≤ the start; periods from the PREVIOUS period's last bar).
  const lastAt = (iso: string) => { let lo = 0, hi = bars.length - 1, ans = -1; while (lo <= hi) { const mid = (lo + hi) >> 1; if (bars[mid].date <= iso) { ans = mid; lo = mid + 1; } else hi = mid - 1; } return ans; };
  const barRet = (f: number, t: number) => (f < 0 || t <= f || t >= bars.length ? null : (bars[t].close / bars[f].close - 1) * 100);
  const last = bars.length - 1;
  const sp = periodsSparkComposite(bd, bc)!;
  let worst = 0;
  for (const k of PERIOD_KEYS) worst = Math.max(worst, Math.abs((sp.finals[k] ?? NaN) - (barRet(Math.max(0, lastAt(periodStartDate(bars[last].date, k))), last) ?? NaN)));
  check(worst < 1e-9 && Math.abs(sp.path[sp.path.length - 1] - (sp.finals["12M"] ?? NaN)) < 1e-9, `periods: composite finals = basketPerfRow (worst ${worst.toExponential(1)})`);
  const cs = { from: "2016-05-02", to: "2017-03-10" };
  check(Math.abs((periodDetailComposite(bd, bc, "custom", cs)!.instances[0].final) - (barRet(lastAt(cs.from), lastAt(cs.to)) ?? NaN)) < 1e-9, "custom range: composite detail end = basketPerfRow custom");
  const qr: Record<number, number[]> = { 1: [], 2: [], 3: [], 4: [] }; const mr: Record<number, number[]> = {};
  for (let i = 0; i < bars.length;) { const y = bars[i].date.slice(0, 4), q = Math.floor((+bars[i].date.slice(5, 7) - 1) / 3) + 1; let j = i; while (j + 1 < bars.length && bars[j + 1].date.slice(0, 4) === y && Math.floor((+bars[j + 1].date.slice(5, 7) - 1) / 3) + 1 === q) j++; const r = (i > 0 ? barRet(i - 1, j) : null); if (r !== null) qr[q].push(r); i = j + 1; }
  for (let i = 0; i < bars.length;) { const ym = bars[i].date.slice(0, 7); let j = i; while (j + 1 < bars.length && bars[j + 1].date.slice(0, 7) === ym) j++; const r = (i > 0 ? barRet(i - 1, j) : null); if (r !== null) (mr[+ym.slice(5, 7)] ||= []).push(r); i = j + 1; }
  const avg = (a: number[]) => a.reduce((s, v) => s + v, 0) / a.length;
  let wq = 0, wm = 0;
  const qsC = quarterSparkComposite(bd, bc), msC = monthSparkComposite(bd, bc);
  for (const q of [1, 2, 3, 4]) { const d = calendarDetailComposite(bd, bc, "quarter", q, 32)!; wq = Math.max(wq, Math.abs(d.mean[d.mean.length - 1] - avg(qr[q])), Math.abs((qsC.segments[q - 1].final ?? NaN) - avg(qr[q]))); }
  for (let m = 1; m <= 12; m++) { const d = calendarDetailComposite(bd, bc, "month", m, 22)!; wm = Math.max(wm, Math.abs(d.mean[d.mean.length - 1] - avg(mr[m])), Math.abs((msC.segments[m - 1].final ?? NaN) - avg(mr[m]))); }
  check(wq < 1e-9, `quarters: composite means = basketPerfRow Q1–Q4 (worst ${wq.toExponential(1)})`);
  check(wm < 1e-9, `months: composite means = basketMonthlyRow (worst ${wm.toExponential(1)})`);
  {
    const spS = periodsSpark(bd, bc)!; let wp = 0;
    for (const k of PERIOD_KEYS) wp = Math.max(wp, Math.abs((sp.finals[k] ?? NaN) - (spS.finals[k] ?? NaN)));
    let wc = 0;
    for (const q of [1, 2, 3, 4]) wc = Math.max(wc, Math.abs(calendarDetailComposite(bd, bc, "quarter", q, 32)!.mean.at(-1)! - quarterDetail(bd, bc, q)!.mean.at(-1)!));
    for (let m = 1; m <= 12; m++) wc = Math.max(wc, Math.abs(calendarDetailComposite(bd, bc, "month", m, 22)!.mean.at(-1)! - monthDetail(bd, bc, m)!.mean.at(-1)!));
    check(wp < 1e-9 && wc < 1e-9, `composites price like per-ticker rows: periods / quarters / months = the server rules on the same bars (worst ${Math.max(wp, wc).toExponential(1)})`);
  }
  const { years, asOf, returnFor } = compositeSeasonalPricing(bd, bc);
  const scan = scanSeasonalWindows(years, returnFor, { ...SEASONAL_SCAN_DEFAULTS, top: 8 }, asOf);
  let ws = 0; for (const w of [...scan.bullish, ...scan.bearish]) { const p = seasonalSparkComposite(bd, bc, w.startMMDD, w.calendarDays)!; ws = Math.max(ws, Math.abs(p[p.length - 1] - w.avgReturn)); }
  check(ws < 1e-9, `seasonal: composite window paths end on the composite scan's Avg (worst ${ws.toExponential(1)})`);
}

console.log(failures ? `\n${failures} FAILURE(S)` : "\nall passed");
process.exit(failures ? 1 : 0);
