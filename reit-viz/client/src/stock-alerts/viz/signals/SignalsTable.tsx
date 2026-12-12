// Signal Performance's main table: a row per signal and one for all of them.
import * as React from "react";
import { Checkbox } from "@/stock-alerts/components/ui/checkbox";
import { SortableTh } from "@/stock-alerts/components/sortable-th";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/stock-alerts/components/ui/select";
import { cn } from "@/lib/utils";
import type { TimeView } from "@/lib/timeFormat";
import { TF_SHORT } from "@shared/signalNames";
import type { SignalTable, SignalTableRow } from "./signal-actions";
import { EdgeCell, LastFired, ReadPicker, share, VerdictBadge } from "./signal-bits";

export interface SignalSort { by: string; desc: boolean }

const VERDICT_RANK = { working: 4, none: 3, backwards: 2, early: 1, watch: 0 } as const;
const GROUP_LABEL = { timeframe: "Timeframe", family: "Indicator", none: "Nothing" } as const;
type GroupBy = keyof typeof GROUP_LABEL;

/** The figures at the horizon the signal is judged at, for "Right". */
const judgedAt = (r: SignalTableRow) => r.stats.find((h) => h.days === r.judged.days);

function sortValue(r: SignalTableRow, by: string, plain: boolean): number | null {
  switch (by) {
    case "fired": return r.fired;
    case "names": return r.firedNames;
    case "last": return r.lastMs ?? (r.lastDay ? Date.parse(r.lastDay) : null);
    case "beat": return judgedAt(r)?.beat ?? null;
    case "verdict": return VERDICT_RANK[r.verdict] * 100 + (r.judged.t ?? 0);
    default: {
      const h = r.stats.find((x) => `h${x.days}` === by);
      return (plain ? h?.ret : h?.edge) ?? null;
    }
  }
}

export function SignalsTable({
  table, tv, plain, onPlain, retired, onRetired, groupBy, onGroupBy, sort, onSort, onOpen,
}: {
  table: SignalTable;
  tv: TimeView;
  plain: boolean;
  onPlain: (v: boolean) => void;
  retired: boolean;
  onRetired: (v: boolean) => void;
  groupBy: GroupBy;
  onGroupBy: (v: GroupBy) => void;
  sort: SignalSort;
  onSort: (s: SignalSort) => void;
  onOpen: (id: string) => void;
}) {
  const groups = React.useMemo(() => {
    const rows = [...table.rows]; // already by timeframe, then indicator and name
    if (sort.by === "label") {
      if (sort.desc) rows.reverse();
    } else {
      rows.sort((a, b) => {
        const x = sortValue(a, sort.by, plain), y = sortValue(b, sort.by, plain);
        if (x == null || y == null) return x == null && y == null ? 0 : x == null ? 1 : -1;
        return (sort.desc ? -1 : 1) * (x - y);
      });
    }
    const out = new Map<string, SignalTableRow[]>();
    for (const r of rows) {
      const key = r.retired ? "Retired: no alert watches for these now" : groupBy === "none" ? "" : groupBy === "family" ? r.family : TF_SHORT[r.timeframe];
      const list = out.get(key);
      if (list) list.push(r);
      else out.set(key, [r]);
    }
    return [...out].sort(([, a], [, b]) => Number(a[0].retired) - Number(b[0].retired));
  }, [table.rows, sort, plain, groupBy]);

  const th = (key: string, label: string, className?: string) => (
    <SortableTh label={label} sortKey={key} shown={sort} onSort={(by) => onSort({ by, desc: sort.by === by ? !sort.desc : by !== "label" })} className={className} />
  );
  const right = "text-right [&>button]:justify-end";

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs">
        <label className="flex items-center gap-1.5">
          <Checkbox checked={plain} onCheckedChange={(v) => onPlain(v === true)} data-testid="signals-plain" />
          Plain returns instead of against the group
        </label>
        <label className="flex items-center gap-1.5">
          <Checkbox checked={retired} onCheckedChange={(v) => onRetired(v === true)} data-testid="signals-retired" />
          Retired signals
        </label>
        <span className="flex items-center gap-1.5">
          Group by
          <Select value={groupBy} onValueChange={(v) => onGroupBy(v as GroupBy)}>
            <SelectTrigger size="sm" className="h-7 min-h-7 w-28" aria-label="Group by"><SelectValue /></SelectTrigger>
            <SelectContent>{Object.entries(GROUP_LABEL).map(([v, label]) => <SelectItem key={v} value={v}>{label}</SelectItem>)}</SelectContent>
          </Select>
        </span>
        {!plain && <span className="text-muted-foreground">Green: in its favour. Red: against. The deeper, the surer.</span>}
      </div>
      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="w-full text-sm" data-testid="signals-table">
          <thead className="whitespace-nowrap border-b bg-muted/40 text-xs [&_button]:px-3 [&_button]:py-2">
            <tr>
              {th("label", "Signal")}
              {th("verdict", "Verdict")}
              <th className="hidden px-3 py-2 text-left font-medium sm:table-cell">Read as</th>
              {th("fired", "Fired", right)}
              {th("names", "Names", right)}
              {th("last", "Last")}
              {table.horizons.map((d) => <React.Fragment key={d}>{th(`h${d}`, `${d}d`, right)}</React.Fragment>)}
              {th("beat", "Right", right)}
            </tr>
          </thead>
          <tbody className="[&_td]:px-3 [&_td]:py-2">
            <tr className="border-b bg-muted/30 font-medium" data-testid="signals-total">
              <td>All signals</td>
              <td />
              <td className="hidden text-xs font-normal text-muted-foreground sm:table-cell">each as read</td>
              <td className="text-right tabular-nums" title={table.total.repeats ? `${table.total.repeats.toLocaleString("en-US")} repeats left out` : undefined}>{table.total.fired.toLocaleString("en-US")}</td>
              <td className="text-right tabular-nums">{table.total.firedNames}</td>
              <td className="whitespace-nowrap text-xs font-normal text-muted-foreground"><LastFired ms={table.total.lastMs} day={table.total.lastDay} tv={tv} /></td>
              {table.total.stats.map((h) => <EdgeCell key={h.days} h={h} plain={plain} />)}
              <td className="text-right text-muted-foreground">—</td>
            </tr>
            {groups.map(([key, rows]) => (
              <React.Fragment key={key}>
                {key && (
                  <tr className="border-b bg-muted/20">
                    <td colSpan={7 + table.horizons.length} className="!py-1 text-[11px] font-medium text-muted-foreground">{key}</td>
                  </tr>
                )}
                {rows.map((r) => <Row key={r.id} r={r} tv={tv} plain={plain} onOpen={onOpen} />)}
              </React.Fragment>
            ))}
          </tbody>
        </table>
        {table.rows.length === 0 && <p className="p-4 text-sm text-muted-foreground">No signal here. Try a longer period or all timeframes.</p>}
      </div>
    </div>
  );
}

