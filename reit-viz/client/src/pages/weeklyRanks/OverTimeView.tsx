// Weekly Ranks › Over time (docs/weekly-ranks-rebuild-plan.md §2.2): every name's rank
// at every recorded point — automatic points (one per day the order changed), saved
// snapshots and today's live order — as a bump chart plus a table.
import { useMemo, useState } from "react";
import { Hinted } from "@/components/Hinted";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { useTableSort, SortHeader } from "@/lib/useTableSort";
import { WR_HINTS } from "@/lib/hints/weeklyRanks";
import { nameTrend, rankSeries, type ChartPoint, type SeriesMode } from "@/lib/rankTrends";
import { RankLineChart, RANK_PALETTE, type ChartSeries } from "@/pages/weeklyRanks/rankCharts";

const RECENT_COLS = 12;

export function OverTimeView({
  points,
  order,
  nameOf,
  groupOptions,
  groupOf,
}: {
  points: ChartPoint[];
  order: string[];
  nameOf: (t: string) => string;
  /** Classification levels for "Colour by" (value "none" = one colour per name). */
  groupOptions: Array<{ value: string; label: string }>;
  groupOf: (t: string, level: string) => string;
}) {
  const [mode, setMode] = useState<SeriesMode>("rank");
  const [picked, setPicked] = useState<string[] | null>(null); // null = the current top 10
  const [colorBy, setColorBy] = useState("none");
  const shown = picked ?? order.slice(0, 10);
  const shownSet = useMemo(() => new Set(shown), [shown]);

  const dates = useMemo(() => points.map((p) => p.date), [points]);
  // Every name that was ever ranked (names dropped since still draw their history).
  const allNames = useMemo(() => {
    const s = new Set<string>(order);
    for (const p of points) for (const t of p.order) s.add(t);
    return [...s];
  }, [points, order]);
  const series = useMemo(() => rankSeries(points, allNames, mode), [points, allNames, mode]);
  const maxN = useMemo(() => Math.max(1, ...points.map((p) => p.order.length)), [points]);

  const groupColor = useMemo(() => {
    if (colorBy === "none") return null;
    const m = new Map<string, string>();
    for (const t of shown) { const g = groupOf(t, colorBy); if (!m.has(g)) m.set(g, RANK_PALETTE[m.size % RANK_PALETTE.length]); }
    return m;
  }, [colorBy, shown, groupOf]);

  const chartSeries = useMemo<ChartSeries[]>(() => allNames.map((t) => {
    const strong = shownSet.has(t);
    const color = !strong ? undefined : groupColor ? groupColor.get(groupOf(t, colorBy)) : RANK_PALETTE[shown.indexOf(t) % RANK_PALETTE.length];
    return { key: t, label: t, values: series[t], strong, color };
  }), [allNames, series, shownSet, shown, groupColor, groupOf, colorBy]);

  const tip = (s: ChartSeries, i: number) => {
    const v = s.values[i];
    const p = points[i];
    let prev: number | null = null;
    for (let j = i - 1; j >= 0; j--) if (s.values[j] != null) { prev = s.values[j]; break; }
    const fmt = (x: number) => (mode === "rank" ? `#${x}` : `${Math.round(x)}th pct`);
    const where = p.kind === "snapshot" ? ` (snapshot “${p.label}”)` : p.kind === "live" ? " (today)" : "";
    return v == null ? `${s.key}: not ranked on ${p.date}` : `${s.key} · ${fmt(v)} on ${p.date}${where}${prev != null ? ` · was ${fmt(prev)}` : ""}`;
  };

  // Table
  const recent = useMemo(() => points.map((p, i) => ({ p, i })).slice(-RECENT_COLS).reverse(), [points]);
  const trends = useMemo(() => new Map(order.map((t) => [t, nameTrend(points, t, 10)])), [order, points]);
  const sort = useTableSort<string>("", "asc", "asc", "wr-ot");
  const rows = useMemo(() => sort.apply(order, (t, key) => {
    const tr = trends.get(t)!;
    switch (key) {
      case "ticker": return t;
      case "name": return nameOf(t);
      case "now": return order.indexOf(t) + 1;
      case "best": return tr.best;
      case "worst": return tr.worst;
      case "avg": return tr.avg;
      case "top": return tr.weeksInTop;
      default: return null;
    }
  }), [sort.apply, order, trends, nameOf]); // eslint-disable-line react-hooks/exhaustive-deps

  const togglePick = (t: string) => {
    const cur = picked ?? order.slice(0, 10);
    setPicked(cur.includes(t) ? cur.filter((x) => x !== t) : [...cur, t]);
  };
  const markers = points.filter((p) => p.kind === "snapshot").map((p) => ({ date: p.date, label: `Snapshot: ${p.label ?? p.date}` }));
  const yTicks = mode === "pct" ? [0, 25, 50, 75, 100] : [1, ...[5, 10, 20, 30, 40, 50, 75, 100, 150, 200].filter((v) => v < maxN), maxN].filter((v, i, a) => a.indexOf(v) === i);

  return (
    <div className="flex-1 min-h-0 overflow-auto p-3 space-y-3" data-testid="wr-ot-view">
      <div className="flex items-center gap-2 flex-wrap text-[11px]">
        <div className="inline-flex rounded border border-border overflow-hidden h-6">
          {(["rank", "pct"] as const).map((m) => (
            <Hinted key={m} id={`wr-ot-mode-${m}`}><button type="button" onClick={() => setMode(m)} data-testid={`wr-ot-mode-${m}`}
              className={`px-2 ${m === "pct" ? "border-l border-border" : ""} ${mode === m ? "bg-primary text-primary-foreground" : "bg-card text-muted-foreground hover:text-foreground"}`}>
              {m === "rank" ? "Rank" : "Percentile"}
            </button></Hinted>
          ))}
        </div>
        <span className="text-muted-foreground">colour by</span>
        <Hinted id="wr-ot-color"><select value={colorBy} onChange={(e) => setColorBy(e.target.value)} data-testid="wr-ot-color"
          className="h-6 bg-background border border-border rounded px-1 text-[11px]">
          <option value="none">Each name</option>
          {groupOptions.filter((g) => g.value !== "none").map((g) => <option key={g.value} value={g.value}>{g.label}</option>)}
        </select></Hinted>
        <span className="text-muted-foreground ml-2">showing</span>
        <span className="flex items-center gap-1 flex-wrap" data-testid="wr-ot-chips">
          {shown.map((t) => (
            <Hinted key={t} id="wr-ot-chip"><button type="button" onClick={() => togglePick(t)} data-testid={`wr-ot-chip-${t}`}
              className="px-1.5 rounded border border-border font-mono text-[10.5px] hover:border-destructive/60"
              style={{ color: chartSeries.find((s) => s.key === t)?.color }}>{t} ×</button></Hinted>
          ))}
        </span>
        <Hinted id="wr-ot-top10"><button type="button" onClick={() => setPicked(null)} data-testid="wr-ot-top10"
          className="h-6 px-2 rounded border border-border text-muted-foreground hover:text-foreground">Top 10</button></Hinted>
        <Hinted id="wr-ot-clear"><button type="button" onClick={() => setPicked([])} data-testid="wr-ot-clear"
          className="h-6 px-2 rounded border border-border text-muted-foreground hover:text-foreground">Clear</button></Hinted>
        <span className="ml-auto text-muted-foreground" data-testid="wr-ot-count">{points.length} point{points.length === 1 ? "" : "s"}{points.length ? ` · ${points[0].date} → ${points[points.length - 1].date}` : ""}</span>
      </div>

      {points.length < 2 && (
        <div className="rounded border border-border bg-card/40 px-3 py-2 text-[11px] text-muted-foreground" data-testid="wr-ot-empty">
          History starts now. The page records your order on each day it changes, and every snapshot you save adds a point, so the lines fill in as you re-rank. Click a row below to pick which names to draw.
        </div>
      )}
      {points.length > 0 && (
        <div className="rounded border border-border bg-card/30 p-2">
          <RankLineChart
            dates={dates}
            series={chartSeries}
            yMin={mode === "rank" ? 1 : 0}
            yMax={mode === "rank" ? maxN : 100}
            invert={mode === "rank"}
            yTicks={yTicks}
            fmtY={(v) => (mode === "rank" ? `#${v}` : `${v}`)}
            markers={markers}
            tooltip={tip}
            testId="wr-ot-chart"
          />
          <div className="text-[10px] text-muted-foreground px-1">
            {mode === "rank" ? "#1 at the top." : "Percentile: 100 = top of the ranking, 0 = bottom (fair when the number of names changes)."} Faint lines are the other names; hover any line. Dashed lines mark saved snapshots.
          </div>
        </div>
      )}

      <div className="border border-border rounded overflow-auto max-h-[60vh]" data-scroll-table="">
        <table className="w-full text-xs" data-testid="wr-ot-table">
          <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card text-[10px] text-muted-foreground">
            <tr>
              <th className="text-left p-1.5 align-bottom"><SortHeader label="Ticker" columnKey="ticker" sort={sort} hint={WR_HINTS["wr-ot-col-ticker"]} hintId="wr-ot-col-ticker" /></th>
              <th className="text-left p-1.5 align-bottom"><SortHeader label="Name" columnKey="name" sort={sort} hint={WR_HINTS["wr-ot-col-name"]} hintId="wr-ot-col-name" /></th>
              <th className="text-right p-1.5 align-bottom"><SortHeader label="Now" columnKey="now" sort={sort} align="right" hint={WR_HINTS["wr-ot-col-now"]} hintId="wr-ot-col-now" /></th>
              <th className="text-right p-1.5 align-bottom"><SortHeader label="Best" columnKey="best" sort={sort} align="right" hint={WR_HINTS["wr-ot-col-best"]} hintId="wr-ot-col-best" /></th>
              <th className="text-right p-1.5 align-bottom"><SortHeader label="Worst" columnKey="worst" sort={sort} align="right" hint={WR_HINTS["wr-ot-col-worst"]} hintId="wr-ot-col-worst" /></th>
              <th className="text-right p-1.5 align-bottom"><SortHeader label="Avg" columnKey="avg" sort={sort} align="right" hint={WR_HINTS["wr-ot-col-avg"]} hintId="wr-ot-col-avg" /></th>
              <th className="text-right p-1.5 align-bottom"><SortHeader label="Weeks in top 10" columnKey="top" sort={sort} align="right" hint={WR_HINTS["wr-ot-col-top"]} hintId="wr-ot-col-top" /></th>
              {recent.map(({ p, i }) => (
                <th key={i} className="text-right p-1.5 align-bottom font-normal whitespace-nowrap" data-testid="wr-ot-col-date" title={p.kind === "snapshot" ? `Snapshot: ${p.label}` : p.kind === "live" ? "Today (live)" : "Recorded automatically"}>
                  {p.kind === "live" ? "Today" : p.date.slice(5)}{p.kind === "snapshot" ? " ●" : ""}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((t) => {
              const tr = trends.get(t)!;
              const on = shownSet.has(t);
              return (
                <tr key={t} className={`border-t border-border/40 cursor-pointer ${on ? "bg-primary/[0.06]" : "hover:bg-card/60"}`} onClick={() => togglePick(t)} data-testid={`wr-ot-row-${t}`} data-picked={on ? "true" : "false"}>
                  <td className="p-1.5 font-mono font-semibold whitespace-nowrap">
                    {on && <span className="inline-block w-2 h-2 rounded-full mr-1 align-middle" style={{ background: chartSeries.find((s) => s.key === t)?.color }} />}
                    {t}
                    <span onClick={(e) => e.stopPropagation()}><OpenInChartsButton ticker={t} source="Weekly Ranks" className="ml-1.5" testId={`wr-ot-open-charts-${t}`} /></span>
                  </td>
                  <td className="p-1.5 text-muted-foreground truncate max-w-[200px]">{nameOf(t)}</td>
                  <td className="p-1.5 text-right font-mono" data-testid={`wr-ot-now-${t}`}>{order.indexOf(t) + 1}</td>
                  <td className="p-1.5 text-right font-mono" data-testid={`wr-ot-best-${t}`}>{tr.best ?? "—"}</td>
                  <td className="p-1.5 text-right font-mono" data-testid={`wr-ot-worst-${t}`}>{tr.worst ?? "—"}</td>
                  <td className="p-1.5 text-right font-mono">{tr.avg == null ? "—" : tr.avg.toFixed(1)}</td>
                  <td className="p-1.5 text-right font-mono" data-testid={`wr-ot-top-${t}`}>{tr.weeksInTop}</td>
                  {recent.map(({ p, i }) => {
                    const r = series[t]?.[i] ?? null;
                    let prev: number | null = null;
                    for (let j = i - 1; j >= 0; j--) { const v = series[t]?.[j]; if (v != null) { prev = v; break; } }
                    const better = r != null && prev != null && (mode === "rank" ? r < prev : r > prev);
                    const worse = r != null && prev != null && (mode === "rank" ? r > prev : r < prev);
                    return (
                      <td key={i} className={`p-1.5 text-right font-mono ${better ? "text-emerald-800 dark:text-emerald-400" : worse ? "text-rose-800 dark:text-rose-400" : ""}`} data-testid={`wr-ot-cell-${t}`}>
                        {r == null ? <span className="text-muted-foreground dark:text-muted-foreground/85">—</span> : mode === "rank" ? r : Math.round(r)}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
