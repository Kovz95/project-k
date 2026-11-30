// Correlation › Regression: "if X moves this much, how much does Y move?" for any two
// metrics, on one name or pooled over a group (docs/metric-regression-plan.md).
// Kernel: lib/metricRegression (worker); loader: lib/metricRegressionLoad.
import { metricCoverageSymbols } from "@/lib/useMetricCoverage";
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { Download, Loader2, Play, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { GroupScopeControl } from "@/components/GroupScopeControl";
import { Hinted, HintExplainer } from "@/components/Hinted";
import { HintTh } from "@/components/ValidateTable";
import MetricChangeControl from "@/components/MetricChangeControl";
import { PagePresets } from "@/components/PagePresets";
import { U as UnifiedTickerPicker } from "@/components/UnifiedTickerPicker";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { useTableSort, SortHeader } from "@/lib/useTableSort";
import { useGroupScope } from "@/lib/useGroupScope";
import { scopeLabel, type ScopeRow } from "@/lib/groupScope";
import { createSweepPool, untilAborted } from "@/lib/sweepPool";
import type { MacroSeriesMeta } from "@/lib/macroStatic";
import type { TickerMeta } from "@/lib/fetchWorkbookTickers";
import type { Hint } from "@/lib/hints/types";
import { normalizeMetricParam, type ChangeMode } from "@shared/metricChange";
import { loadRegression, regDefaultChange, rollKindOf, type RegLoad, type RegSpec } from "@/lib/metricRegressionLoad";
import {
  modelToMove, moveToModel, moveWarning, predict, regVerdict, runRegression, similarMoves, stepOf, thinReason,
  type Fit, type NameSlope, type RegCfg, type RegResult, type RegSide, type RegWindow,
} from "@/lib/metricRegression";

export interface RegressionCfg {
  xKind: "metric" | "macro" | "ticker";
  xMetric: string;
  xChange?: ChangeMode;
  xMacro: string;
  xTicker: string;
  xTickerMetric: string;
  xTickerChange?: ChangeMode;
  yMetric: string;
  yChange?: ChangeMode;
  /** The typed move in X. */
  move: number;
  names: "group" | "one";
  focus: string;
  window: RegWindow;
  lag: number;
  peers: boolean;
  trim: number;
  side: RegCfg["side"];
  fromYear: number | null;
  roll: boolean;
  scope?: any;
}
export const DEFAULT_REGRESSION: RegressionCfg = {
  xKind: "metric", xMetric: "FFO FY2", xMacro: "DGS10", xTicker: "SPY", xTickerMetric: "close", yMetric: "P/FFO FY2", move: 1,
  names: "group", focus: "", window: 1, lag: 0, peers: true, trim: 0.02, side: "all", fromYear: null, roll: true,
};
/** A stored config over the defaults, junk dropped. */
export function normalizeRegression(v: any): RegressionCfg {
  const o = v && typeof v === "object" ? v : {}, d = DEFAULT_REGRESSION;
  const str = (x: any, f: string) => (typeof x === "string" && x.trim() ? x : f);
  const ch = (x: any): ChangeMode | undefined => (x === "pct" || x === "level" ? x : undefined);
  return {
    xKind: ["metric", "macro", "ticker"].includes(o.xKind) ? o.xKind : d.xKind,
    xMetric: str(o.xMetric, d.xMetric), xChange: ch(o.xChange), xMacro: str(o.xMacro, d.xMacro), xTicker: str(o.xTicker, d.xTicker),
    xTickerMetric: str(o.xTickerMetric, d.xTickerMetric), xTickerChange: ch(o.xTickerChange), yMetric: str(o.yMetric, d.yMetric), yChange: ch(o.yChange),
    move: Number.isFinite(o.move) ? o.move : d.move, names: o.names === "one" ? "one" : "group", focus: typeof o.focus === "string" ? o.focus : "",
    window: [1, 3, 6, 12].includes(o.window) ? o.window : d.window, lag: Number.isInteger(o.lag) && Math.abs(o.lag) <= 6 ? o.lag : 0,
    peers: typeof o.peers === "boolean" ? o.peers : d.peers, trim: [0, 0.01, 0.02, 0.05, 0.1].includes(o.trim) ? o.trim : d.trim,
    side: ["all", "up", "down"].includes(o.side) ? o.side : "all", fromYear: Number.isInteger(o.fromYear) ? o.fromYear : null,
    roll: typeof o.roll === "boolean" ? o.roll : d.roll, scope: o.scope,
  };
}

const U = (s: RegSide) => (s.unit === "" ? " units" : s.unit);
/** Enough digits to read, few enough to scan. */
const num = (v: number) => { const a = Math.abs(v); return v.toFixed(a >= 100 ? 0 : a >= 10 ? 1 : a >= 0.005 || a === 0 ? 2 : 4); };
/** The typed move, as typed. */
const typed = (v: number, unit: string) => `${v > 0 ? "+" : ""}${Number(v.toFixed(4))}${unit}`;
const signed = (v: number | null | undefined, unit: string) => (v == null || !Number.isFinite(v) ? "—" : `${v > 0 ? "+" : ""}${num(v)}${unit}`);
const th = (col: string, label: string, hint: Hint | string, align: "left" | "right" = "right") => <HintTh col={col} label={label} hint={hint} align={align} className="py-1" hintId={`corr-reg-col-${col}`} />;
const WINDOWS: { v: RegWindow; label: string }[] = [{ v: 1, label: "1M" }, { v: 3, label: "3M" }, { v: 6, label: "6M" }, { v: 12, label: "12M" }];
const YEARS: { v: number | null; label: string }[] = [{ v: null, label: "All years" }, { v: 15, label: "Last 15y" }, { v: 10, label: "Last 10y" }, { v: 5, label: "Last 5y" }];
const sel = "h-7 bg-background border border-border rounded text-[11px] px-1";
const lab = "flex flex-col gap-0.5 text-[10px] text-muted-foreground";

// ── Charts (one series each) ─────────────────────────────────────────────────
function useHover() { const [h, setH] = useState<number | null>(null); return { h, on: (i: number) => ({ onMouseEnter: () => setH(i), onMouseLeave: () => setH(null), onFocus: () => setH(i), onBlur: () => setH(null) }) }; }

/** Average Y move by size of X move, with the fitted line. */
function BinChart({ r, x, y }: { r: RegResult; x: RegSide; y: RegSide }) {
  const { h, on } = useHover();
  const W = 520, H = 230, L = 52, R = 10, T = 10, B = 30;
  if (r.bins.length < 4 || !r.total) return <div className="text-[11px] text-muted-foreground">Too few observations to chart.</div>;
  const xs = r.bins.map((b) => b.x), ys = r.bins.flatMap((b) => [b.y - 2 * b.se, b.y + 2 * b.se]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), pad = (x1 - x0) * 0.06 || 1;
  const y0 = Math.min(0, ...ys), y1 = Math.max(0, ...ys);
  const px = (v: number) => L + ((v - (x0 - pad)) / (x1 - x0 + 2 * pad)) * (W - L - R);
  const py = (v: number) => T + (1 - (v - y0) / (y1 - y0 || 1)) * (H - T - B);
  const hov = h != null ? r.bins[h] : null;
  return (
    <div className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full max-w-[560px]" role="img" aria-label="Average Y move by X move" data-testid="corr-reg-bins">
        <line x1={L} x2={W - R} y1={py(0)} y2={py(0)} stroke="currentColor" opacity={0.2} />
        {x0 < 0 && x1 > 0 && <line x1={px(0)} x2={px(0)} y1={T} y2={H - B} stroke="currentColor" opacity={0.12} />}
        {[y0, y1].map((v) => <text key={v} x={L - 5} y={py(v) + 3} fontSize="9" textAnchor="end" className="fill-muted-foreground">{signed(v, U(y))}</text>)}
        {[x0, x1].map((v) => <text key={v} x={px(v)} y={H - B + 12} fontSize="9" textAnchor="middle" className="fill-muted-foreground">{signed(v, U(x))}</text>)}
        <text x={(L + W - R) / 2} y={H - 4} fontSize="9" textAnchor="middle" className="fill-muted-foreground">{x.label} move{r.peers ? " vs peers" : ""}</text>
        <g className="text-sky-400">
          <line x1={px(x0)} x2={px(x1)} y1={py(r.total.b * x0)} y2={py(r.total.b * x1)} stroke="currentColor" strokeWidth={2} opacity={0.55} />
          {r.bins.map((b, i) => (
            <g key={i}>
              <line x1={px(b.x)} x2={px(b.x)} y1={py(b.y - 2 * b.se)} y2={py(b.y + 2 * b.se)} stroke="currentColor" strokeWidth={1} opacity={0.6} />
              <circle cx={px(b.x)} cy={py(b.y)} r={h === i ? 5.5 : 4} fill="currentColor" className="stroke-background" strokeWidth={2} />
              <circle cx={px(b.x)} cy={py(b.y)} r={12} fill="transparent" tabIndex={0} {...on(i)} />
            </g>
          ))}
        </g>
      </svg>
      {hov && (
        <div className="pointer-events-none absolute top-1 right-1 rounded border border-border bg-popover px-2 py-1 text-[10px] text-popover-foreground shadow" data-testid="corr-reg-bins-tip">
          X {signed(hov.x, U(x))} → Y {signed(hov.y, U(y))} <span className="text-muted-foreground">(± {num(2 * hov.se)}, {hov.n.toLocaleString()} obs)</span>
        </div>
      )}
    </div>
  );
}

/** Slope at each lead / lag, with its likely range. */
function TimingChart({ r, x, y, win }: { r: RegResult; x: RegSide; y: RegSide; win: RegWindow }) {
  const { h, on } = useHover();
  const W = 420, H = 230, L = 52, R = 10, T = 10, B = 30, s = stepOf(x);
  const pts = r.timing.map((t) => (t.fit ? { lag: t.lag, b: t.fit.b * s.step, lo: t.fit.lo * s.step, hi: t.fit.hi * s.step } : { lag: t.lag, b: NaN, lo: NaN, hi: NaN }));
  const ok = pts.filter((p) => Number.isFinite(p.b));
  if (ok.length < 2) return <div className="text-[11px] text-muted-foreground">Too few windows to compare timing.</div>;
  const y0 = Math.min(0, ...ok.map((p) => p.lo)), y1 = Math.max(0, ...ok.map((p) => p.hi));
  const px = (i: number) => L + ((i + 0.5) / pts.length) * (W - L - R);
  const py = (v: number) => T + (1 - (v - y0) / (y1 - y0 || 1)) * (H - T - B);
  const hov = h != null ? pts[h] : null;
  const say = (lag: number) => (lag === 0 ? "same window" : lag > 0 ? `Y ${lag * win}M after X` : `Y ${-lag * win}M before X`);
  return (
    <div className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full max-w-[460px]" role="img" aria-label="Slope by timing" data-testid="corr-reg-timing">
        <line x1={L} x2={W - R} y1={py(0)} y2={py(0)} stroke="currentColor" opacity={0.2} />
        {[y0, y1].map((v) => <text key={v} x={L - 5} y={py(v) + 3} fontSize="9" textAnchor="end" className="fill-muted-foreground">{signed(v, U(y))}</text>)}
        {pts.map((p, i) => <text key={p.lag} x={px(i)} y={H - B + 12} fontSize="9" textAnchor="middle" className="fill-muted-foreground">{p.lag === 0 ? "same" : `${p.lag > 0 ? "+" : "−"}${Math.abs(p.lag) * win}M`}</text>)}
        <text x={(L + W - R) / 2} y={H - 4} fontSize="9" textAnchor="middle" className="fill-muted-foreground">Y measured before (−) or after (+) X moved</text>
        <g className="text-sky-400">
          {pts.map((p, i) => Number.isFinite(p.b) && (
            <g key={p.lag}>
              <line x1={px(i)} x2={px(i)} y1={py(p.lo)} y2={py(p.hi)} stroke="currentColor" strokeWidth={1} opacity={0.6} />
              <circle cx={px(i)} cy={py(p.b)} r={h === i ? 5.5 : 4} fill="currentColor" className="stroke-background" strokeWidth={2} />
              <rect x={px(i) - 16} y={T} width={32} height={H - T - B} fill="transparent" tabIndex={0} {...on(i)} />
            </g>
          ))}
        </g>
      </svg>
      {hov && Number.isFinite(hov.b) && (
        <div className="pointer-events-none absolute top-1 right-1 rounded border border-border bg-popover px-2 py-1 text-[10px] text-popover-foreground shadow">
          {say(hov.lag)}: {signed(hov.b, U(y))} per {s.label} <span className="text-muted-foreground">({signed(hov.lo, U(y))} to {signed(hov.hi, U(y))})</span>
        </div>
      )}
    </div>
  );
}

// ── Per-name table ───────────────────────────────────────────────────────────
const NAME_COLS = ["id", "n", "b", "se", "t", "shrunk", "weight"] as const;
function NameTable({ r, x, y, focus, move }: { r: RegResult; x: RegSide; y: RegSide; focus: string; move: number }) {
  const s = stepOf(x), k = s.step;
  const dx = moveToModel(move, x);
  const cols = useMemo<FilterColumn<NameSlope>[]>(() => [
    { key: "id", type: "text", label: "Name", get: (n) => n.id },
    { key: "n", type: "num", label: "Observations", get: (n) => n.n },
    { key: "b", type: "num", label: "Own slope", get: (n) => n.b * k },
    { key: "se", type: "num", label: "Standard error", get: (n) => n.se * k },
    { key: "t", type: "num", label: "t-stat", get: (n) => n.t },
    { key: "shrunk", type: "num", label: "Pulled slope", get: (n) => n.shrunk * k },
    { key: "weight", type: "num", label: "Weight on own history", get: (n) => n.weight * 100 },
  ], [k]);
  const cf = useColumnFilters(cols, { persistKey: "corr-regression" });
  const sort = useTableSort<NameSlope>("shrunk", "desc", "desc", "corr-regression");
  const rows = useMemo(() => sort.apply(cf.apply(r.names), (n, key) => cols.find((c) => c.key === key)?.get(n) as any), [r.names, cf, sort, cols]);
  const head: Record<(typeof NAME_COLS)[number], { label: string; hint: Hint | string }> = {
    id: { label: "Name", hint: "The stock." },
    n: { label: "Observations", hint: "This name's own windows in the fit." },
    b: { label: `Own slope per ${s.label}`, hint: { does: `What this name's own history says Y does for ${s.label} in X${r.peers ? ", against the other names that window" : ""}.`, read: "Usually noisy on its own. Compare its size with the standard error." } },
    se: { label: "Standard error", hint: "How uncertain the own slope is. About two of these either side is the likely range." },
    t: { label: "t-stat", hint: "Own slope divided by its standard error." },
    shrunk: { label: `Pulled slope per ${s.label}`, hint: { does: "The own slope moved toward the group average by how noisy it is.", read: "The better single-name estimate when a name's history is short or erratic." } },
    weight: { label: "Weight on own history", hint: "How much of the pulled slope comes from this name's own history; the rest is the group average." },
  };
  const csv = () => {
    const lines = rows.map((n) => [n.id, n.n, n.b * k, n.se * k, n.t, n.shrunk * k, n.weight].join(","));
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([[`name,observations,own_slope,se,t,pulled_slope,own_weight`, ...lines].join("\n")], { type: "text/csv" })); a.download = "regression_names.csv"; a.click();
  };
  return (
    <div className="space-y-1" data-testid="corr-reg-names">
      <div className="flex items-center gap-2 flex-wrap">
        <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">By name</div>
        {r.realSpread != null && <span className="text-[10px] text-muted-foreground">About {(r.realSpread * 100).toFixed(0)}% of the spread across names is real; the rest is noise.</span>}
        <Hinted id="corr-reg-csv"><Button size="sm" variant="outline" className="h-6 px-2 text-[10px] ml-auto" onClick={csv} data-testid="corr-reg-csv"><Download className="w-3 h-3 mr-1" />CSV</Button></Hinted>
      </div>
      <ColumnFilterBar cf={cf} shown={rows.length} total={r.names.length} />
      <div className="max-h-[420px] overflow-auto">
        <table className="text-[11px] w-full">
          <thead className="sticky top-0 z-20 bg-background [&_th]:bg-background">
            <tr className="text-muted-foreground border-b border-border/40">
              {NAME_COLS.map((c) => (
                <th key={c} className={`py-1 px-2 font-medium align-bottom ${c === "id" ? "text-left" : "text-right"}`} data-col={c}>
                  <SortHeader label={<span className="inline-block whitespace-normal leading-tight max-w-[8rem]">{head[c].label}</span>} columnKey={c} sort={sort} align={c === "id" ? "left" : "right"} hint={head[c].hint} hintId={`corr-reg-name-${c}`} filter={<ColumnFilterButton cf={cf} columnKey={c} rows={r.names} />} />
                </th>
              ))}
              {th("pred", `Y if X moves ${typed(move, U(x))}`, "The pulled slope applied to the move you typed.")}
            </tr>
          </thead>
          <tbody>
            {rows.map((n) => (
              <tr key={n.id} className={`border-b border-border/10 font-mono ${n.id === focus ? "bg-primary/10 font-semibold" : ""}`} data-testid={`corr-reg-name-row-${n.id}`}>
                <td className="py-0.5 px-2 text-left">{n.id}</td>
                <td className="py-0.5 px-2 text-right">{n.n}</td>
                <td className="py-0.5 px-2 text-right">{signed(n.b * k, U(y))}</td>
                <td className="py-0.5 px-2 text-right text-muted-foreground">{num(n.se * k)}</td>
                <td className="py-0.5 px-2 text-right">{n.t.toFixed(1)}</td>
                <td className="py-0.5 px-2 text-right font-semibold">{signed(n.shrunk * k, U(y))}</td>
                <td className="py-0.5 px-2 text-right">{(n.weight * 100).toFixed(0)}%</td>
                <td className="py-0.5 px-2 text-right">{signed(Number.isFinite(dx) ? modelToMove(n.shrunk * dx, y) : null, U(y))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ── Panel ────────────────────────────────────────────────────────────────────
export function RegressionPanel({ cfg, onChange, tickers, macro }: {
  cfg: RegressionCfg;
  onChange: (next: RegressionCfg | ((cur: RegressionCfg) => RegressionCfg)) => void;
  tickers: TickerMeta[];
  macro: MacroSeriesMeta[];
}) {
  const patch = useCallback((p: Partial<RegressionCfg>) => onChange((c) => ({ ...c, ...p })), [onChange]);
  const group = useGroupScope(tickers as unknown as ScopeRow[], "corr-reg-group");
  const restored = useRef(false);
  const lastScope = useRef("");
  useEffect(() => {
    if (!restored.current) { restored.current = true; if (cfg.scope) { lastScope.current = JSON.stringify(cfg.scope); group.hydrate(cfg.scope); } return; }
    const s = group.serialize(), key = JSON.stringify(s);
    if (key !== lastScope.current) { lastScope.current = key; patch({ scope: s }); }
  }, [group.serialize]); // eslint-disable-line react-hooks/exhaustive-deps
  // A workspace or preset brought a different group.
  useEffect(() => {
    if (!restored.current || !cfg.scope) return;
    const key = JSON.stringify(cfg.scope);
    if (key !== lastScope.current) { lastScope.current = key; group.hydrate(cfg.scope); }
  }, [cfg.scope]); // eslint-disable-line react-hooks/exhaustive-deps

  const focus = cfg.focus.trim().toUpperCase();
  const members = useMemo(() => {
    const list = cfg.names === "one" ? [] : group.members.map((m) => ({ ticker: m.inWorkbook ? String(m.ticker) : scopeLabel(m), label: scopeLabel(m), inWorkbook: !!m.inWorkbook }));
    if (focus && !list.some((m) => m.label.toUpperCase() === focus)) {
      const t = tickers.find((x) => String(x.ticker).toUpperCase() === focus);
      list.push({ ticker: t ? String(t.ticker) : focus, label: t ? String(t.ticker) : focus, inWorkbook: !!t });
    }
    return list;
  }, [cfg.names, group.members, focus, tickers]);

  const spec = useMemo<RegSpec>(() => ({
    x: cfg.xKind === "macro" ? { kind: "macro", id: cfg.xMacro }
      : cfg.xKind === "ticker" ? { kind: "ticker", ticker: cfg.xTicker, metric: cfg.xTickerMetric, change: cfg.xTickerChange }
      : { kind: "metric", metric: cfg.xMetric, change: cfg.xChange },
    y: { metric: cfg.yMetric, change: cfg.yChange }, roll: cfg.roll,
  }), [cfg.xKind, cfg.xMacro, cfg.xTicker, cfg.xTickerMetric, cfg.xTickerChange, cfg.xMetric, cfg.xChange, cfg.yMetric, cfg.yChange, cfg.roll]);
  const loadKey = useMemo(() => JSON.stringify([spec, members.map((m) => m.label)]), [spec, members]);
  const statKey = JSON.stringify([cfg.window, cfg.lag, cfg.peers, cfg.trim, cfg.side, cfg.fromYear]);

  const loadRef = useRef<{ key: string; load: RegLoad } | null>(null);
  const [out, setOut] = useState<{ key: string; stat: string; load: RegLoad; r: RegResult } | null>(null);
  const [running, setRunning] = useState("");
  const [error, setError] = useState("");
  const abortRef = useRef<AbortController | null>(null);

  const run = useCallback(async () => {
    abortRef.current?.abort();
    const ctl = new AbortController();
    abortRef.current = ctl;
    setError("");
    const pool = createSweepPool(() => new Worker(new URL("../workers/metricRegression.worker.ts", import.meta.url), { type: "module" }), 1);
    try {
      if (loadRef.current?.key !== loadKey) {
        setRunning("Loading…");
        const load = await untilAborted(loadRegression(spec, members, (d, t) => { if (!ctl.signal.aborted) setRunning(`Loading ${d} of ${t} names`); }, () => ctl.signal.aborted), ctl.signal);
        loadRef.current = { key: loadKey, load };
      }
      const load = loadRef.current.load;
      if (load.minWindow > cfg.window) throw new Error(`One of these metrics updates quarterly. Use ${load.minWindow}-month windows or longer.`);
      setRunning("Fitting and testing…");
      const now = new Date().getUTCFullYear();
      const rc: RegCfg = { window: cfg.window, lag: cfg.lag, peers: cfg.peers && cfg.names === "group", trim: cfg.trim, side: cfg.side, fromYear: cfg.fromYear == null ? null : now - cfg.fromYear + 1, shifts: 120 };
      const r = await untilAborted(pool.run<RegResult>({ type: "run", data: load.data, cfg: rc }, async () => runRegression(load.data, rc)) as Promise<RegResult>, ctl.signal);
      setOut({ key: loadKey, stat: statKey, load, r });
    } catch (e: any) {
      if (e?.name !== "AbortError") setError(e?.message ?? "The run failed.");
    } finally {
      pool.terminate();
      if (abortRef.current === ctl) { abortRef.current = null; setRunning(""); }
    }
  }, [loadKey, statKey, spec, members, cfg.window, cfg.lag, cfg.peers, cfg.trim, cfg.side, cfg.fromYear, cfg.names]);
  useEffect(() => () => abortRef.current?.abort(), []);
  // Same data, different settings: refit without another click.
  useEffect(() => {
    if (!out || out.key !== loadKey || out.stat === statKey) return;
    const t = setTimeout(() => void run(), 300);
    return () => clearTimeout(t);
  }, [statKey, loadKey, out, run]);

  const current = out && out.key === loadKey && out.stat === statKey ? out : null;
  const x = current?.load.data.x, y = current?.load.data.y, r = current?.r;
  const move = useDeferredValue(cfg.move);
  const similar = useMemo(() => {
    if (!r || !x) return null;
    const dx = moveToModel(move, x);
    return Number.isFinite(dx) && dx !== 0 ? similarMoves(r.obs, r.peers, dx) : null;
  }, [r, x, move]);

  const canRoll = !!(rollKindOf(cfg.yMetric) || (cfg.xKind === "metric" && rollKindOf(cfg.xMetric)));
  const xName = cfg.xKind === "macro" ? macro.find((m) => m.id === cfg.xMacro)?.label ?? cfg.xMacro : cfg.xKind === "ticker" ? `${cfg.xTicker} ${normalizeMetricParam(cfg.xTickerMetric) === "close" ? "price" : cfg.xTickerMetric}` : normalizeMetricParam(cfg.xMetric) === "close" ? "Price" : cfg.xMetric;
  const unitGuess = x && current ? U(x) : cfg.xKind === "macro" ? (["%", "bps"].includes(macro.find((m) => m.id === cfg.xMacro)?.unit ?? "") ? "bp" : "%") : (cfg.xKind === "ticker" ? cfg.xTickerChange ?? regDefaultChange(cfg.xTickerMetric) : cfg.xChange ?? regDefaultChange(cfg.xMetric)) === "pct" ? "%" : "";
  const ready = (cfg.names === "group" ? members.length > 0 : !!focus) && !!cfg.yMetric;

  const own = r && focus ? r.names.find((n) => n.id.toUpperCase() === focus) : undefined;
  const pred = r?.total && x && y ? predict(r.total, move, x, y) : null;
  const restP = r?.rest && x && y ? predict(r.rest, move, x, y) : null;
  const arith = r?.arithmetic && x && y ? predict({ b: r.arithmetic.b, lo: r.arithmetic.b, hi: r.arithmetic.b }, move, x, y) : null;
  const range = (f: Fit | null | undefined) => (f && x && y ? `${signed(f.lo * stepOf(x).step, U(y))} to ${signed(f.hi * stepOf(x).step, U(y))}` : "—");
  const slopeTxt = (f: Fit | null | undefined) => (f && x && y ? signed(f.b * stepOf(x).step, U(y)) : "—");

  const statRows: { id: string; label: string; f: Fit | null | undefined; note?: string; txt?: string }[] = r ? [
    { id: "total", label: "All of it", f: r.total, note: "The answer above." },
    ...(r.rest ? [
      { id: "arith", label: "Arithmetic only", f: r.arithmetic, note: "Y contains X, so this part is certain and says nothing about behaviour." },
      { id: "rest", label: `The rest (${current!.load.restName})`, f: r.rest, note: "What actually reacted." },
    ] : []),
    { id: "up", label: "X rises only", f: r.up },
    { id: "down", label: "X falls only", f: r.down },
    { id: "early", label: `Before ${r.splitAt}${r.rest ? ", the rest" : ""}`, f: r.early },
    { id: "late", label: `From ${r.splitAt}${r.rest ? ", the rest" : ""}`, f: r.late },
  ] : [];

  return (
    <div className="h-full overflow-y-auto p-3 space-y-3" data-testid="corr-reg-panel">
      <div className="flex items-center gap-2 flex-wrap">
        <h2 className="text-sm font-semibold">Regression</h2>
        <span className="text-[11px] text-muted-foreground">If one metric moves this much, how much does another move?</span>
        <HintExplainer id="corr-reg-how" />
        <div className="ml-auto">
          <PagePresets storageKey="reit-viz:corr-regression:presets" label="Saved setups" testIdPrefix="corr-reg-presets" capture={() => cfg} apply={(c: any) => onChange(normalizeRegression(c))} />
        </div>
      </div>

      <div className="flex items-end gap-2 flex-wrap">
        <label className={lab}>If
          <Hinted id="corr-reg-xkind">
            <select value={cfg.xKind} onChange={(e) => patch({ xKind: e.target.value as RegressionCfg["xKind"] })} className={sel} data-testid="corr-reg-xkind">
              <option value="metric">each stock's own</option><option value="macro">a macro series</option><option value="ticker">one ticker's</option>
            </select>
          </Hinted>
        </label>
        {cfg.xKind === "metric" && (
          <div className={lab}>X metric
            <MetricChangeControl metric={cfg.xMetric} changeMode={cfg.xChange ?? regDefaultChange(cfg.xMetric)} onChange={(v) => patch(normalizeMetricParam(v.metric) === normalizeMetricParam(cfg.xMetric) ? { xChange: v.changeMode } : { xMetric: v.metric, xChange: undefined })} testIdPrefix="corr-reg-x" />
          </div>
        )}
        {cfg.xKind === "macro" && (
          <label className={lab}>Series
            <Hinted id="corr-reg-macro">
              <select value={cfg.xMacro} onChange={(e) => patch({ xMacro: e.target.value })} className={`${sel} max-w-[260px]`} data-testid="corr-reg-macro">
                {[...new Set(macro.map((m) => m.category))].map((cat) => (
                  <optgroup key={cat} label={cat}>{macro.filter((m) => m.category === cat).map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</optgroup>
                ))}
              </select>
            </Hinted>
          </label>
        )}
        {cfg.xKind === "ticker" && (
          <>
            <div className="w-44"><UnifiedTickerPicker tickers={tickers} value={cfg.xTicker} onChange={(t: string) => patch({ xTicker: t })} label="Ticker" testId="corr-reg-xticker" /></div>
            <div className={lab}>Its metric
              <MetricChangeControl pickerProps={{ symbols: metricCoverageSymbols(cfg.xTicker) }} metric={cfg.xTickerMetric} changeMode={cfg.xTickerChange ?? regDefaultChange(cfg.xTickerMetric)} onChange={(v) => patch(normalizeMetricParam(v.metric) === normalizeMetricParam(cfg.xTickerMetric) ? { xTickerChange: v.changeMode } : { xTickerMetric: v.metric, xTickerChange: undefined })} testIdPrefix="corr-reg-xt" />
            </div>
          </>
        )}
        <label className={lab}>moves by
          <span className="inline-flex items-center gap-1">
            <Hinted id="corr-reg-move"><Input type="number" step="any" value={Number.isFinite(cfg.move) ? cfg.move : ""} onChange={(e) => { const v = Number(e.target.value); if (e.target.value !== "" && Number.isFinite(v)) patch({ move: v }); }} className="h-7 w-20 text-[11px] font-mono" data-testid="corr-reg-move" /></Hinted>
            <span className="font-mono text-[11px] text-foreground" data-testid="corr-reg-move-unit">{unitGuess.trim()}</span>
          </span>
        </label>
        <div className={lab}>how much does this move?
          <MetricChangeControl metric={cfg.yMetric} changeMode={cfg.yChange ?? regDefaultChange(cfg.yMetric)} onChange={(v) => patch(normalizeMetricParam(v.metric) === normalizeMetricParam(cfg.yMetric) ? { yChange: v.changeMode } : { yMetric: v.metric, yChange: undefined })} testIdPrefix="corr-reg-y" />
        </div>
        {running ? (
          <Hinted id="corr-reg-cancel"><Button size="sm" variant="outline" className="h-7 text-xs gap-1" onClick={() => abortRef.current?.abort()} data-testid="corr-reg-cancel"><Square className="w-3 h-3" /> Cancel</Button></Hinted>
        ) : (
          <Hinted id="corr-reg-run"><Button size="sm" className="h-7 text-xs gap-1" disabled={!ready} onClick={() => void run()} data-testid="corr-reg-run"><Play className="w-3 h-3" /> Run</Button></Hinted>
        )}
        {running && <span className="text-[11px] text-muted-foreground inline-flex items-center gap-1" data-testid="corr-reg-running"><Loader2 className="w-3 h-3 animate-spin" />{running}</span>}
      </div>

      <div className="flex items-end gap-2 flex-wrap">
        <label className={lab}>Window
          <Hinted id="corr-reg-window"><select value={cfg.window} onChange={(e) => patch({ window: Number(e.target.value) as RegWindow })} className={sel} data-testid="corr-reg-window">{WINDOWS.map((w) => <option key={w.v} value={w.v}>{w.label}</option>)}</select></Hinted>
        </label>
        <label className={lab}>X leads by (windows)
          <Hinted id="corr-reg-lag"><select value={cfg.lag} onChange={(e) => patch({ lag: Number(e.target.value) })} className={sel} data-testid="corr-reg-lag">{[-3, -2, -1, 0, 1, 2, 3].map((l) => <option key={l} value={l}>{l === 0 ? "0 (same)" : l > 0 ? `+${l}` : l}</option>)}</select></Hinted>
        </label>
        <label className={lab}>Outliers
          <Hinted id="corr-reg-trim"><select value={cfg.trim} onChange={(e) => patch({ trim: Number(e.target.value) })} className={sel} data-testid="corr-reg-trim"><option value={0}>keep all</option><option value={0.01}>drop biggest 1% of X moves</option><option value={0.02}>drop biggest 2%</option><option value={0.05}>drop biggest 5%</option><option value={0.1}>drop biggest 10%</option></select></Hinted>
        </label>
        <label className={lab}>Moves
          <Hinted id="corr-reg-side"><select value={cfg.side} onChange={(e) => patch({ side: e.target.value as RegCfg["side"] })} className={sel} data-testid="corr-reg-side"><option value="all">rises and falls</option><option value="up">X rises only</option><option value="down">X falls only</option></select></Hinted>
        </label>
        <label className={lab}>History
          <Hinted id="corr-reg-years"><select value={cfg.fromYear ?? ""} onChange={(e) => patch({ fromYear: e.target.value === "" ? null : Number(e.target.value) })} className={sel} data-testid="corr-reg-years">{YEARS.map((v) => <option key={v.label} value={v.v ?? ""}>{v.label}</option>)}</select></Hinted>
        </label>
        <Hinted id="corr-reg-peers"><label className="inline-flex items-center gap-1 text-[11px] h-7"><input type="checkbox" checked={cfg.peers && cfg.names === "group" && cfg.xKind === "metric"} disabled={cfg.names === "one" || cfg.xKind !== "metric"} onChange={(e) => patch({ peers: e.target.checked })} data-testid="corr-reg-peers" /> vs peers</label></Hinted>
        <Hinted id="corr-reg-roll"><label className="inline-flex items-center gap-1 text-[11px] h-7"><input type="checkbox" checked={cfg.roll && canRoll} disabled={!canRoll} onChange={(e) => patch({ roll: e.target.checked })} data-testid="corr-reg-roll" /> fiscal-year roll removed</label></Hinted>
      </div>

      <div className="flex items-end gap-2 flex-wrap">
        <label className={lab}>Names
          <Hinted id="corr-reg-scope"><select value={cfg.names} onChange={(e) => patch({ names: e.target.value as RegressionCfg["names"] })} className={sel} data-testid="corr-reg-scope"><option value="group">pool a group</option><option value="one">one name only</option></select></Hinted>
        </label>
        <div className="w-56"><UnifiedTickerPicker tickers={tickers} value={cfg.focus} onChange={(t: string) => patch({ focus: t })} label={cfg.names === "one" ? "Name" : "Highlight a name (optional)"} testId="corr-reg-focus" /></div>
        {cfg.focus && cfg.names === "group" && <Hinted id="corr-reg-focus-clear"><Button variant="ghost" size="sm" className="h-7 px-2 text-[10px]" onClick={() => patch({ focus: "" })} data-testid="corr-reg-focus-clear">Clear</Button></Hinted>}
      </div>
      {cfg.names === "group" && <GroupScopeControl scope={group} pairs={false} saveBasket={false} />}

      {error && <div className="text-xs text-rose-400" data-testid="corr-reg-error">{error}</div>}
      {!current && !running && !error && <div className="text-xs text-muted-foreground" data-testid="corr-reg-idle">{out ? "Settings changed. Press Run for new results." : cfg.names === "one" && !focus ? "Pick a name, then press Run." : "Press Run to fit it."}</div>}

      {current && r && x && y && (
        <div className={`space-y-3 ${running ? "opacity-60" : ""}`} data-testid="corr-reg-results">
          <div className="rounded border border-border/40 bg-card/30 p-3 space-y-1.5">
            {pred ? (
              <div className="text-base leading-snug" data-testid="corr-reg-answer">
                If <b>{xName}</b> moves <b className="font-mono">{typed(move, U(x))}</b>, <b>{y.label}</b> moves about <b className="font-mono">{signed(pred.mid, U(y))}</b>
                <span className="text-sm text-muted-foreground"> (likely range {signed(pred.lo, U(y))} to {signed(pred.hi, U(y))})</span>
              </div>
            ) : <div className="text-sm text-yellow-400" data-testid="corr-reg-answer">{thinReason(r.total) ?? "That move isn't possible."}</div>}
            {restP && arith && (
              <div className="text-[12px]" data-testid="corr-reg-split">
                Arithmetic alone is {signed(arith.mid, U(y))}, because {y.label} is built from {x.label}. The rest ({current.load.restName}) is <b className="font-mono">{signed(restP.mid, U(y))}</b> ({signed(restP.lo, U(y))} to {signed(restP.hi, U(y))}).
              </div>
            )}
            <div className="text-[12px] text-muted-foreground" data-testid="corr-reg-verdict">{regVerdict(r)} {r.total && `X explains ${(r.total.r2 * 100).toFixed(1)}% of Y's moves${r.peers ? " vs peers" : ""}.`}</div>
            {moveWarning(move, x, r) && <div className="text-[12px] text-yellow-400" data-testid="corr-reg-warning">{moveWarning(move, x, r)}</div>}
            {similar && (
              <div className="text-[12px]" data-testid="corr-reg-similar">
                {similar.fit ? <>Past moves of about this size (half to double, {similar.n.toLocaleString()} of them): {signed(modelToMove(similar.fit.b * moveToModel(move, x), y), U(y))} ({signed(modelToMove(similar.fit.lo * moveToModel(move, x), y), U(y))} to {signed(modelToMove(similar.fit.hi * moveToModel(move, x), y), U(y))}).</>
                  : <span className="text-yellow-400">Only {similar.n} past moves of about this size, too few to check it on their own.</span>}
              </div>
            )}
            {focus && cfg.names === "group" && (
              <div className="text-[12px]" data-testid="corr-reg-focus-read">
                {own ? <><b>{own.id}</b>: its own history says {signed(modelToMove(own.b * moveToModel(move, x), y), U(y))} (± {num(Math.abs(2 * own.se * moveToModel(move, x)))}). Pulled toward the group for noise ({(own.weight * 100).toFixed(0)}% its own): <b className="font-mono">{signed(modelToMove(own.shrunk * moveToModel(move, x), y), U(y))}</b>.</>
                  : <span className="text-yellow-400">{focus} has too little history for its own slope.</span>}
              </div>
            )}
            <div className="text-[10px] text-muted-foreground" data-testid="corr-reg-basis">
              {r.total ? `${r.total.n.toLocaleString()} observations, ${r.total.names} name${r.total.names === 1 ? "" : "s"}, ${r.total.periods} non-overlapping ${cfg.window}-month windows, ${r.from} to ${r.to}` : ""}{r.peers ? ", each against the group that window" : cfg.names === "group" && cfg.peers && current.load.data.sharedX ? ", not vs peers (every name faces the same X)" : ""}. {x.unit === "%" || y.unit === "%" ? "% moves are fitted as log changes. " : ""}It measures how the two have moved together, not whether one causes the other.
            </div>
          </div>

          {current.load.notes.map((n) => <div key={n} className="text-[11px] text-yellow-400" data-testid="corr-reg-note">{n}</div>)}
          {current.load.skipped.length > 0 && <div className="text-[10px] text-yellow-400" data-testid="corr-reg-skipped">Left out, no usable history for both metrics ({current.load.skipped.length}): {current.load.skipped.slice(0, 12).join(", ")}{current.load.skipped.length > 12 ? "…" : ""}</div>}

          <div className="grid gap-3 xl:grid-cols-2">
            <div className="border border-border/30 rounded p-2">
              <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider mb-1">Average Y move by size of X move</div>
              <BinChart r={r} x={x} y={y} />
            </div>
            <div className="border border-border/30 rounded p-2">
              <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider mb-1">Timing: {r.rest ? "the rest" : "Y"} per {stepOf(x).label}, before and after X moves</div>
              <TimingChart r={r} x={x} y={y} win={cfg.window} />
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="text-[11px] w-full" data-testid="corr-reg-stats">
              <thead><tr className="text-muted-foreground border-b border-border/40">
                {th("what", "Cut", "Which part of the data or of Y the row measures.", "left")}
                {th("slope", `Y per ${stepOf(x).label} in X`, "The fitted slope, quoted per this step of X.")}
                {th("range", "Likely range", { does: "Where the true slope probably is (95%).", read: "A range that crosses zero means no clear link.", note: "Errors are clustered by window and by name, so a month that hits every name counts once." })}
                {th("t", "t-stat", "Slope divided by its standard error.")}
                {th("n", "Observations", "Name-windows in this row.")}
                {th("windows", "Separate windows", { does: "Distinct time windows.", read: "Names move together, so this is closer to the real sample size than the observations." })}
              </tr></thead>
              <tbody>
                {statRows.map((s) => (
                  <tr key={s.id} className={`border-b border-border/10 ${s.id === "total" ? "font-semibold" : ""}`} data-testid={`corr-reg-stat-${s.id}`}>
                    <td className="py-1 px-1.5">{s.label}{s.note && <span className="ml-1.5 text-[10px] font-normal text-muted-foreground">{s.note}</span>}</td>
                    <td className="py-1 px-1.5 text-right font-mono">{slopeTxt(s.f)}</td>
                    <td className="py-1 px-1.5 text-right font-mono">{range(s.f)}</td>
                    <td className="py-1 px-1.5 text-right font-mono">{s.f && Number.isFinite(s.f.t) && Math.abs(s.f.t) < 1000 ? s.f.t.toFixed(1) : "—"}</td>
                    <td className="py-1 px-1.5 text-right font-mono">{s.f?.n.toLocaleString() ?? "—"}</td>
                    <td className="py-1 px-1.5 text-right font-mono">{s.f?.periods ?? "—"}</td>
                  </tr>
                ))}
                <tr className="border-b border-border/10" data-testid="corr-reg-stat-robust"><td className="py-1 px-1.5">Far-off points counted less</td><td className="py-1 px-1.5 text-right font-mono">{signed(r.robust == null ? null : r.robust * stepOf(x).step, U(y))}</td><td colSpan={4} className="py-1 px-1.5 text-[10px] text-muted-foreground text-right">Close to "All of it" = no few points drive the answer.</td></tr>
                {r.placebo && <tr className="border-b border-border/10" data-testid="corr-reg-stat-placebo"><td className="py-1 px-1.5">Placebo: another name's X</td><td className="py-1 px-1.5 text-right font-mono">{signed(r.placebo.mean * stepOf(x).step, U(y))}</td><td colSpan={4} className="py-1 px-1.5 text-[10px] text-muted-foreground text-right">{r.rest ? "On the rest. " : ""}Should be about zero.</td></tr>}
                {r.luck && <tr className="border-b border-border/10" data-testid="corr-reg-stat-luck"><td className="py-1 px-1.5">Dates slid out of line</td><td className="py-1 px-1.5 text-right font-mono">{r.luck.strong} of {r.luck.samples}</td><td colSpan={4} className="py-1 px-1.5 text-[10px] text-muted-foreground text-right">{r.rest ? "On the rest. " : ""}How many slid versions were at least this strong. Fewer is better.</td></tr>}
              </tbody>
            </table>
          </div>

          <div className="overflow-x-auto">
            <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider mb-1">By size of the X move</div>
            <table className="text-[11px] w-full" data-testid="corr-reg-sizes">
              <thead><tr className="text-muted-foreground border-b border-border/40">
                {th("size", `X move (${U(x).trim()}, either way)`, "X moves grouped by size, rises and falls together.", "left")}
                {th("sslope", `Y per ${stepOf(x).label} in X`, { does: "The slope using only moves of this size.", read: "If it shrinks as moves grow, a big move does less per step than a small one. The smallest group is the noisiest." })}
                {th("srange", "Likely range", "95% range for that slope.")}
                {th("sn", "Observations", "Name-windows in this group.")}
              </tr></thead>
              <tbody>
                {r.buckets.map((b) => (
                  <tr key={b.label} className="border-b border-border/10"><td className="py-1 px-1.5">{b.label}</td><td className="py-1 px-1.5 text-right font-mono">{slopeTxt(b.fit)}</td><td className="py-1 px-1.5 text-right font-mono">{range(b.fit)}</td><td className="py-1 px-1.5 text-right font-mono">{b.n.toLocaleString()}</td></tr>
                ))}
              </tbody>
            </table>
            <div className="text-[10px] text-muted-foreground mt-1">
              Typical X move {num(r.size.p50)}{U(x)}; 90% are under {num(r.size.p90)}{U(x)}, 95% under {num(r.size.p95)}{U(x)}.{r.size.cutoff != null ? ` Moves over ${num(r.size.cutoff)}${U(x)} are left out (${r.size.dropped.toLocaleString()}).` : ""}
            </div>
          </div>

          {r.names.length > 1 && <NameTable r={r} x={x} y={y} focus={own?.id ?? ""} move={move} />}
        </div>
      )}
    </div>
  );
}
