// Ported from stockalert/apps/ui/web/app/price-database/_components/PriceDatabaseFilters.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import * as React from "react";
import { Button } from "@/stock-alerts/components/ui/button";
import { Input } from "@/stock-alerts/components/ui/input";
import { Label } from "@/stock-alerts/components/ui/label";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/stock-alerts/components/ui/select";
import { DayFilter, Timeframe } from "@/stock-alerts/lib/price-database-enums";
import type {
  DatabaseStatsData,
  LoadPriceDataParams,
  StockMetadataItem,
} from "@/stock-alerts/actions/price-database-actions";
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@/stock-alerts/components/ui/combobox";
import { Badge } from "@/stock-alerts/components/ui/badge";
import { Loader2Icon, XIcon } from "lucide-react";

const TIMEFRAME_OPTIONS: { value: number; label: string }[] = [
  { value: Timeframe.HOURLY, label: "Hourly" },
  { value: Timeframe.DAILY, label: "Daily" },
  { value: Timeframe.WEEKLY, label: "Weekly" },
  { value: Timeframe.MONTHLY, label: "Monthly" },
];

const DAY_FILTER_OPTIONS: { value: number; label: string }[] = [
  { value: DayFilter.ALL, label: "All days" },
  { value: DayFilter.WEEKDAYS, label: "Weekdays only" },
  { value: DayFilter.WEEKENDS, label: "Weekends only" },
];

const MAX_ROWS_OPTIONS = [100, 500, 1000, 5000, 10000, 50000];

export type PriceFiltersState = {
  timeframe: number;
  exchanges: string[];
  selectedTickers: string[];
  maxRows: number;
  dayFilter: number;
  startDate: string;
  endDate: string;
};

const defaultFilters = (
  statsMin?: string | null,
  statsMax?: string | null
): PriceFiltersState => ({
  timeframe: Timeframe.DAILY,
  exchanges: [],
  selectedTickers: [],
  maxRows: 5000,
  dayFilter: DayFilter.ALL,
  startDate: statsMin ? statsMin.slice(0, 10) : "",
  endDate: statsMax ? statsMax.slice(0, 10) : "",
});

/** The DB date coverage (ISO strings) for the selected timeframe — each
 *  timeframe's table has its own min/max, so defaults shouldn't always use daily. */
export function rangeForTimeframe(
  stats: DatabaseStatsData | undefined,
  timeframe: number
): { min: string | null; max: string | null } {
  if (!stats) return { min: null, max: null };
  switch (timeframe) {
    case Timeframe.HOURLY:
      return { min: stats.hourlyMin, max: stats.hourlyMax };
    case Timeframe.WEEKLY:
      return { min: stats.weeklyMin, max: stats.weeklyMax };
    case Timeframe.MONTHLY:
      return { min: stats.monthlyMin, max: stats.monthlyMax };
    default:
      return { min: stats.dailyMin, max: stats.dailyMax };
  }
}

export function getLoadParams(
  filters: PriceFiltersState,
  statsFallbackMin?: string | null,
  statsFallbackMax?: string | null,
  metadata?: StockMetadataItem[]
): LoadPriceDataParams {
  const startDate = filters.startDate
    ? new Date(filters.startDate)
    : (statsFallbackMin ? new Date(statsFallbackMin) : undefined);
  const endDate = filters.endDate
    ? new Date(filters.endDate)
    : (statsFallbackMax ? new Date(statsFallbackMax) : undefined);

  let tickers: string[];
  if (filters.selectedTickers.length > 0) {
    tickers = filters.selectedTickers;
  } else if (filters.exchanges.length > 0 && metadata?.length) {
    tickers = metadata
      .filter((m) => filters.exchanges.includes(m.exchange))
      .map((m) => m.symbol);
  } else {
    tickers = [];
  }

  return {
    timeframe: filters.timeframe,
    tickers,
    startDate: startDate ?? undefined,
    endDate: endDate ?? undefined,
    maxRows: filters.maxRows,
    dayFilter: filters.dayFilter,
  };
}

export { defaultFilters };

type PriceDatabaseFiltersProps = {
  filters: PriceFiltersState;
  onFiltersChange: (f: PriceFiltersState) => void;
  metadata: StockMetadataItem[] | undefined;
  metadataLoading: boolean;
  stats: DatabaseStatsData | undefined;
  onLoad: () => void;
  loadPending: boolean;
};

/**
 * Single-box ticker/company-name autocomplete (multi-select). Matches BOTH the
 * symbol and the name as you type, over the already-loaded metadata (no server
 * call). Picking an item calls onAdd and clears the input so you can add more;
 * chosen tickers render as removable chips in the parent.
 */
