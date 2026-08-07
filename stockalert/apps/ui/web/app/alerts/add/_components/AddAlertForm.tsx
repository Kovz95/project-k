"use client";

import * as React from "react";
import { useState, useEffect } from "react";
import { useAtomValue, useSetAtom, useStore } from "jotai";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ChevronDownIcon } from "lucide-react";
import { useCreateAlert, useCreateAlertsBulk } from "@/lib/hooks/useAlerts";
import type { CreateAlertInput } from "@/actions/alert-actions";
import {
  getSymbolsByFilters,
  type SymbolInfo,
} from "@/actions/stock-database-actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Field,
  FieldContent,
  FieldLegend,
} from "@/components/ui/field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import {
  Combobox,
  ComboboxChips,
  ComboboxChip,
  ComboboxChipsInput,
  ComboboxContent,
  ComboboxList,
  ComboboxItem,
  ComboboxEmpty,
  useComboboxAnchor,
} from "@/components/ui/combobox";
import {
  AlertTickerSection,
  parseGroupTickers,
  unorderedPairs,
} from "./AlertTickerSection";
import { AlertIndustryFilters } from "./AlertIndustryFilters";
import { AlertEtfFilters } from "./AlertEtfFilters";
import { AlertPortfolioSection } from "./AlertPortfolioSection";
import { ConditionBuilder } from "./ConditionBuilder";
import { ConditionRow } from "./ConditionRow";
import {
  buildConditionsStruct,
  buildMixedTimeframeParams,
  generateAlertNameFromConditions,
  conditionEntryToExpression,
  CROSS_TF_INDICATORS,
  CROSS_TF_TIMEFRAMES,
  crossTfNeedsPeriod,
} from "./types";
import type { ConditionEntry, AssetType } from "./types";
import {
  addPairToPortfolio,
  addStocksToPortfolio,
} from "@/actions/portfolio-actions";
import { AlertTimeframeGroupsSection } from "./AlertTimeframeGroupsSection";
import { TIMEFRAMES, EXCHANGES, COUNTRIES, COUNTRY_CODE_TO_NAME } from "./constants";
import { cn } from "@/lib/utils";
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
  addAlertEnableMultiTimeframeAtom,
  addAlertEnableMixedTimeframeAtom,
  timeframeGroupsAtom,
  interGroupLogicAtom,
  addAlertBulkModeAtom,
  addAlertBulkTickersTextAtom,
  addAlertApplyToFilteredAtom,
  addAlertFilteredSymbolCountAtom,
  addAlertBulkProgressAtom,
  addAlertPortfolioIdsAtom,
  addAlertPortfolioFilterIdAtom,
  addAlertRatioGroupModeAtom,
  addAlertRatioGroupTickersAtom,
} from "@/lib/store/add-alert";
import { usePortfoliosList } from "@/lib/hooks/usePortfolios";

