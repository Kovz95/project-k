// Pairs › Compare "Return Distribution" tile: the histogram + tail stats of the
// A/B ratio's daily log-returns (the retired Distributions page's Pair Ratio
// card — phase X2 of docs/valuation-pairs-consolidation-plan.md). Window =
// the chart's loaded ratio history (lookback control) or all of it.
import { useMemo, useState } from "react";
import { BarChart3, Maximize2, Minimize2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { computeReturnDist, ReturnDistCard } from "@/components/valuation/DistributionViews";
import { isCrossCalendar } from "@/lib/tickerMarket";

const WINDOWS: { key: string; label: string; bars: number | null }[] = [
  { key: "1y", label: "1Y", bars: 250 },
  { key: "3y", label: "3Y", bars: 750 },
  { key: "5y", label: "5Y", bars: 1260 },
  { key: "all", label: "All", bars: null },
];

export function PairReturnDistTile({ ratio, tickerA, tickerB, isMaximized, onMaximize }: {
  ratio: { time: string; value: number }[];
  tickerA: string;
  tickerB: string;
  isMaximized: boolean;
  onMaximize: (id: string | null) => void;
}) {
  const [win, setWin] = useState("all");
  const [bins, setBins] = useState(30);
  const dist = useMemo(() => {
    const bars = WINDOWS.find((w) => w.key === win)?.bars ?? null;
    const pts = ratio.filter((p) => Number.isFinite(p.value));
    const sliced = bars ? pts.slice(-(bars + 1)) : pts;
    return computeReturnDist(`${tickerA}/${tickerB}`, sliced.map((p) => p.value), bins);
  }, [ratio, win, bins, tickerA, tickerB]);
  const asOf = ratio.length ? ratio[ratio.length - 1].time : undefined;
  const crossCal = isCrossCalendar(tickerA, tickerB);
  return (
    <div
      className={`flex flex-col ${isMaximized ? "fixed inset-0 z-50 bg-background" : "w-full h-full border border-border/30 min-h-0 overflow-hidden"}`}
      onDoubleClick={() => onMaximize(isMaximized ? null : "returnDist")}
      data-testid="pairs-return-dist"
    >
      <div className="flex items-center gap-2 px-3 py-1 bg-card/50 flex-shrink-0">
        <BarChart3 className="w-3 h-3 text-sky-400" />
        <span className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">
          Return Distribution — {tickerA}/{tickerB}
        </span>
        <div className="flex items-center gap-0.5 ml-2">
          {WINDOWS.map((w) => (
            <button
              key={w.key}
              onClick={(e) => { e.stopPropagation(); setWin(w.key); }}
              data-testid={`pairs-return-dist-win-${w.key}`}
              className={`px-1.5 py-0.5 rounded text-[9px] font-medium border transition-colors ${win === w.key ? "bg-primary text-primary-foreground border-primary" : "bg-card/30 text-muted-foreground border-border/40 hover:border-border"}`}
            >
              {w.label}
            </button>
          ))}
        </div>
        <label className="flex items-center gap-1 ml-2 text-[9px] text-muted-foreground" onClick={(e) => e.stopPropagation()}>
          bins
          <input type="range" min={10} max={80} step={1} value={bins} onChange={(e) => setBins(Number(e.target.value))} className="w-16" />
          <span className="font-mono w-5 text-right">{bins}</span>
        </label>
        <div className="flex-1" />
        <Button
          variant="ghost" size="sm" className="h-5 w-5 p-0"
          onClick={(e) => { e.stopPropagation(); onMaximize(isMaximized ? null : "returnDist"); }}
          title={isMaximized ? "Restore" : "Maximize"}
        >
          {isMaximized ? <Minimize2 className="w-3 h-3" /> : <Maximize2 className="w-3 h-3" />}
        </Button>
      </div>
      {dist ? (
        <div className="flex-1 min-h-0 overflow-auto">
          <ReturnDistCard label={`${tickerA} / ${tickerB}`} dist={dist} asOf={asOf} crossCal={crossCal} bare testId="pairs-return-dist-card" />
        </div>
      ) : (
        <div className="flex items-center justify-center h-full text-muted-foreground text-xs px-3">
          Not enough ratio history for a return distribution (needs a positive ratio with 5+ returns).
        </div>
      )}
    </div>
  );
}
