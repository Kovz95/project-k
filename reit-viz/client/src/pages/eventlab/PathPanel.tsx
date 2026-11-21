// Detail path chart for a Performance cell (docs/perf-path-charts-plan.md P2):
// every instance (year / event) through the period, the average in bold (its
// last point = the table cell), median, middle-half band, best / worst, the
// live instance highlighted, plus per-instance numbers. Generic over shared/perfPaths PathSet.
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ResponsiveContainer, ComposedChart, Line, Area, XAxis, YAxis, Tooltip, ReferenceLine, CartesianGrid } from "recharts";
import { CalendarRange, Loader2, Maximize2, X } from "lucide-react";
import type { PathSet } from "@shared/perfPaths";
import { Hinted } from "@/components/Hinted";
import { fmtChange } from "@/lib/metricView";
import { useChartTheme, themed, guardLine } from "@/lib/chartTheme";

const pctFmt = (v: number | null | undefined, d = 2) => (v == null || !Number.isFinite(v) ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(d)}%`);
type PathUnit = "%" | "bp" | "pp" | "";
/** "+1.23%" on price (unchanged); a metric's level unit: "+12.3bp" / "+0.12pp" / "+0.12". */
const fmtU = (unit: PathUnit) => (v: number | null | undefined, d = 2) => (unit === "%" ? pctFmt(v, d) : fmtChange(v, unit, d));
const quant = (s: number[], q: number) => { if (!s.length) return NaN; const p = (s.length - 1) * q, lo = Math.floor(p), hi = Math.ceil(p); return s[lo] + (s[hi] - s[lo]) * (p - lo); };
const COLORS = ["#60a5fa", "#a78bfa", "#f472b6", "#fb923c", "#facc15", "#4ade80", "#22d3ee", "#e879f9", "#f87171", "#94a3b8"];

export function PathPanel({ ticker, name, title, subtitle, queryKey, load, keys, activeKey, onKey, onClose, tableNote, onOpenPeriod, unit = "%", metric, variant = "inline", onExpand }: {
  /** "dialog" = inside the PathDialog pop-up: a tall chart, no own close button
   *  (docs/eventlab-path-sparklines-plan.md S4). */
  variant?: "inline" | "dialog";
  /** Inline only: pop this panel out into the large dialog. */
  onExpand?: () => void;
  /** "Period in Charts" (docs/live-window-course-plan.md C2): open Charts with this period shaded in every year. */
  onOpenPeriod?: (data: PathSet) => void;
  /** Metric runs (docs/metric-expansion-plan.md M2): the path's change unit ("%" = price) and the metric's name. */
  unit?: PathUnit;
  metric?: string;
  ticker: string;
  name?: string;
  title: string;
  subtitle?: string;
  queryKey: unknown[];
  load: () => Promise<PathSet | null>;
  /** Key chips (periods / quarters / months) to switch the period shown. */
  keys?: string[];
  activeKey?: string;
  onKey?: (k: string) => void;
  onClose: () => void;
  /** How the panel's numbers relate to the table (shown under the chart). */
  tableNote?: string;
}) {
  const [showAll, setShowAll] = useState(false);
  const dlg = variant === "dialog";
  // Chart chrome per theme: dark keeps the original literals; data lines get guardLine.
  const ct = useChartTheme();
  const dark = ct.theme === "dark";
  const L = (c: string) => guardLine(c, ct.theme);
  const tick = { fontSize: 10, fill: dark ? "#a1a1aa" : ct.text };
  const pct = fmtU(unit);
  const uh = unit === "%" ? "%" : `(${unit || "chg"})`;
  const what = metric ? `change in ${metric}` : "return";
  const { data, isLoading, error } = useQuery({ queryKey, queryFn: load, staleTime: 10 * 60 * 1000 });
  const done = useMemo(() => data?.instances.filter((i) => !i.live) ?? [], [data]);
  const live = data?.instances.find((i) => i.live);
  const rows = useMemo(() => {
    if (!data) return [];
    const recent = data.instances.slice(-10);
    return data.xLabels.map((lbl, k) => {
      const col = data.instances.map((i) => i.points[k]).filter(Number.isFinite).sort((a, b) => a - b);
      const r: Record<string, any> = { k, lbl, mean: data.mean[k], median: quant(col, 0.5), band: [quant(col, 0.25), quant(col, 0.75)], range: col.length ? [col[0], col[col.length - 1]] : [NaN, NaN] };
      if (live) r.live = Number.isFinite(live.points[k]) ? live.points[k] : null;
      if (showAll || data.instances.length === 1) for (const i of recent) r[`i_${i.label}`] = Number.isFinite(i.points[k]) ? i.points[k] : null;
      return r;
    });
  }, [data, live, showAll]);
  const single = data?.instances.length === 1;
  const endMean = data ? data.mean[data.mean.length - 1] : NaN;
  const up = done.filter((i) => i.final > 0).length;

  return (
    <div className={dlg ? "px-4 py-3 text-xs" : "px-3 py-2 bg-background/60 border-y border-border/60 text-xs"} data-testid={`perf-path-${ticker}`} data-variant={variant} onClick={(e) => e.stopPropagation()}>
      <div className="flex items-center gap-2 mb-1.5 flex-wrap">
        <span className="font-mono font-semibold">{ticker}</span>
        {name && <span className="text-[11px] text-muted-foreground truncate max-w-[220px]">{name}</span>}
        <span className="font-medium">{title}</span>
        {subtitle && <span className="text-[10px] text-muted-foreground">{subtitle}</span>}
        {keys && keys.length > 1 && (
          <span className="flex items-center gap-0.5 ml-1" data-testid="perf-path-keys">
            {keys.map((k) => (
              <button key={k} onClick={() => onKey?.(k)} className={`px-1.5 py-0.5 rounded text-[10px] border ${k === activeKey ? "border-primary bg-primary/15 text-foreground" : "border-border text-muted-foreground hover:text-foreground"}`} data-testid={`perf-path-key-${k}`}>{k}</button>
            ))}
          </span>
        )}
        <span className="ml-auto flex items-center gap-2">
          {onOpenPeriod && data && !single && (
            <button className="flex items-center gap-1 text-[10px] text-muted-foreground hover:text-primary" onClick={() => onOpenPeriod(data)}
              title="Open on Charts with this period shaded in every year (green/red = went the average's way, grey = didn't, amber = this year)" data-testid="perf-path-period-charts">
              <CalendarRange className="w-3 h-3" /> Period in Charts
            </button>
          )}
          {!single && (
            <label className="flex items-center gap-1 text-[10px] text-muted-foreground cursor-pointer" title="Draw each of the last 10 instances as a thin line">
              <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} data-testid="perf-path-show-all" /> Each (last 10)
            </label>
          )}
          {onExpand && !dlg && (
            <button className="flex items-center gap-1 text-[10px] text-muted-foreground hover:text-primary" onClick={onExpand} title="Open this chart large (← / → step through the rows)" data-testid="perf-path-expand">
              <Maximize2 className="w-3 h-3" /> Expand
            </button>
          )}
          {!dlg && <button className="text-muted-foreground hover:text-foreground" onClick={onClose} aria-label="Close path" data-testid="perf-path-close"><X className="w-3.5 h-3.5" /></button>}
        </span>
      </div>
      {isLoading && <div className="flex items-center gap-2 text-[11px] text-muted-foreground py-6 justify-center"><Loader2 className="w-3.5 h-3.5 animate-spin" /> Building the path…</div>}
      {error && <div className="text-[11px] text-red-400 py-4 text-center">{(error as Error).message}</div>}
      {!isLoading && !error && !data && <div className="text-[11px] text-muted-foreground py-4 text-center">{metric ? `No ${metric} data for this period.` : "No price data for this period."}</div>}
      {data && (
        <div className="grid gap-3" style={{ gridTemplateColumns: "minmax(0, 1.7fr) minmax(240px, 1fr)" }}>
          <div className="min-w-0">
            <div className="text-[10px] text-muted-foreground mb-0.5">
              {single ? `Cumulative ${what} through the period` : <>Cumulative {what} — <span className="text-emerald-400">average</span> (ends on the table's number) · median (dashed) · middle half (band) · best / worst (faint){live ? <> · <span className="text-amber-400">in progress</span></> : null}</>}
            </div>
            <div className={dlg ? "h-[460px]" : "h-[220px]"} data-testid="perf-path-chart">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={rows} margin={{ top: 4, right: 8, bottom: 0, left: -8 }}>
                  <CartesianGrid stroke={themed("rgba(255,255,255,0.05)", ct.theme)} vertical={false} />
                  <XAxis dataKey="k" type="number" domain={[0, Math.max(1, rows.length - 1)]} tick={tick} tickFormatter={(k) => data.xLabels[k] ?? ""} tickCount={6} />
                  <YAxis tick={tick} tickFormatter={(v) => (unit === "%" ? `${Number(v).toFixed(0)}%` : unit === "bp" ? `${Number(v).toFixed(0)}bp` : `${Number(v).toFixed(2)}${unit}`)} width={44} />
                  <ReferenceLine y={0} stroke="#71717a" />
                  {data.zeroIndex !== undefined && <ReferenceLine x={data.zeroIndex} stroke={L("#fbbf24")} strokeDasharray="3 3" label={{ value: "event", fontSize: 9, fill: L("#fbbf24"), position: "top" }} />}
                  {data.marks?.map((m, i) => <ReferenceLine key={i} x={m.index} stroke={L("#a1a1aa")} strokeDasharray="2 3" label={{ value: m.label, fontSize: 9, fill: L("#a1a1aa"), position: "top" }} />)}
                  <Tooltip contentStyle={{ background: dark ? "#18181b" : ct.tooltipBg, border: `1px solid ${dark ? "#3f3f46" : ct.tooltipBorder}`, fontSize: 11 }} labelFormatter={(k) => data.xLabels[Number(k)] ?? ""}
                    formatter={(v: any, key: any) => {
                      const lbl: Record<string, string> = { mean: single ? (metric ? "Change" : "Return") : "Average", median: "Median", band: "Middle half", range: "Worst–best", live: "In progress" };
                      if (Array.isArray(v)) return [`${pct(v[0], 1)} … ${pct(v[1], 1)}`, lbl[key] ?? key];
                      return [pct(v), lbl[key] ?? String(key).replace(/^i_/, "")];
                    }} />
                  {!single && <Area dataKey="range" stroke="none" fill="#34d399" fillOpacity={0.06} isAnimationActive={false} />}
                  {!single && <Area dataKey="band" stroke="none" fill="#34d399" fillOpacity={0.16} isAnimationActive={false} />}
                  {(showAll && !single) && data.instances.slice(-10).map((i, n) => <Line key={i.label} dataKey={`i_${i.label}`} stroke={L(COLORS[n % COLORS.length])} strokeWidth={1} strokeOpacity={0.55} dot={false} isAnimationActive={false} connectNulls={false} />)}
                  {!single && <Line dataKey="median" stroke={L("#d4d4d8")} strokeDasharray="4 3" strokeWidth={1.2} dot={false} isAnimationActive={false} />}
                  <Line dataKey="mean" stroke={L(endMean >= 0 ? "#34d399" : "#f87171")} strokeWidth={2.2} dot={false} isAnimationActive={false} />
                  {live && !single && <Line dataKey="live" stroke={L("#fbbf24")} strokeWidth={2} dot={false} isAnimationActive={false} connectNulls={false} />}
                </ComposedChart>
              </ResponsiveContainer>
            </div>
            {tableNote && <div className="text-[10px] text-muted-foreground mt-1">{tableNote}</div>}
          </div>
          <div className="min-w-0 flex flex-col gap-2 text-[11px]">
            <div className="grid grid-cols-2 gap-x-3 gap-y-1" data-testid="perf-path-stats">
              <div><div className="text-[10px] text-muted-foreground">{single ? (metric ? "Change" : "Return") : "Average at end"}</div><div className="font-mono" data-testid="perf-path-end">{pct(endMean)}</div></div>
              {!single && <div><div className="text-[10px] text-muted-foreground">Median at end</div><div className="font-mono" data-testid="perf-path-median">{done.length ? pct(quant(done.map((i) => i.final).sort((a, b) => a - b), 0.5)) : "—"}</div></div>}
              {!single && <div><div className="text-[10px] text-muted-foreground">Finished</div><div className="font-mono">{done.length}{live ? " + 1 in progress" : ""}</div></div>}
              {!single && <div><div className="text-[10px] text-muted-foreground">Up</div><div className="font-mono">{done.length ? `${up} of ${done.length} (${Math.round((up / done.length) * 100)}%)` : "—"}</div></div>}
              {!single && <div><div className="text-[10px] text-muted-foreground">Best / worst</div><div className="font-mono">{done.length ? `${pct(Math.max(...done.map((i) => i.final)), 1)} / ${pct(Math.min(...done.map((i) => i.final)), 1)}` : "—"}</div></div>}
              {single && data.marks && (
                <>
                  <div><div className="text-[10px] text-muted-foreground">Highest touched</div><div className="font-mono">{pct(data.instances[0].points[data.marks[0].index])} · {data.xLabels[data.marks[0].index]}</div></div>
                  <div><div className="text-[10px] text-muted-foreground">Lowest touched</div><div className="font-mono">{pct(data.instances[0].points[data.marks[1].index])} · {data.xLabels[data.marks[1].index]}</div></div>
                </>
              )}
            </div>
            {!single && (
              <div className={`${dlg ? "max-h-[400px]" : "max-h-[170px]"} overflow-y-auto rounded border border-border/50`}>
                <table className="w-full text-[10px]" data-testid="perf-path-instances">
                  <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card"><tr className="text-muted-foreground"><th className="text-left px-1.5 py-0.5 font-medium">{data.zeroIndex !== undefined ? "Event" : "Year"}</th><th className="text-right px-1.5 py-0.5 font-medium" data-col="final"><Hinted id="ppath-col-final" span hint={{ does: `${metric ? `Change in ${metric}` : "Return"} at the end of the ${data.zeroIndex !== undefined ? "event window" : "period"} for this ${data.zeroIndex !== undefined ? "event" : "year"}.` }}><span>Final {uh}</span></Hinted></th><th className="text-right px-1.5 py-0.5 font-medium" data-col="low"><Hinted id="ppath-col-low" span hint={{ does: `Lowest running ${what} reached during the instance (vs its start).`, read: "The worst drawdown along the way." }}><span>Lowest {uh}</span></Hinted></th><th className="text-right px-1.5 py-0.5 font-medium" data-col="high"><Hinted id="ppath-col-high" span hint={{ does: `Highest running ${what} reached during the instance (vs its start).` }}><span>Highest {uh}</span></Hinted></th></tr></thead>
                  <tbody>
                    {[...data.instances].reverse().map((i) => {
                      const fin = i.points.filter(Number.isFinite);
                      return (
                        <tr key={i.label} className={`border-t border-border/30 ${i.live ? "text-amber-400" : ""}`}>
                          <td className="px-1.5 py-0.5">{i.label}{i.live ? " (in progress)" : ""}</td>
                          <td className={`text-right px-1.5 py-0.5 font-mono ${i.final > 0 ? "text-emerald-400" : i.final < 0 ? "text-red-400" : ""}`}>{pct(i.final)}</td>
                          <td className="text-right px-1.5 py-0.5 font-mono text-muted-foreground">{pct(Math.min(...fin), 1)}</td>
                          <td className="text-right px-1.5 py-0.5 font-mono text-muted-foreground">{pct(Math.max(...fin), 1)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
