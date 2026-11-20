// "Backtest in Universal" — screen-only geometry pages (Gap Fill, Levels,
// Pattern Screener) hand their event type to the Universal Hit-Rate screener,
// whose catalog already backtests the same events walk-forward with no
// lookahead (docs/screeners-optimizers-merge-plan.md Phase 3 item 3).
// Only the signal selection travels; Universal keeps its own universe and is
// not auto-run (a sweep is costly).
import { useLocation } from "wouter";
import { FlaskConical } from "lucide-react";
import { stashAlertApply } from "@/lib/alerts";
import { UNIVERSAL_SIGNALS_HANDOFF, type UniversalSignalsHandoff } from "@/lib/universalHandoff";

export function BacktestInUniversalButton({ signalIds, from, testId, title, barMode }: {
  signalIds: string[];
  /** The page's timeframe: Universal switches its Bars to it (a weekly Levels scan backtests on weekly bars). */
  barMode?: string;
  /** Page name shown on Universal's banner. */
  from: string;
  testId: string;
  title?: string;
}) {
  const [, setLocation] = useLocation();
  return (
    <button
      type="button"
      data-testid={testId}
      className="inline-flex items-center gap-1 text-[10px] font-mono px-2 py-0.5 rounded border border-border text-muted-foreground hover:text-foreground"
      title={title ?? "Open the Universal Hit-Rate screener with this page's event selected — it backtests the event's forward returns over its own universe"}
      onClick={() => {
        const bm = barMode === "daily" || barMode === "weekly" || barMode === "monthly" ? barMode : undefined;
        stashAlertApply(UNIVERSAL_SIGNALS_HANDOFF, { signalIds, from, ...(bm ? { barMode: bm } : {}) } satisfies UniversalSignalsHandoff);
        setLocation("/universal-screener");
      }}
    >
      <FlaskConical className="w-3 h-3" /> Backtest in Universal
    </button>
  );
}
