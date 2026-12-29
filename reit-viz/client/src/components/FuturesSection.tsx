// Universe › Global's Futures section (docs/futures-plan.md): the 40 contracts by sector, each with its last price and
// today's change, one click from its chart or an alert. They aren't companies, so the table below never lists them.
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChartCandlestick, ChevronDown, ChevronUp, Search } from "lucide-react";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { CreateAlertButton } from "@/stock-alerts/viz/create-alert";
import { sendConfigToCharts } from "@/lib/chartIndicatorHandoff";
import { apiRequest } from "@/lib/queryClient";
import { FUTURES, searchFutures, type Future } from "@shared/futures";

// Folded until opened: the company table below needs the height. Remembered per browser.
const OPEN_KEY = "reit-viz:global-futures-open:v1";
const SOURCE = "Universe · Futures";
interface Quote { last: number | null; previousClose: number | null }

const openChart = (f: Future) => sendConfigToCharts({ ticker: f.symbol, label: `${f.name} · ${SOURCE}`, source: SOURCE, indicators: [] }, { keepSignals: true });
const price = (v: number) => v.toLocaleString("en-US", { maximumFractionDigits: v < 10 ? 4 : v < 1000 ? 3 : 2 });

export function FuturesSection() {
  const [open, setOpen] = useState(() => { try { return localStorage.getItem(OPEN_KEY) === "1"; } catch { return false; } });
  const [query, setQuery] = useState("");
  const toggle = () => setOpen((v) => {
    try { localStorage.setItem(OPEN_KEY, v ? "0" : "1"); } catch { /* storage off: folded next time */ }
    return !v;
  });
  const quotes = useQuery<Map<string, Quote>>({
    queryKey: ["futures-section-quotes"],
    queryFn: async () => {
      const symbols = FUTURES.map((f) => f.symbol);
      const j: { quotes?: (Quote | null)[] } = await (await apiRequest("POST", "/api/quotes/live", { symbols })).json();
      return new Map(symbols.flatMap((s, i) => (j.quotes?.[i] ? [[s, j.quotes[i]!] as const] : [])));
    },
    enabled: open,
    refetchInterval: 60_000,
    staleTime: 30_000,
  });
  const groups = useMemo(() => {
    const shown = query.trim() ? new Set(searchFutures(query).map((h) => h.future)) : null;
    const by = new Map<string, Future[]>();
    for (const f of FUTURES) if (!shown || shown.has(f)) by.set(f.sector, [...(by.get(f.sector) ?? []), f]);
    return [...by];
  }, [query]);

  return (
    <div className="mt-1 rounded border border-border bg-card/50 text-[10px] font-mono" data-testid="gu-futures">
      <button type="button" onClick={toggle} className="w-full flex items-center gap-2 px-2 py-1 hover:bg-muted/40" aria-expanded={open} data-testid="gu-futures-toggle">
        <ChartCandlestick className="w-3 h-3 text-primary" />
        <span className="font-bold">Futures</span>
        <span className="px-1.5 py-px rounded-full bg-primary/15 text-primary">{FUTURES.length}</span>
        <span className="text-muted-foreground">{open ? "continuous front-month contracts: click one for its chart" : "stock indexes, rates, energy, metals, grains, livestock, softs: click to see them all"}</span>
        {open ? <ChevronUp className="w-3 h-3 ml-auto" /> : <ChevronDown className="w-3 h-3 ml-auto" />}
      </button>
      {open && (
        <div className="px-2 pt-1.5 pb-2 border-t border-border">
          <div className="flex items-center gap-2 mb-1.5">
            <div className="relative">
              <Search className="absolute left-2 top-1/2 -translate-y-1/2 w-3 h-3 text-muted-foreground" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search futures by name…"
                aria-label="Search futures by name"
                className="h-6 w-52 pl-7 pr-2 rounded bg-background border border-border focus:outline-none focus:ring-1 focus:ring-primary"
                data-testid="gu-futures-search"
              />
            </div>
            {quotes.isError && <span className="text-amber-700 dark:text-amber-400">Prices didn't load. The charts still open.</span>}
          </div>
          {groups.length === 0 ? (
            <div className="text-muted-foreground">No futures contract matches "{query.trim()}".</div>
          ) : (
            <div className="grid gap-x-4 gap-y-2 max-h-[38vh] overflow-y-auto" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(290px, 1fr))" }}>
              {groups.map(([sector, list]) => (
                <div key={sector} data-testid={`gu-futures-sector-${sector}`}>
                  <div className="font-bold text-muted-foreground border-b border-border/60 mb-0.5">{sector}</div>
                  {list.map((f) => {
                    const q = quotes.data?.get(f.symbol);
                    const change = q?.last != null && q.previousClose ? (q.last / q.previousClose - 1) * 100 : null;
                    return (
                      <div key={f.symbol} className="flex items-center gap-1.5 rounded px-1 hover:bg-accent/50" data-testid={`gu-future-${f.symbol}`}>
                        <button type="button" onClick={() => openChart(f)} className="flex-1 min-w-0 flex items-baseline gap-1.5 py-0.5 text-left" title={`Open ${f.name} (${f.symbol}) on Charts`}>
                          <span className="truncate text-foreground">{f.name}</span>
                          <span className="text-muted-foreground">{f.symbol}</span>
                        </button>
                        <span className="tabular-nums" title={f.currency === "USX" ? "US cents" : undefined}>{q?.last != null ? `${price(q.last)}${f.currency === "USX" ? "¢" : ""}` : "—"}</span>
                        <span className={`tabular-nums w-12 text-right ${change == null ? "text-muted-foreground" : change < 0 ? "text-red-700 dark:text-red-400" : "text-emerald-700 dark:text-emerald-400"}`}>
                          {change == null ? "" : `${change >= 0 ? "+" : ""}${change.toFixed(2)}%`}
                        </span>
                        <OpenInChartsButton ticker={f.symbol} label={f.name} source={SOURCE} testId={`gu-future-chart-${f.symbol}`} />
                        <CreateAlertButton prefill={{ symbol: f.symbol, from: SOURCE }} iconClassName="w-3 h-3" testId={`gu-future-alert-${f.symbol}`} />
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
