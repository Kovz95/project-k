// Analogs worker: indicator series and the study run off the main thread.
// Kernels: lib/analogEngine.ts and lib/analogPool.ts.
//
// Protocol:
//   in:  { type: "run", payload: AnalogRequest } | { type: "read", bars, conditions }
//        { type: "pool", ids, bands, horizons, gap, trials, freq, asOf, origin, regime?, outcome? }
//        { type: "pool" | "rank" | "rankValidate", pairs, raw, freq, asOf, missing?, ... }: a pair set.
//        Each pair's ratio is built here from its legs' raw prices (lib/analogRankBuild), one at
//        a time, so thousands of pairs never sit in memory together (Validate builds them all).
//        outcome = { change, series: { [ID]: {time,value}[] } }: forward changes of that METRIC
//        (docs/metric-expansion-partial-plan.md P10); a name with no series is left out.
//   out: { type: "progress", done, total } | { type: "result", result } | { type: "error", error }
import { readToday, runAnalogs } from "@/lib/analogEngine";
import { analyzeName, makeShifts, poolRegime, summarizePool, type NameResult } from "@/lib/analogPool";
import { loadBars } from "@/lib/yahooBars";
import { downsampleOhlc, downsampleSeries, finishedPeriods } from "@/lib/chartFrequency";
import type { OhlcBar } from "@/lib/indicators";
import { carryForwardOntoDates } from "@shared/metricChange";
import { rankName, validateAnalogRank, analogScorePanels, type AnalogRankRow, type RankName } from "@/lib/analogRank";
import { buildPairName, type RawPx } from "@/lib/analogRankBuild";
import type { PairLeg } from "@/lib/analogPairSet";
import { maxStaleBars } from "@shared/derivedMetrics";
import { onEngine } from "@/lib/engine/worker";

/** Each pair's ratio bars in turn (built, used, dropped); pairs that can't be built go to `short`. */
function eachPair(msg: any, short: string[], use: (n: RankName, i: number, total: number) => void) {
  const pairs = msg.pairs as PairLeg[], raw = msg.raw as Record<string, RawPx>;
  pairs.forEach((p, i) => {
    const got = buildPairName(p, raw, msg.freq, msg.asOf ?? "");
    if ("name" in got) use(got.name, i, pairs.length); else short.push(got.skip);
    (self as any).postMessage({ type: "progress", done: i + 1, total: pairs.length });
  });
}
const pairNames = (msg: any, short: string[]): RankName[] => { const out: RankName[] = []; eachPair(msg, short, (n) => out.push(n)); return out; };

async function runPool(msg: any) {
  const { ids, bands, horizons, gap, trials, freq, asOf, origin, regime, outcome } = msg;
  const shifts = makeShifts(trials, Math.max(...horizons), 3000);
  const split = regime ? poolRegime(regime.times, regime.points, regime.spec, horizons, trials) : null;
  // A pair set: legs loaded on the main thread (lib/analogRankLoad), ratios built here one by one.
  if (Array.isArray(msg.pairs)) {
    const results: NameResult[] = [];
    const short: string[] = [...(msg.missing ?? [])];
    eachPair(msg, short, (n) => {
      const out = analyzeName({ label: n.label, bars: n.bars, prices: n.prices }, bands, horizons, gap, shifts, split);
      if (out) results.push(out); else short.push(n.label);
    });
    return summarizePool(results, short, horizons, split);
  }
  const labels = new Map<string, string>((ids as { id: string; label: string }[]).map((x) => [x.id.toUpperCase(), x.label]));
  const results: NameResult[] = [];
  const short: string[] = [];
  const report = await loadBars(ids.map((x: { id: string }) => x.id), {
    origin, fields: ["opens", "highs", "lows", "closes", "adjCloses"],
    onChunk: (rows, done, total) => {
      for (const [sym, r] of Object.entries(rows)) {
        const keep = asOf ? r.dates.filter((d) => d <= asOf).length : r.dates.length;
        const dates = r.dates.slice(0, keep);
        const daily: OhlcBar[] = dates.map((time, i) => ({ time, open: r.opens![i], high: r.highs![i], low: r.lows![i], close: r.closes![i] }));
        const adj = dates.map((time, i) => ({ time, value: r.adjCloses![i] }));
        // Finished weeks or months only, as of the run's day (F1).
        const bars = freq === "daily" ? daily : finishedPeriods(downsampleOhlc(daily, freq), freq, dates, asOf);
        const label = labels.get(sym) ?? sym;
        let out;
        if (outcome) {
          const pts = outcome.series?.[sym.toUpperCase()];
          if (!pts?.length) { short.push(label); continue; }
          const metric = carryForwardOntoDates(pts, bars.map((b) => String(b.time)), outcome.metric ? maxStaleBars(outcome.metric, freq) : Infinity).map((v) => (v == null ? NaN : v));
          out = analyzeName({ label, bars, prices: metric, change: outcome.change }, bands, horizons, gap, shifts, split);
        } else {
          const prices = (freq === "daily" ? adj : finishedPeriods(downsampleSeries(adj, freq), freq, dates, asOf)).map((p) => p.value);
          out = analyzeName({ label, bars, prices }, bands, horizons, gap, shifts, split);
        }
        if (out) results.push(out); else short.push(label);
      }
      (self as any).postMessage({ type: "progress", done, total });
    },
  });
  return summarizePool(results, [...report.missing.map((m) => labels.get(m) ?? m), ...short], horizons, split);
}

/** Analogs › Rank the group: each name on its own readings (bars loaded on the
 *  main thread by lib/analogRankLoad, the study's loader). */
function runRank(msg: any) {
  const rows: AnalogRankRow[] = []; const short: string[] = [...(msg.missing ?? [])];
  if (Array.isArray(msg.pairs)) {
    eachPair(msg, short, (n) => { const r = rankName(n, msg.conditions, msg.horizons, msg.gap ?? 3); if (r) rows.push(r); else short.push(n.label); });
    return { rows, short };
  }
  const names = msg.names as RankName[];
  names.forEach((n, i) => { const r = rankName(n, msg.conditions, msg.horizons, msg.gap ?? 3); if (r) rows.push(r); else short.push(n.label); (self as any).postMessage({ type: "progress", done: i + 1, total: names.length }); });
  return { rows, short };
}
/** Rank Matrix Validate: the analog score at each month-end (bars up to that date only). */
function runRankPanels(msg: any) {
  const p = analogScorePanels(msg.names as RankName[], msg.conditions, msg.cfg, (done, total) => (self as any).postMessage({ type: "progress", done, total }));
  return { dates: p.dates, ends: p.ends, real: p.real };
}
function runRankValidate_(msg: any) {
  const names = Array.isArray(msg.pairs) ? pairNames(msg, []) : (msg.names as RankName[]);
  return validateAnalogRank(names, msg.conditions, msg.cfg, (done, total) => (self as any).postMessage({ type: "progress", done, total }));
}

self.onmessage = onEngine(async (e: MessageEvent) => {
  const msg = e.data;
  if (!msg) return;
  try {
    const result = msg.type === "pool" ? await runPool(msg)
      : msg.type === "rank" ? runRank(msg)
      : msg.type === "rankValidate" ? runRankValidate_(msg)
      : msg.type === "rankPanels" ? runRankPanels(msg)
      : msg.type === "read" ? readToday(msg.bars, msg.conditions, msg.extra) : runAnalogs(msg.payload);
    (self as any).postMessage({ type: "result", result });
  } catch (err: any) {
    (self as any).postMessage({ type: "error", error: err?.message ?? String(err) });
  }
});
