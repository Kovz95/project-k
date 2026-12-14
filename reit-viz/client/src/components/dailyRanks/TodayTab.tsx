// Daily Ranks › Today: the newest list, 1…N, with each stock's own reading beside its place.
// Group by (docs/universe-group-by-plan.md §16): the list under classification headers.
import { Fragment, useCallback, useMemo, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { ColHead } from "@/components/ColHead";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { HEAD_CELL, STICKY_CORNER, STICKY_HEAD, ScrollTable } from "@/components/ScrollTable";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { Hinted } from "@/components/Hinted";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { useTableSort } from "@/lib/useTableSort";
import { useBook } from "@/lib/bookStore";
import { READING_LABEL, aloneRanks, readingOf, type DailyRow } from "@/lib/dailyRank";
import { CALL_AT, expectedMove } from "@/lib/dailyRankRecord";
import type { DailyLatest, DailySetupInfo } from "@/lib/dailyRanksApi";
import { closeDay, pct, useDailyHistory } from "@/lib/dailyRanksClient";
import { DR_COLUMNS, DR_GROUP_BY_HINT } from "@/lib/hints/dailyRanks";
import { useClassTaxonomy } from "@/lib/classLevels";
import { useClassGroupBy } from "@/lib/useClassGroupBy";
import { GroupByBar } from "@/components/GroupByBar";
import { useBasketMemberRows } from "@/lib/useBasketMemberRows";
import { basketGroupKey, memberValueGetter } from "@/lib/basketGroups";
import { allGroupKeys, buildClassGroups, flattenGroups, pathKeysOf, type GroupNode, type GroupSum } from "@/lib/universeGroups";
import { RankLineChart, type ChartSeries } from "@/pages/weeklyRanks/rankCharts";
import { CentreBar, MoveCell, ReadingBadge, ReadingMix, READINGS } from "./parts";
import { RankScatter } from "./RankScatter";

export interface TodayRow extends DailyRow {
  name: string; kind: string; side: "Long" | "Short" | ""; d1: number | null; w1: number | null; own: number | null; exp: number | null;
}

const fin = (x: number | null | undefined): number | null => (typeof x === "number" && Number.isFinite(x) ? x : null);
/** What a group header averages (each name counting the same), keyed like the table's sort columns. */
const GROUP_SUMS: Record<string, (r: TodayRow) => number | null> = {
  r: (r) => r.r, d1: (r) => fin(r.d1), w1: (r) => fin(r.w1), w: (r) => r.w, s: (r) => fin(r.s), range: (r) => r.hi - r.lo,
  a: (r) => fin(r.a), own: (r) => fin(r.own), exp: (r) => fin(r.exp), v: (r) => fin(r.v),
};

/** The table's rows: the list joined with names, your Book, earlier places and the absolute order. */
export function useTodayRows(d: DailyLatest): TodayRow[] {
  const book = useBook();
  return useMemo(() => {
    const own = aloneRanks(d.run?.names ?? []), L = new Set(book.longs.map((p) => p.t.toUpperCase())), S = new Set(book.shorts.map((p) => p.t.toUpperCase()));
    const model = d.test?.h21.model ?? null;
    return (d.run?.names ?? []).map((r) => ({
      ...r, name: d.labels[r.t] ?? r.t, kind: r.g ?? d.kinds[r.t] ?? "", side: L.has(r.t) ? "Long" as const : S.has(r.t) ? "Short" as const : "" as const,
      d1: d.prev?.places[r.t] === undefined ? null : d.prev.places[r.t] - r.r, w1: d.week?.places[r.t] === undefined ? null : d.week.places[r.t] - r.r,
      own: own.get(r.t) ?? null, exp: model && model.per100 > 0 && r.a != null ? expectedMove(model, r.a) : null,
    }));
  }, [d, book]);
}

function Detail({ row, d, setup, nameOf }: { row: TodayRow; d: DailyLatest; setup: DailySetupInfo; nameOf: (t: string) => string }) {
  const hist = useDailyHistory(setup);
  const x = d.detail?.names[row.t];
  const n = d.run!.names.length;
  const series = useMemo<ChartSeries[]>(() => (hist.data?.r[row.t] ? [{ key: row.t, label: row.t, values: hist.data.r[row.t], strong: true, color: "hsl(var(--primary))" }] : []), [hist.data, row.t]);
  const chip = (t: string, v: number) => (
    <span key={t} className="inline-flex items-center gap-1 rounded border border-border px-1.5 py-0.5" title={nameOf(t)}>
      <span className="font-mono">{t}</span><span className="tabular-nums text-muted-foreground">{v > 0 ? "+" : ""}{v}</span>
      <OpenInChartsButton ticker={row.t} pairB={t} source="Daily Ranks" testId="dr-pair-chart" iconClassName="w-2.5 h-2.5" />
    </span>
  );
  const head = "text-[10px] font-semibold uppercase tracking-wider text-muted-foreground";
  return (
    <div className="grid gap-x-6 gap-y-3 p-3 grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] sticky left-0 w-[min(1100px,calc(100vw-3rem))]" data-testid="dr-detail">
      <div className="space-y-3 text-[11px] whitespace-normal">
        <p>
          <b>{row.name}</b> is #{row.r} of {n}{row.g ? `, #${row.gr} of ${row.gn} in ${row.g}` : ""}. It beats {row.w} and loses to {row.l}{row.c ? `; ${row.c} ${row.c === 1 ? "is" : "are"} too close to call` : ""}.
          {row.a != null && <> On its own it reads <b>{READING_LABEL[readingOf(row.a)].toLowerCase()}</b> ({row.a > 0 ? "+" : ""}{row.a}){row.v != null ? `, with ${Math.round(100 * row.v)}% yearly volatility` : ""}.</>}
          {row.a != null && row.a <= -20 && row.r <= n / 4 && " It ranks well only because the others are worse."}
          {row.a != null && row.a >= 20 && row.r > (3 * n) / 4 && " It is rising, just less than the others."}
        </p>
        {x && x.by.length > 1 && (
          <div><div className={head}>Its place by each measure alone</div>
            <ul className="mt-1 grid gap-x-4 sm:grid-cols-2">{d.detail!.judges.map((j, i) => <li key={j} className="flex justify-between gap-3 border-b border-border/40 py-0.5"><span>{j}</span><b className="tabular-nums">#{x.by[i]}</b></li>)}</ul>
          </div>
        )}
        {x && x.win.length > 0 && <div><div className={head}>Beats most clearly</div><div className="mt-1 flex gap-1 flex-wrap">{x.win.map(([t, v]) => chip(t, v))}</div></div>}
        {x && x.lose.length > 0 && <div><div className={head}>Loses most clearly to</div><div className="mt-1 flex gap-1 flex-wrap">{x.lose.map(([t, v]) => chip(t, v))}</div></div>}
      </div>
      <div>
        <div className={head}>Its place on each saved day</div>
        {hist.data && hist.data.dates.length > 1 && series.length > 0
          ? <RankLineChart dates={hist.data.dates} series={series} yMin={1} yMax={Math.max(n, ...hist.data.counts)} invert yTicks={[1, Math.round(n / 2), n]} fmtY={(v) => `#${v}`} height={150} tooltip={(s, i) => `${closeDay(hist.data!.dates[i])}: #${s.values[i] ?? "—"}${hist.data!.kinds[i] === "rebuilt" ? " (filled in later)" : ""}`} testId="dr-detail-chart" />
          : <p className="mt-1 text-[11px] text-muted-foreground">{hist.isLoading ? "Loading…" : "One day so far."}</p>}
      </div>
    </div>
  );
}

export function TodayTab({ d, setup, rows }: { d: DailyLatest; setup: DailySetupInfo; rows: TodayRow[] }) {
  const run = d.run!;
  const [open, setOpen] = useState<string | null>(null);
  const [chart, setChart] = useState(true);
  const [showOut, setShowOut] = useState(false);
  const n = run.names.length, canAlone = run.names.some((r) => r.a != null);
  const within = run.names.some((r) => r.g), anySide = rows.some((r) => r.side), anyKind = rows.some((r) => r.kind), anyExp = rows.some((r) => r.exp != null);
  // Your side stays yours; these are the positions whose own reading points the other way.
  const against = rows.filter((r) => r.a != null && ((r.side === "Long" && r.a <= -CALL_AT) || (r.side === "Short" && r.a >= CALL_AT))).sort((p, q) => Math.abs(q.a!) - Math.abs(p.a!));
  const nameOf = useCallback((t: string) => d.labels[t] ?? t, [d.labels]);

  const columns = useMemo<FilterColumn<TodayRow>[]>(() => [
    { key: "r", type: "num", get: (r) => r.r, label: "Rank" }, { key: "d1", type: "num", get: (r) => r.d1, label: "1 day" }, { key: "w1", type: "num", get: (r) => r.w1, label: "1 week" },
    { key: "t", type: "text", get: (r) => r.t, label: "Ticker" }, { key: "name", type: "text", get: (r) => r.name, label: "Company" }, { key: "kind", type: "cat", get: (r) => r.kind, label: "Group" }, { key: "side", type: "cat", get: (r) => r.side, label: "Book" },
    { key: "s", type: "num", get: (r) => r.s, label: "Margin" }, { key: "w", type: "num", get: (r) => r.w, label: "Beats" }, { key: "range", type: "num", get: (r) => r.hi - r.lo, label: "Agreement" },
    { key: "reading", type: "cat", get: (r) => (r.a == null ? "" : READING_LABEL[readingOf(r.a)]), label: "On its own", facetOrder: READINGS.map((x) => READING_LABEL[x]) }, { key: "a", type: "num", get: (r) => r.a, label: "Strength" }, { key: "own", type: "num", get: (r) => r.own, label: "Own rank" },
    { key: "exp", type: "num", get: (r) => (r.exp == null ? null : 100 * r.exp), label: "Expected" }, { key: "v", type: "num", get: (r) => (r.v == null ? null : 100 * r.v), label: "Volatility" },
  ], []);
  const cf = useColumnFilters(columns, { persistKey: "dr-today" });
  const sort = useTableSort<TodayRow>("r", "asc", "desc", "dr-today");
  const shown = sort.apply(cf.apply(rows), (r, k) => (k === "range" ? r.hi - r.lo : k === "reading" ? r.a : (r as any)[k]));

  // Group by: the shown names, in the table's order, under classification headers. A header
  // averages its names (each counting the same); sorting by a number column orders the groups
  // by their average, any other sort A→Z. One setting for every list; folds per list.
  const tax = useClassTaxonomy();
  const cg = useClassGroupBy("daily-ranks", tax, { workspace: true });
  const classRows = useBasketMemberRows();
  const classGet = useMemo(() => memberValueGetter(classRows), [classRows]);
  const scope = (k: string) => basketGroupKey(String(setup.id), k);
  const orderKey = sort.sortKey === "reading" ? "a" : sort.sortKey;
  const tree = cg.groupLevels.length === 0 ? null : buildClassGroups(shown, cg.groupLevels, {
    get: (r, lv) => classGet(r.t, lv),
    sums: GROUP_SUMS,
    order: orderKey in GROUP_SUMS ? { sum: orderKey, dir: sort.sortDir, stat: "mean" } : undefined,
  });
  const draw = tree ? flattenGroups(tree, (k) => cg.groups.isCollapsed(scope(k))) : null;
  const groupKeys = tree ? allGroupKeys(tree).map(scope) : [];
  const allFolded = groupKeys.length > 0 && cg.groups.allCollapsed(groupKeys);

  // Cash only has a place while the list is in its own order, and not grouped.
  const cashAt = run.cash != null && sort.sortKey === "r" && !tree ? shown.findIndex((r) => (sort.sortDir === "asc" ? r.r >= run.cash! : r.r < run.cash!)) : -1;
  const cashLast = run.cash != null && sort.sortKey === "r" && !tree && cashAt < 0 && shown.length > 0 && shown.length === rows.length;

  const th = (key: string, label: string, align: "left" | "right" = "right") => (
    <th className={`${HEAD_CELL} px-2 py-1.5 font-medium text-${align}`}><ColHead label={label} col={key} hint={DR_COLUMNS[key]} align={align} sort={sort} wrap={label.length > 12} filter={<ColumnFilterButton cf={cf} columnKey={key} rows={rows} />} /></th>
  );
  const cols = 9 + (anyKind ? 1 : 0) + (anySide ? 1 : 0) + (canAlone ? 3 : 0) + (anyExp ? 1 : 0);
  const cashRow = (key: string) => (
    <tr key={key} className="bg-muted/60" data-testid="dr-cash"><td colSpan={cols} className="px-2 py-1 text-[11px] text-muted-foreground border-y border-dashed border-foreground/30">
      <Hinted id="dr-cash" span><span><b className="text-foreground">Cash would be here, #{run.cash}.</b> {run.cash! <= 1 ? "Holding cash beats every name." : run.cash! > n ? "Every name beats holding cash." : `${run.cash! - 1} name${run.cash === 2 ? " does" : "s do"} better against the others than cash does; ${n - run.cash! + 1} ${n - run.cash! + 1 === 1 ? "does" : "do"} worse.`}</span></Hinted>
    </td></tr>
  );
  const meanOf = (g: GroupSum | undefined): number | null => (g && g.known > 0 ? g.total / g.known : null);
  const dv = (x: number | null) => (x == null ? undefined : x);
  const groupRow = (n: GroupNode<TodayRow>, depth: number) => {
    const key = scope(n.key), folded = cg.groups.isCollapsed(key);
    const m = (k: string) => meanOf(n.sums[k]);
    const rank = m("r"), own = m("own"), vol = m("v");
    const path = n.levels.map((lv, j) => `${tax.label(lv)}: ${n.values[j]}`).join(" › ");
    return (
      <tr key={`g${n.key}`} className="bg-muted border-y border-border cursor-pointer select-none hover:bg-accent" onClick={() => cg.groups.toggle(key)}
        data-testid="dr-today-grouprow" data-setup={setup.id} data-group-key={n.key} data-depth={depth} data-count={n.count} data-collapsed={folded ? "true" : "false"}>
        <td colSpan={5} className="px-2 py-1 text-[11px]" title={`${path}\n${n.count} name${n.count === 1 ? "" : "s"}. The figures are their average, each name counting the same.`}>
          {/* One run of text that wraps inside a fixed width: a long merged path would otherwise widen
              the first five columns. */}
          <span className="sticky left-2 inline-block max-w-[460px] whitespace-normal align-middle" style={{ paddingLeft: depth * 14 }}>
            <Hinted id="dr-today-grouprow" span className="inline"><span className="font-semibold">
              {folded ? <ChevronRight className="inline w-3 h-3 mr-1 -mt-0.5 text-muted-foreground" /> : <ChevronDown className="inline w-3 h-3 mr-1 -mt-0.5 text-muted-foreground" />}
              <span data-testid="dr-today-grouprow-name">{n.trail.join(" › ")}</span>{" "}
              <span className="font-normal text-muted-foreground whitespace-nowrap" data-testid="dr-today-grouprow-count">· {n.count}</span>
            </span></Hinted>{" "}
            <span className="text-muted-foreground tabular-nums whitespace-nowrap" data-testid="dr-today-grouprow-rank" data-value={dv(rank)}>· average place #{rank == null ? "—" : rank.toFixed(1)}</span>
          </span>
        </td>
        {anyKind && <td />}{anySide && <td />}
        <td />
        <td className="px-2 py-1" data-testid="dr-today-grouprow-margin" data-value={dv(m("s"))}><CentreBar value={m("s")} /></td>
        <td />
        {canAlone && <><td /><td className="px-2 py-1" data-testid="dr-today-grouprow-strength" data-value={dv(m("a"))}><CentreBar value={m("a")} /></td>
          <td className="px-2 py-1 text-right tabular-nums" data-testid="dr-today-grouprow-own" data-value={dv(own)}>{own == null ? "—" : own.toFixed(1)}</td></>}
        {anyExp && <td className="px-2 py-1 text-right tabular-nums" data-testid="dr-today-grouprow-exp" data-value={dv(m("exp"))}>{pct(m("exp"))}</td>}
        <td className="px-2 py-1 text-right tabular-nums text-muted-foreground" data-testid="dr-today-grouprow-vol" data-value={dv(vol)}>{vol == null ? "—" : `${Math.round(100 * vol)}%`}</td>
      </tr>
    );
  };

  return (
    <div className="space-y-3 p-3" data-testid="dr-today">
      {canAlone && (
        <div className="grid gap-4 grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)]">
          <div className="rounded border border-border bg-card p-3 space-y-2">
            <div className="text-xs font-semibold">Each stock on its own</div>
            <ReadingMix values={run.names.map((r) => r.a)} />
            <p className="text-[11px] text-muted-foreground leading-snug">
              The same measures, against holding cash instead of against another stock. A stock can rank first and still be falling if the others are falling faster.
            </p>
            {anySide && (
              <div className="text-[11px]" data-testid="dr-against">
                {against.length === 0 ? <span className="text-muted-foreground">None of your Book's positions here reads against you.</span> : <>
                  <div className="font-semibold">{against.length} Book position{against.length === 1 ? " reads" : "s read"} against you</div>
                  <ul className="mt-1 space-y-0.5">{against.slice(0, 6).map((r) => <li key={r.t} className="flex items-center gap-2"><b className="font-mono w-12">{r.t}</b><span className="w-9 text-muted-foreground">{r.side}</span><ReadingBadge value={r.a} /><span className="text-muted-foreground">#{r.r} of {n}</span></li>)}</ul>
                  {against.length > 6 && <span className="text-muted-foreground">and {against.length - 6} more: filter the Book and On its own columns.</span>}
                </>}
              </div>
            )}
            <button type="button" onClick={() => setChart((v) => !v)} className="text-[11px] text-muted-foreground hover:text-foreground underline underline-offset-2" data-testid="dr-chart-toggle">{chart ? "Hide the chart" : "Show rank against own reading"}</button>
          </div>
          {chart && <div className="rounded border border-border bg-card p-2"><RankScatter rows={run.names} cash={run.cash} nameOf={nameOf} active={open} onPick={(t) => { setOpen(t); if (cg.groupLevels.length) cg.groups.expand(pathKeysOf(t, cg.groupLevels, classGet).map(scope)); requestAnimationFrame(() => document.querySelector(`[data-testid="dr-row-${CSS.escape(t)}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" })); }} /></div>}
        </div>
      )}

      <ColumnFilterBar cf={cf} shown={shown.length} total={rows.length} />
      <GroupByBar
        prefix="dr-today"
        levels={tax.keys.map((k) => ({ key: k, label: tax.label(k) }))}
        groupBy={cg.groupBy}
        onGroupBy={cg.setGroupBy}
        nested={cg.groupNested}
        onNested={cg.setGroupNested}
        atTopLevel={cg.atTopLevel}
        groupCount={tree ? groupKeys.length : null}
        nameCount={shown.length}
        allCollapsed={allFolded}
        onToggleAll={() => (allFolded ? cg.groups.expand(groupKeys) : cg.groups.collapse(groupKeys))}
        hint={DR_GROUP_BY_HINT}
        className="rounded border"
      />
      <ScrollTable className="rounded border border-border bg-card" maxHeight="75vh" testId="dr-table">
        <table className="w-full text-xs whitespace-nowrap">
          <thead className={STICKY_HEAD}><tr className="border-b border-border text-muted-foreground align-bottom">
            <th className={`${STICKY_CORNER} px-2 py-1.5 font-medium text-left`}><ColHead label="Rank" col="r" hint={DR_COLUMNS.r} sort={sort} wrap={false} filter={<ColumnFilterButton cf={cf} columnKey="r" rows={rows} />} /></th>
            {th("d1", "1 day")}{th("w1", "1 week")}{th("t", "Ticker", "left")}{th("name", "Company", "left")}{anyKind && th("kind", within ? "Compared within" : "Group", "left")}{anySide && th("side", "Book", "left")}
            {th("w", "Beats – loses", "left")}{th("s", "Margin", "left")}{th("range", "Range by measure", "left")}
            {canAlone && <>{th("reading", "On its own", "left")}{th("a", "Strength", "left")}{th("own", "Own rank")}</>}
            {anyExp && th("exp", "Expected 1 month")}{th("v", "Volatility")}
          </tr></thead>
          <tbody>
            {(draw ?? shown.map((row) => ({ kind: "row" as const, row, depth: 0 }))).map((it, i) => {
              if (it.kind === "group") return groupRow(it.node, it.depth);
              const r = it.row;
              const on = open === r.t;
              return (
                <Fragment key={r.t}>
                  {i === cashAt && cashRow("cash")}
                  <tr className={`group border-b border-border/50 cursor-pointer hover:bg-accent/50 ${on ? "bg-accent/40" : ""}`} onClick={() => setOpen(on ? null : r.t)} data-testid={`dr-row-${r.t}`} data-depth={it.depth}>
                    <td className="sticky left-0 z-10 bg-card px-2 py-1 font-semibold tabular-nums" style={it.depth ? { paddingLeft: 8 + it.depth * 14 } : undefined}>
                      <button type="button" className="inline-flex items-center gap-1" aria-expanded={on} aria-label={`${on ? "Hide" : "Show"} why ${r.t} is ranked ${r.r}`} data-testid="dr-expand">{on ? <ChevronDown className="w-3 h-3 text-muted-foreground" /> : <ChevronRight className="w-3 h-3 text-muted-foreground" />}{r.r}</button>
                    </td>
                    <td className="px-2 py-1 text-right"><MoveCell now={r.r} was={d.prev ? d.prev.places[r.t] : null} /></td>
                    <td className="px-2 py-1 text-right"><MoveCell now={r.r} was={d.week ? d.week.places[r.t] : null} /></td>
                    <td className="px-2 py-1 font-mono font-semibold"><span className="inline-flex items-center gap-1.5">{r.t}<OpenInChartsButton ticker={r.t} source="Daily Ranks" testId="dr-chart" /></span></td>
                    <td className="px-2 py-1 max-w-[220px] truncate" title={r.name}>{r.name}</td>
                    {anyKind && <td className="px-2 py-1 max-w-[180px] truncate text-muted-foreground" title={r.kind}>{r.kind}{r.gr ? <span className="tabular-nums"> · {r.gr}/{r.gn}</span> : null}</td>}
                    {anySide && <td className="px-2 py-1"><span className={r.side === "Long" ? "text-emerald-700 dark:text-emerald-400" : r.side ? "text-red-700 dark:text-red-400" : ""}>{r.side}</span></td>}
                    <td className="px-2 py-1 tabular-nums">{r.w} – {r.l}{r.c > 0 && <span className="text-muted-foreground" title="Too close to call"> · {r.c} close</span>}</td>
                    <td className="px-2 py-1"><CentreBar value={r.s} /></td>
                    <td className="px-2 py-1 tabular-nums text-muted-foreground">{r.lo === r.hi ? `#${r.lo}` : `#${r.lo} – #${r.hi}`}</td>
                    {canAlone && <><td className="px-2 py-1"><ReadingBadge value={r.a} /></td><td className="px-2 py-1"><CentreBar value={r.a} /></td><td className="px-2 py-1 text-right tabular-nums">{r.own ?? "—"}</td></>}
                    {anyExp && <td className="px-2 py-1 text-right tabular-nums">{pct(r.exp)}</td>}
                    <td className="px-2 py-1 text-right tabular-nums text-muted-foreground">{r.v == null ? "—" : `${Math.round(100 * r.v)}%`}</td>
                  </tr>
                  {on && <tr className="border-b border-border bg-muted/20"><td colSpan={cols} className="p-0"><Detail row={r} d={d} setup={setup} nameOf={nameOf} /></td></tr>}
                </Fragment>
              );
            })}
            {cashLast && cashRow("cash-last")}
            {!shown.length && <tr><td colSpan={cols} className="px-3 py-6 text-center text-muted-foreground">No stock passes these column filters.</td></tr>}
          </tbody>
        </table>
      </ScrollTable>
      {canAlone && !anyExp && d.test?.h21.model && <p className="text-[11px] text-muted-foreground" data-testid="dr-no-expected">No expected move is shown: on this group, a stronger reading hasn't been followed by a bigger move. The average name moved {pct(d.test.h21.model.avg)} a month over the test.</p>}

      {d.dropped.length > 0 && (
        <div className="text-[11px]">
          <Hinted id="dr-dropped"><button type="button" onClick={() => setShowOut((v) => !v)} className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground" data-testid="dr-dropped">{showOut ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}{d.dropped.length} name{d.dropped.length === 1 ? "" : "s"} in the group not ranked</button></Hinted>
          {showOut && <ul className="mt-1 grid gap-x-6 gap-y-0.5 sm:grid-cols-2 xl:grid-cols-3" data-testid="dr-dropped-list">{d.dropped.map((x) => <li key={x.t} className="flex gap-2"><b className="font-mono">{x.t}</b><span className="text-muted-foreground">{x.why}</span></li>)}</ul>}
        </div>
      )}
    </div>
  );
}
