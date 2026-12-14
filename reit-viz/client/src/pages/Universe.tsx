// Reconstructed from recovered-bundle/Universe-s8lkGiqo.js on 2026-06-11

import { useClassTaxonomy, ALL_CLASS_KEYS, visibleClassKey } from "@/lib/classLevels";
import { useState, useMemo, useEffect, useRef, useCallback } from "react";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { useUniverse } from "@/lib/universeContext";
import { useReclassificationOverrides } from "@/lib/reclassificationOverrides";
import type { ClassificationField } from "@/lib/reclassificationOverrides";
import { useExcludedTickers } from "@/lib/excludedTickers";
import { CLASSIFICATION_KEYS } from "@/lib/dataService";
import { usePageState } from "@/lib/pageState";
import {
  Globe,
  Check,
  X,
  RotateCcw,
  Pencil,
  Download,
  Upload,
  Trash2,
  EyeOff,
  ChevronUp,
  ChevronDown,
  RefreshCw,
  Loader2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { ClassificationFilters } from "@/lib/classificationFilters";
import { FilterDropdown } from "@/components/ClassificationFilters";
import DefaultEpsPanel from "@/components/DefaultEpsPanel";
import { useBaskets } from "@/lib/useBaskets";
import { ClassOverrideCell } from "@/components/ClassOverrideCell";
import {
  importClassificationOverrides,
  resetAllClassificationOverrides,
  revertClassificationOverride,
} from "@/lib/reclassificationOverrides";
import { excludeTicker, excludeTickersBulk, restoreExcludedTicker, restoreAllExcluded } from "@/lib/excludedTickers";
import { fmtUsdMM, parseNumericFilter } from "@/lib/numericFilter";
import { Undo2 } from "lucide-react";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { useLastReported, lastReportedFor, reportedCell, shortDay } from "@/lib/lastReported";
import { useFundamentalPeriods, latestPrint } from "@/lib/fundamentalPeriods";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { Hinted } from "@/components/Hinted";
import type { Hint } from "@/lib/hints/types";
import { UNIVERSE_COLS, UNIVERSE_GROUP_BY } from "@/lib/universeColumns";
import { usePersistedState } from "@/lib/persistedState";
import { useCollapsedGroups } from "@/lib/useCollapsedGroups";
import { allGroupKeys, buildClassGroups, flattenGroups, pathKeysOf, type GroupNode, type GroupSum } from "@/lib/universeGroups";
import { AddTagColumnButton, TagCell, TagColumnLabel, TagColumnMenu, TagValueDatalists } from "@/components/TagColumns";
import { isTagKey, tagColumnIdOf, tagFilterKey, tagValueOf, useTagColumns, useTagVersion } from "@/lib/tickerTags";

export default function Universe() {
  const {
    filters,
    setFilters,
    search,
    setSearch,
    manualTickers,
    setManualTickers,
    nationFilter,
    setNationFilter,
    exchangeFilter,
    setExchangeFilter,
    universeBasketId,
    setUniverseBasketId,
    universeBasketName,
    nationOf,
    exchangeOf,
    nationOptions,
    exchangeOptions,
    advFilter,
    setAdvFilter,
    fundamentalsOnly,
    setFundamentalsOnly,
    coveredTickers,
    reportedWithinDays,
    setReportedWithinDays,
    advWindow,
    setAdvWindow,
    advValueOf,
    advMap,
    adv30Map,
    advLoading,
    refreshAdv,
    isFiltered,
    filteredCount,
    totalCount,
    allTickers,
    rawTickers,
    filteredTickersList,
    clearAll,
  } = useUniverse();

  const { baskets } = useBaskets();
  const overrides = useReclassificationOverrides();
  const overrideCount = Object.keys(overrides).length;

  const { activeOverrideCount, inertOverrideCount } = useMemo(() => {
    if (overrideCount === 0)
      return { activeOverrideCount: 0, inertOverrideCount: 0 };
    const tickerSet = new Set(allTickers.map((t: any) => t.ticker));
    let active = 0;
    let inert = 0;
    for (const ticker of Object.keys(overrides)) {
      tickerSet.has(ticker) ? active++ : inert++;
    }
    return { activeOverrideCount: active, inertOverrideCount: inert };
  }, [overrides, overrideCount, allTickers]);

  const excludedTickers = useExcludedTickers("workbook");
  const [showExcluded, setShowExcluded] = useState(false);
  const [excludeInput, setExcludeInput] = useState("");
  const [excludeInvalid, setExcludeInvalid] = useState(false);

  const addExclusion = () => {
    const sym = excludeInput.trim().toUpperCase();
    if (!sym) return;
    if (!allTickers.some((t: any) => String(t.ticker).toUpperCase() === sym)) {
      setExcludeInvalid(true);
      return;
    }
    if (!excludedTickers.has(sym)) excludeTicker("workbook", sym);
    setExcludeInput("");
    setExcludeInvalid(false);
  };

  // Workbook tickers (not already hidden) whose 90-day $ ADV does NOT match the
  // active liquidity filter — the candidates for a one-click bulk exclude.
  const advFilterPredicate = useMemo(() => parseNumericFilter(advFilter), [advFilter]);
  const offFilterTickers = useMemo(() => {
    if (!advFilterPredicate) return [] as typeof allTickers;
    return allTickers.filter((t: any) => {
      const sym = String(t.ticker).toUpperCase();
      if (excludedTickers.has(sym)) return false;
      return !advFilterPredicate(advValueOf(sym));
    });
  }, [advFilterPredicate, allTickers, advValueOf, excludedTickers]);

  const excludeOffFilter = () => {
    if (offFilterTickers.length === 0) return;
    const ok = window.confirm(
      `Hide ${offFilterTickers.length} ticker(s) whose ${advWindow}-day $ ADV does not match "${advFilter.trim()}"?\n\n` +
        `They will be excluded from EVERY tab (Ranking, Scatter, Valuation, etc.).\n` +
        `Restorable any time from the Exclusions panel above.`,
    );
    if (!ok) return;
    excludeTickersBulk("workbook", offFilterTickers.map((t: any) => t.ticker));
  };

  // Workbook tickers (not already hidden) whose nation is NOT in the active
  // nation whitelist (includes names with unknown nation) — candidates for a
  // one-click bulk exclude, mirroring the $ ADV off-filter button.
  const offFilterNationTickers = useMemo(() => {
    if (nationFilter.size === 0) return [] as typeof allTickers;
    return allTickers.filter((t: any) => {
      const sym = String(t.ticker).toUpperCase();
      if (excludedTickers.has(sym)) return false;
      const n = nationOf(sym);
      return !(n != null && nationFilter.has(n));
    });
  }, [nationFilter, allTickers, nationOf, excludedTickers]);

  const excludeOffFilterNations = () => {
    if (offFilterNationTickers.length === 0) return;
    const sel = [...nationFilter].join(", ");
    const ok = window.confirm(
      `Hide ${offFilterNationTickers.length} ticker(s) whose nation is not ${sel}?\n\n` +
        `They will be excluded from EVERY tab (Ranking, Scatter, Valuation, etc.).\n` +
        `Restorable any time from the Exclusions panel above.`,
    );
    if (!ok) return;
    excludeTickersBulk("workbook", offFilterNationTickers.map((t: any) => t.ticker));
  };

  // Workbook tickers (not already hidden) whose exchange is NOT in the active
  // exchange whitelist (includes names with unknown exchange) — candidates for a
  // one-click bulk exclude, mirroring the nation off-filter button.
  const offFilterExchangeTickers = useMemo(() => {
    if (exchangeFilter.size === 0) return [] as typeof allTickers;
    return allTickers.filter((t: any) => {
      const sym = String(t.ticker).toUpperCase();
      if (excludedTickers.has(sym)) return false;
      const x = exchangeOf(sym);
      return !(x != null && exchangeFilter.has(x));
    });
  }, [exchangeFilter, allTickers, exchangeOf, excludedTickers]);

  const excludeOffFilterExchanges = () => {
    if (offFilterExchangeTickers.length === 0) return;
    const sel = [...exchangeFilter].join(", ");
    const ok = window.confirm(
      `Hide ${offFilterExchangeTickers.length} ticker(s) whose exchange is not ${sel}?\n\n` +
        `They will be excluded from EVERY tab (Ranking, Scatter, Valuation, etc.).\n` +
        `Restorable any time from the Exclusions panel above.`,
    );
    if (!ok) return;
    excludeTickersBulk("workbook", offFilterExchangeTickers.map((t: any) => t.ticker));
  };

  // Workbook (pre-override) classification per ticker: the baseline that decides
  // whether an edited value is an override or a return to the default.
  const baseClassMap = useMemo(() => {
    const map = new Map<string, any>();
    for (const ticker of rawTickers) map.set((ticker as any).ticker, ticker);
    return map;
  }, [rawTickers]);

  const availableValues = useMemo(() => {
    const sets: Record<string, Set<string>> = {
      economy: new Set(),
      sector: new Set(),
      subsector: new Set(),
      industryGroup: new Set(),
      industry: new Set(),
      subindustry: new Set(),
    };
    for (const ticker of allTickers) {
      for (const key of CLASSIFICATION_KEYS) {
        const val = (ticker as any)[key];
        if (val) sets[key].add(val);
      }
    }
    const result: Record<string, string[]> = {};
    for (const key of CLASSIFICATION_KEYS) {
      result[key] = [...sets[key]].sort((a, b) => a.localeCompare(b));
    }
    return result;
  }, [allTickers]);

  const [sortCol, setSortCol] = useState("ticker");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const handleSort = (col: string) => {
    if (sortCol === col) {
      setSortDir(sortDir === "asc" ? "desc" : "asc");
    } else {
      setSortCol(col);
      setSortDir("asc");
    }
  };

  const advOf = (ticker: string): number | null =>
    advMap.get(String(ticker).toUpperCase())?.dollarVolMM ?? null;
  const adv30Of = (ticker: string): number | null =>
    adv30Map.get(String(ticker).toUpperCase())?.advUsdMM ?? null;

  // Per-column filters: a view filter on this table only (the master universe
  // filters above still define what every other tab sees). Nation / Exchange /
  // $ ADV live outside the row, so the column set is rebuilt with those maps.
  // Classification levels the loaded data distinguishes (4 for Bloomberg BICS).
  const tax = useClassTaxonomy();
  // Group by a classification level (docs/universe-group-by-plan.md). Nested =
  // every level from the top down to the picked one; off = that level only.
  const [groupByRaw, setGroupBy] = usePersistedState<string>("reit-viz:universe:groupBy", "none");
  const [groupNested, setGroupNested] = usePersistedState<boolean>("reit-viz:universe:groupNested", true);
  // A saved level the data hides (Subsector under BICS) shows as its visible twin.
  const groupBy: string =
    groupByRaw === "none" || !(ALL_CLASS_KEYS as string[]).includes(groupByRaw) ? "none" : visibleClassKey(groupByRaw, tax);
  const groupLevels = useMemo<string[]>(() => {
    if (groupBy === "none") return [];
    const at = tax.keys.indexOf(groupBy as (typeof tax.keys)[number]);
    if (at < 0) return [];
    return groupNested ? tax.keys.slice(0, at + 1) : [groupBy];
  }, [groupBy, groupNested, tax]);
  const groups = useCollapsedGroups("reit-viz:universe:collapsed-v1");
  // Reported: the latest actual earnings report (FMP calendar actuals, kept current
  // server-side every 6h — lib/lastReported), uploaded fundamentals in the tooltip.
  const fundPeriods = useFundamentalPeriods();
  const lastPrintOf = useCallback((t: string) => latestPrint(fundPeriods, t), [fundPeriods]);
  const lastRep = useLastReported();
  const reportedOf = useCallback((t: string) => reportedCell(lastReportedFor(lastRep, t), lastPrintOf(t)), [lastRep, lastPrintOf]);
  // Custom tag columns (docs/custom-tags-plan.md): shared with Universe › Global.
  const tagColumns = useTagColumns();
  const tagVersion = useTagVersion();
  const universeFilterColumns = useMemo<FilterColumn<any>[]>(() => {
    const cls = (key: string, _label: string): FilterColumn<any> => ({ key, type: "cat", label: tax.label(key), get: (r: any) => r[key] || null });
    return [
      { key: "ticker", type: "text", label: "Ticker", get: (r: any) => r.ticker },
      { key: "name", type: "text", label: "Name", get: (r: any) => r.name },
      { key: "nation", type: "cat", label: "Nation", get: (r: any) => nationOf(r.ticker) || null },
      { key: "exchange", type: "cat", label: "Exchange", get: (r: any) => exchangeOf(r.ticker) || null },
      { key: "advUsd", type: "num", label: UNIVERSE_COLS.advUsd.label, scale: 1e6, get: (r: any) => advMap.get(String(r.ticker).toUpperCase())?.dollarVolMM ?? null },
      { key: "advUsd30", type: "num", label: UNIVERSE_COLS.advUsd30.label, scale: 1e6, get: (r: any) => adv30Map.get(String(r.ticker).toUpperCase())?.advUsdMM ?? null },
      { key: "reported", type: "date", label: UNIVERSE_COLS.reported.label, get: (r: any) => reportedOf(r.ticker).date },
      ...ALL_CLASS_KEYS.filter((k) => tax.isVisible(k)).map((k) => cls(k, k)),
      ...tagColumns.map((c): FilterColumn<any> => ({ key: tagFilterKey(c.id), type: "cat", label: c.name, get: (r: any) => tagValueOf(r, c.id) ?? null })),
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nationOf, exchangeOf, advMap, adv30Map, tax, reportedOf, tagColumns, tagVersion]);
  const cf = useColumnFilters(universeFilterColumns, { persistKey: "universe" });

  // ── Workspace save/restore: this page's OWN view state only. The master
  // universe filters (class/search/manual/geo/basket/ADV) are saved globally. ──
  const serializeUniversePage = useCallback(() => ({
    sortCol, sortDir, showExcluded, colFilters: cf.filters, groupBy: groupByRaw, groupNested,
  }), [sortCol, sortDir, showExcluded, cf.filters, groupByRaw, groupNested]);
  const restoreUniversePage = useCallback((state: any) => {
    if (!state) return;
    if (typeof state.sortCol === "string") setSortCol(state.sortCol);
    if (state.sortDir === "asc" || state.sortDir === "desc") setSortDir(state.sortDir);
    if (typeof state.showExcluded === "boolean") setShowExcluded(state.showExcluded);
    if (state.colFilters !== undefined) cf.setAll(state.colFilters);
    if (typeof state.groupBy === "string") setGroupBy(state.groupBy);
    if (typeof state.groupNested === "boolean") setGroupNested(state.groupNested);
  }, [cf.setAll, setGroupBy, setGroupNested]);
  useWorkspaceTab("universe-page", serializeUniversePage, restoreUniversePage);
  // baseRows = master-universe-filtered list; column filters on top, then sort.
  const baseRows = filteredTickersList as any[];
  const colFilteredRows = useMemo(() => cf.apply(baseRows), [cf.apply, baseRows]);

  const sortedRows = useMemo(() => {
    const rows = [...colFilteredRows];
    if (sortCol === "advUsd" || sortCol === "advUsd30") {
      // Numeric sort; unknown ($ ADV missing) always sinks to the bottom.
      const valOf = sortCol === "advUsd30" ? adv30Of : advOf;
      rows.sort((a: any, b: any) => {
        const av = valOf(a.ticker);
        const bv = valOf(b.ticker);
        const aMissing = av == null || !Number.isFinite(av);
        const bMissing = bv == null || !Number.isFinite(bv);
        if (aMissing && bMissing) return 0;
        if (aMissing) return 1;
        if (bMissing) return -1;
        const cmp = (av as number) - (bv as number);
        return sortDir === "asc" ? cmp : -cmp;
      });
      return rows;
    }
    // Tag columns: untagged names sink to the bottom either way.
    if (isTagKey(sortCol)) {
      const id = tagColumnIdOf(sortCol);
      rows.sort((a: any, b: any) => {
        const av = tagValueOf(a, id);
        const bv = tagValueOf(b, id);
        if (!av && !bv) return 0;
        if (!av) return 1;
        if (!bv) return -1;
        const cmp = av.localeCompare(bv);
        return sortDir === "asc" ? cmp : -cmp;
      });
      return rows;
    }
    // Nation / Exchange live in the geo map (not on the row), so read via accessor.
    const strOf =
      sortCol === "nation"
        ? (r: any) => nationOf(r.ticker) || ""
        : sortCol === "exchange"
          ? (r: any) => exchangeOf(r.ticker) || ""
          : sortCol === "reported"
            ? (r: any) => reportedOf(r.ticker).date || ""
            : (r: any) => r[sortCol] || "";
    rows.sort((a: any, b: any) => {
      const aVal = strOf(a).toLowerCase();
      const bVal = strOf(b).toLowerCase();
      const cmp = aVal < bVal ? -1 : aVal > bVal ? 1 : 0;
      return sortDir === "asc" ? cmp : -cmp;
    });
    return rows;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [colFilteredRows, sortCol, sortDir, advMap, adv30Map, nationOf, exchangeOf, reportedOf, tagVersion]);

  const filteredSet = useMemo(
    () => new Set(filteredTickersList.map((t: any) => t.ticker)),
    [filteredTickersList]
  );

  // The group tree, built from the rows the table shows (after both filter
  // kinds), in the table's sort. Sorted by a $ ADV column, groups follow their total.
  const groupTree = useMemo(() => {
    if (groupLevels.length === 0) return null;
    return buildClassGroups(sortedRows, groupLevels, {
      sums: {
        advUsd: (r: any) => advOf(r.ticker),
        advUsd30: (r: any) => adv30Of(r.ticker),
        // Rows whose 90-day figure is the static Global estimate (drawn "~" in the row).
        advEst: (r: any) => (advMap.get(String(r.ticker).toUpperCase())?.source === "global" ? 1 : null),
      },
      order: sortCol === "advUsd" || sortCol === "advUsd30" ? { sum: sortCol, dir: sortDir } : undefined,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sortedRows, groupLevels, advMap, adv30Map, sortCol, sortDir]);
  const groupDraw = useMemo(() => (groupTree ? flattenGroups(groupTree, groups.isCollapsed) : null), [groupTree, groups.isCollapsed]);
  const groupKeys = useMemo(() => (groupTree ? allGroupKeys(groupTree) : []), [groupTree]);

  // After a reclassification the row may move (to another group, or in the
  // sort): open its new group, scroll to it, flash it for a moment.
  const [flashTicker, setFlashTicker] = useState<string | null>(null);
  const onClassCommitted = useCallback((row: any, field: string, value: string) => {
    if (groupLevels.includes(field)) groups.expand(pathKeysOf({ ...row, [field]: value }, groupLevels));
    setFlashTicker(String(row.ticker));
  }, [groupLevels, groups.expand]);
  useEffect(() => {
    if (!flashTicker) return;
    const t = window.setTimeout(() => setFlashTicker(null), 1600);
    return () => window.clearTimeout(t);
  }, [flashTicker]);
  useEffect(() => {
    if (!flashTicker) return;
    document.querySelector(`[data-testid="universe-row-${CSS.escape(flashTicker)}"]`)?.scrollIntoView({ block: "nearest" });
  }, [flashTicker, groupDraw, sortedRows]);

  const classColumns: { key: ClassificationField; label: string }[] = (ALL_CLASS_KEYS as ClassificationField[])
    .filter((k) => tax.isVisible(k)).map((k) => ({ key: k, label: tax.label(k) }));

  // Called as a plain render function (not <SortableHeader/>): a component
  // declared inside the page body remounts every render, which would close the
  // column-filter popover on each keystroke.
  const SortableHeader = ({
    col,
    label,
    className = "",
    hint,
    align = "left",
  }: {
    col: string;
    label: string;
    className?: string;
    /** Plain-English hover definition (lib/universeColumns). */
    hint?: Hint;
    align?: "left" | "right";
  }) => {
    const text = (
      <span className="inline-flex items-center gap-0.5">
        {label}
        {sortCol === col &&
          (sortDir === "asc" ? (
            <ChevronUp className="w-2.5 h-2.5" />
          ) : (
            <ChevronDown className="w-2.5 h-2.5" />
          ))}
      </span>
    );
    const filter = <ColumnFilterButton cf={cf} columnKey={col} rows={baseRows} />;
    const labelled = hint ? <Hinted id={`universe-col-${col}`} hint={hint} span>{text}</Hinted> : text;
    return (
      <th
        key={col}
        data-col={col}
        className={`${align === "right" ? "text-right" : "text-left"} py-1.5 px-2 font-medium cursor-pointer hover:text-foreground select-none ${className}`}
        onClick={() => handleSort(col)}
      >
        <span className="inline-flex items-center gap-1">
          {align === "right" ? <>{filter}{labelled}</> : <>{labelled}{filter}</>}
        </span>
      </th>
    );
  };

  const handleExportOverrides = () => {
    const blob = new Blob([JSON.stringify(overrides, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    const date = new Date().toISOString().slice(0, 10);
    a.download = `reit-viz-classification-overrides-${date}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const fileInputRef = useRef<HTMLInputElement>(null);
  const handleImportClick = () => fileInputRef.current?.click();
  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file)
      try {
        const text = await file.text();
        const parsed = JSON.parse(text);
        const mode = window.confirm(
          `Click OK to MERGE imported overrides with existing ones.\nClick Cancel to REPLACE all existing overrides.`
        )
          ? "merge"
          : "replace";
        importClassificationOverrides(parsed, mode);
      } catch (err: any) {
        window.alert(`Failed to import: ${err?.message || String(err)}`);
      } finally {
        if (fileInputRef.current) fileInputRef.current.value = "";
      }
  };

  const handleResetOverrides = () => {
    if (overrideCount !== 0 &&
      window.confirm(
        `Reset all ${overrideCount} reclassification override(s) — Workbook and Global names — back to their source values?`
      )
    ) {
      resetAllClassificationOverrides();
    }
  };

  // One ticker row; `depth` > 0 when it sits under group headers (indents the ticker).
  const renderRow = (ticker: any, rowIdx: number, depth = 0) => {
    const inFiltered = filteredSet.has(ticker.ticker);
    const tickerOverrides = overrides[ticker.ticker];
    const hasOverrides = !!tickerOverrides && Object.keys(tickerOverrides).length > 0;
    return (
      <tr
        key={ticker.ticker}
        className={`border-b border-border/30 transition-colors ${flashTicker === ticker.ticker ? "bg-primary/20" : rowIdx % 2 === 0 ? "bg-card/30" : ""} ${inFiltered ? "hover:bg-accent/30" : "opacity-40"}`}
        data-testid={`universe-row-${ticker.ticker}`}
      >
        <td className="py-1 px-2 text-center">
          {inFiltered && <Check className="w-3 h-3 text-primary" />}
        </td>
        <td
          className="py-1 px-2 font-mono font-bold text-foreground whitespace-nowrap"
          style={depth > 0 ? { paddingLeft: 8 + (depth - 1) * 16 } : undefined}
        >
          {ticker.ticker}
          <OpenInChartsButton
            ticker={ticker.ticker}
            source="Universe · Workbook"
            className="ml-1.5"
            testId={`universe-open-charts-${ticker.ticker}`}
          />
          {(() => {
            const key = String(ticker.ticker).toUpperCase();
            const delisted =
              advMap.get(key)?.delisted === true || adv30Map.get(key)?.delisted === true;
            return delisted ? (
              <span
                className="ml-1.5 align-middle text-[8px] font-sans font-medium uppercase tracking-wide px-1 py-px rounded bg-rose-500/15 text-rose-800 dark:text-rose-400 border border-rose-500/30"
                title="No live market data — Yahoo reports this symbol as delisted"
              >
                delisted
              </span>
            ) : null;
          })()}
        </td>
        <td className="py-1 px-2 truncate max-w-[200px]" title={ticker.name}>
          {ticker.name}
        </td>
        {(() => {
          const nation = nationOf(ticker.ticker);
          return (
            <td className="py-1 px-2 text-muted-foreground truncate max-w-[120px]" title={nation || ""}>
              {nation || <span className="opacity-50 italic">—</span>}
            </td>
          );
        })()}
        {(() => {
          const exch = exchangeOf(ticker.ticker);
          return (
            <td className="py-1 px-2 text-muted-foreground truncate max-w-[120px]" title={exch || ""}>
              {exch || <span className="opacity-50 italic">—</span>}
            </td>
          );
        })()}
        {(() => {
          const info = advMap.get(String(ticker.ticker).toUpperCase());
          const dv = info?.dollarVolMM ?? null;
          const hasDv = dv != null && Number.isFinite(dv);
          const isEstimate = info?.source === "global";
          const shares =
            info?.adv != null && Number.isFinite(info.adv)
              ? `${info.adv.toFixed(2)}M sh/day`
              : null;
          const cur = info?.currency ?? null;
          const px =
            info?.price != null && Number.isFinite(info.price)
              ? (cur && cur !== "USD" ? `${info.price.toFixed(2)} ${cur}` : `$${info.price.toFixed(2)}`)
              : null;
          // Non-US names are quoted in a local currency and converted to USD.
          const curNote = cur && cur !== "USD" ? ` · quoted in ${cur} → USD` : "";
          const title = !hasDv
            ? "No $ ADV data for this ticker"
            : info?.source === "yahoo90"
              ? `90-day ADV (Yahoo): ${fmtUsdMM(dv)}` +
                (shares ? ` · ${shares}` : "") +
                (px ? ` × ${px}` : "") +
                curNote +
                (info?.asOf ? ` · as of ${info.asOf}` : "") +
                (info?.days ? ` · ${info.days} bars` : "")
              : `Estimate (global dataset): ${fmtUsdMM(dv)}` +
                (shares ? ` · ${shares}` : "") +
                (px ? ` × ${px}` : "") +
                " · live 90-day figure pending";
          return (
            <td
              className={`py-1 px-2 text-right font-mono tabular-nums ${
                !hasDv
                  ? "text-muted-foreground"
                  : isEstimate
                    ? "text-muted-foreground italic"
                    : "text-foreground"
              }`}
              title={title}
            >
              {hasDv ? (isEstimate ? "~" : "") + fmtUsdMM(dv) : "—"}
            </td>
          );
        })()}
        {(() => {
          const e30 = adv30Map.get(String(ticker.ticker).toUpperCase());
          const dv30 = e30?.advUsdMM ?? null;
          const has30 = dv30 != null && Number.isFinite(dv30);
          const sh30 =
            e30?.advShares != null && Number.isFinite(e30.advShares)
              ? `${e30.advShares.toFixed(2)}M sh/day`
              : null;
          const cur30 = e30?.currency ?? null;
          const px30 =
            e30?.lastClose != null && Number.isFinite(e30.lastClose)
              ? (cur30 && cur30 !== "USD" ? `${e30.lastClose.toFixed(2)} ${cur30}` : `$${e30.lastClose.toFixed(2)}`)
              : null;
          const curNote30 = cur30 && cur30 !== "USD" ? ` · quoted in ${cur30} → USD` : "";
          return (
            <td
              className={`py-1 px-2 text-right font-mono tabular-nums ${has30 ? "text-foreground" : "text-muted-foreground"}`}
              title={
                has30
                  ? `30-day ADV (Yahoo): ${fmtUsdMM(dv30)}` +
                    (sh30 ? ` · ${sh30}` : "") +
                    (px30 ? ` × ${px30}` : "") +
                    curNote30 +
                    (e30?.asOf ? ` · as of ${e30.asOf}` : "") +
                    (e30?.days ? ` · ${e30.days} bars` : "")
                  : "No live 30-day ADV for this ticker"
              }
            >
              {has30 ? fmtUsdMM(dv30) : "—"}
            </td>
          );
        })()}
        {(() => {
          const rc = reportedOf(ticker.ticker);
          return (
            <td className="py-1 px-2 font-mono" data-testid={`universe-fund-${ticker.ticker}`} title={rc.title}>
              {rc.label ? (
                <span className="whitespace-nowrap">
                  <span className="px-1 rounded bg-primary/10 text-primary">{rc.label}</span>
                  {rc.date && <span className="ml-1 text-[10px] text-muted-foreground">{shortDay(rc.date)}</span>}
                  {rc.uploadBehind && <span className="ml-1 text-[10px] text-amber-400" title="Uploaded fundamentals are behind this report">●</span>}
                </span>
              ) : <span className="opacity-50 italic">—</span>}
            </td>
          );
        })()}
        {classColumns.map(({ key }) => (
          <ClassOverrideCell
            key={key}
            overrideKey={ticker.ticker}
            field={key}
            value={ticker[key] || ""}
            base={baseClassMap.get(ticker.ticker)?.[key] || ""}
            overridden={!!tickerOverrides && tickerOverrides[key] !== undefined}
            listId={`class-values-${key}`}
            note="Also changes this name on the Global tab"
            testId={`universe-class-${ticker.ticker}-${key}`}
            onCommitted={(field, value) => onClassCommitted(ticker, field, value)}
          />
        ))}
        {tagColumns.map((c) => (
          <TagCell
            key={c.id}
            row={ticker}
            column={c}
            listId={`universe-tag-values-${c.id}`}
            testId={`universe-tag-${ticker.ticker}-${c.id}`}
          />
        ))}
        <td />
        <td className="py-1 px-2 text-center">
          <div className="inline-flex items-center gap-1.5">
            {hasOverrides && (
              <button
                type="button"
                onClick={() => {
                  window.confirm(
                    `Revert all reclassification overrides for ${ticker.ticker}?`
                  ) && revertClassificationOverride(ticker.ticker);
                }}
                className="text-muted-foreground hover:text-foreground"
                title={`Revert ${ticker.ticker} to workbook defaults`}
              >
                <RotateCcw className="w-3 h-3" />
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                window.confirm(
                  `Hide ${ticker.ticker} from the universe?\n\nIt will be excluded from EVERY tab (Ranking, Scatter, Valuation, etc.).\nRestorable from the Universe page header.`
                ) && excludeTicker("workbook", ticker.ticker);
              }}
              className="text-muted-foreground hover:text-red-700 dark:hover:text-red-400"
              title={`Hide ${ticker.ticker} from all tabs`}
            >
              <Trash2 className="w-3 h-3" />
            </button>
          </div>
        </td>
      </tr>
    );
  };

  // A group header: the levels it stands for, the count, and the $ ADV totals
  // under their columns (docs/universe-group-by-plan.md §4.1).
  const renderGroupHeader = (node: GroupNode<any>, depth: number) => {
    const folded = groups.isCollapsed(node.key);
    const estimates = node.sums.advEst?.known ?? 0;
    const head = node.trail.slice(0, -1);
    const last = node.trail[node.trail.length - 1];
    const sumCell = (sum: GroupSum | undefined, label: string, est: number, testId: string) => {
      const has = !!sum && sum.known > 0;
      return (
        <td
          className={`py-1 px-2 text-right font-mono tabular-nums ${has ? (est > 0 ? "text-muted-foreground italic" : "text-foreground/80") : "text-muted-foreground"}`}
          title={has
            ? `Total ${label} of the ${sum!.known} of ${node.count} name(s) that have one${est > 0 ? ` (${est} of them static estimates)` : ""}`
            : `No ${label} for these names`}
          data-testid={testId}
        >
          {has ? (est > 0 ? "~" : "") + fmtUsdMM(sum!.total) : "—"}
        </td>
      );
    };
    return (
      <tr
        key={`group:${node.key}`}
        className="bg-muted/40 border-y border-border cursor-pointer select-none hover:bg-muted/60"
        onClick={() => groups.toggle(node.key)}
        data-testid="universe-grouprow"
        data-group-key={node.key}
        data-depth={depth}
        data-count={node.count}
        data-collapsed={folded ? "true" : undefined}
      >
        <td
          colSpan={5}
          className="py-1 pr-2 text-left text-[11px] font-semibold text-foreground/90"
          style={{ paddingLeft: 8 + depth * 16 }}
          title={node.levels.map((l, i) => `${tax.label(l)}: ${node.values[i]}`).join("\n")}
        >
          <span className="inline-block w-3 text-muted-foreground">{folded ? "▸" : "▾"}</span>
          {head.length > 0 && <span className="font-normal text-muted-foreground">{head.join(" › ")} › </span>}
          <span data-testid="universe-grouprow-name">{last}</span>
          <span className="font-normal text-muted-foreground" data-testid="universe-grouprow-count"> · {node.count}</span>
        </td>
        {sumCell(node.sums.advUsd, UNIVERSE_COLS.advUsd.label, estimates, "universe-grouprow-adv90")}
        {sumCell(node.sums.advUsd30, UNIVERSE_COLS.advUsd30.label, 0, "universe-grouprow-adv30")}
        <td colSpan={3 + classColumns.length + tagColumns.length} />
      </tr>
    );
  };

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <div className="px-3 py-2 border-b border-border bg-card/50 space-y-2">
        <div className="flex items-center gap-2">
          <Globe className="w-4 h-4 text-primary" />
          <span className="text-xs font-bold tracking-tight">MASTER UNIVERSE</span>
          <span className="text-[10px] text-muted-foreground">
            Controls ticker universe for all tabs marked with a filter dot in the navbar
          </span>
        </div>
        <ClassificationFilters
          filters={filters}
          onFiltersChange={setFilters}
          search={search}
          onSearchChange={setSearch}
          manualTickers={manualTickers}
          onManualTickersChange={setManualTickers}
          filteredCount={filteredCount}
          totalCount={totalCount}
          testIdPrefix="universe"
        >
          <div className="h-4 w-px bg-border mx-0.5" />
          <FilterDropdown
            label="Nation"
            options={nationOptions}
            selected={nationFilter}
            onChange={setNationFilter}
            testId="universe-filter-nation"
          />
          <FilterDropdown
            label="Exchange"
            options={exchangeOptions}
            selected={exchangeFilter}
            onChange={setExchangeFilter}
            testId="universe-filter-exchange"
          />
          <select
            value={universeBasketId}
            onChange={(e) => setUniverseBasketId(e.target.value)}
            className={`h-6 text-[11px] font-mono bg-background border rounded px-1.5 ${universeBasketName ? "border-cyan-500/60 text-cyan-400" : "border-border"}`}
            title="Restrict the whole app's universe to a saved basket — every tab that follows the universe (Ranking, Screener, Scatter, Performance, …) will only see the basket's tickers"
            data-testid="universe-basket-select"
          >
            <option value="">Basket: none</option>
            {baskets.map((b) => (
              <option key={b.id} value={b.id}>Basket: {b.name} ({b.tickers.length})</option>
            ))}
          </select>
          {nationFilter.size > 0 && offFilterNationTickers.length > 0 && (
            <button
              type="button"
              onClick={excludeOffFilterNations}
              className="inline-flex items-center gap-1 h-6 px-2 text-[10px] font-mono rounded border border-red-500/40 text-red-700 dark:text-red-400 hover:bg-red-500/10"
              title={`Hide the ${offFilterNationTickers.length} ticker(s) whose nation is not ${[...nationFilter].join(", ")} from every tab (restorable from the Exclusions panel)`}
              data-testid="universe-exclude-offfilter-nation"
            >
              <EyeOff className="w-3 h-3" />
              Hide {offFilterNationTickers.length} off-nation
            </button>
          )}
          {exchangeFilter.size > 0 && offFilterExchangeTickers.length > 0 && (
            <button
              type="button"
              onClick={excludeOffFilterExchanges}
              className="inline-flex items-center gap-1 h-6 px-2 text-[10px] font-mono rounded border border-red-500/40 text-red-700 dark:text-red-400 hover:bg-red-500/10"
              title={`Hide the ${offFilterExchangeTickers.length} ticker(s) whose exchange is not ${[...exchangeFilter].join(", ")} from every tab (restorable from the Exclusions panel)`}
              data-testid="universe-exclude-offfilter-exchange"
            >
              <EyeOff className="w-3 h-3" />
              Hide {offFilterExchangeTickers.length} off-exchange
            </button>
          )}
          <div className="h-4 w-px bg-border mx-0.5" />
          <div
            className="relative flex items-center"
            title={
              "Liquidity filter on $ ADV (average daily dollar volume, in $ millions).\n" +
              "Examples:  >5  (at least $5M/day) ·  5-50  (range) ·  <100  (below $100M/day).\n" +
              "Use the 90d/30d toggle to pick which window the filter (and bulk-exclude) targets.\n" +
              "Applies to every tab. Names with no $ ADV data are hidden while this filter is active."
            }
          >
            <span className="text-[10px] font-mono text-muted-foreground mr-1 whitespace-nowrap">
              $ ADV
            </span>
            <input
              value={advFilter}
              onChange={(e) => setAdvFilter(e.target.value)}
              placeholder=">5, 5-50, <100"
              className="h-6 px-2 w-36 shrink-0 text-[11px] font-mono bg-background border border-border rounded focus:outline-none focus:ring-1 focus:ring-primary placeholder:text-muted-foreground dark:placeholder:text-muted-foreground/80"
              data-testid="universe-adv-filter"
            />
            {advFilter && (
              <button
                type="button"
                onClick={() => setAdvFilter("")}
                className="absolute right-1 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground text-[11px] leading-none px-0.5"
                title="Clear $ ADV filter"
              >
                ×
              </button>
            )}
          </div>
          <div
            className="inline-flex items-center rounded border border-border overflow-hidden text-[10px] font-mono"
            title="Which ADV window the filter and bulk-exclude target"
          >
            {([90, 30] as const).map((w) => (
              <button
                key={w}
                type="button"
                onClick={() => setAdvWindow(w)}
                className={`px-1.5 h-6 ${
                  advWindow === w
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
                data-testid={`universe-adv-window-${w}`}
                title={`Filter on the ${w}-day $ ADV`}
              >
                {w}d
              </button>
            ))}
          </div>
          <label
            className={`inline-flex items-center gap-1 h-6 px-1.5 rounded border text-[10px] font-mono cursor-pointer select-none ${fundamentalsOnly ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground hover:text-foreground"}`}
            title={`Keep only names that reported earnings ${reportedWithinDays ? `in the last ${reportedWithinDays} days` : "at any point on record"} (FMP report dates, or an uploaded fundamentals print) — applies to every tab`}
          >
            <input type="checkbox" className="h-3 w-3 accent-primary" checked={fundamentalsOnly} onChange={(e) => setFundamentalsOnly(e.target.checked)} data-testid="universe-fundamentals-only" />
            Reported only
            <select
              className="h-4 bg-transparent text-[10px] font-mono border-0 p-0 cursor-pointer focus:outline-none"
              value={reportedWithinDays}
              onChange={(e) => setReportedWithinDays(Number(e.target.value))}
              onClick={(e) => e.stopPropagation()}
              data-testid="universe-reported-window"
              title="Report window"
            >
              {[7, 14, 30, 90, 0].map((d) => <option key={d} value={d}>{d ? `last ${d}d` : "any"}</option>)}
            </select>
            ({coveredTickers ? allTickers.filter((t: any) => coveredTickers.has(String(t.ticker).toUpperCase())).length : "…"})
          </label>
          <button
            type="button"
            onClick={refreshAdv}
            disabled={advLoading}
            className="inline-flex items-center gap-1 h-6 px-1.5 text-[10px] font-mono text-muted-foreground hover:text-foreground disabled:opacity-50"
            title="Recompute $ ADV (30 & 90 day) from the live Yahoo volume feed"
          >
            {advLoading ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : (
              <RefreshCw className="w-3 h-3" />
            )}
            {advLoading ? "ADV…" : "ADV"}
          </button>
          {advFilterPredicate && offFilterTickers.length > 0 && (
            <button
              type="button"
              onClick={excludeOffFilter}
              className="inline-flex items-center gap-1 h-6 px-2 text-[10px] font-mono rounded border border-red-500/40 text-red-700 dark:text-red-400 hover:bg-red-500/10"
              title={`Hide the ${offFilterTickers.length} ticker(s) whose ${advWindow}-day $ ADV doesn't match "${advFilter.trim()}" from every tab (restorable from the Exclusions panel)`}
              data-testid="universe-exclude-offfilter"
            >
              <EyeOff className="w-3 h-3" />
              Hide {offFilterTickers.length} off-filter
            </button>
          )}
        </ClassificationFilters>
        <div className="flex items-center gap-3 text-[11px]">
          {isFiltered ? (
            <div className="flex items-center gap-1.5 px-2 py-1 rounded bg-primary/10 border border-primary/20 text-primary">
              <Check className="w-3 h-3" />
              <span className="font-medium">{filteredCount}</span>
              <span className="text-primary dark:text-primary/75">
                of {totalCount} tickers active across all tabs
              </span>
            </div>
          ) : (
            <div className="flex items-center gap-1.5 px-2 py-1 rounded bg-muted/50 border border-border text-muted-foreground">
              <Globe className="w-3 h-3" />
              <span>All {totalCount} tickers active (no filter)</span>
            </div>
          )}
          {isFiltered && (
            <Button
              variant="ghost"
              size="sm"
              className="h-6 px-2 text-[11px] text-muted-foreground"
              onClick={clearAll}
            >
              <X className="w-3 h-3 mr-0.5" />
              Reset to all
            </Button>
          )}
          <div className="ml-auto flex items-center gap-1.5">
            {overrideCount > 0 && (
              <div
                className="flex items-center gap-1 px-2 py-1 rounded bg-amber-500/10 border border-amber-500/30 text-amber-800 dark:text-amber-400"
                title={
                  inertOverrideCount > 0
                    ? `${activeOverrideCount} reclassified name(s) in this workbook · ${inertOverrideCount} on names outside it (Global-only names edited on the Global tab, or tickers no longer in the workbook — those re-activate if the ticker returns)`
                    : "These tickers have user-edited classifications that override the workbook defaults (the Global tab shows the same edits)"
                }
              >
                <Pencil className="w-3 h-3" />
                <span className="font-medium">{activeOverrideCount}</span>
                <span className="dark:opacity-80">reclassified</span>
                {inertOverrideCount > 0 && (
                  <span className="dark:opacity-70 text-[10px] ml-1">
                    (+{inertOverrideCount} outside workbook)
                  </span>
                )}
              </div>
            )}
            <Button
              variant="ghost"
              size="sm"
              className="h-6 px-2 text-[11px] text-muted-foreground"
              onClick={handleExportOverrides}
              disabled={overrideCount === 0}
              title="Download every reclassification (Workbook + Global names) as JSON"
            >
              <Download className="w-3 h-3 mr-0.5" />
              Export
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="h-6 px-2 text-[11px] text-muted-foreground"
              onClick={handleImportClick}
              title="Load reclassifications (Workbook + Global names) from a JSON file"
            >
              <Upload className="w-3 h-3 mr-0.5" />
              Import
            </Button>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={handleImportFile}
            />
            <Button
              variant="ghost"
              size="sm"
              className="h-6 px-2 text-[11px] text-muted-foreground"
              onClick={handleResetOverrides}
              disabled={overrideCount === 0}
              title="Remove every reclassification, on Workbook AND Global names"
            >
              <RotateCcw className="w-3 h-3 mr-0.5" />
              Reset overrides
            </Button>
          </div>
        </div>
        {/* Default earnings-metric (EPS (Default)) configuration */}
        <DefaultEpsPanel />
        {/* Exclusions management panel */}
        <div className="rounded border border-border bg-card/50">
          <button
            type="button"
            onClick={() => setShowExcluded((v) => !v)}
            className="w-full flex items-center gap-2 px-2 py-1 text-[11px] hover:bg-muted/40"
            title="Manage tickers hidden from every tab"
          >
            <EyeOff className="w-3 h-3 text-red-700 dark:text-red-400" />
            <span className="font-medium">Exclusions</span>
            {excludedTickers.size > 0 && (
              <span className="px-1.5 py-px rounded-full bg-red-500/15 text-red-700 dark:text-red-400 font-mono text-[10px]">
                {excludedTickers.size}
              </span>
            )}
            <span className="text-muted-foreground">hidden from all tabs</span>
            {(showExcluded ? <ChevronUp className="w-3 h-3 ml-auto" /> : <ChevronDown className="w-3 h-3 ml-auto" />)}
          </button>
          {showExcluded && (
            <div className="px-2 py-2 border-t border-border space-y-2">
              {/* Add by symbol */}
              <div className="flex items-center gap-1">
                <input
                  list="exclude-ticker-list"
                  value={excludeInput}
                  onChange={(e) => { setExcludeInput(e.target.value); setExcludeInvalid(false); }}
                  onKeyDown={(e) => { if (e.key === "Enter") addExclusion(); }}
                  placeholder="Add ticker to hide…"
                  className={`h-6 w-44 px-2 text-[11px] font-mono rounded bg-background border focus:outline-none focus:ring-1 focus:ring-primary ${excludeInvalid ? "border-red-500" : "border-border"}`}
                />
                <Button variant="outline" size="sm" className="h-6 px-2 text-[11px]" onClick={addExclusion}>
                  <EyeOff className="w-3 h-3 mr-0.5" /> Hide
                </Button>
                {excludeInvalid && <span className="text-[10px] text-red-700 dark:text-red-400">Unknown ticker</span>}
                {excludedTickers.size > 0 && (
                  <Button
                    variant="ghost" size="sm"
                    className="h-6 px-2 text-[11px] text-muted-foreground ml-auto"
                    onClick={() => { window.confirm(`Restore all ${excludedTickers.size} excluded ticker(s)?`) && restoreAllExcluded("workbook"); }}
                  >
                    <Undo2 className="w-3 h-3 mr-0.5" /> Restore all
                  </Button>
                )}
              </div>
              {/* List */}
              {excludedTickers.size === 0 ? (
                <div className="text-[10px] text-muted-foreground italic">No exclusions — all {totalCount} tickers visible across every tab.</div>
              ) : (
                <div className="flex flex-wrap gap-1">
                  {[...excludedTickers].sort().map((ticker) => (
                    <button
                      key={ticker}
                      type="button"
                      onClick={() => restoreExcludedTicker("workbook", ticker)}
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-background border border-border text-[10px] font-mono hover:border-primary hover:text-primary"
                      title={`Click to restore ${ticker}`}
                    >
                      {ticker}
                      <X className="w-2.5 h-2.5" />
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
        <div className="text-[10px] text-muted-foreground italic">
          Click any classification cell to reclassify. Enter to save, Esc to
          cancel. Edits are shared with the Global tab (same names, same groups,
          auto baskets follow). Click the trash icon on a row to hide that ticker from every
          tab (restorable). <span className="not-italic font-medium">+ Tag</span> at the end of the header adds your own
          tag column: type a value in any cell, then filter by it on any ticker picker. Tags are shared with the Global tab.
        </div>
      </div>
      {CLASSIFICATION_KEYS.map((key) => (
        <datalist key={key} id={`class-values-${key}`}>
          {availableValues[key].map((val) => (
            <option key={val} value={val} />
          ))}
        </datalist>
      ))}
      <TagValueDatalists prefix="universe" />
      <datalist id="exclude-ticker-list">
        {allTickers.map((t: any) => (
          <option key={t.ticker} value={t.ticker}>{t.name}</option>
        ))}
      </datalist>
      <div className="flex-shrink-0 flex flex-wrap items-center gap-3 px-3 py-1 border-b border-border bg-card/60 text-[11px]" data-testid="universe-group-bar">
        <Hinted id="universe-group-by" hint={UNIVERSE_GROUP_BY} span>
          <label className="inline-flex items-center gap-1.5">
            <span className="text-muted-foreground">Group by</span>
            <select
              value={groupBy}
              onChange={(e) => setGroupBy(e.target.value)}
              className="h-6 px-1.5 rounded border border-border bg-background text-[11px] focus:outline-none focus:ring-1 focus:ring-primary"
              data-testid="universe-group-by"
            >
              <option value="none">None</option>
              {tax.keys.map((k) => (
                <option key={k} value={k}>{tax.label(k)}</option>
              ))}
            </select>
          </label>
        </Hinted>
        {groupBy !== "none" && (
          <label
            className="inline-flex items-center gap-1 cursor-pointer"
            title="On: every level from the top down to the one picked. Off: that level only."
          >
            <input
              type="checkbox"
              checked={groupNested}
              onChange={(e) => setGroupNested(e.target.checked)}
              disabled={tax.keys.indexOf(groupBy as (typeof tax.keys)[number]) === 0}
              className="h-3 w-3"
              data-testid="universe-group-nested"
            />
            <span>Nested</span>
          </label>
        )}
        {groupTree && groupTree.length > 0 && (
          <button
            type="button"
            onClick={() => groups.toggleAll(groupKeys)}
            className="h-6 px-2 rounded text-[10px] border border-border text-muted-foreground hover:text-foreground hover:bg-card/80"
            data-testid="universe-collapse-all"
          >
            {groups.allCollapsed(groupKeys) ? "Expand all" : "Collapse all"}
          </button>
        )}
        {groupTree && (
          <span className="text-[10px] text-muted-foreground" data-testid="universe-group-summary">
            {groupKeys.length} group{groupKeys.length === 1 ? "" : "s"} · {sortedRows.length} name{sortedRows.length === 1 ? "" : "s"}
          </span>
        )}
      </div>
      <ColumnFilterBar cf={cf} shown={sortedRows.length} total={baseRows.length} className="flex-shrink-0 px-3 py-1 border-b border-border bg-card/60" />
      <div className="flex-1 overflow-auto">
        <table className="w-full text-[11px]">
          <thead className="sticky top-0 bg-card z-20 border-b border-border text-muted-foreground [&_th]:bg-card">
            <tr>
              <th className="w-8 py-1.5 px-2" />
              {SortableHeader({ col: "ticker", label: "Ticker", className: "w-20" })}
              {SortableHeader({ col: "name", label: "Name" })}
              {SortableHeader({ col: "nation", label: "Nation", className: "w-24" })}
              {SortableHeader({ col: "exchange", label: "Exchange", className: "w-24" })}
              {SortableHeader({ col: "advUsd", label: UNIVERSE_COLS.advUsd.label, hint: UNIVERSE_COLS.advUsd.hint, align: "right", className: "w-24" })}
              {SortableHeader({ col: "advUsd30", label: UNIVERSE_COLS.advUsd30.label, hint: UNIVERSE_COLS.advUsd30.hint, align: "right", className: "w-24" })}
              {SortableHeader({ col: "reported", label: UNIVERSE_COLS.reported.label, hint: UNIVERSE_COLS.reported.hint, className: "w-28" })}
              {classColumns.map(({ key, label }) => (
                SortableHeader({ col: key, label })
              ))}
              {tagColumns.map((c) => {
                const key = tagFilterKey(c.id);
                return (
                  <th
                    key={key}
                    data-col={key}
                    className="text-left py-1.5 px-2 font-medium cursor-pointer hover:text-foreground select-none"
                    onClick={() => handleSort(key)}
                    data-testid={`universe-tagcol-${c.id}`}
                  >
                    <span className="inline-flex items-center gap-1">
                      <TagColumnLabel column={c} />
                      {sortCol === key && (sortDir === "asc" ? <ChevronUp className="w-2.5 h-2.5" /> : <ChevronDown className="w-2.5 h-2.5" />)}
                      <ColumnFilterButton cf={cf} columnKey={key} rows={baseRows} />
                      <TagColumnMenu column={c} shownRows={sortedRows} testId={`universe-tagcol-${c.id}`} />
                    </span>
                  </th>
                );
              })}
              <th className="py-1.5 px-1 w-12">
                <AddTagColumnButton testId="universe-add-tag-column" />
              </th>
              <th className="w-8 py-1.5 px-2" />
            </tr>
          </thead>
          <tbody>
            {groupDraw
              ? (() => {
                  let rowIdx = 0;
                  return groupDraw.map((d) => (d.kind === "group" ? renderGroupHeader(d.node, d.depth) : renderRow(d.row, rowIdx++, d.depth)));
                })()
              : sortedRows.map((ticker: any, rowIdx: number) => renderRow(ticker, rowIdx))}
            {sortedRows.length === 0 && (
              <tr>
                <td
                  colSpan={10 + classColumns.length + tagColumns.length}
                  className="py-8 text-center text-muted-foreground"
                >
                  No tickers match the current filters
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
