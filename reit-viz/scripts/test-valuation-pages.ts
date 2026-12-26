// Page fixes for valuations between workbook uploads (docs/live-valuation-plan.md P4).
// Run from reit-viz/: npx tsx scripts/test-valuation-pages.ts
import { runsUpTo, toDateRuns } from "../shared/dateRuns";
import { enrichHeatmapRows, buildTrailingMap, trailingUpTo, type ColDef } from "../client/src/lib/heatmapEngine";
import { indexSeriesToDates } from "../client/src/lib/premiumDiscount";
import { splitOntoPrice } from "../client/src/lib/signalSeries";
import { metricMaxStaleDays } from "../client/src/lib/metricOnPrice";
import { clearRegisteredCaches, onDataCleared } from "../client/src/lib/dataCaches";
import { refreshMessage, refreshStep } from "../client/src/lib/dataRefresh";
import { maxStaleBars } from "../shared/derivedMetrics";

let fails = 0;
const check = (name: string, ok: boolean, detail?: unknown) => { if (!ok) fails++; console.log(`${ok ? "ok  " : "FAIL"} ${name}${!ok && detail !== undefined ? ` ${JSON.stringify(detail)}` : ""}`); };
const day = (i: number) => new Date(Date.UTC(2026, 0, 1) + i * 864e5).toISOString().slice(0, 10);
const axis = Array.from({ length: 300 }, (_, i) => day(i));

// ── date runs ──
const runs = toDateRuns([3, 4, 5, 9, 10, 20]);
check("consecutive days fold into runs", JSON.stringify(runs) === "[[3,3],[9,2],[20,1]]", runs);
check("values up to a date: on it, inside a gap, before the first, after the last",
  JSON.stringify([runsUpTo(runs, 4), runsUpTo(runs, 8), runsUpTo(runs, 2), runsUpTo(runs, 99)]) === JSON.stringify([{ count: 2, last: 4 }, { count: 3, last: 5 }, { count: 0, last: -1 }, { count: 6, last: 20 }]));

// ── Heatmap: "N days ago" is one calendar day for every name ──
const M = "P/FFO FY2";
const series = (from: number, to: number) => { const idx = Array.from({ length: to - from + 1 }, (_, k) => from + k); return { current: to, values: idx, runs: toDateRuns(idx) }; }; // value = its date index
const trailing = buildTrailingMap({ [M]: { CUR: series(50, 299), SKIP: series(42, 291), DEAD: series(0, 100) } });
const row = (ticker: string, v: number | null) => ({ ticker, name: ticker, economy: "", sector: "", subsector: "", industryGroup: "", industry: "", subindustry: "", values: { [M]: v }, zScores: {}, percentiles: {}, conviction: null, maxAbsZ: 0, effValues: {} }) as any;
const columns = [{ key: "pffo", label: M, metric: M }] as unknown as ColDef[];
const at = (asOfIdx: number | null) => Object.fromEntries(enrichHeatmapRows([row("CUR", 299), row("SKIP", 291), row("DEAD", null)], { columns, reference: "history", trailingMap: trailing, groupBy: "none", peerScope: "universe", asOfIdx }).map((r) => [r.ticker, r.effValues.pffo]));
check("a name that stopped 8 days earlier is read on the same date as the rest", JSON.stringify(at(280)) === JSON.stringify({ CUR: 280, SKIP: 280, DEAD: null }), at(280));
check("…its last value stands for the days after it, until it's stale", at(295).SKIP === 291 && trailingUpTo(trailing.get(M)!.get("DEAD"), M, 163).length === 101 && trailingUpTo(trailing.get(M)!.get("DEAD"), M, 164).length === 0);
check("today = the snapshot", JSON.stringify(at(null)) === JSON.stringify({ CUR: 299, SKIP: 291, DEAD: null }), at(null));

// ── peer groups: a stopped multiple leaves 63 trading days after its last value ──
const stopped = Array.from({ length: 101 }, (_, i) => ({ time: day(i), value: 10 }));
const ix = indexSeriesToDates(stopped, axis, M), print = indexSeriesToDates(stopped, axis, "Revenue (Q)");
check("carried for the freshness window, then out", ix[100] === 10 && ix[163] === 10 && Number.isNaN(ix[164]) && Number.isNaN(ix[299]), [ix[163], ix[164]]);
check("a quarterly print keeps its longer window", print[299] === 10);
check("nothing before the first value", Number.isNaN(indexSeriesToDates([{ time: day(5), value: 1 }], axis, M)[4]));

// ── signals on a metric ──
const price = axis.map((_, i) => 100 + i);
const dead = splitOntoPrice(stopped, axis, price, { metric: M });
check("a signal ends with the freshness window and says it stopped", dead.dates.length === 164 && dead.stopped === true, [dead.dates.length, dead.stopped]);
const live = splitOntoPrice(axis.slice(0, 292).map((time, i) => ({ time, value: i })), axis, [...price.slice(0, 299), NaN], { metric: M });
check("8 days behind, and no price on the last bar, is not stopped", live.stopped === false && live.dates.length === 299, [live.dates.length, live.stopped]);
check("Scanner / MA Slope: a daily multiple may be 89 days old, a print 200", metricMaxStaleDays(M) === 89 && metricMaxStaleDays("Revenue (Q)") === 200, [metricMaxStaleDays(M), metricMaxStaleDays("Revenue (Q)")]);

// ── open tabs notice new data ──
const v = (stamp: string | null, through: string | null = "2026-12-08", wb = "2026-11-27", mode = "factset") => ({ stamp, mode, workbookLastDate: wb, pricesThrough: through });
const step = (a: any, b: any) => refreshStep(a, b, "factset");
check("same data, a rebuild in progress, an older server, no answer: nothing", [step(v("a"), v("a")), step(v("a"), v(null)), step(v("a"), v("")), step(v("a"), null)].every((s) => s === "none"));
check("new data: refresh; the other data mode: nothing (that reloads the page)", step(v("a"), v("b")) === "refresh" && step(v("a"), v("b", "2026-12-09", "2026-11-27", "bloomberg")) === "none");
check("opened during a rebuild: refresh without a message; version never read: remember it", step(v(null), v("b")) === "silent" && step(null, v("b")) === "remember");
check("the message names what changed", refreshMessage(v("a"), v("b", "2026-12-09")).title === "Prices updated to the 12-09 close" && refreshMessage(v("a"), v("b", "2026-12-09", "2026-12-04")).title === "New workbook data, to 12-04 (prices to 12-09)" && refreshMessage(v("a"), v("b")).title === "Prices were corrected");
let cleared = 0;
const off = onDataCleared(() => { throw new Error("one bad cache"); }), off2 = onDataCleared(() => { cleared++; });
clearRegisteredCaches(); off(); off2(); clearRegisteredCaches();
check("every registered cache is cleared, even after one fails; unsubscribed ones aren't", cleared === 1);
check("freshness in weekly and monthly bars", maxStaleBars(M, "daily") === 63 && maxStaleBars(M, "weekly") === 13 && maxStaleBars(M, "monthly") === 3 && maxStaleBars("Revenue (Q)", "monthly") === 18);

console.log(fails ? `\n${fails} FAILED` : "\nall passed");
process.exit(fails ? 1 : 0);
