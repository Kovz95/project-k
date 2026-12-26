// Regression checks for the 2026-11-16 calculation fixes (docs/plain-english-headers-plan.md §4b):
//   #12 Seasonal Rank Forecast "Starting ≤N d" uses the Windows tab's soonDays (shared/seasonalRank.liveAndUpcomingNet).
//   #16 Weekly Ranks "Places moved" = re-ranked-overlap diff everywhere (lib/convictionGraph.compareRankings + page wiring).
//   #17 Drivers pooled view keeps the raw reading next to the within-name z (lib/fundamentalDrivers).
//   #18 HARSI Today table follows the All / Train / Test switch (lib/harsiDeciles.todayCells).
//   #11 Ranking Cohort "3M" = 63 trading days; Signal Engine 20d labelled as daily bars.
// Run: npx tsx scripts/test-logic-fixes-seasonal-ranks.ts
import { readFileSync } from "node:fs";
import { liveAndUpcomingNet, SR_SOON_DAYS_DEFAULT } from "../shared/seasonalRank";
import { swHeader, swHint } from "../client/src/lib/seasonalWindowColumns";
import { compareRankings } from "../client/src/lib/convictionGraph";
import { computeDrivers, type DriverInputs, type DriverPrint, type DriverHorizon } from "../client/src/lib/fundamentalDrivers";
import { todayCells, type DecileResult, type DecileGrid, type CellStat, type DecileMode, type DecileSplit } from "../client/src/lib/harsiDeciles";
import { driversHead, driversObsHeads } from "../client/src/lib/driversColumns";

let fails = 0;
const check = (name: string, ok: boolean, extra = "") => { console.log(`${ok ? "ok  " : "FAIL"} ${name}${extra ? " — " + extra : ""}`); if (!ok) fails++; };
const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

// ── #12 Seasonal Rank "Starting ≤N d" ──
{
  const asOf = "2026-03-01";
  // bullish window starting in 10 days, bearish in 20, bullish in 40; one bullish live window
  const w = (startMMDD: string, avg: number, t = 2, days = 20) => ({ startMMDD, calendarDays: days, avgReturn: avg, tStat: t, startLabel: startMMDD, endLabel: "x" });
  const wins = [w("03-11", 1), w("03-21", -1), w("04-10", 1), w("02-20", 2, 3.1)];
  const d14 = liveAndUpcomingNet(wins, asOf);
  check("default soonDays is 14", SR_SOON_DAYS_DEFAULT === 14 && d14.next === 1, `next=${d14.next}`);
  check("live window counted once", d14.live === 1 && d14.liveT === 3.1, JSON.stringify(d14));
  check("soonDays 30 counts the 20-day bearish (net 0)", liveAndUpcomingNet(wins, asOf, 30).next === 0);
  check("soonDays 45 counts all three upcoming (net +1)", liveAndUpcomingNet(wins, asOf, 45).next === 1);
  check("soonDays 5 counts none", liveAndUpcomingNet(wins, asOf, 5).next === 0);
  check("header carries N", swHeader("next", { soonDays: 30 }) === "Starting ≤30d (net)" && swHeader("next") === "Starting ≤14d (net)", swHeader("next", { soonDays: 30 }));
  check("hover carries N, no 'fixed' caveat", swHint("next", { soonDays: 30 }).does.includes("30 days") && !/Fixed at 14/.test(JSON.stringify(swHint("next", { soonDays: 30 }))));
  const page = src("client/src/pages/eventlab/SeasonalRankSection.tsx");
  check("Seasonal Rank page passes cfg.soonDays to the live/next counts", /liveAndUpcomingNet\(.*res\.asOf, cfg\.soonDays\)/.test(page) && !/<= 14\) next/.test(page));
}

