// The futures a Charts search box's text finds, as a cmdk group (docs/futures-plan.md): "gold", "GC", "/CL", "energy" or
// "futures". They are in neither the workbook nor the Global Universe, whose lists those boxes show.
import { ChartCandlestick } from "lucide-react";
import { CommandGroup, CommandItem } from "@/components/ui/command";
import { rememberSymbolName } from "@/lib/symbolNames";
import { searchFutures } from "@shared/futures";

export function FuturesResults({ query, onPick, testIdPrefix }: { query: string; onPick: (symbol: string) => void; testIdPrefix: string }) {
  const hits = query.includes("/") && !query.trim().startsWith("/") ? [] : searchFutures(query); // "A/B" is a ratio
  if (!hits.length) return null;
  return (
    // forceMount: cmdk would hide a row whose value doesn't fuzzy-match ("oil" finds Crude Oil's symbol by another word).
    <CommandGroup heading="Futures" forceMount>
      {hits.map(({ future: f }) => (
        <CommandItem
          key={f.symbol}
          value={`future ${f.symbol}`}
          forceMount
          onSelect={() => { rememberSymbolName(f.symbol, f.name); onPick(f.symbol); }}
          className="text-xs"
          data-testid={`${testIdPrefix}-future-${f.symbol}`}
        >
          <ChartCandlestick className="w-3 h-3 mr-1.5 flex-shrink-0 text-muted-foreground" />
          <span className="font-mono font-semibold mr-2">{f.symbol}</span>
          <span className="text-muted-foreground whitespace-nowrap">{f.name}</span>
          <span className="ml-auto pl-2 text-[9px] text-muted-foreground whitespace-nowrap">{f.sector}</span>
        </CommandItem>
      ))}
    </CommandGroup>
  );
}
