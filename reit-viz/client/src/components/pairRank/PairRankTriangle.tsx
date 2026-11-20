// Pair Rank — triangle inspector. Three synced LWC ratio charts for a cyclic
// triangle a▸b▸c▸a, each drawn with the judge's preferred leg as NUMERATOR so
// every chart "should" look bullish; the one that doesn't is the call to
// retract (flip). Reuses the Pairs-family MiniChart + the canonical
// IndicatorsPanel (same contract as PairDetailCharts).
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { TrendingUp, Repeat } from "lucide-react";
import { MiniChart, PairsHiddenSubPanes, usePairChartSync, pairPanelFrequency, type PairChartFreq } from "@/components/pairs/MiniChart";
import { PairRangeButtons, seriesFp } from "@/components/pairs/PairDetailCharts";
import IndicatorsPanel, { cloneIndicators } from "@/components/IndicatorsPanel";
import { getInstances, setInstances } from "@/lib/indicatorInstances";
import type { ActiveIndicators } from "@/components/ChartPane";
import { ratioSeries } from "@/lib/pairValuation";
import type { TimeValue } from "@/lib/dataService";

const EMPTY: ActiveIndicators = {};

export interface TrianglePair {
  /** Preferred (numerator) leg. */
  top: string;
  /** Dispreferred (denominator) leg. */
  bottom: string;
  s: number;
  conf: number;
  why: string;
}

/** top − bottom on shared dates (spread basis). */
function spreadSeries(a: TimeValue[], b: TimeValue[]): TimeValue[] {
  const bByTime = new Map<string, number>();
  for (const p of b) if (Number.isFinite(p.value)) bByTime.set(p.time, p.value);
  const out: TimeValue[] = [];
  for (const p of a) { if (!Number.isFinite(p.value)) continue; const bv = bByTime.get(p.time); if (bv === undefined) continue; out.push({ time: p.time, value: p.value - bv }); }
  return out;
}

