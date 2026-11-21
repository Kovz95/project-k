// Chip on a compared-stock pane's header (docs/charts-compare-stocks-plan.md C3): says the pane is
// pinned to another stock (it doesn't follow the carousel), and opens a picker to swap the stock
// in place or remove the pane.
import { useState } from "react";
import { Pin, Trash2 } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { StockSymbolPicker, type PickerTicker } from "@/components/charts/StockSymbolPicker";

export function ComparedPaneChip({ paneId, symbol, tickers, onSwap, onRemove }: {
  paneId: number;
  symbol: string;
  tickers: PickerTicker[];
  onSwap: (symbol: string) => void;
  onRemove?: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="inline-flex items-center gap-1 text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded border border-sky-500/40 bg-sky-500/15 text-sky-800 hover:bg-sky-500/25 dark:text-sky-300"
          title={`${symbol} is pinned to this chart: it stays when you switch the main ticker. Click to swap or remove it.`}
          data-testid={`compared-chip-${paneId}`}
        >
          <Pin className="w-2.5 h-2.5" /> {symbol}
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-auto min-w-[300px] max-w-[480px] p-0" align="start" onOpenAutoFocus={(e) => e.preventDefault()}>
        <div className="flex items-center gap-2 px-2.5 py-1.5 border-b border-border text-[11px]">
          <span className="text-muted-foreground">Swap <b className="text-foreground font-mono">{symbol}</b> for another stock</span>
          {onRemove && (
            <button
              type="button"
              className="ml-auto inline-flex items-center gap-1 text-[10px] text-red-800 hover:underline dark:text-red-400"
              onClick={() => { setOpen(false); onRemove(); }}
              data-testid={`compared-chip-remove-${paneId}`}
            >
              <Trash2 className="w-3 h-3" /> Remove this chart
            </button>
          )}
        </div>
        <StockSymbolPicker
          tickers={tickers}
          selected={symbol}
          onPick={(sym) => { setOpen(false); if (sym !== symbol) onSwap(sym); }}
          testIdPrefix={`compared-swap-${paneId}`}
          height={220}
        />
      </PopoverContent>
    </Popover>
  );
}