function Row({ r, tv, plain, onOpen }: { r: SignalTableRow; tv: TimeView; plain: boolean; onOpen: (id: string) => void }) {
  return (
    <tr className={cn("cursor-pointer border-b last:border-0 hover:bg-muted/40", r.retired && "text-muted-foreground")} onClick={() => onOpen(r.id)} data-testid="signal-row" data-signal={r.id}>
      <td className="min-w-[11rem]">
        <button
          type="button"
          className="text-left font-medium hover:underline focus-visible:underline focus-visible:outline-none"
          onClick={(e) => {
            e.stopPropagation();
            onOpen(r.id);
          }}
        >
          {r.label}
        </button>
        <div className="text-[11px] text-muted-foreground">
          {r.retired ? "no alert now" : `${r.alerts} alert${r.alerts === 1 ? "" : "s"}`}
          {r.replayProblem && <span title={r.replayProblem}> · no replay</span>}
        </div>
      </td>
      <td><VerdictBadge v={r} read={r.read} /></td>
      {/* Choosing how it's read mustn't open the row. On a phone it's in the record. */}
      <td className="hidden sm:table-cell" onClick={(e) => e.stopPropagation()}><ReadPicker signal={r} /></td>
      <td className="text-right tabular-nums" title={r.repeats ? `and ${r.repeats.toLocaleString("en-US")} repeats, on days it was still true` : undefined}>{r.fired.toLocaleString("en-US")}</td>
      <td className="text-right tabular-nums">{r.firedNames}</td>
      <td className="whitespace-nowrap text-xs text-muted-foreground"><LastFired ms={r.lastMs} day={r.lastDay} tv={tv} /></td>
      {r.stats.map((h) => <EdgeCell key={h.days} h={h} plain={plain} />)}
      <td className="text-right tabular-nums" title={`Fires where the stock beat its group by more than usual, in the direction the signal is read, after ${r.judged.days} trading days`}>{share(judgedAt(r)?.beat)}</td>
    </tr>
  );
}
