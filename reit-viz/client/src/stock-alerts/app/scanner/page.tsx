// Ported from stockalert/apps/ui/web/app/scanner/page.tsx (the Next UI, deleted in P8 Step 5).
import * as React from "react";
import { useAtom, useAtomValue, useSetAtom } from "jotai";
import { useFullStockMetadata } from "@/stock-alerts/lib/hooks/useStockDatabase";
import { usePortfolios } from "@/stock-alerts/lib/hooks/useAlertHistory";
import { runScan } from "@/stock-alerts/actions/scanner-actions";
import { conditionEntryToExpression } from "@/stock-alerts/app/alerts/add/_components/types";
import { parseGroupTickers, unorderedPairs } from "@/stock-alerts/app/alerts/add/_components/AlertTickerSection";
import { pairCountOf } from "@/lib/boundedRun";
import type { ScanMatch } from "../../../../../server/stockAlerts/gen/price/v1/price";
import {
  ScannerFilters,
  ScannerConditionSection,
  ScannerResults,
  ScannerResultChartDialog,
  ScanToAlertDialog,
  scanMatchesToCsv,
  type PortfolioOption,
} from "@/stock-alerts/app/scanner/_components";
import { applyStockDatabaseFilters } from "@/stock-alerts/app/database/stock/_components";
import { Button } from "@/stock-alerts/components/ui/button";
import { Input } from "@/stock-alerts/components/ui/input";
import { Textarea } from "@/stock-alerts/components/ui/textarea";
import { Label } from "@/stock-alerts/components/ui/label";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/stock-alerts/components/ui/alert-dialog";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/stock-alerts/components/ui/select";
import { Skeleton } from "@/stock-alerts/components/ui/skeleton";
import { BellPlusIcon, Trash2Icon } from "lucide-react";
import { Timeframe } from "../../../../../server/stockAlerts/gen/price/v1/price";
import {
  scannerFiltersAtom,
  scannerPortfolioIdAtom,
  scannerConditionsAtom,
  scannerCombinationLogicAtom,
  scannerEnableMixedTimeframeAtom,
  scannerTimeframeGroupsAtom,
  scannerInterGroupLogicAtom,
  scannerPairModeAtom,
  scannerPairSourceAtom,
  scannerRatioGroupTickersAtom,
  scannerUniverseSourceAtom,
  scannerSymbolListAtom,
  scannerUniverseKeyAtom,
  scannerTimeframeAtom,
  scannerLastScanAtom,
  scannerLoadedNameAtom,
  scannerLookbackDaysAtom,
  scannerLookbackInputAtom,
  scannerResultsAtom,
  scannerUncheckedAtom,
  scannerScanningAtom,
  scannerScanErrorAtom,
  scannerScanProgressAtom,
  scannerPresetNameAtom,
  scannerSelectedPresetAtom,
  scannerTemplateNameAtom,
  scannerSelectedTemplateAtom,
  normalizeSavedPreset,
  LEGACY_SCANNER_PRESETS_KEY,
  type SavedPreset,
  type ScannerTimeframe,
  type ScannerPairSource,
  type ScannerUniverseSource,
} from "@/stock-alerts/lib/store/scanner";
import { ScannerSymbolPicker } from "@/stock-alerts/app/scanner/_components/ScannerSymbolPicker";
import { AlertUniversePicker, FillFromUniverse, UnmatchedNames, useAlertUniverse } from "@/stock-alerts/viz/universe/alert-universe";
import {
  useScannerPresets,
  useSaveScannerPreset,
  useDeleteScannerPreset,
  SCANNER_PRESETS_KEY,
} from "@/stock-alerts/lib/hooks/useScannerPresets";
import { saveScannerPreset } from "@/stock-alerts/actions/scanner-preset-actions";
import {
  useScannerTemplates,
  useSaveScannerTemplate,
  useDeleteScannerTemplate,
} from "@/stock-alerts/lib/hooks/useScannerTemplates";
import type { SavedTemplate } from "@/stock-alerts/lib/scanner-template-types";
import { BUILT_IN_PREFIX, BUILT_IN_SCANNER_TEMPLATES, freshGroups, templateAlertHref } from "@/stock-alerts/viz/scanner-templates";
import { scanReadsValuation, withoutUnchecked, type ScanUniverse } from "@/stock-alerts/viz/scan-alerts";
import { ScanUncheckedNote } from "@/stock-alerts/viz/scan-unchecked";
import { ScanAlertReopen } from "@/stock-alerts/viz/scan-alert-reopen";
import { navigateToSection } from "@/stock-alerts/lib/nav";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

const MAX_TICKERS = 20000;
const SCAN_BATCH_SIZE = 200;

function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) {
    out.push(arr.slice(i, i + size));
  }
  return out;
}

function timeframeToEnum(timeframe: ScannerTimeframe): Timeframe {
  switch (timeframe) {
    case "1h":
      return Timeframe.TIMEFRAME_HOURLY;
    case "1wk":
      return Timeframe.TIMEFRAME_WEEKLY;
    case "1mo":
      return Timeframe.TIMEFRAME_MONTHLY;
    default:
      return Timeframe.TIMEFRAME_DAILY;
  }
}

/** Sidebar: subscribes only to filters and portfolioId; deferred count so filter UI stays responsive. */
const ScannerSidebar = React.memo(function ScannerSidebar({
  metadata,
  portfolioOptions,
}: {
  metadata: import("@/stock-alerts/actions/stock-database-actions").FullStockMetadataRow[];
  portfolioOptions: PortfolioOption[];
}) {
  const filters = useAtomValue(scannerFiltersAtom);
  const portfolioId = useAtomValue(scannerPortfolioIdAtom);
  const deferredFilters = React.useDeferredValue(filters);
  const deferredPortfolioId = React.useDeferredValue(portfolioId);

  const filteredCount = React.useMemo(() => {
    let rows = applyStockDatabaseFilters(metadata, deferredFilters);
    if (deferredPortfolioId !== "All") {
      const p = portfolioOptions.find((o) => o.portfolioId === deferredPortfolioId);
      if (p) {
        const set = new Set(p.tickers);
        rows = rows.filter((r) => set.has(r.symbol));
      }
    }
    return Math.min(rows.length, MAX_TICKERS);
  }, [metadata, deferredFilters, deferredPortfolioId, portfolioOptions]);

  return (
    <ScannerFilters
      metadata={metadata}
      portfolioOptions={portfolioOptions}
      filteredCount={filteredCount}
    />
  );
});