export function PairRankTriangle({
  pairs,
  closes,
  onFlip,
  onOpenPair,
  compact,
  spread,
  initialFreq,
}: {
  /** Exactly three oriented pairs (a▸b, b▸c, c▸a). */
  pairs: TrianglePair[];
  closes: Map<string, TimeValue[]>;
  /** Override the verdict: bottom ▸ top. */
  onFlip: (top: string, bottom: string) => void;
  onOpenPair: (a: string, b: string) => void;
  compact?: boolean;
  /** Spread basis: chart top − bottom instead of top / bottom. */
  spread?: boolean;
  /** The run's W / M: the three charts open on those bars (each chip still overrides). */
  initialFreq?: PairChartFreq;
}) {
  // Sync by DATE (docs/pair-rank-chart-plan.md): the three pairs can start on different days and
  // each chart has its own D/W/M, so bar indices don't line up across them.
  const { registerChart, unregisterChart, registerSeries, applyRange } = usePairChartSync("tri-0", "__pairRankTriCharts", "time");
  const [indicatorsMap, setIndicatorsMap] = useState<Record<string, ActiveIndicators>>({});
  const [showIndicators, setShowIndicators] = useState(false);
  const [activePane, setActivePane] = useState("tri-0");
  const [maximized, setMaximized] = useState<string | null>(null);
  const [chartFreqs, setChartFreqs] = useState<Record<string, PairChartFreq>>({});

  const series = useMemo(
    () => pairs.map((p) => (spread ? spreadSeries : ratioSeries)(closes.get(p.top) ?? [], closes.get(p.bottom) ?? [])),
    [pairs, closes, spread],
  );
  const dataFp = series.map(seriesFp).join("|");
  const panes = pairs.map((p, i) => ({ id: `tri-${i}`, label: `${p.top}${spread ? " − " : "/"}${p.bottom}` }));

  return (
    <div className="flex flex-1 min-h-0 overflow-hidden" data-testid="prk-triangle">
      <div className="flex-1 min-h-0 flex flex-col">
        <div className="flex flex-wrap items-center gap-2 px-2 py-1 text-[11px] text-muted-foreground border-b border-border">
          <PairRangeButtons applyRange={applyRange} dataFp={dataFp} storageKey="reit-viz:pair-rank:detail-range" className="flex-shrink-0" />
          <span className="min-w-0">Each chart is drawn preferred-leg over dispreferred-leg, so all three “should” trend up. The one that doesn't is the call to retract.</span>
          <Button variant={showIndicators ? "default" : "outline"} size="sm" className="h-6 gap-1 text-[11px] ml-auto flex-shrink-0" onClick={() => setShowIndicators((v) => !v)} data-testid="prk-triangle-indicators">
            <TrendingUp className="w-3 h-3" /> Indicators
          </Button>
        </div>
        <div className={`flex-1 min-h-0 grid gap-2 p-2 ${compact ? "grid-cols-1" : "grid-cols-3"}`}>
          {pairs.map((p, i) => {
            const id = `tri-${i}`;
            const data = series[i];
            return (
              <div key={id} className="flex flex-col min-h-0 border border-border/40 rounded overflow-hidden" data-testid={`prk-triangle-chart-${i}`}>
                <div className="flex items-center gap-2 px-2 py-1 text-[11px] border-b border-border/40 bg-card/60">
                  <button className="font-mono font-semibold hover:underline" onClick={() => onOpenPair(p.top, p.bottom)} title="Open pair detail">{p.top} ▸ {p.bottom}</button>
                  <span className={p.s >= 0 ? "text-emerald-400" : "text-rose-400"}>s {p.s >= 0 ? "+" : ""}{p.s.toFixed(2)}</span>
                  <span className="text-muted-foreground">conf {Math.round(p.conf * 100)}%</span>
                  <Button size="sm" variant="outline" className="h-5 px-1.5 text-[10px] gap-1 ml-auto" onClick={() => onFlip(p.top, p.bottom)} title={`Override: ${p.bottom} over ${p.top}`} data-testid={`prk-triangle-flip-${i}`}>
                    <Repeat className="w-3 h-3" /> Retract → {p.bottom} ▸ {p.top}
                  </Button>
                </div>
                <div className="flex-1 min-h-0" style={{ minHeight: 220 }}>
                  {data.length > 5 ? (
                    <MiniChart
                      id={id}
                      data={data}
                      title={`${p.top} / ${p.bottom}`}
                      color="#0ea5e9"
                      height={260}
                      useFlexHeight
                      activeIndicators={indicatorsMap[id] || EMPTY}
                      onMaximize={setMaximized}
                      isMaximized={maximized === id}
                      onRegisterChart={registerChart}
                      onUnregisterChart={unregisterChart}
                      onRegisterSeries={registerSeries}
                      onChangeIndicators={(ind) => setIndicatorsMap((prev) => ({ ...prev, [id]: ind }))}
                      freq={chartFreqs[id] ?? initialFreq ?? "chart"}
                      onFreqChange={(f) => setChartFreqs((prev) => ({ ...prev, [id]: f }))}
                    />
                  ) : (
                    <div className="h-full flex items-center justify-center text-[11px] text-muted-foreground">No overlapping history.</div>
                  )}
                </div>
                <div className="px-2 py-1 text-[10px] text-muted-foreground whitespace-pre-wrap border-t border-border/40 max-h-16 overflow-auto">{p.why}</div>
              </div>
            );
          })}
        </div>
      </div>
      {showIndicators && (
        <IndicatorsPanel
          panes={panes}
          indicatorsMap={indicatorsMap}
          activePaneId={activePane}
          onSelectPane={setActivePane}
          onChangeIndicators={(chartId, ind) => setIndicatorsMap((prev) => ({ ...prev, [chartId]: ind }))}
          onApplyToAllPanes={(ind) => setIndicatorsMap((prev) => { const next = { ...prev }; for (const c of panes) next[c.id] = cloneIndicators(ind); return next; })}
          onCopyIndicatorToPane={(defId, srcId, target) =>
            setIndicatorsMap((prev) => {
              const src = getInstances(prev[srcId] || {}, defId);
              if (!src.length) return prev;
              const ids = target === "all" ? panes.filter((c) => c.id !== srcId).map((c) => c.id) : [target];
              const next = { ...prev };
              for (const id of ids) next[id] = setInstances(next[id] || {}, defId, JSON.parse(JSON.stringify(src)));
              return next;
            })
          }
          onClose={() => setShowIndicators(false)}
          frequency={pairPanelFrequency(chartFreqs[activePane])}
          chipsOpts={{ regPrefix: true, haAsOverlay: true }}
          extraSections={
            <PairsHiddenSubPanes ind={indicatorsMap[activePane] || EMPTY} onChange={(i) => setIndicatorsMap((prev) => ({ ...prev, [activePane]: i }))} />
          }
        />
      )}
    </div>
  );
}
