/**
 * Shared classification filter bar used across Performance, Ranking, Scatter,
 * Valuation, DividendSpread, and Heatmap pages.
 *
 * Features:
 * - 6 multi-select dropdowns (Economy, Sector, Subsector, Industry Group, Industry, Subindustry)
 *   — each with in-dropdown search
 *   — levels that duplicate another level (BICS economy/subsector) are hidden
 * - Ticker search input
 * - Manual ticker add (type a ticker symbol to force-include it)
 * - Clear all button
 * - Ticker count display
 */

import { useState, useMemo, useCallback, useRef, useEffect } from "react";
import { getTickers } from "@/lib/dataService";
import type { ClassifiedBase } from "@/lib/dataService";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Search,
  Filter,
  X,
  ChevronDown,
  Check,
  Plus,
} from "lucide-react";

import { computeClassTaxonomy, useClassTaxonomy } from "@/lib/classLevels";
import { Hinted } from "@/components/Hinted";
import { SHARED_PICKER_HINTS } from "@/lib/hints/sharedPickers";
import "@/lib/hints/sharedPickers"; // registers the shared picker hints wherever this mounts

import { CLASSIFICATION_FIELDS, emptyClassFilters, serializeClassFilters, deserializeClassFilters, applyClassFilters, hasClassFilters, matchesClassFilters, type ClassKey, type ClassFilters } from "@/lib/classFilterCore";
import { levelOptions } from "@/lib/groupScope";
export { emptyClassFilters, serializeClassFilters, deserializeClassFilters, applyClassFilters, hasClassFilters, matchesClassFilters, type ClassFilters };

/** Append manually added symbols that aren't in `universe` (off-universe Yahoo
 *  names, from an `allowUnknownTickers` add box) to an already-filtered pool.
 *  They bypass the class/geo/basket filters — the user asked for them by name.
 *  Pages must load them through a Yahoo-aware path (e.g. fetchTickerOHLCV). */
export function appendOffUniverseManual<T extends { ticker: string; name: string }>(
  pool: T[],
  manualTickers: Set<string>,
  universe: { ticker: string }[],
): T[] {
  if (manualTickers.size === 0) return pool;
  const known = new Set(universe.map((t) => t.ticker.toUpperCase()));
  const extras = [...manualTickers]
    .map((t) => t.toUpperCase())
    .filter((t) => !known.has(t))
    .map((t) => ({ ticker: t, name: t }) as T);
  return extras.length ? [...pool, ...extras] : pool;
}

