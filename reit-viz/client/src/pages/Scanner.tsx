// Reconstructed from recovered-bundle/Scanner-d2v1M_Z9.js on 2026-06-11
import { usePersistedSort } from "@/lib/useTableSort";
import { listedBaskets } from "@/lib/autoBaskets";
import { useState, useRef, useMemo, useEffect, useCallback } from "react";
import { useBaskets } from "@/lib/basketsContext";
import { useWorkspaceState } from "@/lib/workspaceState";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { useQuery } from "@tanstack/react-query";
import { fetchWorkbookTickers } from "@/lib/queryClient";
import { fetchOhlcSeries } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import DateInput from "@/components/DateInput";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PagePresets } from "@/components/PagePresets";
import { Input } from "@/components/ui/input";
import { useColumnFilters, type FilterColumn, type ColumnFilters } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { ColHead } from "@/components/ColHead";
import { G, GH } from "@/lib/columns/glossary";
import type { Hint } from "@/lib/hints/types";
import { X, Loader2, Database, BarChart3, Zap } from "lucide-react";
import { Play } from "@/lib/icons";
import { navigateToTicker, navigateToPairs } from "@/lib/navigateToPairs";
import {
  signalLabel as pairSignalLabel,
  signalValueFormat as pairSignalValueFormat,
  analyzePairSignals,
} from "@/lib/pairSignalAnalyzer";

import { analyzeTicker, signalLabel, signalLabelOn, scannerMetricOpts, signalSideWord, loadScannerSignal, type ScannerMetricOpts, reversionDir, signalValueFormat, SIGNAL_TYPES_LIST, HORIZON_LABELS, fmtAvg, fmtHit, fmtPrice, colorAvg, colorHit, loadScannerPrices, loadYahooScannerPrices, yahooScannerPoints, cutScannerPricesAsOf, scannerSingleRow, scannerRowShown, SCANNER_PAIR_ALERT, type UniverseMode, type ScanMode, type SingleResult, type PairResult, type SignalType, type BucketRow, type SingleSignalResult } from "@/lib/scannerEngine";
import { AlertMeButton } from "@/components/AlertMeButton";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { alertUniverseOfScope } from "@/lib/scopeResolve";
import { useGroupScope } from "@/lib/useGroupScope";
import { SCANNER_DEFAULTS, scannerScreenLabel, scannerScreenSpec, scannerScreenSummary } from "@/lib/scannerDefaults";
import { hasScopeFilters, type ScopeRow } from "@/lib/groupScope";
import { GroupScopeControl } from "@/components/GroupScopeControl";
import { TableWindow, SpacerRow, type RowWindow } from "@/components/TableWindow";
import { SkippedNames, type SkippedName } from "@/components/SkippedNames";
import { forEachBounded, scopeSymbol, sessionRows } from "@/lib/boundedRun";
import { runScannerPairs } from "@/lib/scannerPairsRun";
import { runScannerReplay } from "@/lib/scannerReplayRun";
import { REPLAY_MIN_SINGLES, REPLAY_STEPS } from "@/lib/scannerReplay";
import { useUniversePin } from "@/lib/universePin";
import { UniversePinBanner } from "@/components/UniversePinBanner";
import { ScannerReplay, type ReplayRun } from "@/components/ScannerReplay";
import { ALL_CLASS_KEYS } from "@/lib/classTaxonomy";
import MetricChangeControl from "@/components/MetricChangeControl";
import { Hinted } from "@/components/Hinted";
import { isPriceMetric, normalizeMetricParam } from "@shared/metricChange";
import type { GateResult } from "@shared/metricDensity";
import "@/lib/hints/scanner"; // registers the scanner-metric hint
import { getMetricSeriesForTickers } from "@/lib/dataService";

/** The metric for many names in one /api/batch-series request (keyed by ticker). Null on
 *  failure, so loadScannerSignal falls back to its per-name fetch. */
async function batchMetricFor(tickers: string[], metric: string): Promise<Map<string, Array<{ time: string; value: number }>> | null> {
  if (!tickers.length) return new Map();
  try {
    const all = await getMetricSeriesForTickers(tickers, [metric]);
    const out = new Map<string, Array<{ time: string; value: number }>>();
    for (const t of tickers) {
      const series = Object.values(all[t] ?? {})[0];
      if (series) out.set(t, series);
    }
    return out;
  } catch {
    return null;
  }
}

/** Rows kept in the session copy; past this they stay in memory only. */
const MAX_SESSION_ROWS = 8000;


// ── MiniStat ──────────────────────────────────────────────────────────────────

function MiniStat({ label, value, valueClass }: { label: string; value: string; valueClass?: string }) {
  return (
    <div className="bg-card/30 border border-border/30 rounded px-2 py-1.5">
      <div className="text-[9px] uppercase tracking-wider text-muted-foreground">{label}</div>
      <div className={`text-[12px] font-mono font-semibold ${valueClass || "text-foreground"}`}>{value}</div>
    </div>
  );
}

// ── Avg/Hit cell pair ─────────────────────────────────────────────────────────

function AvgHitCells({ avg, hit }: { avg: number | null; hit: number | null }) {
  return (
    <>
      <td className={`px-2 py-1 text-right ${colorAvg(avg)}`}>{fmtAvg(avg)}</td>
      <td className={`px-2 py-1 text-right ${colorHit(hit)}`}>{fmtHit(hit)}</td>
    </>
  );
}

// ── SingleSignalAnalyzer (floating drill-down) ────────────────────────────────

async function drillPoints(ticker: string, priceOnly: boolean): Promise<Array<{ time: string; value: number }>> {
  if (priceOnly) return yahooScannerPoints(ticker);
  const data = await fetchOhlcSeries(ticker);
  return data.dates.map((d: string, i: number) => ({ time: d, value: data.closes[i] })).filter((p: { time: string; value: number }) => p.value > 0 && isFinite(p.value));
}

interface SingleSignalAnalyzerProps {
  ticker: string;
  initialPrices?: Array<{ time: string; value: number }>;
  asFloating?: boolean;
  onClose?: () => void;
  /** As-of replay: prices cut after this day (the scan's as-of). */
  asOf?: string;
  /** Not a workbook name: read Yahoo's own calendar. */
  priceOnly?: boolean;
  /** The run's metric (docs/metric-expansion-plan.md §3.11): signals on it, returns on price. Absent / "close" = price. */
  metric?: string;
  /** The run's bar size (weekly = completed weeks). */
  bars?: "daily" | "weekly";
}