/** Scan setup: the primary knobs (scan mode, universe/pairs source, timeframe,
 * lookback) in one row, then the source-specific symbol/pair input below. */
function ScannerScanSetup({
  metadata,
  portfolioOptions,
}: {
  metadata: import("@/stock-alerts/actions/stock-database-actions").FullStockMetadataRow[];
  portfolioOptions: PortfolioOption[];
}) {
  const pairMode = useAtomValue(scannerPairModeAtom);
  const setPairMode = useSetAtom(scannerPairModeAtom);
  const pairSource = useAtomValue(scannerPairSourceAtom);
  const setPairSource = useSetAtom(scannerPairSourceAtom);
  const universeSource = useAtomValue(scannerUniverseSourceAtom);
  const setUniverseSource = useSetAtom(scannerUniverseSourceAtom);
  const groupText = useAtomValue(scannerRatioGroupTickersAtom);
  const setGroupText = useSetAtom(scannerRatioGroupTickersAtom);
  const timeframe = useAtomValue(scannerTimeframeAtom);
  const setTimeframe = useSetAtom(scannerTimeframeAtom);
  const lookbackInput = useAtomValue(scannerLookbackInputAtom);
  const setLookbackInput = useSetAtom(scannerLookbackInputAtom);
  const lookbackDays = useAtomValue(scannerLookbackDaysAtom);
  const setLookbackDays = useSetAtom(scannerLookbackDaysAtom);
  const filters = useAtomValue(scannerFiltersAtom);
  const portfolioId = useAtomValue(scannerPortfolioIdAtom);

  const selectedPortfolio =
    portfolioId === "All"
      ? undefined
      : portfolioOptions.find((p) => p.portfolioId === portfolioId);
  const portfolioPairCount = selectedPortfolio?.pairs.length ?? 0;

  const groupTickers = React.useMemo(() => parseGroupTickers(groupText), [groupText]);
  const groupPairCount = pairCountOf(groupTickers.length);
  const overCap = groupPairCount > MAX_TICKERS;

  const filteredSymbols = React.useMemo(() => {
    let rows = applyStockDatabaseFilters(metadata, filters);
    if (portfolioId !== "All" && selectedPortfolio) {
      const set = new Set(selectedPortfolio.tickers);
      rows = rows.filter((r) => set.has(r.symbol));
    }
    return rows.map((r) => r.symbol);
  }, [metadata, filters, portfolioId, selectedPortfolio]);

  const [universeKey, setUniverseKey] = useAtom(scannerUniverseKeyAtom);
  const list = useAlertUniverse(universeKey, !pairMode && universeSource === "universe");
  const listed = React.useMemo(() => {
    const set = new Set(filteredSymbols);
    return (list.symbols ?? []).filter((s) => set.has(s)).length;
  }, [list.symbols, filteredSymbols]);

  const field = "flex flex-col gap-1.5";

  return (
    <div className="space-y-4 rounded-lg border bg-card p-4">
      <h3 className="font-semibold">Scan setup</h3>

      <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
        <div className={field}>
          <Label className="text-xs">Scan mode</Label>
          <Select value={pairMode ? "pairs" : "symbols"} onValueChange={(v) => setPairMode(v === "pairs")}>
            <SelectTrigger className="h-8 w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="symbols">Single symbols</SelectItem>
              <SelectItem value="pairs">Ratio pairs</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className={field}>
          <Label className="text-xs">{pairMode ? "Pairs from" : "Universe"}</Label>
          {pairMode ? (
            <Select value={pairSource} onValueChange={(v) => setPairSource(v as ScannerPairSource)}>
              <SelectTrigger className="h-8 w-48">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="group">Ticker group</SelectItem>
                <SelectItem value="portfolio">Portfolio pairs</SelectItem>
              </SelectContent>
            </Select>
          ) : (
            <Select value={universeSource} onValueChange={(v) => setUniverseSource(v as ScannerUniverseSource)}>
              <SelectTrigger className="h-8 w-48">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="filters">Filters &amp; portfolio</SelectItem>
                <SelectItem value="universe">Book, basket or tag</SelectItem>
                <SelectItem value="symbols">Specific symbols</SelectItem>
              </SelectContent>
            </Select>
          )}
        </div>

        {!pairMode && universeSource === "universe" && (
          <div className={field}>
            <Label className="text-xs">List</Label>
            <AlertUniversePicker value={universeKey} onPick={setUniverseKey} testId="scanner-universe" />
          </div>
        )}

        <div className={field}>
          <Label className="text-xs">Timeframe</Label>
          <Select value={timeframe} onValueChange={(v) => setTimeframe(v as ScannerTimeframe)}>
            <SelectTrigger className="h-8 w-32">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="1h">Hourly</SelectItem>
              <SelectItem value="1d">Daily</SelectItem>
              <SelectItem value="1wk">Weekly</SelectItem>
              <SelectItem value="1mo">Monthly</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className={field}>
          <Label className="text-xs">Lookback bars</Label>
          <Input
            type="number"
            min={0}
            max={250}
            className="h-8 w-24"
            value={lookbackInput}
            onChange={(e) => {
              const raw = e.target.value;
              setLookbackInput(raw);
              const num = raw === "" ? 0 : Number(raw);
              if (!Number.isNaN(num)) {
                setLookbackDays(Math.max(0, Math.min(250, num)));
              }
            }}
            onBlur={() => setLookbackInput(String(lookbackDays))}
          />
        </div>
      </div>

      <p className="text-xs text-muted-foreground">
        Lookback = number of bars of the selected timeframe to scan (0 = latest bar only; e.g. 10
        weekly bars = the last 10 weeks).
      </p>

      {!pairMode && universeSource === "symbols" && <ScannerSymbolPicker />}

      {!pairMode && universeSource === "universe" && (
        <div className="space-y-2" data-testid="scanner-universe-status">
          <p className="text-xs text-muted-foreground">
            {list.loading
              ? "Looking the names up…"
              : list.problem ?? (
                  <>
                    Scanning <b className="text-foreground">{listed}</b> of the {list.symbols?.length ?? 0} names in {list.universe.label}
                    {listed < (list.symbols?.length ?? 0) ? "; the filters on the left leave out the rest." : ". The filters on the left narrow it."}
                  </>
                )}
          </p>
          <UnmatchedNames unmatched={list.unmatched} requested={list.requested} testId="scanner-universe-unmatched" />
        </div>
      )}

      {pairMode && pairSource === "group" && (
        <div className="space-y-2 rounded-md border bg-muted/20 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Label className="text-xs">Tickers (scans every pairwise ratio)</Label>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setGroupText(filteredSymbols.join(", "))}
              disabled={filteredSymbols.length === 0}
            >
              Fill from filtered symbols ({filteredSymbols.length.toLocaleString()})
            </Button>
          </div>
          <FillFromUniverse onFill={(symbols) => setGroupText(symbols.join(", "))} testId="scanner-fill" />
          <Textarea
            className="h-24 font-mono text-xs"
            placeholder="AAPL, MSFT, GOOGL — comma, space, or newline separated"
            value={groupText}
            onChange={(e) => setGroupText(e.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            {groupTickers.length} ticker{groupTickers.length === 1 ? "" : "s"} →{" "}
            {groupPairCount.toLocaleString()} ratio pair{groupPairCount === 1 ? "" : "s"} (every
            unordered combination). Conditions evaluate against each ticker1 ÷ ticker2 series.
          </p>
          {overCap && (
            <p className="text-xs text-amber-600 dark:text-amber-400">
              That&apos;s more than the {MAX_TICKERS.toLocaleString()}-pair scan cap — only the
              first {MAX_TICKERS.toLocaleString()} pairs will be scanned. Narrow the list.
            </p>
          )}
        </div>
      )}

      {pairMode && pairSource === "portfolio" && (
        <p className="text-xs text-muted-foreground">
          {selectedPortfolio
            ? portfolioPairCount > 0
              ? `Scanning ${portfolioPairCount} ratio pair${portfolioPairCount === 1 ? "" : "s"} (ticker1 ÷ ticker2) from "${selectedPortfolio.name}".`
              : `"${selectedPortfolio.name}" has no saved pairs. Add pairs on the Portfolios page, or switch the source to Ticker group.`
            : "Select a portfolio (in the sidebar) that has saved pairs, or switch the source to Ticker group."}
        </p>
      )}
    </div>
  );
}

/** Run Scan button, progress, and scan error. Subscribes to filters/portfolioId for symbol list; rest from atoms. */
function RunScanSection({
  metadata,
  portfolioOptions,
}: {
  metadata: import("@/stock-alerts/actions/stock-database-actions").FullStockMetadataRow[];
  portfolioOptions: PortfolioOption[];
}) {
  const filters = useAtomValue(scannerFiltersAtom);
  const portfolioId = useAtomValue(scannerPortfolioIdAtom);
  const pairMode = useAtomValue(scannerPairModeAtom);
  const pairSource = useAtomValue(scannerPairSourceAtom);
  const groupText = useAtomValue(scannerRatioGroupTickersAtom);
  const universeSource = useAtomValue(scannerUniverseSourceAtom);
  const symbolList = useAtomValue(scannerSymbolListAtom);
  const universeKey = useAtomValue(scannerUniverseKeyAtom);
  const { symbols: listSymbols } = useAlertUniverse(universeKey, !pairMode && universeSource === "universe");
  const conditions = useAtomValue(scannerConditionsAtom);
  const combinationLogic = useAtomValue(scannerCombinationLogicAtom);
  const enableMixedTimeframe = useAtomValue(scannerEnableMixedTimeframeAtom);
  const timeframeGroups = useAtomValue(scannerTimeframeGroupsAtom);
  const interGroupLogic = useAtomValue(scannerInterGroupLogicAtom);
  const timeframe = useAtomValue(scannerTimeframeAtom);
  const lookbackDays = useAtomValue(scannerLookbackDaysAtom);
  const scanning = useAtomValue(scannerScanningAtom);
  const scanProgress = useAtomValue(scannerScanProgressAtom);
  const setScanning = useSetAtom(scannerScanningAtom);
  const setScanError = useSetAtom(scannerScanErrorAtom);
  const setResults = useSetAtom(scannerResultsAtom);
  const setUnchecked = useSetAtom(scannerUncheckedAtom);
  const setScanProgress = useSetAtom(scannerScanProgressAtom);
  const setLastScan = useSetAtom(scannerLastScanAtom);
  const loadedName = useAtomValue(scannerLoadedNameAtom);

  const cancelledRef = React.useRef(false);
  const metaBySymbol = React.useMemo(() => new Map(metadata.map((r) => [r.symbol, r])), [metadata]);

  const handleCancel = React.useCallback(() => {
    cancelledRef.current = true;
  }, []);

  const filteredSymbolsForScan = React.useMemo(() => {
    // Explicit symbol list overrides the filter-derived universe.
    if (universeSource === "symbols") {
      return parseGroupTickers(symbolList).slice(0, MAX_TICKERS);
    }
    let rows = applyStockDatabaseFilters(metadata, filters);
    if (portfolioId !== "All") {
      const p = portfolioOptions.find((o) => o.portfolioId === portfolioId);
      if (p) {
        const set = new Set(p.tickers);
        rows = rows.filter((r) => set.has(r.symbol));
      }
    }
    if (universeSource === "universe") {
      // No answer yet, or a deleted basket: nobody, never everybody.
      const set = new Set(listSymbols ?? []);
      rows = rows.filter((r) => set.has(r.symbol));
    }
    return rows.map((r) => r.symbol).slice(0, MAX_TICKERS);
  }, [universeSource, symbolList, listSymbols, metadata, filters, portfolioId, portfolioOptions]);

  const pairsForScan = React.useMemo(() => {
    if (!pairMode) return [];
    if (pairSource === "group") {
      return unorderedPairs(parseGroupTickers(groupText))
        .map(([ticker1, ticker2]) => ({ ticker1, ticker2 }))
        .slice(0, MAX_TICKERS);
    }
    if (portfolioId === "All") return [];
    const p = portfolioOptions.find((o) => o.portfolioId === portfolioId);
    return (p?.pairs ?? []).slice(0, MAX_TICKERS);
  }, [pairMode, pairSource, groupText, portfolioId, portfolioOptions]);

  const workCount = pairMode ? pairsForScan.length : filteredSymbolsForScan.length;

  const handleRunScan = React.useCallback(async () => {
    const mixedTimeframeInvalid =
      enableMixedTimeframe &&
      (timeframeGroups.length === 0 ||
        timeframeGroups.some((group) => group.conditions.length === 0));

    if (mixedTimeframeInvalid) {
      setScanError(
        timeframeGroups.length === 0
          ? "Add at least one timeframe group."
          : "Each timeframe group needs at least one condition."
      );
      return;
    }

    if (!enableMixedTimeframe && conditions.length === 0) {
      setScanError("Add at least one condition.");
      return;
    }

    if (pairMode && pairsForScan.length === 0) {
      setScanError(
        "Add tickers for a ratio group (2+), or select a portfolio with saved pairs, to run a pair scan."
      );
      return;
    }

    const mixedTimeframeParams = enableMixedTimeframe
      ? {
          timeframeGroups: timeframeGroups.map((group) => ({
            timeframe: group.timeframe,
            combinationLogic: group.combinationLogic,
            conditions: group.conditions
              .map((condition) => conditionEntryToExpression(condition))
              .filter((condition) => condition.length > 0),
          })),
          interGroupLogic,
        }
      : undefined;

    cancelledRef.current = false;
    setScanning(true);
    setScanError(null);
    setResults([]);
    setUnchecked({ asked: pairMode ? pairsForScan.length : filteredSymbolsForScan.length, names: [] });
    // Snapshot what this scan used, so a clicked result charts exactly these
    // indicators/timeframe (mixed-timeframe scans chart candles only).
    // Who is scanned, for "Create alerts…" (viz/scan-alerts.ts): the names with what the page knows of them,
    // or the pairs, and where they came from.
    const universe: ScanUniverse = pairMode
      ? {
          pairMode: true,
          names: [],
          pairs: pairsForScan,
          source: pairSource === "group" ? { kind: "group" } : { kind: "portfolioPairs", portfolioId },
        }
      : {
          pairMode: false,
          names: filteredSymbolsForScan.map((t) => {
            const r = metaBySymbol.get(t);
            return { ticker: t, name: r?.name || undefined, exchange: r?.exchange || undefined, country: r?.country || undefined };
          }),
          pairs: [],
          source:
            universeSource === "symbols" ? { kind: "symbols" }
            : universeSource === "universe" ? { kind: "universe", key: universeKey }
            : { kind: "filters", filters, portfolioId },
        };
    // Still the loaded template's or preset's scan while the editor holds the very arrays it set.
    const label =
      loadedName &&
      loadedName.mixed === enableMixedTimeframe &&
      loadedName.timeframe === timeframe &&
      loadedName.combinationLogic === combinationLogic &&
      loadedName.interGroupLogic === interGroupLogic &&
      (enableMixedTimeframe ? loadedName.groups === timeframeGroups : loadedName.conditions === conditions)
        ? loadedName.name
        : null;
    setLastScan({
      conditions: enableMixedTimeframe ? [] : [...conditions],
      combinationLogic: combinationLogic || "AND",
      timeframe,
      mixed: enableMixedTimeframe,
      groups: mixedTimeframeParams
        ? mixedTimeframeParams.timeframeGroups.map((g) => ({ timeframe: g.timeframe, conditions: g.conditions, logic: g.combinationLogic }))
        : [{ timeframe, conditions: [...conditions], logic: combinationLogic || "AND" }],
      groupLogic: interGroupLogic,
      lookbackDays,
      universe,
      label,
      editor: {
        conditions: [...conditions],
        combinationLogic,
        timeframe,
        enableMixedTimeframe,
        timeframeGroups: [...timeframeGroups],
        interGroupLogic,
        filters,
        portfolioId,
        lookbackDays,
        pairMode,
        pairSource,
        ratioGroupTickers: groupText,
        universeSource,
        symbolList,
        universeKey,
      },
      stoppedEarly: false,
    });
    const symbolBatches = pairMode ? [] : chunk(filteredSymbolsForScan, SCAN_BATCH_SIZE);
    const pairBatches = pairMode ? chunk(pairsForScan, SCAN_BATCH_SIZE) : [];
    const batchCount = pairMode ? pairBatches.length : symbolBatches.length;
    setScanProgress({ batch: 0, totalBatches: batchCount });
    const allMatches: ScanMatch[] = [];
    const allUnchecked: { ticker: string; reason: string }[] = [];
    // A valuation scan's names it couldn't check (not workbook names) are left out of "Create alerts…": an alert on
    // them would read no data (valuation-alerts-and-lists-plan.md V3).
    const settleUnchecked = () =>
      setLastScan((s) => (s && allUnchecked.length ? { ...s, universe: withoutUnchecked(s, s.universe, allUnchecked) } : s));
    for (let i = 0; i < batchCount; i++) {
      if (cancelledRef.current) break;
      setScanProgress({ batch: i + 1, totalBatches: batchCount });
      const res = await runScan({
        timeframe: timeframeToEnum(timeframe),
        conditions: enableMixedTimeframe ? [] : conditions,
        combinationLogic: combinationLogic || "AND",
        tickers: pairMode ? [] : symbolBatches[i],
        pairs: pairMode ? pairBatches[i] : undefined,
        maxTickers: SCAN_BATCH_SIZE,
        lookbackDays,
        mixedTimeframeParams,
      });
      if ("error" in res) {
        setScanError(res.error);
        settleUnchecked();
        setLastScan((s) => (s ? { ...s, stoppedEarly: true } : s));
        setResults(allMatches.length > 0 ? allMatches : null);
        setScanning(false);
        setScanProgress(null);
        return;
      }
      allMatches.push(...(res.data ?? []));
      setResults([...allMatches]);
      if (res.unchecked?.length) {
        allUnchecked.push(...res.unchecked.map((u) => ({ ticker: u.ticker, reason: u.reason })));
        setUnchecked((u) => ({ ...u, names: [...allUnchecked] }));
      }
    }
    settleUnchecked();
    if (cancelledRef.current) setLastScan((s) => (s ? { ...s, stoppedEarly: true } : s));
    setScanning(false);
    setScanProgress(null);
    setResults(allMatches);
  }, [
    enableMixedTimeframe,
    conditions,
    combinationLogic,
    timeframeGroups,
    interGroupLogic,
    timeframe,
    lookbackDays,
    pairMode,
    pairsForScan,
    filteredSymbolsForScan,
    setScanning,
    setScanError,
    setResults,
    setUnchecked,
    setScanProgress,
    setLastScan,
    metaBySymbol,
    pairSource,
    portfolioId,
    universeSource,
    universeKey,
    filters,
    loadedName,
    groupText,
    symbolList,
  ]);

  const mixedTimeframeInvalid =
    enableMixedTimeframe &&
    (timeframeGroups.length === 0 ||
      timeframeGroups.some((group) => group.conditions.length === 0));
  const hasScanCriteria = enableMixedTimeframe ? !mixedTimeframeInvalid : conditions.length > 0;
  const canRun = scanning === false && hasScanCriteria && workCount > 0;

  return (
    <>
      <div className="flex flex-wrap items-center gap-4">
        <Button
          onClick={handleRunScan}
          disabled={!canRun}
        >
          {scanning ? "Scanning…" : "Run Scan"}
        </Button>
        {scanning && (
          <Button variant="outline" onClick={handleCancel}>
            Cancel
          </Button>
        )}
        {scanning && scanProgress && (
          <span className="text-sm text-muted-foreground">
            Scanning batch {scanProgress.batch}/{scanProgress.totalBatches} ({workCount.toLocaleString()} {pairMode ? "pairs" : "symbols"})…
          </span>
        )}
        {scanning && !scanProgress && (
          <span className="text-sm text-muted-foreground">Starting scan…</span>
        )}
      </div>
      <ScanErrorDisplay />
    </>
  );
}

function ScanErrorDisplay() {
  const scanError = useAtomValue(scannerScanErrorAtom);
  if (!scanError) return null;
  return (
    <div className="rounded-lg border border-destructive/50 bg-destructive/10 px-4 py-3 text-destructive text-sm">
      {scanError}
    </div>
  );
}

/** Results table and CSV download. Subscribes to results/scanning/progress only. */
function ScannerResultsSection() {
  const results = useAtomValue(scannerResultsAtom);
  const scanning = useAtomValue(scannerScanningAtom);
  const scanProgress = useAtomValue(scannerScanProgressAtom);
  const lastScan = useAtomValue(scannerLastScanAtom);
  const unchecked = useAtomValue(scannerUncheckedAtom);
  const [selected, setSelected] = React.useState<ScanMatch | null>(null);
  const [createOpen, setCreateOpen] = React.useState(false);

  const handleDownloadCsv = React.useCallback(() => {
    if (!results || results.length === 0) return;
    const csv = scanMatchesToCsv(results);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `scan_results_${new Date().toISOString().slice(0, 19).replace(/[-:T]/g, "")}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }, [results]);

  // Ratio/pair results can't be charted (the chart fetches a single ticker's
  // series), so a row click does nothing for a pair scan. Any finished scan,
  // pairs and timeframe groups included, can be made into alerts.
  const isRatioResults = results !== null && results.some((m) => m.isRatio);

  if (results === null) return null;

  return (
    <>
      <ScanUncheckedNote unchecked={unchecked.names} scanned={unchecked.asked} leftOut={!!lastScan && scanReadsValuation(lastScan)} />
      <ScannerResults
        matches={results}
        onDownloadCsv={handleDownloadCsv}
        onCreateAlerts={lastScan ? () => setCreateOpen(true) : undefined}
        scanning={scanning}
        scanProgress={scanProgress}
        onRowClick={isRatioResults ? undefined : setSelected}
      />
      <ScanToAlertDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        matches={results}
        scan={lastScan}
      />
      <ScannerResultChartDialog
        match={selected}
        conditions={lastScan?.conditions ?? []}
        timeframe={timeframeToEnum(lastScan?.timeframe ?? "1d")}
        onOpenChange={(open) => {
          if (!open) setSelected(null);
        }}
      />
    </>
  );
}

function ScannerPresetSection() {
  const [presetToDelete, setPresetToDelete] = React.useState<string | null>(null);
  const presetName = useAtomValue(scannerPresetNameAtom);
  const setPresetName = useSetAtom(scannerPresetNameAtom);
  const { data: presets = [] } = useScannerPresets();
  const savePreset = useSaveScannerPreset();
  const deletePreset = useDeleteScannerPreset();
  const queryClient = useQueryClient();
  const selectedPreset = useAtomValue(scannerSelectedPresetAtom);
  const setSelectedPreset = useSetAtom(scannerSelectedPresetAtom);
  const setLoadedName = useSetAtom(scannerLoadedNameAtom);
  const conditions = useAtomValue(scannerConditionsAtom);
  const combinationLogic = useAtomValue(scannerCombinationLogicAtom);
  const enableMixedTimeframe = useAtomValue(scannerEnableMixedTimeframeAtom);
  const timeframeGroups = useAtomValue(scannerTimeframeGroupsAtom);
  const interGroupLogic = useAtomValue(scannerInterGroupLogicAtom);
  const timeframe = useAtomValue(scannerTimeframeAtom);
  const filters = useAtomValue(scannerFiltersAtom);
  const portfolioId = useAtomValue(scannerPortfolioIdAtom);
  const lookbackDays = useAtomValue(scannerLookbackDaysAtom);
  const setConditions = useSetAtom(scannerConditionsAtom);
  const setCombinationLogic = useSetAtom(scannerCombinationLogicAtom);
  const setEnableMixedTimeframe = useSetAtom(scannerEnableMixedTimeframeAtom);
  const setTimeframeGroups = useSetAtom(scannerTimeframeGroupsAtom);
  const setInterGroupLogic = useSetAtom(scannerInterGroupLogicAtom);
  const setTimeframe = useSetAtom(scannerTimeframeAtom);
  const setFilters = useSetAtom(scannerFiltersAtom);
  const setPortfolioId = useSetAtom(scannerPortfolioIdAtom);
  const setLookbackDays = useSetAtom(scannerLookbackDaysAtom);
  const setLookbackInput = useSetAtom(scannerLookbackInputAtom);
  const pairMode = useAtomValue(scannerPairModeAtom);
  const pairSource = useAtomValue(scannerPairSourceAtom);
  const ratioGroupTickers = useAtomValue(scannerRatioGroupTickersAtom);
  const universeSource = useAtomValue(scannerUniverseSourceAtom);
  const symbolList = useAtomValue(scannerSymbolListAtom);
  const [universeKey, setUniverseKey] = useAtom(scannerUniverseKeyAtom);
  const setPairMode = useSetAtom(scannerPairModeAtom);
  const setPairSource = useSetAtom(scannerPairSourceAtom);
  const setRatioGroupTickers = useSetAtom(scannerRatioGroupTickersAtom);
  const setUniverseSource = useSetAtom(scannerUniverseSourceAtom);
  const setSymbolList = useSetAtom(scannerSymbolListAtom);

  const handleSavePreset = () => {
    if (!presetName.trim()) return;
    const preset: SavedPreset = {
      name: presetName.trim(),
      conditions: [...conditions],
      combinationLogic,
      timeframe,
      enableMixedTimeframe,
      timeframeGroups: [...timeframeGroups],
      interGroupLogic,
      filters: { ...filters },
      portfolioId,
      lookbackDays,
      pairMode,
      pairSource,
      ratioGroupTickers,
      universeSource,
      symbolList,
      universeKey,
      savedAt: new Date().toISOString(),
    };
    savePreset.mutate(preset, {
      onSuccess: () => {
        toast.success(`Preset "${preset.name}" saved.`);
        setPresetName("");
      },
      onError: (err) =>
        toast.error(err instanceof Error ? err.message : "Failed to save preset."),
    });
  };

  const handleLoadPreset = () => {
    const p = presets.find((x) => x.name === selectedPreset);
    if (!p) return;
    const groups = p.timeframeGroups ?? [];
    setConditions(p.conditions);
    setCombinationLogic(p.combinationLogic);
    setTimeframe(p.timeframe as ScannerTimeframe);
    setEnableMixedTimeframe(p.enableMixedTimeframe ?? false);
    setTimeframeGroups(groups);
    setInterGroupLogic(p.interGroupLogic ?? "AND");
    setLoadedName({
      name: p.name,
      conditions: p.conditions,
      groups,
      timeframe: p.timeframe,
      mixed: p.enableMixedTimeframe ?? false,
      combinationLogic: p.combinationLogic,
      interGroupLogic: p.interGroupLogic ?? "AND",
    });
    setFilters(p.filters);
    setPortfolioId(p.portfolioId);
    const days = p.lookbackDays ?? 0;
    setLookbackDays(days);
    setLookbackInput(String(days));
    setPairMode(p.pairMode ?? false);
    setPairSource(p.pairSource ?? "group");
    setRatioGroupTickers(p.ratioGroupTickers ?? "");
    setUniverseSource(p.universeSource ?? "filters");
    setSymbolList(p.symbolList ?? "");
    setUniverseKey(p.universeKey ?? "");
    setSelectedPreset("");
  };

  const handleDeletePreset = () => {
    if (!presetToDelete) return;
    const name = presetToDelete;
    deletePreset.mutate(name, {
      onSuccess: () => toast.success(`Preset "${name}" deleted.`),
      onError: (err) =>
        toast.error(err instanceof Error ? err.message : "Failed to delete preset."),
    });
    if (selectedPreset === name) {
      setSelectedPreset("");
    }
    if (presetName === name) {
      setPresetName("");
    }
    setPresetToDelete(null);
  };

  // One-time migration: import any presets still sitting in this browser's
  // localStorage (the old storage) into the server, then clear the local copy so
  // it doesn't re-import. Local presets win on name conflicts.
  const migratedRef = React.useRef(false);
  React.useEffect(() => {
    if (migratedRef.current) return;
    migratedRef.current = true;
    if (typeof window === "undefined") return;
    let raw: string | null = null;
    try {
      raw = window.localStorage.getItem(LEGACY_SCANNER_PRESETS_KEY);
    } catch {
      return;
    }
    if (!raw) return;
    let legacy: SavedPreset[] = [];
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        legacy = parsed
          .map(normalizeSavedPreset)
          .filter((p): p is SavedPreset => p !== null);
      }
    } catch {
      return;
    }
    if (legacy.length === 0) {
      try {
        window.localStorage.removeItem(LEGACY_SCANNER_PRESETS_KEY);
      } catch {}
      return;
    }
    void Promise.all(legacy.map((preset) => saveScannerPreset(preset)))
      .then(() => {
        try {
          window.localStorage.removeItem(LEGACY_SCANNER_PRESETS_KEY);
        } catch {}
        queryClient.invalidateQueries({ queryKey: SCANNER_PRESETS_KEY });
        toast.success(
          `Imported ${legacy.length} scanner preset${legacy.length === 1 ? "" : "s"} from this browser.`
        );
      })
      .catch(() => {
        // leave localStorage intact so the import can be retried on next load
        migratedRef.current = false;
      });
  }, [queryClient]);

  return (
    <>
      <div className="rounded-lg border bg-muted/20 p-4 space-y-4">
      <h3 className="font-semibold">Save / Load preset</h3>
      <div className="flex flex-wrap gap-2 items-end">
        <div className="space-y-1">
          <Label className="text-xs">Preset name</Label>
          <Input
            className="h-8 w-48 text-sm"
            placeholder="Name"
            value={presetName}
            onChange={(e) => setPresetName(e.target.value)}
          />
        </div>
        <Button
          size="sm"
          variant="secondary"
          onClick={handleSavePreset}
          disabled={!presetName.trim() || savePreset.isPending}
        >
          {savePreset.isPending ? "Saving…" : "Save"}
        </Button>
      </div>
      {presets.length > 0 && (
        <div className="flex flex-wrap gap-2 items-end">
          <Select value={selectedPreset} onValueChange={setSelectedPreset}>
            <SelectTrigger className="h-8 w-56">
              <SelectValue placeholder="Load preset…" />
            </SelectTrigger>
            <SelectContent>
              {presets.map((p) => (
                <SelectItem key={p.name} value={p.name}>
                  {p.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button size="sm" variant="outline" onClick={handleLoadPreset} disabled={!selectedPreset}>
            Load
          </Button>
          <Button
            size="sm"
            variant="destructive"
            onClick={() => setPresetToDelete(selectedPreset)}
            disabled={!selectedPreset}
          >
            <Trash2Icon className="mr-1 size-4" />
            Delete
          </Button>
        </div>
      )}
      </div>
      <AlertDialog open={presetToDelete !== null} onOpenChange={(open) => !open && setPresetToDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete preset?</AlertDialogTitle>
            <AlertDialogDescription>
              {presetToDelete
                ? `This will permanently remove "${presetToDelete}" from your saved scanner presets.`
                : "This will permanently remove the selected scanner preset."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={handleDeletePreset}>
              Delete preset
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

/**
 * Save / Load template — a lighter cousin of ScannerPresetSection. A template
 * captures only the scan conditions (+ timeframe + lookback); loading one leaves
 * the filters, portfolio, symbol/pair universe, and single-vs-pairs scan mode
 * untouched so the user re-picks those fresh each time. The menu also lists
 * viz's ready-made templates (viz/scanner-templates.ts) above the saved ones:
 * they can't be deleted, and one may switch the scan mode to Ratio pairs.
 */
function ScannerTemplateSection() {
  const [templateToDelete, setTemplateToDelete] = React.useState<string | null>(null);
  const templateName = useAtomValue(scannerTemplateNameAtom);
  const setTemplateName = useSetAtom(scannerTemplateNameAtom);
  const { data: templates = [] } = useScannerTemplates();
  const saveTemplate = useSaveScannerTemplate();
  const deleteTemplate = useDeleteScannerTemplate();
  const selectedTemplate = useAtomValue(scannerSelectedTemplateAtom);
  const setSelectedTemplate = useSetAtom(scannerSelectedTemplateAtom);
  const setLoadedName = useSetAtom(scannerLoadedNameAtom);
  const conditions = useAtomValue(scannerConditionsAtom);
  const combinationLogic = useAtomValue(scannerCombinationLogicAtom);
  const enableMixedTimeframe = useAtomValue(scannerEnableMixedTimeframeAtom);
  const timeframeGroups = useAtomValue(scannerTimeframeGroupsAtom);
  const interGroupLogic = useAtomValue(scannerInterGroupLogicAtom);
  const timeframe = useAtomValue(scannerTimeframeAtom);
  const lookbackDays = useAtomValue(scannerLookbackDaysAtom);
  const setConditions = useSetAtom(scannerConditionsAtom);
  const setCombinationLogic = useSetAtom(scannerCombinationLogicAtom);
  const setEnableMixedTimeframe = useSetAtom(scannerEnableMixedTimeframeAtom);
  const setTimeframeGroups = useSetAtom(scannerTimeframeGroupsAtom);
  const setInterGroupLogic = useSetAtom(scannerInterGroupLogicAtom);
  const setTimeframe = useSetAtom(scannerTimeframeAtom);
  const setLookbackDays = useSetAtom(scannerLookbackDaysAtom);
  const setLookbackInput = useSetAtom(scannerLookbackInputAtom);
  const setPairMode = useSetAtom(scannerPairModeAtom);
  const builtIn = selectedTemplate.startsWith(BUILT_IN_PREFIX)
    ? BUILT_IN_SCANNER_TEMPLATES.find((t) => BUILT_IN_PREFIX + t.id === selectedTemplate)
    : undefined;

  const handleSaveTemplate = () => {
    if (!templateName.trim()) return;
    const template: SavedTemplate = {
      kind: "template",
      name: templateName.trim(),
      conditions: [...conditions],
      combinationLogic,
      enableMixedTimeframe,
      timeframeGroups: [...timeframeGroups],
      interGroupLogic,
      timeframe,
      lookbackDays,
      savedAt: new Date().toISOString(),
    };
    saveTemplate.mutate(template, {
      onSuccess: () => {
        toast.success(`Template "${template.name}" saved.`);
        setTemplateName("");
      },
      onError: (err) =>
        toast.error(err instanceof Error ? err.message : "Failed to save template."),
    });
  };

  // Load only the condition-related state; deliberately does NOT touch filters,
  // portfolio, symbols, or scan mode — that omission is the whole point.
  const handleLoadTemplate = () => {
    const t = builtIn ?? templates.find((x) => x.name === selectedTemplate);
    if (!t) return;
    const conds = [...t.conditions];
    // Fresh ids and copies: editing the loaded conditions never touches the template.
    const groups = freshGroups(t.timeframeGroups ?? []);
    setConditions(conds);
    setCombinationLogic(t.combinationLogic);
    setEnableMixedTimeframe(t.enableMixedTimeframe ?? false);
    setTimeframeGroups(groups);
    setInterGroupLogic(t.interGroupLogic ?? "AND");
    setTimeframe(t.timeframe as ScannerTimeframe);
    setLoadedName({
      name: t.name,
      conditions: conds,
      groups,
      timeframe: t.timeframe,
      mixed: t.enableMixedTimeframe ?? false,
      combinationLogic: t.combinationLogic,
      interGroupLogic: t.interGroupLogic ?? "AND",
    });
    const days = t.lookbackDays ?? 0;
    setLookbackDays(days);
    setLookbackInput(String(days));
    if (builtIn?.scanMode === "pairs") setPairMode(true);
    setSelectedTemplate("");
    toast.success(
      builtIn?.scanMode === "pairs"
        ? `Loaded "${t.name}". Scan mode is now Ratio pairs: pick the pairs, then run.`
        : `Loaded "${t.name}".`
    );
  };

  const handleDeleteTemplate = () => {
    if (!templateToDelete) return;
    const name = templateToDelete;
    deleteTemplate.mutate(name, {
      onSuccess: () => toast.success(`Template "${name}" deleted.`),
      onError: (err) =>
        toast.error(err instanceof Error ? err.message : "Failed to delete template."),
    });
    if (selectedTemplate === name) {
      setSelectedTemplate("");
    }
    if (templateName === name) {
      setTemplateName("");
    }
    setTemplateToDelete(null);
  };

  return (
    <>
      <div className="rounded-lg border bg-muted/20 p-4 space-y-4">
        <div className="space-y-1">
          <h3 className="font-semibold">Save / Load template</h3>
          <p className="text-xs text-muted-foreground">
            Templates save only the scan conditions (with timeframe &amp; lookback).
            Loading one leaves your filters and symbols untouched, and your scan mode too,
            unless a ready-made template says it switches it.
          </p>
        </div>
        <div className="flex flex-wrap gap-2 items-end">
          <div className="space-y-1">
            <Label className="text-xs">Template name</Label>
            <Input
              className="h-8 w-48 text-sm"
              placeholder="Name"
              value={templateName}
              onChange={(e) => setTemplateName(e.target.value)}
            />
          </div>
          <Button
            size="sm"
            variant="secondary"
            onClick={handleSaveTemplate}
            disabled={!templateName.trim() || saveTemplate.isPending}
          >
            {saveTemplate.isPending ? "Saving…" : "Save"}
          </Button>
        </div>
        <div className="space-y-2">
          <div className="flex flex-wrap gap-2 items-end">
            <Select value={selectedTemplate} onValueChange={setSelectedTemplate}>
              <SelectTrigger className="h-8 w-56 sm:w-80" data-testid="scanner-template-select">
                <SelectValue placeholder="Load template…" />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectLabel>Ready-made</SelectLabel>
                  {BUILT_IN_SCANNER_TEMPLATES.map((t) => (
                    <SelectItem key={t.id} value={BUILT_IN_PREFIX + t.id} data-testid={`scanner-template-builtin-${t.id}`}>
                      {t.name}
                    </SelectItem>
                  ))}
                </SelectGroup>
                {templates.length > 0 && (
                  <SelectGroup>
                    <SelectLabel>Saved</SelectLabel>
                    {templates.map((t) => (
                      <SelectItem key={t.name} value={t.name}>
                        {t.name}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                )}
              </SelectContent>
            </Select>
            <Button
              size="sm"
              variant="outline"
              onClick={handleLoadTemplate}
              disabled={!selectedTemplate}
              data-testid="scanner-template-load"
            >
              Load
            </Button>
            {builtIn?.scanMode === "pairs" && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => navigateToSection(templateAlertHref(builtIn))}
                title="Open Add Alert with these conditions as a ratio alert: pick the pair there"
                data-testid="scanner-template-create-alert"
              >
                <BellPlusIcon className="mr-1 size-4" />
                Create alert
              </Button>
            )}
            <Button
              size="sm"
              variant="destructive"
              onClick={() => setTemplateToDelete(selectedTemplate)}
              disabled={!selectedTemplate || !!builtIn}
              title={builtIn ? "Ready-made templates can't be deleted" : undefined}
            >
              <Trash2Icon className="mr-1 size-4" />
              Delete
            </Button>
          </div>
          {builtIn && (
            <p className="max-w-2xl text-xs text-muted-foreground" data-testid="scanner-template-description">
              {builtIn.description}
            </p>
          )}
        </div>
      </div>
      <AlertDialog
        open={templateToDelete !== null}
        onOpenChange={(open) => !open && setTemplateToDelete(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete template?</AlertDialogTitle>
            <AlertDialogDescription>
              {templateToDelete
                ? `This will permanently remove "${templateToDelete}" from your saved scanner templates.`
                : "This will permanently remove the selected scanner template."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={handleDeleteTemplate}>
              Delete template
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

/** Main column: only needs metadata and portfolioOptions for RunScanSection. */
function ScannerMain({
  metadata,
  portfolioOptions,
}: {
  metadata: import("@/stock-alerts/actions/stock-database-actions").FullStockMetadataRow[];
  portfolioOptions: PortfolioOption[];
}) {
  return (
    <main className="space-y-6">
      <ScanAlertReopen />
      <ScannerScanSetup metadata={metadata} portfolioOptions={portfolioOptions} />
      <ScannerConditionSection />
      <RunScanSection metadata={metadata} portfolioOptions={portfolioOptions} />
      <ScannerResultsSection />
      <ScannerTemplateSection />
      <ScannerPresetSection />
    </main>
  );
}

export default function ScannerPage() {
  const { data: metadata, isLoading: metaLoading, error: metaError } = useFullStockMetadata();
  const { data: portfolios } = usePortfolios();

  const portfolioOptions = React.useMemo(() => {
    if (!portfolios) return [];
    return portfolios.map((p) => {
      const pairs = (p.pairs ?? []).map((pair) => ({
        ticker1: pair.ticker1,
        ticker2: pair.ticker2,
      }));
      return {
        portfolioId: p.portfolioId,
        name: p.name ?? p.portfolioId,
        tickers: p.tickers ?? [],
        pairs,
        pairCount: pairs.length,
      };
    });
  }, [portfolios]);

  if (metaError) {
    return (
      <div className="p-6 space-y-6">
        <div>
          <h1 className="text-2xl font-bold">Market Scanner</h1>
        </div>
        <div className="rounded-lg border border-destructive/50 bg-destructive/10 px-4 py-3 text-destructive text-sm">
          <p className="font-medium">Failed to load stock data.</p>
          <p className="mt-1 opacity-90">{metaError.message}</p>
          <p className="mt-2 text-xs opacity-75">
            Ensure the price service is running (GRPC_ENDPOINT) and the stock_metadata table is populated.
          </p>
        </div>
      </div>
    );
  }

  if (metaLoading || !metadata) {
    return (
      <div className="p-6 space-y-6">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  return (
    <div className="p-6 flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-bold">Market Scanner</h1>
        <p className="text-muted-foreground">
          Scan symbols that meet your technical conditions. Use filters to narrow the universe, then run the scan.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-[280px_1fr]">
        <aside className="space-y-4">
          <ScannerSidebar metadata={metadata} portfolioOptions={portfolioOptions} />
        </aside>
        <ScannerMain metadata={metadata} portfolioOptions={portfolioOptions} />
      </div>
    </div>
  );
}