function TickerAutocomplete({
  metadata,
  exchanges,
  selected,
  onAdd,
  disabled,
}: {
  metadata: StockMetadataItem[] | undefined;
  exchanges: string[];
  selected: string[];
  onAdd: (symbol: string) => void;
  disabled?: boolean;
}) {
  const [term, setTerm] = React.useState("");

  const options = React.useMemo(() => {
    if (!metadata) return [];
    const selectedSet = new Set(selected);
    let list = metadata.filter((m) => !selectedSet.has(m.symbol));
    if (exchanges.length > 0) {
      list = list.filter((m) => exchanges.includes(m.exchange));
    }
    const q = term.trim().toLowerCase();
    if (q) {
      list = list.filter(
        (m) => m.symbol.toLowerCase().includes(q) || m.name.toLowerCase().includes(q)
      );
    }
    return list.slice(0, 50);
  }, [metadata, exchanges, selected, term]);

  return (
    <Combobox
      items={options.map((o) => ({ value: o.symbol, label: `${o.symbol} - ${o.name}` }))}
      value=""
      inputValue={term}
      onInputValueChange={setTerm}
      onValueChange={(v) => {
        const symbol = Array.isArray(v) ? v[0] : v;
        if (symbol) {
          onAdd(symbol);
          setTerm("");
        }
      }}
    >
      <ComboboxInput
        className="w-full"
        disabled={disabled}
        placeholder={disabled ? "Loading tickers…" : "Type a ticker or company name"}
        showClear={Boolean(term)}
      />
      <ComboboxContent>
        <ComboboxEmpty>
          {term.trim()
            ? "No matching tickers."
            : "Type to search by ticker or company name."}
        </ComboboxEmpty>
        <ComboboxList>
          {options.map((o) => (
            <ComboboxItem key={o.symbol} value={o.symbol}>
              <div className="flex min-w-0 flex-col">
                <span className="truncate font-medium">
                  {o.symbol} - {o.name}
                </span>
                {o.exchange && (
                  <span className="text-muted-foreground truncate text-[11px]">
                    {o.exchange}
                  </span>
                )}
              </div>
            </ComboboxItem>
          ))}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}

export function PriceDatabaseFilters({
  filters,
  onFiltersChange,
  metadata,
  metadataLoading,
  stats,
  onLoad,
  loadPending,
}: PriceDatabaseFiltersProps) {
  const currentRange = rangeForTimeframe(stats, filters.timeframe);
  const uniqueExchanges = React.useMemo(() => {
    if (!metadata) return [];
    const set = new Set(metadata.map((m) => m.exchange).filter(Boolean));
    return Array.from(set).sort();
  }, [metadata]);

  const toggleExchange = (ex: string) => {
    const next = filters.exchanges.includes(ex)
      ? filters.exchanges.filter((e) => e !== ex)
      : [...filters.exchanges, ex];
    onFiltersChange({ ...filters, exchanges: next });
  };

  const selectAllExchanges = () => {
    onFiltersChange({ ...filters, exchanges: uniqueExchanges });
  };

  const clearExchanges = () => {
    onFiltersChange({ ...filters, exchanges: [] });
  };

  const toggleTicker = (symbol: string) => {
    const next = filters.selectedTickers.includes(symbol)
      ? filters.selectedTickers.filter((t) => t !== symbol)
      : [...filters.selectedTickers, symbol];
    onFiltersChange({ ...filters, selectedTickers: next });
  };

  const syncDatesFromStats = () => {
    onFiltersChange({
      ...filters,
      startDate: currentRange.min ? currentRange.min.slice(0, 10) : "",
      endDate: currentRange.max ? currentRange.max.slice(0, 10) : "",
    });
  };

  return (
    <div className="space-y-4 rounded-lg border bg-card p-4 text-sm">
      <h3 className="font-semibold">Filters</h3>

      <div className="space-y-2">
        <Label>Timeframe</Label>
        <Select
          value={String(filters.timeframe)}
          onValueChange={(v) => {
            // Switching timeframe snaps the date range to that timeframe's own
            // DB coverage (each table has different min/max).
            const nextTf = Number(v);
            const r = rangeForTimeframe(stats, nextTf);
            onFiltersChange({
              ...filters,
              timeframe: nextTf,
              startDate: r.min ? r.min.slice(0, 10) : "",
              endDate: r.max ? r.max.slice(0, 10) : "",
            });
          }}
        >
          <SelectTrigger className="w-full">
            <SelectValue placeholder="Timeframe" />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {TIMEFRAME_OPTIONS.map((opt) => (
                <SelectItem key={opt.value} value={String(opt.value)}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <Label>
            Exchanges
            {filters.exchanges.length > 0 && (
              <span className="ml-1 text-xs font-normal text-muted-foreground">
                ({filters.exchanges.length} selected)
              </span>
            )}
          </Label>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={selectAllExchanges}
              disabled={metadataLoading || uniqueExchanges.length === 0}
              className="text-xs text-primary hover:underline disabled:opacity-50"
            >
              Select all
            </button>
            <span className="text-muted-foreground text-xs">·</span>
            <button
              type="button"
              onClick={clearExchanges}
              disabled={filters.exchanges.length === 0}
              className="text-xs text-primary hover:underline disabled:opacity-50"
            >
              Clear
            </button>
          </div>
        </div>
        <div className="max-h-32 overflow-y-auto rounded border bg-muted/30 p-2 space-y-1">
          {metadataLoading ? (
            <p className="text-muted-foreground text-xs">Loading…</p>
          ) : uniqueExchanges.length === 0 ? (
            <p className="text-muted-foreground text-xs">No exchanges</p>
          ) : (
            uniqueExchanges.map((ex) => (
              <label
                key={ex}
                className="flex items-center gap-2 cursor-pointer hover:bg-muted/50 rounded px-1 py-0.5"
              >
                <input
                  type="checkbox"
                  checked={filters.exchanges.includes(ex)}
                  onChange={() => toggleExchange(ex)}
                  className="rounded border-input"
                />
                <span className="text-xs">{ex}</span>
              </label>
            ))
          )}
        </div>
      </div>

      <div className="space-y-2">
        <Label>Tickers (optional — leave empty for all)</Label>
        <TickerAutocomplete
          metadata={metadata}
          exchanges={filters.exchanges}
          selected={filters.selectedTickers}
          disabled={metadataLoading}
          onAdd={(symbol) =>
            onFiltersChange({
              ...filters,
              selectedTickers: filters.selectedTickers.includes(symbol)
                ? filters.selectedTickers
                : [...filters.selectedTickers, symbol],
            })
          }
        />
        {filters.selectedTickers.length > 0 && (
          <div className="flex flex-wrap items-center gap-1">
            {filters.selectedTickers.map((sym) => (
              <Badge key={sym} variant="secondary" className="gap-1 pr-1">
                {sym}
                <button
                  type="button"
                  aria-label={`Remove ${sym}`}
                  onClick={() => toggleTicker(sym)}
                  className="hover:bg-muted rounded-sm"
                >
                  <XIcon className="size-3" />
                </button>
              </Badge>
            ))}
            <button
              type="button"
              onClick={() => onFiltersChange({ ...filters, selectedTickers: [] })}
              className="text-muted-foreground hover:text-foreground ml-1 text-xs"
            >
              Clear all
            </button>
          </div>
        )}
        <p className="text-muted-foreground text-xs">
          Type a ticker or company name to add. Leave empty to load all tickers
          (subject to the row limit below).
        </p>
      </div>

      <div className="space-y-2">
        <Label>Max rows</Label>
        <Select
          value={String(filters.maxRows)}
          onValueChange={(v) =>
            onFiltersChange({ ...filters, maxRows: Number(v) })
          }
        >
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {MAX_ROWS_OPTIONS.map((n) => (
                <SelectItem key={n} value={String(n)}>
                  {n.toLocaleString()}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-2">
        <Label>Day filter</Label>
        <Select
          value={String(filters.dayFilter)}
          onValueChange={(v) =>
            onFiltersChange({ ...filters, dayFilter: Number(v) })
          }
        >
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {DAY_FILTER_OPTIONS.map((opt) => (
                <SelectItem key={opt.value} value={String(opt.value)}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1">
          <Label>Start date</Label>
          <Input
            type="date"
            value={filters.startDate}
            onChange={(e) =>
              onFiltersChange({ ...filters, startDate: e.target.value })
            }
          />
        </div>
        <div className="space-y-1">
          <Label>End date</Label>
          <Input
            type="date"
            value={filters.endDate}
            onChange={(e) =>
              onFiltersChange({ ...filters, endDate: e.target.value })
            }
          />
        </div>
      </div>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={syncDatesFromStats}
      >
        Use DB range
      </Button>

      <Button
        className="w-full"
        onClick={onLoad}
        disabled={loadPending}
      >
        {loadPending ? (
          <>
            <Loader2Icon className="mr-2 size-4 animate-spin" />
            Loading…
          </>
        ) : (
          "Load Data"
        )}
      </Button>
    </div>
  );
}
