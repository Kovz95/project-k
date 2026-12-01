// Reconstructed from the live production chunk useOptimizerClassFilter-COCFGQs0.js
// (served by the ground-truth bundle) on 2026-06-17. Renders the real
// "Universe Source" picker (REIT Workbook / Global) and the classification
// filter bar, replacing the earlier inferred placeholder.

import { useState, useMemo, useCallback, useEffect, createElement } from "react";
import { usePersistedState } from "@/lib/persistedState";
import ClassificationFilters, {
  emptyClassFilters,
  applyClassFilters,
  serializeClassFilters,
  deserializeClassFilters,
  hasClassFilters,
} from "@/components/ClassificationFilters";
import type { ClassFilters } from "@/components/ClassificationFilters";
import { useGlobalUniverse } from "@/lib/globalUniverse";
import { useGeoFilter } from "@/lib/useGeoFilter";
import { useExcludedTickers } from "@/lib/excludedTickers";
import { computeClassTaxonomy, type ClassTaxonomy } from "@/lib/classTaxonomy";
import { listingPool, topByMarketCap, type ListingRow } from "@/lib/scopeListing";
import { Hinted, HintExplainer } from "@/components/Hinted";
import { ScopeSummary } from "@/components/ScopeSummary";
import { RunSkipNote } from "@/components/RunSkipNote";
import { ScopeStartToggle, ScopeBlankLine } from "@/components/ScopeStartToggle";
import { defaultScopeStart, restoredScopeStart, type ScopeStart } from "@/lib/groupScope";
import "@/lib/hints/sharedPickers"; // registers the shared picker hints wherever this mounts
import { useTagVersion } from "@/lib/tickerTags";

type UniverseSource = "workbook" | "global";

interface SavedScope {
  source: UniverseSource;
  filters: unknown;
  search: string;
  manual: string[];
  topN: number | null;
  /** Absent on saves from before blank starts → restored as "all" (plan D3). */
  start?: ScopeStart;
}

export interface OptimizerClassFilterResult {
  /** Filtered tickers list (respects active source + classification filters).
   *  In Global, `.ticker` is the listing (HSBA-GB) and price-only rows carry
   *  `priceOnly`, so loaders and result tables need nothing extra. */
  filteredTickers: any[];
  /** JSX element for the classification filter bar (null when not active). */
  classFilterUI: React.ReactNode | null;
  /** JSX element for the universe-source picker (null when not active). */
  universeSourceUI: React.ReactNode | null;
  /** Active universe source. */
  source: UniverseSource;
  /** True while the global universe is loading. */
  globalLoading: boolean;
  /** Global universe load error (null unless source === "global"). */
  globalError: string | null;
  /** True when any classification filter is active. */
  hasActiveFilters: boolean;
  /** Raw filter state. */
  state: {
    classFilters: ClassFilters;
    search: string;
    manualTickers: Set<string>;
    source: UniverseSource;
  };
  /** Reset all filters (keeps current source). */
  reset: () => void;
  /** Levels the active pool distinguishes: six on FactSet, four on BICS. */
  taxonomy: ClassTaxonomy;
  /** Global with a blank start and nothing picked: filteredTickers is [] on purpose. */
  isBlank: boolean;
  /** True when the run may include names without workbook data. */
  isGlobal: boolean;
  /** Which names produced nothing in the last run. Null when not active. */
  runNote: (run: RunNoteArgs) => React.ReactNode;
}

export interface RunNoteArgs {
  running: boolean;
  results: { ticker: string }[];
  stopped?: boolean;
  /** The page's input selection, to name a non-price metric in the note. */
  input?: { kind?: string; metric?: string } | null;
  metric?: string;
}

/**
 * Manages a classification filter that narrows an optimizer's ticker universe,
 * including the REIT-Workbook vs. Global universe-source toggle.
 *
 * @param tickers       Base (REIT workbook) ticker list.
 * @param active        When false, pass-through (no filtering UI shown).
 * @param testIdPrefix  Prefix for data-testid attributes / persistence.
 */
