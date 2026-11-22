// Performance group calls — walk-forward checks (docs/perf-group-calls-plan.md). Kernels: lib/perfGroupScores.
//   in:  { view: "monthly", ...MonthlyValidateInput }
//        { view: "sr-scores", packed: { [ticker]: { dates, values } }, iso, opts } → [[ticker, score], …]
//          (Seasonal Rank's live group scores: off the render path, docs/eventlab-path-sparklines-plan.md)
//   out: { type: "progress", done, total } · { type: "result", result } · { type: "error", error }
import { validateMonthly, validateSeasonalRank, validateMomentum, validateEvents, validateRegimes, seasonalRankScores, type Bars } from "@/lib/perfGroupScores";

self.onmessage = (e: MessageEvent) => {
  const m = e.data;
  const progress = (done: number, total: number) => { if (done % 6 === 0 || done === total) (self as any).postMessage({ type: "progress", done, total }); };
  try {
    let result;
    if (m.view === "monthly") result = validateMonthly(m, progress);
    else if (m.view === "seasonal-rank") result = validateSeasonalRank(m, progress);
    else if (m.view === "momentum") result = validateMomentum(m, progress);
    else if (m.view === "events") result = validateEvents(m, progress);
    else if (m.view === "regimes") result = validateRegimes(m, progress);
    else if (m.view === "sr-scores") {
      const bars: Record<string, Bars> = {};
      for (const [t, p] of Object.entries(m.packed as Record<string, { dates: string[]; values: Float64Array }>)) {
        const b: Bars = new Array(p.dates.length);
        for (let i = 0; i < p.dates.length; i++) b[i] = { date: p.dates[i], close: p.values[i] };
        bars[t] = b;
      }
      result = [...seasonalRankScores(bars, m.iso, m.opts)];
    }
    else throw new Error(`unknown view ${m.view}`);
    (self as any).postMessage({ type: "result", result });
  } catch (err: any) {
    (self as any).postMessage({ type: "error", error: err?.message ?? String(err) });
  }
};
