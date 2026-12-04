// Ported from stockalert/apps/ui/web/components/symbol-list-picker.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import * as React from "react";
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@/stock-alerts/components/ui/combobox";
import { Textarea } from "@/stock-alerts/components/ui/textarea";
import { Button } from "@/stock-alerts/components/ui/button";
import { useFullStockMetadata } from "@/stock-alerts/lib/hooks/useStockDatabase";
import { parseGroupTickers } from "@/stock-alerts/app/alerts/add/_components/AlertTickerSection";

const MAX_OPTIONS = 200;

/**
 * Shared "specific symbols" picker: a ticker search-and-add autocomplete over the
 * cached stock metadata, plus a bulk paste box. The free-text symbol list is the
 * single source of truth (comma/space/newline separated). Props-driven so both
 * the Scanner (universe) and the Add Alert form (multiple tickers) use it.
 */
export function SymbolListPicker({
  value,
  onChange,
  countLabel,
}: {
  value: string;
  onChange: (next: string) => void;
  /** Word describing what the symbols become, e.g. "to scan" or "alert(s)". */
  countLabel?: string;
}) {
  const [searchTerm, setSearchTerm] = React.useState("");
  const { data: metadata = [], isLoading } = useFullStockMetadata();

  const options = React.useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return [];
    return metadata
      .filter(
        (r) =>
          r.symbol.toLowerCase().includes(q) ||
          (r.name ?? "").toLowerCase().includes(q)
      )
      .slice(0, MAX_OPTIONS);
  }, [metadata, searchTerm]);

  const selected = React.useMemo(() => parseGroupTickers(value), [value]);

  const addSymbol = (symbol: string) => {
    if (parseGroupTickers(value).includes(symbol)) return;
    const trimmed = value.trim().replace(/,\s*$/, "");
    onChange(trimmed ? `${trimmed}, ${symbol}` : symbol);
  };

  return (
    <div className="space-y-2 rounded-md border bg-muted/20 p-3">
      <Combobox
        items={options.map((o) => ({ value: o.symbol, label: `${o.symbol} - ${o.name}` }))}
        value=""
        inputValue={searchTerm}
        onInputValueChange={setSearchTerm}
        onValueChange={(v) => {
          const symbol = Array.isArray(v) ? v[0] : v;
          if (symbol) {
            addSymbol(symbol);
            setSearchTerm("");
          }
        }}
      >
        <ComboboxInput
          className="w-full"
          placeholder={isLoading ? "Loading assets…" : "Search a ticker or company to add"}
          showClear={Boolean(searchTerm)}
        />
        <ComboboxContent>
          <ComboboxEmpty>
            {isLoading ? "Loading assets…" : searchTerm ? "No matching assets found." : "Type to search."}
          </ComboboxEmpty>
          <ComboboxList>
            {options.map((o) => (
              <ComboboxItem key={o.symbol} value={o.symbol}>
                <div className="flex min-w-0 flex-col">
                  <span className="truncate font-medium">
                    {o.symbol} - {o.name}
                  </span>
                  <span className="text-muted-foreground truncate text-[11px]">
                    {[o.exchange, o.country].filter(Boolean).join(" • ")}
                  </span>
                </div>
              </ComboboxItem>
            ))}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>

      <Textarea
        className="h-24 font-mono text-xs"
        placeholder="…or paste symbols — comma, space, or newline separated"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          {selected.length} symbol{selected.length === 1 ? "" : "s"} {countLabel ?? "selected"}.
        </p>
        {selected.length > 0 && (
          <Button type="button" size="sm" variant="ghost" onClick={() => onChange("")}>
            Clear
          </Button>
        )}
      </div>
    </div>
  );
}
