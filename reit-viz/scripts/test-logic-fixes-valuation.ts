// Regression checks for the valuation / earnings calculation fixes of 2026-11-16
// (docs/plain-english-headers-plan.md §4b):
//   #6  DistributionViews z colours follow the metric's direction (yields flip).
//   #14 Earnings Screen "vs all prints": a pooled row's baseline is pooled too.
//   #25 Earnings Screen upcoming: no run-up → no verdict (Noise), not "down".
//   #20 Attribution verdict backtest t-stat is clustered by calendar month.
// Run: npx tsx scripts/test-logic-fixes-valuation.ts
import { zClass, distLowIsCheap } from "../client/src/components/valuation/DistributionViews";
import { screenRowStats, type PrintEvent } from "../client/src/lib/earningsReaction";
import { summarizeForwardStats, monthClusteredT, runAttributionVerdictBacktest } from "../client/src/lib/attributionBacktest";
import { summarize as screenSummarize } from "../client/src/lib/attributionScreen";

let fails = 0;
const check = (name: string, ok: boolean, extra = "") => { console.log(`${ok ? "ok  " : "FAIL"} ${name}${extra ? " — " + extra : ""}`); if (!ok) fails++; };
const GREEN = "text-emerald-400", RED = "text-red-400";

// ── #6 DistributionViews z colours ──
check("P/FFO orientation: low = cheap", distLowIsCheap("P/FFO FY2") === true);
check("Dividend Yield orientation: high = cheap", distLowIsCheap("Dividend Yield") === false);
check("pair ratio (\"\") orientation: low = cheap", distLowIsCheap("") === true);
check("multiple z −2 → green (cheap)", zClass(-2, true) === GREEN);
check("multiple z +2 → red (rich)", zClass(2, true) === RED);
check("yield z +2 → green (cheap)", zClass(2, false) === GREEN);
check("yield z −2 → red (rich)", zClass(-2, false) === RED);
check("|z| ≤ 1 → neutral", zClass(0.5, false) !== GREEN && zClass(0.5, false) !== RED);
check("default (no direction) keeps multiple rule", zClass(-2) === GREEN);

// ── #14 / #25 Earnings Screen ──
const ev = (ticker: string, i: number, fwd14: number, react = 5): PrintEvent => ({
  ticker, reportDate: `2020-${String((i % 12) + 1).padStart(2, "0")}-${String((i % 27) + 1).padStart(2, "0")}`,
  timing: "BMO" as any, timingInferred: false, reactionIdx: i, reactionDate: "", reactionRet: react, gapRet: null,
  runUp: { 5: 0, 10: 0, 20: 0 } as any, fwd: { 14: fwd14 }, path: [],
  epsSurprisePct: null, revSurprisePct: null, epsActual: null, epsEstimated: null, surprisePct: null, surpriseBars: null,
  surprisePre: null, surprisePost: null,
} as unknown as PrintEvent);
{
  // Own: 3 matched prints (fwd +4) out of 6 prints (others fwd 0 → own all-prints median ~2).
  const ownAll = [ev("AAA", 1, 4), ev("AAA", 2, 4), ev("AAA", 3, 4), ev("AAA", 4, 0), ev("AAA", 5, 0), ev("AAA", 6, 0)];
  const ownMatched = ownAll.slice(0, 3);
  // Peers drift a lot: every peer print +10 (matched and not).
  const peerAll = Array.from({ length: 20 }, (_, i) => ev("BBB", i + 10, 10));
  const peerMatched = peerAll.slice(0, 10);
  const r = screenRowStats(ownMatched, peerMatched, ownAll, peerAll, 14, 5, 10);
  // Pooled matched: 3×4 + 10×10 → median 10. Pooled baseline: 3×4, 3×0, 20×10 → median 10. Edge 0.
  check("pooled row is flagged pooled", r.pooled);
  check("pooled matched median includes peers", r.s?.median === 10, String(r.s?.median));
  check("pooled baseline includes the same peers", r.base?.median === 10, String(r.base?.median));
  check("pooled edge compares like with like (0, not +8)", r.edge === 0, String(r.edge));
  const u = screenRowStats(ownMatched, [], ownAll, peerAll, 14, 5, 2);
  check("unpooled baseline = own prints only", !u.pooled && u.base?.median === 2, String(u.base?.median));
  check("unpooled edge = own matched − own all", u.edge === 2, String(u.edge));
  // #25: upcoming row with no run-up and a history that falls → no verdict.
  const down = Array.from({ length: 12 }, (_, i) => ev("CCC", i, -5));
  const noRu = screenRowStats(down, [], down, [], 14, null, 10);
  check("missing run-up → Noise (not a guessed 'down' Follow)", noRu.verdict === "noise", noRu.verdict);
  const ruDown = screenRowStats(down, [], down, [], 14, -3, 10);
  check("negative run-up + falling history → Follow", ruDown.verdict === "follow", ruDown.verdict);
}

