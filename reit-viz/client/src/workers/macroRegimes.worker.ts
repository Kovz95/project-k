// Macro regimes worker (docs/macro-regimes-plan.md R1): regime stats for rows the
// server can't price — baskets, pairs and names outside the workbook — with the
// SAME engine as the server route (shared/macroRegimes.ts). Absolute returns only:
// these rows have no subindustry peers.
//
// Protocol:
//   in:  { type: "stats", payload: { known, spec, end, items: [{ key, dates, closes }] } }
//        { type: "sens",  payload: { known, spec, end, item: { dates, closes } } }
//   out: { type: "result", result } · { type: "error", error }
import {
  regimeTimeline, seriesRegimeStats, flattenStats, sensitivityGrid, dailyReturns,
  type KnownPoint, type RegimeSpec,
} from "@shared/macroRegimes";

interface Item { key: string; dates: string[]; closes: number[] }

self.onmessage = (e: MessageEvent) => {
  const msg = e.data;
  try {
    if (msg?.type === "stats") {
      const { known, spec, end, items } = msg.payload as { known: KnownPoint[]; spec: RegimeSpec; end: string; items: Item[] };
      const tl = regimeTimeline(known, spec, end);
      const result: Record<string, Record<string, number | null>> = {};
      for (const it of items) result[it.key] = flattenStats(seriesRegimeStats(it.dates, it.closes, tl));
      (self as any).postMessage({ type: "result", result });
    } else if (msg?.type === "sens") {
      const { known, spec, end, item } = msg.payload as { known: KnownPoint[]; spec: RegimeSpec; end: string; item: Item };
      const result = sensitivityGrid(known, spec, end, [{ dates: item.dates, ret: dailyReturns(item.closes), excess: null }], 0);
      (self as any).postMessage({ type: "result", result });
    }
  } catch (err: any) {
    (self as any).postMessage({ type: "error", error: err?.message ?? String(err) });
  }
};
