// Analogs: pick a stock and some indicators, take today's readings, and see what
// the stock did after past dates that matched, for all of them together, each
// alone, and on an ordinary day (docs/indicator-analogs-plan.md). Indicators come
// from the existing compute functions; see lib/analogMeasures.ts.
import { GlobalPickButton } from "@/components/GlobalTickerPicker";
import { metricCoverageSymbols } from "@/lib/useMetricCoverage";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Loader2, Play, Plus, Square, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { U as UnifiedTickerPicker } from "@/components/UnifiedTickerPicker";
import { PagePresets } from "@/components/PagePresets";
import DateInput from "@/components/DateInput";
import { Hinted, HintExplainer } from "@/components/Hinted";
import { HintTh } from "@/components/ValidateTable";
import { G, GH } from "@/lib/columns/glossary";
import type { Hint } from "@/lib/hints/types";
import { TableWindow, SpacerRow } from "@/components/TableWindow";
import { AnalogPeers } from "@/components/AnalogPeers";
import { AnalogRank } from "@/components/AnalogRank";
import { AnalogRegimeControls, AnalogRegimeTable, DEFAULT_REGIME, loadRegime, type RegimeConfig } from "@/components/AnalogRegime";
import { fetchWorkbookTickers, type TickerMeta } from "@/lib/fetchWorkbookTickers";
import { fetchTickerOHLCV } from "@/lib/fetchTickerOHLCV";
import { fetchMacroCatalog, type MacroSeriesMeta } from "@/lib/macroStatic";
import { loadExternal } from "@/lib/analogExternal";
import { bandsFrom } from "@/lib/analogPool";
import { AlertMeButton } from "@/components/AlertMeButton";
import { getMetricSeries } from "@/lib/dataService";
import MetricPicker from "@/components/MetricPicker";
import MetricChangeControl from "@/components/MetricChangeControl";
import { metricView } from "@/lib/metricView";
import { normalizeMetricParam, carryForwardOntoDates, type ChangeMode, type ChangeUnitLabel } from "@shared/metricChange";
import { densityGate } from "@shared/metricDensity";
import { fmtOutcome, outUnit, diffUnit, type AnalogOutcome } from "@/lib/analogOutcome";
import { downsampleOhlc, downsampleSeries, finishedPeriods } from "@/lib/chartFrequency";
import { createSweepPool, untilAborted } from "@/lib/sweepPool";
import { usePersistedState } from "@/lib/persistedState";
import { useAlertApply } from "@/lib/alerts";
import { ANALOGS_HANDOFF, type SubjectHandoff } from "@/stock-alerts/viz/setup-handoff";
import { usePublishRankSettings } from "@/lib/rankSettings";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { sendConfigToCharts } from "@/lib/chartIndicatorHandoff";
import { buildHistogram } from "@/lib/eventStudy";
import type { OhlcBar } from "@/lib/indicators";
import {
  MEASURES, MEASURE_BY_ID, MEASURE_GROUPS, TF_LABEL, defaultParams, formatReading, tfAtClose, tfChoices, tfCloseTag, tfOf, type MatchMode, type MeasureDef, type MeasureTf,
} from "@/lib/analogMeasures";
import {
  THIN_N, decileOf, readToday, runAnalogs, type AnalogCondition, type AnalogRequest, type AnalogResult, type AnalogSet, type HorizonRow, type Reading,
} from "@/lib/analogEngine";
import { ratioOhlcv } from "@/lib/analogPair";
import type { PairSetMode } from "@/lib/analogPairSet";
import { ValuationAsOfChip } from "@/components/ValuationAsOf";
import { maxStaleBars } from "@shared/derivedMetrics";
import "@/lib/hints/analogs";

type Freq = "daily" | "weekly" | "monthly";
const HORIZONS: Record<Freq, { bars: number; label: string }[]> = {
  daily: [{ bars: 5, label: "1W" }, { bars: 10, label: "2W" }, { bars: 21, label: "1M" }, { bars: 63, label: "3M" }, { bars: 126, label: "6M" }, { bars: 252, label: "1Y" }],
  weekly: [{ bars: 1, label: "1W" }, { bars: 4, label: "1M" }, { bars: 13, label: "3M" }, { bars: 26, label: "6M" }, { bars: 52, label: "1Y" }],
  monthly: [{ bars: 1, label: "1M" }, { bars: 3, label: "3M" }, { bars: 6, label: "6M" }, { bars: 12, label: "1Y" }, { bars: 24, label: "2Y" }],
};
const MODES: { id: MatchMode; label: string }[] = [
  { id: "near", label: "Near today ±" },
  { id: "nearPct", label: "Near today ±%" },
  { id: "percentile", label: "Same percentile ±" },
  { id: "decile", label: "Same decile" },
  { id: "range", label: "Your range" },
  { id: "exact", label: "Exact" },
];

interface Config {
  ticker: string;
  freq: Freq;
  asOf: string;
  bench: string;
  /** Second leg: the run is on the ticker ÷ this ratio. */
  pairB?: string;
  conditions: AnalogCondition[];
  peerScope?: unknown;
  /** Analogs › Rank the group scope. */
  rankScope?: unknown;
  /** On a pair: which pairs Across peers and Rank the group run on (lib/analogPairSet). */
  peerPairs?: PairSetMode;
  rankPairs?: PairSetMode;
  regime?: RegimeConfig;
  /** Forward stats measured on this metric's change (P10). Absent / "close" = price. */
  outcome?: string;
  outcomeChange?: ChangeMode;
}

let nextId = 1;
const newCondition = (m: MeasureDef): AnalogCondition => ({
  id: `${m.id}-${Date.now().toString(36)}-${nextId++}`, measure: m.id, params: defaultParams(m), mode: m.mode, width: m.width, lo: null, hi: null, direction: "any",
});
/** Weekly RSI and daily RSI, each matched on the tenth of its own history it sits in today. */
const rsiDeciles = (): AnalogCondition[] => {
  const m = MEASURE_BY_ID.get("rsi")!;
  return [
    { ...newCondition(m), params: { ...defaultParams(m), tf: "W" }, mode: "decile", width: 10 },
    { ...newCondition(m), mode: "decile", width: 10 },
  ];
};
/** Drop a timeframe the bars can't take (not coarser than them). */
const fitTf = (c: AnalogCondition, freq: string): AnalogCondition => {
  const tf = tfOf(c.params);
  if (!tf || tfChoices(freq).includes(tf)) return c;
  const { tf: _drop, tfAt: _at, ...params } = c.params;
  return { ...c, params };
};
const DEFAULT_CONFIG = (): Config => ({
  ticker: "ADC", freq: "daily", asOf: "", bench: "",
  conditions: [newCondition(MEASURE_BY_ID.get("rsi")!), newCondition(MEASURE_BY_ID.get("madist")!)],
});

