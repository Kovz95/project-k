// Under an engine-drawn indicator's row in Charts' Indicators panel (lib/engineIndicators): why a line isn't drawn, in
// the engine's words (it reads volume these bars lack, it needs candles…). Nothing while every line draws
// (docs/one-indicator-library-plan.md step 3 part 3b).
import type { EngineLine } from "@/lib/engineIndicators";
import { alertSeriesStatus, useAlertSeriesStatusRev } from "./alert-series";

export function EngineIndicatorNote({ lines, params, testid }: { lines: readonly EngineLine[]; params: Record<string, number>; testid: string }) {
  useAlertSeriesStatusRev();
  const why = [...new Set(lines.flatMap((l) => {
    const s = alertSeriesStatus(l.expr(params));
    return s?.state === "error" ? [lines.length > 1 ? `${l.label}: ${s.message}` : s.message] : [];
  }))];
  if (!why.length) return null;
  return (
    <div className="text-[9px] leading-tight text-amber-600 dark:text-amber-400" data-testid={testid}>
      Alert engine: {why.join("; ")}
    </div>
  );
}
