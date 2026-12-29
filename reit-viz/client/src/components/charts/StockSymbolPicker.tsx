// One picker for "any stock" on Charts (docs/charts-compare-stocks-plan.md C2): the workbook
// list (with the classification chips), the Global Universe switch, and Yahoo Finance search,
// so a name outside the uploaded workbook (NVDA, SPY, ^TNX…) is one search away.
// Used by Pick Series, "+ Add stock" and the compared-pane chip.
import { useState } from "react";
import { Check, Globe, Loader2, Plus } from "lucide-react";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { GlobalPickerSwitch } from "@/components/GlobalTickerPicker";
import { useTickerClassFilter, ClassFilterRow, TagPills } from "@/components/ClassificationFilters";
import { tagSearchText } from "@/lib/tickerTags";
import { searchSourceTag, useYahooSearch } from "@/lib/useYahooSearch";
import { rememberSymbolName } from "@/lib/symbolNames";
import { FuturesResults } from "@/components/FuturesResults";
import { isFuture, searchFutures } from "@shared/futures";

export interface PickerTicker { ticker: string; name?: string; subindustry?: string; [k: string]: unknown }

export function StockSymbolPicker({ tickers, onPick, selected, testIdPrefix, height = 250, placeholder = "Search ticker / name, or any symbol…" }: {
  /** The workbook universe (TickerMeta rows). */
  tickers: PickerTicker[];
  onPick: (symbol: string) => void;
  /** Ticks this row in the workbook list. */
  selected?: string | null;
  testIdPrefix: string;
  height?: number;
  placeholder?: string;
}) {
  const clf = useTickerClassFilter(tickers);
  const [query, setQuery] = useState("");
  const q = query.trim();
  const up = q.toUpperCase();
  // Ratios ("A/B") aren't single stocks; Yahoo search starts at one character like the Sidebar box.
  const yahoo = useYahooSearch(q, !!q && !q.includes("/"));
  const inWorkbook = (s: string) => tickers.some((t) => t.ticker.toUpperCase() === s.toUpperCase());
  const pick = (sym: string, name?: string) => {
    if (name) rememberSymbolName(sym, name);
    onPick(sym.toUpperCase());
  };
  const yahooHits = yahoo.results.filter((r) => r.symbol && !inWorkbook(r.symbol) && !isFuture(r.symbol)).slice(0, 8);
  const showTyped = !!q && !q.includes("/") && !inWorkbook(up) && !isFuture(up) && !yahooHits.some((r) => r.symbol.toUpperCase() === up);

  return (
    <GlobalPickerSwitch workbook={tickers as any[]} onPick={(sym, name) => pick(sym, name)} testIdPrefix={testIdPrefix} height={height}>
      <ClassFilterRow filters={clf.classFilters} onChange={clf.setClassFilters} options={clf.classOptions} testIdPrefix={testIdPrefix} />
      <Command>
        <CommandInput value={query} onValueChange={setQuery} placeholder={placeholder} className="h-8 text-xs" data-testid={`${testIdPrefix}-search`} />
        <CommandList style={{ maxHeight: height }}>
          {!searchFutures(q).length && <CommandEmpty>{q ? "No workbook match." : "No ticker found."}</CommandEmpty>}
          <CommandGroup heading={q ? "Workbook" : undefined}>
            {clf.filtered.map((t) => (
              <CommandItem
                key={t.ticker}
                value={`${t.ticker} ${t.name ?? ""} ${t.subindustry ?? ""} ${tagSearchText(t)}`}
                onSelect={() => pick(t.ticker)}
                className="text-xs"
                data-testid={`${testIdPrefix}-option-${t.ticker}`}
              >
                <Check className={`w-3 h-3 mr-1.5 flex-shrink-0 ${selected === t.ticker ? "opacity-100" : "opacity-0"}`} />
                <span className="font-mono font-semibold mr-2">{t.ticker}</span>
                <span className="text-muted-foreground whitespace-nowrap">{String(t.name ?? "")}</span>
                <TagPills row={t} className="ml-auto pl-2" />
              </CommandItem>
            ))}
          </CommandGroup>
          <FuturesResults query={q} onPick={(s) => pick(s)} testIdPrefix={testIdPrefix} />
          {q && !q.includes("/") && (
            // forceMount: cmdk would otherwise filter these out (their values don't fuzzy-match).
            <CommandGroup heading="Price database (daily prices)" forceMount>
              {showTyped && (
                <CommandItem value={`yahoo-typed ${up}`} forceMount onSelect={() => pick(up)} className="text-xs" data-testid={`${testIdPrefix}-yahoo-typed`}>
                  <Plus className="w-3 h-3 mr-1.5 flex-shrink-0 text-primary" />
                  <span className="font-mono font-semibold mr-2">{up}</span>
                  <span className="text-muted-foreground">use as typed</span>
                </CommandItem>
              )}
              {yahooHits.map((r) => (
                <CommandItem key={r.symbol} value={`yahoo ${r.symbol}`} forceMount onSelect={() => pick(r.symbol, r.name)} className="text-xs" data-testid={`${testIdPrefix}-yahoo-${r.symbol}`}>
                  <Globe className="w-3 h-3 mr-1.5 flex-shrink-0 text-sky-700 dark:text-sky-300" />
                  <span className="font-mono font-semibold mr-2">{r.symbol}</span>
                  <span className="text-muted-foreground truncate">{r.name}</span>
                  {searchSourceTag(r.source) && <span className="ml-2 px-1 rounded text-[9px] bg-amber-500/15 text-amber-800 dark:text-amber-300 whitespace-nowrap" title={searchSourceTag(r.source)!.title}>{searchSourceTag(r.source)!.label}</span>}
                  {r.exchange && <span className="ml-auto pl-2 text-[9px] text-muted-foreground whitespace-nowrap">{r.exchange}</span>}
                </CommandItem>
              ))}
              {yahoo.searching && (
                <div className="flex items-center gap-1.5 px-2 py-1 text-[10px] text-muted-foreground"><Loader2 className="w-3 h-3 animate-spin" /> searching…</div>
              )}
            </CommandGroup>
          )}
        </CommandList>
      </Command>
    </GlobalPickerSwitch>
  );
}
