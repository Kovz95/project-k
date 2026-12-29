// Reconstructed from recovered-bundle/UnifiedTickerPicker-D927mSvl.js on 2025-01-31

import { useState, useEffect, useRef, useMemo } from "react";
import { useTickerClassFilter, ClassFilterRow, TagPills } from "@/components/ClassificationFilters";
import { tagSearchText } from "@/lib/tickerTags";
import { GlobalPickerSwitch } from "@/components/GlobalTickerPicker";
import { useFundamentalPeriods, latestPrint } from "@/lib/fundamentalPeriods";
import { Hinted } from "@/components/Hinted";
import { SHARED_PICKER_HINTS } from "@/lib/hints/sharedPickers";
import type { Hint } from "@/lib/hints/types";
import { isFuture, searchFutures } from "@shared/futures";
import "@/lib/hints/sharedPickers"; // registers the shared picker hints wherever this mounts

// Callers usually pass full TickerMeta objects; classification fields (economy,
// sector, …) are read structurally when present to power the chip filter row.
interface TickerEntry {
  ticker: string;
  name?: string;
}

interface UnifiedTickerPickerProps {
  tickers: TickerEntry[];
  value: string;
  onChange: (ticker: string) => void;
  disabled?: boolean;
  label?: string;
  placeholder?: string;
  /** "Add" mode: after a pick, clear the box and keep the list open so the
   *  next name can be picked right away (multi-add editors). */
  clearOnSelect?: boolean;
  testId?: string;
  /** false: universe names only — no "use as Yahoo symbol" row / badge; Enter takes the
   *  exact or first match (pages whose data is workbook-only, e.g. Premium ÷ Discount). */
  allowYahoo?: boolean;
  /** Hover hint for the search box when the host's wording beats the shared one
   *  (e.g. the pair-combo "Add leg" box); default = the shared catalog entry. */
  hint?: Hint;
}

