// Gap Analysis engine (docs/gap-analysis-plan.md P0).
// Run from reit-viz/: npx tsx --tsconfig tsconfig.json scripts/test-gap-analysis.ts
import {
  detectGaps, fillWithin, summarize, survivalCurve, makeBuckets, bucketTable, thresholdCurve, timeline,
  analyzeConditions, byName, fillOdds, benchGapDirs, type GapBars, type GapOpts,
} from "../client/src/lib/gapAnalysis";
import { adjustedDailyBars, weeklyGapBars } from "../client/src/lib/gapFillEngine";

let failures = 0;
function eq(got: unknown, want: unknown, msg: string) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) console.log("  ok   " + msg);
  else { failures++; console.log(`  FAIL ${msg}\n       got  ${JSON.stringify(got)}\n       want ${JSON.stringify(want)}`); }
}
const near = (a: number | null | undefined, b: number, tol = 1e-9) => a != null && Math.abs(a - b) <= tol;

function bars(rows: Array<[number, number, number, number]>, freq: GapBars["freq"] = "daily"): GapBars {
  const dates = rows.map((_, i) => {
    const d = new Date(Date.UTC(2024, 0, 1) + i * 864e5);
    return d.toISOString().slice(0, 10);
  });
  return { freq, keys: dates, dates, opens: rows.map((r) => r[0]), highs: rows.map((r) => r[1]), lows: rows.map((r) => r[2]), closes: rows.map((r) => r[3]) };
}
const OPEN: GapOpts = { type: "open", minPct: 0, minAtr: 0, hourlyMode: "session", includeExDiv: true, horizons: [1, 2, 5] };

