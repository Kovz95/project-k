// In-Charts "Response Legs" panel: the comparison behind the Indicator
// Response value for the active ticker — the current indicator leg, the past
// comparable legs it is ranked against, how price responded in each, and what
// price did afterwards. Companion to the `indresp` pane indicator and the
// `indresplegs` price overlay (lib/indicatorRegistry.ts); see
// docs/indicator-response-plan.md.

import { useMemo, useState } from "react";
import { Route, ChevronDown, ChevronUp, Maximize2, Minimize2 } from "lucide-react";
import type { OhlcPoint } from "@/lib/dataService";
import {
  responseAnalogDetailAt,
  resolveResponseInput,
  responseSourceLabel,
  RESPONSE_SOURCES,
  type ResponseAnalogDetail,
} from "@/lib/responseAnalog";
import type { OhlcBar } from "@/lib/indicators";

export interface ResponseLegsParams {
  source: number;
  period: number;
  history: number;
  reversal: number;
  tol: number;
  minAnalogs: number;
}

export const DEFAULT_RESPONSE_LEGS_PARAMS: ResponseLegsParams = {
  source: 0, period: 14, history: 500, reversal: 0, tol: 0.2, minAnalogs: 3,
};

interface Props {
  ticker: string | null;
  ohlcData?: OhlcBar[] | OhlcPoint[];
  /** Params of the pane's active `indresp` instance; null = panel defaults
   *  (editable in the header). */
  params?: Partial<ResponseLegsParams> | null;
  maximized?: boolean;
  onMaximizeChange?: (next: boolean) => void;
  /** Row click: focus the chart on that leg (start → end bar times). */
  onFocusRange?: (from: string, to: string) => void;
}

type Row =
  | { kind: "analog"; n: number; start: string; end: string; sample: string; indMove: number; sampleBars: number; bars: number; resp: number; full: number; fwd1M: number; fwd3M: number; fwd6M: number }
  | { kind: "current"; start: string; end: string; indMove: number; bars: number; resp: number };

const pct = (v: number | null | undefined, d = 1) => (v == null || !Number.isFinite(v) ? "—" : `${v > 0 ? "+" : ""}${v.toFixed(d)}%`);
const num = (v: number | null | undefined, d = 1) => (v == null || !Number.isFinite(v) ? "—" : v.toFixed(d));
const cls = (v: number) => (!Number.isFinite(v) ? "text-muted-foreground" : v > 0 ? "text-green-400" : v < 0 ? "text-red-400" : "");

