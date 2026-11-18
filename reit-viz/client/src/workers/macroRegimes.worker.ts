// Macro regimes worker (docs/macro-regimes-plan.md R1–R3): regime stats for rows
// the server can't price — baskets, pairs and names outside the workbook — with
// the SAME engine as the server route (shared/macroRegimes.ts). Absolute returns
// only: these rows have no subindustry peers.
//
// Protocol:
//   in:  { type: "stats", payload: { known, spec, known2?, spec2?, end, items: [{ key, dates, closes }] } }
//        { type: "sens",  payload: { known, spec, end, item: { dates, closes } } }
//   out: { type: "result", result } · { type: "error", error }
import { computeRegimeRows, sensitivityGrid, dailyReturns, type KnownPoint, type RegimeSpec } from "@/lib/macroRegimesClient";
import type { OutcomeChange } from "@shared/macroRegimes";
import type { BarMode } from "@shared/barMode";

interface Item { key: string; dates: string[]; closes: number[] }

self.onmessage = (e: MessageEvent) => {
  const msg = e.data;
  try {
    if (msg?.type === "stats") {
      const p = msg.payload as { known: KnownPoint[]; spec: RegimeSpec; known2?: KnownPoint[] | null; spec2?: RegimeSpec | null; end: string; items: Item[]; change?: OutcomeChange | null; bar?: BarMode };
      (self as any).postMessage({ type: "result", result: computeRegimeRows(p) });
    } else if (msg?.type === "sens") {
      // `change`: a level-change outcome metric (docs/metric-expansion-plan.md M2); absent = price.
      const { known, spec, end, item, change, bar } = msg.payload as { known: KnownPoint[]; spec: RegimeSpec; end: string; item: Item; change?: OutcomeChange | null; bar?: BarMode };
      const oc = change?.mode === "level" ? change : undefined;
      const result = sensitivityGrid(known, spec, end, [{ dates: item.dates, ret: dailyReturns(item.closes, oc), excess: null }], 0, oc, bar);
      (self as any).postMessage({ type: "result", result });
    }
  } catch (err: any) {
    (self as any).postMessage({ type: "error", error: err?.message ?? String(err) });
  }
};
