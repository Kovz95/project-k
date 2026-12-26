// Pairs › Compare "Return Distribution" tile: the histogram + tail stats of the
// A/B ratio's daily log-returns (the retired Distributions page's Pair Ratio
// card — phase X2 of docs/valuation-pairs-consolidation-plan.md). Window =
// the chart's loaded ratio history (lookback control) or all of it.
import { useMemo, useState } from "react";
import { BarChart3, Maximize2, Minimize2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ReturnDistCard } from "@/components/valuation/DistributionViews";
import { pairReturnDist } from "@/lib/pairsDetail";
import { RETURN_DIST_BINS, RETURN_DIST_DEFAULTS, RETURN_DIST_WINDOWS as WINDOWS } from "@/lib/pairsDefaults";
import { isCrossCalendar } from "@/lib/tickerMarket";
import type { BarMode } from "@shared/barMode";


export function PairReturnDistTile({ ratio, tickerA, tickerB, isMaximized, onMaximize, initialBars = "daily" }: {
  /** The ratio's DAILY joint rows; weekly / monthly returns are built here. */
  ratio: { time: string; value: number }[];
  tickerA: string;
  tickerB: string;
  isMaximized: boolean;
  onMaximize: (id: string | null) => void;
  /** Starting return bars (the page's Stats-on); the tile's own D/W/M then rules. */
  initialBars?: BarMode;
}) {
  const [win, setWin] = useState(RETURN_DIST_DEFAULTS.win);
  const [bins, setBins] = useState(RETURN_DIST_DEFAULTS.bins);
  // Weekly / monthly returns: each period's last close (frequency plan F3 #5). Weekly also lines
  // up a cross-calendar pair, whose daily ratio is non-synchronous.
  const [bars, setBars] = useState<BarMode>(initialBars);
  const dist = useMemo(() => pairReturnDist(ratio, win, bins, bars, tickerA, tickerB), [ratio, win, bins, bars, tickerA, tickerB]);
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
          {(["daily", "weekly", "monthly"] as const).map((b) => (
            <button
              key={b}
              onClick={(e) => { e.stopPropagation(); setBars(b); }}
              data-testid={`pairs-return-dist-bars-${b}`}
              title="Return bars: daily, weekly or monthly log-returns of the ratio (each period's last close). Weekly lines up a cross-calendar pair; σ annualises on √252 / √52 / √12."
              className={`px-1.5 py-0.5 rounded text-[9px] font-medium border transition-colors ${bars === b ? "bg-amber-500/20 text-amber-200 border-amber-500/50" : "bg-card/30 text-muted-foreground border-border/40 hover:border-border"}`}
            >
              {b === "daily" ? "D" : b === "weekly" ? "W" : "M"}
            </button>
          ))}
          <span className="w-1" />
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
          <input type="range" min={RETURN_DIST_BINS.min} max={RETURN_DIST_BINS.max} step={1} value={bins} onChange={(e) => setBins(Number(e.target.value))} className="w-16" />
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
          <ReturnDistCard label={`${tickerA} / ${tickerB}`} dist={dist} asOf={asOf} crossCal={crossCal && bars === "daily"} bars={bars} bare testId="pairs-return-dist-card" />
        </div>
      ) : (
        <div className="flex items-center justify-center h-full text-muted-foreground text-xs px-3">
          Not enough ratio history for a return distribution (needs a positive ratio with 5+ returns).
        </div>
      )}
    </div>
  );
}