// ─── Helpers ──────────────────────────────────────────────────────────────────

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

  const allowed = new Set<string>();
  for (const ticker of portfolioTickers) {
    const upper = ticker.toUpperCase();
    const base = baseTicker(ticker);
    allowed.add(upper);
    allowed.add(base);
    allowed.add(`${base}-US`);
  }

  return symbols.filter((symbol) => {
    const upper = symbol.symbol.toUpperCase();
    return allowed.has(upper) || allowed.has(baseTicker(symbol.symbol));
  });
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
  const { data: portfolios } = usePortfoliosList();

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
          const filteredSymbols = filterSymbolsByPortfolio(
            result.symbols,
            selectedPortfolio?.tickers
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

  const exchangeAnchor = useComboboxAnchor();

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

      {/* Exchanges */}
      <div className="space-y-1">
        <label className="text-xs font-medium text-muted-foreground">
          Exchange(s)
        </label>
        <Combobox
          value={exchanges}
          onValueChange={(v) => {
            if (Array.isArray(v)) setExchanges(v);
            else if (v) setExchanges([v]);
            else setExchanges([]);
          }}
          items={EXCHANGES.map((ex) => ({ value: ex, label: ex }))}
          multiple
        >
          <ComboboxChips ref={exchangeAnchor} className="w-full">
            {exchanges.map((ex) => (
              <ComboboxChip key={ex}>{ex}</ComboboxChip>
            ))}
            <ComboboxChipsInput placeholder="Select exchanges..." />
          </ComboboxChips>
          <ComboboxContent anchor={exchangeAnchor.current}>
            <ComboboxList>
              {EXCHANGES.map((ex) => (
                <ComboboxItem key={ex} value={ex}>
                  {ex}
                </ComboboxItem>
              ))}
              <ComboboxEmpty>No exchanges found</ComboboxEmpty>
            </ComboboxList>
          </ComboboxContent>
        </Combobox>
      </div>

      {/* Country */}
      <div className="space-y-1">
        <label className="text-xs font-medium text-muted-foreground">
          Country
        </label>
        <Select value={country} onValueChange={setCountry}>
          <SelectTrigger className="h-8 w-full text-sm">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {COUNTRIES.map((code) => (
              <SelectItem key={code} value={code}>
                {COUNTRY_CODE_TO_NAME[code] ?? code} ({code})
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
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
  const { data: portfolios, isLoading: portfoliosLoading } = usePortfoliosList();

  const portfolioList = portfolios ?? [];
  const selectedPortfolio = portfolioList.find(
    (portfolio) => portfolio.portfolioId === portfolioFilterId
  );
  const PORTFOLIO_FILTER_ALL = "__all__";

  return (
    <CollapsibleSection title="Ticker Selection" defaultOpen>
      <AlertTickerSection />

      {!isRatio && (
        <div className="space-y-3">
          <Field>
            <FieldLegend>Filter tickers by portfolio</FieldLegend>
            <FieldContent>
              <Select
                value={portfolioFilterId || PORTFOLIO_FILTER_ALL}
                onValueChange={(value) =>
                  setPortfolioFilterId(value === PORTFOLIO_FILTER_ALL ? "" : value)
                }
              >
                <SelectTrigger className="w-full">
                  <SelectValue
                    placeholder={
                      portfoliosLoading ? "Loading portfolios..." : "Filter by portfolio"
                    }
                  />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={PORTFOLIO_FILTER_ALL}>All portfolios</SelectItem>
                  {portfolioList.map((portfolio) => (
                    <SelectItem key={portfolio.portfolioId} value={portfolio.portfolioId}>
                      {portfolio.name} ({portfolio.tickers.length})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {selectedPortfolio ? (
                <p className="mt-1 text-xs text-muted-foreground">
                  Ticker suggestions are limited to the {selectedPortfolio.tickers.length} holding(s)
                  in {selectedPortfolio.name}. To create an alert for <strong>every</strong> stock in
                  this portfolio, tick the box below.
                </p>
              ) : (
                <p className="mt-1 text-xs text-muted-foreground">
                  Optional. Pick a portfolio to narrow ticker suggestions — and to create alerts
                  for all of its stocks at once via the box below.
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
                Create one alert for each of the{" "}
                {filteredSymbolCount.toLocaleString()}{" "}
                {selectedPortfolio
                  ? `stock(s) in ${selectedPortfolio.name}`
                  : "filtered symbol(s)"}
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
                  Multiple tickers (same conditions)
                </Label>
              </div>
              {bulkMode && (
                <FieldContent className="mt-2">
                  <Textarea
                    placeholder="AAPL, MSFT, GOOGL"
                    value={bulkTickersText}
                    onChange={(e) => setBulkTickersText(e.target.value)}
                    rows={3}
                    className="font-mono text-sm"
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

// ─── Cross-timeframe comparison builder ───────────────────────────────────────

function CrossTfOperand({
  label,
  indicator,
  period,
  timeframe,
  onChange,
}: {
  label: string;
  indicator: string;
  period?: number;
  timeframe: string;
  onChange: (patch: {
    indicator?: string;
    period?: number | undefined;
    timeframe?: string;
  }) => void;
}) {
  return (
    <div className="space-y-1 rounded-md border p-2">
      <p className="text-xs font-medium">{label}</p>
      <div className="flex gap-2">
        <Select value={indicator} onValueChange={(v) => onChange({ indicator: v })}>
          <SelectTrigger className="h-8 flex-1 text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {CROSS_TF_INDICATORS.map((i) => (
              <SelectItem key={i} value={i}>{i}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        {crossTfNeedsPeriod(indicator) && (
          <Input
            type="number"
            min={1}
            className="h-8 w-20 text-xs"
            placeholder="period"
            value={period ?? ""}
            onChange={(e) =>
              onChange({ period: e.target.value ? Number(e.target.value) : undefined })
            }
          />
        )}
      </div>
      <Select value={timeframe} onValueChange={(v) => onChange({ timeframe: v })}>
        <SelectTrigger className="h-8 w-full text-xs">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {CROSS_TF_TIMEFRAMES.map((tf) => (
            <SelectItem key={tf.value} value={tf.value}>{tf.label}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function CrossTimeframeBuilder() {
  const setConditions = useSetAtom(addAlertConditionsAtom);
  const [leftInd, setLeftInd] = useState("Close");
  const [leftPeriod, setLeftPeriod] = useState<number | undefined>(undefined);
  const [leftTf, setLeftTf] = useState("primary");
  const [op, setOp] = useState(">");
  const [rightInd, setRightInd] = useState("SMA");
  const [rightPeriod, setRightPeriod] = useState<number | undefined>(50);
  const [rightTf, setRightTf] = useState("weekly");

  const params = {
    ctfLeftIndicator: leftInd,
    ctfLeftPeriod: leftPeriod,
    ctfLeftTimeframe: leftTf,
    ctfOperator: op,
    ctfRightIndicator: rightInd,
    ctfRightPeriod: rightPeriod,
    ctfRightTimeframe: rightTf,
  };
  const preview = conditionEntryToExpression({
    id: "preview",
    category: "cross_timeframe",
    type: "cross_tf_compare",
    params,
  });

  const add = () =>
    setConditions((prev) => [
      ...prev,
      {
        id: `ctf-${prev.length}-${preview}`,
        category: "cross_timeframe",
        type: "cross_tf_compare",
        params: { ...params },
      },
    ]);

  return (
    <div className="ml-5 space-y-2">
      <p className="text-xs text-muted-foreground">
        Compare two operands on different timeframes (e.g. daily price vs a weekly
        moving average). Each side&apos;s timeframe is independent; this adds a
        condition to the list.
      </p>
      <CrossTfOperand
        label="Left"
        indicator={leftInd}
        period={leftPeriod}
        timeframe={leftTf}
        onChange={(p) => {
          if (p.indicator !== undefined) setLeftInd(p.indicator);
          if ("period" in p) setLeftPeriod(p.period);
          if (p.timeframe !== undefined) setLeftTf(p.timeframe);
        }}
      />
      <Select value={op} onValueChange={setOp}>
        <SelectTrigger className="h-8 w-28 text-xs">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {[">", "<", ">=", "<=", "==", "!="].map((o) => (
            <SelectItem key={o} value={o}>{o}</SelectItem>
          ))}
        </SelectContent>
      </Select>
      <CrossTfOperand
        label="Right"
        indicator={rightInd}
        period={rightPeriod}
        timeframe={rightTf}
        onChange={(p) => {
          if (p.indicator !== undefined) setRightInd(p.indicator);
          if ("period" in p) setRightPeriod(p.period);
          if (p.timeframe !== undefined) setRightTf(p.timeframe);
        }}
      />
      <p className="bg-muted break-all rounded p-1 font-mono text-xs">{preview}</p>
      <Button type="button" size="sm" onClick={add}>
        Add comparison condition
      </Button>
    </div>
  );
}

// ─── AdvancedTimeframeSection ─────────────────────────────────────────────────

function AdvancedTimeframeSection() {
  const enableMultiTimeframe = useAtomValue(addAlertEnableMultiTimeframeAtom);
  const setEnableMultiTimeframe = useSetAtom(addAlertEnableMultiTimeframeAtom);
  const enableMixedTimeframe = useAtomValue(addAlertEnableMixedTimeframeAtom);
  const setEnableMixedTimeframe = useSetAtom(addAlertEnableMixedTimeframeAtom);

  return (
    <CollapsibleSection title="Advanced Timeframe">
      <Field>
        <div className="flex items-center gap-2">
          <Checkbox
            id="multi-timeframe"
            checked={enableMultiTimeframe}
            onCheckedChange={(c) => setEnableMultiTimeframe(!!c)}
          />
          <Label htmlFor="multi-timeframe" className="text-sm">
            Multi-Timeframe Comparison
          </Label>
        </div>
      </Field>

      {enableMultiTimeframe && <CrossTimeframeBuilder />}

      <Field>
        <div className="flex items-center gap-2">
          <Checkbox
            id="mixed-timeframe"
            checked={enableMixedTimeframe}
            onCheckedChange={(c) => setEnableMixedTimeframe(!!c)}
          />
          <Label htmlFor="mixed-timeframe" className="text-sm">
            Mixed Timeframe Conditions
          </Label>
        </div>
        {enableMixedTimeframe && (
          <p className="mt-1 text-xs text-muted-foreground">
            Define per-timeframe conditions in the right panel.
          </p>
        )}
      </Field>
    </CollapsibleSection>
  );
}

// ─── RightConditionsPanel ─────────────────────────────────────────────────────

function RightConditionsPanel() {
  const enableMixedTimeframe = useAtomValue(addAlertEnableMixedTimeframeAtom);
  const conditions = useAtomValue(addAlertConditionsAtom);
  const setConditions = useSetAtom(addAlertConditionsAtom);
  const combinationLogic = useAtomValue(addAlertCombinationLogicAtom);
  const setCombinationLogic = useSetAtom(addAlertCombinationLogicAtom);

  const handleAdd = (entry: ConditionEntry) =>
    setConditions([...conditions, entry]);
  const handleRemove = (id: string) =>
    setConditions(conditions.filter((c) => c.id !== id));

  if (enableMixedTimeframe) {
    return (
      <div className="rounded-lg border p-4">
        <AlertTimeframeGroupsSection />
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

      {/* Condition builder (search-first) */}
      <ConditionBuilder onAdd={handleAdd} />

      {/* Added conditions list */}
      {conditions.length > 0 && (
        <div className="rounded-lg border p-3 space-y-2">
          <p className="text-sm font-medium text-muted-foreground">
            Conditions ({conditions.length})
          </p>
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
  const { data: portfolios } = usePortfoliosList();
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

  const addTickersToPortfolios = async (
    portfolioIds: string[],
    tickers: string[]
  ) => {
    if (portfolioIds.length === 0 || tickers.length === 0) return;
    try {
      await Promise.all(
        portfolioIds.map((id) => addStocksToPortfolio(id, tickers))
      );
      toast.success(`Ticker(s) added to ${portfolioIds.length} portfolio(s).`);
    } catch {
      toast.warning("Alert created but failed to add to portfolio(s).");
    }
  };

  const addRatioPairToPortfolios = async (
    portfolioIds: string[],
    ticker1: string,
    ticker2: string
  ) => {
    if (portfolioIds.length === 0 || !ticker1.trim() || !ticker2.trim()) return;

    const results = await Promise.allSettled(
      portfolioIds.map((id) => addPairToPortfolio({ portfolioId: id, ticker1, ticker2 }))
    );

    const failed = results.filter((result) => {
      if (result.status === "fulfilled") return false;
      const message =
        result.reason instanceof Error
          ? result.reason.message
          : String(result.reason ?? "");
      return !message.toLowerCase().includes("pair already exists");
    });

    if (failed.length > 0) {
      toast.warning("Ratio alert created but failed to save pair(s) to portfolio(s).");
      return;
    }

    toast.success(`Pair saved to ${portfolioIds.length} portfolio(s).`);
  };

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
    const selectedPortfolioIds = store.get(addAlertPortfolioIdsAtom);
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
        : filterSymbolsByPortfolio(result.symbols, selectedPortfolio?.tickers);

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
          await addTickersToPortfolios(
            selectedPortfolioIds,
            items.map((item) => item.ticker)
          );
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
          await addTickersToPortfolios(
            selectedPortfolioIds,
            bulkItems.map((item) => item.ticker)
          );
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
        if (selectedPortfolioIds.length) {
          await addTickersToPortfolios(selectedPortfolioIds, ratioGroupList);
          for (const [a, b] of pairs) {
            await addRatioPairToPortfolios(selectedPortfolioIds, a, b);
          }
        }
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
          await addTickersToPortfolios(selectedPortfolioIds, [ticker1, ticker2]);
          await addRatioPairToPortfolios(selectedPortfolioIds, ticker1, ticker2);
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
          await addTickersToPortfolios(selectedPortfolioIds, [ticker.trim()]);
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
            <CollapsibleSection title="Tag into portfolios">
              <AlertPortfolioSection />
            </CollapsibleSection>
          </div>

          {/* Always-visible submit area */}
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
        </div>

        {/* ── Right: conditions panel ── */}
        <div className="flex-1 min-w-0">
          <RightConditionsPanel />
        </div>
      </div>
    </form>
  );
}
