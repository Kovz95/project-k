// Direction Ranks › Pairs: every pair in the group once, the rising side first.
import * as React from "react";
import { SortableTh } from "@/stock-alerts/components/sortable-th";
import { Button } from "@/stock-alerts/components/ui/button";
import { Checkbox } from "@/stock-alerts/components/ui/checkbox";
import { Input } from "@/stock-alerts/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/stock-alerts/components/ui/select";
import { capPerStock, pairRows, type DirectionLists, type PairRow } from "@/lib/directionRank";
import { ChartLink } from "@/stock-alerts/viz/chart-link";
import { CreateAlertButton } from "@/stock-alerts/viz/create-alert";
import { toAlertTicker } from "@/stock-alerts/viz/symbols";
import { AgreeMark, ChartCell, Change, Choice, sortRows, type Sort } from "./direction-bits";

export const PAIR_SORT: Sort = { by: "order", desc: false };
const CAPS = [1, 3, 5, 0] as const;
const PAGE = 100;

export interface PairsView { agree: boolean; sameType: boolean; mine: boolean; stock: string; cap: number; sort: Sort }

export interface PairsResult { rows: PairRow[]; total: number; /** How many fitted before the per-stock limit. */ fitted: number; /** No limit applies while one stock is picked: all its pairs are the point. */ capped: boolean }

export function usePairRows(lists: DirectionLists, kinds: Record<string, string>, v: PairsView, mine: ReadonlyMap<string, string>): PairsResult {
  const all = React.useMemo(() => pairRows(lists), [lists]);
  return React.useMemo(() => {
    const want = v.stock.trim().toUpperCase().split(/[\s,/]+/).filter(Boolean);
    const has = (r: PairRow, t: string) => r.a === t || r.b === t;
    const exact = want.filter((t) => lists.names.includes(t));
    const fits = all.filter((r) =>
      (!v.agree || r.agree === "up") &&
      (!v.sameType || (!!kinds[r.a] && kinds[r.a] === kinds[r.b])) &&
      (!v.mine || mine.has(r.t) || mine.has(`${r.b}/${r.a}`)) &&
      (!want.length || (exact.length ? exact.every((t) => has(r, t)) : want.every((t) => r.a.startsWith(t) || r.b.startsWith(t)))));
    const sorted = sortRows(fits, v.sort, (r, by) => (by === "t" ? r.t : by === "s0" ? r.r[0] : by === "s1" ? r.r[1] : by === "s2" ? r.r[2] : by === "change" ? r.change : r.order));
    const capped = v.cap > 0 && !want.length && !v.mine;
    return { rows: capPerStock(sorted, capped ? v.cap : null), total: all.length, fitted: fits.length, capped };
  }, [all, lists, kinds, v, mine]);
}

