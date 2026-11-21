// Chip on a pane header for a compared stock (docs/charts-compare-stocks-plan.md C3 / §7):
//   - on a compared stock's own pane: the pane is pinned to that stock (it doesn't follow the
//     carousel); swap the stock in place or remove the pane;
//   - on the main chart in overlay mode (`chipKey` set): one chip per overlaid stock, with a dot in
//     its line colour; swap that stock or remove it from the chart.
import { useState } from "react";
import { Pin, Trash2 } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { StockSymbolPicker, type PickerTicker } from "@/components/charts/StockSymbolPicker";

export function ComparedPaneChip({ paneId, chipKey, symbol, color, tickers, onSwap, onRemove, removeLabel = "Remove this chart" }: {
  paneId: number;
  /** Set for an overlaid stock (several chips per pane): makes the test ids unique. */
  chipKey?: string;
  symbol: string;
  /** The stock's line colour (overlay chips show it as a dot). */
  color?: string;
  tickers: PickerTicker[];
  onSwap: (symbol: string) => void;
  onRemove?: () => void;
  removeLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const base = chipKey ? `compared-overlay-${paneId}-${chipKey}` : `compared-chip-${paneId}`;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="inline-flex items-center gap-1 text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded border border-sky-500/40 bg-sky-500/15 text-sky-800 hover:bg-sky-500/25 dark:text-sky-300"
          title={chipKey
            ? `${symbol} is overlaid on this chart (stays when you switch the main ticker). Click to swap or remove it.`
            : `${symbol} is pinned to this chart: it stays when you switch the main ticker. Click to swap or remove it.`}
          data-testid={base}
        >
          {chipKey && color
            ? <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ background: color }} />
            : <Pin className="w-2.5 h-2.5" />}
          {symbol}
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
              data-testid={`${base}-remove`}
            >
              <Trash2 className="w-3 h-3" /> {removeLabel}
            </button>
          )}
        </div>
        <StockSymbolPicker
          tickers={tickers}
          selected={symbol}
          onPick={(sym) => { setOpen(false); if (sym !== symbol) onSwap(sym); }}
          testIdPrefix={chipKey ? `${base}-swap` : `compared-swap-${paneId}`}
          height={220}
        />
      </PopoverContent>
    </Popover>
  );
}