console.log("open gaps");
{
  // bar1 opens 2% above close0 and trades back to it the same bar → same-bar fill.
  const b = bars([[100, 101, 99, 100], [102, 103, 99.5, 101], [101, 102, 100, 101]]);
  const ev = detectGaps("X", b, OPEN);
  eq(ev.length, 1, "one open gap (bar 2 opens flat at the prior close: not a gap)");
}
{
  const b = bars([[100, 101, 99, 100], [102, 103, 99.5, 101], [100.5, 100.8, 100, 100.2]]);
  const ev = detectGaps("X", b, OPEN);
  eq(ev.map((e) => [e.dir, e.barsToFill, +e.sizePct.toFixed(4)]), [["up", 0, 2], ["down", null, 0.495]], "same-bar fill; down gap still open");
  eq(ev[0].maxFillPct, 100, "filled = 100% into the gap");
  eq(fillWithin(ev[1], 1), null, "gap on the last bar: undecided at h=1");
}
{
  // up gap at bar1 (open 105 vs close 100), fills on bar 4.
  const b = bars([[100, 101, 99, 100], [105, 106, 104, 105], [105, 107, 103, 106], [106, 106, 102, 103], [103, 103, 99, 100], [100, 101, 99, 100]]);
  const ev = detectGaps("X", b, { ...OPEN, minPct: 1 }).filter((e) => e.dir === "up");
  eq(ev.length, 1, "one up gap ≥1%");
  const e = ev[0];
  eq([e.filled, e.barsToFill, e.fillKey, e.avail], [true, 3, b.keys[4], 4], "fills 3 bars later");
  eq(+e.maePct.toFixed(4), +((107 / 105 - 1) * 100).toFixed(4), "adverse move = highest high before the fill vs the gap open");
  eq([fillWithin(e, 2), fillWithin(e, 3)], [false, true], "fill within 2 = no, within 3 = yes");
  eq(near(e.fwd[0], (106 / 105 - 1) * 100), true, "forward return signed with the gap (continuation +)");
}
console.log("full gaps");
{
  const b = bars([[100, 101, 99, 100], [103, 104, 102, 103], [103, 103.5, 101.5, 102], [102, 102, 100.5, 101]]);
  const ev = detectGaps("X", b, { ...OPEN, type: "full" });
  eq(ev.length, 1, "one full gap (low 102 > high 101)");
  eq([ev[0].fillLevel, ev[0].edge, ev[0].barsToFill], [101, 102, 2], "fill level = prior high; fills when low ≤ 101");
  eq(+ev[0].maxFillPct.toFixed(4), 100, "filled");
}
{
  const b = bars([[100, 101, 99, 100], [103, 104, 102, 103], [103, 103.5, 101.5, 102]]);
  const ev = detectGaps("X", b, { ...OPEN, type: "full" });
  eq([ev[0].filled, +ev[0].maxFillPct.toFixed(4)], [false, 50], "partial fill: low 101.5 = halfway into the 101–102 gap");
}
console.log("hourly session mode + ex-div + earnings");
{
  const b: GapBars = {
    freq: "hourly",
    keys: ["d1 15", "d2 9", "d2 10", "d3 9"], dates: ["2024-01-02", "2024-01-03", "2024-01-03", "2024-01-04"], hours: [15, 9, 10, 9],
    opens: [100, 98, 99, 101], highs: [100.5, 99, 101, 101.5], lows: [99.5, 97.5, 98.5, 100.5], closes: [100, 98.5, 100.5, 101],
    exDivDates: ["2024-01-03"], earningsDates: ["2024-01-04"],
  };
  const all = detectGaps("X", b, { ...OPEN, hourlyMode: "every" });
  const sess = detectGaps("X", b, { ...OPEN, hourlyMode: "session" });
  eq(all.length, 3, "every-bar mode: 3 gaps (incl. ex-div)");
  eq(sess.map((e) => e.key), ["d2 9", "d3 9"], "session mode: session opens only");
  const noDiv = detectGaps("X", b, { ...OPEN, includeExDiv: false });
  eq(noDiv.map((e) => e.key), ["d3 9"], "ex-div session gap excluded by default");
  eq([sess[0].exDiv, sess[1].earnings], [true, true], "ex-div and earnings tags");
  eq(sess[0].sameSession, true, "ex-div gap filled in the same session (bar 10 high 101 ≥ 100)");
}
console.log("aggregation");
{
  const mk = (filled: boolean, barsToFill: number | null, avail: number, sizePct = 1, dir: "up" | "down" = "up") =>
    ({ sym: "X", i: 0, key: "", date: "2024-01-01", dir, sizePct, sizeAtr: sizePct, fillLevel: 1, edge: 1, gapOpen: 1, gapClose: 1, filled, barsToFill, fillKey: null, sameSession: null, avail, maxFillPct: filled ? 100 : 40, maePct: 1, fwd: [1], closedWith: true, earnings: false, exDiv: false, snap: { rsi: 25 } as any });
  const evs = [mk(true, 0, 10), mk(true, 3, 10), mk(false, null, 10), mk(false, null, 2)];
  const s = summarize(evs, [1, 5]);
  eq(s.rates.map((r) => [r.rate, r.n]), [[25, 4], [(2 / 3) * 100, 3]], "censoring: the 2-bar-old open gap drops out at h=5");
  eq([s.everRate, s.sameBarRate, s.medianBars, s.open], [50, 25, 1.5, 2], "summary");
  const km = survivalCurve(evs, 5);
  eq(km.map((x) => +x.toFixed(4)), [25, 25, 25, 62.5, 62.5, 62.5], "Kaplan–Meier: censored at 2 leaves 2 at risk at bar 3");
  const bk = makeBuckets([0.5, 1, 2], "pct");
  eq(bk.map((b) => b.label), ["0–0.5%", "0.5–1%", "1–2%", "2%+"], "bucket labels");
  const rows = bucketTable([...evs, mk(true, 1, 10, 3)], bk, "pct", [1], false);
  eq(rows.map((r) => [r.label, r.n]), [["1–2%", 4], ["2%+", 1]], "empty buckets dropped");
  eq(rows[0].ladder, [100, 50, 50, 50], "partial-fill ladder");
  const tc = thresholdCurve([...evs, mk(true, 1, 10, 3)], "pct", 1, 2);
  eq(tc[0].n, 5, "threshold curve starts with every decided gap");
  eq(timeline(evs, 1, "year").map((r) => [r.period, r.n, r.rate]), [["2024", 4, 25]], "timeline");
  const cond = analyzeConditions([...evs, { ...mk(true, 1, 10), snap: { rsi: 80 } as any }], 1, "daily");
  const rsi = cond.results.find((r) => r.def.key === "rsi")!;
  eq(rsi.rows.map((r) => [r.bucket, r.n, r.rate]), [["<30", 4, 25], ["≥70", 1, 100]], "condition buckets");
  eq(cond.baseline, 40, "baseline");
  const bn = byName(evs, [{ sym: "X", name: "X", lastClose: 2, lastKey: "", bars: 10, firstDate: "" }], [1]);
  eq([bn[0].n, bn[0].openNow, bn[0].nearestPct], [4, 2, -50], "by name");
  eq(fillOdds(evs, "up", 1.2, [0.5, 1, 2], 1)?.n, 4, "fill odds: same direction + bucket");
}
console.log("benchmark");
{
  const b = bars([[100, 101, 99, 100], [101, 102, 100, 101], [101.05, 102, 100, 101]]);
  eq(benchGapDirs(b, "open"), { [b.keys[1]]: 1, [b.keys[2]]: 0 }, "bench dirs (|gap| < 0.1% = flat)");
}