const pct = (v: number | null | undefined, d = 1) => (v == null || !Number.isFinite(v) ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(d)}%`);
const tone = (v: number | null | undefined) => (v == null ? "" : v > 0 ? "text-emerald-400" : v < 0 ? "text-rose-400" : "");
/** Plain-English header with a hover definition (docs/plain-english-headers-plan.md §E14). */
const hth = (col: string, label: string, hint: Hint | string, align: "left" | "right" = "right") => <HintTh col={col} label={label} hint={hint} align={align} className="py-1" hintId={`analogs-col-${col}`} />;
/** What one bar is, for "Matching days" style headers. */
const barWordOf = (freq: string) => (freq === "weekly" ? "weeks" : freq === "monthly" ? "months" : "days");

/** Prices for a bar series: adjusted closes, on the same period ends. */
function pricesFor(bars: OhlcBar[], dates: string[], adj: number[], freq: Freq): number[] {
  const pts = dates.map((time, i) => ({ time, value: adj[i] }));
  const on = freq === "daily" ? pts : downsampleSeries(pts, freq);
  return bars.map((_, i) => on[i]?.value ?? bars[i].close);
}

/** Last benchmark price on or before each bar. */
function benchOn(bars: OhlcBar[], dates: string[], adj: number[]): (number | null)[] {
  let k = -1;
  return bars.map((b) => {
    while (k + 1 < dates.length && dates[k + 1] <= b.time) k++;
    return k >= 0 ? adj[k] : null;
  });
}

function withWorker<T>(task: object, inline: () => T, signal?: AbortSignal): Promise<T> {
  const pool = createSweepPool(() => new Worker(new URL("../workers/analogs.worker.ts", import.meta.url), { type: "module" }), 1);
  return untilAborted(pool.run<T>(task, async () => inline()) as Promise<T>, signal).finally(() => pool.terminate());
}

/** The one-line reading of a result. */
function plainRead(row: HorizonRow, label: string, normal: HorizonRow | undefined, u: ChangeUnitLabel = "%"): string {
  if (!row.n) return `No finished episodes at ${label} yet.`;
  const start = `${row.n} episode${row.n === 1 ? "" : "s"}: median ${fmtOutcome(row.median, u)} over ${label}, against ${fmtOutcome(normal?.median, u)} on an ordinary day.`;
  if (row.n < THIN_N) return `${start} That's too few to lean on.`;
  if (row.q != null && row.q < 0.1) return `${start} Unlikely to be luck, even after allowing for everything tested here.`;
  if (row.luck == null) return `${start} The luck test couldn't run on this one.`;
  if (row.luck < 0.05) return `${start} Looks better than chance alone, but not once you allow for everything tested here.`;
  return `${start} Random dates did about as well, so this isn't evidence of an edge.`;
}

function LineChart({ sets, unit, u = "%" }: { sets: AnalogSet[]; unit: string; u?: ChangeUnitLabel }) {
  const W = 620, H = 200, L = 44, B = 18;
  const pts = sets.flatMap((s) => s.path);
  if (!pts.length) return null;
  const maxD = Math.max(...pts.map((p) => p.d), 1);
  const ys = pts.map((p) => p.median);
  const lo = Math.min(0, ...ys), hi = Math.max(0, ...ys);
  const span = hi - lo || 1;
  const x = (d: number) => L + (d / maxD) * (W - L - 8);
  const y = (v: number) => 6 + (1 - (v - lo) / span) * (H - B - 12);
  const colors = ["#38bdf8", "#fbbf24", "#a78bfa", "#34d399", "#f472b6", "#94a3b8"];
  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full max-w-[640px]" data-testid="analogs-path">
        <line x1={L} x2={W - 8} y1={y(0)} y2={y(0)} stroke="currentColor" opacity={0.25} />
        <text x={L - 4} y={y(hi) + 8} fontSize="9" textAnchor="end" fill="currentColor" opacity={0.6}>{fmtOutcome(hi, u)}</text>
        <text x={L - 4} y={y(lo)} fontSize="9" textAnchor="end" fill="currentColor" opacity={0.6}>{fmtOutcome(lo, u)}</text>
        <text x={W - 8} y={H - 4} fontSize="9" textAnchor="end" fill="currentColor" opacity={0.6}>{maxD} {unit}</text>
        {sets.map((s, i) => (
          <polyline
            key={s.key}
            fill="none"
            strokeWidth={s.kind === "normal" ? 1 : 1.6}
            strokeDasharray={s.kind === "normal" ? "4 3" : undefined}
            stroke={s.kind === "normal" ? "#94a3b8" : colors[i % colors.length]}
            points={s.path.map((p) => `${x(p.d).toFixed(1)},${y(p.median).toFixed(1)}`).join(" ")}
          />
        ))}
      </svg>
      <div className="flex flex-wrap gap-x-3 text-[10px] text-muted-foreground">
        {sets.map((s, i) => (
          <span key={s.key} className="inline-flex items-center gap-1">
            <span className="inline-block w-3 h-0.5" style={{ background: s.kind === "normal" ? "#94a3b8" : colors[i % colors.length] }} />
            {s.label}
          </span>
        ))}
      </div>
    </div>
  );
}

function Histogram({ values, u = "%" }: { values: number[]; u?: ChangeUnitLabel }) {
  const bins = useMemo(() => buildHistogram(values, 16), [values]);
  if (!bins.length) return <div className="text-[11px] text-muted-foreground">Not enough episodes to chart.</div>;
  const top = Math.max(...bins.map((b) => b.count), 1);
  return (
    <div data-testid="analogs-histogram">
      <div className="flex items-end gap-px h-24">
        {bins.map((b) => (
          <div key={b.lo} title={`${fmtOutcome(b.lo, u).replace(/^\+/, "")} to ${fmtOutcome(b.hi, u).replace(/^\+/, "")}: ${b.count}`} className={`flex-1 ${b.hi <= 0 ? "bg-rose-500/70" : b.lo >= 0 ? "bg-emerald-500/70" : "bg-slate-500/70"}`} style={{ height: `${(b.count / top) * 100}%`, minHeight: b.count ? 2 : 0 }} />
        ))}
      </div>
      <div className="flex justify-between text-[9px] text-muted-foreground font-mono"><span>{fmtOutcome(bins[0].lo, u)}</span><span>{fmtOutcome(bins[bins.length - 1].hi, u)}</span></div>
    </div>
  );
}

