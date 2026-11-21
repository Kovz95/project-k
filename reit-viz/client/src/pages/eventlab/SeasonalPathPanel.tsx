// In-window path panel (Seasonal Patterns › Upcoming Windows): how a window's
// move unfolds day by day — all at once or steadily, and how much of the time
// it sits on the right side. Paths come from shared/seasonalScan
// seasonalWindowPaths (same pricing as the scan, so a year's last point is the
// return the tables average); stats from summarizeSeasonalPaths.
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Loader2, ExternalLink, X, CalendarRange, Maximize2 } from "lucide-react";
import { seasonalBands, openPeriodInCharts, rangeForYears } from "@/lib/periodCharts";
import {
  Area, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis, CartesianGrid,
} from "recharts";
import {
  summarizeSeasonalPaths, seasonalYearStats, isoAddDays, courseStats,
  type SeasonalPaths,
} from "@shared/seasonalScan";
import type { SeasonalWindow } from "@/lib/seasonalWindows";
import { Hinted } from "@/components/Hinted";
import { fmtChange } from "@/lib/metricView";
import { useChartTheme, themed, guardLine } from "@/lib/chartTheme";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayLabel = (startMMDD: string, d: number) => {
  const iso = isoAddDays(`2021-${startMMDD}`, d);
  return `${MONTHS[parseInt(iso.slice(5, 7)) - 1]} ${parseInt(iso.slice(8, 10))}`;
};

const YEAR_COLORS = ["#60a5fa", "#a78bfa", "#f472b6", "#2dd4bf", "#facc15", "#fb923c", "#94a3b8", "#4ade80", "#e879f9", "#38bdf8"];