// ── #20 Attribution backtest month-clustered t ──
{
  // Clustered helper agrees with the Attribution Screener's summarize().tClust.
  const vals: number[] = [], months: string[] = [];
  for (let m = 0; m < 12; m++) for (let k = 0; k < 4; k++) { vals.push(Math.sin(m * 1.3) * 3 + k * 0.2 + 0.5); months.push(`2021-${String(m + 1).padStart(2, "0")}`); }
  const a = monthClusteredT(vals, months, 0.3);
  const b = screenSummarize(vals, months, 0.3)?.tClust ?? null;
  check("backtest clustered t == screener tClust", a != null && b != null && Math.abs(a - b) < 1e-12, `${a} vs ${b}`);
  const s = summarizeForwardStats(vals, 8, months, 0.3);
  check("summarizeForwardStats uses the clustered t when months given", s?.tStat === a);
  const plain = summarizeForwardStats(vals, 8);
  check("without months the plain t is kept (SI backtest)", plain?.tStat != null && plain.tStat !== a);
  // 4 identical copies per month inflate the plain t by ~2×; the clustered t doesn't.
  const dup: number[] = [], dm: string[] = [];
  for (let m = 0; m < 12; m++) { const v = Math.sin(m * 1.3) * 3 + 0.5; for (let k = 0; k < 4; k++) { dup.push(v); dm.push(`2021-${String(m + 1).padStart(2, "0")}`); } }
  const tPlain = summarizeForwardStats(dup, 8)!.tStat!;
  const tClust = summarizeForwardStats(dup, 8, dm)!.tStat!;
  check("clustering removes the overlap inflation (plain ≈ 2.1 × clustered)", Math.abs(tPlain / tClust - Math.sqrt(47 / 11)) < 1e-9, `${tPlain} / ${tClust}`);
  check("fewer than 5 months → no t", monthClusteredT([1, 2, 3, 4], ["2021-01", "2021-01", "2021-02", "2021-03"]) === null);

  // End-to-end: the backtest's state t is the clustered t of the state's edge over the baseline mean.
  const n = 900;
  const dates: string[] = []; const close: number[] = []; const multiple: number[] = []; const estimate: number[] = [];
  const d0 = Date.UTC(2018, 0, 1);
  for (let i = 0; i < n; i++) {
    dates.push(new Date(d0 + i * 86400000 * 1.45).toISOString().slice(0, 10));
    estimate.push(10 * Math.exp(0.0004 * i + 0.05 * Math.sin(i / 40)));
    multiple.push(15 * Math.exp(0.08 * Math.sin(i / 23)));
    close.push(estimate[i] * multiple[i]);
  }
  const res = runAttributionVerdictBacktest({ dates, close, multiple, estimate }, { rollingDays: 21, horizons: [21], shareThreshold: 0.6, stepDays: 5, minN: 8, primaryHorizon: 21 });
  check("backtest ran", !!res);
  if (res) {
    const base = res.baseline[21];
    const st = (Object.keys(res.states) as (keyof typeof res.states)[]).find((k) => res.states[k][21] != null);
    if (base && st) {
      const sel = res.samples.filter((x) => x.state === st && x.fwd[21] != null);
      const want = monthClusteredT(sel.map((x) => x.fwd[21] as number), sel.map((x) => x.date.slice(0, 7)), base.mean);
      check(`state "${st}" t = clustered t of edge over baseline mean`, res.states[st][21]!.tStat === want, `${res.states[st][21]!.tStat} vs ${want}`);
      const bw = monthClusteredT(res.samples.filter((x) => x.fwd[21] != null).map((x) => x.fwd[21] as number), res.samples.filter((x) => x.fwd[21] != null).map((x) => x.date.slice(0, 7)), 0);
      check("baseline t = clustered t vs 0", base.tStat === bw, `${base.tStat} vs ${bw}`);
    } else check("backtest produced a state with stats", false);
  }
}

console.log(fails ? `\n${fails} failure(s)` : "\nall valuation logic-fix checks passed");
process.exit(fails ? 1 : 0);
