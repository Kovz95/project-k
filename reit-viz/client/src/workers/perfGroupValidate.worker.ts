// Performance group calls — walk-forward checks (docs/perf-group-calls-plan.md). Kernels: lib/perfGroupScores.
//   in:  { view: "monthly", ...MonthlyValidateInput }
//   out: { type: "progress", done, total } · { type: "result", result } · { type: "error", error }
import { validateMonthly, validateSeasonalRank, validateMomentum, validateEvents, validateRegimes } from "@/lib/perfGroupScores";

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
    else throw new Error(`unknown view ${m.view}`);
    (self as any).postMessage({ type: "result", result });
  } catch (err: any) {
    (self as any).postMessage({ type: "error", error: err?.message ?? String(err) });
  }
};
