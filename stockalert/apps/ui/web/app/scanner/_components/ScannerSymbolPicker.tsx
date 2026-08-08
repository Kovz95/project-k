"use client";

import * as React from "react";
import { useAtom } from "jotai";
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@/components/ui/combobox";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { useFullStockMetadata } from "@/lib/hooks/useStockDatabase";
import { parseGroupTickers } from "@/app/alerts/add/_components/AlertTickerSection";
import { scannerSymbolListAtom } from "@/lib/store/scanner";

const MAX_OPTIONS = 200;

/**
 * Scanner-local "specific symbols" picker: a ticker search-and-add autocomplete
 * over the cached stock metadata (no add-alert filter coupling), plus a bulk
 * paste box. Both write to a single free-text symbol list (the source of truth).
 */
export function ScannerSymbolPicker() {
  const [symbolList, setSymbolList] = useAtom(scannerSymbolListAtom);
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

  const selected = React.useMemo(() => parseGroupTickers(symbolList), [symbolList]);

  const addSymbol = (symbol: string) => {
    if (parseGroupTickers(symbolList).includes(symbol)) return;
    setSymbolList((prev) => {
      const trimmed = prev.trim().replace(/,\s*$/, "");
      return trimmed ? `${trimmed}, ${symbol}` : symbol;
    });
  };

  return (
    <div className="space-y-2 rounded-md border bg-muted/20 p-3">
      <Combobox
        items={options.map((o) => ({ value: o.symbol, label: `${o.symbol} - ${o.name}` }))}
        value=""
        inputValue={searchTerm}
        onInputValueChange={setSearchTerm}
        onValueChange={(value) => {
          const symbol = Array.isArray(value) ? value[0] : value;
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
        value={symbolList}
        onChange={(e) => setSymbolList(e.target.value)}
      />
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          {selected.length} symbol{selected.length === 1 ? "" : "s"} to scan.
        </p>
        {selected.length > 0 && (
          <Button type="button" size="sm" variant="ghost" onClick={() => setSymbolList("")}>
            Clear
          </Button>
        )}
      </div>
    </div>
  );
}
