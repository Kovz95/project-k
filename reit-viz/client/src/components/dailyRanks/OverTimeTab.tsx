// Daily Ranks › Over time: every name's place (or its own reading) on each saved day.
import { useMemo, useState } from "react";
import { Hinted } from "@/components/Hinted";
import { ColHead } from "@/components/ColHead";
import { HEAD_CELL, STICKY_HEAD, ScrollTable } from "@/components/ScrollTable";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { useTableSort } from "@/lib/useTableSort";
import { RankLineChart, RANK_PALETTE, type ChartSeries } from "@/pages/weeklyRanks/rankCharts";
import type { DailyHistory, DailyLatest, DailySetupInfo } from "@/lib/dailyRanksApi";
import { closeDay, useDailyHistory } from "@/lib/dailyRanksClient";
import { READING_LABEL, readingOf } from "@/lib/dailyRank";
import { DR_HISTORY_COLUMNS } from "@/lib/hints/dailyRanks";
import { MoveCell, ReadingBadge } from "./parts";

const FAINT = 120, LINES = 8;
interface Row { t: string; now: number; best: number; worst: number; avg: number; back20: number | null; top: number; a: number | null; days: number }

export function historyRows(h: DailyHistory, order: string[]): Row[] {
  const D = h.dates.length;
  return order.map((t) => {
    const v = h.r[t] ?? [], x = v.filter((q): q is number => q != null), last = h.a[t]?.[D - 1] ?? null;
    // In the top fifth of the list as it was that day.
    let top = 0; v.forEach((q, d) => { if (q != null && q <= Math.max(1, Math.floor(h.counts[d] / 5))) top++; });
    return { t, now: v[D - 1] ?? NaN, best: Math.min(...x), worst: Math.max(...x), avg: x.reduce((p, q) => p + q, 0) / x.length, back20: v[D - 21] ?? null, top: x.length ? top / x.length : 0, a: last, days: x.length };
  });
}