function SingleSignalAnalyzer({ ticker, initialPrices, asFloating = false, onClose, asOf, priceOnly = false, metric, bars = "daily" }: SingleSignalAnalyzerProps) {
  const [activeSignal, setActiveSignal] = useState<SignalType>("price_z");
  const [prices, setPrices] = useState<Array<{ time: string; value: number }> | null>(null);
  const [signal, setSignal] = useState<number[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const mo = useMemo(() => scannerMetricOpts(metric), [metric]);

  useEffect(() => {
    let cancelled = false;
    setSignal(null);
    if (mo) {
      setPrices(null);
      if (priceOnly) { setErr(`No ${mo.metric} for ${ticker}: names outside the workbook have price only.`); return; }
      setLoading(true); setErr(null);
      loadScannerSignal(ticker, mo.metric, asOf).then((s) => {
        if (cancelled) return;
        if (!s.ok) { setErr(`${ticker}: ${s.reason}.`); setLoading(false); return; }
        setPrices(s.prices); setSignal(s.signal); setLoading(false);
      }).catch((e: Error) => { if (!cancelled) { setErr(String(e?.message ?? e)); setLoading(false); } });
      return () => { cancelled = true; };
    }
    if (initialPrices && initialPrices.length >= 250) { setPrices(cutScannerPricesAsOf(initialPrices, asOf)); return; }
    setLoading(true); setErr(null);
    drillPoints(ticker, priceOnly).then(all => {
      if (cancelled) return;
      setPrices(cutScannerPricesAsOf(all, asOf)); setLoading(false);
    }).catch((e: Error) => { if (!cancelled) { setErr(String(e?.message ?? e)); setLoading(false); } });
    return () => { cancelled = true; };
  }, [ticker, initialPrices, asOf, priceOnly, mo]);

  const result = useMemo(() => {
    if (!prices || prices.length < 250) return null;
    if (mo && (!signal || signal.length !== prices.length)) return null;
    try {
      return mo && signal
        ? analyzeTicker(prices, ticker, { signal, metric: mo.metric, highMeansCheap: mo.highMeansCheap }, bars)
        : analyzeTicker(prices, ticker, undefined, bars);
    } catch (e) { console.warn("[SingleSignalAnalyzer]", e); return null; }
  }, [prices, signal, ticker, mo, bars]);

  const panelClass = asFloating
    ? "fixed top-16 right-4 z-40 w-[640px] max-w-[95vw] max-h-[80vh] flex flex-col bg-card border border-border rounded-lg shadow-2xl overflow-hidden"
    : "w-full h-full flex flex-col border border-border/30 min-h-0 overflow-hidden";

  return (
    <div className={panelClass}>
      <div className="flex items-center gap-2 px-3 py-1.5 bg-card/80 border-b border-border/40 flex-shrink-0">
        <Zap className="w-3.5 h-3.5 text-amber-400" />
        <span className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">Predictive Signals — {ticker}</span>
        <div className="flex-1" />
        {asFloating && onClose && (
          <Button variant="ghost" size="sm" className="h-6 w-6 p-0" onClick={onClose} title="Close">
            <X className="w-3.5 h-3.5" />
          </Button>
        )}
      </div>
      <div className="flex-1 min-h-0 overflow-auto p-3 space-y-3 text-xs">
        {loading && <div className="flex items-center justify-center py-8 text-muted-foreground text-xs"><Loader2 className="w-4 h-4 mr-2 animate-spin" />Loading {ticker} {mo ? `price + ${mo.metric} history` : "price history"}…</div>}
        {err && <div className="text-rose-400 text-xs px-2 py-3 border border-rose-500/30 bg-rose-500/5 rounded">{err}</div>}
        {!loading && !err && !result && <div className="text-muted-foreground text-xs px-2 py-3">Need at least 250 trading days of {mo ? `${mo.metric} history (carried onto the price dates)` : "price history"} for {ticker}.</div>}
        {result && (
          <SignalAnalysisPanel result={result} activeSignal={activeSignal} setActiveSignal={setActiveSignal} mo={mo} />
        )}
      </div>
    </div>
  );
}

function SignalAnalysisPanel({ result, activeSignal, setActiveSignal, mo = null }: { result: SingleSignalResult; activeSignal: SignalType; setActiveSignal: (s: SignalType) => void; mo?: ScannerMetricOpts | null }) {
  const sLabel = (s: SignalType) => signalLabelOn(s, mo?.metric);
  const fmtLevel = (v: number | null | undefined) => (mo ? (v == null || !isFinite(v) ? "—" : v.toFixed(2)) : fmtPrice(v));
  const best = result.bestNow;
  const buckets = result.buckets[activeSignal];
  const curVal = result.currentSignals.find(s => s.signal === activeSignal)?.value;
  const activeBucketIdx = buckets.findIndex(b => curVal != null && curVal >= b.low && curVal < b.high);

  return (
    <>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-[11px]">
        <MiniStat label="Ticker" value={result.ticker} />
        <MiniStat label="Price" value={`$${result.currentPrice.toFixed(2)}`} />
        {mo && <MiniStat label={mo.metric} value={result.currentSignalLevel != null ? result.currentSignalLevel.toFixed(2) : "—"} />}
        <MiniStat label="Half-life" value={result.halfLifeDays ? `${result.halfLifeDays.toFixed(1)}d` : "—"} />
        <MiniStat label="Sample" value={`${result.n.toLocaleString()}d`} />
      </div>
      {best ? (
        <div className="rounded-md border border-amber-500/30 bg-amber-500/5 p-3 space-y-2">
          <div className="flex items-center gap-2 text-amber-300">
            <Zap className="w-3.5 h-3.5" />
            <span className="text-[11px] font-semibold uppercase tracking-wider">Best signal right now</span>
            <span className="text-[10px] text-muted-foreground ml-auto">quality {best.bucket.quality.toFixed(2)} · n={best.bucket.n}</span>
          </div>
          <div className="text-[12px] text-foreground/90 leading-snug">{best.bucket.label} on <span className="font-semibold">{sLabel(best.signal)}</span> ({signalValueFormat(best.signal, best.currentSignalValue)}){mo && (() => { const w = signalSideWord(mo, best.signal, best.currentSignalValue); return w ? <span className="text-muted-foreground"> · {mo.metric} {w}</span> : null; })()}</div>
          <div className="text-[11px] text-muted-foreground leading-snug">{best.rationale}</div>
          <div className="grid grid-cols-2 md:grid-cols-3 gap-2 mt-1 pt-2 border-t border-amber-500/20">
            <MiniStat label="20d expected" value={`${best.expectedMove20dPct >= 0 ? "+" : ""}${best.expectedMove20dPct.toFixed(2)}%`} valueClass={best.expectedMove20dPct < 0 ? "text-rose-400" : "text-emerald-400"} />
            <MiniStat label={`${result.ticker} target`} value={`$${best.expectedPrice20d.toFixed(2)}`} valueClass={best.expectedMove20dPct < 0 ? "text-rose-400" : "text-emerald-400"} />
            <MiniStat label="Current price" value={`$${result.currentPrice.toFixed(2)}`} />
          </div>
          <div className="text-[10px] text-muted-foreground dark:text-muted-foreground/85 pt-1 border-t border-amber-500/10">
            {best.direction === "short" ? `Setup: SHORT ${result.ticker} — price expected to fall toward $${best.expectedPrice20d.toFixed(2)}`
              : best.direction === "long" ? `Setup: LONG ${result.ticker} — price expected to rise toward $${best.expectedPrice20d.toFixed(2)}`
              : "No clear bias — bucket is statistically flat."}
          </div>
        </div>
      ) : (
        <div className="rounded-md border border-border/40 bg-card/30 p-3 text-[11px] text-muted-foreground">
          All four current signals sit in low-edge / neutral buckets.
        </div>
      )}
      {/* Signal tabs */}
      <div className="flex items-center gap-1 flex-wrap pt-1">
        {SIGNAL_TYPES_LIST.map(s => {
          const v = result.currentSignals.find(sg => sg.signal === s)?.value;
          return (
            <button key={s} onClick={() => setActiveSignal(s)} data-testid={`btn-single-signal-${s}`}
              className={`px-2 py-1 rounded text-[10px] font-medium border transition-colors ${activeSignal === s ? "bg-primary text-primary-foreground border-primary" : "bg-card/30 text-muted-foreground border-border/40 hover:border-border"}`}>
              {sLabel(s)}{v != null && <span className="ml-1.5 opacity-80">({signalValueFormat(s, v)})</span>}
            </button>
          );
        })}
      </div>
      {/* Bucket table */}
      <div className="overflow-x-auto border border-border/30 rounded">
        <table className="w-full text-[10px] font-mono">
          <thead className="bg-card/40 text-muted-foreground">
            <tr>
              <th className="text-left px-2 py-1.5 align-bottom"><ColHead col="bucket" hintId="col-scan-bucket-label" label="Bucket" hint={{ does: "A range of the signal; ▶ = the range today's reading is in." }} /></th>
              <th className="text-right px-2 py-1.5 align-bottom"><ColHead col="n" hintId="col-scan-bucket-n" align="right" label="Days in bucket" hint={{ does: "Past days whose signal reading fell in this range.", read: "Greyed under 20 (too few to use)." }} /></th>
              {HORIZON_LABELS.map(h => <th key={h.key} className="text-right px-2 py-1.5 align-bottom" colSpan={2}><ColHead col={`fwd_${h.key}`} hintId={`col-scan-bucket-${h.key}`} align="right" label={`Fwd ${h.label}: avg % · % reverted`}
                hint={mo
                  ? { does: `Average PRICE return over the next ${h.label} after days in this bucket, then the share of those days whose price moved the way ${mo.metric} returning${reversionDir(activeSignal)} implies: ${mo.highMeansCheap ? "up from high (cheap) buckets, down from low (rich) ones" : "down from high buckets, up from low ones"}. Days with exactly no change count on neither side.`, read: `Signal on ${mo.metric} · returns on price.` }
                  : { does: `Average return over the next ${h.label} after days in this bucket, then the share of those days whose return moved back${reversionDir(activeSignal)} (down from high buckets, up from low ones). Days with exactly no change count on neither side.` }} /></th>)}
              <th className="text-right px-2 py-1.5 align-bottom"><ColHead col="priceRange" hintId="col-scan-bucket-price" align="right" label={mo ? `${mo.metric} range` : "Price range"} hint={mo ? { does: `The ${mo.metric} levels this bucket maps to given today's mean, spread and 200-day average.`, read: "RSI buckets show — (RSI has no single level)." } : { does: "The $ prices this bucket maps to given today's mean and spread.", read: "RSI buckets show — (RSI has no single price)." }} /></th>
              <th className="text-right px-2 py-1.5 align-bottom"><ColHead col="quality" hintId="col-scan-bucket-quality" align="right" label="Quality" hint={QUALITY_HINT} /></th>
            </tr>
          </thead>
          <tbody>
            {buckets.map((b, i) => {
              const isActive = i === activeBucketIdx;
              return (
                <tr key={b.label} className={`border-t border-border/20 ${isActive ? "bg-amber-500/10" : ""}`} data-testid={`single-signal-bucket-${activeSignal}-${i}`}>
                  <td className="px-2 py-1 text-foreground/90">{isActive && <span className="text-amber-800 dark:text-amber-400 mr-1">▶</span>}{b.label}</td>
                  <td className={`px-2 py-1 text-right ${b.n < 20 ? "text-muted-foreground dark:text-muted-foreground/85" : "text-foreground/80"}`}>{b.n}</td>
                  {HORIZON_LABELS.map(h => <AvgHitCells key={h.key} avg={(b as any)[`avg_${h.key}`]} hit={(b as any)[`hit_${h.key}`]} />)}
                  <td className="px-2 py-1 text-right text-foreground/70">{fmtLevel(b.priceLevelLow)} – {fmtLevel(b.priceLevelHigh)}</td>
                  <td className={`px-2 py-1 text-right ${b.quality >= 1.5 ? "text-emerald-400 font-semibold" : b.quality >= 0.5 ? "text-emerald-400 dark:text-emerald-400/70" : b.quality <= -0.5 ? "text-rose-400 dark:text-rose-400/85" : "text-muted-foreground"}`}>{b.quality.toFixed(2)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="text-[9.5px] text-muted-foreground dark:text-muted-foreground/85 leading-snug px-1">
        {mo && <><span className="font-semibold">Signals on {mo.metric} · returns on price.</span>{" "}</>}
        <span className="font-semibold">avg</span> = mean forward % change in {result.ticker}{mo ? "'s price" : ""}.{" "}
        <span className="font-semibold">% reverted</span> = % of observations that moved back {reversionDir(activeSignal).trim()}.{" "}
        <span className="font-semibold">Quality</span> = quality score on the 20-day horizon.{" "}
        {mo
          ? <><span className="font-semibold">{mo.metric} range</span>{` = ${mo.metric} levels for this bucket given today's μ/σ (RSI buckets show "—").`}{" "}</>
          : <><span className="font-semibold">Price range</span>{` = $ levels for this bucket given today's μ/σ (RSI buckets show "—" since RSI doesn't translate to a single price).`}{" "}</>}
        Sample: {result.firstDate} → {result.lastDate}.
      </div>
    </>
  );
}

// ── PairSignalAnalyzer (floating drill-down) ──────────────────────────────────

function PairMiniStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="bg-card/30 border border-border/30 rounded px-2 py-1.5">
      <div className="text-[9px] uppercase tracking-wider text-muted-foreground">{label}</div>
      <div className="text-[12px] font-mono font-semibold text-foreground">{value}</div>
    </div>
  );
}

function PairSignalAnalyzer({ tickerA, tickerB, onClose, asOf, priceOnlyA = false, priceOnlyB = false }: { tickerA: string; tickerB: string; onClose: () => void; asOf?: string; priceOnlyA?: boolean; priceOnlyB?: boolean }) {
  const [pricesA, setPricesA] = useState<Array<{ time: string; value: number }> | null>(null);
  const [pricesB, setPricesB] = useState<Array<{ time: string; value: number }> | null>(null);

  useEffect(() => {
    Promise.all([drillPoints(tickerA, priceOnlyA), drillPoints(tickerB, priceOnlyB)]).then(([a, b]) => {
      setPricesA(cutScannerPricesAsOf(a, asOf));
      setPricesB(cutScannerPricesAsOf(b, asOf));
    });
  }, [tickerA, tickerB, asOf, priceOnlyA, priceOnlyB]);

  const result = useMemo(() => {
    if (!pricesA || !pricesB || pricesA.length < 200 || pricesB.length < 200) return null;
    return analyzePairSignals(pricesA, pricesB, tickerA, tickerB);
  }, [pricesA, pricesB, tickerA, tickerB]);

  return (
    <div className="fixed top-16 right-4 z-40 w-[640px] max-w-[95vw] max-h-[80vh] flex flex-col bg-card border border-border rounded-lg shadow-2xl overflow-hidden">
      <div className="flex items-center gap-2 px-3 py-1.5 bg-card/80 border-b border-border/40">
        <Zap className="w-3.5 h-3.5 text-amber-400" />
        <span className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">Pair signal — {tickerA}/{tickerB}</span>
        <div className="flex-1" />
        <Button variant="ghost" size="sm" className="h-6 w-6 p-0" onClick={onClose}>
          <X className="w-3.5 h-3.5" />
        </Button>
      </div>
      <div className="flex-1 min-h-0 overflow-auto p-3 space-y-3 text-xs">
        {!result && <div className="flex items-center text-muted-foreground"><Loader2 className="w-4 h-4 mr-2 animate-spin" /> Loading…</div>}
        {result && result.bestNow && (
          <div className="rounded-md border border-amber-500/30 bg-amber-500/5 p-3 space-y-2">
            <div className="text-amber-300 text-[11px] font-semibold uppercase tracking-wider flex items-center gap-2">
              <Zap className="w-3.5 h-3.5" />Best signal — quality {result.bestNow.bucket.quality.toFixed(2)} · n={result.bestNow.bucket.n}
            </div>
            <div className="text-[12px] text-foreground/90">
              {result.bestNow.bucket.label} on <span className="font-semibold">{pairSignalLabel(result.bestNow.signal)}</span> ({pairSignalValueFormat(result.bestNow.signal, result.bestNow.currentSignalValue)})
            </div>
            <div className="text-[11px] text-muted-foreground leading-snug">{result.bestNow.rationale}</div>
            <div className="grid grid-cols-2 gap-2 mt-1 pt-2 border-t border-amber-500/20">
              <PairMiniStat label="20d expected" value={`${result.bestNow.expectedMove20dPct >= 0 ? "+" : ""}${result.bestNow.expectedMove20dPct.toFixed(2)}%`} />
              <PairMiniStat label="Ratio target" value={result.bestNow.expectedRatio20d.toFixed(4)} />
              <PairMiniStat label={`${tickerA} target (${tickerB} flat)`} value={`$${result.bestNow.expectedAPrice20dIfBHolds.toFixed(2)}`} />
              <PairMiniStat label={`${tickerB} target (${tickerA} flat)`} value={`$${result.bestNow.expectedBPrice20dIfAHolds.toFixed(2)}`} />
            </div>
            <div className="text-[10px] text-muted-foreground dark:text-muted-foreground/85 pt-1">
              {(result.bestNow.direction as string) === "short_ratio" ? `Setup: short ${tickerA} / long ${tickerB} (sell the ratio)`
                : (result.bestNow.direction as string) === "long_ratio" ? `Setup: long ${tickerA} / short ${tickerB} (buy the ratio)`
                : "No clear bias."}
            </div>
          </div>
        )}
        {result && !result.bestNow && (
          <div className="text-[11px] text-muted-foreground">No high-quality bucket right now.</div>
        )}
      </div>
    </div>
  );
}

// ── Sort header helpers (shared shape) ────────────────────────────────────────

type SortState = { key: string; dir: -1 | 1 };

// Column catalog (docs/plain-english-headers-plan.md §E11): ONE header + hover
// definition per column, shared by the <th> and the filter labels. Keys are the
// persisted sort/filter keys and never change; only text does.
type ColText = { label: string; hint: Hint };
const QUALITY_HINT: Hint = { does: "Bucket quality on the 20-day horizon: |avg 20d move| × (% reverted 20d − 50) × log10(n + 1) ÷ 100.", read: "Bigger = a larger, more reliable move. Negative = the bucket tended to keep going rather than revert. Needs n ≥ 20." };
const SINGLE_COLS: Record<string, ColText> = {
  ticker: { label: "Ticker", hint: { does: "The name scanned. Click the ticker to open it in Charts; click the row for its signal breakdown." } },
  classification: { label: "Classification", hint: { does: "The name's workbook classification." } },
  currentPrice: { label: "Price", hint: { does: "Last close." } },
  bestSignal: { label: "Best signal", hint: { does: "The signal (price z, % from 200d MA, RSI(14) or percentile) whose current bucket has the highest |quality|; today's reading in brackets." } },
  bestBucketLabel: { label: "Bucket", hint: { does: "The range of that signal today's reading falls in." } },
  direction: { label: "Trade", hint: { does: "Long or short, from the sign of the bucket's average 20-day return (needs more than ±0.3%; otherwise —)." } },
  quality: { label: "Quality", hint: QUALITY_HINT },
  expectedMove20dPct: { label: "Expected 20d move %", hint: { does: "The bucket's average 20-day return: what happened on past days in this bucket." } },
  expectedPrice20d: { label: "20d target price", hint: { does: "Last close × (1 + expected 20d move)." } },
  hit20d: { label: "% worked (20d)", hint: { does: "Share of past days in the bucket whose 20-day return went the trade's way (up for long, down for short)." } },
  n: { label: "Sample days", hint: { does: "Past days in the best bucket.", read: "Under 20 the bucket is not used." } },
  halfLifeDays: { label: G.halfLifeDays, hint: { ...GH.halfLife("days"), does: "Estimated trading days for half of a gap from the mean to close, from an AR(1) fit on the 60-day z-score of log price." } },
};
/** Singles headers for a run on a metric (docs/metric-expansion-plan.md §3.11): the same labels,
 *  hovers that say the signal reads the metric and every return / target reads the price. Price
 *  (null) = SINGLE_COLS unchanged. */
function singleColsFor(mo: ScannerMetricOpts | null): Record<string, ColText> {
  if (!mo) return SINGLE_COLS;
  const m = mo.metric;
  const onPrice = `Signal on ${m} · returns on price.`;
  const sides = mo.highWord === "high" ? "high / low = above / below its usual range" : `${mo.highWord} / ${mo.lowWord} = above / below its usual range`;
  return {
    ...SINGLE_COLS,
    bestSignal: { label: SINGLE_COLS.bestSignal.label, hint: { does: `The signal on ${m} (z of its level, % from its 200-day average, RSI(14) or percentile) whose current bucket has the highest |quality|; today's reading in brackets.`, read: onPrice } },
    bestBucketLabel: { label: SINGLE_COLS.bestBucketLabel.label, hint: { does: `The range of that ${m} signal today's reading falls in, with which side of its usual range ${m} is on (${sides}).` } },
    direction: { label: SINGLE_COLS.direction.label, hint: { does: "Long or short the stock, from the sign of the bucket's average 20-day PRICE return (needs more than ±0.3%; otherwise —).", read: onPrice } },
    expectedMove20dPct: { label: SINGLE_COLS.expectedMove20dPct.label, hint: { does: `The bucket's average 20-day price return: what the stock did on past days when ${m} was in this bucket.`, read: onPrice } },
    expectedPrice20d: { label: SINGLE_COLS.expectedPrice20d.label, hint: { does: "Last close × (1 + expected 20d move).", read: onPrice } },
    hit20d: { label: SINGLE_COLS.hit20d.label, hint: { does: "Share of past days in the bucket whose 20-day price return went the trade's way (up for long, down for short).", read: onPrice } },
    halfLifeDays: { label: G.halfLifeDays, hint: { ...GH.halfLife("days"), does: `Estimated trading days for half of a gap from the mean to close, from an AR(1) fit on the 60-day z-score of ${m}.` } },
  };
}
const PAIR_COLS: Record<string, ColText> = {
  tickerA: { label: "Leg A", hint: { does: "First leg (numerator). Click it to open the pair in Pairs; click the row for the signal breakdown." } },
  tickerB: { label: "Leg B", hint: { does: "Second leg (denominator)." } },
  ratio: { label: "Ratio A ÷ B", hint: { does: "Latest price ratio of leg A to leg B." } },
  bestSignal: { label: "Best signal", hint: { does: "The ratio signal whose current bucket has the highest |quality|; today's reading in brackets." } },
  bestBucketLabel: { label: "Bucket", hint: { does: "The range of that signal today's ratio reading falls in." } },
  direction: { label: "Trade", hint: { does: "Long A / short B (buy the ratio) or short A / long B (sell the ratio), from the sign of the bucket's average 20-day ratio move." } },
  quality: { label: "Quality", hint: QUALITY_HINT },
  expectedMove20dPct: { label: "Expected ratio move 20d %", hint: { does: "The bucket's average 20-day change in the A ÷ B ratio." } },
  expectedRatio20d: { label: "20d target ratio", hint: { does: "Latest ratio × (1 + expected ratio move)." } },
  expectedAIfBFlat: { label: "A target if B flat", hint: { does: "Leg A's price that delivers the target ratio if leg B stays put." } },
  expectedBIfAFlat: { label: "B target if A flat", hint: { does: "Leg B's price that delivers the target ratio if leg A stays put." } },
  hit20d: { label: "% worked (20d)", hint: { does: "Share of past days in the bucket whose 20-day ratio move went the trade's way." } },
  n: { label: "Sample days", hint: { does: "Past days in the best bucket.", read: "Under 20 the bucket is not used." } },
};

function SortableHeader({ k, text, align = "left", sort, setSort, filter }: { k: string; text: ColText; align?: "left" | "right"; sort: SortState; setSort: (s: SortState) => void; filter?: React.ReactNode }) {
  const active = sort.key === k;
  return (
    <th className={`px-2 py-1.5 align-bottom ${align === "right" ? "text-right" : "text-left"}`}>
      <ColHead label={text.label} hint={text.hint} hintId={`col-scan-${k}`} col={k} align={align}
        active={active} dir={active && sort.dir === 1 ? "asc" : "desc"}
        onSort={() => setSort({ key: k, dir: active && sort.dir === -1 ? 1 : -1 })} filter={filter} />
    </th>
  );
}

// ── Column filters (displayed units: Exp 20d / Hit are already in %) ─────────

const dirLabel = (d: SingleResult["direction"]) => (d === "long" ? "LONG" : d === "short" ? "SHORT" : null);
/** Filter columns; a metric run labels the signal with its metric (`mo`, null = price). */
const singlesColumnsFor = (mo: ScannerMetricOpts | null): FilterColumn<SingleResult>[] => [
  { key: "ticker", type: "text", label: SINGLE_COLS.ticker.label, get: (r) => r.ticker },
  { key: "classification", type: "cat", label: SINGLE_COLS.classification.label, get: (r) => r.classification },
  { key: "currentPrice", type: "num", label: SINGLE_COLS.currentPrice.label, get: (r) => r.currentPrice },
  { key: "bestSignal", type: "cat", label: SINGLE_COLS.bestSignal.label, get: (r) => (r.bestSignal ? signalLabelOn(r.bestSignal as SignalType, mo?.metric) : null) },
  { key: "bestBucketLabel", type: "text", label: SINGLE_COLS.bestBucketLabel.label, get: (r) => r.bestBucketLabel },
  { key: "direction", type: "cat", label: SINGLE_COLS.direction.label, get: (r) => dirLabel(r.direction) },
  { key: "quality", type: "num", label: SINGLE_COLS.quality.label, get: (r) => (r.quality ? r.quality : null) },
  { key: "expectedMove20dPct", type: "num", label: SINGLE_COLS.expectedMove20dPct.label, get: (r) => r.expectedMove20dPct },
  { key: "expectedPrice20d", type: "num", label: SINGLE_COLS.expectedPrice20d.label, get: (r) => r.expectedPrice20d },
  { key: "hit20d", type: "num", label: SINGLE_COLS.hit20d.label, get: (r) => r.tradeHit20d ?? null },
  { key: "n", type: "num", label: SINGLE_COLS.n.label, get: (r) => (r.n ? r.n : null) },
  { key: "halfLifeDays", type: "num", label: SINGLE_COLS.halfLifeDays.label, get: (r) => (r.halfLifeDays ? r.halfLifeDays : null) },
];
const SINGLES_COLUMNS = singlesColumnsFor(null);
const PAIRS_COLUMNS: FilterColumn<PairResult>[] = [
  { key: "tickerA", type: "text", label: PAIR_COLS.tickerA.label, get: (r) => r.tickerA },
  { key: "tickerB", type: "text", label: PAIR_COLS.tickerB.label, get: (r) => r.tickerB },
  { key: "ratio", type: "num", label: PAIR_COLS.ratio.label, get: (r) => r.ratio },
  { key: "bestSignal", type: "cat", label: PAIR_COLS.bestSignal.label, get: (r) => (r.bestSignal ? pairSignalLabel(r.bestSignal) : null) },
  { key: "bestBucketLabel", type: "text", label: PAIR_COLS.bestBucketLabel.label, get: (r) => r.bestBucketLabel },
  { key: "direction", type: "cat", label: PAIR_COLS.direction.label, get: (r) => (r.direction === "long_ratio" ? "Long A / Short B" : r.direction === "short_ratio" ? "Short A / Long B" : null) },
  { key: "quality", type: "num", label: PAIR_COLS.quality.label, get: (r) => (r.quality ? r.quality : null) },
  { key: "expectedMove20dPct", type: "num", label: PAIR_COLS.expectedMove20dPct.label, get: (r) => r.expectedMove20dPct },
  { key: "expectedRatio20d", type: "num", label: PAIR_COLS.expectedRatio20d.label, get: (r) => r.expectedRatio20d },
  { key: "expectedAIfBFlat", type: "num", label: PAIR_COLS.expectedAIfBFlat.label, get: (r) => r.expectedAIfBFlat },
  { key: "expectedBIfAFlat", type: "num", label: PAIR_COLS.expectedBIfAFlat.label, get: (r) => r.expectedBIfAFlat },
  { key: "hit20d", type: "num", label: PAIR_COLS.hit20d.label, get: (r) => r.tradeHit20d ?? null },
  { key: "n", type: "num", label: PAIR_COLS.n.label, get: (r) => r.n },
];

/** The Worked column keeps the key `hit20d`, so saved sorts and filters still
 *  find it, but it reads `tradeHit20d`. */
const sortField = (key: string) => (key === "hit20d" ? "tradeHit20d" : key);

// ── SinglesTable ──────────────────────────────────────────────────────────────

function SinglesTable({ rows, baseRows, cf, sort, setSort, onDrill, w, mo = null }: { rows: SingleResult[]; baseRows: SingleResult[]; cf: ColumnFilters<SingleResult>; sort: SortState; setSort: (s: SortState) => void; onDrill: (ticker: string) => void; w: RowWindow; mo?: ScannerMetricOpts | null }) {
  const fb = (k: string) => <ColumnFilterButton cf={cf} columnKey={k} rows={baseRows} />;
  const SINGLE_COLS = singleColsFor(mo);
  return (
    <table className="w-full text-[10px] font-mono">
      <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card text-muted-foreground">
        <tr>
          <SortableHeader k="ticker" text={SINGLE_COLS.ticker} sort={sort} setSort={setSort} filter={fb("ticker")} />
          <SortableHeader k="classification" text={SINGLE_COLS.classification} sort={sort} setSort={setSort} filter={fb("classification")} />
          <SortableHeader k="currentPrice" text={SINGLE_COLS.currentPrice} align="right" sort={sort} setSort={setSort} filter={fb("currentPrice")} />
          <SortableHeader k="bestSignal" text={SINGLE_COLS.bestSignal} sort={sort} setSort={setSort} filter={fb("bestSignal")} />
          <SortableHeader k="bestBucketLabel" text={SINGLE_COLS.bestBucketLabel} sort={sort} setSort={setSort} filter={fb("bestBucketLabel")} />
          <SortableHeader k="direction" text={SINGLE_COLS.direction} sort={sort} setSort={setSort} filter={fb("direction")} />
          <SortableHeader k="quality" text={SINGLE_COLS.quality} align="right" sort={sort} setSort={setSort} filter={fb("quality")} />
          <SortableHeader k="expectedMove20dPct" text={SINGLE_COLS.expectedMove20dPct} align="right" sort={sort} setSort={setSort} filter={fb("expectedMove20dPct")} />
          <SortableHeader k="expectedPrice20d" text={SINGLE_COLS.expectedPrice20d} align="right" sort={sort} setSort={setSort} filter={fb("expectedPrice20d")} />
          <SortableHeader k="hit20d" text={SINGLE_COLS.hit20d} align="right" sort={sort} setSort={setSort} filter={fb("hit20d")} />
          <SortableHeader k="n" text={SINGLE_COLS.n} align="right" sort={sort} setSort={setSort} filter={fb("n")} />
          <SortableHeader k="halfLifeDays" text={SINGLE_COLS.halfLifeDays} align="right" sort={sort} setSort={setSort} filter={fb("halfLifeDays")} />
        </tr>
      </thead>
      <tbody>
        {baseRows.length === 0 && (
          <tr><td colSpan={12} className="px-2 py-4 text-center text-muted-foreground" data-testid="scanner-singles-empty">No results yet — pick a universe above and click Run scan.</td></tr>
        )}
        {rows.length === 0 && baseRows.length > 0 && (
          <tr><td colSpan={12} className="px-2 py-4 text-center text-muted-foreground">No rows match the column filters.</td></tr>
        )}
        <SpacerRow height={w.padTop} colSpan={12} />
        {rows.slice(w.start, w.end).map(t => (
          <tr key={t.ticker} className="border-t border-border/20 hover:bg-card/40 cursor-pointer" onClick={() => onDrill(t.ticker)} data-testid={`singles-row-${t.ticker}`}>
            <td className="px-2 py-1 font-semibold text-foreground">
              <button type="button" className="hover:text-primary hover:underline" title="Open in Charts" data-testid={`singles-chart-${t.ticker}`}
                onClick={(e) => { e.stopPropagation(); navigateToTicker(t.ticker.toUpperCase()); }}>{t.ticker}</button>
            </td>
            <td className="px-2 py-1 text-foreground/70 truncate max-w-[120px]" title={t.classification}>{t.classification}</td>
            <td className="px-2 py-1 text-right">${t.currentPrice.toFixed(2)}</td>
            <td className="px-2 py-1 text-foreground/80">
              {t.bestSignal ? signalLabelOn(t.bestSignal as SignalType, mo?.metric) : "—"}
              {t.bestSignalValue != null && t.bestSignal && <span className="ml-1 text-muted-foreground">({signalValueFormat(t.bestSignal as SignalType, t.bestSignalValue)})</span>}
            </td>
            {(() => { const side = signalSideWord(mo, t.bestSignal, t.bestSignalValue); const txt = side ? `${t.bestBucketLabel} (${side})` : t.bestBucketLabel; return <td className="px-2 py-1 text-foreground/70 truncate max-w-[140px]" title={txt}>{txt}</td>; })()}
            <td className="px-2 py-1">
              {t.direction === "long" ? <span className="text-emerald-400">LONG</span>
                : t.direction === "short" ? <span className="text-rose-400">SHORT</span>
                : <span className="text-muted-foreground">—</span>}
            </td>
            <td className={`px-2 py-1 text-right ${t.quality >= 1.5 ? "text-emerald-400 font-semibold" : t.quality >= 0.5 ? "text-emerald-400 dark:text-emerald-400/70" : t.quality <= -0.5 ? "text-rose-400 dark:text-rose-400/85" : "text-muted-foreground"}`}>{t.quality ? t.quality.toFixed(2) : "—"}</td>
            <td className={`px-2 py-1 text-right ${(t.expectedMove20dPct ?? 0) > 0 ? "text-emerald-400" : (t.expectedMove20dPct ?? 0) < 0 ? "text-rose-400" : ""}`}>{t.expectedMove20dPct != null ? `${t.expectedMove20dPct >= 0 ? "+" : ""}${t.expectedMove20dPct.toFixed(2)}%` : "—"}</td>
            <td className="px-2 py-1 text-right font-semibold">{t.expectedPrice20d != null ? `$${t.expectedPrice20d.toFixed(2)}` : "—"}</td>
            <td className={`px-2 py-1 text-right ${(t.tradeHit20d ?? 0) >= 65 ? "text-emerald-400 font-semibold" : t.tradeHit20d != null && t.tradeHit20d <= 35 ? "text-rose-400 font-semibold" : ""}`}>{t.tradeHit20d != null ? `${t.tradeHit20d.toFixed(0)}%` : "—"}</td>
            <td className="px-2 py-1 text-right text-muted-foreground">{t.n || "—"}</td>
            <td className="px-2 py-1 text-right text-muted-foreground">{t.halfLifeDays ? `${t.halfLifeDays.toFixed(0)}d` : "—"}</td>
          </tr>
        ))}
        <SpacerRow height={w.padBottom} colSpan={12} />
      </tbody>
    </table>
  );
}

// ── PairsTable ────────────────────────────────────────────────────────────────

function PairsTable({ rows, baseRows, cf, sort, setSort, onDrill, asOf, w }: { rows: PairResult[]; baseRows: PairResult[]; cf: ColumnFilters<PairResult>; sort: SortState; setSort: (s: SortState) => void; onDrill: (a: string, b: string) => void; asOf?: string; w: RowWindow }) {
  const fb = (k: string) => <ColumnFilterButton cf={cf} columnKey={k} rows={baseRows} />;
  return (
    <table className="w-full text-[10px] font-mono">
      <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card text-muted-foreground">
        <tr>
          <SortableHeader k="tickerA" text={PAIR_COLS.tickerA} sort={sort} setSort={setSort} filter={fb("tickerA")} />
          <SortableHeader k="tickerB" text={PAIR_COLS.tickerB} sort={sort} setSort={setSort} filter={fb("tickerB")} />
          <SortableHeader k="ratio" text={PAIR_COLS.ratio} align="right" sort={sort} setSort={setSort} filter={fb("ratio")} />
          <SortableHeader k="bestSignal" text={PAIR_COLS.bestSignal} sort={sort} setSort={setSort} filter={fb("bestSignal")} />
          <SortableHeader k="bestBucketLabel" text={PAIR_COLS.bestBucketLabel} sort={sort} setSort={setSort} filter={fb("bestBucketLabel")} />
          <SortableHeader k="direction" text={PAIR_COLS.direction} sort={sort} setSort={setSort} filter={fb("direction")} />
          <SortableHeader k="quality" text={PAIR_COLS.quality} align="right" sort={sort} setSort={setSort} filter={fb("quality")} />
          <SortableHeader k="expectedMove20dPct" text={PAIR_COLS.expectedMove20dPct} align="right" sort={sort} setSort={setSort} filter={fb("expectedMove20dPct")} />
          <SortableHeader k="expectedRatio20d" text={PAIR_COLS.expectedRatio20d} align="right" sort={sort} setSort={setSort} filter={fb("expectedRatio20d")} />
          <SortableHeader k="expectedAIfBFlat" text={PAIR_COLS.expectedAIfBFlat} align="right" sort={sort} setSort={setSort} filter={fb("expectedAIfBFlat")} />
          <SortableHeader k="expectedBIfAFlat" text={PAIR_COLS.expectedBIfAFlat} align="right" sort={sort} setSort={setSort} filter={fb("expectedBIfAFlat")} />
          <SortableHeader k="hit20d" text={PAIR_COLS.hit20d} align="right" sort={sort} setSort={setSort} filter={fb("hit20d")} />
          <SortableHeader k="n" text={PAIR_COLS.n} align="right" sort={sort} setSort={setSort} filter={fb("n")} />
        </tr>
      </thead>
      <tbody>
        {baseRows.length === 0 && (
          <tr><td colSpan={13} className="px-2 py-4 text-center text-muted-foreground" data-testid="scanner-pairs-empty">No results yet — pick a universe above and click Run scan.</td></tr>
        )}
        {rows.length === 0 && baseRows.length > 0 && (
          <tr><td colSpan={13} className="px-2 py-4 text-center text-muted-foreground">No rows match the column filters.</td></tr>
        )}
        <SpacerRow height={w.padTop} colSpan={13} />
        {rows.slice(w.start, w.end).map(t => (
          <tr key={`${t.tickerA}_${t.tickerB}`} className="border-t border-border/20 hover:bg-card/40 cursor-pointer" onClick={() => onDrill(t.tickerA, t.tickerB)} data-testid={`pairs-row-${t.tickerA}-${t.tickerB}`}>
            <td className="px-2 py-1 font-semibold text-foreground">
              <button type="button" className="hover:text-primary hover:underline" title="Open pair in Pairs" data-testid={`pairs-open-${t.tickerA}-${t.tickerB}`}
                onClick={(e) => { e.stopPropagation(); navigateToPairs(t.tickerA.toUpperCase(), t.tickerB.toUpperCase(), undefined, asOf ? { anchorDate: asOf } : undefined); }}>{t.tickerA}</button>
            </td>
            <td className="px-2 py-1 font-semibold text-foreground whitespace-nowrap">
              {t.tickerB}
              <OpenInChartsButton ticker={`${t.tickerA.toUpperCase()}/${t.tickerB.toUpperCase()}`} source="Scanner" className="ml-1.5"
                testId={`scanner-open-charts-${t.tickerA}/${t.tickerB}`} />
            </td>
            <td className="px-2 py-1 text-right text-foreground/70">{isFinite(t.ratio) ? t.ratio.toFixed(4) : "—"}</td>
            <td className="px-2 py-1 text-foreground/80">
              {t.bestSignal ? pairSignalLabel(t.bestSignal) : "—"}
              {t.bestSignalValue != null && t.bestSignal && <span className="ml-1 text-muted-foreground">({pairSignalValueFormat(t.bestSignal, t.bestSignalValue)})</span>}
            </td>
            <td className="px-2 py-1 text-foreground/70 truncate max-w-[120px]" title={t.bestBucketLabel}>{t.bestBucketLabel}</td>
            <td className="px-2 py-1 text-[10px]">
              {t.direction === "long_ratio" ? <span><span className="text-emerald-400">LONG</span> {t.tickerA} / <span className="text-rose-400">SHORT</span> {t.tickerB}</span>
                : t.direction === "short_ratio" ? <span><span className="text-rose-400">SHORT</span> {t.tickerA} / <span className="text-emerald-400">LONG</span> {t.tickerB}</span>
                : <span className="text-muted-foreground">—</span>}
            </td>
            <td className={`px-2 py-1 text-right ${t.quality >= 1.5 ? "text-emerald-400 font-semibold" : t.quality >= 0.5 ? "text-emerald-400 dark:text-emerald-400/70" : t.quality <= -0.5 ? "text-rose-400 dark:text-rose-400/85" : "text-muted-foreground"}`}>{t.quality ? t.quality.toFixed(2) : "—"}</td>
            <td className={`px-2 py-1 text-right ${(t.expectedMove20dPct ?? 0) > 0 ? "text-emerald-400" : (t.expectedMove20dPct ?? 0) < 0 ? "text-rose-400" : ""}`}>{t.expectedMove20dPct != null ? `${t.expectedMove20dPct >= 0 ? "+" : ""}${t.expectedMove20dPct.toFixed(2)}%` : "—"}</td>
            <td className="px-2 py-1 text-right">{t.expectedRatio20d != null ? t.expectedRatio20d.toFixed(4) : "—"}</td>
            <td className="px-2 py-1 text-right font-semibold">{t.expectedAIfBFlat != null ? `$${t.expectedAIfBFlat.toFixed(2)}` : "—"}</td>
            <td className="px-2 py-1 text-right font-semibold">{t.expectedBIfAFlat != null ? `$${t.expectedBIfAFlat.toFixed(2)}` : "—"}</td>
            <td className={`px-2 py-1 text-right ${(t.tradeHit20d ?? 0) >= 65 ? "text-emerald-400 font-semibold" : t.tradeHit20d != null && t.tradeHit20d <= 35 ? "text-rose-400 font-semibold" : ""}`}>{t.tradeHit20d != null ? `${t.tradeHit20d.toFixed(0)}%` : "—"}</td>
            <td className="px-2 py-1 text-right text-muted-foreground">{t.n}</td>
          </tr>
        ))}
        <SpacerRow height={w.padBottom} colSpan={13} />
      </tbody>
    </table>
  );
}

// ── Main Component ─────────────────────────────────────────────────────────────

export default function Scanner() {
  const { baskets } = useBaskets();
  const { data: allTickers } = useQuery<any[]>({ queryKey: ["tickers"], queryFn: fetchWorkbookTickers, staleTime: Infinity });

  const [universeMode, setUniverseMode] = useState<UniverseMode>("workbook");
  const [selectedBasket, setSelectedBasket] = useState("");
  // The Class column's level outside a group scope (and the level old saves filtered on).
  const [classField, setClassField] = useState("industry");
  const workbookRows = useMemo(() => (allTickers ?? []) as ScopeRow[], [allTickers]);
  const group = useGroupScope(workbookRows, "scanner");
  const universePin = useUniversePin();
  const [skipped, setSkipped] = useState<SkippedName[]>([]);
  const [scanMode, setScanMode] = useState<ScanMode>(SCANNER_DEFAULTS.scanMode);
  // Singles on daily or weekly bars (frequency plan F3 low); pairs + replay stay daily.
  const [scanBars, setScanBars] = useState<"daily" | "weekly">(SCANNER_DEFAULTS.scanBars);
  const effScanBars: "daily" | "weekly" = scanMode === "singles" ? scanBars : "daily";
  /** The bars the shown singles rows were scanned on (the drill-down follows them). */
  const [lastRunBars, setLastRunBars] = useState<"daily" | "weekly">("daily");
  const [scanning, setScanning] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0, currentTask: "" });
  const [singleResults, setSingleResults] = useState<SingleResult[]>([]);
  const [pairResults, setPairResults] = useState<PairResult[]>([]);
  const [error, setError] = useState<string | null>(null);
  const cancelRef = useRef(false);
  const [drillTicker, setDrillTicker] = useState<string | null>(null);
  const [drillPair, setDrillPair] = useState<{ a: string; b: string } | null>(null);
  const [singleSort, setSingleSort] = usePersistedSort<SortState>("scanner-single", { key: "quality", dir: -1 });
  const [pairSort, setPairSort] = usePersistedSort<SortState>("scanner-pair", { key: "quality", dir: -1 });
  const [minN, setMinN] = useState(SCANNER_DEFAULTS.minN);
  // What a pair alert needs to fire. Only alerts use it; the table isn't filtered.
  const [pairRule, setPairRule] = useState(SCANNER_PAIR_ALERT);
  // Replay: singles have no alert rule, so they get their own. Rows stay in
  // memory only (see lib/runResultsState: never big results in persisted state).
  const [singleRule, setSingleRule] = useState(SCANNER_PAIR_ALERT);
  const [replayStepSingles, setReplayStepSingles] = useState(REPLAY_STEPS[0].bars);
  const [replayStepPairs, setReplayStepPairs] = useState(REPLAY_STEPS[1].bars);
  const [replay, setReplay] = useState<ReplayRun | null>(null);
  const [replayRunning, setReplayRunning] = useState(false);
  const [replayProgress, setReplayProgress] = useState({ done: 0, total: 0, label: "" });
  const [replayError, setReplayError] = useState<string | null>(null);
  const replayCancelRef = useRef(false);
  const [filterQuery, setFilterQuery] = useState("");
  const [hideSmall, setHideSmall] = useState(false);
  // "As of": scan the closes up to this date (what the scan ranked that day);
  // the drill panels and the Pairs hand-off follow the last run's date.
  const [asOf, setAsOf] = useState("");
  const [lastRunAsOf, setLastRunAsOf] = useState("");
  // Signal on a metric (docs/metric-expansion-plan.md §3.11): "close" = price, the old scan.
  // `resultMetric` is the metric the rows on screen came from (labels read it, never `metric`);
  // `runTag` drops a stale run's rows after a metric switch.
  const [metric, setMetric] = useState("close");
  const [resultMetric, setResultMetric] = useState("close");
  const [metricGate, setMetricGate] = useState<GateResult | null>(null);
  const runTag = useRef(0);
  const resultMo = useMemo(() => scannerMetricOpts(resultMetric), [resultMetric]);
  const singlesColumns = useMemo(() => (resultMo ? singlesColumnsFor(resultMo) : SINGLES_COLUMNS), [resultMo]);
  const singlesCf = useColumnFilters(singlesColumns, { persistKey: "scanner-singles" });
  const pairsCf = useColumnFilters(PAIRS_COLUMNS, { persistKey: "scanner-pairs" });

  // ── Persistence: scan results survive unmount / refresh / navigation.
  // A scan in flight at save time is NOT persisted (its results land on the
  // unmounted component and are lost anyway) — the restore then reads as
  // "no scan run yet", exactly like a fresh mount. scanMode rides along so a
  // restored pairs scan re-opens on the Pairs table it was produced for.
  const serializeState = useCallback(
    () => ({
      scanMode,
      progress: scanning ? { done: 0, total: 0, currentTask: "" } : progress,
      singleResults: scanning ? [] : sessionRows(singleResults, MAX_SESSION_ROWS),
      pairResults: scanning ? [] : sessionRows(pairResults, MAX_SESSION_ROWS),
      skipped: scanning ? [] : skipped,
      lastRunAsOf: scanning ? "" : lastRunAsOf,
      ...(!scanning && !isPriceMetric(resultMetric) ? { resultMetric } : {}),
    }),
    [scanMode, scanning, progress, singleResults, pairResults, skipped, lastRunAsOf, resultMetric],
  );
  const hydrateState = useCallback((state: any) => {
    if (!state || typeof state !== "object") return;
    if (state.scanMode === "singles" || state.scanMode === "pairs") setScanMode(state.scanMode);
    if (typeof state.lastRunAsOf === "string") setLastRunAsOf(state.lastRunAsOf);
    setResultMetric(normalizeMetricParam(state.resultMetric));
    const p = state.progress;
    if (p && typeof p === "object" && Number.isFinite(p.done) && Number.isFinite(p.total)) {
      setProgress({ done: p.done, total: p.total, currentTask: typeof p.currentTask === "string" ? p.currentTask : "" });
    }
    if (Array.isArray(state.skipped)) setSkipped(state.skipped);
    if (Array.isArray(state.singleResults)) {
      setSingleResults(state.singleResults.filter((r: any) => r && typeof r.ticker === "string"));
    }
    if (Array.isArray(state.pairResults)) {
      // `ratio` is NaN for insufficient-overlap rows; JSON turns NaN into null
      // and the table's global isFinite(null) is true → restore it as NaN.
      setPairResults(
        state.pairResults
          .filter((r: any) => r && typeof r.tickerA === "string" && typeof r.tickerB === "string")
          .map((r: any) => ({ ...r, ratio: typeof r.ratio === "number" ? r.ratio : NaN })),
      );
    }
  }, []);
  useWorkspaceState("scanner", serializeState, hydrateState, { resultFields: ["singleResults", "pairResults"] });

  // Saved-workspace snapshot: settings only (scan results can be large).
  const serializeWorkspace = useCallback(() => ({
    universeMode, selectedBasket, classField, groupScope: group.serialize(), scanMode, singleSort, pairSort,
    minN, pairRule, singleRule, replayStepSingles, replayStepPairs, filterQuery, hideSmall, asOf,
    ...(scanBars === "weekly" ? { scanBars } : {}),
    colFiltersSingles: singlesCf.filters, colFiltersPairs: pairsCf.filters,
    universePin: universePin.serialize(),
    ...(isPriceMetric(metric) ? {} : { metric }),
  }), [universeMode, selectedBasket, classField, group.serialize, scanMode, singleSort, pairSort, minN, pairRule, singleRule, replayStepSingles, replayStepPairs, filterQuery, hideSmall, asOf, scanBars, singlesCf.filters, pairsCf.filters, universePin.serialize, metric]);
  /** Saved scope, or the single level + value saved before the group scope. */
  const restoreGroup = useCallback((c: any) => {
    if (c?.groupScope) group.hydrate(c.groupScope);
    else if (typeof c?.classValue === "string" && c.classValue) {
      group.hydrate({ source: "workbook", filters: { [typeof c.classField === "string" ? c.classField : "industry"]: [c.classValue] } });
    }
  }, [group.hydrate]);
  const restoreWorkspace = useCallback((c: any) => {
    if (!c || typeof c !== "object") return;
    if (c.universeMode === "workbook" || c.universeMode === "basket" || c.universeMode === "classification") setUniverseMode(c.universeMode);
    if (typeof c.selectedBasket === "string") setSelectedBasket(c.selectedBasket);
    if (typeof c.classField === "string" && c.classField) setClassField(c.classField);
    restoreGroup(c);
    if (c.scanMode === "singles" || c.scanMode === "pairs") setScanMode(c.scanMode);
    setScanBars(c.scanBars === "weekly" ? "weekly" : "daily");
    if (c.singleSort && typeof c.singleSort.key === "string" && (c.singleSort.dir === 1 || c.singleSort.dir === -1)) setSingleSort(c.singleSort);
    if (c.pairSort && typeof c.pairSort.key === "string" && (c.pairSort.dir === 1 || c.pairSort.dir === -1)) setPairSort(c.pairSort);
    if (Number.isFinite(c.minN)) setMinN(c.minN);
    if (c.pairRule) setPairRule({ ...SCANNER_PAIR_ALERT, ...c.pairRule });
    if (typeof c.filterQuery === "string") setFilterQuery(c.filterQuery);
    if (typeof c.hideSmall === "boolean") setHideSmall(c.hideSmall);
    if (typeof c.asOf === "string") setAsOf(c.asOf);
    if (c.singleRule && typeof c.singleRule === "object") setSingleRule({ ...SCANNER_PAIR_ALERT, ...c.singleRule });
    if (REPLAY_STEPS.some((x) => x.bars === c.replayStepSingles)) setReplayStepSingles(c.replayStepSingles);
    if (REPLAY_STEPS.some((x) => x.bars === c.replayStepPairs)) setReplayStepPairs(c.replayStepPairs);
    if (c.colFiltersSingles !== undefined) singlesCf.setAll(c.colFiltersSingles);
    if (c.colFiltersPairs !== undefined) pairsCf.setAll(c.colFiltersPairs);
    if ("universePin" in c) universePin.hydrate(c.universePin);
    setMetric(normalizeMetricParam(c.metric)); // absent = price
  }, [singlesCf.setAll, pairsCf.setAll, restoreGroup, universePin.hydrate]);
  useWorkspaceTab("scanner", serializeWorkspace, restoreWorkspace);

  // A group run needs a choice: without one this would be the whole source.
  const groupPicked = hasScopeFilters(group.selection) || group.manual.size > 0;

  // Universe under the live definition (workbook / basket / group).
  const liveTickers = useMemo<string[]>(() => {
    if (!allTickers) return [];
    if (universeMode === "basket") {
      const b = baskets.find(b => b.id === selectedBasket);
      return b ? b.tickers : [];
    }
    if (universeMode === "classification") {
      return groupPicked ? group.members.map(scopeSymbol) : [];
    }
    return allTickers.map((t: any) => t.ticker);
  }, [allTickers, universeMode, selectedBasket, baskets, groupPicked, group.members]);
  // Broadest pool: workbook + group source + every basket's names (so names that
  // have since left a basket / group come back under a template's exact list).
  const poolTickers = useMemo<string[]>(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    const add = (t: string | null | undefined) => { if (t && !seen.has(t.toUpperCase())) { seen.add(t.toUpperCase()); out.push(t); } };
    for (const t of (allTickers ?? []) as any[]) add(t.ticker);
    for (const r of group.pool) add(scopeSymbol(r));
    for (const b of baskets) for (const t of b.tickers) add(t);
    return out;
  }, [allTickers, group.pool, baskets]);
  // Active universe: a template's exact saved list replaces the live definition (lib/universePin).
  const activeTickers = useMemo<string[]>(
    () => (universePin.exact ? universePin.pick(poolTickers, (t) => t) : liveTickers),
    [universePin.exact, universePin.pick, poolTickers, liveTickers],
  );

  const pairCount = scanMode === "singles" ? activeTickers.length : Math.max(0, activeTickers.length * (activeTickers.length - 1) / 2);

  // Class column: the finest level the group filters on, else the saved level.
  const classMap = useMemo(() => {
    const m = new Map<string, string>();
    if (universeMode === "classification") {
      const level = [...ALL_CLASS_KEYS].reverse().find((k) => group.filters[k]?.size) ?? classField;
      for (const r of group.members) m.set(scopeSymbol(r), r[level] || "—");
    } else if (allTickers) {
      for (const t of allTickers as any[]) m.set(t.ticker, t[classField] || "—");
    }
    return m;
  }, [allTickers, classField, universeMode, group.filters, group.members]);

  // Group names with no workbook record load on their own calendar.
  const priceOnly = useMemo(() => {
    const s = new Set<string>();
    if (universePin.exact) { for (const r of group.pool) if (!r.inWorkbook) s.add(scopeSymbol(r)); }
    else if (universeMode === "classification") for (const r of group.members) if (!r.inWorkbook) s.add(scopeSymbol(r));
    return s;
  }, [universeMode, group.members, group.pool, universePin.exact]);

  async function runScan() {
    if (activeTickers.length < 2 && scanMode === "pairs") { setError("Need at least 2 tickers in the universe to scan pairs."); return; }
    if (activeTickers.length === 0) { setError("Universe is empty — pick a basket / classification with tickers."); return; }
    cancelRef.current = false;
    const singles = scanMode === "singles";
    // Signal on a metric: singles only (pairs scan the price ratio). Tagged so a run that a
    // metric switch made stale never lands its rows.
    const mo = singles ? scannerMetricOpts(metric) : null;
    const tag = ++runTag.current;
    const live = () => tag === runTag.current;
    setScanning(true); setError(null); setSingleResults([]); setPairResults([]); setSkipped([]);
    setLastRunAsOf(asOf);
    setLastRunBars(effScanBars);
    setResultMetric(mo ? mo.metric : "close");
    setMetricGate(null);
    let gateShown = false;
    const total = activeTickers.length;
    setProgress({ done: 0, total, currentTask: mo ? `Loading prices + ${mo.metric}…` : "Loading prices…" });
    const LANES = 8;
    // Slots keep input order. Singles analyze as they load, so a big group never
    // holds every series; pairs need them all at once.
    const priceSlots: Array<Array<{ time: string; value: number }> | undefined> = new Array(total);
    const rowSlots: Array<SingleResult | undefined> = new Array(total);
    const missed: SkippedName[] = [];
    let done = 0;
    // One batch request for the metric across the whole universe (per-name loads took minutes).
    const metricBatch = mo ? await batchMetricFor(activeTickers.filter((t) => !priceOnly.has(t)), mo.metric) : null;
    if (!live()) return;
    await forEachBounded(activeTickers, async (ticker, i) => {
      if (!live()) return;
      if (mo) {
        // Names outside the workbook have price only, so they have no metric to read.
        try {
          if (priceOnly.has(ticker)) missed.push({ ticker, reason: `no ${mo.metric} (outside the workbook)` });
          else {
            const s = await loadScannerSignal(ticker, mo.metric, asOf || undefined, metricBatch?.get(ticker));
            if (s.gate && !gateShown && live()) { gateShown = true; setMetricGate(s.gate); }
            if (!s.ok) missed.push({ ticker, reason: s.reason });
            else rowSlots[i] = scannerSingleRow(ticker, classMap.get(ticker) || "—", s.prices, { signal: s.signal, metric: mo.metric, highMeansCheap: mo.highMeansCheap }, effScanBars);
          }
        } catch (e) {
          console.warn(`[Scanner] fetch failed for ${ticker}:`, e);
          missed.push({ ticker, reason: "fetch failed" });
        }
        const d = ++done;
        if (live()) setProgress(prev => ({ ...prev, done: d, currentTask: `Loading ${mo.metric} (${d}/${total}): ${ticker}` }));
        if (done % 5 === 0) await new Promise(r => setTimeout(r, 0));
        return;
      }
      try {
        const pts = priceOnly.has(ticker) ? await loadYahooScannerPrices(ticker, asOf || undefined) : await loadScannerPrices(ticker, asOf || undefined);
        if (!pts) missed.push({ ticker, reason: "no prices, or under 250 bars" });
        else if (singles) rowSlots[i] = scannerSingleRow(ticker, classMap.get(ticker) || "—", pts, undefined, effScanBars);
        else priceSlots[i] = pts;
      } catch (e) {
        console.warn(`[Scanner] fetch failed for ${ticker}:`, e);
        missed.push({ ticker, reason: "fetch failed" });
      }
      const d = ++done;
      setProgress(prev => ({ ...prev, done: d, currentTask: `Loading prices (${d}/${total}): ${ticker}` }));
      if (singles && done % 5 === 0) await new Promise(r => setTimeout(r, 0));
    }, { lanes: LANES, isCancelled: () => cancelRef.current || !live() });
    if (!live()) return;
    setSkipped(missed);
    if (singles) {
      setSingleResults(rowSlots.filter((r): r is SingleResult => !!r));
    } else if (!cancelRef.current) {
      const tickers: string[] = [];
      const prices: Array<Array<{ time: string; value: number }>> = [];
      activeTickers.forEach((t, i) => { const p = priceSlots[i]; if (p) { tickers.push(t); prices.push(p); } });
      setProgress({ done: 0, total: (tickers.length * (tickers.length - 1)) / 2, currentTask: "Analyzing pairs…" });
      setPairResults(await runScannerPairs({
        tickers, prices,
        classes: tickers.map((t) => classMap.get(t) || "—"),
        onProgress: (d, t, label) => setProgress({ done: d, total: t, currentTask: label }),
        isCancelled: () => cancelRef.current,
      }));
    }
    setScanning(false); setProgress(prev => ({ ...prev, currentTask: asOf ? `Done — as of ${asOf}.` : "Done." }));
  }

  function cancelScan() { cancelRef.current = true; }

  /** The metric control: a switch drops any in-flight scan / replay and clears the rows, so price
   *  rows never sit under metric labels (or the reverse). */
  function changeMetric(next: string) {
    const m = normalizeMetricParam(next);
    if (m === metric) return;
    runTag.current++;
    cancelRef.current = true;
    replayCancelRef.current = true;
    setMetric(m);
    setScanning(false);
    setSingleResults([]); setSkipped([]); setMetricGate(null);
    setProgress({ done: 0, total: 0, currentTask: "" });
    setResultMetric(m);
    setReplay(null);
  }

  const replayStep = scanMode === "singles" ? replayStepSingles : replayStepPairs;
  // A metric run (singles) keys on its metric too, so a switch marks the replay stale; price keys are unchanged.
  const replayMetric = scanMode === "singles" && !isPriceMetric(metric) ? metric : "";
  const replayKey = useMemo(() => [scanMode, asOf, replayStep, activeTickers.join(","), ...(replayMetric ? [`metric=${replayMetric}`] : [])].join("|"), [scanMode, asOf, replayStep, activeTickers, replayMetric]);
  /** About 15 years of dates after warmup; the real count depends on the group. */
  const replayChecks = Math.round((3700 / replayStep) * pairCount);

  async function runReplay() {
    const singles = scanMode === "singles";
    const need = singles ? REPLAY_MIN_SINGLES : 2;
    if (activeTickers.length < need) { setReplayError(`Replay needs at least ${need} names.`); return; }
    const key = replayKey, mode = scanMode, step = replayStep;
    const mo = singles ? scannerMetricOpts(metric) : null;
    replayCancelRef.current = false;
    setReplayRunning(true); setReplayError(null); setReplay(null);
    setReplayProgress({ done: 0, total: activeTickers.length, label: mo ? `Loading prices + ${mo.metric}…` : "Loading prices…" });
    try {
      const slots: Array<Array<{ time: string; value: number }> | null> = new Array(activeTickers.length).fill(null);
      const sigSlots: Array<number[] | null> = new Array(activeTickers.length).fill(null);
      let loaded = 0;
      const metricBatch = mo ? await batchMetricFor(activeTickers.filter((t) => !priceOnly.has(t)), mo.metric) : null;
      await forEachBounded(activeTickers, async (ticker, i) => {
        try {
          if (mo) {
            if (!priceOnly.has(ticker)) {
              const s = await loadScannerSignal(ticker, mo.metric, asOf || undefined, metricBatch?.get(ticker));
              if (s.ok) { slots[i] = s.prices; sigSlots[i] = s.signal; }
            }
          } else slots[i] = priceOnly.has(ticker) ? await loadYahooScannerPrices(ticker, asOf || undefined) : await loadScannerPrices(ticker, asOf || undefined);
        } catch (e) {
          console.warn(`[Scanner replay] fetch failed for ${ticker}:`, e);
        }
        setReplayProgress({ done: ++loaded, total: activeTickers.length, label: "Loading prices…" });
      }, { lanes: 8, isCancelled: () => replayCancelRef.current });
      if (replayCancelRef.current) return;
      const names: string[] = [];
      const series: Array<Array<{ time: string; value: number }>> = [];
      const signals: number[][] = [];
      activeTickers.forEach((t, i) => { const p = slots[i]; if (p) { names.push(t); series.push(p); if (mo) signals.push(sigSlots[i]!); } });
      const days = await runScannerReplay({
        mode, names, series, step,
        ...(mo ? { signals: { metric: mo.metric, highMeansCheap: mo.highMeansCheap, signals } } : {}),
        onProgress: (done, total, date) => setReplayProgress({ done, total, label: `dates, last ${date}` }),
        isCancelled: () => replayCancelRef.current,
      });
      if (days) setReplay({ key, mode, days, names: names.length, missed: activeTickers.length - names.length });
    } catch (e: any) {
      setReplayError(e?.message ?? "Replay failed.");
    } finally {
      setReplayRunning(false);
    }
  }

  // Sorted results
  const baseSingles = useMemo(() => {
    let rows = singleResults.filter(r => scannerRowShown(r, hideSmall, minN));
    if (filterQuery) { const q = filterQuery.toUpperCase(); rows = rows.filter(r => r.ticker.includes(q) || r.classification.toUpperCase().includes(q)); }
    return rows;
  }, [singleResults, minN, filterQuery, hideSmall]);
  const sortedSingles = useMemo(() => {
    const rows = [...singlesCf.apply(baseSingles)];
    const d = singleSort.dir;
    return rows.sort((a, b) => {
      const va = (a as any)[sortField(singleSort.key)], vb = (b as any)[sortField(singleSort.key)];
      if (va == null && vb == null) return 0; if (va == null) return 1; if (vb == null) return -1;
      return typeof va === "string" ? d * va.localeCompare(vb) : d * (va - vb);
    });
  }, [baseSingles, singlesCf.apply, singleSort]);

  const basePairs = useMemo(() => {
    let rows = pairResults.filter(r => scannerRowShown(r, hideSmall, minN));
    if (filterQuery) { const q = filterQuery.toUpperCase(); rows = rows.filter(r => r.tickerA.includes(q) || r.tickerB.includes(q) || r.classA.toUpperCase().includes(q) || r.classB.toUpperCase().includes(q)); }
    return rows;
  }, [pairResults, minN, filterQuery, hideSmall]);
  const sortedPairs = useMemo(() => {
    const rows = [...pairsCf.apply(basePairs)];
    const d = pairSort.dir;
    return rows.sort((a, b) => {
      const va = (a as any)[sortField(pairSort.key)], vb = (b as any)[sortField(pairSort.key)];
      if (va == null && vb == null) return 0; if (va == null) return 1; if (vb == null) return -1;
      return typeof va === "string" ? d * va.localeCompare(vb) : d * (va - vb);
    });
  }, [basePairs, pairsCf.apply, pairSort]);

  return (
    <div className="flex flex-col h-full overflow-hidden">
      {/* Header controls */}
      <div className="flex flex-col gap-2 p-3 border-b border-border bg-card/30 flex-shrink-0">
        <div className="flex items-center gap-2 flex-wrap">
          <Zap className="w-4 h-4 text-amber-400" />
          <span className="text-sm font-semibold">Reversion Scanner</span>
          <span className="text-[10px] text-muted-foreground">Ranks the workbook by how each signal's buckets did in the past, pairs and singles. History only: replayed from 2013 on today's names, these rankings and labels showed no edge over the next 20 days.</span>
          <PagePresets
            storageKey="reit-viz:scanner:presets"
            label="Templates"
            testIdPrefix="scanner-presets"
            capture={serializeWorkspace}
            apply={(c) => {
              if (c?.universeMode === "workbook" || c?.universeMode === "basket" || c?.universeMode === "classification") setUniverseMode(c.universeMode);
              if (typeof c?.selectedBasket === "string") setSelectedBasket(c.selectedBasket);
              if (typeof c?.classField === "string" && c.classField) setClassField(c.classField);
              restoreGroup(c);
              if (c?.scanMode === "singles" || c?.scanMode === "pairs") setScanMode(c.scanMode);
              // The bars and the pair alert's rule are part of what a template or a saved screen ran on (a save
              // writes scanBars only when weekly: absent is daily). Until 2026-12-26 neither was restored here.
              setScanBars(c?.scanBars === "weekly" ? "weekly" : "daily");
              if (c?.pairRule) setPairRule({ ...SCANNER_PAIR_ALERT, ...c.pairRule });
              if (c?.singleSort && typeof c.singleSort.key === "string") setSingleSort(c.singleSort);
              if (c?.pairSort && typeof c.pairSort.key === "string") setPairSort(c.pairSort);
              if (Number.isFinite(c?.minN)) setMinN(c.minN);
              if (typeof c?.filterQuery === "string") setFilterQuery(c.filterQuery);
              if (typeof c?.hideSmall === "boolean") setHideSmall(c.hideSmall);
              if (typeof c?.asOf === "string") setAsOf(c.asOf);
              if (c?.colFiltersSingles !== undefined) singlesCf.setAll(c.colFiltersSingles);
              if (c?.colFiltersPairs !== undefined) pairsCf.setAll(c.colFiltersPairs);
              setMetric(normalizeMetricParam(c?.metric)); // absent = price
            }}
            universe={() => activeTickers}
            pin={universePin}
          />
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {/* Singles / Pairs tabs */}
          <Tabs value={scanMode} onValueChange={v => { if (!scanning) setScanMode(v as ScanMode); }} className="inline-flex">
            <TabsList className="h-7">
              <TabsTrigger value="singles" disabled={scanning} className="text-[11px] px-3">Singles</TabsTrigger>
              <TabsTrigger value="pairs" disabled={scanning} className="text-[11px] px-3">Pairs</TabsTrigger>
            </TabsList>
          </Tabs>
          <div className={`flex rounded border border-border overflow-hidden h-7 ${scanMode !== "singles" ? "opacity-40" : ""}`}
            title={scanMode !== "singles" ? "Pairs scan on daily bars." : "Bars: daily, or completed weeks — z over 12 weeks, the 40-week average, RSI(14) of weekly bars, forward 1 / 2 / 4 / 12 weeks (= the 5d / 10d / 20d / 60d columns). Replay stays daily."}>
            {(["daily", "weekly"] as const).map((b) => (
              <button key={b} type="button" disabled={scanning || scanMode !== "singles"} onClick={() => setScanBars(b)} data-testid={`scanner-bars-${b}`}
                className={`px-2 text-[11px] ${effScanBars === b ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent"}`}>{b === "daily" ? "D" : "W"}</button>
            ))}
          </div>
          <div className="h-5 w-px bg-border mx-1" />
          <Database className="w-3.5 h-3.5 text-muted-foreground" />
          {/* Universe source */}
          <Select value={universeMode} onValueChange={v => setUniverseMode(v as UniverseMode)}>
            <SelectTrigger className="h-7 w-36 text-[11px]"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="workbook" className="text-[11px]">Entire workbook</SelectItem>
              <SelectItem value="basket" className="text-[11px]">Basket…</SelectItem>
              <SelectItem value="classification" className="text-[11px]">Classification…</SelectItem>
            </SelectContent>
          </Select>
          {universeMode === "basket" && (
            <Select value={selectedBasket} onValueChange={setSelectedBasket}>
              <SelectTrigger className="h-7 w-40 text-[11px]"><SelectValue placeholder="Pick basket" /></SelectTrigger>
              <SelectContent>
                {listedBaskets(baskets, selectedBasket).map(b => <SelectItem key={b.id} value={b.id} className="text-[11px]">{b.name} ({b.tickers.length})</SelectItem>)}
                {baskets.length === 0 && <div className="text-[11px] text-muted-foreground px-2 py-2">No baskets saved yet</div>}
              </SelectContent>
            </Select>
          )}
          <span className="text-[10px] text-muted-foreground">
            Universe: <span className={`font-mono ${activeTickers.length === 0 ? "text-rose-400" : "text-foreground"}`}>{activeTickers.length}</span> tickers
            {scanMode === "pairs" && <> · <span className="font-mono text-foreground">{pairCount.toLocaleString()}</span> pairs</>}
            {activeTickers.length === 0 && <span className="ml-2 text-rose-400">{universeMode === "basket" ? "— pick a basket above" : universeMode === "classification" ? "— pick a group below" : "— workbook is empty"}</span>}
            {scanMode === "pairs" && activeTickers.length === 1 && <span className="ml-2 text-amber-400">— need 2+ tickers for pairs</span>}
          </span>
          {universePin.state && (
            <UniversePinBanner pin={universePin} liveTickers={liveTickers} available={poolTickers} testIdPrefix="scanner-pin" className="basis-full" />
          )}
          <label className="flex items-center gap-1 text-[10px] text-muted-foreground ml-1" title="As of: every close series is cut after this date before the signals and buckets are computed, so the scan ranks what it would have that day (drill-downs and the Pairs hand-off follow). Empty = latest. Nightly alerts can't take it.">
            As of
            <DateInput className="h-6 w-28 text-[11px] px-1" value={asOf} onChange={(v) => setAsOf(v || "")} data-testid="scanner-asof" />
            {asOf && (<button type="button" className="hover:text-foreground" onClick={() => setAsOf("")} title="Back to latest" data-testid="scanner-asof-clear">Latest</button>)}
          </label>
          <div className="flex items-center gap-1 text-[10px] text-muted-foreground" data-testid="scanner-metric-wrap">
            <Hinted id="scanner-metric" span><span>Signal on</span></Hinted>
            <MetricChangeControl
              metric={metric}
              onChange={(v) => changeMetric(v.metric)}
              testIdPrefix="scanner-metric"
              hideChange
              density={scanMode === "singles" ? metricGate : null}
              disabled={scanning || replayRunning || scanMode === "pairs"}
            />
            {scanMode === "pairs" && !isPriceMetric(metric) && (
              <span className="max-w-[200px]" data-testid="scanner-metric-pairs-note">Pairs scan the price ratio; the metric applies to Singles.</span>
            )}
          </div>
          <div className="flex-1" />
          {scanning ? (
            <Button size="sm" variant="destructive" className="h-7 text-[11px]" onClick={cancelScan} data-testid="btn-cancel">
              <X className="w-3 h-3 mr-1" />Cancel
            </Button>
          ) : (
            <Button size="sm" className="h-7 text-[11px]" onClick={runScan} disabled={activeTickers.length === 0 || (scanMode === "pairs" && activeTickers.length < 2)} data-testid="btn-scan">
              <Play className="w-3 h-3 mr-1" />Run scan
            </Button>
          )}
          <AlertMeButton
            screenId="signal-scanner"
            route="/scanner"
            presetKey="reit-viz:scanner:presets"
            defaultName={`Reversion Scanner · ${scannerScreenLabel(scanMode, activeTickers.length)}`}
            getSpec={() => {
              if (activeTickers.length === 0 || (scanMode === "pairs" && activeTickers.length < 2)) return { error: "Universe is empty — pick a basket / classification with tickers." };
              if (asOf) return { error: "Clear the as-of date first — a nightly alert runs on each night's data." };
              return {
                // A Global group stays live: the alert follows it. Otherwise the names are frozen.
                // A metric (singles only; absent = price): the signals read it, returns stay on price.
                spec: scannerScreenSpec({
                  tickers: activeTickers, mode: scanMode, minN, pairRule, universe: universeMode === "classification" && !universePin.exact ? alertUniverseOfScope(group.serialize()) : { kind: "list" },
                  metric: isPriceMetric(metric) ? null : metric, bars: effScanBars,
                }),
                summary: scannerScreenSummary({ names: activeTickers.length, mode: scanMode, minN, pairRule, metric: isPriceMetric(metric) ? null : metric }),
              };
            }}
            getConfig={serializeWorkspace}
            testIdPrefix="scanner-alert"
          />
        </div>
        {universeMode === "classification" && <GroupScopeControl scope={group} pairs={scanMode === "pairs"} dailySessions={scanMode === "pairs"} />}
        {scanMode === "pairs" && (
          <div className="flex items-center gap-1.5 flex-wrap text-[10px] text-muted-foreground" data-testid="scanner-alert-rule">
            <span title="A pair alert fires only when the pair clears all of these. Then the strongest few are kept, so a broad group stays a short list. The table isn't filtered.">Pair alert rule:</span>
            {([
              ["minN", "samples ≥", "Past cases in this bucket. 20-day windows overlap, so this overstates the independent evidence."],
              ["minTradeHit", "worked ≥ %", "Share of past 20-day moves that went the trade's way."],
              ["minMovePct", "move ≥ %", "Size of the expected 20-day move."],
              ["top", "strongest", "Keep this many per night, strongest first."],
            ] as const).map(([key, label, tip]) => (
              <label key={key} className="inline-flex items-center gap-1" title={tip}>
                {label}
                <Input
                  type="number"
                  min={0}
                  value={pairRule[key]}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (Number.isFinite(v) && v >= 0) setPairRule((r) => ({ ...r, [key]: v }));
                  }}
                  className="h-5 w-14 px-1 text-[10px] font-mono"
                  data-testid={`scanner-alert-rule-${key}`}
                />
              </label>
            ))}
          </div>
        )}
        <ScannerReplay
          mode={scanMode}
          rule={scanMode === "singles" ? singleRule : pairRule}
          setRule={scanMode === "singles" ? setSingleRule : undefined}
          run={replay}
          runKey={replayKey}
          step={replayStep}
          setStep={scanMode === "singles" ? setReplayStepSingles : setReplayStepPairs}
          checks={replayChecks}
          running={replayRunning}
          progress={replayProgress}
          error={replayError}
          onRun={runReplay}
          onCancel={() => { replayCancelRef.current = true; }}
        />
        {/* Progress bar */}
        {(scanning || progress.done > 0) && (
          <div className="flex items-center gap-2 text-[10px] text-muted-foreground">
            {scanning && <Loader2 className="w-3 h-3 animate-spin" />}
            <span className="font-mono">{progress.done}/{progress.total}</span>
            <div className="flex-1 max-w-md h-1.5 bg-border/30 rounded overflow-hidden">
              <div className="h-full bg-primary" style={{ width: `${progress.total ? progress.done / progress.total * 100 : 0}%` }} />
            </div>
            <span className="truncate max-w-md">{progress.currentTask}</span>
          </div>
        )}
        {error && <div className="text-rose-400 text-xs">{error}</div>}
        <SkippedNames skipped={skipped} testId="scanner-skipped" />
        {/* Post-scan filters */}
        {(singleResults.length > 0 || pairResults.length > 0) && (
          <div className="flex items-center gap-2 text-[10px]">
            <span className="text-muted-foreground">Filter:</span>
            <Input value={filterQuery} onChange={e => setFilterQuery(e.target.value)} placeholder="ticker or classification" className="h-6 w-48 text-[11px]" />
            <span className="text-muted-foreground">Min sample n ≥</span>
            <Input type="number" value={minN} onChange={e => setMinN(Math.max(0, parseInt(e.target.value) || 0))} className="h-6 w-16 text-[11px]" />
            <label className="inline-flex items-center gap-1.5 cursor-pointer select-none ml-1">
              <input type="checkbox" checked={hideSmall} onChange={e => setHideSmall(e.target.checked)} className="h-3 w-3 cursor-pointer accent-amber-400" />
              <span className="text-foreground/80">Hide blank rows (no signal / insufficient data)</span>
            </label>
            <span className="text-muted-foreground ml-auto">
              {(() => {
                const all = scanMode === "singles" ? singleResults : pairResults;
                const shown = scanMode === "singles" ? sortedSingles.length : sortedPairs.length;
                const withEdge = all.filter(y => y.bestSignal != null).length;
                const blank = all.length - withEdge;
                return (
                  <>
                    Showing <span className="text-foreground">{shown}</span> /{" "}
                    <span className="text-foreground">{all.length}</span> · <span className="text-emerald-400">{withEdge}</span> with a signal,{" "}
                    <span className="text-muted-foreground">{blank}</span> blank
                  </>
                );
              })()}
            </span>
          </div>
        )}
      </div>

      {/* Results */}
      <div className="flex-1 overflow-auto">
        {scanMode === "singles" ? (
          <>
            {resultMo && singleResults.length > 0 && (
              <div className="px-2 pt-1 text-[10px] text-muted-foreground" data-testid="scanner-signal-on">
                Signals on <span className="text-foreground font-semibold">{resultMo.metric}</span> · returns, % worked, quality and targets on price.
                {resultMetric !== metric && <span className="text-amber-400"> These rows are for {resultMo.metric}; run the scan again for {isPriceMetric(metric) ? "price" : metric}.</span>}
              </div>
            )}
            <ColumnFilterBar cf={singlesCf} shown={sortedSingles.length} total={baseSingles.length} className="px-2 py-1" />
            <TableWindow count={sortedSingles.length} rowHeight={23} testId="scanner-singles-window">{(w) => (
              <SinglesTable rows={sortedSingles} baseRows={baseSingles} cf={singlesCf} sort={singleSort} setSort={setSingleSort} onDrill={t => setDrillTicker(t)} w={w} mo={resultMo} />
            )}</TableWindow>
          </>
        ) : (
          <>
            <ColumnFilterBar cf={pairsCf} shown={sortedPairs.length} total={basePairs.length} className="px-2 py-1" />
            <TableWindow count={sortedPairs.length} rowHeight={23} testId="scanner-pairs-window">{(w) => (
              <PairsTable rows={sortedPairs} baseRows={basePairs} cf={pairsCf} sort={pairSort} setSort={setPairSort} onDrill={(a, b) => setDrillPair({ a, b })} asOf={lastRunAsOf || undefined} w={w} />
            )}</TableWindow>
          </>
        )}
        {!scanning && singleResults.length === 0 && pairResults.length === 0 && (
          <div className="flex flex-col items-center justify-center h-full text-muted-foreground gap-2">
            <BarChart3 className="w-12 h-12 opacity-30" />
            <p className="text-sm">No scan run yet. Pick a universe and click "Run scan".</p>
            <p className="text-[10px] opacity-80">
              {scanMode === "singles"
                ? "Singles scan analyzes each ticker for mean-reversion setups across price-z, % from 200MA, RSI(14), and percentile."
                : "Pairs scan analyzes every (N choose 2) combination for ratio mean-reversion across raw z, OLS-residual z, β-adj spread z, and percentile."}
            </p>
          </div>
        )}
      </div>

      {/* Floating drill-down analyzers */}
      {drillTicker && <SingleSignalAnalyzer ticker={drillTicker} asFloating onClose={() => setDrillTicker(null)} asOf={lastRunAsOf || undefined} priceOnly={priceOnly.has(drillTicker)} metric={resultMo?.metric} bars={lastRunBars} />}
      {drillPair && <PairSignalAnalyzer tickerA={drillPair.a} tickerB={drillPair.b} onClose={() => setDrillPair(null)} asOf={lastRunAsOf || undefined} priceOnlyA={priceOnly.has(drillPair.a)} priceOnlyB={priceOnly.has(drillPair.b)} />}
    </div>
  );
}
