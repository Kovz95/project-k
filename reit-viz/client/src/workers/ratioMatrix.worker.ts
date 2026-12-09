// Heatmap Pair Matrix group runs (docs/group-scope-plan.md §2.6). Bars load here
// in chunks, so a large group never sits on the main thread.
//
// Protocol:
//   in:  { type: "ratioMatrix", ids, given, trailingDays, asOf, end, since, origin }
//   out: { type: "progress", phase, done, total } then { type: "result", result } or { type: "error", error }
import { computeRatioMatrix, type RatioSeries } from "@/lib/ratioMatrix";
import { loadBars } from "@/lib/yahooBars";

const post = (msg: unknown, transfer: Transferable[] = []) => (self as any).postMessage(msg, transfer);

self.onmessage = async (e: MessageEvent) => {
  const msg = e.data;
  if (msg?.type !== "ratioMatrix") return;
  try {
    const { ids, given, trailingDays, asOf, end, since, origin } = msg as {
      ids: { id: string; label: string; market: string }[];
      given: RatioSeries[];
      trailingDays: number; asOf: number; end?: string; since?: string; origin: string;
    };
    const byLabel = new Map(given.map((g) => [g.label, g]));
    const of = new Map(ids.map((x) => [x.id.toUpperCase(), x]));
    const report = await loadBars(ids.map((x) => x.id), {
      origin, since, fields: ["closes"],
      onChunk: (rows, done, total) => {
        for (const [sym, row] of Object.entries(rows)) {
          const x = of.get(sym.toUpperCase());
          if (x && row.closes) byLabel.set(x.label, { label: x.label, times: row.dates, closes: row.closes, market: x.market });
        }
        post({ type: "progress", phase: "load", done, total });
      },
    });
    const order = [...given.map((g) => g.label), ...ids.map((x) => x.label)];
    const upTo = (s: RatioSeries): RatioSeries => {
      const n = s.times.filter((t) => t <= end!).length;
      return { ...s, times: s.times.slice(0, n), closes: Array.prototype.slice.call(s.closes, 0, n) };
    };
    const all = order.map((l) => byLabel.get(l)).filter(Boolean) as RatioSeries[];
    const series = end ? all.map(upTo) : all; // every pair on the same date, not N of its own bars back
    const result = await computeRatioMatrix(series, {
      trailingDays, asOf: end ? 0 : asOf,
      onRow: (done, total) => post({ type: "progress", phase: "compute", done, total }),
    });
    const named = (list: string[]) => list.map((m) => of.get(m.toUpperCase())?.label ?? m);
    post(
      { type: "result", result: { ...result, missing: named(report.missing), stale: named(report.stale) } },
      [result.z.buffer, result.pct.buffer, result.ratio.buffer, result.n.buffer, result.last.buffer],
    );
  } catch (err: any) {
    post({ type: "error", error: err?.message ?? String(err) });
  }
};