export function useOptimizerClassFilter(
  tickers: any[],
  active: boolean,
  testIdPrefix = "opt-clf"
): OptimizerClassFilterResult {
  // Saved per page, so a reload or workspace keeps the group.
  const [saved, setSaved] = usePersistedState<SavedScope | null>(`reit-viz:class-filters:opt:${testIdPrefix}`, null);
  const [classFilters, setClassFilters] = useState<ClassFilters>(() =>
    saved?.filters ? deserializeClassFilters(saved.filters) : emptyClassFilters()
  );
  const [search, setSearch] = useState(saved?.search ?? "");
  const [manualTickers, setManualTickers] = useState<Set<string>>(() => new Set(saved?.manual ?? []));
  const [source, setSourceState] = useState<UniverseSource>(saved?.source === "global" ? "global" : "workbook");
  const [topN, setTopN] = useState<number | null>(saved?.topN ?? null);
  // Global starts blank when switched to; a saved scope keeps what it had (D3).
  const [start, setStart] = useState<ScopeStart>(() => restoredScopeStart(saved) ?? "all");
  useEffect(() => {
    setSaved({ source, filters: serializeClassFilters(classFilters), search, manual: [...manualTickers], topN, start });
  }, [source, classFilters, search, manualTickers, topN, start, setSaved]);

  const globalActive = active && source === "global";
  const { metas, loading, error } = useGlobalUniverse();
  const excluded = useExcludedTickers("workbook");

  const pool = useMemo(
    () => (source === "global" ? (globalActive ? listingPool(tickers, metas as any[], excluded) : []) : tickers),
    [source, globalActive, metas, tickers, excluded]
  );
  const taxonomy = useMemo(() => computeClassTaxonomy(pool as any[]), [pool]);

  // Country/exchange geo filter, derived from the active universe pool.
  const geo = useGeoFilter(pool, `${testIdPrefix}-geo`);

  // Custom tag-column filters read the live tag store (docs/custom-tags-plan.md).
  const tagVersion = useTagVersion();
  const filteredTickers = useMemo(() => {
    if (!active) return tickers;
    const blank = source === "global" && start === "blank";
    const hit = geo.filterByGeo(applyClassFilters(pool, classFilters, search, manualTickers, { blank, geoActive: geo.hasActiveGeo }));
    return source === "global" ? topByMarketCap(hit, topN) : hit;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pool, tickers, active, source, start, topN, classFilters, search, manualTickers, geo.filterByGeo, geo.hasActiveGeo, tagVersion]);

  const hasActiveFilters =
    hasClassFilters(classFilters) ||
    search !== "" ||
    manualTickers.size > 0 ||
    geo.hasActiveGeo;
  const isBlank = active && source === "global" && start === "blank" && !hasActiveFilters;

  const reset = useCallback(() => {
    setClassFilters(emptyClassFilters());
    setSearch("");
    setManualTickers(new Set());
    setTopN(null);
    setStart(defaultScopeStart(source));
    geo.reset();
  }, [geo.reset, source]);

  const setSource = useCallback((s: UniverseSource) => {
    setSourceState(s);
    setStart(defaultScopeStart(s));
    setClassFilters(emptyClassFilters());
    setSearch("");
    setManualTickers(new Set());
    setTopN(null);
    geo.reset();
  }, [geo.reset]);

  const workbookCount = tickers.length;

  const sourceRow = active
    ? createElement(
        "div",
        {
          className: "flex items-center gap-2 text-xs flex-wrap",
          "data-testid": `${testIdPrefix}-universe-source`,
        },
        createElement(
          "span",
          { className: "text-slate-400 uppercase tracking-wide" },
          "Universe Source:"
        ),
        // Hover hints + "?" from lib/hints/sharedPickers (same keys as
        // ClassificationFiltersWithSource, which names them in JSX).
        createElement(HintExplainer, { id: "shared-source" }),
        createElement(Hinted, {
          id: "shared-source-workbook",
          children: createElement(
            "button",
            {
              type: "button",
              onClick: () => setSource("workbook"),
              className: `px-2 py-1 rounded border transition-colors ${
                source === "workbook"
                  ? "bg-sky-500/20 border-sky-500/60 text-sky-200"
                  : "bg-ink/5 dark:bg-slate-800/40 border-border dark:border-slate-700 text-slate-400 hover:text-slate-200 hover:border-slate-500"
              }`,
              "data-testid": `${testIdPrefix}-source-workbook`,
            },
            "REIT Workbook (",
            workbookCount,
            ")"
          ),
        }),
        createElement(Hinted, {
          id: "shared-source-global",
          children: createElement(
            "button",
            {
              type: "button",
              onClick: () => setSource("global"),
              className: `px-2 py-1 rounded border transition-colors ${
                source === "global"
                  ? "bg-sky-500/20 border-sky-500/60 text-sky-200"
                  : "bg-ink/5 dark:bg-slate-800/40 border-border dark:border-slate-700 text-slate-400 hover:text-slate-200 hover:border-slate-500"
              }`,
              "data-testid": `${testIdPrefix}-source-global`,
            },
            "Global",
            " ",
            source === "global"
              ? loading
                ? "(loading…)"
                : `(${metas.length.toLocaleString()})`
              : "(~9k)"
          ),
        }),
        source === "global" && error
          ? createElement(
              "span",
              { className: "text-rose-400", title: error },
              "load error"
            )
          : null,
        source === "global"
          ? createElement(ScopeStartToggle, { start, onChange: setStart, testIdPrefix })
          : null,
        source === "global"
          ? createElement(Hinted, {
              id: "shared-scope-top-n",
              children: createElement("input", {
                type: "number",
                min: 2,
                value: topN ?? "",
                onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
                  const v = parseInt(e.target.value, 10);
                  setTopN(Number.isFinite(v) && v > 0 ? v : null);
                },
                placeholder: "Top N",
                className: "h-6 w-16 px-1.5 text-[11px] font-mono bg-background border border-border rounded",
                "data-testid": `${testIdPrefix}-top-n`,
              }),
            })
          : null
    )
    : null;

  const universeSourceUI =
    active && source === "global" && !loading && !error
      ? createElement(
          "div",
          { className: "flex flex-col gap-1" },
          sourceRow,
          isBlank
            ? createElement(ScopeBlankLine, { testIdPrefix })
            : filteredTickers.length === 0 && hasActiveFilters
            ? createElement(
                "div",
                { className: "text-[10px] text-yellow-400", "data-testid": `${testIdPrefix}-no-match` },
                "Nothing in the Global Universe matches these filters."
              )
            : createElement(ScopeSummary, { rows: filteredTickers as ListingRow[], testIdPrefix })
        )
      : sourceRow;

  const classFilterUI = active
    ? createElement(ClassificationFilters, {
        filters: classFilters,
        onFiltersChange: setClassFilters,
        search,
        onSearchChange: setSearch,
        manualTickers,
        onManualTickersChange: setManualTickers,
        filteredCount: filteredTickers.length,
        totalCount: pool.length,
        testIdPrefix,
        tickerPoolOverride: source === "global" ? pool : undefined,
        extraFilters: geo.geoFilterUI,
      })
    : null;

  const runNote = ({ running, results, stopped, input, metric }: RunNoteArgs) =>
    active
      ? createElement(RunSkipNote, {
          running,
          attempted: filteredTickers,
          results,
          stopped,
          metric: metric ?? (input?.kind === "workbook" ? input.metric : undefined),
          testId: `${testIdPrefix}-skipped`,
        })
      : null;

  return {
    filteredTickers,
    classFilterUI,
    universeSourceUI,
    source,
    globalLoading: source === "global" && loading,
    globalError: source === "global" ? error : null,
    hasActiveFilters,
    state: { classFilters, search, manualTickers, source },
    reset,
    taxonomy,
    isGlobal: active && source === "global",
    isBlank,
    runNote,
  };
}
