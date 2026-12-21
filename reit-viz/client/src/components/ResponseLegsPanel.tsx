// In-Charts "Response Legs" panel: the comparison behind the Indicator
// Response value for the active ticker — the current indicator leg, the past
// comparable legs it is ranked against, how price responded in each, and what
// price did afterwards. Companion to the `indresp` pane indicator and the
// `indresplegs` price overlay (lib/indicatorRegistry.ts); see
// docs/indicator-response-plan.md.
//
// Phase 4: the panel can follow the chart crosshair ("what were the analogs
// THEN?") — the engine is causal, so evaluating at a past bar is exact. A bar
// can be pinned, and "Show on chart" writes that bar into the legs overlay's
// `barsAgo` param so the markers re-point to it.

import { useExpandedSync } from "@/lib/usePersistedExpanded";
import { useEffect, useMemo, useState } from "react";
import { Route, ChevronDown, ChevronUp, Maximize2, Minimize2, Crosshair, Pin, PinOff, Eye } from "lucide-react";
import type { OhlcPoint } from "@/lib/dataService";
import { barTimeText } from "@/lib/chartTimeAxis";
import { useTimeView } from "@/lib/timeZone";
// The input is the engine's (lib/engine/charts), as the pane draws it; the comparison on it is lib/responseAnalog's,
// which on the engine's input gives the engine's legs exactly (scripts/engine-charts.test.ts "the legs panel's legs are
// the engine's") and, unlike the engine's records, carries the reversal, median and ratio this table shows.
import { resolveResponseInput } from "@/lib/engine/charts";
import {
  responseAnalogDetailAt,
  responseSourceLabel,
  RESPONSE_SOURCES,
  type ResponseAnalogDetail,
} from "@/lib/responseAnalog";
import type { OhlcBar } from "@/lib/indicators";
import { resampleIndicatorBars } from "@/lib/indicatorRegistry";
import { indicatorCandles, keepRatioTag } from "@/lib/ratioCandles";
import { barHorizon, barSpan } from "@/lib/forwardStatsColumns";
import { Hinted } from "@/components/Hinted";
import type { Hint } from "@/lib/hints/types";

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
  /** The driving instance's compute frequency: bars are resampled to weekly /
   *  monthly period-end bars exactly as the pane indicator / legs overlay do,
   *  so legs, bar counts and `barsAgo` line up. */
  freq?: "weekly" | "monthly";
  maximized?: boolean;
  onMaximizeChange?: (next: boolean) => void;
  /** Row click: focus the chart on that leg (start → end bar times). */
  onFocusRange?: (from: string, to: string) => void;
  /** Chart crosshair time (bar being hovered), for "follow cursor". */
  hoverTime?: string | null;
  /** The legs overlay's current `barsAgo` (0 = latest) when it is on the pane. */
  overlayBarsAgo?: number | null;
  /** "Show on chart": set the legs overlay to evaluate as of N bars ago
   *  (0 = back to latest). Absent = the button is hidden. */
  onShowOnChart?: (barsAgo: number) => void;
}

type Row =
  | { kind: "analog"; n: number; start: string; end: string; sample: string; indMove: number; sampleBars: number; bars: number; resp: number; full: number; fwd1M: number; fwd3M: number; fwd6M: number }
  | { kind: "current"; start: string; end: string; indMove: number; bars: number; resp: number; fwd1M: number; fwd3M: number; fwd6M: number };

const pct = (v: number | null | undefined, d = 1) => (v == null || !Number.isFinite(v) ? "—" : `${v > 0 ? "+" : ""}${v.toFixed(d)}%`);
const num = (v: number | null | undefined, d = 1) => (v == null || !Number.isFinite(v) ? "—" : v.toFixed(d));
const cls = (v: number) => (!Number.isFinite(v) ? "text-muted-foreground" : v > 0 ? "text-green-400" : v < 0 ? "text-red-400" : "");
const chip = "flex items-center gap-1 text-[9px] font-mono px-1.5 py-0.5 border rounded transition-colors";
const chipOn = "border-orange-500 bg-orange-500/15 text-orange-300";
const chipOff = "border-border text-muted-foreground hover:bg-accent hover:text-foreground";

