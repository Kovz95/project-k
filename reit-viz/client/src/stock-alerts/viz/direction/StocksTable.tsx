// Direction Ranks › Stocks: every stock's place and direction on three charts.
import * as React from "react";
import { SortableTh } from "@/stock-alerts/components/sortable-th";
import { Input } from "@/stock-alerts/components/ui/input";
import { stockRows, type DirectionLists, type StockRow } from "@/lib/directionRank";
import type { LastSignal } from "@/stock-alerts/viz/signals/signal-actions";
import { formatMoment, type TimeView } from "@/lib/timeFormat";
import { cn } from "@/lib/utils";
import { AgreeMark, ChartCell, Change, Choice, sortRows, type Show, type Sort } from "./direction-bits";

export const STOCK_SORT: Sort = { by: "order", desc: false };
const MARK = { up: "▲", down: "▼", watch: "" } as const;

export interface StocksView { show: Show; versus: boolean; find: string; sort: Sort }

export function useStockRows(lists: DirectionLists, labels: Record<string, string>, v: StocksView, last: (t: string) => LastSignal | undefined, side: (t: string) => string): StockRow[] {
  return React.useMemo(() => {
    const q = v.find.trim().toLowerCase();
    const rows = stockRows(lists, v.versus).filter((r) => (v.show === "all" || r.agree === v.show) && (!q || r.t.toLowerCase().includes(q) || (labels[r.t] ?? "").toLowerCase().includes(q)));
    return sortRows(rows, v.sort, (r, by) => {
      switch (by) {
        case "t": return r.t;
        case "s0": return r.r[0];
        case "s1": return r.r[1];
        case "s2": return r.r[2];
        case "agree": return r.agree == null ? null : { up: 3, mixed: 2, down: 1 }[r.agree];
        case "change": return r.change;
        case "last": return last(r.t)?.atMs ?? null;
        case "book": return side(r.t) || null;
        default: return r.order;
      }
    });
  }, [lists, labels, v, last, side]);
}

export function StocksTable({ lists, labels, kinds, view, onView, rows, last, side, tv, onOpen }: {
  lists: DirectionLists;
  labels: Record<string, string>;
  kinds: Record<string, string>;
  view: StocksView;
  onView: (patch: Partial<StocksView>) => void;
  rows: StockRow[];
  last: (t: string) => LastSignal | undefined;
  side: (t: string) => string;
  tv: TimeView;
  onOpen: (t: string) => void;
}) {
  const n = lists.names.length, all = React.useMemo(() => stockRows(lists, false), [lists]);
  const up = all.filter((r) => r.agree === "up").length, down = all.filter((r) => r.agree === "down").length;
  // Places read best low to high, everything else high to low.
  const th = (key: string, label: string, className?: string) => (
    <SortableTh label={label} sortKey={key} shown={view.sort} onSort={(by) => onView({ sort: { by, desc: view.sort.by === by ? !view.sort.desc : ["agree", "change", "last"].includes(by) } })} className={className} />
  );
  const right = "text-right [&>button]:justify-end";
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <Choice label="Show" value={view.show} onChange={(show) => onView({ show })} testId="direction-show"
          options={[["all", `All ${n}`], ["up", `Up on all three (${up})`], ["down", `Down on all three (${down})`]]} />
        <Choice label="Rank by" value={view.versus ? "versus" : "own"} onChange={(v) => onView({ versus: v === "versus" })} testId="direction-versus"
          options={[["own", "Own direction", "Each stock's own chart"], ["versus", "Versus the others", "The share of the others each stock is beating: every pair, boiled down to one list"]]} />
        <Input value={view.find} onChange={(e) => onView({ find: e.target.value })} placeholder="Find a stock" aria-label="Find a stock" className="h-8 w-36 text-xs" data-testid="direction-find" />
      </div>
      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="w-full text-sm" data-testid="direction-stocks">
          <thead className="whitespace-nowrap border-b bg-muted/40 text-xs [&_button]:px-2 [&_button]:py-2 sm:[&_button]:px-3">
            <tr>
              {th("order", "#", right)}
              {th("t", "Stock")}
              {th("s0", "1H", right)}
              {th("s1", "1D", right)}
              {th("s2", "1W", right)}
              {th("agree", "Agree")}
              {th("change", "Change", right)}
              {th("last", "Last signal")}
              {th("book", "Book")}
            </tr>
          </thead>
          <tbody className="[&_td]:px-2 [&_td]:py-1.5 sm:[&_td]:px-3">
            {rows.map((r) => {
              const i = lists.names.indexOf(r.t), l = last(r.t);
              return (
                <tr key={r.t} className="cursor-pointer border-b last:border-0 hover:bg-muted/40" onClick={() => onOpen(r.t)} data-testid="direction-row" data-ticker={r.t}>
                  <td className="text-right tabular-nums text-muted-foreground">{r.order ?? "—"}</td>
                  <td className="max-w-[9rem] sm:max-w-[15rem]">
                    <button type="button" className="block max-w-full truncate text-left font-medium hover:underline" onClick={(e) => { e.stopPropagation(); onOpen(r.t); }} title={[labels[r.t], kinds[r.t]].filter(Boolean).join(" · ")}>
                      {r.t}
                      <span className="ml-1.5 hidden text-xs font-normal text-muted-foreground sm:inline">{labels[r.t] !== r.t && labels[r.t]}</span>
                    </button>
                  </td>
                  {[0, 1, 2].map((k) => <ChartCell key={k} place={r.r[k]} score={lists.s[k][i]} share={view.versus ? lists.w[k][i] : undefined} n={n} />)}
                  <td><AgreeMark agree={r.agree} /></td>
                  <td className="text-right"><Change v={r.change} /></td>
                  <td className="whitespace-nowrap text-xs text-muted-foreground" title={l ? formatMoment(l.atMs, tv) : undefined}>{l ? <><span aria-hidden className="mr-1 text-[9px]">{MARK[l.read]}</span>{l.label}</> : "—"}</td>
                  <td className={cn("text-xs", !side(r.t) && "text-muted-foreground")}>{side(r.t) || "—"}</td>
                </tr>
              );
            })}
            {!rows.length && <tr><td colSpan={9} className="py-8 text-center text-muted-foreground">No stock fits these choices.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
