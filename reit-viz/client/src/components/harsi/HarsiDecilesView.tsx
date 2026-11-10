// HARSI Optimizer › "MTF Deciles": weekly HARSI RSI decile × daily HARSI RSI
// decile → forward returns, as two 10 × 10 heatmaps side by side (own-history
// deciles and fixed RSI levels), with marginals, today's position of every
// name, and a cell drill-down. Engine: lib/harsiDeciles (in a worker).
// docs/harsi-decile-plan.md P1.
import { useMemo, useRef, useState } from "react";
import { Loader2, Play, X } from "lucide-react";
import { fetchTickerOHLCV } from "@/lib/fetchTickerOHLCV";
import {
  DECILE_HORIZONS, HARSI_DECILE_DEFAULTS, MIN_BLOCKS, trainTestCheck,
  type CellStat, type DecileMode, type DecileResult, type DecileSplit, type DecileTickerInput,
} from "@/lib/harsiDeciles";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";

type Metric = "excess" | "shrunk" | "mean" | "median" | "hit" | "n";
const SPLIT_LABEL: Record<DecileSplit, string> = { all: "All", train: "Train", test: "Test" };
/** Significance marks from the BH q-value. */
const sigMark = (c: CellStat) => (c.q < 0.05 ? "••" : c.q < 0.1 ? "•" : "");
const MODE_LABEL: Record<DecileMode, string> = { own: "Own-history deciles", fixed: "Fixed RSI levels" };
const MODE_HINT: Record<DecileMode, string> = {
  own: "Each name's RSI ranked against its OWN past values (expanding window, ≥1y of history): D10 = top 10% for that stock.",
  fixed: "Raw HARSI RSI level: D1 = 0–10, D2 = 10–20, … D10 = 90–100. Comparable across names; outer cells are thin.",
};
const decLabel = (mode: DecileMode, k: number) => (mode === "fixed" ? `${k * 10}–${k * 10 + 10}` : `D${k + 1}`);
const pct = (v: number, d = 1) => (Number.isFinite(v) ? `${v >= 0 ? "+" : ""}${(v * 100).toFixed(d)}%` : "—");

function cellColor(v: number, scale: number): string {
  if (!Number.isFinite(v)) return "transparent";
  const a = Math.min(1, Math.abs(v) / scale);
  return v >= 0 ? `rgba(16,185,129,${0.12 + a * 0.6})` : `rgba(244,63,94,${0.12 + a * 0.6})`;
}

interface Inputs { inputs: DecileTickerInput[]; names: Map<string, string> }

/** The page's date range may hold Date objects or ISO strings → "YYYY-MM-DD" ("" = open). */
const toIso = (v: unknown): string => {
  if (!v) return "";
  if (v instanceof Date) return isNaN(v.getTime()) ? "" : v.toISOString().slice(0, 10);
  const s = String(v);
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : "";
};