export function ResponseLegsPanel({ ticker, ohlcData, params, maximized, onMaximizeChange, onFocusRange }: Props) {
  const [collapsed, setCollapsed] = useState(false);
  const [localMax, setLocalMax] = useState(false);
  const isMax = maximized ?? localMax;
  const setMax = (next: boolean) => (onMaximizeChange ? onMaximizeChange(next) : setLocalMax(next));
  // Local overrides when no pane instance drives the params.
  const [local, setLocal] = useState<ResponseLegsParams>(DEFAULT_RESPONSE_LEGS_PARAMS);
  const p: ResponseLegsParams = useMemo(() => ({ ...DEFAULT_RESPONSE_LEGS_PARAMS, ...(params ?? local) }), [params, local]);
  const driven = !!params;

  const { detail, rows, bars } = useMemo(() => {
    const bars: OhlcBar[] = (ohlcData ?? []).map((b) => ({ time: String(b.time), open: b.open, high: b.high, low: b.low, close: b.close }));
    if (bars.length < 30) return { detail: null as ResponseAnalogDetail | null, rows: [] as Row[], bars };
    const closes = bars.map((b) => b.close);
    const detail = responseAnalogDetailAt(resolveResponseInput(bars, p.source, p.period), closes, p);
    if (!detail || detail.dir === 0) return { detail, rows: [] as Row[], bars };
    const fwd = (i: number, off: number) => (i + off < closes.length && closes[i] > 0 ? (closes[i + off] / closes[i] - 1) * 100 : NaN);
    const rows: Row[] = detail.analogs.map((a, i) => ({
      kind: "analog", n: i + 1,
      start: bars[a.start].time, end: bars[a.end].time, sample: bars[a.sample].time,
      indMove: a.indMove, sampleBars: a.sample - a.start, bars: a.end - a.start,
      resp: a.respPct, full: a.fullPct,
      fwd1M: fwd(a.sample, 21), fwd3M: fwd(a.sample, 63), fwd6M: fwd(a.sample, 126),
    }));
    if (detail.pricePct != null && detail.move != null) {
      rows.push({ kind: "current", start: bars[detail.legStart].time, end: bars[detail.bar].time, indMove: detail.move, bars: detail.bars, resp: detail.pricePct });
    }
    // Weakest response first — the order the percentile ranks by.
    rows.sort((a, b) => a.resp - b.resp);
    return { detail, rows, bars };
  }, [ohlcData, p]);

  const n = detail?.analogs.length ?? 0;
  const dirWord = detail ? (detail.dir > 0 ? "up" : detail.dir < 0 ? "down" : "no") : "no";
  const srcLabel = responseSourceLabel(p.source, p.period);

  return (
    <div
      className={isMax ? "flex-1 min-h-0 border-t border-border bg-card overflow-auto" : "border-t border-border bg-card flex-shrink-0"}
      data-testid="charts-response-legs-panel"
    >
      <div className="px-3 py-1.5 border-b border-border flex items-center gap-3 flex-wrap">
        <button
          onClick={() => setCollapsed(!collapsed)}
          className="flex items-center gap-1.5 text-[10px] font-mono text-orange-300 uppercase tracking-wider hover:text-orange-200"
          data-testid="response-legs-toggle-collapse"
        >
          <Route className="w-3 h-3" />
          Response Legs · {ticker ?? "—"}
          {collapsed ? <ChevronDown className="w-3 h-3" /> : <ChevronUp className="w-3 h-3" />}
        </button>
        {!collapsed && detail && (
          <span className="text-[9px] font-mono text-muted-foreground">
            {srcLabel} · history {p.history} · reversal {num(detail.reversal)} {driven ? "· from pane indicator" : ""}
          </span>
        )}
        <div className="flex-1" />
        {!collapsed && !driven && (
          <div className="flex items-center gap-2 flex-wrap">
            <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Input</label>
            <select
              value={p.source}
              onChange={(e) => setLocal({ ...local, source: Number(e.target.value) })}
              className="text-[10px] font-mono px-1.5 py-0.5 bg-background border border-border rounded text-foreground"
              data-testid="response-legs-source-select"
            >
              {RESPONSE_SOURCES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
            <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Period</label>
            <input
              type="number" min={2} max={200} value={p.period}
              onChange={(e) => setLocal({ ...local, period: Number(e.target.value) || 14 })}
              className="w-12 text-[10px] font-mono px-1.5 py-0.5 bg-background border border-border rounded text-foreground"
            />
            <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">History</label>
            <select
              value={p.history}
              onChange={(e) => setLocal({ ...local, history: Number(e.target.value) })}
              className="text-[10px] font-mono px-1.5 py-0.5 bg-background border border-border rounded text-foreground"
              data-testid="response-legs-history-select"
            >
              <option value={250}>1Y</option>
              <option value={500}>2Y</option>
              <option value={750}>3Y</option>
              <option value={1250}>5Y</option>
              <option value={2500}>10Y</option>
            </select>
          </div>
        )}
        <button
          onClick={() => setMax(!isMax)}
          className="p-0.5 rounded bg-background/80 hover:bg-accent transition-colors text-muted-foreground hover:text-foreground"
          title={isMax ? "Restore" : "Expand Response Legs"}
          data-testid="expand-response-legs"
        >
          {isMax ? <Minimize2 className="w-3 h-3" /> : <Maximize2 className="w-3 h-3" />}
        </button>
      </div>

      {!collapsed && (
        <div className="px-3 py-2 space-y-2">
          {!ticker || bars.length < 30 ? (
            <p className="text-[10px] font-mono text-muted-foreground">Not enough price history to establish indicator legs.</p>
          ) : !detail || detail.dir === 0 ? (
            <p className="text-[10px] font-mono text-muted-foreground">No indicator leg is established yet (not enough history to confirm a reversal).</p>
          ) : (
            <>
              <p className="text-[10px] font-mono leading-relaxed">
                <span className="text-foreground font-semibold">Current {dirWord}-leg</span> since {bars[detail.legStart].time} ({detail.bars} bars):{" "}
                {srcLabel} moved <span className="text-foreground font-semibold">{num(detail.move)}</span>, price moved{" "}
                <span className={`font-semibold ${cls(detail.pricePct ?? NaN)}`}>{pct(detail.pricePct)}</span> in the indicator&apos;s direction.
                {n > 0 ? (
                  <>
                    {" "}Across <span className="text-foreground font-semibold">{n}</span> past {dirWord}-leg{n === 1 ? "" : "s"} of at least that size, price had typically moved{" "}
                    <span className="text-foreground font-semibold">{pct(detail.median)}</span> by the same point.
                    {n >= detail.minAnalogs ? (
                      <> Percentile <span className="text-foreground font-semibold">{num(detail.pctile, 0)}</span>, ratio <span className="text-foreground font-semibold">{num(detail.ratio, 2)}</span>.</>
                    ) : (
                      <> Fewer than {detail.minAnalogs} analogs, so percentile and ratio are blank.</>
                    )}
                  </>
                ) : (
                  <> No past leg in the window reached this size, so there is nothing to compare against.</>
                )}
              </p>

              {n > 0 && (
                <div className={`overflow-auto rounded border border-border ${isMax ? "" : "max-h-56"}`}>
                  <table className="w-full text-[10px] font-mono">
                    <thead className="bg-background/80 sticky top-0">
                      <tr className="text-left text-muted-foreground">
                        <th className="px-2 py-1">#</th>
                        <th className="px-2 py-1">Leg start</th>
                        <th className="px-2 py-1">Leg end</th>
                        <th className="px-2 py-1 text-right">Ind move</th>
                        <th className="px-2 py-1 text-right">Bars to match</th>
                        <th className="px-2 py-1 text-right">Price @ match</th>
                        <th className="px-2 py-1 text-right">Price full leg</th>
                        <th className="px-2 py-1 text-right">Fwd 1M</th>
                        <th className="px-2 py-1 text-right">Fwd 3M</th>
                        <th className="px-2 py-1 text-right">Fwd 6M</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((r) =>
                        r.kind === "current" ? (
                          <tr key="current" className="bg-purple-500/15 font-semibold">
                            <td className="px-2 py-1">★</td>
                            <td className="px-2 py-1">{r.start}</td>
                            <td className="px-2 py-1">now ({r.end})</td>
                            <td className="px-2 py-1 text-right">{num(r.indMove)} so far</td>
                            <td className="px-2 py-1 text-right">{r.bars}</td>
                            <td className={`px-2 py-1 text-right ${cls(r.resp)}`}>{pct(r.resp)}</td>
                            <td className="px-2 py-1 text-right">—</td>
                            <td className="px-2 py-1 text-right">—</td>
                            <td className="px-2 py-1 text-right">—</td>
                            <td className="px-2 py-1 text-right">—</td>
                          </tr>
                        ) : (
                          <tr
                            key={`${r.n}-${r.start}`}
                            className={`odd:bg-background/40 ${onFocusRange ? "cursor-pointer hover:bg-accent/40" : ""}`}
                            onClick={() => onFocusRange?.(r.start, r.end)}
                            title={onFocusRange ? "Focus the chart on this leg" : undefined}
                          >
                            <td className="px-2 py-1 text-amber-300">A{r.n}</td>
                            <td className="px-2 py-1">{r.start}</td>
                            <td className="px-2 py-1">{r.end}</td>
                            <td className="px-2 py-1 text-right">{num(r.indMove)}</td>
                            <td className="px-2 py-1 text-right">{r.sampleBars}</td>
                            <td className={`px-2 py-1 text-right ${cls(r.resp)}`}>{pct(r.resp)}</td>
                            <td className={`px-2 py-1 text-right ${cls(r.full)}`}>{pct(r.full)}</td>
                            <td className={`px-2 py-1 text-right ${cls(r.fwd1M)}`}>{pct(r.fwd1M)}</td>
                            <td className={`px-2 py-1 text-right ${cls(r.fwd3M)}`}>{pct(r.fwd3M)}</td>
                            <td className={`px-2 py-1 text-right ${cls(r.fwd6M)}`}>{pct(r.fwd6M)}</td>
                          </tr>
                        ),
                      )}
                    </tbody>
                  </table>
                </div>
              )}
              <p className="text-[9px] font-mono text-muted-foreground/70">
                Rows sorted weakest response first (the percentile&apos;s order); ★ = current leg. &quot;Price @ match&quot; = price&apos;s move by the bar
                where that leg had covered the distance the current leg has now; Fwd = price after that bar. A1, A2… match the markers of the
                &quot;Indicator Response — past legs&quot; overlay.
              </p>
            </>
          )}
        </div>
      )}
    </div>
  );
}
