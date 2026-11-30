// Pick one name from the whole Global Universe inside a ticker popover. The file
// loads only when opened, and the list is windowed: cmdk can't hold 9,414 rows.
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Globe, Search } from "lucide-react";
import { FilterDropdown } from "@/components/ClassificationFilters";
import { Hinted } from "@/components/Hinted";
import { VirtualRows } from "@/components/VirtualRows";
import { Input } from "@/components/ui/input";
import { basketSymbolOf } from "@/lib/basketMembers";
import { levelOptions, type ScopeRow } from "@/lib/groupScope";
import { useGroupScope } from "@/lib/useGroupScope";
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
          String(r.name ?? "").toUpperCase().includes(q))
      : base;
    return [...hits].sort((a, b) => (b.marketCapMM ?? -1) - (a.marketCapMM ?? -1));
  }, [base, query]);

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
      {scope.error ? (
        <div className="px-3 py-2 text-xs text-rose-400">Global universe failed to load: {scope.error}</div>
      ) : rows.length === 0 ? (
        <div className="px-3 py-2 text-xs text-muted-foreground">{scope.loading ? "Loading…" : "No names match."}</div>
      ) : (
        <VirtualRows
          items={rows}
          rowHeight={ROW_H}
          height={height}
          testId={`${testIdPrefix}-global-rows`}
          renderRow={(r) => {
            const sym = basketSymbolOf(r);
            return (
              <button
                type="button"
                disabled={!sym}
                onClick={() => sym && onPick(sym, r.name ? String(r.name) : undefined)}
                className="w-full h-full flex items-center gap-2 px-3 text-xs hover:bg-accent/50 disabled:opacity-40"
                data-testid={`${testIdPrefix}-global-pick-${sym ?? r.ticker}`}
                title={r.inWorkbook ? "In the workbook: full data" : "Yahoo price and volume only, local currency"}
              >
                <span className="font-mono font-semibold whitespace-nowrap">{sym ?? String(r.fdsTicker ?? r.ticker)}</span>
                <span className="text-muted-foreground truncate flex-1 text-left">{r.name}</span>
                {!r.inWorkbook && <span className="text-[9px] text-sky-300 flex-shrink-0">price only</span>}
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
