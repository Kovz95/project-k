// Ported from stockalert/apps/ui/web/app/alerts/add/_components/AddAlertForm.tsx (the Next UI, deleted in P8 Step 5).
import * as React from "react";
import { useState, useEffect } from "react";
import { useAtom, useAtomValue, useSetAtom, useStore } from "jotai";
import { useRouter } from "@/stock-alerts/lib/nav";
import { toast } from "sonner";
import { ChevronDownIcon } from "lucide-react";
import { useCreateAlert, useCreateAlertsBulk } from "@/stock-alerts/lib/hooks/useAlerts";
import type { CreateAlertInput } from "@/stock-alerts/actions/alert-actions";
import {
  getSymbolsByFilters,
  type SymbolInfo,
} from "@/stock-alerts/actions/stock-database-actions";
import { Button } from "@/stock-alerts/components/ui/button";
import { Input } from "@/stock-alerts/components/ui/input";
import {
  Field,
  FieldContent,
  FieldLegend,
} from "@/stock-alerts/components/ui/field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/stock-alerts/components/ui/select";
import { Checkbox } from "@/stock-alerts/components/ui/checkbox";
import { Label } from "@/stock-alerts/components/ui/label";
import { OnceADayCheckbox } from "@/stock-alerts/viz/once-a-day/OnceADayCheckbox";
import { repeatWithinDayFor } from "@/stock-alerts/viz/once-a-day/once-a-day";
import { Badge } from "@/stock-alerts/components/ui/badge";
import {
  AlertTickerSection,
  parseGroupTickers,
  unorderedPairs,
} from "@/stock-alerts/app/alerts/add/_components/AlertTickerSection";
import { AlertIndustryFilters } from "@/stock-alerts/app/alerts/add/_components/AlertIndustryFilters";
import { AlertEtfFilters } from "@/stock-alerts/app/alerts/add/_components/AlertEtfFilters";
import { ConditionBuilder } from "@/stock-alerts/app/alerts/add/_components/ConditionBuilder";
import { ConditionRow } from "@/stock-alerts/app/alerts/add/_components/ConditionRow";
import { GroupedConditionsBuilder } from "@/stock-alerts/app/alerts/add/_components/GroupedConditionsBuilder";
import { PullbackPresetBuilder } from "@/stock-alerts/app/alerts/add/_components/PullbackPresetBuilder";
import {
  isPullbackAlertName,
  pullbackAlertName,
  pullbackEntries,
  pullbackPair,
  PULLBACK_PAIRS,
  type PullbackSetup,
} from "@/stock-alerts/app/alerts/add/_components/pullbackPreset";
import { SymbolListPicker } from "@/stock-alerts/components/symbol-list-picker";
import { FillFromUniverse } from "@/stock-alerts/viz/universe/alert-universe";
import {
  buildConditionsStruct,
  buildMixedTimeframeParams,
  conditionEntryToExpression,
  generateAlertNameFromConditions,
} from "@/stock-alerts/app/alerts/add/_components/types";
import type { ConditionEntry, AssetType } from "@/stock-alerts/app/alerts/add/_components/types";
import { TIMEFRAMES, EXCHANGES, COUNTRIES, COUNTRY_CODE_TO_NAME } from "@/stock-alerts/app/alerts/add/_components/constants";
import { GroupedMultiSelect } from "@/stock-alerts/components/ui/grouped-multi-select";
import { groupByRegion, regionOfCountry, regionOfExchange } from "@/stock-alerts/lib/geo-groups";
import { useFullStockMetadata } from "@/stock-alerts/lib/hooks/useStockDatabase";
import { cn } from "@/lib/utils";
import { isPhoneApp } from "@/lib/phoneApp";
import { TestSetupButton, type TestableSetup } from "@/stock-alerts/viz/test-setup";
import { ConditionHistoryInline } from "@/stock-alerts/viz/history/condition-history";
import {
  addAlertNameAtom,
  addAlertIsRatioAtom,
  addAlertTickerAtom,
  addAlertStockNameAtom,
  addAlertExchangesAtom,
  addAlertCountryAtom,
  addAlertAssetTypeAtom,
  addAlertIndustryFiltersAtom,
  addAlertEtfFiltersAtom,
  addAlertTicker1Atom,
  addAlertTicker2Atom,
  addAlertStockName1Atom,
  addAlertStockName2Atom,
  addAlertConditionsAtom,
  addAlertCombinationLogicAtom,
  addAlertTimeframeAtom,
  addAlertTriggerOnChangeAtom,
  addAlertOncePerDayAtom,
  addAlertEnableMixedTimeframeAtom,
  timeframeGroupsAtom,
  interGroupLogicAtom,
  addAlertBulkModeAtom,
  addAlertBulkTickersTextAtom,
  addAlertApplyToFilteredAtom,
  addAlertFilteredSymbolCountAtom,
  addAlertBulkProgressAtom,
  addAlertPortfolioFilterIdAtom,
  addAlertRatioGroupModeAtom,
  addAlertRatioGroupTickersAtom,
} from "@/stock-alerts/lib/store/add-alert";
// The list picker (plan L4): viz's lists and the Book in place of the portfolio filter, as alert symbols.
import { useListPortfolios } from "@/stock-alerts/viz/lists/lists-api";
import { ListPicker } from "@/stock-alerts/viz/lists/ListPicker";
import { ValuationOfferProvider, useNameValuationOffer } from "@/stock-alerts/viz/valuation/valuation-offer";

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** "1d" → "1d (Daily)". */
function tfLabel(tf: string): string {
  return TIMEFRAMES.find((t) => t.value === tf)?.label ?? tf;
}

function parseBulkTickers(text: string): { ticker: string; stockName: string }[] {
  const lines = text
    .split(/[\n,]+/)
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);
  const seen = new Set<string>();
  return lines
    .filter((t) => {
      if (seen.has(t)) return false;
      seen.add(t);
      return true;
    })
    .map((ticker) => ({ ticker, stockName: ticker }));
}

/** Base ticker with any exchange suffix (after the first "-") stripped. */
function baseTicker(ticker: string): string {
  const t = ticker.toUpperCase();
  const dash = t.indexOf("-");
  return dash === -1 ? t : t.slice(0, dash);
}