export function ResponseLegsPanel({
  ticker, ohlcData, params, freq, maximized, onMaximizeChange, onFocusRange, hoverTime, overlayBarsAgo, onShowOnChart,
}: Props) {
  const [collapsed, setCollapsed] = useState(false);
  useExpandedSync("response-legs-collapsed", collapsed, setCollapsed);
  const [localMax, setLocalMax] = useState(false);
  const isMax = maximized ?? localMax;
  const setMax = (next: boolean) => (onMaximizeChange ? onMaximizeChange(next) : setLocalMax(next));
  // Local overrides when no pane instance drives the params.
  const [local, setLocal] = useState<ResponseLegsParams>(DEFAULT_RESPONSE_LEGS_PARAMS);
  const p: ResponseLegsParams = useMemo(() => ({ ...DEFAULT_RESPONSE_LEGS_PARAMS, ...(params ?? local) }), [params, local]);
  const driven = !!params;

  // Which bar to evaluate at: pinned > hovered (when following) > latest.
  const [follow, setFollow] = useState(true);
  const [pinnedTime, setPinnedTime] = useState<string | null>(null);
  const tv = useTimeView(); // hourly bars only
  useEffect(() => { setPinnedTime(null); }, [ticker]);

  const bars = useMemo<OhlcBar[]>(() => {
    // A pair's candles are the engine's ratio candles, as the pane's instance reads them (lib/ratioCandles).
    const src = indicatorCandles(ohlcData ?? []);
    const raw = keepRatioTag(src, src.map((b) => ({ time: String(b.time), open: b.open, high: b.high, low: b.low, close: b.close })));
    return freq ? resampleIndicatorBars(raw, freq) : raw;
  }, [ohlcData, freq]);
  const input = useMemo(() => (bars.length >= 30 ? resolveResponseInput(bars, p.source, p.period) : null), [bars, p.source, p.period]);

  const evalIdx = useMemo(() => {
    if (!bars.length) return -1;
    // Bar times are "YYYY-MM-DD" on daily/weekly/monthly axes and epoch-second
    // strings on hourly ones; compare like with like (both forms sort lexically
    // within their own kind) and never mix a date with an epoch.
    const isDate = (s: string) => /^\d{4}-\d{2}/.test(s);
    const barsAreDates = bars.length > 0 && isDate(bars[0].time);
    const keyOf = (s: string) => (isDate(s) ? s.slice(0, 10) : s);
    const find = (t: string | null | undefined) => {
      if (!t || isDate(t) !== barsAreDates) return -1;
      const key = keyOf(t);
      // Exact match first, else the last bar on/before the hovered time.
      let lo = 0, hi = bars.length - 1, ans = -1;
      while (lo <= hi) { const mid = (lo + hi) >> 1; if (keyOf(bars[mid].time) <= key) { ans = mid; lo = mid + 1; } else hi = mid - 1; }
      return ans;
    };
    const pinned = find(pinnedTime);
    if (pinned >= 0) return pinned;
    if (follow) { const h = find(hoverTime); if (h >= 0) return h; }
    return bars.length - 1;
  }, [bars, pinnedTime, follow, hoverTime]);
  const mode: "latest" | "hover" | "pinned" = pinnedTime ? "pinned" : follow && hoverTime && evalIdx < bars.length - 1 ? "hover" : "latest";
  const barsAgo = bars.length ? bars.length - 1 - evalIdx : 0;

  const { detail, rows } = useMemo(() => {
    if (!input || evalIdx < 0) return { detail: null as ResponseAnalogDetail | null, rows: [] as Row[] };
    const closes = bars.map((b) => b.close);
    const detail = responseAnalogDetailAt(input, closes, p, evalIdx);
    if (!detail || detail.dir === 0) return { detail, rows: [] as Row[] };
    const fwd = (i: number, off: number) => (i + off < closes.length && closes[i] > 0 ? (closes[i + off] / closes[i] - 1) * 100 : NaN);
    const rows: Row[] = detail.analogs.map((a, i) => ({
      kind: "analog", n: i + 1,
      start: bars[a.start].time, end: bars[a.end].time, sample: bars[a.sample].time,
      indMove: a.indMove, sampleBars: a.sample - a.start, bars: a.end - a.start,
      resp: a.respPct, full: a.fullPct,
      fwd1M: fwd(a.sample, 21), fwd3M: fwd(a.sample, 63), fwd6M: fwd(a.sample, 126),
    }));
    if (detail.pricePct != null && detail.move != null) {
      rows.push({
        kind: "current", start: bars[detail.legStart].time, end: bars[detail.bar].time,
        indMove: detail.move, bars: detail.bars, resp: detail.pricePct,
        // When evaluating a past bar, what price did AFTER it is known too.
        fwd1M: fwd(detail.bar, 21), fwd3M: fwd(detail.bar, 63), fwd6M: fwd(detail.bar, 126),
      });
    }
    // Weakest response first — the order the percentile ranks by.
    rows.sort((a, b) => a.resp - b.resp);
    return { detail, rows };
  }, [input, bars, p, evalIdx]);

  const n = detail?.analogs.length ?? 0;
  const dirWord = detail ? (detail.dir > 0 ? "up" : detail.dir < 0 ? "down" : "no") : "no";
  const srcLabel = responseSourceLabel(p.source, p.period);
  // Table headers (docs/plain-english-headers-plan.md §D13). The forward columns are
  // 21 / 63 / 126 bars of the panel's (resampled) frequency, so the label says the
  // bar unit: 21d on daily, 21wk on weekly, 21mo on monthly, 21h on hourly bars.
  const hourly = !freq && bars.length > 0 && !/^\d{4}-\d{2}/.test(bars[0].time);
  const fwdHz = (n: number) => (hourly ? `${n}h` : barHorizon(n, freq ?? "daily"));
  const fwdSpan = (n: number) => (hourly ? `${n} hourly bars` : barSpan(n, freq ?? "daily"));
  const legHeads: { col: string; label: string; hint: Hint; right?: boolean }[] = [
    { col: "leg", label: "Leg", hint: { does: "★ = the current leg (as of the evaluated bar); A1, A2… = earlier legs in the same direction that reached at least ★'s indicator move.", read: "Rows run from the weakest price response to the strongest: the order the percentile ranks by. Click a row to focus the chart on that leg." } },
    { col: "start", label: "Leg start", hint: { does: "Bar where the indicator leg began (the last confirmed reversal)." } },
    { col: "end", label: "Leg end", hint: { does: "Bar where the leg ended (the next confirmed reversal). ★: the evaluated bar." } },
    { col: "indMove", label: "Indicator move", right: true, hint: { does: `How far ${srcLabel} travelled over the leg, in the indicator's own units.`, read: "★: the move so far." } },
    { col: "barsToMatch", label: "Bars to reach ★ size", right: true, hint: { does: "Bars from the leg's start until its indicator move first reached ★'s move so far. ★ row: the bars in the current leg so far." } },
    { col: "priceAtMatch", label: "Price move at that point %", right: true, hint: { does: "Price change from the leg's start to the bar where it first matched ★'s indicator move, signed in the leg's direction (positive = price followed the indicator).", read: "The comparison the Indicator Response percentile and ratio rank ★ against." } },
    { col: "priceFull", label: "Price move, full leg %", right: true, hint: { does: "Price change over the whole leg (start → end), signed in the leg's direction." } },
    ...[21, 63, 126].map((n) => ({ col: `fwd${n}`, label: `Fwd ${fwdHz(n)} %`, right: true,
      hint: { does: `Price return over the ${fwdSpan(n)} after the matching bar (★: after the evaluated bar), not signed by direction.`, read: "Blank when there are not enough bars after it." } })),
  ];
  const asOf = evalIdx >= 0 && bars[evalIdx] ? bars[evalIdx].time : null;
  const onChart = overlayBarsAgo != null;
  const chartMatches = onChart && (overlayBarsAgo ?? 0) === barsAgo;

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
        {!collapsed && (
          <div className="flex items-center gap-1.5 flex-wrap">
            {/* As-of controls */}
            <span className="text-[9px] font-mono text-muted-foreground" data-testid="response-legs-asof">
              as of {asOf ? barTimeText(asOf, tv) : "—"}{mode === "hover" ? " (cursor)" : mode === "pinned" ? " (pinned)" : " (latest)"}
            </span>
            <button
              onClick={() => setFollow((v) => !v)}
              className={`${chip} ${follow ? chipOn : chipOff}`}
              title="Follow the chart crosshair: evaluate the comparison as of the hovered bar"
              data-testid="response-legs-follow"
            >
              <Crosshair className="w-3 h-3" /> Follow cursor
            </button>
            <button
              onClick={() => setPinnedTime(pinnedTime ? null : asOf)}
              className={`${chip} ${pinnedTime ? chipOn : chipOff}`}
              title={pinnedTime ? "Unpin (back to cursor / latest)" : "Pin the panel to this bar"}
              data-testid="response-legs-pin"
            >
              {pinnedTime ? <PinOff className="w-3 h-3" /> : <Pin className="w-3 h-3" />} {pinnedTime ? "Unpin" : "Pin"}
            </button>
            {onShowOnChart && (
              <button
                onClick={() => onShowOnChart(chartMatches && barsAgo > 0 ? 0 : barsAgo)}
                className={`${chip} ${chartMatches && barsAgo > 0 ? chipOn : chipOff}`}
                title={
                  chartMatches && barsAgo > 0
                    ? "The legs overlay is showing this bar — click to return it to the latest bar"
                    : onChart
                      ? "Point the legs overlay (A1, A2… markers) at this bar"
                      : "Add the legs overlay to the pane, pointed at this bar"
                }
                data-testid="response-legs-show-on-chart"
              >
                <Eye className="w-3 h-3" /> {chartMatches && barsAgo > 0 ? "On chart ✓" : "Show on chart"}
              </button>
            )}
          </div>
        )}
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
            <p className="text-[10px] font-mono text-muted-foreground">No indicator leg is established as of {asOf ? barTimeText(asOf, tv) : "this bar"} (not enough history to confirm a reversal).</p>
          ) : (
            <>
              <p className="text-[10px] font-mono leading-relaxed">
                <span className="text-foreground font-semibold">{mode === "latest" ? "Current" : `As of ${asOf ? barTimeText(asOf, tv) : "—"}:`} {dirWord}-leg</span> since {barTimeText(bars[detail.legStart].time, tv)} ({detail.bars} bars):{" "}
                {srcLabel} moved <span className="text-foreground font-semibold">{num(detail.move)}</span>, price moved{" "}
                <span className={`font-semibold ${cls(detail.pricePct ?? NaN)}`}>{pct(detail.pricePct)}</span> in the indicator&apos;s direction.
                {n > 0 ? (
                  <>
                    {" "}Across <span className="text-foreground font-semibold">{n}</span> earlier {dirWord}-leg{n === 1 ? "" : "s"} of at least that size, price had typically moved{" "}
                    <span className="text-foreground font-semibold">{pct(detail.median)}</span> by the same point.
                    {n >= detail.minAnalogs ? (
                      <> Percentile <span className="text-foreground font-semibold">{num(detail.pctile, 0)}</span>, ratio <span className="text-foreground font-semibold">{num(detail.ratio, 2)}</span>.</>
                    ) : (
                      <> Fewer than {detail.minAnalogs} analogs, so percentile and ratio are blank.</>
                    )}
                  </>
                ) : (
                  <> No earlier leg in the window reached this size, so there is nothing to compare against.</>
                )}
              </p>

              {n > 0 && (
                <div className={`overflow-auto rounded border border-border ${isMax ? "" : "max-h-56"}`}>
                  <table className="w-full text-[10px] font-mono">
                    <thead className="sticky top-0 z-20 bg-background [&_th]:bg-background">
                      <tr className="text-left text-muted-foreground">
                        {legHeads.map((h) => (
                          <th key={h.col} data-col={h.col} className={`px-2 py-1 font-normal align-bottom ${h.right ? "text-right" : ""}`}>
                            <Hinted id={`col-rlegs-${h.col}`} hint={h.hint} span><span className="leading-tight">{h.label}</span></Hinted>
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((r) =>
                        r.kind === "current" ? (
                          <tr
                            key="current"
                            className={`bg-purple-500/15 font-semibold ${onFocusRange ? "cursor-pointer hover:bg-purple-500/25" : ""}`}
                            onClick={() => onFocusRange?.(r.start, r.end)}
                          >
                            <td className="px-2 py-1">★</td>
                            <td className="px-2 py-1">{barTimeText(r.start, tv)}</td>
                            <td className="px-2 py-1">{mode === "latest" ? `now (${barTimeText(r.end, tv)})` : barTimeText(r.end, tv)}</td>
                            <td className="px-2 py-1 text-right">{num(r.indMove)} so far</td>
                            <td className="px-2 py-1 text-right">{r.bars}</td>
                            <td className={`px-2 py-1 text-right ${cls(r.resp)}`}>{pct(r.resp)}</td>
                            <td className="px-2 py-1 text-right">—</td>
                            <td className={`px-2 py-1 text-right ${cls(r.fwd1M)}`}>{pct(r.fwd1M)}</td>
                            <td className={`px-2 py-1 text-right ${cls(r.fwd3M)}`}>{pct(r.fwd3M)}</td>
                            <td className={`px-2 py-1 text-right ${cls(r.fwd6M)}`}>{pct(r.fwd6M)}</td>
                          </tr>
                        ) : (
                          <tr
                            key={`${r.n}-${r.start}`}
                            className={`odd:bg-background/40 ${onFocusRange ? "cursor-pointer hover:bg-accent/40" : ""}`}
                            onClick={() => onFocusRange?.(r.start, r.end)}
                            title={onFocusRange ? "Focus the chart on this leg" : undefined}
                          >
                            <td className="px-2 py-1 text-amber-300">A{r.n}</td>
                            <td className="px-2 py-1">{barTimeText(r.start, tv)}</td>
                            <td className="px-2 py-1">{barTimeText(r.end, tv)}</td>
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
              <p className="text-[9px] font-mono text-muted-foreground dark:text-muted-foreground/85">
                Rows sorted weakest response first (the percentile&apos;s order); ★ = the leg in progress as of the evaluated bar. &quot;Price @ match&quot; =
                price&apos;s move by the bar where that leg had covered the distance the ★ leg had; Fwd = price after that bar (for ★, after the evaluated
                bar). Hover the chart with &quot;Follow cursor&quot; on to replay any past date; Pin to hold it; &quot;Show on chart&quot; points the A1, A2…
                markers at it.
              </p>
            </>
          )}
        </div>
      )}
    </div>
  );
}
