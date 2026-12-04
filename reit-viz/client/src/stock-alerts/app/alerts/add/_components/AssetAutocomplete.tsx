// Ported from stockalert/apps/ui/web/app/alerts/add/_components/AssetAutocomplete.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import { useMemo, useState } from "react";
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@/stock-alerts/components/ui/combobox";
import { useFilteredAssetOptions } from "@/stock-alerts/app/alerts/add/_components/useFilteredAssetOptions";
import { useAtomValue } from "jotai";
import { addAlertPortfolioFilterIdAtom } from "@/stock-alerts/lib/store/add-alert";

type AssetAutocompleteProps = {
  placeholder: string;
  ticker: string;
  stockName: string;
  onSelect: (option: { symbol: string; name: string }) => void;
  disabled?: boolean;
  emptyMessage?: string;
};

export function AssetAutocomplete({
  placeholder,
  ticker,
  stockName,
  onSelect,
  disabled = false,
  emptyMessage = "No matching assets found.",
}: AssetAutocompleteProps) {
  const [searchTerm, setSearchTerm] = useState("");
  const portfolioFilterId = useAtomValue(addAlertPortfolioFilterIdAtom);
  const { options, isLoading } = useFilteredAssetOptions(searchTerm);

  const selectedLabel = useMemo(() => {
    const resolvedName = stockName.trim();
    const resolvedTicker = ticker.trim();
    if (!resolvedTicker && !resolvedName) return "";
    if (!resolvedTicker) return resolvedName;
    if (!resolvedName || resolvedName.toLowerCase() === resolvedTicker.toLowerCase()) {
      return resolvedTicker;
    }
    return `${resolvedTicker} - ${resolvedName}`;
  }, [stockName, ticker]);

  return (
    <Combobox
      items={options.map((option) => ({
        value: option.symbol,
        label: `${option.symbol} - ${option.name}`,
      }))}
      value={ticker}
      inputValue={searchTerm}
      onInputValueChange={setSearchTerm}
      onValueChange={(value) => {
        const symbol = Array.isArray(value) ? value[0] : value;
        const selectedOption = options.find((option) => option.symbol === symbol);
        if (!selectedOption) {
          return;
        }
        onSelect({ symbol: selectedOption.symbol, name: selectedOption.name });
        setSearchTerm("");
      }}
    >
      <ComboboxInput
        className="w-full"
        disabled={disabled}
        placeholder={isLoading ? "Loading assets..." : placeholder}
        showClear={Boolean(searchTerm)}
      />
      <ComboboxContent>
        <ComboboxEmpty>
          {isLoading
            ? "Loading assets..."
            : portfolioFilterId
              ? "No matching assets found in the selected portfolio."
              : emptyMessage}
        </ComboboxEmpty>
        <ComboboxList>
          {options.map((option) => (
            <ComboboxItem key={option.symbol} value={option.symbol}>
              <div className="flex min-w-0 flex-col">
                <span className="truncate font-medium">
                  {option.symbol} - {option.name}
                </span>
                <span className="text-muted-foreground truncate text-[11px]">
                  {[option.exchange, option.country].filter(Boolean).join(" • ")}
                </span>
              </div>
            </ComboboxItem>
          ))}
        </ComboboxList>
      </ComboboxContent>
      {selectedLabel ? (
        <p className="text-muted-foreground mt-2 text-xs">
          Selected: {selectedLabel}
        </p>
      ) : null}
    </Combobox>
  );
}