function ConditionRow({ c, reading, ticker, macro, freq, onChange, onRemove }: { c: AnalogCondition; reading?: Reading; ticker: string; macro: MacroSeriesMeta[]; freq: Freq; onChange: (next: AnalogCondition) => void; onRemove: () => void }) {
  const m = MEASURE_BY_ID.get(c.measure);
  if (!m) return null;
  const inputCls = "h-6 text-[11px] font-mono px-1";
  const isState = m.kind === "state";
  const shown = (v: number | null | undefined) => (reading?.inPercentile ? (v == null ? "—" : `${v.toFixed(0)}th pct`) : formatReading(m, v));
  const tf = tfOf(c.params);
  const tfs = m.external ? [] : tfChoices(freq);
  const barName = freq === "daily" ? "Daily" : freq === "weekly" ? "Weekly" : "Monthly";
  return (
    <div className="flex items-center gap-2 flex-wrap py-1 border-b border-border/20 text-[11px]" data-testid={`analogs-cond-${c.measure}`} data-tf={tf ?? ""}>
      <span className="font-medium min-w-[170px]">{tf ? `${TF_LABEL[tf]} ${m.label}${tfAtClose(c.params) ? ` ${tfCloseTag(tf)}` : ""}` : m.label}</span>
      {tfs.length > 0 && (
        <label className="inline-flex items-center gap-1 text-[10px] text-muted-foreground">
          Timeframe
          <Hinted id="analogs-cond-tf">
            <select
              value={tf ? `${tf}${tfAtClose(c.params) ? "+" : ""}` : ""}
              onChange={(e) => {
                // "W" = from the next bar; "W+" = also on the week's own last close (params.tfAt).
                const { tf: _drop, tfAt: _at, ...rest } = c.params;
                const v = e.target.value;
                onChange({ ...c, params: v ? { ...rest, tf: v.replace("+", "") as MeasureTf, ...(v.endsWith("+") ? { tfAt: "close" } : {}) } : rest });
              }}
              className={`h-6 bg-background border border-border rounded text-[11px] ${tf ? "text-violet-300" : ""}`}
              data-testid={`analogs-cond-tf-${c.measure}`}
            >
              <option value="">{barName} (the bars)</option>
              {tfs.map((x) => (
                <Fragment key={x}>
                  <option value={x}>{TF_LABEL[x]}, last completed</option>
                  <option value={`${x}+`}>{TF_LABEL[x]}, incl. {x === "W" ? "Friday's" : "month-end"} close</option>
                </Fragment>
              ))}
            </select>
          </Hinted>
        </label>
      )}
      {m.params.map((p) => (
        <label key={p.key} className="inline-flex items-center gap-1 text-[10px] text-muted-foreground">
          {p.label}
          {p.dynamic === "macro" ? (
            <Hinted id="analogs-cond-param">
              <select value={String(c.params[p.key] ?? p.def)} onChange={(e) => onChange({ ...c, params: { ...c.params, [p.key]: e.target.value } })} className="h-6 max-w-[240px] bg-background border border-border rounded text-[11px]" data-testid="analogs-cond-macro">
                {[...new Set(macro.map((s) => s.category))].map((cat) => (
                  <optgroup key={cat} label={cat}>
                    {macro.filter((s) => s.category === cat).map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
                  </optgroup>
                ))}
              </select>
            </Hinted>
          ) : p.dynamic === "metric" ? (
            <MetricPicker value={String(c.params[p.key] ?? p.def)} onChange={(v: string) => onChange({ ...c, params: { ...c.params, [p.key]: v } })} symbols={[ticker]} testId="analogs-cond-metric" triggerClassName="h-6 min-w-[180px] font-mono text-[11px]" />
          ) : p.options ? (
            <Hinted id="analogs-cond-param">
              <select value={String(c.params[p.key] ?? p.def)} onChange={(e) => onChange({ ...c, params: { ...c.params, [p.key]: e.target.value } })} className="h-6 bg-background border border-border rounded text-[11px] font-mono" data-testid={`analogs-cond-param-${p.key}`}>
                {p.options.map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
            </Hinted>
          ) : (
            <Hinted id="analogs-cond-param">
              <Input type="number" min={1} value={String(c.params[p.key] ?? p.def)} onChange={(e) => { const v = Number(e.target.value); if (v > 0) onChange({ ...c, params: { ...c.params, [p.key]: v } }); }} className={`${inputCls} w-14`} data-testid={`analogs-cond-param-${p.key}`} />
            </Hinted>
          )}
        </label>
      ))}
      <span className="text-[10px] text-muted-foreground">today</span>
      <span className="font-mono font-semibold text-foreground" data-testid={`analogs-today-${c.measure}`}>{reading ? formatReading(m, reading.today) : "…"}</span>
      {reading?.todayPct != null && !isState && <span className="text-[10px] text-muted-foreground">({reading.todayPct.toFixed(0)}th pct of its history{c.mode === "decile" ? <>, <b className="text-foreground" data-testid={`analogs-decile-${c.measure}`}>decile {decileOf(reading.todayPct)}</b></> : null})</span>}
      {isState ? (
        <span className="text-[10px] text-muted-foreground">matches dates with the same state</span>
      ) : (
        <>
          <Hinted id="analogs-cond-mode">
            <select value={c.mode} onChange={(e) => onChange({ ...c, mode: e.target.value as MatchMode, width: e.target.value === "percentile" ? 10 : e.target.value === "nearPct" ? 10 : m.width })} className="h-6 bg-background border border-border rounded text-[11px]" data-testid={`analogs-cond-mode-${c.measure}`}>
              {MODES.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
            </select>
          </Hinted>
          {c.mode === "range" ? (
            <>
              <Hinted id="analogs-cond-lo"><Input type="number" placeholder="From" value={c.lo ?? ""} onChange={(e) => onChange({ ...c, lo: e.target.value === "" ? null : Number(e.target.value) })} className={`${inputCls} w-16`} data-testid={`analogs-cond-lo-${c.measure}`} /></Hinted>
              <Hinted id="analogs-cond-hi"><Input type="number" placeholder="To" value={c.hi ?? ""} onChange={(e) => onChange({ ...c, hi: e.target.value === "" ? null : Number(e.target.value) })} className={`${inputCls} w-16`} data-testid={`analogs-cond-hi-${c.measure}`} /></Hinted>
            </>
          ) : c.mode !== "exact" && c.mode !== "decile" && (
            <Hinted id="analogs-cond-width"><Input type="number" min={0} step="any" value={c.width} onChange={(e) => { const v = Number(e.target.value); if (v >= 0) onChange({ ...c, width: v }); }} className={`${inputCls} w-16`} data-testid={`analogs-cond-width-${c.measure}`} /></Hinted>
          )}
          <Hinted id="analogs-cond-direction">
            <select value={c.direction} onChange={(e) => onChange({ ...c, direction: e.target.value as AnalogCondition["direction"] })} className="h-6 bg-background border border-border rounded text-[11px]" data-testid={`analogs-cond-direction-${c.measure}`}>
              <option value="any">Rising or falling</option>
              <option value="rising">Rising</option>
              <option value="falling">Falling</option>
            </select>
          </Hinted>
        </>
      )}
      {reading && !isState && reading.lo != null && <span className="text-[10px] text-muted-foreground font-mono">{shown(reading.lo)} to {shown(reading.hi)}</span>}
      {reading && <span className="text-[10px] text-sky-300 font-mono">{reading.matchedDays.toLocaleString()} days</span>}
      {reading?.error && <span className="text-[10px] text-yellow-400">{reading.error}</span>}
      <Hinted id="analogs-cond-remove"><button onClick={onRemove} className="ml-auto text-muted-foreground hover:text-destructive" aria-label={`Remove ${m.label}`} data-testid={`analogs-cond-remove-${c.measure}`}><X className="w-3 h-3" /></button></Hinted>
    </div>
  );
}

export default function Analogs() {
  const [cfg, setCfg] = usePersistedState<Config>("reit-viz:analogs:config-v1", DEFAULT_CONFIG());
  const patch = useCallback((p: Partial<Config>) => setCfg((c) => ({ ...c, ...p })), [setCfg]);
  const [tickers, setTickers] = useState<TickerMeta[]>([]);
  useEffect(() => { fetchWorkbookTickers().then(setTickers).catch(() => {}); }, []);
  // Opened from an alert in the Stock Alerts Inbox (stock-alerts/viz/research-menu.tsx): its
  // stock and bars; the conditions stay the ones last used here.
  useAlertApply(ANALOGS_HANDOFF, (h: SubjectHandoff) => {
    const [ticker, pairB = ""] = h.symbol.split("/");
    setCfg((c) => ({ ...c, ticker, pairB, freq: h.freq, asOf: "", conditions: c.conditions.map((x) => fitTf(x, h.freq)) }));
  });

  const [series, setSeries] = useState<{ key: string; bars: OhlcBar[]; prices: number[]; error?: string } | null>(null);
  const [readings, setReadings] = useState<Reading[]>([]);
  const [macro, setMacro] = useState<MacroSeriesMeta[]>([]);
  useEffect(() => { fetchMacroCatalog().then(setMacro).catch(() => {}); }, []);
  const [extra, setExtra] = useState<Record<string, { time: string; value: number }[]>>({});
  const [result, setResult] = useState<AnalogResult | null>(null);
  const [ranKey, setRanKey] = useState("");
  const [running, setRunning] = useState(false);
  const [error, setError] = useState("");
  const [regimeMissing, setRegimeMissing] = useState("");
  const [hIdx, setHIdx] = useState(3);
  const abortRef = useRef<AbortController | null>(null);

  const horizons = HORIZONS[cfg.freq];
  const hPick = Math.min(hIdx, horizons.length - 1);
  usePublishRankSettings("analogs", cfg.freq === "daily" ? { conditions: cfg.conditions, h: horizons[hPick]?.bars } : null, "Analogs");
  const pairB = (cfg.pairB ?? "").trim();
  const dataKey = `${cfg.ticker}|${pairB}|${cfg.freq}|${cfg.asOf}`;
  const regime = cfg.regime ?? DEFAULT_REGIME;
  // Price runs keep the old key; a metric outcome adds its own entries, so a switch hides stale results.
  const outcomeTag = pairB || normalizeMetricParam(cfg.outcome) === "close" ? [] : [normalizeMetricParam(cfg.outcome), cfg.outcomeChange ?? null];
  const runKey = JSON.stringify([dataKey, cfg.bench, cfg.conditions, regime, ...outcomeTag]);
  const barTimes = useMemo(() => (series?.bars ?? []).map((b) => String(b.time)), [series]);
  const regimeName = macro.find((s) => s.id === regime.series)?.label ?? regime.series;
  // Outcome on a metric (P10): a ratio run stays on its own ratio, so pairs are price-only.
  const outcomeMetric = pairB ? "close" : normalizeMetricParam(cfg.outcome);
  const ov = metricView(outcomeMetric, cfg.outcomeChange);
  const outcome: AnalogOutcome | null = useMemo(
    () => (ov.isPrice ? null : { metric: ov.metric, label: ov.label, unit: ov.unit, change: { mode: ov.spec.mode, scale: ov.spec.scale } }),
    [ov.isPrice, ov.metric, ov.label, ov.unit, ov.spec.mode, ov.spec.scale],
  );
  const [outcomeSeries, setOutcomeSeries] = useState<{ key: string; pts: { time: string; value: number }[] } | null>(null);
  const outcomeKey = `${cfg.ticker}|${outcomeMetric}`;
  useEffect(() => {
    let live = true;
    if (ov.isPrice || !cfg.ticker) { setOutcomeSeries(null); return; }
    setOutcomeSeries(null);
    getMetricSeries(cfg.ticker, outcomeMetric).then((pts) => { if (live) setOutcomeSeries({ key: outcomeKey, pts }); }).catch(() => { if (live) setOutcomeSeries({ key: outcomeKey, pts: [] }); });
    return () => { live = false; };
  }, [outcomeKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const outcomePts = outcomeSeries?.key === outcomeKey ? outcomeSeries.pts : null;
  const outcomeGate = useMemo(() => (outcomePts?.length ? densityGate("seasonal", outcomePts) : null), [outcomePts]);

  // Bars for this stock, cut at the as-of date so nothing later is visible.
  useEffect(() => {
    let live = true;
    if (!cfg.ticker) return;
    setSeries(null);
    const load = async () => {
      const o = await fetchTickerOHLCV(cfg.ticker);
      if (!o.dates.length) return { key: dataKey, bars: [], prices: [], error: `No prices for ${cfg.ticker}.` };
      let dates = o.dates, opens = o.opens, highs = o.highs, lows = o.lows, closes = o.closes, adj = o.adjCloses;
      if (pairB) {
        const b = await fetchTickerOHLCV(pairB);
        if (!b.dates.length) return { key: dataKey, bars: [], prices: [], error: `No prices for ${pairB}.` };
        // A ratio has one value per day, so high and low are that value (lib/analogPair, shared with alerts).
        const r = ratioOhlcv(o, b);
        dates = r.dates; opens = r.opens; highs = r.highs; lows = r.lows; closes = r.closes; adj = r.adjCloses;
      }
      const keep = dates.filter((d) => !cfg.asOf || d <= cfg.asOf).length;
      const daily: OhlcBar[] = dates.slice(0, keep).map((time, i) => ({ time, open: opens[i], high: highs[i], low: lows[i], close: closes[i] }));
      // Finished weeks or months only, as of the reading's day (F1): today's reading is the last finished period's.
      const bars = cfg.freq === "daily" ? daily : finishedPeriods(downsampleOhlc(daily, cfg.freq), cfg.freq, dates.slice(0, keep), cfg.asOf);
      return { key: dataKey, bars, prices: pricesFor(bars, dates.slice(0, keep), adj.slice(0, keep), cfg.freq) };
    };
    load().then((s) => { if (live) setSeries(s); }).catch((e) => { if (live) setSeries({ key: dataKey, bars: [], prices: [], error: e?.message ?? "Couldn't load prices." }); });
    return () => { live = false; };
  }, [dataKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Macro and metric readings, carried onto the bars. Each counts only from the
  // date it would have been public.
  const externalKey = JSON.stringify(cfg.conditions.filter((c) => MEASURE_BY_ID.get(c.measure)?.external).map((c) => [c.id, c.measure, c.params]));
  useEffect(() => {
    let live = true;
    if (!series?.bars.length) return;
    const times = series.bars.map((b) => String(b.time));
    (async () => {
      const next: Record<string, { time: string; value: number }[]> = {};
      for (const c of cfg.conditions) {
        if (!MEASURE_BY_ID.get(c.measure)?.external) continue;
        try {
          const points = await loadExternal(c.measure, c.params, cfg.ticker, times);
          if (points) next[c.id] = points;
        } catch { /* the row shows no reading */ }
      }
      if (live) setExtra(next);
    })();
    return () => { live = false; };
  }, [series, externalKey, cfg.ticker]); // eslint-disable-line react-hooks/exhaustive-deps

  // Today's readings, so each row shows its value and the band it will match.
  useEffect(() => {
    if (!series?.bars.length || !cfg.conditions.length) { setReadings([]); return; }
    const ctl = new AbortController();
    const t = setTimeout(() => {
      withWorker<Reading[]>({ type: "read", bars: series.bars, conditions: cfg.conditions, extra }, () => readToday(series.bars, cfg.conditions, extra), ctl.signal)
        .then(setReadings).catch(() => {});
    }, 250);
    return () => { clearTimeout(t); ctl.abort(); };
  }, [series, cfg.conditions, extra]);

  const run = useCallback(async () => {
    if (!series?.bars.length || !cfg.conditions.length) return;
    const ctl = new AbortController();
    abortRef.current = ctl;
    setRunning(true);
    setError("");
    try {
      let bench: (number | null)[] | null = null;
      let outcomePrices: number[] | null = null;
      if (outcome) {
        // Run pressed before the background load finished: wait for the series here.
        const pts = outcomePts ?? (await getMetricSeries(cfg.ticker, outcome.metric).catch(() => [] as { time: string; value: number }[]));
        if (!pts.length) throw new Error(`No ${outcome.metric} history for ${cfg.ticker}.`);
        const gate = outcomeGate ?? densityGate("seasonal", pts);
        if (gate.verdict === "block") throw new Error(`${outcome.metric}: ${gate.reason}`);
        outcomePrices = carryForwardOntoDates(pts, barTimes, maxStaleBars(outcome.metric, cfg.freq)).map((v) => (v == null ? NaN : v));
      } else if (cfg.bench) {
        const b = await fetchTickerOHLCV(cfg.bench);
        if (!b.dates.length) throw new Error(`No prices for benchmark ${cfg.bench}.`);
        bench = benchOn(series.bars, b.dates, b.adjCloses);
      }
      const split = await loadRegime(regime, cfg.ticker, barTimes, cfg.freq);
      setRegimeMissing(regime.series && !split ? regime.series : "");
      const payload: AnalogRequest = outcomePrices && outcome
        ? { bars: series.bars, prices: outcomePrices, bench: null, change: outcome.change, conditions: cfg.conditions, extra, regime: split, horizons: horizons.map((h) => h.bars), trials: 1000 }
        : { bars: series.bars, prices: series.prices, bench, conditions: cfg.conditions, extra, regime: split, horizons: horizons.map((h) => h.bars), trials: 1000 };
      const out = await withWorker<AnalogResult>({ type: "run", payload }, () => runAnalogs(payload), ctl.signal);
      setResult(out);
      setRanKey(runKey);
    } catch (e: any) {
      if (e?.name !== "AbortError") setError(e?.message ?? "The run failed.");
    } finally {
      setRunning(false);
      abortRef.current = null;
    }
  }, [series, cfg.conditions, cfg.bench, cfg.freq, cfg.ticker, regime, barTimes, horizons, runKey, extra, outcome, outcomePts, outcomeGate]);

  const addMeasure = (id: string) => {
    const m = MEASURE_BY_ID.get(id);
    if (m) patch({ conditions: [...cfg.conditions, newCondition(m)] });
  };
  const setCondition = (i: number, next: AnalogCondition) => patch({ conditions: cfg.conditions.map((c, k) => (k === i ? next : c)) });

  const serialize = useCallback(() => cfg, [cfg]);
  const restore = useCallback((s: any) => { if (s?.ticker && Array.isArray(s.conditions)) setCfg({ ...DEFAULT_CONFIG(), ...s }); }, [setCfg]);
  useWorkspaceTab("analogs", serialize, restore);

  const current = result && ranKey === runKey ? result : null;
  // Outcome units: price keeps "%" / "pp" and the old formatter exactly (P10).
  const pct = (v: number | null | undefined, d = 1) => fmtOutcome(v, outcome?.unit, d);
  const U = outUnit(outcome?.unit), D = diffUnit(outcome?.unit);
  const unit = cfg.freq === "daily" ? "bars" : cfg.freq === "weekly" ? "weeks" : "months";
  const barWord = barWordOf(cfg.freq);
  const hLabel = horizons[hPick]?.label ?? "";
  const normal = current?.sets.find((s) => s.kind === "normal");
  const headline = current?.sets.find((s) => s.kind === "together");
  const openOnCharts = () => {
    if (!current || !cfg.ticker) return;
    sendConfigToCharts({
      ticker: cfg.ticker, label: "Analogs", source: "research:analogs", indicators: [],
      signals: current.episodes.map((e) => ({ date: e.date, direction: "up", label: "Match" })),
    });
  };

  return (
    <div className="h-full overflow-y-auto p-3 space-y-3" data-testid="analogs-page">
      <div className="flex items-center gap-2 flex-wrap">
        <h1 className="text-sm font-semibold">Analogs</h1>
        <span className="text-[11px] text-muted-foreground">When this stock last looked like this, what happened next?</span>
        <HintExplainer id="analogs-how" />
        <div className="ml-auto flex items-center gap-2">
          <AlertMeButton
            screenId="analogs"
            route="/analogs"
            presetKey="reit-viz:analogs:presets"
            defaultName={`Analogs · ${cfg.ticker}${pairB ? `/${pairB}` : ""} · ${cfg.conditions.length} conditions`}
            getSpec={() => {
              if (pairB && cfg.conditions.some((c) => MEASURE_BY_ID.get(c.measure)?.external === "metric")) return { error: "Workbook-metric conditions don't apply to a pair. Remove them first." };
              if (cfg.asOf) return { error: "Clear the as-of date first — a nightly alert runs on each night's data." };
              if (!cfg.conditions.length || readings.length !== cfg.conditions.length) return { error: "Add conditions and wait for today's readings." };
              const names = readings.map((r) => r.name).join(", ");
              // freq: the bands were read on these bars, so the nightly check resamples the same way
              // (absent in alerts saved before 2026-11-20 = daily, what they always ran on).
              return {
                spec: { tickers: [cfg.ticker], bands: bandsFrom(cfg.conditions, readings, undefined, true), setup: names, ...(cfg.freq !== "daily" ? { freq: cfg.freq } : {}), ...(pairB ? { pairB } : {}) },
                summary: `Every night: report ${pairB ? `the ${cfg.ticker} / ${pairB} ratio` : cfg.ticker} when it's back inside these ranges together on ${cfg.freq} bars: ${names}. The ranges stay as they are now.`,
              };
            }}
            getConfig={() => cfg}
            testIdPrefix="analogs-alert"
          />
          <PagePresets
            storageKey="reit-viz:analogs:presets"
            label="Saved setups"
            testIdPrefix="analogs-presets"
            capture={() => cfg}
            apply={(c: any) => { if (c?.ticker && Array.isArray(c.conditions)) setCfg({ ...DEFAULT_CONFIG(), ...c }); }}
          />
        </div>
      </div>

      <div className="flex items-end gap-3 flex-wrap">
        <div className="w-72 flex-shrink-0"><UnifiedTickerPicker tickers={tickers} value={cfg.ticker} onChange={(t: string) => patch({ ticker: t })} label="Stock" testId="analogs-ticker" /></div>
        <label className="flex flex-col gap-0.5 text-[10px] text-muted-foreground">
          Ratio to (pair)
          <span className="flex items-center gap-1">
          <Hinted id="analogs-pair">
            <Input value={cfg.pairB ?? ""} onChange={(e) => patch({ pairB: e.target.value.toUpperCase().trim() })} placeholder="None, or O…" className="h-7 w-28 shrink-0 px-2 text-[11px] font-mono" data-testid="analogs-pair" />
          </Hinted>
          <GlobalPickButton testId="analogs-pair-global" onPick={(sym) => patch({ pairB: sym })} />
          </span>
        </label>
        <label className="flex flex-col gap-0.5 text-[10px] text-muted-foreground">
          Bars
          <Hinted id="analogs-freq">
            <select value={cfg.freq} onChange={(e) => { const freq = e.target.value as Freq; patch({ freq, conditions: cfg.conditions.map((c) => fitTf(c, freq)) }); }} className="h-7 bg-background border border-border rounded text-[11px]" data-testid="analogs-freq">
              <option value="daily">Daily</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option>
            </select>
          </Hinted>
        </label>
        <label className="flex flex-col gap-0.5 text-[10px] text-muted-foreground">
          As of
          <Hinted id="analogs-asof" span><DateInput value={cfg.asOf} onChange={(v) => patch({ asOf: v })} className="h-7 text-[11px]" /></Hinted>
        </label>
        <label className="flex flex-col gap-0.5 text-[10px] text-muted-foreground">
          Compare with
          <span className="flex items-center gap-1">
          <Hinted id="analogs-bench">
            <Input value={cfg.bench} onChange={(e) => patch({ bench: e.target.value.toUpperCase().trim() })} placeholder="None, or SPY, VNQ…" className="h-7 w-44 shrink-0 px-2 text-[11px] font-mono" data-testid="analogs-bench"
              disabled={!!outcome} title={outcome ? "Off when the outcome is a metric: a metric's change minus a benchmark's price move isn't meaningful." : undefined} />
          </Hinted>
          <GlobalPickButton testId="analogs-bench-global" disabled={!!outcome} onPick={(sym) => patch({ bench: sym })} />
          </span>
        </label>
        {!pairB && (
          <div className="flex flex-col gap-0.5 text-[10px] text-muted-foreground" data-testid="analogs-outcome-wrap">
            <Hinted id="analogs-outcome" span><span>Outcome measured on</span></Hinted>
            <MetricChangeControl
              metric={outcomeMetric}
              changeMode={cfg.outcomeChange}
              onChange={(v) => {
                const m = normalizeMetricParam(v.metric);
                if (m === outcomeMetric && v.changeMode === cfg.outcomeChange) return;
                patch(m === "close" ? { outcome: undefined, outcomeChange: undefined } : { outcome: m, outcomeChange: v.changeMode });
              }}
              density={outcomeGate}
              pickerProps={{ symbols: metricCoverageSymbols(cfg.ticker) }}
              testIdPrefix="analogs-outcome"
            />
          </div>
        )}
        <label className="flex flex-col gap-0.5 text-[10px] text-muted-foreground">
          Add indicator
          <Hinted id="analogs-add">
            <select value="" onChange={(e) => { if (e.target.value) addMeasure(e.target.value); }} className="h-7 w-56 bg-background border border-border rounded text-[11px]" data-testid="analogs-add">
              <option value="">Choose…</option>
              {MEASURE_GROUPS.map((g) => (
                <optgroup key={g} label={g}>
                  {MEASURES.filter((m) => m.group === g).map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
                </optgroup>
              ))}
            </select>
          </Hinted>
        </label>
        <Hinted id="analogs-rsi-deciles">
          <Button size="sm" variant="outline" className="h-7 text-xs" disabled={cfg.freq !== "daily"} onClick={() => patch({ conditions: rsiDeciles() })} data-testid="analogs-rsi-deciles">Weekly × daily RSI deciles</Button>
        </Hinted>
        <ValuationAsOfChip metrics={[...cfg.conditions.filter((c) => c.measure === "metric").map((c) => String(c.params.metric ?? "P/FFO (FY1)")), outcome?.metric]} tickers={[cfg.ticker, cfg.pairB]} testId="analogs-asof-chip" />
        {running ? (
          <Hinted id="analogs-cancel"><Button size="sm" variant="outline" className="h-7 text-xs gap-1" onClick={() => abortRef.current?.abort()} data-testid="analogs-cancel"><Square className="w-3 h-3" /> Cancel</Button></Hinted>
        ) : (
          <Hinted id="analogs-run"><Button size="sm" className="h-7 text-xs gap-1" disabled={!series?.bars.length || !cfg.conditions.length} onClick={run} data-testid="analogs-run"><Play className="w-3 h-3" /> Run</Button></Hinted>
        )}
      </div>

      {series?.error && <div className="text-xs text-rose-400" data-testid="analogs-error">{series.error}</div>}
      {error && <div className="text-xs text-rose-400" data-testid="analogs-error">{error}</div>}

      <div className="border border-border/30 rounded p-2 bg-card/20" data-testid="analogs-conditions">
        <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">
          {series?.bars.length ? `Conditions, reading as of ${series.bars[series.bars.length - 1].time}` : "Conditions"}
        </div>
        {cfg.conditions.map((c, i) => (
          <ConditionRow key={c.id} c={c} reading={readings.find((r) => r.id === c.id)} ticker={cfg.ticker} macro={macro} freq={cfg.freq} onChange={(n) => setCondition(i, n)} onRemove={() => patch({ conditions: cfg.conditions.filter((_, k) => k !== i) })} />
        ))}
        {!cfg.conditions.length && <div className="text-[11px] text-muted-foreground py-1 flex items-center gap-1"><Plus className="w-3 h-3" /> Add an indicator to begin.</div>}
        {cfg.conditions.some((c) => c.measure === "metric") && (
          <div className="text-[10px] text-yellow-400 pt-1" data-testid="analogs-metric-note">Workbook history shows today's numbers. Restated figures and fiscal-year rolls can differ from what was known then, so read these results as approximate.</div>
        )}
      </div>

      <AnalogRegimeControls value={regime} macro={macro} onChange={(r) => patch({ regime: r })} />

      {pairB && <div className="text-[11px] text-muted-foreground" data-testid="analogs-pair-note">Running on the {cfg.ticker} / {pairB} ratio. A ratio has one value a day, so range-based indicators such as ATR read on closes only. Weekly and monthly timeframes read the ratio's own weekly or monthly bars. Workbook metrics don't apply. Across peers and Rank the group run on other pairs.</div>}
      <AnalogPeers
        ticker={cfg.ticker} tickers={tickers} conditions={cfg.conditions} readings={readings} freq={cfg.freq} asOf={cfg.asOf}
        extra={extra} horizons={horizons} hPick={hPick} savedScope={cfg.peerScope} onScopeChange={(s) => patch({ peerScope: s })}
        regime={regime} regimeName={regimeName} barTimes={barTimes} outcome={outcome}
        pairB={pairB || undefined} pairMode={cfg.peerPairs} onPairMode={(m) => patch({ peerPairs: m })}
      />
      <AnalogRank
        ticker={cfg.ticker} tickers={tickers} conditions={cfg.conditions} freq={cfg.freq} asOf={cfg.asOf}
        horizons={horizons} hPick={hPick} savedScope={cfg.rankScope} onScopeChange={(s) => patch({ rankScope: s })}
        pairB={pairB || undefined} pairMode={cfg.rankPairs} onPairMode={(m) => patch({ rankPairs: m })}
        onStudy={(t, b) => { patch({ ticker: t, pairB: b ?? "" }); window.scrollTo?.({ top: 0 }); document.querySelector('[data-testid="analogs-page"]')?.scrollTo({ top: 0, behavior: "smooth" }); }}
      />

      {running && <div className="flex items-center gap-2 text-xs text-muted-foreground" data-testid="analogs-running"><Loader2 className="w-3.5 h-3.5 animate-spin" /> Finding past matches and testing them…</div>}
      {!running && !current && <div className="text-xs text-muted-foreground" data-testid="analogs-idle">{result ? "Settings changed. Press Run for new results." : "Press Run to find past matches."}</div>}

      {current && !running && (
        <div className="space-y-3" data-testid="analogs-results">
          <div className="text-[11px] text-muted-foreground">
            {current.bars.toLocaleString()} bars from {current.from} to {current.asOf}. {outcome
              ? <span data-testid="analogs-outcome-note">Outcomes are the change in {outcome.label} from each episode's first bar, carried as of each date; "vs normal" is against its own every-day change.</span>
              : <>Returns are from each episode's first bar{cfg.bench ? `, relative to ${cfg.bench}` : ""}. Workbook names use price returns; price-only names include dividends.</>}
          </div>

          <div className="overflow-x-auto">
            <table className="text-[11px] w-full" data-testid="analogs-table">
              <thead>
                <tr className="text-muted-foreground text-left border-b border-border/40">
                  {hth("setup", "Setup", { does: "Each row is a set of conditions: all of them together, each one alone, and every day (normal).", read: "The cells to the right are median forward returns; compare each row with the normal row." }, "left")}
                  {hth("days", `Matching ${barWord}`, { does: `${barWord[0].toUpperCase()}${barWord.slice(1)} that met this row's conditions: every condition on the combined row, one on each single-indicator row, every ${barWord.slice(0, -1)} on the normal row.` })}
                  {hth("episodes", "Episodes (all)", { does: `Separate runs of matching ${barWord}. A run counts once, at its first ${barWord.slice(0, -1)}.`, read: "Includes recent episodes whose windows haven't finished, so it can exceed the small per-horizon counts." })}
                  {horizons.map((h, i) => (
                    <th key={h.bars} className="py-1 px-2 text-right align-bottom font-medium whitespace-normal" data-col={`h-${h.label}`}>
                      <Hinted id="analogs-horizon"><button onClick={() => setHIdx(i)} className={`inline-block max-w-[6rem] leading-tight ${i === hPick ? "text-primary font-semibold" : "hover:text-foreground"}`} data-testid={`analogs-horizon-${h.label}`}>Median fwd {h.label} {U}</button></Hinted>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {current.sets.map((s) => (
                  <tr key={s.key} className={`border-b border-border/10 ${s.kind === "together" ? "font-semibold" : s.kind === "normal" ? "text-muted-foreground" : ""}`} data-testid={`analogs-row-${s.kind}`}>
                    <td className="py-1 pr-3">{s.label}</td>
                    <td className="py-1 px-2 text-right font-mono">{s.matchedDays.toLocaleString()}</td>
                    <td className="py-1 px-2 text-right font-mono">{s.kind === "normal" ? "—" : s.episodes}</td>
                    {s.rows.map((r) => (
                      <td key={r.h} className={`py-1 px-2 text-right font-mono ${s.kind === "normal" ? "" : tone(r.median)}`} title={s.kind === "normal" ? undefined : `${r.n} episodes`}>
                        {pct(r.median)}{s.kind !== "normal" && <span className={`ml-1 text-[9px] ${r.n < THIN_N ? "text-yellow-400" : "text-muted-foreground"}`}>{r.n}</span>}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="text-[10px] text-muted-foreground mt-1">The small number is episodes counted at that horizon. Windows never overlap, so it falls as the horizon lengthens. Yellow means fewer than {THIN_N}.</div>
          </div>

          <div className="space-y-1" data-testid="analogs-reads">
            {current.sets.filter((s) => s.kind !== "normal").map((s) => (
              <div key={s.key} className="text-[11px]"><span className="font-medium">{s.label}.</span> {plainRead(s.rows[hPick], hLabel, normal?.rows[hPick], outcome?.unit)}</div>
            ))}
          </div>

          <div className="overflow-x-auto">
            <table className="text-[11px] w-full" data-testid="analogs-detail">
              <thead>
                <tr className="text-muted-foreground text-left border-b border-border/40">
                  {hth("setup", `Setup (fwd ${hLabel})`, `Each row is a set of conditions; every column is measured at the ${hLabel} horizon picked above.`, "left")}
                  {hth("n", `Episodes counted ${hLabel}`, { does: `Finished, non-overlapping episodes at ${hLabel}: the sample behind this row.`, read: `Fewer than ${THIN_N} is too few to lean on.` })}
                  {hth("median", `Median fwd ${hLabel} ${U}`, `Median ${hLabel} forward return after the episodes, from each one's first bar.`)}
                  {hth("mean", `Avg fwd ${hLabel} ${U}`, `Average ${hLabel} forward return after the episodes.`)}
                  {hth("hit", G.pctUp(hLabel), GH.pctUp(hLabel))}
                  {hth("vsNormal", `${G.vsNormal(hLabel)} (${D})`, { does: `Average ${hLabel} return after the episodes minus the stock's average ${hLabel} return on every day over the same years.`, read: "Positive = better than an ordinary day. This is the number the luck test checks." })}
                  {hth("maxDrop", `Typical worst drop ${hLabel} ${U}`, `Median, across episodes, of the deepest fall below the entry price inside the ${hLabel} window.`)}
                  {hth("maxRise", `Typical best rise ${hLabel} ${U}`, `Median, across episodes, of the highest rise above the entry price inside the ${hLabel} window.`)}
                  {hth("luck", G.luckOdds, { does: "How often the same number of random dates landed at least this far from normal, on the same side.", read: "Lower is better: below 5% is unlikely to be luck; around 50% means no edge.", note: "1,000 random samples, spaced like the episodes." })}
                  {hth("q", `Luck odds (adj. for ${current.tests} tests)`, { does: `The luck odds adjusted for multiple testing: allows for all ${current.tests} setup × horizon results checked in this run.`, read: "Testing many things always finds something by luck. Below 10% here is the stronger evidence." })}
                  {hth("firstHalf", `1st half vs normal (${D})`, "The earlier half of the episodes: average return minus normal. Compare with the 2nd half to see whether the effect has held up.")}
                  {hth("secondHalf", `2nd half vs normal (${D})`, "The later half of the episodes: average return minus normal.")}
                  {hth("walk", "Called right (walk-fwd)", { does: "k of n: at each episode, did the earlier finished episodes (at least 5) call its direction against normal correctly?", read: "Uses only what was known then, with normal measured up to that date. Well above half = the pattern has predicted out of sample." })}
                </tr>
              </thead>
              <tbody>
                {current.sets.map((s) => {
                  const r = s.rows[hPick];
                  if (!r) return null;
                  return (
                    <tr key={s.key} className={`border-b border-border/10 font-mono ${s.kind === "normal" ? "text-muted-foreground" : ""}`}>
                      <td className="py-1 pr-3 font-sans">{s.label}</td>
                      <td className="py-1 px-2 text-right">{s.kind === "normal" ? "—" : r.n}</td>
                      <td className={`py-1 px-2 text-right ${tone(r.median)}`}>{pct(r.median)}</td>
                      <td className={`py-1 px-2 text-right ${tone(r.mean)}`}>{pct(r.mean)}</td>
                      <td className="py-1 px-2 text-right">{r.hit == null ? "—" : `${r.hit.toFixed(0)}%`}</td>
                      <td className={`py-1 px-2 text-right ${tone(r.vsNormal)}`}>{pct(r.vsNormal)}</td>
                      <td className="py-1 px-2 text-right">{pct(r.maxDrop)}</td>
                      <td className="py-1 px-2 text-right">{pct(r.maxRise)}</td>
                      <td className="py-1 px-2 text-right">{r.luck == null ? "—" : `${(r.luck * 100).toFixed(1)}%`}</td>
                      <td className="py-1 px-2 text-right">{r.q == null ? "—" : `${(r.q * 100).toFixed(1)}%`}</td>
                      <td className="py-1 px-2 text-right">{pct(r.firstHalf)}</td>
                      <td className="py-1 px-2 text-right">{pct(r.secondHalf)}</td>
                      <td className="py-1 px-2 text-right">{r.walkTested ? `${r.walkRight} of ${r.walkTested}` : "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <div className="text-[10px] text-muted-foreground mt-1">
              Luck odds: how often the same number of random dates did this well. Lower is better. The adjusted column allows for the {current.tests} things checked in this run. Called right (walk-fwd): how often the episodes before each one called its direction against normal, using only what was known then. The 1st and 2nd halves are relative to normal. Hover a header for its definition.
            </div>
          </div>

          {current.regime && <AnalogRegimeTable regime={current.regime} seriesName={regimeName} hPick={hPick} hLabel={hLabel} u={outcome?.unit} />}
          {regimeMissing && <div className="text-[11px] text-yellow-400" data-testid="analogs-regime-missing">Couldn't load {regimeMissing}, so the results aren't split.</div>}

          <div className="grid gap-3 lg:grid-cols-2">
            <div className="border border-border/30 rounded p-2">
              <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider mb-1">Median path after a match</div>
              <LineChart sets={current.sets} unit={unit} u={outcome?.unit} />
            </div>
            <div className="border border-border/30 rounded p-2">
              <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider mb-1">{headline?.label ?? ""}: outcomes at {hLabel}</div>
              <Histogram values={current.returnsByHorizon[hPick] ?? []} u={outcome?.unit} />
              {headline && headline.byYear.length > 0 && (
                <div className="mt-2" data-testid="analogs-years">
                  <div className="text-[10px] text-muted-foreground mb-0.5">Episodes by year</div>
                  <div className="flex flex-wrap gap-1 text-[10px] font-mono">
                    {headline.byYear.map((y) => <span key={y.year} className="px-1 rounded bg-card border border-border/30">{y.year}: {y.episodes}</span>)}
                  </div>
                </div>
              )}
            </div>
          </div>

          {current.funnel.length > 1 && (
            <div data-testid="analogs-funnel">
              <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider mb-1">How the matches narrow</div>
              <div className="flex flex-wrap items-center gap-1 text-[11px]">
                {current.funnel.map((f, i) => (
                  <span key={i} className="inline-flex items-center gap-1">
                    {i > 0 && <span className="text-muted-foreground">→ and</span>}
                    {f.label}: <b className="font-mono">{f.episodes}</b> episodes
                  </span>
                ))}
              </div>
            </div>
          )}

          <div className="flex items-center gap-2">
            <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">Matching dates ({current.episodes.length})</div>
            <Hinted id="analogs-open-charts"><Button variant="outline" size="sm" className="h-6 text-[10px]" disabled={!current.episodes.length} onClick={openOnCharts} data-testid="analogs-open-charts">Show on Charts</Button></Hinted>
          </div>
          {current.episodes.length === 0 ? (
            <div className="text-xs text-muted-foreground" data-testid="analogs-none">No past date matched all of these. Widen a range or drop a condition.</div>
          ) : (
            <TableWindow count={current.episodes.length} rowHeight={22} testId="analogs-episodes">
              {(w) => (
                <table className="text-[11px] w-full">
                  <thead className="sticky top-0 z-20 bg-background [&_th]:bg-background">
                    <tr className="text-muted-foreground text-left border-b border-border/40">
                      {hth("date", "Date", "The episode's first matching bar.", "left")}
                      {hth("days", `Matching ${barWord} in run`, `How many ${barWord} in a row matched, starting on this date. The run counts as one episode.`)}
                      {current.readings.map((r) => <th key={r.id} className="py-1 px-2 text-right font-medium whitespace-nowrap">{r.name}</th>)}
                      {horizons.map((h) => <Fragment key={h.bars}>{hth(`fwd-${h.label}`, `Fwd ${h.label} ${U}`, `Return over ${h.label} from this episode's first bar. Faded = overlaps an earlier episode's window, so the statistics leave it out.`)}</Fragment>)}
                    </tr>
                  </thead>
                  <tbody>
                    {w.on && <SpacerRow height={w.padTop} colSpan={2 + current.readings.length + horizons.length} />}
                    {current.episodes.slice(w.on ? w.start : 0, w.on ? w.end : undefined).map((e) => (
                      <tr key={e.date} className="border-b border-border/10 font-mono" style={{ height: 22 }}>
                        <td className="py-0.5 pr-3">{e.date}</td>
                        <td className="py-0.5 px-2 text-right">{e.days}</td>
                        {e.readings.map((v, i) => {
                          const m = MEASURE_BY_ID.get(cfg.conditions[i]?.measure);
                          return <td key={i} className="py-0.5 px-2 text-right">{m ? formatReading(m, v) : "—"}</td>;
                        })}
                        {e.fwd.map((v, i) => <td key={i} className={`py-0.5 px-2 text-right ${tone(v)} ${e.counted[i] ? "" : "opacity-50"}`}>{pct(v)}</td>)}
                      </tr>
                    ))}
                    {w.on && <SpacerRow height={w.padBottom} colSpan={2 + current.readings.length + horizons.length} />}
                  </tbody>
                </table>
              )}
            </TableWindow>
          )}
          <div className="text-[10px] text-muted-foreground">Faded returns overlap an earlier episode's window, so the statistics leave them out.</div>

          {current.nearMisses.length > 0 && (
            <div data-testid="analogs-near">
              <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider mb-1">Near misses: matched all but one</div>
              <TableWindow count={current.nearMisses.length} rowHeight={22}>
                {(w) => (
                  <table className="text-[11px] w-full">
                    <thead className="sticky top-0 z-20 bg-background [&_th]:bg-background">
                      <tr className="text-muted-foreground text-left border-b border-border/40">
                        {hth("date", "Date", "A date that matched every condition but one.", "left")}
                        {hth("missed", "Missed condition", "The one condition this date failed.", "left")}
                        {horizons.map((h) => <Fragment key={h.bars}>{hth(`fwd-${h.label}`, `Fwd ${h.label} ${U}`, `Return over ${h.label} from this date.`)}</Fragment>)}
                      </tr>
                    </thead>
                    <tbody>
                      {w.on && <SpacerRow height={w.padTop} colSpan={2 + horizons.length} />}
                      {current.nearMisses.slice(w.on ? w.start : 0, w.on ? w.end : undefined).map((e) => (
                        <tr key={e.date} className="border-b border-border/10" style={{ height: 22 }}>
                          <td className="py-0.5 pr-3 font-mono">{e.date}</td>
                          <td className="py-0.5 px-2">{e.missed}</td>
                          {e.fwd.map((v, i) => <td key={i} className={`py-0.5 px-2 text-right font-mono ${tone(v)}`}>{pct(v)}</td>)}
                        </tr>
                      ))}
                      {w.on && <SpacerRow height={w.padBottom} colSpan={2 + horizons.length} />}
                    </tbody>
                  </table>
                )}
              </TableWindow>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