export default function HarsiDecilesView({ tickers, dateRange }: {
  tickers: { ticker: string; name?: string }[];
  dateRange: { start: unknown; end: unknown };
}) {
  const startIso = toIso(dateRange.start);
  const endIso = toIso(dateRange.end);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<DecileResult | null>(null);
  const dataRef = useRef<Inputs | null>(null);
  const [horizon, setHorizon] = useState("1M");
  const [metric, setMetric] = useState<Metric>("excess");
  const [minN, setMinN] = useState(30);
  const [sel, setSel] = useState<{ mode: DecileMode; w: number; d: number } | null>(null);
  const [todayMode, setTodayMode] = useState<DecileMode>("own");
  const [split, setSplit] = useState<DecileSplit>("all");
  const [testStartIn, setTestStartIn] = useState("");
  const [sigOnly, setSigOnly] = useState(false);
  const hi = DECILE_HORIZONS.findIndex((h) => h.label === horizon);

  const run = async () => {
    setRunning(true); setError(null); setResult(null); setSel(null);
    try {
      const list = tickers.slice();
      setProgress({ done: 0, total: list.length });
      const inputs: DecileTickerInput[] = [];
      const names = new Map<string, string>();
      let done = 0, next = 0;
      const lane = async () => {
        while (next < list.length) {
          const t = list[next++];
          try {
            const raw = await fetchTickerOHLCV(t.ticker);
            const n = raw.adjCloses.length;
            if (n >= 300) {
              const highs = new Array(n), lows = new Array(n);
              for (let i = 0; i < n; i++) {
                const c = raw.closes[i], ac = raw.adjCloses[i];
                const ratio = Number.isFinite(c) && c > 0 && Number.isFinite(ac) ? ac / c : 1;
                highs[i] = raw.highs[i] * ratio; lows[i] = raw.lows[i] * ratio;
              }
              inputs.push({ ticker: t.ticker, dates: raw.dates, closes: raw.adjCloses, highs, lows });
              names.set(t.ticker, t.name ?? t.ticker);
            }
          } catch { /* skip name */ }
          done++;
          setProgress({ done, total: list.length });
        }
      };
      await Promise.all(Array.from({ length: Math.min(6, list.length) }, lane));
      inputs.sort((a, b) => a.ticker.localeCompare(b.ticker));
      dataRef.current = { inputs, names };
      const worker = new Worker(new URL("../../workers/harsiDeciles.worker.ts", import.meta.url), { type: "module" });
      const res = await new Promise<DecileResult>((resolve, reject) => {
        worker.onmessage = (e) => (e.data?.type === "result" ? resolve(e.data.result) : reject(new Error(e.data?.error ?? "worker failed")));
        worker.onerror = (e) => reject(new Error(e.message));
        worker.postMessage({ type: "run", inputs, params: { startDate: startIso || undefined, endDate: endIso || undefined, testStart: testStartIn || undefined } });
      }).finally(() => worker.terminate());
      setResult(res);
    } catch (e: any) {
      setError(String(e?.message ?? e));
    } finally {
      setRunning(false); setProgress(null);
    }
  };

  const valueOf = (c: CellStat, base: CellStat): number =>
    metric === "excess" ? c.mean - base.mean : metric === "shrunk" ? c.shrunk : metric === "mean" ? c.mean : metric === "median" ? c.median : metric === "hit" ? c.hit - base.hit : c.n;
  const tip = (c: CellStat, base: CellStat) =>
    `n ${c.n.toLocaleString()} · ${c.blocks} blocks (effective sample) · avg ${pct(c.mean)} (baseline ${pct(base.mean)}) · median ${pct(c.median)} · hit ${(c.hit * 100).toFixed(0)}%\n` +
    (Number.isFinite(c.tc)
      ? `clustered t ${c.tc.toFixed(2)} · q ${Number.isFinite(c.q) ? c.q.toFixed(3) : "—"} · shrunk excess ${pct(c.shrunk, 2)}`
      : `too few blocks (< ${MIN_BLOCKS}) for a clustered t`) +
    ` · naive t ${Number.isFinite(c.t) ? c.t.toFixed(1) : "—"}`;

  const Heatmap = ({ mode }: { mode: DecileMode }) => {
    if (!result || hi < 0) return null;
    const g = result.grids[mode][split];
    const base = g.baseline[hi];
    const cells = g.cells[hi];
    const vals = cells.flat().filter((c) => c.n >= minN).map((c) => Math.abs(valueOf(c, base))).filter(Number.isFinite).sort((a, b) => a - b);
    const scale = metric === "n" ? 1 : Math.max(1e-6, vals[Math.floor(vals.length * 0.9)] ?? 0.01);
    const show = (c: CellStat) => (metric === "n" ? String(c.n) : metric === "hit" ? `${(c.hit * 100).toFixed(0)}%` : pct(metric === "excess" ? c.mean - base.mean : metric === "shrunk" ? c.shrunk : metric === "median" ? c.median : c.mean));
    const marg = (c: CellStat, key: string) => (
      <td key={key} className="px-1 py-0.5 text-center text-[9px] font-mono text-muted-foreground border border-border/30" style={{ background: c.n >= minN && metric !== "n" && metric !== "shrunk" ? cellColor(valueOf(c, base), scale) : undefined }} title={tip(c, base)}>
        {c.n >= minN ? (metric === "shrunk" ? pct(c.mean - base.mean) : show(c)) : "·"}
      </td>
    );
    return (
      <div className="min-w-0" data-testid={`hd-heatmap-${mode}`}>
        <div className="flex items-baseline gap-2 mb-1">
          <span className="text-[11px] font-mono font-bold">{MODE_LABEL[mode]}</span>
          <span className="text-[9px] text-muted-foreground truncate" title={MODE_HINT[mode]}>{MODE_HINT[mode]}</span>
        </div>
        <table className="border-collapse text-[10px] font-mono">
          <thead>
            <tr>
              <th className="px-1 text-[9px] text-muted-foreground text-left whitespace-nowrap">W ↓ · D →</th>
              {Array.from({ length: 10 }, (_, d) => <th key={d} className="px-1 text-[9px] text-muted-foreground font-normal">{decLabel(mode, d)}</th>)}
              <th className="px-1 text-[9px] text-muted-foreground font-normal" title="Weekly decile alone">W only</th>
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: 10 }, (_, w) => 9 - w).map((w) => (
              <tr key={w}>
                <th className="px-1 text-[9px] text-muted-foreground font-normal text-right whitespace-nowrap">{decLabel(mode, w)}</th>
                {cells[w].map((c, d) => {
                  const ok = c.n >= minN && (!sigOnly || c.q < 0.1);
                  const isSel = sel && sel.mode === mode && sel.w === w && sel.d === d;
                  return (
                    <td
                      key={d}
                      onClick={() => c.n > 0 && setSel({ mode, w, d })}
                      className={`w-12 h-7 text-center border border-border/30 ${c.n > 0 ? "cursor-pointer" : ""} ${isSel ? "outline outline-2 outline-primary" : ""}`}
                      style={{ background: ok && metric !== "n" ? cellColor(valueOf(c, base), scale) : undefined }}
                      title={`Weekly ${decLabel(mode, w)} × daily ${decLabel(mode, d)} · ${horizon} · ${SPLIT_LABEL[split]}\n${tip(c, base)}`}
                      data-testid={`hd-cell-${mode}-${w}-${d}`}
                    >
                      {ok ? <>{show(c)}{sigMark(c) && <span className="text-[8px] align-super ml-px">{sigMark(c)}</span>}</> : c.n > 0 ? <span className="text-muted-foreground/50">{c.n}</span> : ""}
                    </td>
                  );
                })}
                {marg(g.rows[hi][w], "rowm")}
              </tr>
            ))}
            <tr>
              <th className="px-1 text-[9px] text-muted-foreground font-normal text-right whitespace-nowrap" title="Daily decile alone">D only</th>
              {g.cols[hi].map((c, d) => marg(c, `c${d}`))}
              <td className="px-1 text-center text-[9px] font-mono border border-border/30" title="Unconditional baseline">{pct(base.mean)}</td>
            </tr>
          </tbody>
        </table>
      </div>
    );
  };

  const drill = useMemo(() => {
    if (!sel || !result || !dataRef.current) return null;
    const flat = result.obs[sel.mode][sel.w * 10 + sel.d] ?? [];
    const days = DECILE_HORIZONS[hi]?.days ?? 21;
    const rows: { ticker: string; date: string; ret: number | null }[] = [];
    const perTicker = new Map<string, { n: number; sum: number }>();
    for (let k = 0; k < flat.length; k += 2) {
      const inp = dataRef.current.inputs[flat[k]];
      const i = flat[k + 1];
      if (!inp) continue;
      const j = i + days;
      const ret = j < inp.closes.length ? inp.closes[j] / inp.closes[i] - 1 : null;
      rows.push({ ticker: inp.ticker, date: inp.dates[i], ret });
      if (ret != null) { const p = perTicker.get(inp.ticker) ?? { n: 0, sum: 0 }; p.n++; p.sum += ret; perTicker.set(inp.ticker, p); }
    }
    rows.sort((a, b) => (a.date < b.date ? 1 : -1));
    const tickers = [...perTicker.entries()].map(([t, p]) => ({ t, n: p.n, avg: p.sum / p.n })).sort((a, b) => b.n - a.n);
    return { rows, tickers, total: flat.length / 2 };
  }, [sel, result, hi]);

  const today = useMemo(() => {
    if (!result || hi < 0) return [];
    const g = result.grids[todayMode].all;
    const base = g.baseline[hi];
    return result.current
      .map((c) => {
        const pos = c[todayMode];
        const cell = pos ? g.cells[hi][pos.w][pos.d] : null;
        return { ...c, pos, cell, excess: cell && cell.n >= minN ? cell.mean - base.mean : NaN };
      })
      .sort((a, b) => (Number.isFinite(b.excess) ? b.excess : -Infinity) - (Number.isFinite(a.excess) ? a.excess : -Infinity));
  }, [result, todayMode, hi, minN]);

  return (
    <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3" data-testid="hd-root">
      <div className="flex items-center gap-3 flex-wrap text-[11px] font-mono">
        <button type="button" onClick={run} disabled={running || tickers.length === 0}
          className="inline-flex items-center gap-1 px-3 py-1 rounded bg-primary text-primary-foreground font-bold disabled:opacity-50" data-testid="hd-run">
          {running ? <Loader2 className="w-3 h-3 animate-spin" /> : <Play className="w-3 h-3" />} Run on {tickers.length} names
        </button>
        {progress && <span className="text-muted-foreground" data-testid="hd-progress">loading {progress.done}/{progress.total}…</span>}
        <span className="text-muted-foreground">horizon</span>
        <span className="inline-flex rounded border border-border overflow-hidden">
          {DECILE_HORIZONS.map((h) => (
            <button key={h.label} type="button" onClick={() => setHorizon(h.label)} data-testid={`hd-h-${h.label}`}
              className={`px-1.5 py-0.5 ${horizon === h.label ? "bg-primary/20 text-primary" : "text-muted-foreground hover:text-foreground"}`}>{h.label}</button>
          ))}
        </span>
        <span className="text-muted-foreground">show</span>
        <select value={metric} onChange={(e) => setMetric(e.target.value as Metric)} className="bg-background border border-border rounded px-1 py-0.5" data-testid="hd-metric">
          <option value="excess">Avg return − baseline</option>
          <option value="shrunk">Shrunk excess (noise-adjusted)</option>
          <option value="mean">Avg return</option>
          <option value="median">Median return</option>
          <option value="hit">Hit rate − baseline</option>
          <option value="n">Observations</option>
        </select>
        <label className="flex items-center gap-1 text-muted-foreground" title="Cells with fewer observations are greyed (just the count is shown)">
          min n <input type="number" min={1} value={minN} onChange={(e) => setMinN(Math.max(1, Number(e.target.value) || 1))} className="w-14 bg-background border border-border rounded px-1 py-0.5" data-testid="hd-min-n" />
        </label>
        <span className="text-muted-foreground">sample</span>
        <span className="inline-flex rounded border border-border overflow-hidden">
          {(["all", "train", "test"] as DecileSplit[]).map((sp) => (
            <button key={sp} type="button" onClick={() => setSplit(sp)} data-testid={`hd-split-${sp}`}
              className={`px-1.5 py-0.5 ${split === sp ? "bg-primary/20 text-primary" : "text-muted-foreground hover:text-foreground"}`}>{SPLIT_LABEL[sp]}</button>
          ))}
        </span>
        <label className="flex items-center gap-1 text-muted-foreground" title="First day of the TEST period (re-run to apply). Blank = 60% of the date span.">
          test from <input type="date" value={testStartIn} onChange={(e) => setTestStartIn(e.target.value)} className="bg-background border border-border rounded px-1 py-0.5" data-testid="hd-test-start" />
        </label>
        <label className="flex items-center gap-1 text-muted-foreground" title="Grey out cells whose false-discovery q ≥ 0.10">
          <input type="checkbox" checked={sigOnly} onChange={(e) => setSigOnly(e.target.checked)} data-testid="hd-sig-only" /> significant only
        </label>
        <span className="text-[10px] text-muted-foreground">
          HARSI RSI {HARSI_DECILE_DEFAULTS.rsiLength} · candle {HARSI_DECILE_DEFAULTS.candleLength} · weekly = last completed week · {startIso || "start"} → {endIso || "today"}
        </span>
      </div>
      {error && <div className="text-rose-400 text-xs" data-testid="hd-error">{error}</div>}
      {!result && !running && (
        <div className="text-xs text-muted-foreground max-w-3xl">
          For every name and day: the weekly HARSI RSI (last completed week, so no lookahead) and the daily HARSI RSI, each bucketed into deciles,
          then what the stock did over the next 1W–6M. Two grids side by side: deciles of each stock's own history, and fixed RSI levels.
          Uses the universe selected at the top of the app. Observation counts include overlapping days (adjusted statistics come in a later phase).
        </div>
      )}
      {result && (
        <>
          <div className="text-[10px] font-mono text-muted-foreground" data-testid="hd-summary">
            {result.nTickers} names · {result.nObs.toLocaleString()} name-days · {SPLIT_LABEL[split]}
            {split !== "all" ? ` (${split === "train" ? "before" : "from"} ${result.testStart})` : ` · test from ${result.testStart}`} · baseline {horizon}:{" "}
            {pct(result.grids.own[split].baseline[hi]?.mean ?? NaN)} avg, {((result.grids.own[split].baseline[hi]?.hit ?? NaN) * 100).toFixed(0)}% hit ·
            {" "}• q &lt; 0.10, •• q &lt; 0.05 (false-discovery adjusted, clustered in calendar blocks of 2 × {horizon}) · click a cell for its dates and names
          </div>
          <div className="flex gap-6 flex-wrap">
            <Heatmap mode="own" />
            <Heatmap mode="fixed" />
          </div>

          <TrainTest result={result} hi={hi} minN={minN} horizon={horizon} />

          {sel && drill && (
            <div className="border border-border rounded p-2" data-testid="hd-drill">
              <div className="flex items-center gap-2 text-[11px] font-mono mb-1">
                <span className="font-bold">{MODE_LABEL[sel.mode]} · weekly {decLabel(sel.mode, sel.w)} × daily {decLabel(sel.mode, sel.d)} · {horizon}</span>
                <span className="text-muted-foreground">{drill.total.toLocaleString()} name-days</span>
                <button type="button" className="ml-auto text-muted-foreground hover:text-foreground" onClick={() => setSel(null)} data-testid="hd-drill-close"><X className="w-3 h-3" /></button>
              </div>
              <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-4">
                <div className="max-h-64 overflow-y-auto">
                  <table className="w-full text-[10px] font-mono">
                    <thead className="text-muted-foreground"><tr><th className="text-left">Name</th><th className="text-right">Days</th><th className="text-right">Avg {horizon}</th></tr></thead>
                    <tbody>
                      {drill.tickers.map((t) => (
                        <tr key={t.t} className="border-t border-border/20">
                          <td className="whitespace-nowrap">{t.t}<OpenInChartsButton ticker={t.t} source="HARSI MTF Deciles" className="ml-1" testId={`hd-drill-open-charts-${t.t}`} /></td>
                          <td className="text-right">{t.n}</td>
                          <td className={`text-right ${t.avg >= 0 ? "text-emerald-400" : "text-rose-400"}`}>{pct(t.avg)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="max-h-64 overflow-y-auto">
                  <table className="w-full text-[10px] font-mono">
                    <thead className="text-muted-foreground"><tr><th className="text-left">Date</th><th className="text-left">Name</th><th className="text-right">Fwd {horizon}</th></tr></thead>
                    <tbody>
                      {drill.rows.slice(0, 300).map((r, i) => (
                        <tr key={i} className="border-t border-border/20">
                          <td>{r.date}</td><td>{r.ticker}</td>
                          <td className={`text-right ${r.ret == null ? "text-muted-foreground" : r.ret >= 0 ? "text-emerald-400" : "text-rose-400"}`}>{r.ret == null ? "open" : pct(r.ret)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {drill.rows.length > 300 && <div className="text-[9px] text-muted-foreground">latest 300 of {drill.rows.length}</div>}
                </div>
              </div>
            </div>
          )}

          <div className="border border-border rounded p-2" data-testid="hd-today">
            <div className="flex items-center gap-2 text-[11px] font-mono mb-1">
              <span className="font-bold">Today</span>
              <span className="text-muted-foreground">every name's current cell ({horizon} history of that cell), best first</span>
              <span className="ml-auto inline-flex rounded border border-border overflow-hidden text-[10px]">
                {(["own", "fixed"] as DecileMode[]).map((m) => (
                  <button key={m} type="button" onClick={() => setTodayMode(m)} data-testid={`hd-today-mode-${m}`}
                    className={`px-1.5 py-0.5 ${todayMode === m ? "bg-primary/20 text-primary" : "text-muted-foreground hover:text-foreground"}`}>{MODE_LABEL[m]}</button>
                ))}
              </span>
            </div>
            <div className="max-h-80 overflow-y-auto">
              <table className="w-full text-[10px] font-mono" data-testid="hd-today-table">
                <thead className="text-muted-foreground"><tr>
                  <th className="text-left">Name</th><th className="text-right">Weekly RSI</th><th className="text-right">Daily RSI</th>
                  <th className="text-right">Cell (W × D)</th><th className="text-right">Cell n</th><th className="text-right">Cell avg</th><th className="text-right">vs baseline</th><th className="text-right">Hit</th>
                </tr></thead>
                <tbody>
                  {today.map((r) => (
                    <tr key={r.ticker} className={`border-t border-border/20 ${r.pos ? "cursor-pointer hover:bg-accent/20" : ""}`}
                      onClick={() => r.pos && setSel({ mode: todayMode, w: r.pos.w, d: r.pos.d })} data-testid={`hd-today-row-${r.ticker}`}>
                      <td className="whitespace-nowrap">{r.ticker}<OpenInChartsButton ticker={r.ticker} source="HARSI MTF Deciles" className="ml-1" testId={`hd-today-open-charts-${r.ticker}`} /></td>
                      <td className="text-right">{r.wRsi == null ? "—" : r.wRsi.toFixed(1)}</td>
                      <td className="text-right">{r.dRsi == null ? "—" : r.dRsi.toFixed(1)}</td>
                      <td className="text-right">{r.pos ? `${decLabel(todayMode, r.pos.w)} × ${decLabel(todayMode, r.pos.d)}` : "—"}</td>
                      <td className="text-right text-muted-foreground">{r.cell?.n ?? "—"}</td>
                      <td className="text-right">{r.cell && r.cell.n >= minN ? pct(r.cell.mean) : "—"}</td>
                      <td className={`text-right ${Number.isFinite(r.excess) ? (r.excess >= 0 ? "text-emerald-400" : "text-rose-400") : "text-muted-foreground"}`}>{pct(r.excess)}</td>
                      <td className="text-right">{r.cell && r.cell.n >= minN ? `${(r.cell.hit * 100).toFixed(0)}%` : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

/** Out-of-sample check: do the cells that looked good before the test date
 *  still look good after it? Spearman ρ of cell excess (train vs test) and the
 *  train's top / bottom cells (by shrunk excess) with their test results. */
function TrainTest({ result, hi, minN, horizon }: { result: DecileResult; hi: number; minN: number; horizon: string }) {
  const checks = (["own", "fixed"] as DecileMode[]).map((mode) => ({ mode, c: trainTestCheck(result, mode, hi, minN) }));
  return (
    <div className="border border-border rounded p-2" data-testid="hd-traintest">
      <div className="text-[11px] font-mono mb-1">
        <span className="font-bold">Train → test</span>
        <span className="text-muted-foreground"> · cells chosen before {result.testStart}, scored from {result.testStart} on ({horizon}, excess vs each period's baseline, cells with ≥ {minN} obs in both)</span>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-4">
        {checks.map(({ mode, c }) => (
          <div key={mode} className="text-[10px] font-mono" data-testid={`hd-traintest-${mode}`}>
            <div className="mb-1">
              <span className="font-bold">{MODE_LABEL[mode]}</span>
              <span className="text-muted-foreground"> · rank correlation train vs test </span>
              <span className={Number.isFinite(c.rho) ? (c.rho > 0.3 ? "text-emerald-400" : c.rho < 0 ? "text-rose-400" : "text-amber-300") : "text-muted-foreground"} data-testid={`hd-rho-${mode}`}>
                ρ = {Number.isFinite(c.rho) ? c.rho.toFixed(2) : "—"}
              </span>
              <span className="text-muted-foreground"> over {c.nCells} cells</span>
            </div>
            <table className="w-full">
              <thead className="text-muted-foreground"><tr><th className="text-left">Train's best / worst cells</th><th className="text-right">Train excess</th><th className="text-right">Test excess</th><th className="text-right">Test n</th></tr></thead>
              <tbody>
                {c.top.map((r) => (
                  <tr key={`t${r.w}${r.d}`} className="border-t border-border/20">
                    <td>▲ W {decLabel(mode, r.w)} × D {decLabel(mode, r.d)}</td>
                    <td className="text-right">{pct(r.train)}</td>
                    <td className={`text-right ${r.test >= 0 ? "text-emerald-400" : "text-rose-400"}`}>{pct(r.test)}</td>
                    <td className="text-right text-muted-foreground">{r.testN}</td>
                  </tr>
                ))}
                {c.bottom.map((r) => (
                  <tr key={`b${r.w}${r.d}`} className="border-t border-border/20">
                    <td>▼ W {decLabel(mode, r.w)} × D {decLabel(mode, r.d)}</td>
                    <td className="text-right">{pct(r.train)}</td>
                    <td className={`text-right ${r.test >= 0 ? "text-emerald-400" : "text-rose-400"}`}>{pct(r.test)}</td>
                    <td className="text-right text-muted-foreground">{r.testN}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="mt-1 text-muted-foreground">
              test excess: best 5 avg <span className={c.topTestAvg >= 0 ? "text-emerald-400" : "text-rose-400"}>{pct(c.topTestAvg)}</span>, worst 5 avg{" "}
              <span className={c.bottomTestAvg >= 0 ? "text-emerald-400" : "text-rose-400"}>{pct(c.bottomTestAvg)}</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