// ---- Multi-select dropdown with search ----
// Exported so other filter bars (e.g. the Universe tab's Nation / Exchange
// filters) can reuse the exact same multi-select idiom.
export function FilterDropdown({
  label,
  options,
  selected,
  onChange,
  testId,
  counts,
  hintId = "shared-clf-level-chip",
}: {
  label: string;
  options: string[];
  selected: Set<string>;
  onChange: (next: Set<string>) => void;
  testId: string;
  /** Optional per-option ticker count, shown right-aligned next to each option. */
  counts?: Record<string, number>;
  /** Shared-catalog hint key for the trigger (lib/hints/sharedPickers); the
   *  geo filters pass their own (`shared-geo-nation` / `shared-geo-exchange`). */
  hintId?: string;
}) {
  const [open, setOpen] = useState(false);
  const [ddSearch, setDdSearch] = useState("");
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
        setDdSearch("");
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const toggle = (val: string) => {
    const next = new Set(selected);
    if (next.has(val)) next.delete(val);
    else next.add(val);
    onChange(next);
  };

  const filteredOptions = useMemo(() => {
    if (!ddSearch) return options;
    const q = ddSearch.toLowerCase();
    return options.filter((o) => o.toLowerCase().includes(q));
  }, [options, ddSearch]);

  const displayText = selected.size === 0
    ? `All`
    : selected.size === 1
      ? [...selected][0]
      : `${selected.size} sel.`;

  // Always show all 6 classification levels, even if only 1 value
  // (new workbooks with different sectors may have many values)

  // Generic catalog text + this instance's level and current selection. The default
  // key is <Hinted id="shared-clf-level-chip"> (named here for scripts/test-hints.ts,
  // which reads JSX ids; below it is `id={hintId}`).
  const base = SHARED_PICKER_HINTS[hintId];
  const hint = base ? { ...base, read: `${label}: ${selected.size === 0 ? "All (no filter)" : [...selected].join(", ")}.${base.read ? " " + base.read : ""}` } : undefined;

  return (
    <div ref={ref} className="relative">
      <Hinted id={hintId} hint={hint}>
      <button
        onClick={() => { setOpen(!open); setDdSearch(""); }}
        className={`flex items-center gap-1 px-2 py-0.5 rounded text-[11px] border transition-colors whitespace-nowrap ${
          selected.size > 0
            ? "border-primary/50 bg-primary/10 text-primary"
            : "border-border bg-card text-muted-foreground hover:text-foreground hover:border-foreground/30"
        }`}
        data-testid={testId}
      >
        <Filter className="w-2.5 h-2.5 flex-shrink-0" />
        <span className="font-medium">{label}:</span>
        <span className="whitespace-nowrap">{displayText}</span>
        <ChevronDown className={`w-2.5 h-2.5 transition-transform flex-shrink-0 ${open ? "rotate-180" : ""}`} />
      </button>
      </Hinted>
      {open && (
        <div className="absolute z-50 mt-1 w-60 max-h-72 rounded-md border border-border bg-popover shadow-lg flex flex-col">
          {/* Search inside dropdown */}
          <div className="p-1.5 border-b border-border">
            <div className="relative">
              <Search className="absolute left-2 top-1/2 -translate-y-1/2 w-3 h-3 text-muted-foreground" />
              <Hinted id="shared-clf-dropdown-search" side="right">
              <input
                className="w-full h-6 pl-7 pr-2 text-xs bg-background border border-border rounded focus:outline-none focus:ring-1 focus:ring-primary"
                placeholder={`Search ${label.toLowerCase()}...`}
                value={ddSearch}
                onChange={(e) => setDdSearch(e.target.value)}
                autoFocus
              />
              </Hinted>
            </div>
          </div>
          <div className="overflow-auto flex-1 p-1">
            <Hinted id="shared-clf-dropdown-clear" side="right">
            <button
              className="flex items-center gap-2 w-full px-2 py-0.5 text-xs text-muted-foreground hover:bg-accent rounded"
              onClick={() => onChange(new Set())}
            >
              <span className="w-3 h-3" />
              Clear all
            </button>
            </Hinted>
            {filteredOptions.map((opt) => (
              <button
                key={opt}
                className="flex items-center gap-2 w-full px-2 py-0.5 text-xs hover:bg-accent rounded"
                onClick={() => toggle(opt)}
              >
                <span className="w-3 h-3 flex items-center justify-center flex-shrink-0">
                  {selected.has(opt) && <Check className="w-3 h-3 text-primary" />}
                </span>
                <span className="truncate text-left flex-1">{opt}</span>
                {counts && counts[opt] != null && (
                  <span className="flex-shrink-0 rounded bg-primary/15 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-primary">
                    {counts[opt]}
                  </span>
                )}
              </button>
            ))}
            {filteredOptions.length === 0 && (
              <div className="px-2 py-1 text-xs text-muted-foreground">No matches</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ---- Reusable Charts-carousel-style classification filtering ----
// One hook + one chip-row component so every ticker picker popover in the app
// can offer the same six-level filter bar as the Charts ticker carousel.

/** Local classification filter state + options/filtering derived from any ticker list. */
export function useTickerClassFilter<T extends { ticker: string }>(tickers: T[]) {
  const [classFilters, setClassFilters] = useState<ClassFilters>(() => emptyClassFilters());

  const classOptions = useMemo(() => {
    const opts: Record<string, Set<string>> = {};
    for (const { key } of CLASSIFICATION_FIELDS) opts[key] = new Set();
    for (const t of tickers || []) {
      for (const { key } of CLASSIFICATION_FIELDS) {
        const v = (t as any)[key];
        if (v) opts[key].add(v);
      }
    }
    const out: Record<string, string[]> = {};
    for (const { key } of CLASSIFICATION_FIELDS) out[key] = [...opts[key]].sort();
    return out as Record<ClassKey, string[]>;
  }, [tickers]);

  const filtered = useMemo(() => {
    let out = tickers || [];
    for (const { key } of CLASSIFICATION_FIELDS) {
      const sel = classFilters[key];
      if (sel.size > 0) out = out.filter((t) => sel.has((t as any)[key]));
    }
    return out;
  }, [tickers, classFilters]);

  const anyActive = Object.values(classFilters).some((s) => s.size > 0);

  return { classFilters, setClassFilters, classOptions, filtered, anyActive };
}

/** Options and name counts for a ClassFilterRow on a page's own list. Each level
 *  is narrowed by the picks at the others; a pick stays listed so it can be
 *  unticked even when nothing matches it any more. */
export function classFilterChoices(pool: { ticker: string }[], filters: ClassFilters) {
  const sel = { filters, nations: new Set<string>(), exchanges: new Set<string>(), manual: new Set<string>(), limit: null };
  const options: Record<string, string[]> = {};
  const counts: Record<string, Record<string, number>> = {};
  for (const { key } of CLASSIFICATION_FIELDS) {
    counts[key] = levelOptions(pool, sel, key);
    options[key] = [...new Set([...Object.keys(counts[key]), ...filters[key]])].sort((a, b) => a.localeCompare(b));
  }
  return { options, counts };
}

/** The chip row rendered at the top of a picker popover, or in a page's own
 *  toolbar. Shows every visible classification level that has at least one
 *  value. Renders nothing when the ticker list carries no classification
 *  metadata. */
export function ClassFilterRow({
  filters,
  onChange,
  options,
  counts,
  testIdPrefix,
  className = "p-1.5 border-b border-border",
}: {
  filters: ClassFilters;
  onChange: (f: ClassFilters) => void;
  options: Record<string, string[]>;
  counts?: Record<string, Record<string, number>>;
  testIdPrefix: string;
  className?: string;
}) {
  // Levels that only repeat another level (Bloomberg BICS fills six fields from
  // four levels) are hidden unless a filter on them is active. A level with a
  // single value still shows, so every picker offers the same levels.
  const tax = useClassTaxonomy();
  const shown = CLASSIFICATION_FIELDS
    .filter((f) => (options[f.key]?.length ?? 0) > 0 && (tax.isVisible(f.key) || (filters[f.key]?.size ?? 0) > 0))
    .map((f) => ({ ...f, label: tax.label(f.key) }));
  if (shown.length === 0) return null;
  const anyActive = Object.values(filters).some((s) => s.size > 0);
  return (
    <div className={`flex flex-wrap items-center gap-1 ${className}`}>
      {shown.map((f) => (
        <FilterDropdown
          key={f.key}
          label={f.label}
          options={options[f.key] || []}
          counts={counts?.[f.key]}
          selected={filters[f.key] || new Set()}
          onChange={(next) => onChange({ ...filters, [f.key]: next })}
          testId={`${testIdPrefix}-filter-${f.key}`}
        />
      ))}
      {anyActive && (
        <Hinted id="shared-clf-row-clear">
        <button
          onClick={() => onChange(emptyClassFilters())}
          className="flex items-center gap-1 px-2 py-0.5 rounded text-[11px] text-muted-foreground hover:text-destructive"
          data-testid={`${testIdPrefix}-filter-clear`}
        >
          <X className="w-2.5 h-2.5" />
          Clear
        </button>
        </Hinted>
      )}
    </div>
  );
}

// ---- Manual ticker add component ----
function ManualTickerAdd({
  tickerMeta,
  manualTickers,
  onAdd,
  onRemove,
  allowUnknown = false,
}: {
  tickerMeta: { ticker: string; name: string }[];
  manualTickers: Set<string>;
  onAdd: (t: string) => void;
  onRemove: (t: string) => void;
  /** Accept symbols absent from the workbook list (off-universe Yahoo names). */
  allowUnknown?: boolean;
}) {
  const [input, setInput] = useState("");
  const [showSuggestions, setShowSuggestions] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setShowSuggestions(false);
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const suggestions = useMemo(() => {
    if (!input || input.length < 1) return [];
    const q = input.toLowerCase();
    // Match on ticker symbol OR company name. Prefix matches rank above
    // substring matches so typing a ticker still surfaces it first.
    const scored = tickerMeta
      .filter((t) => !manualTickers.has(t.ticker))
      .map((t) => {
        const tk = t.ticker.toLowerCase();
        const nm = (t.name || "").toLowerCase();
        let score = -1;
        if (tk.startsWith(q)) score = 0;
        else if (nm.startsWith(q)) score = 1;
        else if (tk.includes(q)) score = 2;
        else if (nm.includes(q)) score = 3;
        return { t, score };
      })
      .filter((s) => s.score >= 0)
      .sort((a, b) => a.score - b.score || a.t.ticker.localeCompare(b.t.ticker))
      .slice(0, 8);
    return scored.map((s) => s.t);
  }, [input, tickerMeta, manualTickers]);

  const addTicker = (t: string) => {
    onAdd(t);
    setInput("");
    setShowSuggestions(false);
  };

  // A plausible raw Yahoo symbol (AAPL, BRK-B, ^GSPC, EURUSD=X) for allowUnknown.
  const rawSymbol = allowUnknown && /^[A-Za-z0-9.^=-]{1,12}$/.test(input.trim())
    ? input.trim().toUpperCase()
    : null;

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && input) {
      const q = input.toLowerCase();
      // Exact ticker/name match wins; otherwise fall back to the top suggestion.
      const exact = tickerMeta.find(
        (t) => t.ticker.toLowerCase() === q || (t.name || "").toLowerCase() === q,
      );
      const pick = exact ?? suggestions[0];
      if (pick) addTicker(pick.ticker);
      else if (rawSymbol) addTicker(rawSymbol);
    }
  };

  return (
    <div ref={ref} className="flex items-center gap-1">
      <div className="relative">
        <Plus className="absolute left-1.5 top-1/2 -translate-y-1/2 w-3 h-3 text-muted-foreground" />
        <Hinted id="shared-clf-manual-add">
        <input
          className="h-6 pl-6 pr-2 w-40 text-[11px] bg-background border border-border rounded focus:outline-none focus:ring-1 focus:ring-primary"
          placeholder="Add ticker or name"
          value={input}
          onChange={(e) => { setInput(e.target.value); setShowSuggestions(true); }}
          onFocus={() => setShowSuggestions(true)}
          onKeyDown={handleKeyDown}
          data-testid="manual-ticker-input"
        />
        </Hinted>
        {showSuggestions && (suggestions.length > 0 || rawSymbol) && (
          <div className="absolute z-50 mt-1 w-56 max-h-48 overflow-auto rounded-md border border-border bg-popover shadow-lg p-1">
            {suggestions.map((s) => (
              <button
                key={s.ticker}
                className="flex items-center gap-2 w-full px-2 py-0.5 text-xs text-left hover:bg-accent rounded"
                onClick={() => addTicker(s.ticker)}
              >
                <span className="font-mono flex-shrink-0">{s.ticker}</span>
                <span className="truncate text-muted-foreground">{s.name}</span>
              </button>
            ))}
            {rawSymbol && !suggestions.some((s) => s.ticker === rawSymbol) && !manualTickers.has(rawSymbol) && (
              <Hinted id="shared-clf-manual-add-unknown" side="right">
              <button
                className="flex items-center gap-2 w-full px-2 py-0.5 text-xs text-left hover:bg-accent rounded"
                onClick={() => addTicker(rawSymbol)}
                data-testid="manual-ticker-add-unknown"
              >
                <span className="font-mono flex-shrink-0">{rawSymbol}</span>
                <span className="truncate text-muted-foreground">add off-universe (Yahoo)</span>
              </button>
              </Hinted>
            )}
          </div>
        )}
      </div>
      {/* Show manual ticker chips */}
      {[...manualTickers].map((t) => (
        <span
          key={t}
          className="flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-primary/10 text-primary text-[11px] font-mono"
        >
          {t}
          <Hinted id="shared-clf-manual-remove" hint={{ ...SHARED_PICKER_HINTS["shared-clf-manual-remove"], read: `Removes ${t}.` }}>
          <button
            className="hover:text-destructive"
            onClick={() => onRemove(t)}
          >
            <X className="w-2.5 h-2.5" />
          </button>
          </Hinted>
        </span>
      ))}
    </div>
  );
}

// ---- Main exported component ----
export interface ClassificationFiltersProps {
  /** Current filter state */
  filters: ClassFilters;
  onFiltersChange: (f: ClassFilters) => void;
  /** Text search */
  search: string;
  onSearchChange: (s: string) => void;
  /** Manually added tickers */
  manualTickers: Set<string>;
  onManualTickersChange: (s: Set<string>) => void;
  /** Counts for display */
  filteredCount: number;
  totalCount: number;
  /** Optional: extra controls to render after filters (e.g. CSV export button) */
  children?: React.ReactNode;
  /** Data test ID prefix */
  testIdPrefix?: string;
  /** Optional ticker pool to filter against instead of the default workbook universe */
  tickerPoolOverride?: any[];
  /** Optional extra filter controls rendered right after the classification
   *  dropdowns (e.g. Country / Exchange geo filters). */
  extraFilters?: React.ReactNode;
  /** Let the manual add accept symbols absent from the workbook list
   *  (off-universe Yahoo names like AAPL). The page must handle them itself. */
  allowUnknownTickers?: boolean;
}

export default function ClassificationFilters({
  filters,
  onFiltersChange,
  search,
  onSearchChange,
  manualTickers,
  onManualTickersChange,
  filteredCount,
  totalCount,
  children,
  testIdPrefix = "clf",
  tickerPoolOverride,
  extraFilters,
  allowUnknownTickers = false,
}: ClassificationFiltersProps) {
  // Fetch ticker metadata for filter options
  const { data: tickersMeta } = useQuery({
    queryKey: ["/clf-tickers"],
    queryFn: getTickers,
  });

  // tickerPoolOverride swaps the pool the dropdown options + manual-add
  // suggestions derive from (e.g. the ~9.4k global universe instead of the
  // workbook when a page's Universe Source toggle is on "Global").
  const optionPool = tickerPoolOverride ?? tickersMeta;

  // Compute unique options per classification field
  const filterOptions = useMemo(() => {
    if (!optionPool) return {} as Record<ClassKey, string[]>;
    const opts: Record<string, Set<string>> = {};
    for (const { key } of CLASSIFICATION_FIELDS) opts[key] = new Set();
    for (const t of optionPool) {
      for (const { key } of CLASSIFICATION_FIELDS) {
        const val = (t as any)[key];
        if (val) opts[key].add(val);
      }
    }
    const result: Record<string, string[]> = {};
    for (const { key } of CLASSIFICATION_FIELDS) {
      result[key] = [...opts[key]].sort();
    }
    return result as Record<ClassKey, string[]>;
  }, [optionPool]);

  const tickerMetaList = useMemo(
    () => (optionPool || []).map((t: any) => ({ ticker: t.ticker, name: t.name })),
    [optionPool]
  );

  // Levels this pool actually distinguishes (4 for Bloomberg BICS, 6 for the
  // FactSet global universe); a level with an active filter always shows.
  const tax = useMemo(() => computeClassTaxonomy((optionPool || []) as any[]), [optionPool]);
  const shownFields = CLASSIFICATION_FIELDS.filter((f) => tax.isVisible(f.key) || (filters[f.key]?.size ?? 0) > 0);

  const updateFilter = useCallback(
    (key: ClassKey, next: Set<string>) => {
      onFiltersChange({ ...filters, [key]: next });
    },
    [filters, onFiltersChange]
  );

  const hasActiveFilters =
    Object.values(filters).some((s) => s.size > 0) ||
    search !== "" ||
    manualTickers.size > 0;

  const clearAll = useCallback(() => {
    onFiltersChange(emptyClassFilters());
    onSearchChange("");
    onManualTickersChange(new Set());
  }, [onFiltersChange, onSearchChange, onManualTickersChange]);

  return (
    <div className="flex items-center gap-1.5 flex-wrap">
      {/* Classification dropdowns */}
      {shownFields.map(({ key }) => (
        <FilterDropdown
          key={key}
          label={tax.label(key)}
          options={filterOptions[key] || []}
          selected={filters[key]}
          onChange={(next) => updateFilter(key, next)}
          testId={`${testIdPrefix}-filter-${key}`}
        />
      ))}

      {/* Extra filter controls (e.g. Country / Exchange) */}
      {extraFilters}

      <div className="h-4 w-px bg-border mx-0.5" />

      {/* Text search */}
      <div className="relative">
        <Search className="absolute left-2 top-1/2 -translate-y-1/2 w-3 h-3 text-muted-foreground" />
        <Hinted id="shared-clf-search">
        <input
          className="h-6 pl-7 pr-2 w-44 text-[11px] bg-background border border-border rounded focus:outline-none focus:ring-1 focus:ring-primary"
          placeholder="Search ticker or name..."
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          data-testid={`${testIdPrefix}-search`}
        />
        </Hinted>
      </div>

      {/* Manual ticker add */}
      <ManualTickerAdd
        tickerMeta={tickerMetaList}
        allowUnknown={allowUnknownTickers}
        manualTickers={manualTickers}
        onAdd={(t) => {
          const next = new Set(manualTickers);
          next.add(t);
          onManualTickersChange(next);
        }}
        onRemove={(t) => {
          const next = new Set(manualTickers);
          next.delete(t);
          onManualTickersChange(next);
        }}
      />

      <div className="h-4 w-px bg-border mx-0.5" />

      {/* Count + clear */}
      <span className="text-[11px] text-muted-foreground whitespace-nowrap">
        {filteredCount} / {totalCount}
      </span>
      {hasActiveFilters && (
        <Hinted id="shared-clf-clear">
        <Button
          variant="ghost"
          size="sm"
          className="h-5 px-1.5 text-[11px]"
          onClick={clearAll}
          data-testid={`${testIdPrefix}-clear`}
        >
          <X className="w-3 h-3 mr-0.5" />
          Clear
        </Button>
        </Hinted>
      )}

      {/* Extra controls (e.g. export buttons) */}
      {children}
    </div>
  );
}
