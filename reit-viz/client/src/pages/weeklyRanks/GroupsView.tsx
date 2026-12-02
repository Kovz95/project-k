// Weekly Ranks › Groups (docs/weekly-ranks-rebuild-plan.md §3.2): is a classification
// group (a sector, subindustry, country, tag, Book side…) ranked above or below the
// rest? Standings strip, a table with tilt z, a head-to-head matrix and each group's
// standing over time. Maths: lib/rankTrends (groupStats / tiltZ / headToHead / groupSeries).
import { Fragment, useMemo, useState } from "react";
import { Hinted } from "@/components/Hinted";
import { useTableSort, SortHeader } from "@/lib/useTableSort";
import { WR_HINTS } from "@/lib/hints/weeklyRanks";
import { groupSeries, groupStats, headToHead, type ChartPoint, type GroupStat } from "@/lib/rankTrends";
import { RankLineChart, RANK_PALETTE, type ChartSeries } from "@/pages/weeklyRanks/rankCharts";

const zTone = (z: number | null): string =>
  z == null ? "text-muted-foreground" : z >= 2 ? "text-emerald-800 dark:text-emerald-400 font-semibold" : z >= 1 ? "text-emerald-800 dark:text-emerald-300" : z <= -2 ? "text-rose-800 dark:text-rose-400 font-semibold" : z <= -1 ? "text-rose-800 dark:text-rose-300" : "";
const zBar = (z: number | null): string =>
  z == null ? "#94a3b8" : z >= 2 ? "#10b981" : z >= 1 ? "#6ee7b7" : z <= -2 ? "#ef4444" : z <= -1 ? "#fca5a5" : "#94a3b8";
const pct = (v: number) => `${Math.round(v * 100)}%`;
/** Head-to-head cell: ≥50% leans green, below leans red. */
const h2hBg = (share: number | null): string => {
  if (share == null) return "transparent";
  const d = Math.max(-1, Math.min(1, (share - 0.5) * 2));
  return d >= 0 ? `rgba(16,185,129,${0.08 + 0.5 * d})` : `rgba(239,68,68,${0.08 + 0.5 * -d})`;
};

