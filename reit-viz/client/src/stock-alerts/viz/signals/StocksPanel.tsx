// Signal Performance › By stock: the names the signals did best and worst on.
import * as React from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { SortableTh } from "@/stock-alerts/components/sortable-th";
import { Input } from "@/stock-alerts/components/ui/input";
import { ChartLink } from "@/stock-alerts/viz/chart-link";
import { cn } from "@/lib/utils";
import { getSignalStocks, type SignalQuery, type StockRow } from "./signal-actions";
import { EdgeCell, share, signed, SIGNALS_KEY, tone } from "./signal-bits";
import { HorizonPicker } from "./SignalDetail";

/** A name needs this many fires before it is ranked: one lucky trade tops any list. */
const MIN_FIRES = 5;

const VALUE: Record<string, (r: StockRow) => string | number | null> = {
  symbol: (r) => r.symbol,
  type: (r) => r.type,
  fired: (r) => r.fired,
  edge: (r) => r.stats.edge,
  ret: (r) => r.stats.ret,
  beat: (r) => r.stats.beat,
};

export function StocksPanel({ query }: { query: SignalQuery }) {
  const [horizon, setHorizon] = React.useState(10);
  const [find, setFind] = React.useState("");
  const [all, setAll] = React.useState(false);
  const [sort, setSort] = React.useState<{ by: string; desc: boolean }>({ by: "edge", desc: true });
  const q = useQuery({
    queryKey: [...SIGNALS_KEY, "stocks", query, horizon],
    queryFn: () => getSignalStocks(query, horizon),
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  });
  const rows = React.useMemo(() => {
    const by = VALUE[sort.by] ?? VALUE.edge, text = find.trim().toLowerCase();
    return (q.data ?? [])
      .filter((r) => (all || r.stats.nEdge >= MIN_FIRES) && (!text || `${r.symbol} ${r.name} ${r.type}`.toLowerCase().includes(text)))
      .sort((a, b) => {
        const x = by(a), y = by(b);
        if (x == null || y == null) return x == null && y == null ? a.symbol.localeCompare(b.symbol) : x == null ? 1 : -1;
        const c = typeof x === "string" ? x.localeCompare(y as string) : x - (y as number);
        return (sort.desc ? -c : c) || a.symbol.localeCompare(b.symbol);
      });
  }, [q.data, sort, find, all]);
  const thin = (q.data ?? []).filter((r) => r.stats.nEdge < MIN_FIRES).length;
  const th = (key: string, label: string, className?: string) => (
    <SortableTh label={label} sortKey={key} shown={sort} onSort={(by) => setSort({ by, desc: sort.by === by ? !sort.desc : by !== "symbol" && by !== "type" })} className={className} />
  );
  const right = "text-right [&>button]:justify-end";

  if (q.error) return <p className="text-sm text-destructive">{(q.error as Error).message}</p>;
  if (!q.data) return <p className="text-sm text-muted-foreground">Adding up every signal by name…</p>;
  return (
    <div className={cn("space-y-2", q.isPlaceholderData && "opacity-60")}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
        <HorizonPicker value={horizon} onChange={setHorizon} />
        <Input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a name or property type" className="h-8 w-56 text-sm" aria-label="Find a name" />
        {thin > 0 && (
          <button type="button" className="text-muted-foreground underline" onClick={() => setAll(!all)}>
            {all ? `Hide names with under ${MIN_FIRES} fires` : `${thin} name${thin === 1 ? "" : "s"} with under ${MIN_FIRES} fires left out`}
          </button>
        )}
      </div>
      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="w-full text-sm" data-testid="signal-stocks-table">
          <thead className="whitespace-nowrap border-b bg-muted/40 text-xs [&_button]:px-3 [&_button]:py-2">
            <tr>
              {th("symbol", "Name")}
              {th("type", "Property type")}
              {th("fired", "Fired", right)}
              {th("edge", `In favour, ${horizon}d`, right)}
              {th("ret", `Plain return, ${horizon}d`, right)}
              {th("beat", "Right", right)}
              <th className="px-3 py-2 text-left font-medium">Most fired signals</th>
              <th aria-label="Chart" />
            </tr>
          </thead>
          <tbody className="[&_td]:px-3 [&_td]:py-1.5">
            {rows.map((r) => {
              const [a, b] = r.symbol.split("/");
              return (
                <tr key={r.symbol} className="border-b last:border-0 hover:bg-muted/40" data-testid="signal-stock-row">
                  <td className="max-w-[16rem]">
                    <span className="font-mono font-medium">{r.symbol}</span>
                    <span className="block truncate text-[11px] text-muted-foreground" title={r.name}>{r.name}</span>
                  </td>
                  <td className="text-xs">{r.type}</td>
                  <td className="text-right tabular-nums">{r.fired}</td>
                  <EdgeCell h={r.stats} />
                  <td className={cn("text-right tabular-nums", tone(r.stats.ret))}>{signed(r.stats.ret)}</td>
                  <td className="text-right tabular-nums">{share(r.stats.beat)}</td>
                  <td className="whitespace-nowrap text-xs text-muted-foreground" title={r.bySignal.map((x) => `${x.label}: ${signed(x.edge)} over ${x.n} fires`).join("\n")}>
                    {r.bySignal.slice(0, 2).map((x) => (
                      <span key={x.label} className="mr-3">
                        {x.label} <span className={tone(x.edge)}>{signed(x.edge)}</span> ({x.n})
                      </span>
                    ))}
                    {r.bySignal.length > 2 && `+${r.bySignal.length - 2}`}
                  </td>
                  <td className="text-right"><ChartLink ticker={a} ticker2={b} source="Signal Performance" /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {rows.length === 0 && (
          <p className="p-4 text-sm text-muted-foreground">
            {find ? `No name matches “${find}”.` : `No name has fired ${MIN_FIRES} times with a ${horizon}-day result yet.${query.source === "live" ? " The replay has more." : ""}`}
          </p>
        )}
      </div>
      <p className="text-xs text-muted-foreground">With this many names some look good or bad by chance. Treat the ends of this list as a place to look, not a result.</p>
    </div>
  );
}
