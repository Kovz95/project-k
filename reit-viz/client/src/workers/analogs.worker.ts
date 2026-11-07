// Analogs worker: indicator series and the study run off the main thread.
// Kernels: lib/analogEngine.ts and lib/analogPool.ts.
//
// Protocol:
//   in:  { type: "run", payload: AnalogRequest } | { type: "read", bars, conditions }
//        { type: "pool", ids, bands, horizons, gap, trials, freq, asOf, origin, regime? }
//   out: { type: "progress", done, total } | { type: "result", result } | { type: "error", error }
import { readToday, runAnalogs } from "@/lib/analogEngine";
import { analyzeName, makeShifts, poolRegime, summarizePool, type NameResult } from "@/lib/analogPool";
import { loadBars } from "@/lib/yahooBars";
import { downsampleOhlc, downsampleSeries } from "@/lib/chartFrequency";
import type { OhlcBar } from "@/lib/indicators";

async function runPool(msg: any) {
  const { ids, bands, horizons, gap, trials, freq, asOf, origin, regime } = msg;
  const shifts = makeShifts(trials, Math.max(...horizons), 3000);
  const split = regime ? poolRegime(regime.times, regime.points, regime.spec, horizons, trials) : null;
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
        const bars = freq === "daily" ? daily : downsampleOhlc(daily, freq);
        const prices = (freq === "daily" ? adj : downsampleSeries(adj, freq)).map((p) => p.value);
        const label = labels.get(sym) ?? sym;
        const out = analyzeName({ label, bars, prices }, bands, horizons, gap, shifts, split);
        if (out) results.push(out); else short.push(label);
      }
      (self as any).postMessage({ type: "progress", done, total });
    },
  });
  return summarizePool(results, [...report.missing.map((m) => labels.get(m) ?? m), ...short], horizons, split);
}

self.onmessage = async (e: MessageEvent) => {
  const msg = e.data;
  if (!msg) return;
  try {
    const result = msg.type === "pool" ? await runPool(msg) : msg.type === "read" ? readToday(msg.bars, msg.conditions, msg.extra) : runAnalogs(msg.payload);
    (self as any).postMessage({ type: "result", result });
  } catch (err: any) {
    (self as any).postMessage({ type: "error", error: err?.message ?? String(err) });
  }
};