export function GroupsView({
  order,
  pins,
  points,
  groupOf,
  levelLabel,
  compare,
}: {
  order: string[];
  pins: Array<[string, string]>;
  points: ChartPoint[];
  /** Group label of a name at the chosen level (always a string; callers supply the fallback). */
  groupOf: (t: string) => string;
  levelLabel: string;
  /** The ranking to measure change against (a week ago or the chosen snapshot). */
  compare: { label: string; order: string[] } | null;
}) {
  const stats = useMemo(() => groupStats(order, groupOf), [order, groupOf]);
  const before = useMemo(() => (compare ? new Map(groupStats(compare.order, groupOf).map((g) => [g.label, g.avgPct])) : null), [compare, groupOf]);
  const h2h = useMemo(() => headToHead(order, groupOf, pins), [order, groupOf, pins]);
  const [openRow, setOpenRow] = useState<string | null>(null);

  const sort = useTableSort<GroupStat>("", "desc", "desc", "wr-g");
  const rows = useMemo(() => sort.apply(stats, (g, key) => {
    switch (key) {
      case "label": return g.label;
      case "count": return g.count;
      case "avg": return g.avgRank;
      case "median": return g.medianRank;
      case "pct": return g.avgPct;
      case "topq": return g.topQ;
      case "botq": return g.bottomQ;
      case "best": return g.best;
      case "worst": return g.worst;
      case "z": return g.tiltZ;
      case "delta": { const b = before?.get(g.label); return b == null ? null : g.avgPct - b; }
      default: return null;
    }
  }), [sort.apply, stats, before]); // eslint-disable-line react-hooks/exhaustive-deps

  // Over time: the biggest groups by default (up to 6); chips toggle.
  const [picked, setPicked] = useState<string[] | null>(null);
  const defaultPick = useMemo(() => stats.slice().sort((a, b) => b.count - a.count).slice(0, 6).map((g) => g.label), [stats]);
  const shown = picked ?? defaultPick;
  const series = useMemo(() => groupSeries(points, groupOf, stats.map((g) => g.label)), [points, groupOf, stats]);
  const chartSeries = useMemo<ChartSeries[]>(() => stats.map((g) => ({
    key: g.label, label: g.label, values: series[g.label] ?? [], strong: shown.includes(g.label),
    color: shown.includes(g.label) ? RANK_PALETTE[shown.indexOf(g.label) % RANK_PALETTE.length] : undefined,
  })), [stats, series, shown]);
  const togglePick = (l: string) => setPicked((p) => { const cur = p ?? defaultPick; return cur.includes(l) ? cur.filter((x) => x !== l) : [...cur, l]; });

  const strip = useMemo(() => stats.slice().sort((a, b) => b.avgPct - a.avgPct), [stats]);
  const matrixLabels = h2h.labels.slice(0, 16);

  if (!order.length) return <div className="flex-1 flex items-center justify-center text-sm text-muted-foreground" data-testid="wr-g-view">Rank some names first.</div>;

  return (
    <div className="flex-1 min-h-0 overflow-auto p-3 space-y-4" data-testid="wr-g-view">
      <div className="text-[11px] text-muted-foreground">
        Groups by <b className="text-foreground">{levelLabel}</b> · {order.length} names in {stats.length} groups
        {compare ? <> · change measured against <b className="text-foreground">{compare.label}</b></> : null}
        <span className="ml-2">(pick another level with “group by” above)</span>
      </div>

      {/* Standings strip */}
      <div className="rounded border border-border bg-card/30 p-2" data-testid="wr-g-strip">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mb-1">Average percentile (100 = everything at the top · line = middle of the pack)</div>
        <div className="space-y-0.5">
          {strip.map((g) => (
            <div key={g.label} className="flex items-center gap-2 text-[11px]" data-testid="wr-g-bar" data-label={g.label}>
              <span className="w-48 truncate text-right" title={g.label}>{g.label}</span>
              <span className="relative flex-1 h-3.5 rounded bg-muted/50">
                <span className="absolute inset-y-0 left-0 rounded" style={{ width: `${Math.max(1, g.avgPct)}%`, background: zBar(g.tiltZ) }} />
                <span className="absolute inset-y-[-2px] left-1/2 w-px bg-foreground/50" />
              </span>
              <span className="w-10 text-right font-mono tabular-nums">{Math.round(g.avgPct)}</span>
              <span className={`w-16 text-right font-mono tabular-nums ${zTone(g.tiltZ)}`} title="Tilt z">{g.tiltZ == null ? "—" : `z ${g.tiltZ >= 0 ? "+" : ""}${g.tiltZ.toFixed(1)}`}</span>
              <span className="w-10 text-right text-muted-foreground tabular-nums">{g.count}</span>
            </div>
          ))}
        </div>
      </div>

      {/* Table */}
      <div className="border border-border rounded overflow-auto max-h-[60vh]" data-scroll-table="">
        <table className="w-full text-xs" data-testid="wr-g-table">
          <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card text-[10px] text-muted-foreground">
            <tr>
              <th className="text-left p-1.5 align-bottom"><SortHeader label={levelLabel} columnKey="label" sort={sort} hint={WR_HINTS["wr-g-col-group"]} hintId="wr-g-col-group" /></th>
              <th className="text-right p-1.5 align-bottom"><SortHeader label="Names" columnKey="count" sort={sort} align="right" hint={WR_HINTS["wr-g-col-count"]} hintId="wr-g-col-count" /></th>
              <th className="text-right p-1.5 align-bottom"><SortHeader label="Avg rank" columnKey="avg" sort={sort} align="right" hint={WR_HINTS["wr-g-col-avg"]} hintId="wr-g-col-avg" /></th>
              <th className="text-right p-1.5 align-bottom"><SortHeader label="Median" columnKey="median" sort={sort} align="right" hint={WR_HINTS["wr-g-col-median"]} hintId="wr-g-col-median" /></th>
              <th className="text-right p-1.5 align-bottom"><SortHeader label="Avg pct" columnKey="pct" sort={sort} align="right" hint={WR_HINTS["wr-g-col-pct"]} hintId="wr-g-col-pct" /></th>
              <th className="text-right p-1.5 align-bottom"><SortHeader label="Top ¼" columnKey="topq" sort={sort} align="right" hint={WR_HINTS["wr-g-col-topq"]} hintId="wr-g-col-topq" /></th>
              <th className="text-right p-1.5 align-bottom"><SortHeader label="Bottom ¼" columnKey="botq" sort={sort} align="right" hint={WR_HINTS["wr-g-col-botq"]} hintId="wr-g-col-botq" /></th>
              <th className="text-right p-1.5 align-bottom"><SortHeader label="Best" columnKey="best" sort={sort} align="right" hint={WR_HINTS["wr-g-col-best"]} hintId="wr-g-col-best" /></th>
              <th className="text-right p-1.5 align-bottom"><SortHeader label="Worst" columnKey="worst" sort={sort} align="right" hint={WR_HINTS["wr-g-col-worst"]} hintId="wr-g-col-worst" /></th>
              <th className="text-right p-1.5 align-bottom"><SortHeader label="Tilt z" columnKey="z" sort={sort} align="right" hint={WR_HINTS["wr-g-col-z"]} hintId="wr-g-col-z" /></th>
              <th className="text-right p-1.5 pr-3 align-bottom"><SortHeader label="Δ pct" columnKey="delta" sort={sort} align="right" hint={WR_HINTS["wr-g-col-delta"]} hintId="wr-g-col-delta" /></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((g) => {
              const b = before?.get(g.label);
              const d = b == null ? null : g.avgPct - b;
              return (
                <Fragment key={g.label}>
                  <tr className="border-t border-border/40 cursor-pointer hover:bg-card/60" onClick={() => setOpenRow(openRow === g.label ? null : g.label)} data-testid="wr-g-row" data-label={g.label}>
                    <td className="p-1.5"><span className="inline-block w-3 text-muted-foreground">{openRow === g.label ? "▾" : "▸"}</span>{g.label}</td>
                    <td className="p-1.5 text-right font-mono" data-testid="wr-g-count">{g.count}</td>
                    <td className="p-1.5 text-right font-mono" data-testid="wr-g-avg">{g.avgRank.toFixed(1)}</td>
                    <td className="p-1.5 text-right font-mono">{g.medianRank}</td>
                    <td className="p-1.5 text-right font-mono" data-testid="wr-g-pct">{Math.round(g.avgPct)}</td>
                    <td className="p-1.5 text-right font-mono">{pct(g.topQ)}</td>
                    <td className="p-1.5 text-right font-mono">{pct(g.bottomQ)}</td>
                    <td className="p-1.5 text-right font-mono">{g.best}</td>
                    <td className="p-1.5 text-right font-mono">{g.worst}</td>
                    <td className={`p-1.5 text-right font-mono ${zTone(g.tiltZ)}`} data-testid="wr-g-z">{g.tiltZ == null ? "—" : `${g.tiltZ >= 0 ? "+" : ""}${g.tiltZ.toFixed(2)}`}</td>
                    <td className={`p-1.5 pr-3 text-right font-mono ${d == null ? "text-muted-foreground" : d > 0.5 ? "text-emerald-800 dark:text-emerald-400" : d < -0.5 ? "text-rose-800 dark:text-rose-400" : ""}`} data-testid="wr-g-delta">
                      {d == null ? (compare ? "new" : "—") : `${d > 0 ? "+" : ""}${d.toFixed(0)}`}
                    </td>
                  </tr>
                  {openRow === g.label && (
                    <tr className="bg-card/40"><td colSpan={11} className="px-6 py-1 text-[11px] font-mono text-muted-foreground" data-testid="wr-g-members">
                      {g.names.map((t) => `#${order.indexOf(t) + 1} ${t}`).join(" · ")}
                    </td></tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="text-[10px] text-muted-foreground -mt-2">
        Tilt z: how far the group's average rank sits from where random placement would put it. +2 or more = clearly ranked above the rest; −2 or less = clearly below. A one-name group has none.
      </div>

      {/* Head-to-head */}
      {matrixLabels.length >= 2 && (
        <div className="rounded border border-border bg-card/30 p-2 overflow-auto" data-testid="wr-g-h2h">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mb-1">Head to head: how often the row group's names rank above the column group's</div>
          <table className="text-[10.5px] border-collapse">
            <thead>
              <tr>
                <th />
                {matrixLabels.map((c) => <th key={c} className="px-1 pb-1 font-normal text-muted-foreground max-w-[90px] truncate align-bottom" title={c}>{c}</th>)}
              </tr>
            </thead>
            <tbody>
              {matrixLabels.map((r) => (
                <tr key={r}>
                  <th className="pr-2 text-right font-normal max-w-[180px] truncate" title={r}>{r}</th>
                  {matrixLabels.map((c) => {
                    if (r === c) return <td key={c} className="w-14 h-6 text-center text-muted-foreground border border-border/30">—</td>;
                    const cell = h2h.cells[r]?.[c];
                    const calls = cell ? cell.callsFor + cell.callsAgainst : 0;
                    return (
                      <td key={c} className="w-14 h-6 text-center font-mono border border-border/30" style={{ background: h2hBg(cell?.share ?? null) }}
                        title={cell ? `${r} above ${c} in ${cell.above} of ${cell.pairs} pairs (${pct(cell.share ?? 0)})${calls ? ` · your calls: ${cell.callsFor} for, ${cell.callsAgainst} against` : ""}` : ""}
                        data-testid="wr-g-h2h-cell" data-a={r} data-b={c}>
                        {cell?.share == null ? "" : pct(cell.share)}
                        {calls > 0 && <sup className="ml-0.5 text-[8.5px] text-violet-800 dark:text-violet-300">{cell!.callsFor}:{cell!.callsAgainst}</sup>}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          <div className="text-[10px] text-muted-foreground mt-1">50% = even. Superscript = your direct calls between the two groups (for : against).{h2h.labels.length > matrixLabels.length ? ` Showing the top ${matrixLabels.length} of ${h2h.labels.length} groups by average rank.` : ""}</div>
        </div>
      )}

      {/* Over time */}
      <div className="rounded border border-border bg-card/30 p-2" data-testid="wr-g-time">
        <div className="flex items-center gap-1 flex-wrap text-[11px] mb-1">
          <span className="font-semibold uppercase tracking-wider text-muted-foreground mr-1">Over time (average percentile)</span>
          {stats.map((g) => {
            const on = shown.includes(g.label);
            return (
              <Hinted key={g.label} id="wr-g-chip"><button type="button" onClick={() => togglePick(g.label)} data-testid="wr-g-chip" data-label={g.label}
                className={`px-1.5 rounded border text-[10.5px] ${on ? "border-foreground/30" : "border-border text-muted-foreground"}`}
                style={on ? { color: chartSeries.find((s) => s.key === g.label)?.color } : undefined}>{g.label}</button></Hinted>
            );
          })}
        </div>
        {points.length < 2 ? (
          <div className="text-[11px] text-muted-foreground px-1 py-2" data-testid="wr-g-time-empty">Fills in as the ranking's history builds up (one point per day the order changes, plus saved snapshots).</div>
        ) : (
          <RankLineChart
            dates={points.map((p) => p.date)}
            series={chartSeries}
            yMin={0}
            yMax={100}
            invert={false}
            yTicks={[0, 25, 50, 75, 100]}
            fmtY={(v) => String(v)}
            height={260}
            markers={points.filter((p) => p.kind === "snapshot").map((p) => ({ date: p.date, label: `Snapshot: ${p.label ?? p.date}` }))}
            tooltip={(s, i) => { const v = s.values[i]; return v == null ? `${s.key}: none ranked on ${points[i].date}` : `${s.key} · ${Math.round(v)} on ${points[i].date}`; }}
            testId="wr-g-chart"
          />
        )}
      </div>
    </div>
  );
}