// ── #16 Weekly Ranks "Places moved" ──
{
  const prior = ["A", "B", "C", "D", "E"];
  const current = ["NEW", "B", "A", "D", "E"]; // C dropped, NEW added at the top, A/B swapped
  const cmp = compareRankings(current, prior);
  const d = new Map(cmp.movers.map((m) => [m.ticker, m.delta]));
  check("D/E did not move (re-ranked overlap), though raw rank diff would say 0/0 too", d.get("D") === 0 && d.get("E") === 0);
  check("A moved down 1, B up 1 (raw diff would say A −2, B 0)", d.get("A") === -1 && d.get("B") === 1, `A=${d.get("A")} B=${d.get("B")}`);
  check("new name has no number", d.get("NEW") === null && cmp.entered.join() === "NEW");
  check("dropped name listed", cmp.dropped.join() === "C");
  check("Total places moved = Σ|Places moved| of the movers", cmp.churn === [...d.values()].reduce((s, v) => s + Math.abs(v ?? 0), 0), String(cmp.churn));
  const page = src("client/src/pages/WeeklyRanks.tsx");
  check("main table, filter and CSV read the same movedBy map", (page.match(/movedBy\.get\(t\)/g) ?? []).length >= 3 && !/lw != null \? lw - \(/.test(page));
  check("movers table shows New / Dropped", page.includes('"Dropped"') && page.includes('"New"') && page.includes("cmp.dropped.map("));
}

// ── #17 Drivers pooled view keeps the raw reading ──
{
  const H = (v: number): Record<DriverHorizon, number | null> => ({ react: v, gap: v, d5: v, d20: v, d60: v });
  const mkTicker = (ticker: string, base: number, scale: number) => {
    const prints: DriverPrint[] = [];
    for (let i = 0; i < 8; i++) {
      const z = [-1.5, -1, -0.5, 0, 0.3, 0.7, 1.1, 1.4][i];
      const reportDate = `${2020 + Math.floor(i / 4)}-${String((i % 4) * 3 + 2).padStart(2, "0")}-${ticker === "AAA" ? "10" : "20"}`;
      prints.push({ reportDate, reactionDate: reportDate, period: `${(i % 4) + 1}Q`, y: H(2 * z + (i % 2 ? 0.1 : -0.1)), yExcess: H(0), x: { occupancy: { level: base + scale * z } } });
    }
    return { ticker, headline: null, concepts: { occupancy: { id: "occupancy", label: "Occupancy", group: "Operating" } }, prints };
  };
  const inputs: DriverInputs = { tickers: [mkTicker("AAA", 90, 1), mkTicker("BBB", 50, 10)], benchmark: null, skipped: [] };
  const res = computeDrivers(inputs, { pooled: true, measure: "level", minN: 3 });
  const row = res.rows.find((r) => r.concept === "occupancy");
  check("pooled row exists", !!row);
  if (row) {
    check("obs.x is the raw reading (≥ 35), obs.z the within-name z", row.obs.every((o) => o.x >= 35) && row.obs.every((o) => Math.abs(o.z) < 3));
    check("Latest reading ≠ Latest z", !!row.latest && Math.abs(row.latest.x - row.latest.z) > 1, JSON.stringify(row.latest));
    check("latest = most recent report date across names (BBB 2021-11-20, raw 64)", row.latest?.ticker === "BBB" && row.latest.reportDate === "2021-11-20" && Math.abs(row.latest.x - 64) < 1e-9, JSON.stringify(row.latest));
    // regression still on the z: both names have the same z path, so the pooled slope (per 1σ) is ≈ 2 × σ(z)
    const ticker = computeDrivers({ ...inputs, tickers: [inputs.tickers[1]] }, { measure: "level", minN: 3 }).rows[0];
    check("pooled fit uses the z (implied reaction matches a + b·z)", !!row.latest && row.latest.implied != null && Math.abs(row.latest.implied - ((row.intercept ?? 0) + (row.slope ?? 0) * row.latest.z)) < 1e-9);
    check("ticker view unchanged (x raw, z vs own history)", !!ticker && Math.abs(ticker.latest!.x - 64) < 1e-9);
  }
  const ctxP = { y: "Reaction day", pooled: true };
  check("pooled header is 'Latest reading' (no z)", driversHead("latestX", ctxP).label === "Latest reading");
  check("per-print table: raw reading column has the unit in pooled view", driversObsHeads("pts", "Reaction day", true).x.label === "KPI reading (pts)");
  check("pooled view restores the unit suffix", !src("client/src/pages/eventlab/DriversFamily.tsx").includes('r.ticker == null ? "" : ` ${unit}`'));
}

// ── #18 HARSI Today follows the split ──
{
  const stat = (mean: number, n: number): CellStat => ({ n, mean, median: mean, hit: 0.5, t: 0, tc: NaN, q: NaN, blocks: 0, shrunk: mean } as unknown as CellStat);
  const grid = (cellMean: number, baseMean: number): DecileGrid => ({
    cells: [Array.from({ length: 10 }, () => Array.from({ length: 10 }, () => stat(cellMean, 100)))],
    rows: [Array.from({ length: 10 }, () => stat(cellMean, 100))], cols: [Array.from({ length: 10 }, () => stat(cellMean, 100))],
    baseline: [stat(baseMean, 1000)],
  });
  const bySplit = (): Record<DecileSplit, DecileGrid> => ({ all: grid(0.02, 0.01), train: grid(0.05, 0.01), test: grid(-0.03, 0.01) });
  const grids = { own: bySplit(), fixed: bySplit(), xs: bySplit() } as Record<DecileMode, Record<DecileSplit, DecileGrid>>;
  const res = { horizons: ["1M"], grids, entryGrids: grids, obs: { own: [], fixed: [], xs: [] }, weeklyMode: "completed", testStart: "2022-01-01", nTickers: 1, nObs: 1,
    current: [{ ticker: "AAA", date: "2026-11-13", wRsi: 50, dRsi: 50, own: { w: 3, d: 4 }, fixed: { w: 3, d: 4 }, xs: null }] } as DecileResult;
  const ex = (sp: DecileSplit) => todayCells(res, "own", sp, 0, 10)[0].excess;
  check("All split excess", Math.abs(ex("all") - 0.01) < 1e-12, String(ex("all")));
  check("Train split excess differs", Math.abs(ex("train") - 0.04) < 1e-12, String(ex("train")));
  check("Test split excess differs", Math.abs(ex("test") - -0.04) < 1e-12, String(ex("test")));
  check("view passes the split", /todayCells\(result, todayMode, split,/.test(src("client/src/components/harsi/HarsiDecilesView.tsx")));
}

// ── #11 Cohort 3M = 63; Signal Engine labelled as daily bars ──
{
  const r = src("client/src/pages/Ranking.tsx");
  check("Cohort horizons are 63/126/252", r.includes("horizons: [63, 126, 252]") && r.includes('h === 63 ? "3M"') && !r.includes("horizons: [60, 126, 252]"));
  check("Signal Engine hovers say daily bars", (src("client/src/components/SignalEngineAnalyzer.tsx").match(/20 daily bars/g) ?? []).length >= 3);
}

console.log(fails ? `\n${fails} failure(s)` : "\nall seasonal/ranks logic-fix checks passed");
process.exit(fails ? 1 : 0);
