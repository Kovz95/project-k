// App-wide note when the indicator engine didn't start in this page (lib/engine/chartsBoot). Since
// one-indicator-library step 8 every indicator Charts and the research pages draw is the engine's, with no TypeScript
// behind it, so such a page draws prices and no indicator lines: it says so rather than leave the panes quietly bare.
import { AlertTriangle } from "lucide-react";
import { useChartsEngineFailure } from "@/lib/engine/chartsRev";

export default function EngineOffBanner() {
  const failed = useChartsEngineFailure();
  if (!failed) return null;
  return (
    <div
      role="alert"
      data-testid="engine-off-banner"
      className="flex items-center gap-2 px-3 py-1 text-[11px] font-mono bg-red-500/10 border-b border-red-500/30 text-red-800 dark:text-red-300 flex-shrink-0"
    >
      <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0" />
      <span className="min-w-0 truncate" title={failed}>
        Indicators are off in this tab: the indicator engine didn't start ({failed}). Charts draws prices only until it does.
      </span>
      <div className="flex-1" />
      <button
        type="button"
        onClick={() => window.location.reload()}
        className="px-2 py-0.5 rounded border border-red-500/50 bg-red-500/15 hover:bg-red-500/25 whitespace-nowrap"
      >
        Reload
      </button>
    </div>
  );
}