export function OverTimeTab({ d, setup }: { d: DailyLatest; setup: DailySetupInfo }) {
  const q = useDailyHistory(setup);
  const [mode, setMode] = useState<"r" | "a">("r");
  const [picked, setPicked] = useState<string[] | null>(null);
  const order = useMemo(() => d.run!.names.map((x) => x.t), [d]);
  const canAlone = d.run!.names.some((x) => x.a != null), by = canAlone ? mode : "r";
  const shown = picked ?? order.slice(0, LINES);
  const h = q.data;
  const rows = useMemo(() => (h ? historyRows(h, order) : []), [h, order]);
  const sort = useTableSort<Row>("now", "asc", "asc", "dr-history");
  const list = sort.apply(rows, (r, k) => (k === "t" ? r.t : k === "topfifth" ? r.top : (r as any)[k]));
  // Colours stay with the name while it is picked, whatever its place.
  const series = useMemo<ChartSeries[]>(() => {
    if (!h) return [];
    const on = new Set(shown), src = h[by];
    const faint = order.length > FAINT + shown.length ? order.filter((_, i) => i % Math.ceil(order.length / FAINT) === 0) : order;
    return [...new Set([...faint, ...shown])].filter((t) => src[t]).map((t) => ({ key: t, label: t, values: src[t], strong: on.has(t), color: on.has(t) ? RANK_PALETTE[shown.indexOf(t) % RANK_PALETTE.length] : undefined }));
  }, [h, by, order, shown]);
  if (!h) return <p className="p-4 text-xs text-muted-foreground">{q.isError ? `The history couldn't be read: ${(q.error as Error).message}` : "Loading the saved days…"}</p>;
  const maxN = Math.max(...h.counts, 1), firstLive = h.kinds.indexOf("live"), live = h.kinds.filter((k) => k === "live").length;
  const toggle = (t: string) => setPicked(shown.includes(t) ? shown.filter((x) => x !== t) : [...shown, t]);
  const th = (key: string, label: string, align: "left" | "right" = "right") => <th className={`${HEAD_CELL} px-2 py-1.5 font-medium text-${align}`}><ColHead label={label} col={key} hint={DR_HISTORY_COLUMNS[key]} align={align} sort={sort} wrap={label.length > 12} /></th>;
  return (
    <div className="space-y-3 p-3" data-testid="dr-history">
      <div className="flex items-center gap-2 flex-wrap text-[11px]">
        {canAlone && <div className="inline-flex rounded border border-border overflow-hidden h-6">
          {(["r", "a"] as const).map((m) => <Hinted key={m} id={`dr-ot-mode-${m}`}><button type="button" onClick={() => setMode(m)} data-testid={`dr-ot-mode-${m}`} className={`px-2 ${m === "a" ? "border-l border-border" : ""} ${by === m ? "bg-primary text-primary-foreground" : "bg-card text-muted-foreground hover:text-foreground"}`}>{m === "r" ? "Place in the list" : "On its own"}</button></Hinted>)}
        </div>}
        <span className="flex items-center gap-1 flex-wrap" data-testid="dr-ot-chips">
          {shown.map((t, i) => <Hinted key={t} id="dr-ot-chip"><button type="button" onClick={() => toggle(t)} data-testid={`dr-ot-chip-${t}`} className="inline-flex items-center gap-1 px-1.5 rounded border border-border font-mono text-[10.5px] hover:border-destructive/60"><span className="inline-block w-2 h-2 rounded-full" style={{ background: RANK_PALETTE[i % RANK_PALETTE.length] }} aria-hidden />{t} ×</button></Hinted>)}
        </span>
        <Hinted id="dr-ot-top"><button type="button" onClick={() => setPicked(null)} className="h-6 px-2 rounded border border-border text-muted-foreground hover:text-foreground" data-testid="dr-ot-top">Top {LINES}</button></Hinted>
        <Hinted id="dr-ot-bottom"><button type="button" onClick={() => setPicked(order.slice(-LINES))} className="h-6 px-2 rounded border border-border text-muted-foreground hover:text-foreground" data-testid="dr-ot-bottom">Bottom {LINES}</button></Hinted>
      </div>
      <p className="text-[11px] text-muted-foreground" data-testid="dr-ot-kinds">
        {h.dates.length} saved days, {closeDay(h.dates[0])} to {closeDay(h.dates[h.dates.length - 1])}: {live} ranked live{live < h.dates.length ? `, ${h.dates.length - live} filled in later from prices up to each day, using today's members` : ""}.
      </p>
      {h.dates.length > 1 && series.length > 0 ? (
        <div className="rounded border border-border bg-card p-2">
          <RankLineChart dates={h.dates} series={series} yMin={by === "r" ? 1 : -100} yMax={by === "r" ? maxN : 100} invert={by === "r"} yTicks={by === "r" ? [1, Math.round(maxN / 4), Math.round(maxN / 2), Math.round((3 * maxN) / 4), maxN].filter((v, i, a) => v > 0 && a.indexOf(v) === i) : [-100, -50, 0, 50, 100]}
            fmtY={(v) => (by === "r" ? `#${v}` : v > 0 ? `+${v}` : String(v))} height={340} markers={firstLive > 0 ? [{ date: h.dates[firstLive], label: "First day ranked live" }] : []}
            tooltip={(s, i) => { const v = s.values[i]; return `${s.label} · ${closeDay(h.dates[i])}: ${v == null ? "not ranked" : by === "r" ? `#${v} of ${h.counts[i]}` : `${READING_LABEL[readingOf(v)]} (${v > 0 ? "+" : ""}${v})`}`; }} testId="dr-ot-chart" />
        </div>
      ) : <p className="text-xs text-muted-foreground">The chart starts once a second day is saved.</p>}
      <ScrollTable className="rounded border border-border bg-card" maxHeight="60vh">
        <table className="w-full text-xs whitespace-nowrap">
          <thead className={STICKY_HEAD}><tr className="border-b border-border text-muted-foreground align-bottom">{th("now", "Rank now")}{th("t", "Ticker", "left")}{th("back20", "Moved in 20 days")}{th("best", "Best")}{th("worst", "Worst")}{th("avg", "Average")}{th("topfifth", "Days in top fifth")}{canAlone && th("a", "On its own", "left")}</tr></thead>
          <tbody>{list.map((r) => (
            <tr key={r.t} className={`border-b border-border/50 cursor-pointer hover:bg-accent/50 ${shown.includes(r.t) ? "bg-accent/30" : ""}`} onClick={() => toggle(r.t)} title={shown.includes(r.t) ? "Click to take its line off the chart" : "Click to draw its line"} data-testid={`dr-ot-row-${r.t}`}>
              <td className="px-2 py-1 text-right tabular-nums font-semibold">{r.now}</td>
              <td className="px-2 py-1 font-mono font-semibold"><span className="inline-flex items-center gap-1.5">{r.t}<OpenInChartsButton ticker={r.t} source="Daily Ranks" testId="dr-ot-open" /></span></td>
              <td className="px-2 py-1 text-right"><MoveCell now={r.now} was={r.back20} /></td>
              <td className="px-2 py-1 text-right tabular-nums">{r.best}</td><td className="px-2 py-1 text-right tabular-nums">{r.worst}</td><td className="px-2 py-1 text-right tabular-nums">{r.avg.toFixed(1)}</td>
              <td className="px-2 py-1 text-right tabular-nums">{Math.round(100 * r.top)}%</td>
              {canAlone && <td className="px-2 py-1"><ReadingBadge value={r.a} /></td>}
            </tr>
          ))}</tbody>
        </table>
      </ScrollTable>
    </div>
  );
}