function UnifiedTickerPicker({
  tickers,
  value,
  onChange,
  disabled,
  label = "Ticker",
  placeholder = "Ticker, name or any symbol…",
  clearOnSelect = false,
  testId = "input-ticker-unified",
  allowYahoo = true,
  hint,
}: UnifiedTickerPickerProps) {
  const [inputValue, setInputValue] = useState(value || "");
  const [open, setOpen] = useState(false);
  const [highlightIndex, setHighlightIndex] = useState(0);
  // Names with uploaded fundamentals get a "Reported" marker (last print in the title).
  const fundPeriods = useFundamentalPeriods();
  // Enter only takes the highlighted row after explicit arrow navigation.
  // Otherwise the typed text wins (exact workbook symbol first, then raw
  // Yahoo symbol) — previously "DIA"+Enter selected AKR because "AcaDIA
  // Realty" happened to be the first name-substring match.
  const [navigated, setNavigated] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setInputValue(value || "");
  }, [value]);

  useEffect(() => {
    function handleMouseDown(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
        // universe-only pickers never show text that isn't a pick
        if (!allowYahoo) setInputValue(value || "");
      }
    }
    document.addEventListener("mousedown", handleMouseDown);
    return () => document.removeEventListener("mousedown", handleMouseDown);
  }, [allowYahoo, value]);

  // Same six-level classification chips as the Charts-tab ticker carousel
  // (auto-hidden when the caller's list carries no classification metadata).
  const { classFilters, setClassFilters, classOptions, filtered: classFiltered } =
    useTickerClassFilter(tickers ?? []);

  const filteredTickers = useMemo(() => {
    const query = inputValue.trim().toLowerCase();
    const safe = classFiltered.filter((t) => t && typeof t.ticker === "string");
    // Futures are in no universe: found by symbol or name here, after the workbook's names, where a symbol off it may be picked.
    const futures: TickerEntry[] = allowYahoo ? searchFutures(query).map(({ future: f }) => ({ ticker: f.symbol, name: f.name })) : [];
    return query
      ? [...safe
          .filter(
            (t) =>
              t.ticker.toLowerCase().includes(query) ||
              (t.name && t.name.toLowerCase().includes(query)) ||
              tagSearchText(t).includes(query)
          )
          .slice(0, 50), ...futures.filter((f) => !safe.some((t) => t.ticker === f.ticker))]
      : safe.slice(0, 50);
  }, [classFiltered, inputValue, allowYahoo]);

  const isInUniverse = useMemo(
    () => tickers.some((t) => (t?.ticker ?? "").toUpperCase() === (value || "").toUpperCase()),
    [tickers, value]
  );

  const selectTicker = (raw: string) => {
    const normalized = raw.trim().toUpperCase();
    if (normalized) {
      onChange(normalized);
      if (clearOnSelect) {
        setInputValue("");
        setHighlightIndex(0);
        setNavigated(false);
        inputRef.current?.focus();
      } else {
        setInputValue(normalized);
        setOpen(false);
      }
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      setOpen(true);
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setNavigated(true);
      setHighlightIndex((prev) => Math.min(prev + 1, Math.max(filteredTickers.length - 1, 0)));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setNavigated(true);
      setHighlightIndex((prev) => Math.max(prev - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const typed = inputValue.trim().toUpperCase();
      const exact = filteredTickers.find((t) => t.ticker.toUpperCase() === typed);
      if (open && navigated && filteredTickers[highlightIndex]) {
        selectTicker(filteredTickers[highlightIndex].ticker);
      } else if (exact) {
        selectTicker(exact.ticker);
      } else if (allowYahoo) {
        selectTicker(inputValue);
      } else if (filteredTickers[0]) {
        selectTicker(filteredTickers[0].ticker);
      } else {
        // universe-only and nothing matches: keep the current pick
        setInputValue(value || "");
        setOpen(false);
      }
    } else if (e.key === "Escape") {
      setOpen(false);
    }
  };

  return (
    <div ref={containerRef} className="flex flex-col gap-0.5 relative">
      {label && (
        <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
          {label}
        </label>
      )}
      <div className="flex items-center gap-1">
        <div className="relative">
          {/* Tooltip opens upward: the result list drops below the box. */}
          <Hinted id="shared-ticker-search" side="top" hint={hint ?? (allowYahoo ? undefined : SHARED_PICKER_HINTS["shared-ticker-search-universe-only"])}>
          <input
            ref={inputRef}
            type="text"
            placeholder={placeholder}
            value={inputValue}
            onChange={(e) => {
              setInputValue(e.target.value.toUpperCase());
              setOpen(true);
              setHighlightIndex(0);
              setNavigated(false);
            }}
            onFocus={() => setOpen(true)}
            onKeyDown={handleKeyDown}
            disabled={disabled}
            role="combobox"
            aria-haspopup="dialog"
            aria-expanded={open}
            data-testid={testId}
            className="text-xs font-mono bg-background border border-border rounded px-2 py-1 w-[260px] focus:outline-none focus:ring-1 focus:ring-primary"
          />
          </Hinted>
          {open && (
            <div role="dialog" aria-label="Pick a ticker" className="absolute z-50 mt-0.5 left-0 w-[440px] bg-popover border border-border rounded shadow-lg" data-testid={`${testId}-dropdown`}>
              {/* Global switch (Yahoo-capable pickers only): the whole Global Universe,
                  windowed, with its own filters + search; a pick lands here like any
                  typed symbol. Universe-only pickers (allowYahoo=false) keep the list. */}
              <GlobalPickerSwitch when={allowYahoo} workbook={tickers as any[]} onPick={(sym) => selectTicker(sym)} testIdPrefix={testId} height={280}>
              {/* Chip row sits outside the scroll container so its menus aren't clipped */}
              <ClassFilterRow
                filters={classFilters}
                onChange={setClassFilters}
                options={classOptions}
                testIdPrefix="unified-ticker"
              />
              <div className="max-h-[280px] overflow-auto">
              {filteredTickers.length === 0 ? (
                <div className="px-2 py-1.5 text-[11px] font-mono text-muted-foreground">
                  {allowYahoo ? (
                    <>
                      {"No workbook match. Press Enter to use"}{" "}
                      <span className="text-foreground font-bold">
                        {inputValue.trim().toUpperCase() || "—"}
                      </span>{" "}
                      {"as a price-only symbol."}
                    </>
                  ) : "No match."}
                </div>
              ) : (
                filteredTickers.map((entry, idx) => (
                  <button
                    key={entry.ticker}
                    type="button"
                    className={`w-full text-left px-2 py-1 text-[11px] font-mono flex items-center gap-2 ${idx === highlightIndex ? "bg-accent text-accent-foreground" : "hover:bg-accent/50"}`}
                    onMouseEnter={() => setHighlightIndex(idx)}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      selectTicker(entry.ticker);
                    }}
                  >
                    <span className="font-bold w-14 shrink-0 whitespace-nowrap">
                      {entry.ticker}
                    </span>
                    <span
                      className="text-muted-foreground truncate flex-1 min-w-0"
                      title={entry.name || ""}
                    >
                      {entry.name || ""}
                    </span>
                    <TagPills row={entry} />
                    {(() => {
                      const lp = latestPrint(fundPeriods, entry.ticker);
                      return lp ? (
                        <span className="text-[9px] font-mono px-1 rounded bg-primary/15 text-primary shrink-0" title={`Uploaded fundamentals on file — last print ${lp.full}`} data-testid={`${testId}-reported-${entry.ticker}`}>
                          Reported {lp.label}
                        </span>
                      ) : null;
                    })()}
                    <span className="text-[9px] font-mono px-1 rounded bg-blue-500/15 text-blue-700 dark:text-blue-400 shrink-0">
                      {isFuture(entry.ticker) ? "Future" : "Universe"}
                    </span>
                  </button>
                ))
              )}
              {allowYahoo && inputValue.trim() &&
                !filteredTickers.find(
                  (t) => t.ticker.toUpperCase() === inputValue.trim().toUpperCase()
                ) && (
                  <Hinted id="shared-ticker-yahoo-row" side="right">
                  <button
                    type="button"
                    className="w-full text-left px-2 py-1 text-[11px] font-mono flex items-center gap-2 border-t border-border hover:bg-accent/50"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      selectTicker(inputValue);
                    }}
                  >
                    <span className="font-bold w-14 shrink-0">
                      {inputValue.trim().toUpperCase()}
                    </span>
                    <span className="text-muted-foreground flex-1">Use as price-only symbol</span>
                    <span className="text-[9px] font-mono px-1 rounded bg-amber-500/15 text-amber-800 dark:text-amber-400 shrink-0">
                      Price only
                    </span>
                  </button>
                  </Hinted>
                )}
              </div>
              </GlobalPickerSwitch>
            </div>
          )}
        </div>
        {value && allowYahoo && (
          <Hinted id="shared-ticker-source-badge" hint={{ ...SHARED_PICKER_HINTS["shared-ticker-source-badge"], read: isInUniverse ? `${value}: from the workbook universe.` : `${value}: price only, from the alert price store.` }}>
          <span
            className={`text-[9px] font-mono px-1 py-0.5 rounded shrink-0 ${isInUniverse ? "bg-blue-500/15 text-blue-700 dark:text-blue-400" : "bg-amber-500/15 text-amber-800 dark:text-amber-400"}`}
          >
            {isInUniverse ? "Universe" : "Price only"}
          </span>
          </Hinted>
        )}
      </div>
    </div>
  );
}

export { UnifiedTickerPicker, UnifiedTickerPicker as U };
export default UnifiedTickerPicker;