// ─── Parity with the pre-engine Gap Fill loop ───────────────────────────────
console.log("gap-fill parity");
function legacy(d: any, minGapPct: number) {
  const closes = d.adjCloses;
  const highs = d.highs.map((h: number, i: number) => { const c = d.closes[i], ac = d.adjCloses[i]; return c && c > 0 && Number.isFinite(c) && Number.isFinite(ac) ? h * (ac / c) : h; });
  const lows = d.lows.map((l: number, i: number) => { const c = d.closes[i], ac = d.adjCloses[i]; return c && c > 0 && Number.isFinite(c) && Number.isFinite(ac) ? l * (ac / c) : l; });
  const n = closes.length, out: any[] = [];
  for (let t = 1; t < n; t++) {
    const prevHigh = highs[t - 1], prevLow = lows[t - 1], curLow = lows[t], curHigh = highs[t];
    if (![prevHigh, prevLow, curLow, curHigh].every((v) => Number.isFinite(v) && v > 0)) continue;
    let direction: string | null = null, fillLevel = 0, gapSizePct = 0;
    if (curLow > prevHigh) { direction = "up"; fillLevel = prevHigh; gapSizePct = ((curLow - prevHigh) / prevHigh) * 100; }
    else if (curHigh < prevLow) { direction = "down"; fillLevel = prevLow; gapSizePct = ((prevLow - curHigh) / prevLow) * 100; }
    if (!direction || gapSizePct < minGapPct) continue;
    let fillIdx = -1;
    for (let u = t + 1; u < n; u++) if (direction === "up" ? lows[u] <= fillLevel : highs[u] >= fillLevel) { fillIdx = u; break; }
    out.push([d.dates[t], direction, +gapSizePct.toFixed(8), +fillLevel.toFixed(8), fillIdx >= 0 ? d.dates[fillIdx] : null, (fillIdx >= 0 ? fillIdx : n - 1) - t]);
  }
  return out;
}
{
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const N = 1500;
  const d: any = { dates: [], opens: [], highs: [], lows: [], closes: [], adjCloses: [] };
  let px = 50;
  for (let i = 0; i < N; i++) {
    const gap = rnd() < 0.1 ? (rnd() - 0.5) * 0.08 : (rnd() - 0.5) * 0.01;
    const o = px * (1 + gap);
    const c = o * (1 + (rnd() - 0.5) * 0.03);
    const h = Math.max(o, c) * (1 + rnd() * 0.01), l = Math.min(o, c) * (1 - rnd() * 0.01);
    d.dates.push(new Date(Date.UTC(2015, 0, 1) + i * 864e5).toISOString().slice(0, 10));
    d.opens.push(i % 97 === 0 ? NaN : o); d.highs.push(h); d.lows.push(l); d.closes.push(c);
    d.adjCloses.push(c * (0.8 + 0.2 * (i / N))); // adjustment factor drifts like dividends
    px = c;
  }
  for (const minPct of [0, 0.5, 2]) {
    const want = legacy(d, minPct);
    const got = detectGaps("X", adjustedDailyBars(d), { type: "full", minPct, minAtr: 0, hourlyMode: "every", includeExDiv: true, horizons: [] })
      .map((e) => [e.date, e.dir, +e.sizePct.toFixed(8), +e.fillLevel.toFixed(8), e.fillKey, e.filled ? e.barsToFill : e.avail]);
    eq(got.length > 0 && JSON.stringify(got) === JSON.stringify(want), true, `engine = legacy loop row for row at min ${minPct}% (${want.length} gaps)`);
  }
}

console.log("weekly bars (frequency plan F3 #11)");
{
  // Weekdays from Monday 2024-01-01; week 2 trades entirely above week 1's high.
  const days = ["2024-01-01", "2024-01-02", "2024-01-03", "2024-01-04", "2024-01-05", "2024-01-08", "2024-01-09", "2024-01-10", "2024-01-11", "2024-01-12", "2024-01-15", "2024-01-16"];
  const rows: Array<[number, number, number, number]> = [
    [100, 101, 99, 100], [100, 102, 99.5, 101], [101, 103, 100, 102], [102, 103.5, 101, 103], [103, 104, 102, 103.5],
    [106, 107, 105.5, 106.5], [106.5, 108, 106, 107], [107, 108.5, 106.2, 108], [108, 109, 107, 108.5], [108.5, 110, 108, 109],
    [109, 109.5, 103.8, 104], [104, 105, 103.5, 104.5],
  ];
  const d: GapBars = { freq: "daily", keys: days, dates: days, opens: rows.map((r) => r[0]), highs: rows.map((r) => r[1]), lows: rows.map((r) => r[2]), closes: rows.map((r) => r[3]) };
  const w = weeklyGapBars(d);
  eq([w.dates, w.opens, w.highs, w.lows, w.closes], [["2024-01-05", "2024-01-12", "2024-01-16"], [100, 106, 109], [104, 110, 109.5], [99, 105.5, 103.5], [103.5, 109, 104.5]], "weekly OHLC: first open, max high, min low, last close, dated the week's last day");
  const ev = detectGaps("X", w, { type: "full", minPct: 0, minAtr: 0, hourlyMode: "every", includeExDiv: true, horizons: [] });
  eq(ev.map((e) => [e.dir, e.date, e.fillLevel, e.filled]), [["up", "2024-01-12", 104, true]], "week 2's low (105.5) above week 1's high (104) = a weekly up gap, filled by week 3's low");
}

console.log(failures ? `\n${failures} FAILED` : "\nall passed");
process.exit(failures ? 1 : 0);