/**
 * Keep only symbols that belong to the selected portfolio. Matching is tolerant
 * of exchange suffixes (exact, base, or base + "-US"), mirroring the alert
 * service's ticker↔stock_metadata join — an exact-only match silently dropped
 * holdings like "CBRE" when metadata stored "CBRE-US" (or vice versa).
 */
function filterSymbolsByPortfolio(
  symbols: SymbolInfo[],
  portfolioTickers: string[] | undefined
) {
  if (!portfolioTickers || portfolioTickers.length === 0) {
    return portfolioTickers ? [] : symbols;
  }

  // Resolve each holding to AT MOST ONE metadata symbol. A holding whose base
  // ticker has several exchange variants in metadata (e.g. both "CBRE" and
  // "CBRE-US") must still count as one stock / one alert — otherwise 69 holdings
  // inflate to 71 matches and create duplicate alerts.
  const byUpper = new Map<string, SymbolInfo>();
  const byBase = new Map<string, SymbolInfo>();
  for (const symbol of symbols) {
    const upper = symbol.symbol.toUpperCase();
    if (!byUpper.has(upper)) byUpper.set(upper, symbol);
    const base = baseTicker(symbol.symbol);
    if (!byBase.has(base)) byBase.set(base, symbol);
  }

  const seen = new Set<string>();
  const out: SymbolInfo[] = [];
  for (const ticker of portfolioTickers) {
    const base = baseTicker(ticker);
    const match =
      byUpper.get(ticker.toUpperCase()) ??
      byUpper.get(`${base}-US`) ??
      byBase.get(base);
    if (match && !seen.has(match.symbol)) {
      seen.add(match.symbol);
      out.push(match);
    }
  }
  return out;
}

// ─── CollapsibleSection ───────────────────────────────────────────────────────

function CollapsibleSection({
  title,
  badge,
  children,
  defaultOpen = false,
}: {
  title: string;
  badge?: string;
  children: React.ReactNode;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="rounded-lg border overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="flex w-full items-center justify-between px-3 py-2 text-sm font-medium hover:bg-muted/50 transition-colors"
      >
        <span>{title}</span>
        <div className="flex items-center gap-2">
          {badge && (
            <Badge variant="secondary" className="text-xs">
              {badge}
            </Badge>
          )}
          <ChevronDownIcon
            className={cn("size-4 transition-transform", open && "rotate-180")}
          />
        </div>
      </button>
      {open && <div className="px-3 pb-3 pt-2 space-y-3">{children}</div>}
    </div>
  );
}

// ─── useActiveFilterCount ─────────────────────────────────────────────────────

function useActiveFilterCount() {
  const industryFilters = useAtomValue(addAlertIndustryFiltersAtom);
  const etfFilters = useAtomValue(addAlertEtfFiltersAtom);
  const industryActive = Object.values(industryFilters).some(
    (arr) => (arr as string[]).length > 0
  );
  const etfActive = Object.values(etfFilters).some(
    (arr) => (arr as string[]).length > 0
  );
  return (industryActive ? 1 : 0) + (etfActive ? 1 : 0);
}

// ─── BulkProgressDisplay ─────────────────────────────────────────────────────

function BulkProgressDisplay() {
  const bulkProgress = useAtomValue(addAlertBulkProgressAtom);
  if (!bulkProgress) return null;
  return (
    <div className="rounded-lg border p-3">
      <div className="flex items-center gap-2">
        <span className="text-sm font-medium">
          {bulkProgress.creating ? "Creating alerts..." : "Bulk creation complete"}
        </span>
        {bulkProgress.creating && (
          <Badge variant="secondary">Processing {bulkProgress.total}</Badge>
        )}
      </div>
      {!bulkProgress.creating && (
        <div className="mt-2 flex flex-wrap gap-2">
          {bulkProgress.created > 0 && (
            <Badge variant="default">{bulkProgress.created} created</Badge>
          )}
          {bulkProgress.skipped > 0 && (
            <Badge variant="secondary">{bulkProgress.skipped} skipped</Badge>
          )}
          {bulkProgress.failed > 0 && (
            <Badge variant="destructive">{bulkProgress.failed} failed</Badge>
          )}
        </div>
      )}
    </div>
  );
}

// ─── CompactSettings ─────────────────────────────────────────────────────────