export function SeasonalPathPanel({ ticker, name, window: w, direction, load, onOpenCharts, onClose, chartSymbol, unit = "%", metricKey = "", bar, variant = "inline", onExpand }: {
  /** "dialog" = inside the PathDialog pop-up: taller charts, no own close button
   *  (docs/eventlab-path-sparklines-plan.md S4). */
  variant?: "inline" | "dialog";
  /** Inline only: pop this panel out into the large dialog. */
  onExpand?: () => void;
  /** The view's weekly / monthly bars (absent = daily): part of the cache key, so switching
   *  D → W never shows the cached daily paths. */
  bar?: string;
  /** Metric runs (docs/metric-expansion-plan.md M1): the change unit of the paths ("%", "bp",
   *  "pp" or "" = the metric's own units) and a cache key naming the metric + mode ("" = price). */
  unit?: "%" | "bp" | "pp" | "";
  metricKey?: string;
  /** Ticker, "A/B" pair or BASKET:<id> for "Period in Charts" (null = not chartable). */
  chartSymbol?: string | null;
  ticker: string;
  name?: string;
  window: SeasonalWindow;
  direction: "bullish" | "bearish";
  load: () => Promise<SeasonalPaths>;
  /** Plain tickers only. */
  onOpenCharts?: () => void;
  onClose: () => void;
}) {
  const side = direction === "bullish" ? "bull" : "bear";
  const dlg = variant === "dialog";
  const bull = side === "bull";
  const days = w.calendarDays ?? 30;
  // Unit-aware change text (shadows the module's % formatter): "+1.23%" / "+12.3bp".
  const pct = (v: number | null | undefined, dp = 2) => fmtChange(v, unit, dp);
  const uSfx = unit === "%" ? " %" : ` (${unit || "chg"})`;
  const [showYears, setShowYears] = useState(false);
  // Chart chrome per theme: dark keeps the original literals; data lines get guardLine.
  const ct = useChartTheme();
  const dark = ct.theme === "dark";
  const L = (c: string) => guardLine(c, ct.theme);
  const tick = { fontSize: 10, fill: dark ? "#a1a1aa" : ct.text };
  const grid = themed("rgba(255,255,255,0.05)", ct.theme);
  const tip = { background: dark ? "#18181b" : ct.tooltipBg, border: `1px solid ${dark ? "#3f3f46" : ct.tooltipBorder}`, fontSize: 11 };
  // C1: only the past years that stood like this one by today (docs/live-window-course-plan.md).
  const [showLike, setShowLike] = useState(false);
  const { data, isLoading, error } = useQuery({
    queryKey: ["/seasonal-path", ticker, w.startMMDD, days, ...(metricKey ? [metricKey] : []), ...(bar && bar !== "daily" ? [`@${bar}`] : [])],
    queryFn: load,
    staleTime: 10 * 60 * 1000,
  });
  const summary = useMemo(() => (data ? summarizeSeasonalPaths(data, side) : null), [data, side]);
  const course = useMemo(() => (data ? courseStats(data, side) : null), [data, side]);
  const sgnS = side === "bull" ? 1 : -1;
  const likeYears = useMemo(() => {
    if (!data || !course) return [];
    return data.years.filter((y) => (course.against ? sgnS * y.points[course.day] < 0 : sgnS * y.points[course.day] >= 0));
  }, [data, course, sgnS]);
  const chartRows = useMemo(() => {
    if (!data || !summary) return [];
    const recent = data.years.slice(-10);
    return Array.from({ length: days + 1 }, (_, d) => {
      const r: Record<string, any> = {
        d,
        mean: summary.mean[d],
        median: summary.median[d],
        band: [summary.p25[d], summary.p75[d]],
        range: [summary.min[d], summary.max[d]],
        onSide: d === 0 ? null : summary.onSide[d],
        cur: data.current && d < data.current.points.length ? data.current.points[d] : null,
      };
      if (showYears) for (const y of recent) r[`y${y.year}`] = y.points[d];
      if (showLike && likeYears.length) {
        for (const y of likeYears) r[`l${y.year}`] = y.points[d];
        r.likeMean = likeYears.reduce((a, y) => a + y.points[d], 0) / likeYears.length;
      }
      return r;
    });
  }, [data, summary, days, showYears, showLike, likeYears]);

  const accent = bull ? "#34d399" : "#f87171";
  const yearRows = useMemo(
    () => (data ? data.years.slice().reverse().map((y) => ({ y, ...seasonalYearStats(y, side) })) : []),
    [data, side],
  );
  const recentYears = data ? data.years.slice(-10) : [];
  const cur = data?.current;

  return (
    <div className={dlg ? "px-4 py-3" : "px-3 py-2 bg-background/60 border-y border-border/60"} data-testid={`seasonal-path-${ticker}`} data-variant={variant} onClick={(e) => e.stopPropagation()}>
      <div className="flex items-center gap-2 mb-1.5 flex-wrap">
        <span className="font-mono font-semibold text-xs">{ticker}</span>
        {name && <span className="text-[11px] text-muted-foreground truncate max-w-[220px]">{name}</span>}
        <span className={`text-xs font-medium ${bull ? "text-emerald-400" : "text-red-400"}`}>{w.startLabel} → {w.endLabel}</span>
        <span className="text-[10px] text-muted-foreground">{days} days · {bull ? "bullish (up is right)" : "bearish (down is right)"}</span>
        {data && <span className="text-[10px] text-muted-foreground">· {data.years.length} finished years</span>}
        {cur && <span className="text-[10px] text-amber-400">· this year day {cur.points.length - 1} of {days}: {pct(cur.final)}</span>}
        <span className="ml-auto flex items-center gap-2">
          {course && (
            <label className="flex items-center gap-1 text-[10px] text-muted-foreground cursor-pointer" title={`Draw only the past years that were ${course.against ? "against the pattern" : "on the pattern's side"} by day ${course.day}, like this year — green = finished the pattern's way, red = didn't; dashed = their average`}>
              <input type="checkbox" checked={showLike} onChange={(e) => setShowLike(e.target.checked)} data-testid="seasonal-path-show-like" />
              Years like this one by today ({likeYears.length})
            </label>
          )}
          <label className="flex items-center gap-1 text-[10px] text-muted-foreground cursor-pointer" title="Draw each of the last 10 finished years as a thin line">
            <input type="checkbox" checked={showYears} onChange={(e) => setShowYears(e.target.checked)} data-testid="seasonal-path-show-years" />
            Each year (last 10)
          </label>
          {chartSymbol && data && (
            <button className="flex items-center gap-1 text-[10px] text-muted-foreground hover:text-primary"
              title="Open on Charts with this window shaded in every year (green/red = went the pattern's way, grey = didn't, amber = this year)"
              onClick={() => openPeriodInCharts(chartSymbol, `${ticker} · ${w.startLabel} → ${w.endLabel} (${bull ? "bullish" : "bearish"})`, "Event Lab · Seasonal", seasonalBands(data, bull), rangeForYears(data.years.length + (data.current ? 1 : 0)))}
              data-testid="seasonal-path-period-charts">
              <CalendarRange className="w-3 h-3" /> Period in Charts
            </button>
          )}
          {onOpenCharts && (
            <button className="flex items-center gap-1 text-[10px] text-muted-foreground hover:text-foreground" onClick={onOpenCharts} data-testid="seasonal-path-open-charts">
              <ExternalLink className="w-3 h-3" /> Charts
            </button>
          )}
          {onExpand && !dlg && (
            <button className="flex items-center gap-1 text-[10px] text-muted-foreground hover:text-primary" onClick={onExpand} title="Open this chart large (← / → step through the rows)" data-testid="seasonal-path-expand">
              <Maximize2 className="w-3 h-3" /> Expand
            </button>
          )}
          {!dlg && (
            <button className="text-muted-foreground hover:text-foreground" onClick={onClose} aria-label="Close path" data-testid="seasonal-path-close">
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </span>
      </div>

      {isLoading && <div className="flex items-center gap-2 text-[11px] text-muted-foreground py-6 justify-center"><Loader2 className="w-3.5 h-3.5 animate-spin" /> Building the path from every year…</div>}
      {error && <div className="text-[11px] text-red-400 py-4 text-center">{(error as Error).message}</div>}
      {data && !summary && <div className="text-[11px] text-muted-foreground py-4 text-center">No finished years for this window.</div>}

      {data && summary && (
        <div className="grid gap-3" style={{ gridTemplateColumns: "minmax(0, 1.6fr) minmax(280px, 1fr)" }}>
          <div className="min-w-0">
            <div className="text-[10px] text-muted-foreground mb-0.5">
              {unit === "%" ? "Cumulative return" : `Cumulative change (${unit || "own units"})`} through the window —<span style={{ color: L(accent) }}>average</span> · <span className="text-zinc-300">median</span> (dashed) · middle half of years (band) · best / worst year (faint){cur ? <> · <span className="text-amber-400">this year</span></> : null}
            </div>
            <div className={dlg ? "h-[440px]" : "h-[230px]"} data-testid="seasonal-path-chart">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={chartRows} margin={{ top: 4, right: 8, bottom: 0, left: -8 }}>
                  <CartesianGrid stroke={grid} vertical={false} />
                  <XAxis dataKey="d" type="number" domain={[0, days]} tick={tick} tickFormatter={(d) => dayLabel(w.startMMDD, d)} tickCount={7} />
                  <YAxis tick={tick} tickFormatter={(v) => `${v.toFixed(0)}${unit}`} width={44} />
                  <ReferenceLine y={0} stroke="#71717a" />
                  <Tooltip
                    contentStyle={tip}
                    labelFormatter={(d) => `Day ${d} · ${dayLabel(w.startMMDD, Number(d))}`}
                    formatter={(v: any, k: any) => {
                      const label: Record<string, string> = { mean: "Average", median: "Median", cur: "This year", band: "Middle half", range: "Worst–best", likeMean: "Years like this one (avg)" };
                      if (Array.isArray(v)) return [`${pct(v[0], 1)} … ${pct(v[1], 1)}`, label[k] ?? k];
                      return [pct(v), label[k] ?? String(k).replace(/^y/, "")];
                    }}
                  />
                  <Area dataKey="range" stroke="none" fill={accent} fillOpacity={0.06} isAnimationActive={false} />
                  <Area dataKey="band" stroke="none" fill={accent} fillOpacity={0.18} isAnimationActive={false} />
                  {showYears && recentYears.map((y, i) => (
                    <Line key={y.year} dataKey={`y${y.year}`} stroke={L(YEAR_COLORS[i % YEAR_COLORS.length])} strokeWidth={1} strokeOpacity={0.55} dot={false} isAnimationActive={false} />
                  ))}
                  {showLike && likeYears.map((y) => (
                    <Line key={`l${y.year}`} dataKey={`l${y.year}`} stroke={L(sgnS * y.final > 0 ? "#34d399" : "#f87171")} strokeWidth={1} strokeOpacity={0.6} dot={false} isAnimationActive={false} />
                  ))}
                  {showLike && likeYears.length > 0 && <Line dataKey="likeMean" stroke={L("#e4e4e7")} strokeDasharray="2 3" strokeWidth={1.6} dot={false} isAnimationActive={false} />}
                  {course && <ReferenceLine x={course.day} stroke={L("#fbbf24")} strokeDasharray="3 3" label={{ value: "today", fontSize: 9, fill: L("#fbbf24"), position: "top" }} />}
                  <Line dataKey="median" stroke={L("#d4d4d8")} strokeDasharray="4 3" strokeWidth={1.2} dot={false} isAnimationActive={false} />
                  <Line dataKey="mean" stroke={L(accent)} strokeWidth={2.2} dot={false} isAnimationActive={false} />
                  {cur && <Line dataKey="cur" stroke={L("#fbbf24")} strokeWidth={2} dot={false} connectNulls={false} isAnimationActive={false} />}
                </ComposedChart>
              </ResponsiveContainer>
            </div>
            <div className="text-[10px] text-muted-foreground mt-1 mb-0.5">% of years on the right side at each day (50% = coin flip)</div>
            <div className={dlg ? "h-[130px]" : "h-[90px]"} data-testid="seasonal-onside-chart">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={chartRows} margin={{ top: 2, right: 8, bottom: 0, left: -8 }}>
                  <CartesianGrid stroke={grid} vertical={false} />
                  <XAxis dataKey="d" type="number" domain={[0, days]} tick={tick} tickFormatter={(d) => dayLabel(w.startMMDD, d)} tickCount={7} />
                  <YAxis domain={[0, 100]} ticks={[0, 50, 100]} tick={tick} tickFormatter={(v) => `${v}%`} width={44} />
                  <ReferenceLine y={50} stroke="#71717a" strokeDasharray="3 3" />
                  <Tooltip contentStyle={tip} labelFormatter={(d) => `Day ${d} · ${dayLabel(w.startMMDD, Number(d))}`} formatter={(v: any) => [`${Number(v).toFixed(0)}% of years`, bull ? "Up so far" : "Down so far"]} />
                  <Area dataKey="onSide" stroke={L(accent)} fill={accent} fillOpacity={0.15} strokeWidth={1.5} isAnimationActive={false} connectNulls />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="min-w-0 flex flex-col gap-2 text-[11px]">
            <div className={`rounded border px-2 py-1.5 ${summary.shape === "steady" ? "border-emerald-500/40 bg-emerald-500/10" : summary.shape === "weak" ? "border-zinc-500/40 bg-zinc-500/10" : "border-amber-500/40 bg-amber-500/10"}`} data-testid="seasonal-path-shape">
              <span className="font-semibold capitalize">{summary.shape === "front" ? "Front-loaded" : summary.shape === "back" ? "Back-loaded" : summary.shape === "spread" ? "Spread out" : summary.shape === "weak" ? "No reliable move" : summary.shape}</span>
              <span className="text-muted-foreground"> — {summary.shapeText.replace(/^[^:]+:\s*/, "")}</span>
            </div>

            <div>
              <div className="text-[10px] text-muted-foreground mb-1">Where the average move happens (share of it in each fifth of the window)</div>
              {/* Bars scale to the largest |share|; give-backs (negative) hang below the line in grey. */}
              <div className="flex gap-1" data-testid="seasonal-path-fifths">
                {(() => {
                  const top = Math.max(1, ...summary.fifths.map((f) => Math.abs(f)));
                  const hasNeg = summary.fifths.some((f) => f < 0);
                  const H = 40;
                  return summary.fifths.map((f, i) => {
                    const h = Math.max(2, (Math.abs(f) / top) * H);
                    const from = Math.round((days * i) / 5), to = Math.round((days * (i + 1)) / 5);
                    return (
                      <div key={i} className="flex-1 flex flex-col items-center" title={`Days ${from}–${to} (${dayLabel(w.startMMDD, from)} → ${dayLabel(w.startMMDD, to)}): ${f >= 0 ? `${f.toFixed(0)}% of the average move` : `gives back ${Math.abs(f).toFixed(0)}% of it`}`}>
                        <span className={`text-[9px] font-mono ${f < 0 ? "text-zinc-400" : "text-muted-foreground"}`}>{f.toFixed(0)}%</span>
                        <div className="w-full flex flex-col justify-end shrink-0" style={{ height: H }}>
                          {f >= 0 && <div className="w-full rounded-t-sm" style={{ height: h, background: accent, opacity: 0.85 }} />}
                        </div>
                        {hasNeg && (
                          <div className="w-full shrink-0 border-t border-zinc-600" style={{ height: H / 2 }}>
                            {f < 0 && <div className="w-full rounded-b-sm" style={{ height: Math.min(H / 2, h / 2), background: "#71717a" }} />}
                          </div>
                        )}
                        <span className="text-[9px] text-muted-foreground mt-0.5">{dayLabel(w.startMMDD, from)}</span>
                      </div>
                    );
                  });
                })()}
              </div>
            </div>

            {course && (() => {
              const n = course.against ? course.nAgainst : course.nOnTrack;
              const k = course.against ? course.recovered : course.held;
              const share = n ? (k / n) * 100 : null;
              const tone = share == null || n < 3 ? "border-zinc-500/40 bg-zinc-500/10" : share >= 60 ? "border-emerald-500/40 bg-emerald-500/10" : share >= 40 ? "border-amber-500/40 bg-amber-500/10" : "border-rose-500/40 bg-rose-500/10";
              return (
                <div className={`rounded border px-2 py-1.5 ${tone}`} data-testid="seasonal-path-course">
                  <div className="font-semibold">{course.against ? "Against the pattern today — does it stay the course?" : "On track today — does it hold?"}</div>
                  <div className="text-muted-foreground">
                    Day {course.day} of {course.days}, this year {pct(course.soFar)}. Past years {course.against ? "also against" : "on track"} by day {course.day}: <b className="text-foreground">{n} of {course.n}</b>; <b className="text-foreground">{k}</b> {course.against ? "recovered and" : ""} finished {bull ? "up" : "down"}{share != null ? ` (${share.toFixed(0)}%)` : ""}. Rest of window for them: avg <b className="text-foreground">{pct(course.restMean)}</b>, median {pct(course.restMedian)}.
                    {" "}As far {course.against ? "against" : "ahead"} or more: {course.nDeep} years, {course.deepFinished} finished {bull ? "up" : "down"}.
                  </div>
                  <div className="text-[10px] text-muted-foreground dark:text-muted-foreground/85 mt-0.5">This window was chosen because it worked most years, so these counts flatter it — Seasonal Rank › Windows › "Does it stay the course?" tests it out of sample.</div>
                </div>
              );
            })()}

            <div className="grid grid-cols-2 gap-x-3 gap-y-1" data-testid="seasonal-path-stats">
              <Stat label="Time on right side" value={`${summary.timeOnSide.toFixed(0)}% of days`} title="Average, across years, of the share of window days the year's running return was on the pattern's side" />
              <Stat label="Half the move by" value={summary.halfDay == null ? "—" : `day ${summary.halfDay} of ${days}`} title="First day the average path reaches half of its final value" />
              <Stat label="Average peak" value={`${pct(summary.peakValue)} on day ${summary.peakDay}`} title={`Day the average path is furthest the pattern's way; it ends at ${pct(summary.mean[days])}`} />
              <Stat label="Average at end" value={pct(summary.mean[days])} />
              <Stat label="Typical worst point" value={pct(summary.medianWorst * (bull ? 1 : -1))} title="Median across years of each year's worst running return against the pattern inside the window (0 = never against)" />
              <Stat label="Went ≥ 2% against" value={`${summary.yearsAgainst2} of ${summary.n} years`} title="Years whose running return was at least 2% the wrong way at some point inside the window" />
            </div>

            <div className="min-h-0">
              <div className="text-[10px] text-muted-foreground mb-0.5">Year by year (newest first)</div>
              <div className={`${dlg ? "max-h-[340px]" : "max-h-[150px]"} overflow-y-auto rounded border border-border/50`}>
                <table className="w-full text-[10px]" data-testid="seasonal-path-years">
                  <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card">
                    <tr className="text-muted-foreground">
                      <th className="text-left px-1.5 py-0.5 font-medium">Year</th>
                      <th className="text-right px-1.5 py-0.5 font-medium" data-col="final"><Hinted id="spp-col-final" span hint={{ does: "That year's return over the whole window (start → end).", read: "✓ = went the pattern's way, ✗ = did not." }}><span>{`Window${uSfx}`}</span></Hinted></th>
                      <th className="text-right px-1.5 py-0.5 font-medium" data-col="timeOnSide"><Hinted id="spp-col-side" span hint={{ does: "Share of the window's days on which that year's running return was on the pattern's side (up for bullish, down for bearish)." }}><span>% days right side</span></Hinted></th>
                      <th className="text-right px-1.5 py-0.5 font-medium" data-col="worst"><Hinted id="spp-col-worst" span hint={{ does: "Worst running return AGAINST the pattern at any point inside the window (signed as a price return).", read: "0 = never went against the pattern." }}><span>{`Worst point${uSfx}`}</span></Hinted></th>
                      <th className="text-right px-1.5 py-0.5 font-medium" data-col="best"><Hinted id="spp-col-best" span hint={{ does: "Best running return WITH the pattern at any point inside the window (signed as a price return)." }}><span>{`Best point${uSfx}`}</span></Hinted></th>
                    </tr>
                  </thead>
                  <tbody>
                    {cur && (
                      <tr className="border-t border-border/30 text-amber-400">
                        <td className="px-1.5 py-0.5">{cur.year} (live)</td>
                        <td className="text-right px-1.5 py-0.5 font-mono">{pct(cur.final)}</td>
                        <td className="text-right px-1.5 py-0.5 font-mono">{seasonalYearStats(cur, side).timeOnSide.toFixed(0)}%</td>
                        <td className="text-right px-1.5 py-0.5 font-mono">{pct(seasonalYearStats(cur, side).worst, 1)}</td>
                        <td className="text-right px-1.5 py-0.5 font-mono">{pct(seasonalYearStats(cur, side).best, 1)}</td>
                      </tr>
                    )}
                    {yearRows.map(({ y, timeOnSide, worst, best }) => {
                      const worked = bull ? y.final > 0 : y.final < 0;
                      return (
                        <tr key={y.year} className="border-t border-border/30">
                          <td className="px-1.5 py-0.5">{y.year} <span className={worked ? "text-emerald-400" : "text-red-400"}>{worked ? "✓" : "✗"}</span></td>
                          <td className={`text-right px-1.5 py-0.5 font-mono ${y.final > 0 ? "text-emerald-400" : y.final < 0 ? "text-red-400" : ""}`}>{pct(y.final)}</td>
                          <td className="text-right px-1.5 py-0.5 font-mono text-muted-foreground">{timeOnSide.toFixed(0)}%</td>
                          <td className="text-right px-1.5 py-0.5 font-mono text-muted-foreground">{pct(worst, 1)}</td>
                          <td className="text-right px-1.5 py-0.5 font-mono text-muted-foreground">{pct(best, 1)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Stat({ label, value, title }: { label: string; value: string; title?: string }) {
  return (
    <div title={title}>
      <div className="text-[10px] text-muted-foreground">{label}</div>
      <div className="font-mono text-foreground">{value}</div>
    </div>
  );
}