export function PairsTable({ lists, kinds, view, onView, result, mine, onOpen }: {
  lists: DirectionLists;
  kinds: Record<string, string>;
  view: PairsView;
  onView: (patch: Partial<PairsView>) => void;
  result: PairsResult;
  /** "A/B" → where you hold it ("Book", a portfolio's name). */
  mine: ReadonlyMap<string, string>;
  onOpen: (pair: string) => void;
}) {
  const { rows, total, fitted, capped } = result;
  const [shown, setShown] = React.useState(PAGE);
  React.useEffect(() => setShown(PAGE), [view]);
  const th = (key: string, label: string, className?: string) => (
    <SortableTh label={label} sortKey={key} shown={view.sort} onSort={(by) => onView({ sort: { by, desc: view.sort.by === by ? !view.sort.desc : by === "change" } })} className={className} />
  );
  const right = "text-right [&>button]:justify-end";
  const held = (r: PairRow) => mine.get(r.t) ?? (mine.has(`${r.b}/${r.a}`) ? `${mine.get(`${r.b}/${r.a}`)}, the other way round` : "");
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
        <Choice label="Show" value={view.agree ? "agree" : "all"} onChange={(v) => onView({ agree: v === "agree" })} testId="pairs-show"
          options={[["all", "All pairs"], ["agree", "Same way on all three"]]} />
        <Input value={view.stock} onChange={(e) => onView({ stock: e.target.value })} placeholder="One stock, or two" aria-label="Pairs with this stock" className="h-8 w-40 text-xs" data-testid="pairs-stock" />
        <label className="flex items-center gap-1.5"><Checkbox checked={view.sameType} onCheckedChange={(v) => onView({ sameType: v === true })} data-testid="pairs-same-type" />Same property type</label>
        <label className="flex items-center gap-1.5" title="Long one and short the other in your Book, or a pair in an alert portfolio"><Checkbox checked={view.mine} onCheckedChange={(v) => onView({ mine: v === true })} data-testid="pairs-mine" />Pairs I hold</label>
        <span className="flex items-center gap-1.5">
          Most per stock
          <Select value={String(view.cap)} onValueChange={(v) => onView({ cap: Number(v) })}>
            <SelectTrigger size="sm" className="h-7 min-h-7 w-24" aria-label="Most pairs per stock" data-testid="pairs-cap"><SelectValue /></SelectTrigger>
            <SelectContent>{CAPS.map((c) => <SelectItem key={c} value={String(c)}>{c || "No limit"}</SelectItem>)}</SelectContent>
          </Select>
        </span>
      </div>
      <p className="text-xs text-muted-foreground" data-testid="pairs-count">
        {rows.length.toLocaleString("en-US")} of {total.toLocaleString("en-US")} pairs.
        {capped && rows.length < fitted && ` At most ${view.cap} per stock, so one strong stock can't fill the list with itself.`}
        {view.sort.by === "order" && " The first stock is the one pulling ahead."}
      </p>
      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="w-full text-sm" data-testid="direction-pairs">
          <thead className="whitespace-nowrap border-b bg-muted/40 text-xs [&_button]:px-2 [&_button]:py-2 sm:[&_button]:px-3">
            <tr>
              {th("order", "#", right)}
              {th("t", "Pair")}
              {th("s0", "1H", right)}
              {th("s1", "1D", right)}
              {th("s2", "1W", right)}
              <th className="px-2 py-2 text-left font-medium sm:px-3">Agree</th>
              {th("change", "Change", right)}
              <th className="px-2 py-2 text-left font-medium sm:px-3">You hold</th>
              <th className="px-2 py-2 sm:px-3"><span className="sr-only">Open</span></th>
            </tr>
          </thead>
          <tbody className="[&_td]:px-2 [&_td]:py-1.5 sm:[&_td]:px-3">
            {rows.slice(0, shown).map((r) => (
              <tr key={r.t} className="cursor-pointer border-b last:border-0 hover:bg-muted/40" onClick={() => onOpen(r.t)} data-testid="pair-row" data-pair={r.t}>
                <td className="text-right tabular-nums text-muted-foreground">{r.order?.toLocaleString("en-US") ?? "—"}</td>
                <td className="whitespace-nowrap">
                  <button type="button" className="text-left font-medium hover:underline" onClick={(e) => { e.stopPropagation(); onOpen(r.t); }} title={[kinds[r.a], kinds[r.b]].filter(Boolean).join(" over ")}>
                    {r.a} <span className="text-xs font-normal text-muted-foreground">over</span> {r.b}
                  </button>
                </td>
                {[0, 1, 2].map((k) => <ChartCell key={k} place={r.r[k]} score={r.s[k]} n={total} tight />)}
                <td>{r.agree === "up" ? <AgreeMark agree="up" /> : <span className="text-muted-foreground">Mixed</span>}</td>
                <td className="text-right">{r.turned ? <span className="text-xs text-muted-foreground" title={`${r.b} was ahead at the last close`}>turned</span> : <Change v={r.change} />}</td>
                <td className="max-w-[12rem] truncate text-xs text-muted-foreground" title={held(r) || undefined}>{held(r) || "—"}</td>
                <td className="whitespace-nowrap text-right">
                  <span className="inline-flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
                    <ChartLink ticker={toAlertTicker(r.a)} ticker2={toAlertTicker(r.b)} timeframe="daily" source="Direction Ranks" />
                    <CreateAlertButton prefill={{ symbol: r.t, timeframe: "1d", from: "Direction Ranks" }} />
                  </span>
                </td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={9} className="py-8 text-center text-muted-foreground">{view.mine && !mine.size ? "You hold no pair whose two stocks are both in this group." : "No pair fits these choices."}</td></tr>}
          </tbody>
        </table>
      </div>
      {rows.length > shown && <Button variant="outline" size="sm" onClick={() => setShown(shown + 5 * PAGE)}>Show more ({(rows.length - shown).toLocaleString("en-US")} left)</Button>}
    </div>
  );
}