function CompactSettings() {
  const name = useAtomValue(addAlertNameAtom);
  const setName = useSetAtom(addAlertNameAtom);
  const timeframe = useAtomValue(addAlertTimeframeAtom);
  const setTimeframe = useSetAtom(addAlertTimeframeAtom);
  const [triggerOnChange, setTriggerOnChange] = useAtom(addAlertTriggerOnChangeAtom);
  const [oncePerDay, setOncePerDay] = useAtom(addAlertOncePerDayAtom);
  const exchanges = useAtomValue(addAlertExchangesAtom);
  const setExchanges = useSetAtom(addAlertExchangesAtom);
  const country = useAtomValue(addAlertCountryAtom);
  const setCountry = useSetAtom(addAlertCountryAtom);
  const assetType = useAtomValue(addAlertAssetTypeAtom);
  const setAssetType = useSetAtom(addAlertAssetTypeAtom);
  const industryFilters = useAtomValue(addAlertIndustryFiltersAtom);
  const etfFilters = useAtomValue(addAlertEtfFiltersAtom);
  const portfolioFilterId = useAtomValue(addAlertPortfolioFilterIdAtom);
  const setFilteredSymbolCount = useSetAtom(addAlertFilteredSymbolCountAtom);
  const conditions = useAtomValue(addAlertConditionsAtom);
  const combinationLogic = useAtomValue(addAlertCombinationLogicAtom);
  const { data: portfolios } = useListPortfolios();

  const [symbolCount, setSymbolCount] = useState<number | null>(null);
  const [isCountingSymbols, setIsCountingSymbols] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const fetchCount = async () => {
      setIsCountingSymbols(true);
      try {
        const result = await getSymbolsByFilters({
          exchanges,
          country,
          assetType,
          industry: industryFilters,
          etf:
            assetType !== "Stocks"
              ? {
                  etfIssuers: etfFilters.etfIssuers,
                  assetClasses: etfFilters.assetClasses,
                  etfFocuses: etfFilters.etfFocuses,
                  etfNiches: etfFilters.etfNiches,
                }
              : undefined,
        });
        if (!cancelled) {
          if (result.error) {
            setSymbolCount(0);
            setFilteredSymbolCount(0);
            return;
          }

          const selectedPortfolio = (portfolios ?? []).find(
            (portfolio) => portfolio.portfolioId === portfolioFilterId
          );
          // A picked list that isn't there (still loading, or deleted) is nobody, never everybody.
          const filteredSymbols = filterSymbolsByPortfolio(
            result.symbols,
            portfolioFilterId ? selectedPortfolio?.tickers ?? [] : undefined
          );

          setSymbolCount(filteredSymbols.length);
          setFilteredSymbolCount(filteredSymbols.length);
        }
      } catch {
        if (!cancelled) {
          setSymbolCount(0);
          setFilteredSymbolCount(0);
        }
      } finally {
        if (!cancelled) setIsCountingSymbols(false);
      }
    };
    fetchCount();
    return () => {
      cancelled = true;
    };
  }, [
    assetType,
    country,
    etfFilters,
    exchanges,
    industryFilters,
    portfolioFilterId,
    portfolios,
    setFilteredSymbolCount,
  ]);

  const namePreview =
    !name.trim() && conditions.length > 0
      ? generateAlertNameFromConditions(conditions, combinationLogic)
      : "";

  // Exchange / country menus: grouped by region, options from the loaded
  // universe (falling back to the static list until metadata arrives).
  const { data: stockMetadata } = useFullStockMetadata();
  const exchangeGroups = React.useMemo(() => {
    const counts = new Map<string, number>();
    for (const r of stockMetadata ?? []) if (r.exchange) counts.set(r.exchange, (counts.get(r.exchange) ?? 0) + 1);
    const values = counts.size > 0 ? [...counts.keys()] : EXCHANGES.filter((e) => e !== "All");
    return groupByRegion(values, regionOfExchange, counts.size > 0 ? counts : undefined);
  }, [stockMetadata]);
  const countryGroups = React.useMemo(() => {
    const byName = new Map<string, number>();
    for (const r of stockMetadata ?? []) if (r.country) byName.set(r.country.toUpperCase(), (byName.get(r.country.toUpperCase()) ?? 0) + 1);
    const codes = COUNTRIES.filter((c) => c !== "All");
    const counts = new Map<string, number>();
    for (const code of codes) {
      const n = byName.get((COUNTRY_CODE_TO_NAME[code] ?? "").toUpperCase()) ?? byName.get(code);
      if (n) counts.set(code, n);
    }
    return groupByRegion(codes, regionOfCountry, counts.size > 0 ? counts : undefined, (code) => COUNTRY_CODE_TO_NAME[code] ?? code);
  }, [stockMetadata]);

  return (
    <CollapsibleSection title="Settings" defaultOpen>
      {/* Alert name */}
      <div className="space-y-1">
        <label className="text-xs font-medium text-muted-foreground">
          Alert name
        </label>
        <Input
          placeholder="e.g. AAPL Price Alert"
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="h-8 text-sm"
        />
        {namePreview && (
          <p className="text-xs text-muted-foreground truncate">
            Auto: {namePreview}
          </p>
        )}
      </div>

      {/* Timeframe */}
      <div className="space-y-1">
        <label className="text-xs font-medium text-muted-foreground">
          Timeframe
        </label>
        <Select value={timeframe} onValueChange={setTimeframe}>
          <SelectTrigger className="h-8 w-full text-sm">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {TIMEFRAMES.map((tf) => (
              <SelectItem key={tf.value} value={tf.value}>
                {tf.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {/* Alert once per setup (alerts.trigger_on_change) */}
      <div className="flex items-start gap-2">
        <Checkbox
          id="trigger-on-change"
          checked={triggerOnChange}
          onCheckedChange={(c) => setTriggerOnChange(!!c)}
          className="mt-0.5"
        />
        <div className="space-y-0.5">
          <Label htmlFor="trigger-on-change" className="text-sm">
            Alert once per setup
          </Label>
          <p className="text-xs text-muted-foreground">
            Ping only on the bar the conditions first become true, not again on
            every bar they stay true.
          </p>
        </div>
      </div>

      {/* At most once a day (alerts.repeat_within_day): an hourly alert's choice */}
      <OnceADayCheckbox timeframe={timeframe} checked={oncePerDay} onChange={setOncePerDay} labelClassName="text-sm" />

      {/* Exchanges — grouped by region; options from the live universe, with
          the static list as a fallback while metadata loads. */}
      <div className="space-y-1">
        <label className="text-xs font-medium text-muted-foreground">
          Exchange(s)
        </label>
        <GroupedMultiSelect
          label="Exchange"
          groups={exchangeGroups}
          selected={exchanges.filter((e) => e !== "All")}
          onChange={setExchanges}
          chips
          placeholder="All exchanges"
        />
      </div>

      {/* Country — single pick, grouped by region; stores the 2-letter code. */}
      <div className="space-y-1">
        <label className="text-xs font-medium text-muted-foreground">
          Country
        </label>
        <GroupedMultiSelect
          label="Country"
          groups={countryGroups}
          selected={country === "All" ? [] : [country]}
          onChange={(v) => setCountry(v[0] ?? "All")}
          single
          placeholder="All countries"
          labelOf={(code) => `${COUNTRY_CODE_TO_NAME[code] ?? code} (${code})`}
          className="w-full"
        />
      </div>

      {/* Asset type */}
      <div className="space-y-1">
        <label className="text-xs font-medium text-muted-foreground">
          Asset type
        </label>
        <Select
          value={assetType}
          onValueChange={(v) => setAssetType(v as AssetType)}
        >
          <SelectTrigger className="h-8 w-full text-sm">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="All">All</SelectItem>
            <SelectItem value="Stocks">Stocks</SelectItem>
            <SelectItem value="ETFs">ETFs</SelectItem>
            <SelectItem value="Futures">Futures</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {/* Symbol count */}
      {symbolCount !== null && (
        <div className="flex items-center gap-2">
          <span className="text-xs text-muted-foreground">Symbols:</span>
          {isCountingSymbols ? (
            <Badge variant="secondary" className="text-xs">
              Loading...
            </Badge>
          ) : (
            <Badge variant="default" className="font-mono text-xs">
              {symbolCount.toLocaleString()}
            </Badge>
          )}
        </div>
      )}
    </CollapsibleSection>
  );
}

// ─── TickerControls ───────────────────────────────────────────────────────────

function TickerControls() {
  const isRatio = useAtomValue(addAlertIsRatioAtom);
  const applyToFiltered = useAtomValue(addAlertApplyToFilteredAtom);
  const setApplyToFiltered = useSetAtom(addAlertApplyToFilteredAtom);
  const bulkMode = useAtomValue(addAlertBulkModeAtom);
  const setBulkMode = useSetAtom(addAlertBulkModeAtom);
  const bulkTickersText = useAtomValue(addAlertBulkTickersTextAtom);
  const setBulkTickersText = useSetAtom(addAlertBulkTickersTextAtom);
  const filteredSymbolCount = useAtomValue(addAlertFilteredSymbolCountAtom);
  const portfolioFilterId = useAtomValue(addAlertPortfolioFilterIdAtom);
  const setPortfolioFilterId = useSetAtom(addAlertPortfolioFilterIdAtom);
  const { data: portfolios, isLoading: portfoliosLoading } = useListPortfolios();

  const portfolioList = portfolios ?? [];
  const selectedPortfolio = portfolioList.find(
    (portfolio) => portfolio.portfolioId === portfolioFilterId
  );

  return (
    <CollapsibleSection title="Ticker Selection" defaultOpen>
      <AlertTickerSection />

      {!isRatio && (
        <div className="space-y-3">
          <Field>
            <FieldLegend>Filter tickers by list</FieldLegend>
            <FieldContent>
              <ListPicker
                value={portfolioFilterId}
                onPick={setPortfolioFilterId}
                lists={portfolioList}
                loading={portfoliosLoading}
                allLabel="All tickers"
                testId="add-alert-list"
                triggerClassName="h-9 w-full text-sm"
              />
              {selectedPortfolio ? (
                <p className="mt-1 text-xs text-muted-foreground">
                  Ticker suggestions are limited to the {selectedPortfolio.tickers.length} name(s)
                  in {selectedPortfolio.name} that the alert app lists
                  {selectedPortfolio.missing.length > 0 && ` (${selectedPortfolio.missing.length} without a listing left out)`}.
                  To create an alert for <strong>every</strong> name in the list, tick the box below.
                </p>
              ) : (
                <p className="mt-1 text-xs text-muted-foreground">
                  Optional. Pick a list to narrow ticker suggestions — and to create alerts
                  for every name in it at once via the box below.
                </p>
              )}
            </FieldContent>
          </Field>

          <Field>
            <div className="flex items-center gap-2">
              <Checkbox
                id="apply-to-filtered"
                checked={applyToFiltered}
                onCheckedChange={(c) => {
                  setApplyToFiltered(!!c);
                  if (c) setBulkMode(false);
                }}
                disabled={filteredSymbolCount === 0}
              />
              <Label
                htmlFor="apply-to-filtered"
                className="text-sm leading-tight"
              >
                {selectedPortfolio
                  ? `Create one alert for every name in the list (${filteredSymbolCount.toLocaleString()} in ${selectedPortfolio.name})`
                  : `Create one alert for each of the ${filteredSymbolCount.toLocaleString()} filtered symbol(s)`}
              </Label>
            </div>
            {applyToFiltered && filteredSymbolCount > 100 && (
              <p className="mt-1 text-xs text-muted-foreground">
                Creating {filteredSymbolCount.toLocaleString()} alerts may take
                some time.
              </p>
            )}
            {applyToFiltered && filteredSymbolCount > 500 && (
              <p className="mt-1 text-xs text-destructive">
                WARNING: {filteredSymbolCount.toLocaleString()} alerts may fail.
                Use more specific filters.
              </p>
            )}
          </Field>

          {!applyToFiltered && (
            <Field>
              <div className="flex items-center gap-2">
                <Checkbox
                  id="bulk-mode"
                  checked={bulkMode}
                  onCheckedChange={(c) => setBulkMode(!!c)}
                />
                <Label htmlFor="bulk-mode" className="text-sm leading-tight">
                  Multiple tickers, or the Book, a basket or a tag (same conditions)
                </Label>
              </div>
              {bulkMode && (
                <FieldContent className="mt-2">
                  <FillFromUniverse onFill={(symbols) => setBulkTickersText(symbols.join(", "))} testId="bulk-fill" />
                  <SymbolListPicker
                    value={bulkTickersText}
                    onChange={setBulkTickersText}
                    countLabel="→ one alert each"
                  />
                </FieldContent>
              )}
            </Field>
          )}
        </div>
      )}
    </CollapsibleSection>
  );
}

// ─── FiltersSection ───────────────────────────────────────────────────────────

function FiltersSection() {
  const assetType = useAtomValue(addAlertAssetTypeAtom);
  const activeCount = useActiveFilterCount();

  return (
    <CollapsibleSection
      title="Filters"
      badge={activeCount > 0 ? `${activeCount} active` : undefined}
    >
      {(assetType === "All" || assetType === "Stocks") && (
        <AlertIndustryFilters />
      )}
      {(assetType === "All" || assetType === "ETFs") && <AlertEtfFilters />}
    </CollapsibleSection>
  );
}

// ─── AdvancedTimeframeSection ─────────────────────────────────────────────────

function AdvancedTimeframeSection() {
  const enableMixedTimeframe = useAtomValue(addAlertEnableMixedTimeframeAtom);
  const setEnableMixedTimeframe = useSetAtom(addAlertEnableMixedTimeframeAtom);

  return (
    <CollapsibleSection title="Advanced Timeframe">
      <Field>
        <div className="flex items-center gap-2">
          <Checkbox
            id="mixed-timeframe"
            checked={enableMixedTimeframe}
            onCheckedChange={(c) => setEnableMixedTimeframe(!!c)}
          />
          <Label htmlFor="mixed-timeframe" className="text-sm">
            Grouped / Multi-Timeframe Conditions
          </Label>
        </div>
        {enableMixedTimeframe && (
          <p className="mt-1 text-xs text-muted-foreground">
            Build timeframe groups in the right panel — each with its own timeframe
            and AND/OR, combined across groups. Add cross-timeframe comparisons
            within any group.
          </p>
        )}
      </Field>
    </CollapsibleSection>
  );
}

// ─── RightConditionsPanel ─────────────────────────────────────────────────────

/** "Test this setup" for what the form holds now: one ticker or ratio with at least one condition. */
function TestThisSetup() {
  const ticker = useAtomValue(addAlertTickerAtom);
  const ticker1 = useAtomValue(addAlertTicker1Atom);
  const ticker2 = useAtomValue(addAlertTicker2Atom);
  const isRatio = useAtomValue(addAlertIsRatioAtom);
  const timeframe = useAtomValue(addAlertTimeframeAtom);
  const conditions = useAtomValue(addAlertConditionsAtom);
  const combinationLogic = useAtomValue(addAlertCombinationLogicAtom);
  const mixed = useAtomValue(addAlertEnableMixedTimeframeAtom);
  const groups = useAtomValue(timeframeGroupsAtom);
  const interGroupLogic = useAtomValue(interGroupLogicAtom);
  const setup = React.useMemo<TestableSetup | null>(() => {
    const expressions = (entries: ConditionEntry[]) => entries.map(conditionEntryToExpression).filter((s) => s.length > 0);
    const list = mixed
      ? groups.map((g) => ({ timeframe: g.timeframe, logic: g.combinationLogic, conditions: expressions(g.conditions) }))
      : [{ timeframe, logic: combinationLogic, conditions: expressions(conditions) }];
    const a = (isRatio ? ticker1 : ticker).trim();
    if (!a || (isRatio && !ticker2.trim()) || !list.some((g) => g.conditions.length)) return null;
    return { ticker: a, ...(isRatio ? { ticker2: ticker2.trim() } : {}), timeframe, groups: list, logic: interGroupLogic };
  }, [ticker, ticker1, ticker2, isRatio, timeframe, conditions, combinationLogic, mixed, groups, interGroupLogic]);
  return (
    <ConditionHistoryInline setup={setup}>
      <TestSetupButton setup={setup} label="Test this setup" />
    </ConditionHistoryInline>
  );
}

/** The Valuation category's series (valuation-alerts-and-lists-plan.md V3): the one ticker's workbook name's, on the
 *  alert's timeframe (a timeframe group sets its own); a ratio's, the series both legs hold (V4). A list of tickers,
 *  the filtered symbols or a ratio group get none. */
function AddAlertValuationOffer({ children }: { children: React.ReactNode }) {
  const ticker = useAtomValue(addAlertTickerAtom);
  const ticker1 = useAtomValue(addAlertTicker1Atom);
  const ticker2 = useAtomValue(addAlertTicker2Atom);
  const isRatio = useAtomValue(addAlertIsRatioAtom);
  const ratioGroup = useAtomValue(addAlertRatioGroupModeAtom);
  const bulk = useAtomValue(addAlertBulkModeAtom);
  const filtered = useAtomValue(addAlertApplyToFilteredAtom);
  const timeframe = useAtomValue(addAlertTimeframeAtom);
  const offer = useNameValuationOffer(isRatio ? ticker1 : ticker, { ratio: isRatio, ticker2, ratioGroup, many: !isRatio && (bulk || filtered), timeframe });
  return <ValuationOfferProvider offer={offer}>{children}</ValuationOfferProvider>;
}

function RightConditionsPanel() {
  return (
    <AddAlertValuationOffer>
      <RightConditionsPanelBody />
    </AddAlertValuationOffer>
  );
}

function RightConditionsPanelBody() {
  const enableMixedTimeframe = useAtomValue(addAlertEnableMixedTimeframeAtom);
  const conditions = useAtomValue(addAlertConditionsAtom);
  const setConditions = useSetAtom(addAlertConditionsAtom);
  const combinationLogic = useAtomValue(addAlertCombinationLogicAtom);
  const setCombinationLogic = useSetAtom(addAlertCombinationLogicAtom);
  const [groups, setGroups] = useAtom(timeframeGroupsAtom);
  const [interGroupLogic, setInterGroupLogic] = useAtom(interGroupLogicAtom);
  const [timeframe, setTimeframe] = useAtom(addAlertTimeframeAtom);
  const setTriggerOnChange = useSetAtom(addAlertTriggerOnChangeAtom);
  const [name, setName] = useAtom(addAlertNameAtom);
  const [mode, setMode] = useState<"standard" | "pullback">("standard");

  const handleAdd = (entry: ConditionEntry) =>
    setConditions([...conditions, entry]);
  const handleRemove = (id: string) =>
    setConditions(conditions.filter((c) => c.id !== id));

  // Applying the preset replaces any earlier preset legs (other conditions
  // stay), forces AND, moves the alert to the lower timeframe, switches on
  // alert-once and names the alert unless the user typed a name.
  const applyPullback = (setup: PullbackSetup) => {
    const pair = pullbackPair(setup.pair);
    const legs = pullbackEntries(setup);
    setConditions([...conditions.filter((c) => c.category !== "mtf_pullback"), ...legs]);
    setCombinationLogic("AND");
    setTimeframe(pair.timeframe);
    setTriggerOnChange(true);
    if (!name.trim() || isPullbackAlertName(name)) setName(pullbackAlertName(setup));
    toast.success(
      `Setup added: ${legs.length} condition${legs.length === 1 ? "" : "s"}, timeframe ${tfLabel(pair.timeframe)}, alert once on.`
    );
  };

  // The preset's legs only make sense ANDed, on the timeframe below their suffix.
  const pullbackLeg = conditions.find((c) => c.category === "mtf_pullback");
  const pullbackTimeframe = pullbackLeg
    ? PULLBACK_PAIRS.find((p) => p.higher === pullbackLeg.params.mtfHigherTimeframe)?.timeframe
    : undefined;
  const pullbackWarnings = [
    pullbackLeg && combinationLogic !== "AND"
      ? "The pullback setup needs its conditions combined with AND."
      : null,
    pullbackTimeframe && timeframe !== pullbackTimeframe
      ? `The pullback setup expects timeframe ${tfLabel(pullbackTimeframe)}; this alert is on ${tfLabel(timeframe)}.`
      : null,
  ].filter((w): w is string => w !== null);

  if (enableMixedTimeframe) {
    return (
      <div className="rounded-lg border p-4">
        <GroupedConditionsBuilder
          groups={groups}
          setGroups={setGroups}
          interGroupLogic={interGroupLogic}
          setInterGroupLogic={setInterGroupLogic}
        />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* AND/OR combination logic */}
      <div className="rounded-lg border p-3 flex items-center gap-3">
        <span className="text-sm font-medium">Combine conditions with</span>
        <Select
          value={combinationLogic}
          onValueChange={(v) => setCombinationLogic(v as "AND" | "OR")}
        >
          <SelectTrigger className="w-24 h-8 text-sm">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="AND">AND</SelectItem>
            <SelectItem value="OR">OR</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {/* Builder: a single condition (search-first) or the pullback preset */}
      <div className="flex items-center gap-2">
        <span className="text-xs text-muted-foreground">Add:</span>
        <Button
          type="button"
          size="sm"
          variant={mode === "standard" ? "secondary" : "ghost"}
          aria-pressed={mode === "standard"}
          onClick={() => setMode("standard")}
        >
          Condition
        </Button>
        <Button
          type="button"
          size="sm"
          variant={mode === "pullback" ? "secondary" : "ghost"}
          aria-pressed={mode === "pullback"}
          onClick={() => setMode("pullback")}
        >
          Pullback in trend
        </Button>
      </div>
      {mode === "standard" ? (
        <ConditionBuilder onAdd={handleAdd} />
      ) : (
        <PullbackPresetBuilder
          onApply={applyPullback}
          applyLabel="Use this setup"
          footnote="Sets the alert timeframe, combines with AND, switches on Alert once per setup and names the alert (unless you've typed a name). Re-applying replaces the previous setup's conditions. Try it in the Scanner first: hundreds of matches means the rule is too loose."
        />
      )}

      {/* Added conditions list */}
      {conditions.length > 0 && (
        <div className="rounded-lg border p-3 space-y-2">
          <p className="text-sm font-medium text-muted-foreground">
            Conditions ({conditions.length})
          </p>
          {pullbackWarnings.map((w) => (
            <p key={w} className="text-xs text-destructive">{w}</p>
          ))}
          {conditions.map((entry) => (
            <ConditionRow
              key={entry.id}
              entry={entry}
              onRemove={() => handleRemove(entry.id)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

// ─── AddAlertForm ─────────────────────────────────────────────────────────────

export function AddAlertForm() {
  const router = useRouter();
  const store = useStore();
  const { data: portfolios } = useListPortfolios();
  const createAlert = useCreateAlert();
  const createAlertsBulk = useCreateAlertsBulk();
  const setBulkProgress = useSetAtom(addAlertBulkProgressAtom);
  const bulkMode = useAtomValue(addAlertBulkModeAtom);
  const bulkTickersText = useAtomValue(addAlertBulkTickersTextAtom);

  const isPending = createAlert.isPending || createAlertsBulk.isPending;
  const enableMixedTimeframe = useAtomValue(addAlertEnableMixedTimeframeAtom);
  const tfGroups = useAtomValue(timeframeGroupsAtom);
  const mixedTimeframeInvalid =
    enableMixedTimeframe &&
    (tfGroups.length === 0 || tfGroups.some((g) => g.conditions.length === 0));

  // Keep each Server Action request comfortably under Next's default 1MB body limit.
  const BULK_CREATE_BATCH_SIZE = 300;

  const buildSharedPayload = (): Omit<
    CreateAlertInput,
    "name" | "stockName" | "ticker"
  > => {
    const conditions = store.get(addAlertConditionsAtom);
    const combinationLogic = store.get(addAlertCombinationLogicAtom);
    const timeframe = store.get(addAlertTimeframeAtom);
    const exchanges = store.get(addAlertExchangesAtom);
    const country = store.get(addAlertCountryAtom);
    const isRatio = store.get(addAlertIsRatioAtom);
    const ticker1 = store.get(addAlertTicker1Atom);
    const ticker2 = store.get(addAlertTicker2Atom);
    const enableMixedTimeframe = store.get(addAlertEnableMixedTimeframeAtom);
    const tfGroups = store.get(timeframeGroupsAtom);
    const igl = store.get(interGroupLogicAtom);

    const conditionsStruct = buildConditionsStruct(conditions, combinationLogic);
    const validExchanges = exchanges.filter((e) => e !== "All");
    const exchange = validExchanges.length > 0 ? validExchanges[0] : "";

    const base: Omit<CreateAlertInput, "name" | "stockName" | "ticker"> = {
      ticker1: isRatio ? ticker1 : "",
      ticker2: isRatio ? ticker2 : "",
      combinationLogic,
      action: "",
      timeframe,
      triggerOnChange: store.get(addAlertTriggerOnChangeAtom),
      repeatWithinDay: repeatWithinDayFor(timeframe, store.get(addAlertOncePerDayAtom)),
      exchange,
      country: country === "All" ? "" : country,
      ratio: isRatio ? "Yes" : "No",
      isRatio,
    };

    if (enableMixedTimeframe && tfGroups.length > 0) {
      base.mixedTimeframeParams = buildMixedTimeframeParams(tfGroups, igl);
    } else if (Object.keys(conditionsStruct).length > 0) {
      base.conditions =
        conditionsStruct as unknown as CreateAlertInput["conditions"];
    }

    return base;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    const isRatio = store.get(addAlertIsRatioAtom);
    const ticker = store.get(addAlertTickerAtom);
    const ticker1 = store.get(addAlertTicker1Atom);
    const ticker2 = store.get(addAlertTicker2Atom);
    const stockName = store.get(addAlertStockNameAtom);
    const stockName1 = store.get(addAlertStockName1Atom);
    const stockName2 = store.get(addAlertStockName2Atom);
    const name = store.get(addAlertNameAtom);
    const applyToFiltered = store.get(addAlertApplyToFilteredAtom);
    const bulkModeVal = store.get(addAlertBulkModeAtom);
    const bulkTickersTextVal = store.get(addAlertBulkTickersTextAtom);
    const exchanges = store.get(addAlertExchangesAtom);
    const country = store.get(addAlertCountryAtom);
    const assetType = store.get(addAlertAssetTypeAtom);
    const industryFilters = store.get(addAlertIndustryFiltersAtom);
    const etfFilters = store.get(addAlertEtfFiltersAtom);
    const portfolioFilterId = store.get(addAlertPortfolioFilterIdAtom);
    const selectedPortfolio = (portfolios ?? []).find(
      (portfolio) => portfolio.portfolioId === portfolioFilterId
    );

    const ratioGroupMode = store.get(addAlertRatioGroupModeAtom);
    const ratioGroupList = parseGroupTickers(store.get(addAlertRatioGroupTickersAtom));

    if (isRatio) {
      if (ratioGroupMode) {
        if (ratioGroupList.length < 2) {
          toast.error("Enter at least 2 tickers for a ratio group.");
          return;
        }
      } else if (!ticker1.trim() || !ticker2.trim()) {
        toast.error("Please enter both tickers for the ratio alert.");
        return;
      }
    } else {
      if (!ticker.trim() && !bulkModeVal && !applyToFiltered) {
        toast.error("Please enter a ticker symbol.");
        return;
      }
    }

    // Mixed-timeframe validation guard (client-side only).
    const enableMixedTimeframe = store.get(addAlertEnableMixedTimeframeAtom);
    const tfGroups = store.get(timeframeGroupsAtom);
    if (enableMixedTimeframe) {
      if (tfGroups.length === 0) {
        toast.error("Add at least one timeframe group.");
        return;
      }
      const emptyGroup = tfGroups.find((g) => g.conditions.length === 0);
      if (emptyGroup) {
        toast.error("Each timeframe group needs at least one condition.");
        return;
      }
    }

    // Standard (non-mixed, non-ratio) alerts must have at least one condition.
    if (!isRatio && !enableMixedTimeframe) {
      const conditions = store.get(addAlertConditionsAtom);
      const combinationLogic = store.get(addAlertCombinationLogicAtom);
      const conditionsStruct = buildConditionsStruct(conditions, combinationLogic);
      if (Object.keys(conditionsStruct).length === 0) {
        toast.error("Add at least one condition before creating the alert.");
        return;
      }
    }

    const shared = buildSharedPayload();

    if (applyToFiltered && !isRatio) {
      const result = await getSymbolsByFilters({
        exchanges,
        country,
        assetType,
        industry: industryFilters,
        etf:
          assetType !== "Stocks"
            ? {
                etfIssuers: etfFilters.etfIssuers,
                assetClasses: etfFilters.assetClasses,
                etfFocuses: etfFilters.etfFocuses,
                etfNiches: etfFilters.etfNiches,
              }
            : undefined,
      });
      const filteredSymbols = result.error
        ? []
        : filterSymbolsByPortfolio(result.symbols, portfolioFilterId ? selectedPortfolio?.tickers ?? [] : undefined);

      if (result.error || filteredSymbols.length === 0) {
        toast.error(result.error || "No symbols found matching the filters.");
        return;
      }
      const items = filteredSymbols.map((sym) => ({
        ticker: sym.symbol,
        // Avoid sending large `stockName` payloads from client -> server action.
        // Server action will fall back to `ticker` as stockName.
        name: name.trim() ? `${sym.symbol} - ${name.trim()}` : undefined,
        exchange: sym.exchange || undefined,
        country: sym.country || undefined,
      }));

      setBulkProgress({
        creating: true,
        created: 0,
        skipped: 0,
        failed: 0,
        total: items.length,
      });

      const totalItems = items.length;
      let createdTotal = 0;
      let failedTotal = 0;
      const allErrors: string[] = [];

      try {
        for (let i = 0; i < items.length; i += BULK_CREATE_BATCH_SIZE) {
          const batchItems = items.slice(i, i + BULK_CREATE_BATCH_SIZE);
          const res = await createAlertsBulk.mutateAsync({
            shared,
            items: batchItems,
          });

          createdTotal += res.created;
          failedTotal += res.failed;
          if (res.errors?.length) allErrors.push(...res.errors);

          setBulkProgress({
            creating: true,
            created: createdTotal,
            skipped: totalItems - createdTotal - failedTotal,
            failed: failedTotal,
            total: totalItems,
          });
        }

        setBulkProgress({
          creating: false,
          created: createdTotal,
          skipped: totalItems - createdTotal - failedTotal,
          failed: failedTotal,
          total: totalItems,
        });

        if (createdTotal > 0) toast.success(`Created ${createdTotal} alert(s).`);
        if (failedTotal > 0)
          toast.error(`Failed to create ${failedTotal} alert(s).`);
        if (allErrors.length > 0)
          allErrors.slice(0, 3).forEach((err) => toast.error(err));
        if (createdTotal > 0) {
          router.push("/alerts");
        }
      } catch (err) {
        setBulkProgress(null);
        toast.error(
          err instanceof Error ? err.message : "Bulk create failed."
        );
      }
      return;
    }

    if (bulkModeVal && bulkTickersTextVal.trim()) {
      const items = parseBulkTickers(bulkTickersTextVal);
      if (items.length === 0) {
        toast.error(
          "Enter at least one ticker (one per line or comma-separated)."
        );
        return;
      }
      const nameTemplate = name.trim() || undefined;

      // Keep bulk payload small; server action falls back to `ticker` as stockName.
      const bulkItems = items.map((item) => ({
        ticker: item.ticker,
        name: nameTemplate ? `${item.ticker} - ${nameTemplate}` : undefined,
      }));

      setBulkProgress({
        creating: true,
        created: 0,
        skipped: 0,
        failed: 0,
        total: bulkItems.length,
      });

      const totalItems = bulkItems.length;
      let createdTotal = 0;
      let failedTotal = 0;
      const allErrors: string[] = [];

      try {
        for (let i = 0; i < bulkItems.length; i += BULK_CREATE_BATCH_SIZE) {
          const batchItems = bulkItems.slice(i, i + BULK_CREATE_BATCH_SIZE);
          const res = await createAlertsBulk.mutateAsync({
            shared,
            items: batchItems,
          });

          createdTotal += res.created;
          failedTotal += res.failed;
          if (res.errors?.length) allErrors.push(...res.errors);

          setBulkProgress({
            creating: true,
            created: createdTotal,
            skipped: totalItems - createdTotal - failedTotal,
            failed: failedTotal,
            total: totalItems,
          });
        }

        setBulkProgress({
          creating: false,
          created: createdTotal,
          skipped: totalItems - createdTotal - failedTotal,
          failed: failedTotal,
          total: totalItems,
        });

        if (createdTotal > 0) toast.success(`Created ${createdTotal} alert(s).`);
        if (failedTotal > 0)
          toast.error(`Failed to create ${failedTotal} alert(s).`);
        if (allErrors.length > 0)
          allErrors.slice(0, 3).forEach((err) => toast.error(err));
        if (createdTotal > 0) {
          router.push("/alerts");
        }
      } catch (err) {
        setBulkProgress(null);
        toast.error(
          err instanceof Error ? err.message : "Bulk create failed."
        );
      }
      return;
    }

    if (isRatio && ratioGroupMode) {
      // Create a ratio alert for every unordered pair (a/b, never both a/b and
      // b/a) in the group, batched with progress.
      const pairs = unorderedPairs(ratioGroupList);
      setBulkProgress({
        creating: true,
        created: 0,
        skipped: 0,
        failed: 0,
        total: pairs.length,
      });
      let created = 0;
      let failed = 0;
      const CHUNK = 20;
      try {
        for (let i = 0; i < pairs.length; i += CHUNK) {
          const chunk = pairs.slice(i, i + CHUNK);
          const results = await Promise.allSettled(
            chunk.map(([a, b]) =>
              createAlert.mutateAsync({
                ...shared,
                name: name.trim() ? `${name.trim()} — ${a}/${b}` : `${a}/${b} Ratio Alert`,
                stockName: `${a}/${b}`,
                ticker: a,
                ticker1: a,
                ticker2: b,
              } as CreateAlertInput)
            )
          );
          for (const r of results) {
            if (r.status === "fulfilled" && r.value) created++;
            else failed++;
          }
          setBulkProgress({
            creating: true,
            created,
            skipped: 0,
            failed,
            total: pairs.length,
          });
        }
        setBulkProgress({
          creating: false,
          created,
          skipped: 0,
          failed,
          total: pairs.length,
        });
        if (created > 0) {
          toast.success(
            `Created ${created} ratio alert(s)${failed ? `, ${failed} failed` : ""}.`
          );
          router.push("/alerts");
        } else {
          toast.error("No ratio alerts were created.");
        }
      } catch (err) {
        setBulkProgress(null);
        toast.error(
          err instanceof Error ? err.message : "Ratio group create failed."
        );
      }
      return;
    }

    if (isRatio) {
      const alertName =
        name.trim() ||
        `${stockName1 || ticker1}/${stockName2 || ticker2} Ratio Alert`;
      const alertStockName = `${stockName1 || ticker1}/${
        stockName2 || ticker2
      }`;
      try {
        const data = await createAlert.mutateAsync({
          ...shared,
          name: alertName,
          stockName: alertStockName,
          ticker: ticker1,
          ticker1,
          ticker2,
        } as CreateAlertInput);
        if (data) {
          toast.success("Ratio alert created successfully.");
          router.push("/alerts");
        } else {
          toast.error("Failed to create alert.");
        }
      } catch (err) {
        toast.error(
          err instanceof Error ? err.message : "Failed to create alert."
        );
      }
    } else {
      const alertName =
        name.trim() ||
        (stockName.trim() ? `${stockName.trim()} Alert` : "New Alert");
      const alertStockName = stockName.trim() || ticker.trim() || "Unknown";
      try {
        const data = await createAlert.mutateAsync({
          ...shared,
          name: alertName,
          stockName: alertStockName,
          ticker: ticker.trim(),
        } as CreateAlertInput);
        if (data) {
          toast.success("Alert created successfully.");
          router.push("/alerts");
        } else {
          toast.error("Failed to create alert.");
        }
      } catch (err) {
        toast.error(
          err instanceof Error ? err.message : "Failed to create alert."
        );
      }
    }
  };

  // Always-visible submit area (below the settings on desktop; at the end on the phone).
  const submitArea = (
    <div className="shrink-0 border-t pt-2 space-y-2">
      <BulkProgressDisplay />
      {mixedTimeframeInvalid && (
        <p className="text-xs text-destructive">
          {tfGroups.length === 0
            ? "Add at least one timeframe group."
            : "Each timeframe group needs at least one condition."}
        </p>
      )}
      <Button
        type="submit"
        disabled={isPending || mixedTimeframeInvalid}
        className="w-full"
      >
        {isPending
          ? "Creating..."
          : bulkMode && bulkTickersText.trim()
            ? "Create alerts"
            : "Add alert"}
      </Button>
      <Button
        type="button"
        variant="outline"
        className="w-full"
        onClick={() => router.push("/alerts")}
      >
        Cancel
      </Button>
    </div>
  );

  // The phone app (docs/phone-app-plan.md): one column, settings, then the
  // conditions, then the submit buttons.
  if (isPhoneApp) {
    return (
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="space-y-2">
          <CompactSettings />
          <TickerControls />
          <FiltersSection />
          <AdvancedTimeframeSection />
        </div>
        <RightConditionsPanel />
        <TestThisSetup />
        {submitArea}
      </form>
    );
  }

  return (
    <form onSubmit={handleSubmit}>
      <div className="flex gap-6 items-start">
        {/* ── Left: sticky settings panel ── */}
        <div className="w-72 xl:w-80 shrink-0 sticky top-4 max-h-[calc(100vh-5rem)] flex flex-col gap-2">
          {/* Scrollable settings */}
          <div className="flex-1 overflow-y-auto min-h-0 space-y-2 pr-1">
            <CompactSettings />
            <TickerControls />
            <FiltersSection />
            <AdvancedTimeframeSection />
          </div>

          {/* Always-visible submit area */}
          {submitArea}
        </div>

        {/* ── Right: conditions panel ── */}
        <div className="flex-1 min-w-0 space-y-4">
          <div className="flex justify-end">
            <TestThisSetup />
          </div>
          <RightConditionsPanel />
        </div>
      </div>
    </form>
  );
}
