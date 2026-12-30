// Pick one name from the whole Global Universe inside a ticker popover. The file
// loads only when opened, and the list is windowed: cmdk can't hold 9,414 rows.
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ChartCandlestick, Globe, Search } from "lucide-react";
import { FilterDropdown, TagFilterDropdowns, TagPills } from "@/components/ClassificationFilters";
import { tagSearchText } from "@/lib/tickerTags";
import { Hinted } from "@/components/Hinted";
import { VirtualRows } from "@/components/VirtualRows";
import { Input } from "@/components/ui/input";
import { basketSymbolOf } from "@/lib/basketMembers";
import { levelOptions, type ScopeRow } from "@/lib/groupScope";
import { useGroupScope } from "@/lib/useGroupScope";
import { useUniverse } from "@/lib/universeContext";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { FUTURES, searchFutures } from "@shared/futures";
import "@/lib/hints/sharedPickers";

const ROW_H = 26;
const sorted = (o: Record<string, number>) => Object.keys(o).sort((a, b) => a.localeCompare(b));

function GlobalTickerList({
  workbook,
  onPick,
  testIdPrefix,
  height,
}: {
  workbook: ScopeRow[];
  /** `name` = the record's company name (callers may remember it for labels). */
  onPick: (symbol: string, name?: string) => void;
  testIdPrefix: string;
  height: number;
}) {
  const scope = useGroupScope(workbook, testIdPrefix);
  const { setSource } = scope;
  useEffect(() => { setSource("global"); }, [setSource]);
  const [query, setQuery] = useState("");
  const levels = useMemo(
    () => scope.taxonomy.keys.map((k) => ({ key: k, label: scope.taxonomy.label(k), counts: levelOptions(scope.pool, scope.selection, k) })),
    [scope.taxonomy, scope.pool, scope.selection],
  );
  // Global starts blank everywhere else (docs/global-blank-start-plan.md): members is [] until a
  // filter is picked. A picker must search every name instead, or typing finds nothing
  // ("Search 0 names" — docs/charts-compare-stocks-plan.md C1). Filters still narrow it.
  const base = scope.isBlank ? scope.pool : scope.members;
  const rows = useMemo(() => {
    const q = query.trim().toUpperCase();
    const hits = q
      ? base.filter((r) =>
          String(r.ticker).toUpperCase().includes(q) ||
          String(r.fdsTicker ?? "").toUpperCase().includes(q) ||
          String(r.name ?? "").toUpperCase().includes(q) ||
          tagSearchText(r).toUpperCase().includes(q))
      : base;
    return [...hits].sort((a, b) => (b.marketCapMM ?? -1) - (a.marketCapMM ?? -1));
  }, [base, query]);

  // Futures are in no universe file (docs/futures-plan.md): listed first when the search finds them ("gold", "CL",
  // "futures"), and all of them on the Futures button.
  const futures = useMemo(
    (): ScopeRow[] => searchFutures(query).map(({ future: f }) => ({ ticker: f.symbol, name: f.name, future: f.sector }) as unknown as ScopeRow),
    [query],
  );
  const items = useMemo(() => [...futures, ...rows], [futures, rows]);
  const onlyFutures = query.trim().toLowerCase() === "futures";

  return (
    <div data-testid={`${testIdPrefix}-global-list`}>
      <div className="flex flex-wrap gap-1 p-1.5 border-b border-border">
        {levels.map((l) => (
          <FilterDropdown
            key={l.key}
            label={l.label}
            options={sorted(l.counts)}
            counts={l.counts}
            selected={scope.filters[l.key] || new Set()}
            onChange={(next) => scope.setLevel(l.key, next)}
            testId={`${testIdPrefix}-filter-${l.key}`}
          />
        ))}
        <TagFilterDropdowns pool={scope.pool} filters={scope.filters} onChange={(k, next) => scope.setLevel(k, next)} testIdPrefix={testIdPrefix} />
        <button
          type="button"
          onClick={() => setQuery(onlyFutures ? "" : "futures")}
          aria-pressed={onlyFutures}
          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] ${onlyFutures ? "bg-primary text-primary-foreground border-primary" : "border-border text-muted-foreground hover:text-foreground"}`}
          title="List every futures contract"
          data-testid={`${testIdPrefix}-global-futures`}
        >
          <ChartCandlestick className="w-3 h-3" /> Futures ({FUTURES.length})
        </button>
      </div>
      <div className="relative p-1.5 border-b border-border">
        <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-3 h-3 text-muted-foreground" />
        <Input
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={scope.loading ? "Loading the Global Universe…" : `Search ${rows.length.toLocaleString()} names`}
          className="h-7 text-xs pl-7"
          data-testid={`${testIdPrefix}-global-search`}
        />
      </div>
      {scope.error && !futures.length ? (
        <div className="px-3 py-2 text-xs text-rose-400">Global universe failed to load: {scope.error}</div>
      ) : items.length === 0 ? (
        <div className="px-3 py-2 text-xs text-muted-foreground">{scope.loading ? "Loading…" : "No names match."}</div>
      ) : (
        <VirtualRows
          items={items}
          rowHeight={ROW_H}
          height={height}
          testId={`${testIdPrefix}-global-rows`}
          renderRow={(r) => {
            const future = (r as unknown as { future?: string }).future;
            const sym = future ? String(r.ticker) : basketSymbolOf(r);
            return (
              <button
                type="button"
                disabled={!sym}
                onClick={() => sym && onPick(sym, r.name ? String(r.name) : undefined)}
                className="w-full h-full flex items-center gap-2 px-3 text-xs hover:bg-accent/50 disabled:opacity-40"
                data-testid={`${testIdPrefix}-global-pick-${sym ?? r.ticker}`}
                title={future ? `Futures · ${future}` : r.inWorkbook ? "In the workbook: full data" : "Price only: the alert price store's price and volume, local currency"}
              >
                <span className="font-mono font-semibold whitespace-nowrap">{sym ?? String(r.fdsTicker ?? r.ticker)}</span>
                <span className="text-muted-foreground truncate flex-1 text-left">{r.name}</span>
                {future ? <span className="text-[9px] text-muted-foreground flex-shrink-0">Futures · {future}</span> : <TagPills row={r} />}
                {!future && !r.inWorkbook && <span className="text-[9px] text-sky-300 flex-shrink-0">price only</span>}
              </button>
            );
          }}
        />
      )}
    </div>
  );
}

/** Wraps a popover's workbook list with a switch to the global list. */
export function GlobalPickerSwitch({
  workbook,
  onPick,
  testIdPrefix,
  height = 260,
  when = true,
  children,
}: {
  workbook: ScopeRow[];
  onPick: (symbol: string, name?: string) => void;
  testIdPrefix: string;
  height?: number;
  /** false: no switch, just the workbook list (pickers whose data needs workbook-only
   *  series, e.g. estimates / valuation). */
  when?: boolean;
  children: ReactNode;
}) {
  const [global, setGlobal] = useState(false);
  if (!when) return <>{children}</>;
  return (
    <>
      <div className="flex items-center justify-end px-1.5 pt-1">
        <Hinted id="shared-picker-global-switch">
          <button
            type="button"
            onClick={() => setGlobal((g) => !g)}
            className={`flex items-center gap-1 px-1.5 h-5 rounded border text-[10px] font-mono ${global ? "bg-primary text-primary-foreground border-primary" : "border-border/40 text-muted-foreground hover:text-foreground"}`}
            data-testid={`${testIdPrefix}-global-switch`}
          >
            <Globe className="w-3 h-3" /> Global
          </button>
        </Hinted>
      </div>
      {global ? <GlobalTickerList workbook={workbook} onPick={onPick} testIdPrefix={testIdPrefix} height={height} /> : children}
    </>
  );
}

/** A small "Global" button beside a FREE-TYPED symbol box (Gap Analysis, Levels,
 *  Analogs benchmark, Pair Rank "Add leg"…): opens the whole Global Universe list and
 *  hands the picked symbol to `onPick`. The box keeps its own free typing (A/B pairs,
 *  comma lists, any Yahoo symbol), which is why these boxes get a button rather than
 *  being swapped for a dropdown picker. */
export function GlobalPickButton({
  onPick,
  testId,
  disabled,
  className,
  title,
}: {
  onPick: (symbol: string, name?: string) => void;
  testId: string;
  disabled?: boolean;
  /** Height / spacing to match the box beside it (default h-7). */
  className?: string;
  title?: string;
}) {
  const [open, setOpen] = useState(false);
  const { allTickers } = useUniverse();
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Hinted id="shared-global-pick-button">
        <PopoverTrigger asChild>
          <button
            type="button"
            disabled={disabled}
            aria-label={title ?? "Pick from the Global Universe"}
            className={`inline-flex items-center gap-1 px-1.5 h-7 rounded border border-border/60 text-[10px] font-mono text-muted-foreground hover:text-foreground hover:bg-accent disabled:opacity-40 flex-shrink-0 ${className ?? ""}`}
            data-testid={testId}
          >
            <Globe className="w-3 h-3" /> Global
          </button>
        </PopoverTrigger>
      </Hinted>
      <PopoverContent className="w-[460px] p-0" align="start">
        {open && (
          <GlobalTickerList
            workbook={allTickers as unknown as ScopeRow[]}
            onPick={(sym, name) => { onPick(sym.toUpperCase(), name); setOpen(false); }}
            testIdPrefix={testId}
            height={300}
          />
        )}
      </PopoverContent>
    </Popover>
  );
}
