// Reconstructed from recovered-bundle/GlobalUniverseExplorer-Bnuulnji.js on 2026-06-11

import { Fragment, useState, useMemo, useEffect, useCallback } from "react";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { useExcludedTickers } from "@/lib/excludedTickers";
import { emptyClassFilters, ClassFilters, serializeClassFilters, deserializeClassFilters } from "@/lib/dataService";
import { applyClassFilters } from "@/lib/classificationFilters";
import { useGlobalUniverse, getGlobalUniverseSyncInfo, type GlobalUniverseSyncInfo, type GlobalRecord as GURecord } from "@/lib/globalUniverse";
import { ClassificationFilters } from "@/lib/classificationFilters";
import {
  restoreAllExcluded,
  restoreExcludedTicker,
  excludeTicker,
} from "@/lib/excludedTickers";
import { Loader2, AlertCircle, EyeOff, Download, RotateCcw, Trash2, X, ChevronUp, ChevronDown } from "lucide-react";
import { Undo2 } from "lucide-react";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { useEarningsNow } from "@/lib/earningsNow";
import { useFundamentalPeriods, latestPrint } from "@/lib/fundamentalPeriods";
import { useLastReported, lastReportedFor, reportedCell, shortDay } from "@/lib/lastReported";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { basketSymbolOf } from "@/lib/basketMembers";
import { displaySymbolOf } from "@shared/priceSymbol";
import { computeClassTaxonomy, ALL_CLASS_KEYS } from "@/lib/classTaxonomy";
import { useQuery } from "@tanstack/react-query";
import { getTickers } from "@/lib/dataService";
import { Hinted } from "@/components/Hinted";
import { GLOBAL_COLS, GLOBAL_GROUP_BY } from "@/lib/universeColumns";
import { useClassGroupBy } from "@/lib/useClassGroupBy";
import { GroupByBar } from "@/components/GroupByBar";
import { allGroupKeys, buildClassGroups, drawPageCount, flattenGroups, pageOfDraw, pathKeysOf, type GroupSum, type PagedDrawItem } from "@/lib/universeGroups";
import type { Hint } from "@/lib/hints/types";
import { SaveGroupAsBasket } from "@/components/SaveGroupAsBasket";
import { handOffScope, SCOPE_TARGETS } from "@/lib/scopeHandoff";
import "@/lib/hints/sharedPickers";
import { ClassOverrideCell } from "@/components/ClassOverrideCell";
import { useReclassificationOverrides, revertClassificationOverride, type ClassificationField } from "@/lib/reclassificationOverrides";
import { overrideKeyFor, overrideFor, overrideBaseFor, workbookKeyIndex, workbookRowsByKey, orphanOverrideKeys } from "@/lib/classOverrideApply";
import { AddTagColumnButton, TagCell, TagColumnLabel, TagColumnMenu, TagValueDatalists } from "@/components/TagColumns";
import { isTagKey, tagColumnIdOf, tagFilterKey, tagValueOf, useTagColumns, useTagVersion } from "@/lib/tickerTags";
import { useValuationAsOf } from "@/lib/valuationAsOf";

// Classification cell colours, broad → narrow (by position among the visible levels).
const CLASS_CELL_CLASS = ["text-cyan-400 max-w-[140px]", "text-cyan-300 max-w-[160px]", "text-cyan-200 max-w-[180px]",
  "text-muted-foreground max-w-[180px]", "text-muted-foreground max-w-[180px]", "text-muted-foreground max-w-[200px]"];

const PAGE_SIZE = 200;
interface GlobalRecord {
  ticker: string;
  fdsTicker?: string;
  name?: string;
  nation?: string;
  exchange?: string;
  economy?: string;
  sector?: string;
  subsector?: string;
  industryGroup?: string;
  industry?: string;
  subindustry?: string;
  price?: number | null;
  marketCapMM?: number | null;
  salesMM?: number | null;
  adv?: number | null;
  dollarVolMM?: number | null;
  peFy2?: number | null;
  [key: string]: any;
}

// Per-column filters (header funnel popovers; lib/columnFilters.ts).
const CAT = ["nation", "exchange", "economy", "sector", "subsector", "industryGroup", "industry", "subindustry"];
const NUM = ["price", "marketCapMM", "salesMM", "adv", "dollarVolMM", "peFy2", "earnDays"];
// Header + filter labels: fixed columns from GLOBAL_COLS (lib/universeColumns, §C16),
// classification columns by their FactSet spelling (BICS mode relabels the headers).
const LABELS: Record<string, string> = {
  economy: "Economy", sector: "Sector",
  subsector: "Sub-Sector", industryGroup: "Industry Group", industry: "Industry", subindustry: "Sub-Industry",
  ...Object.fromEntries(Object.entries(GLOBAL_COLS).map(([k, c]) => [k, c.label])),
};
// Mkt Cap / Sales / $ ADV are stored in $ millions (shown as …M / …B) → scale 1e6
// so "> 2B" / "500M-2B" filter in the units on screen.
const MM_COLS = new Set(["marketCapMM", "salesMM", "dollarVolMM"]);
const guCol = (key: string, type: FilterColumn<GlobalRecord>["type"], label = LABELS[key]): FilterColumn<GlobalRecord> =>
  ({ key, type, label, get: (r) => r[key], ...(MM_COLS.has(key) ? { scale: 1e6 } : {}) });
// Filter columns; `classLabel` relabels the classification levels for the
// active taxonomy (BICS mode → Bloomberg spellings), same as the headers.
// Keys stay the FactSet field names so saved filters keep working.
const guColumns = (classLabel?: (k: string) => string): FilterColumn<GlobalRecord>[] => [
  guCol("ticker", "text"), guCol("name", "text"),
  ...CAT.map((k) => guCol(k, "cat", (classLabel && (ALL_CLASS_KEYS as readonly string[]).includes(k) ? classLabel(k) : LABELS[k]) || k)),
  ...NUM.map((k) => guCol(k, "num")),
  guCol("nextEarnings", "date"),
  // Last report date (FMP calendar actuals, refreshed server-side every 6h) — same as Universe › Workbook.
  { key: "reported", type: "date", label: GLOBAL_COLS.reported.label, get: (r) => r.reportedDate ?? null },
];

function fmtNum(val: number | null | undefined, decimals = 2): string {
  if (val == null || !Number.isFinite(val)) return "—";
  if (Math.abs(val) >= 1e6) return (val / 1e6).toFixed(decimals) + "M";
  if (Math.abs(val) >= 1e3) return (val / 1e3).toFixed(decimals) + "K";
  return val.toFixed(decimals);
}

function fmtMM(val: number | null | undefined): string {
  if (val == null || !Number.isFinite(val)) return "—";
  if (Math.abs(val) >= 1e3) return (val / 1e3).toFixed(2) + "B";
  return val.toFixed(2) + "M";
}

/** A group header's total ($ millions): trillions read as "42.69T", not "42694.56B". */
function fmtTotalMM(val: number): string {
  return Math.abs(val) >= 1e6 ? (val / 1e6).toFixed(2) + "T" : fmtMM(val);
}

function compareValues(a: any, b: any): number {
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).localeCompare(String(b));
}

/** Columns a group header totals (docs/universe-group-by-plan.md §12). */
const SUMMED = ["marketCapMM", "salesMM", "dollarVolMM"];

/** Columns whose numbers are the screen export's, not a daily feed's. */
const SNAPSHOT_COLS = new Set(["price", "marketCapMM", "peFy2"]);

/** Where the list comes from: the FactSet file joined with the alert app's listings. */
function UniverseSyncLine({ sync, delisted: leftOut }: { sync: GlobalUniverseSyncInfo; delisted: GURecord[] }) {
  const st = sync.stats;
  // Step 8 part 3, Yahoo off: names FMP has no prices for are left out too (`prices: false`), apart from the delisted.
  const delisted = leftOut.filter((r) => (r as any).prices !== false);
  const noPrices = leftOut.filter((r) => (r as any).prices === false);
  if (sync.basis !== "live" || !st) {
    return (
      <div className="mt-1 text-[10px] text-amber-700 dark:text-amber-400" data-testid="gu-sync-line" data-basis="file">
        The alert price database didn't answer, so this is the FactSet file as it stands (no delisted names left out, no Korea)
        {sync.error ? `: ${sync.error}` : ""}.
      </div>
    );
  }
  const n = (v: number) => v.toLocaleString();
  const byCountry = Object.entries(st.addedByCountry).sort((a, b) => b[1] - a[1]).map(([c, k]) => `${titleCaseWords(c)} ${n(k)}`);
  const added = byCountry.join(", ");
  const addedShort = byCountry.length > 4 ? `${byCountry.slice(0, 4).join(", ")}, ${byCountry.length - 4} more` : added;
  return (
    <div className="mt-1 text-[10px] text-muted-foreground flex flex-wrap items-baseline gap-x-1.5" data-testid="gu-sync-line" data-basis="live">
      <span>Same companies as the alert price database:</span>
      <span data-testid="gu-sync-matched"><span className="text-foreground font-semibold">{n(st.matched)}</span> of the file's {n(st.fileRows)} names listed there</span>
      {st.added > 0 && (
        <>
          <span>·</span>
          <span data-testid="gu-sync-added" title={added}>{n(st.added)} added from it ({addedShort})</span>
        </>
      )}
      {st.notOnFmp > 0 && st.noPrices == null && (
        <>
          <span>·</span>
          <span data-testid="gu-sync-notfmp" title="FMP, the alert app's price source, has no prices for these: viz prices them from Yahoo where it can">
            {n(st.notOnFmp)} FMP doesn't price, kept
          </span>
        </>
      )}
      {noPrices.length > 0 && (
        <>
          <span>·</span>
          <details className="inline-block" data-testid="gu-sync-noprices">
            <summary className="cursor-pointer select-none hover:text-foreground" title="FMP, the price database's source, has no prices for these, and Yahoo is off: kept for lookups, left out of the lists">
              {n(noPrices.length)} no prices: FMP has none, left out
            </summary>
            <div className="mt-1 max-h-40 overflow-y-auto rounded border border-border bg-card/60 p-1.5 font-mono leading-relaxed">
              {noPrices
                .slice()
                .sort((a, b) => String(a.name ?? "").localeCompare(String(b.name ?? "")))
                .map((r) => `${displaySymbolOf(r)} ${r.name ?? ""}`.trim())
                .join(" · ")}
            </div>
          </details>
        </>
      )}
      {delisted.length > 0 && (
        <>
          <span>·</span>
          <details className="inline-block" data-testid="gu-sync-delisted">
            <summary className="cursor-pointer select-none hover:text-foreground">
              {n(delisted.length)} no longer listed there, left out
            </summary>
            <div className="mt-1 max-h-40 overflow-y-auto rounded border border-border bg-card/60 p-1.5 font-mono leading-relaxed">
              {delisted
                .slice()
                .sort((a, b) => String(a.name ?? "").localeCompare(String(b.name ?? "")))
                .map((r) => `${displaySymbolOf(r)} ${r.name ?? ""}`.trim())
                .join(" · ")}
            </div>
          </details>
        </>
      )}
    </div>
  );
}

function titleCaseWords(s: string): string {
  return s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
}

export default function GlobalUniverseExplorer() {
  const { records, loading, error, rawRecords, rawWorkbook, delisted } = useGlobalUniverse();
  const sync = loading ? null : getGlobalUniverseSyncInfo();
  // Reclassification (docs/global-classification-edit-plan.md §2.3): one override store shared
  // with Universe › Workbook. Workbook names key on their workbook ticker; the rest on row id.
  const overrides = useReclassificationOverrides();
  const wbIndex = useMemo(() => workbookKeyIndex(rawWorkbook ?? []), [rawWorkbook]);
  const wbBy = useMemo(() => workbookRowsByKey(rawWorkbook ?? []), [rawWorkbook]);
  const rawById = useMemo(() => {
    const m = new Map<string, any>();
    for (const r of rawRecords ?? []) m.set(String(r.ticker), r);
    return m;
  }, [rawRecords]);
  // Override keys that match no workbook ticker and no global row (only once both files are in).
  // Suggestions for the cell editor: every value at each level across the (effective) file.
  const classValues = useMemo(() => {
    const out: Record<string, string[]> = {};
    for (const k of ALL_CLASS_KEYS) {
      const set = new Set<string>();
      for (const r of records as any[]) if (r[k]) set.add(String(r[k]));
      out[k] = [...set].sort((x, y) => x.localeCompare(y));
    }
    return out;
  }, [records]);
  const orphans = useMemo(
    () => ((rawWorkbook?.length ?? 0) > 0 && (rawRecords?.length ?? 0) > 0 ? orphanOverrideKeys(overrides, rawWorkbook!, rawRecords!) : []),
    [overrides, rawWorkbook, rawRecords],
  );
  const globalEditCount = useMemo(
    () => Object.keys(overrides).filter((k) => !wbIndex.has(k.toUpperCase()) && rawById.has(k.toUpperCase())).length,
    [overrides, wbIndex, rawById],
  );
  // Levels this dataset actually distinguishes: Bloomberg BICS has four (its
  // Economy = Sector and Sub-Sector = Industry Group columns repeat), FactSet six.
  const classTax = useMemo(() => {
    const t0 = computeClassTaxonomy(records as any[]);
    const bics = (records as any[]).length > 0 && !t0.isVisible("economy") && !t0.isVisible("subsector");
    return bics ? computeClassTaxonomy((records as any[]).map((r) => ({ ...r, classSource: "bloomberg-bics" }))) : t0;
  }, [records]);
  // The levels' names as the table's headers write them (BICS mode → Bloomberg spellings).
  const levelLabel = useCallback((k: string) => (classTax.isBics ? classTax.label(k) : LABELS[k] ?? k), [classTax]);
  // Group by a classification level (docs/universe-group-by-plan.md §12).
  const { groupByRaw, groupBy, setGroupBy, groupNested, setGroupNested, groupLevels, groups, atTopLevel } = useClassGroupBy("global-universe", classTax);
  const excludedGlobal = useExcludedTickers("global");
  const [showExcluded, setShowExcluded] = useState(false);
  const [excludeInput, setExcludeInput] = useState("");
  const [excludeInvalid, setExcludeInvalid] = useState(false);

  const addGlobalExclusion = () => {
    const sym = excludeInput.trim().toUpperCase();
    if (!sym) return;
    if (!records.some((r: any) => String(r.ticker).toUpperCase() === sym)) {
      setExcludeInvalid(true);
      return;
    }
    if (!excludedGlobal.has(sym)) excludeTicker("global", sym);
    setExcludeInput("");
    setExcludeInvalid(false);
  };
  const [classFilters, setClassFilters] = useState<ClassFilters>(() => emptyClassFilters());
  const [search, setSearch] = useState("");
  const [pastedTickers, setPastedTickers] = useState("");
  const [sort, setSort] = useState<{ key: string; dir: "asc" | "desc" }>({
    key: "marketCapMM",
    dir: "desc",
  });
  const [page, setPage] = useState(0);
  // "Reported only" (same control as Universe › Workbook, local to this page):
  // keep names whose latest report falls in the last N days (0 = any report on record).
  const [reportedOnly, setReportedOnly] = useState(false);
  const [reportedWithinDays, setReportedWithinDays] = useState(14);
  // Custom tag columns (docs/custom-tags-plan.md): shared with Universe › Workbook.
  const tagColumns = useTagColumns();
  const tagVersion = useTagVersion();
  const guFilterColumns = useMemo(
    () => [
      ...guColumns(classTax.isBics ? classTax.label : undefined),
      ...tagColumns.map((c): FilterColumn<GlobalRecord> => ({ key: tagFilterKey(c.id), type: "cat", label: c.name, get: (r) => tagValueOf(r, c.id) ?? null })),
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [classTax, tagColumns, tagVersion],
  );
  const cf = useColumnFilters(guFilterColumns, { persistKey: "global-universe" });

  // ── Workspace save/restore. The page index is left out: it resets to 0 on
  // every filter/sort change, so a restored value would be clobbered anyway. ──
  const serializeGlobalUniverse = useCallback(() => ({
    classFilters: serializeClassFilters(classFilters),
    search,
    pastedTickers,
    sort,
    showExcluded,
    colFilters: cf.filters,
    reportedOnly,
    reportedWithinDays,
    groupBy: groupByRaw,
    groupNested,
  }), [classFilters, search, pastedTickers, sort, showExcluded, cf.filters, reportedOnly, reportedWithinDays, groupByRaw, groupNested]);
  const restoreGlobalUniverse = useCallback((state: any) => {
    if (!state) return;
    if (state.classFilters !== undefined) setClassFilters(deserializeClassFilters(state.classFilters));
    if (typeof state.search === "string") setSearch(state.search);
    if (typeof state.pastedTickers === "string") setPastedTickers(state.pastedTickers);
    if (state.sort && typeof state.sort.key === "string" && (state.sort.dir === "asc" || state.sort.dir === "desc")) {
      setSort({ key: state.sort.key, dir: state.sort.dir });
    }
    if (typeof state.showExcluded === "boolean") setShowExcluded(state.showExcluded);
    if (state.colFilters !== undefined) cf.setAll(state.colFilters);
    setReportedOnly(state.reportedOnly === true);
    setReportedWithinDays(typeof state.reportedWithinDays === "number" && state.reportedWithinDays >= 0 ? state.reportedWithinDays : 14);
    if (typeof state.groupBy === "string") setGroupBy(state.groupBy);
    if (typeof state.groupNested === "boolean") setGroupNested(state.groupNested);
  }, [cf.setAll, setGroupBy, setGroupNested]);
  useWorkspaceTab("global-universe", serializeGlobalUniverse, restoreGlobalUniverse);

  const pastedTickerSet = useMemo(() => {
    const set = new Set<string>();
    for (const tok of pastedTickers.split(/[\s,;]+/)) {
      const t = tok.trim().toUpperCase();
      if (t) set.add(t);
    }
    return set;
  }, [pastedTickers]);

  // Next earnings date (FMP forward calendar) + days-until, per row, plus
  // FMP's `confirmed` flag (company-confirmed vs FMP's projected date).
  const earnings = useEarningsNow(!loading && records.length > 0);
  // Reported: the latest actual earnings report (FMP, /api/earnings-last), with the
  // uploaded fundamentals' last print (stored under the workbook ticker) in the tooltip.
  const fundPeriods = useFundamentalPeriods();
  const lastRep = useLastReported();
  const recordsWithEarnings = useMemo(
    () =>
      (records as any[]).map((r) => {
        const st = earnings.statusFor(String(r.ticker ?? ""));
        const earnStatus = st ? (st.confirmed === true ? "Confirmed" : st.confirmed === false ? "Projected" : "") : "";
        const wbT = overrideKeyFor(r, wbIndex).workbookTicker;
        let lp = null as ReturnType<typeof latestPrint>;
        if (fundPeriods && Object.keys(fundPeriods).length) {
          for (const k of [wbT, r.ticker, r.fdsTicker]) {
            if (k && (lp = latestPrint(fundPeriods, String(k)))) break;
          }
        }
        const c = reportedCell(lastReportedFor(lastRep, wbT, r.ticker, r.fdsTicker), lp);
        const rep = { reported: c.label, reportedDate: c.date, reportedTitle: c.title, reportedUploadBehind: c.uploadBehind };
        return st
          ? { ...r, nextEarnings: st.date, earnDays: st.days, earnTime: st.time, earnStatus, ...rep }
          : { ...r, nextEarnings: null, earnDays: null, earnTime: "", earnStatus, ...rep };
      }),
    [records, earnings, fundPeriods, lastRep, wbIndex],
  );

  // Page-level filters first; column filters on top (baseRows feed the popovers' value lists).
  const preReportedRows = useMemo(() => {
    if (loading || error) return [] as GlobalRecord[];
    return applyClassFilters(recordsWithEarnings, classFilters, search, pastedTickerSet) as GlobalRecord[];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recordsWithEarnings, loading, error, classFilters, search, pastedTickerSet, tagVersion]);
  const reportedCutoff = useMemo(() => {
    if (!reportedWithinDays) return "";
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
    const d = new Date(`${today}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() - reportedWithinDays);
    return d.toISOString().slice(0, 10);
  }, [reportedWithinDays]);
  const passesReported = useCallback((r: any) => !!r.reportedDate && r.reportedDate >= reportedCutoff, [reportedCutoff]);
  const reportedCount = useMemo(() => (lastRep ? preReportedRows.filter(passesReported).length : null), [lastRep, preReportedRows, passesReported]);
  // (Until the report dates load the filter waits rather than showing a wrong subset.)
  const baseRows = useMemo(
    () => (reportedOnly && lastRep ? preReportedRows.filter(passesReported) : preReportedRows),
    [reportedOnly, lastRep, preReportedRows, passesReported],
  );
  const filteredRows = useMemo(() => cf.apply(baseRows), [cf.apply, baseRows]);

  const sortedRows = useMemo(() => {
    const arr = filteredRows.slice();
    const dir = sort.dir === "asc" ? 1 : -1;
    // Nulls sink to the BOTTOM regardless of direction (otherwise a
    // descending sort floats every "—" row above the real values).
    // Reported sorts by the print date, not the "2Q26" label.
    const sk = sort.key === "reported" ? "reportedDate" : sort.key;
    const tagId = isTagKey(sk) ? tagColumnIdOf(sk) : null;
    arr.sort((a: any, b: any) => {
      const av = tagId ? tagValueOf(a, tagId) ?? null : a[sk];
      const bv = tagId ? tagValueOf(b, tagId) ?? null : b[sk];
      if (av == null && bv == null) return 0;
      if (av == null) return 1;
      if (bv == null) return -1;
      return compareValues(av, bv) * dir;
    });
    return arr;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filteredRows, sort, tagVersion]);

  useEffect(() => {
    setPage(0);
  }, [classFilters, search, pastedTickers, sort.key, sort.dir, cf.filters, reportedOnly, reportedWithinDays, groupBy, groupNested]);

  // The group tree over the whole filtered list (not one page), in the table's sort.
  // Sorted by Mkt Cap, Sales or $ ADV, groups follow their total.
  const groupTree = useMemo(() => {
    if (groupLevels.length === 0) return null;
    return buildClassGroups(sortedRows as GlobalRecord[], groupLevels, {
      sums: Object.fromEntries(SUMMED.map((k) => [k, (r: GlobalRecord) => r[k] as number | null])),
      order: SUMMED.includes(sort.key) ? { sum: sort.key, dir: sort.dir } : undefined,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sortedRows, groupLevels, sort.key, sort.dir]);
  const groupDraw = useMemo(() => (groupTree ? flattenGroups(groupTree, groups.isCollapsed) : null), [groupTree, groups.isCollapsed]);
  const groupKeys = useMemo(() => (groupTree ? allGroupKeys(groupTree) : []), [groupTree]);

  // Grouped, a page holds PAGE_SIZE lines, headers included.
  const totalPages = groupDraw ? drawPageCount(groupDraw, PAGE_SIZE) : Math.max(1, Math.ceil(sortedRows.length / PAGE_SIZE));
  // Folding groups shortens the list: stay on the last page there is.
  const safePage = Math.min(page, totalPages - 1);
  const pageRows = useMemo(
    () => sortedRows.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE),
    [sortedRows, safePage]
  );
  const pageItems = useMemo(() => (groupDraw ? pageOfDraw(groupDraw, safePage, PAGE_SIZE) : null), [groupDraw, safePage]);

  // After a reclassification the row may move (another group, another place in
  // the sort, another page): open its group, go to its page, scroll to it, flash it.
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
    const at = groupDraw
      ? groupDraw.findIndex((d) => d.kind === "row" && String(d.row.ticker) === flashTicker)
      : sortedRows.findIndex((r) => String(r.ticker) === flashTicker);
    if (at >= 0 && Math.floor(at / PAGE_SIZE) !== safePage) {
      setPage(Math.floor(at / PAGE_SIZE));
      return;
    }
    document.querySelector(`[data-testid="gu-row-${CSS.escape(flashTicker)}"]`)?.scrollIntoView({ block: "nearest" });
  }, [flashTicker, groupDraw, sortedRows, safePage]);

  // Run on this group / Save as basket. Run carries the rule, so the group stays
  // live; Save stores exactly the rows on screen.
  const { data: workbookTickers } = useQuery({ queryKey: ["tickers"], queryFn: getTickers });
  // Charts button: a name that is also in the workbook opens with its full
  // workbook data; anything else opens as a Yahoo price chart.
  const workbookSet = useMemo(
    () => new Set((workbookTickers ?? []).map((t: any) => String(t?.ticker ?? t).toUpperCase())),
    [workbookTickers],
  );
  const chartSymbolOf = useCallback(
    (row: any): string | null => {
      for (const k of [row.ticker, row.fdsTicker]) {
        const u = String(k ?? "").toUpperCase();
        if (u && workbookSet.has(u)) return u;
      }
      return basketSymbolOf(row);
    },
    [workbookSet],
  );
  const groupPicked = useMemo(() => Object.values(classFilters).some((s) => (s as Set<string>).size > 0), [classFilters]);
  const groupSize = useMemo(
    () => (groupPicked ? applyClassFilters(records as any[], classFilters, "", new Set<string>()).length : 0),
    [groupPicked, records, classFilters],
  );
  const groupName = useMemo(() => {
    const picked = classTax.keys.flatMap((k) => [...((classFilters as any)[k] ?? [])] as string[]);
    if (!picked.length) return "Global selection";
    return picked.length > 1 ? `${picked[0]} +${picked.length - 1}` : picked[0];
  }, [classTax, classFilters]);
  const saveRows = useMemo(() => {
    const wb = new Set((workbookTickers ?? []).map((t: any) => String(t.ticker).toUpperCase()));
    return (sortedRows as GlobalRecord[]).map((r) => (wb.has(String(r.ticker).toUpperCase()) ? { ...r, inWorkbook: true } : r));
  }, [sortedRows, workbookTickers]);
  const runOnGroup = (route: string) => {
    handOffScope(route, { source: "global", filters: serializeClassFilters(classFilters), nations: [], exchanges: [], manual: [], limit: null });
  };

  const handleSort = (key: string) => {
    setSort((prev) =>
      prev.key === key
        ? { key, dir: prev.dir === "asc" ? "desc" : "asc" }
        : { key, dir: "asc" }
    );
  };

  const sortSuffix = (key: string) =>
    sort.key !== key ? "" : sort.dir === "asc" ? " ▲" : " ▼";

  const handleExportCsv = () => {
    const cols = [
      "ticker",
      "fdsTicker",
      "name",
      "nation",
      "exchange",
      "economy",
      "sector",
      "subsector",
      "industryGroup",
      "industry",
      "subindustry",
      "price",
      "marketCapMM",
      "salesMM",
      "adv",
      "dollarVolMM",
      "peFy2",
      "nextEarnings",
      "earnStatus",
      "earnDays",
      "reported",
      "reportedDate",
    ];
    const escape = (v: any) => {
      if (v == null) return "";
      const s = String(v);
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const csvCols = cols.filter((c) => !ALL_CLASS_KEYS.includes(c as any) || classTax.isVisible(c));
    // Custom tag columns go last, headed by their names.
    const lines = [[...csvCols, ...tagColumns.map((c) => escape(c.name)), ...(exportDate ? ["export_date"] : [])].join(",")];
    for (const row of sortedRows as GlobalRecord[]) {
      lines.push([...csvCols.map((c) => escape(row[c])), ...tagColumns.map((c) => escape(tagValueOf(row, c.id) ?? "")), ...(exportDate ? [exportDate] : [])].join(","));
    }
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `global-universe-filtered-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleReset = () => {
    setClassFilters(emptyClassFilters());
    setSearch("");
    setPastedTickers("");
    setReportedOnly(false);
    cf.clearAll();
  };

  const exportDate = useValuationAsOf()?.globalUniverse.exportDate ?? null;
  const ColHeader = (key: string, label: string, align: "left" | "right" = "left", hint?: Hint) => (
    <th
      onClick={() => handleSort(key)}
      className={`px-2 py-1.5 text-[10px] font-mono font-bold uppercase tracking-wider text-muted-foreground border-b border-border bg-card sticky top-0 cursor-pointer select-none hover:text-foreground align-bottom ${align === "right" ? "text-right" : "text-left"}`}
      data-testid={`global-universe-col-${key}`}
      data-col={key}
    >
      <span className={`inline-flex items-end gap-1 ${align === "right" ? "justify-end" : ""}`}>
        {hint
          ? <Hinted id={`gu-col-${key}`} hint={hint} span><span className="max-w-[7rem] leading-tight">{label}{sortSuffix(key)}</span></Hinted>
          : <span>{label}{sortSuffix(key)}</span>}
        <ColumnFilterButton cf={cf} columnKey={key} rows={baseRows} />
      </span>
      {exportDate && SNAPSHOT_COLS.has(key) && (
        <div className="text-[9px] font-normal normal-case tracking-normal" title={`From the screen export of ${exportDate}`} data-testid={`gu-asof-${key}`}>as of {shortDay(exportDate)}</div>
      )}
    </th>
  );

  // One row; `depth` > 0 when it sits under group headers (indents the ticker).
  const renderRow = (row: any, depth = 0) => (
    <tr
      key={`${row.ticker}-${row.fdsTicker}`}
      className={`hover:bg-accent/30 border-b border-border/40 transition-colors ${flashTicker === String(row.ticker) ? "bg-primary/20" : ""}`}
      data-testid={`gu-row-${row.ticker}`}
      data-depth={depth}
    >
      <td
        className="px-2 py-1 font-bold text-foreground whitespace-nowrap"
        style={depth > 0 ? { paddingLeft: 8 + (depth - 1) * 16 } : undefined}
      >
        {row.ticker}
        <OpenInChartsButton
          ticker={chartSymbolOf(row)}
          source="Universe · Global"
          className="ml-1.5"
          testId={`gu-open-charts-${row.ticker}`}
        />
      </td>
      <td
        className="px-2 py-1 text-muted-foreground truncate max-w-[220px]"
        title={row.name}
      >
        {row.name}
      </td>
      <td className="px-2 py-1 text-muted-foreground">{row.nation ?? "—"}</td>
      <td className="px-2 py-1 text-muted-foreground">{row.exchange ?? "—"}</td>
      {(() => {
        const { key: ovKey, workbookTicker } = overrideKeyFor(row, wbIndex);
        const rec = overrideFor(overrides, ovKey);
        const raw = rawById.get(String(row.ticker));
        return classTax.keys.map((k, i) => (
          <ClassOverrideCell
            key={k}
            overrideKey={ovKey}
            field={k as ClassificationField}
            value={row[k] || ""}
            base={overrideBaseFor(row, k as any, wbIndex, wbBy, raw)}
            overridden={!!rec && rec[k as ClassificationField] !== undefined}
            listId={`gu-class-values-${k}`}
            className={CLASS_CELL_CLASS[i] ?? CLASS_CELL_CLASS[5]}
            note={workbookTicker ? `Workbook name (${workbookTicker}): also changes it on the Workbook tab` : undefined}
            testId={`gu-class-${row.ticker}-${k}`}
            suffix={workbookTicker && i === classTax.keys.length - 1 ? <span className="text-[8px] px-0.5 rounded bg-primary/15 text-primary" title="In the workbook — edits sync with Universe › Workbook">WB</span> : undefined}
            onCommitted={(field, value) => onClassCommitted(row, field, value)}
          />
        ));
      })()}
      <td className="px-2 py-1 text-right">
        {row.price != null && Number.isFinite(row.price)
          ? row.price.toFixed(2)
          : "—"}
      </td>
      <td className="px-2 py-1 text-right">{fmtMM(row.marketCapMM)}</td>
      <td className="px-2 py-1 text-right">{fmtMM(row.salesMM)}</td>
      <td className="px-2 py-1 text-right" title="Average daily volume, millions of shares">{fmtNum(row.adv, 2)}</td>
      <td className="px-2 py-1 text-right">{fmtMM(row.dollarVolMM)}</td>
      <td className="px-2 py-1 text-right">
        {row.peFy2 != null && Number.isFinite(row.peFy2)
          ? row.peFy2.toFixed(2)
          : "—"}
      </td>
      <td
        className="px-2 py-1 whitespace-nowrap text-muted-foreground"
        title={row.nextEarnings
          ? `FMP calendar${row.earnTime === "bmo" ? " · pre-market" : row.earnTime === "amc" ? " · after close" : ""} — ${
              row.earnStatus === "Confirmed"
                ? "confirmed by the company"
                : row.earnStatus === "Projected"
                  ? "FMP's projected date, not yet confirmed by the company"
                  : "confirmation status unknown"
            }`
          : ""}
        data-testid={`gu-earn-${row.ticker}`}
        data-earn-status={row.earnStatus || undefined}
      >
        {row.nextEarnings == null ? (
          "—"
        ) : row.earnStatus === "Confirmed" ? (
          <span className="text-foreground">
            {row.nextEarnings}
            <span className="ml-1 text-emerald-400 font-bold">✓</span>
          </span>
        ) : row.earnStatus === "Projected" ? (
          <span className="italic opacity-70">
            {row.nextEarnings}
            <span className="ml-1 not-italic text-[9px] uppercase tracking-wide">est</span>
          </span>
        ) : (
          row.nextEarnings
        )}
      </td>
      <td
        className={`px-2 py-1 text-right font-mono tabular-nums ${
          row.earnDays == null ? "text-muted-foreground" : row.earnDays <= 2 ? "text-red-400 font-bold" : row.earnDays <= 7 ? "text-amber-400" : ""
        }`}
      >
        {row.earnDays ?? "—"}
      </td>
      <td
        className="px-2 py-1 font-mono"
        data-testid={`global-universe-fund-${row.ticker}`}
        title={row.reportedTitle ?? ""}
      >
        {row.reported ? (
          <span className="whitespace-nowrap">
            <span className="px-1 rounded bg-primary/10 text-primary">{row.reported}</span>
            {row.reportedDate && <span className="ml-1 text-[10px] text-muted-foreground">{shortDay(row.reportedDate)}</span>}
            {row.reportedUploadBehind && <span className="ml-1 text-[10px] text-amber-400" title="Uploaded fundamentals are behind this report">●</span>}
          </span>
        ) : <span className="opacity-50 italic">—</span>}
      </td>
      {tagColumns.map((c) => (
        <TagCell
          key={c.id}
          row={row}
          column={c}
          listId={`gu-tag-values-${c.id}`}
          className="px-2 py-1"
          testId={`gu-tag-${row.ticker}-${c.id}`}
        />
      ))}
      <td />
      <td className="px-2 py-1 text-center">
        <button
          type="button"
          onClick={() => {
            window.confirm(
              `Hide ${row.ticker} (${row.name}) from the global universe?\n\nIt will be excluded from every place that uses the global universe — pair-combo, optimizer "Global" mode, this explorer.\n\nRestorable from the header above.`
            ) && excludeTicker("global", row.ticker);
          }}
          className="text-muted-foreground hover:text-red-700 dark:hover:text-red-400"
          title={`Hide ${row.ticker} from global universe`}
        >
          <Trash2 className="w-3 h-3" />
        </button>
      </td>
    </tr>
  );

  // A group header: the levels it stands for, the count, and the totals under
  // their columns. `continued` = repeated at the top of a page it runs onto.
  const renderGroupHeader = (item: PagedDrawItem<GlobalRecord> & { kind: "group" }) => {
    const { node, depth, continued } = item;
    const folded = groups.isCollapsed(node.key);
    const head = node.trail.slice(0, -1);
    const last = node.trail[node.trail.length - 1];
    const sumCell = (sum: GroupSum | undefined, label: string, testId: string) => {
      const has = !!sum && sum.known > 0;
      return (
        <td
          className={`px-2 py-1 text-right tabular-nums ${has ? "text-foreground/80" : "text-muted-foreground"}`}
          title={has ? `Total ${label} of the ${sum!.known.toLocaleString()} of ${node.count.toLocaleString()} name(s) that have one` : `No ${label} for these names`}
          data-testid={testId}
        >
          {has ? fmtTotalMM(sum!.total) : "—"}
        </td>
      );
    };
    return (
      <tr
        key={`group:${node.key}${continued ? ":continued" : ""}`}
        className="bg-muted/40 border-y border-border cursor-pointer select-none hover:bg-muted/60"
        onClick={() => groups.toggle(node.key)}
        data-testid="gu-grouprow"
        data-group-key={node.key}
        data-depth={depth}
        data-count={node.count}
        data-collapsed={folded ? "true" : undefined}
        data-continued={continued ? "true" : undefined}
      >
        <td
          colSpan={4 + classTax.keys.length}
          className="py-1 pr-2 text-left text-[11px] font-semibold text-foreground/90"
          style={{ paddingLeft: 8 + depth * 16 }}
          title={node.levels.map((l, i) => `${levelLabel(l)}: ${node.values[i]}`).join("\n")}
        >
          <span className="inline-block w-3 text-muted-foreground">{folded ? "▸" : "▾"}</span>
          {head.length > 0 && <span className="font-normal text-muted-foreground">{head.join(" › ")} › </span>}
          <span data-testid="gu-grouprow-name">{last}</span>
          <span className="font-normal text-muted-foreground" data-testid="gu-grouprow-count"> · {node.count.toLocaleString()}</span>
          {continued && <span className="ml-1.5 font-normal italic text-muted-foreground">(continued)</span>}
        </td>
        <td />
        {sumCell(node.sums.marketCapMM, GLOBAL_COLS.marketCapMM.label, "gu-grouprow-mktcap")}
        {sumCell(node.sums.salesMM, GLOBAL_COLS.salesMM.label, "gu-grouprow-sales")}
        <td />
        {sumCell(node.sums.dollarVolMM, GLOBAL_COLS.dollarVolMM.label, "gu-grouprow-dollarvol")}
        <td colSpan={6 + tagColumns.length} />
      </tr>
    );
  };

  return (
    <div className="flex flex-col h-full overflow-hidden">
      {/* Header */}
      <div className="flex-shrink-0 px-4 pt-2 pb-1 border-b border-border bg-card">
        <div className="flex items-center gap-3 flex-wrap">
          <h2 className="text-sm font-bold text-foreground tracking-tight">
            Global Universe Explorer
          </h2>
          <span className="text-[10px] text-muted-foreground">
            {classTax.isBics ? "Bloomberg BICS" : "FactSet / RBICS"} classifications for every ticker available in optimizer "Global" mode
          </span>
          {!loading && !error && (
            <span className="ml-auto text-[10px] font-mono text-muted-foreground">
              <span className="text-cyan-400 font-bold">
                {sortedRows.length.toLocaleString()}
              </span>{" "}
              of {records.length.toLocaleString()} visible
              {excludedGlobal.size > 0 && (
                <span className="ml-1 text-red-400">
                  ({excludedGlobal.size.toLocaleString()} hidden)
                </span>
              )}
            </span>
          )}
        </div>
        {/* Kept in step with the alert app's price database (docs/universe-sync-plan.md) */}
        {sync && !error && <UniverseSyncLine sync={sync} delisted={delisted ?? []} />}
        {exportDate && !error && (
          <div className="mt-1 text-[10px] text-muted-foreground" data-testid="gu-export-date">
            Price, market cap, sales, volume and P/E FY2 are from the screen export of <span className="text-foreground font-semibold">{exportDate}</span>. They don't update daily.
          </div>
        )}
        {/* Exclusions management panel (global namespace) */}
        <div className="mt-1 rounded border border-border bg-card/50 text-[10px] font-mono">
          <button
            type="button"
            onClick={() => setShowExcluded((v) => !v)}
            className="w-full flex items-center gap-2 px-2 py-1 hover:bg-muted/40"
            title="Manage tickers hidden from the global universe"
          >
            <EyeOff className="w-3 h-3 text-red-700 dark:text-red-400" />
            <span className="font-bold">Exclusions</span>
            {excludedGlobal.size > 0 && (
              <span className="px-1.5 py-px rounded-full bg-red-500/15 text-red-700 dark:text-red-400">
                {excludedGlobal.size.toLocaleString()}
              </span>
            )}
            <span className="text-muted-foreground">hidden from global universe</span>
            {showExcluded ? <ChevronUp className="w-3 h-3 ml-auto" /> : <ChevronDown className="w-3 h-3 ml-auto" />}
          </button>
          {showExcluded && (
            <div className="px-2 py-2 border-t border-border space-y-2">
              <div className="flex items-center gap-1">
                <input
                  list="exclude-global-list"
                  value={excludeInput}
                  onChange={(e) => { setExcludeInput(e.target.value); setExcludeInvalid(false); }}
                  onKeyDown={(e) => { if (e.key === "Enter") addGlobalExclusion(); }}
                  placeholder="Add ticker to hide…"
                  className={`h-6 w-44 px-2 rounded bg-background border focus:outline-none focus:ring-1 focus:ring-primary ${excludeInvalid ? "border-red-500" : "border-border"}`}
                />
                <button
                  type="button"
                  onClick={addGlobalExclusion}
                  className="h-6 px-2 rounded border border-border text-muted-foreground hover:text-foreground inline-flex items-center gap-1"
                >
                  <EyeOff className="w-3 h-3" /> Hide
                </button>
                {excludeInvalid && <span className="text-red-700 dark:text-red-400">Unknown ticker</span>}
                {excludedGlobal.size > 0 && (
                  <button
                    type="button"
                    onClick={() => { window.confirm(`Restore all ${excludedGlobal.size} excluded global ticker(s)?`) && restoreAllExcluded("global"); }}
                    className="h-6 px-2 rounded text-muted-foreground hover:text-foreground inline-flex items-center gap-1 ml-auto"
                  >
                    <Undo2 className="w-3 h-3" /> Restore all
                  </button>
                )}
              </div>
              {excludedGlobal.size === 0 ? (
                <div className="text-muted-foreground italic">No exclusions — the full global universe is visible.</div>
              ) : (
                <div className="flex flex-wrap gap-1">
                  {[...excludedGlobal].sort().map((ticker) => (
                    <button
                      key={ticker}
                      type="button"
                      onClick={() => restoreExcludedTicker("global", ticker)}
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-background border border-border hover:border-primary hover:text-primary"
                      title={`Click to restore ${ticker}`}
                    >
                      {ticker}
                      <X className="w-2.5 h-2.5" />
                    </button>
                  ))}
                </div>
              )}
              <datalist id="exclude-global-list">
                {records.map((r: any) => <option key={r.ticker} value={r.ticker} />)}
              </datalist>
            </div>
          )}
        </div>
      </div>

      {/* Filters */}
      <div className="flex-shrink-0 px-4 py-2 border-b border-border bg-card/40">
        {loading ? (
          <div className="flex items-center gap-2 text-xs font-mono text-muted-foreground">
            <Loader2 className="w-3 h-3 animate-spin" /> Loading global universe…
          </div>
        ) : error ? (
          <div className="flex items-center gap-2 text-xs font-mono text-red-400">
            <AlertCircle className="w-3 h-3" /> {error}
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            <ClassificationFilters
              tickerPoolOverride={records as any[]}
              filters={classFilters}
              onFiltersChange={setClassFilters}
              search={search}
              onSearchChange={setSearch}
              manualTickers={pastedTickerSet}
              onManualTickersChange={(set) => {
                setPastedTickers(Array.from(set).join("\n"));
              }}
              filteredCount={filteredRows.length}
              totalCount={records.length}
              testIdPrefix="global-universe-filter"
            />
            <div className="flex items-end gap-2 flex-wrap">
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                  Paste tickers (whitespace / comma separated)
                </label>
                <textarea
                  value={pastedTickers}
                  onChange={(e) => setPastedTickers(e.target.value)}
                  rows={2}
                  className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 w-[480px] max-w-full focus:outline-none focus:ring-1 focus:ring-primary"
                  placeholder="NVDA AAPL MSFT  or  NVDA, AAPL, MSFT"
                  data-testid="global-universe-manual"
                />
              </div>
              <label
                className={`inline-flex items-center gap-1 h-6 px-1.5 rounded border text-[10px] font-mono cursor-pointer select-none ${reportedOnly ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground hover:text-foreground"}`}
                title={`Keep only names that reported earnings ${reportedWithinDays ? `in the last ${reportedWithinDays} days` : "at any point on record"} (FMP report dates, or an uploaded fundamentals print)`}
              >
                <input type="checkbox" className="h-3 w-3 accent-primary" checked={reportedOnly} onChange={(e) => setReportedOnly(e.target.checked)} data-testid="global-universe-reported-only" />
                Reported only
                <select
                  className="h-4 bg-transparent text-[10px] font-mono border-0 p-0 cursor-pointer focus:outline-none"
                  value={reportedWithinDays}
                  onChange={(e) => setReportedWithinDays(Number(e.target.value))}
                  onClick={(e) => e.stopPropagation()}
                  data-testid="global-universe-reported-window"
                  title="Report window"
                >
                  {[7, 14, 30, 90, 0].map((d) => <option key={d} value={d}>{d ? `last ${d}d` : "any"}</option>)}
                </select>
                ({reportedCount == null ? "…" : reportedCount.toLocaleString()})
              </label>
              <div className="flex flex-col gap-1 ml-auto max-w-[280px]">
                {groupPicked && (
                  <Hinted id="shared-scope-run-on-group">
                    <select
                      value=""
                      onChange={(e) => { if (e.target.value) runOnGroup(e.target.value); }}
                      className="h-6 text-[10px] font-mono bg-background border border-border rounded px-1 text-foreground"
                      data-testid="global-universe-run"
                    >
                      <option value="">Run on this group ({groupSize.toLocaleString()})…</option>
                      {SCOPE_TARGETS.map((t) => <option key={t.route} value={t.route}>{t.label}</option>)}
                    </select>
                  </Hinted>
                )}
                {groupPicked && groupSize !== sortedRows.length && (
                  <div className="text-[10px] text-yellow-400 leading-snug" data-testid="global-universe-run-note">
                    Run covers the group's {groupSize.toLocaleString()} names. Save as basket keeps these {sortedRows.length.toLocaleString()} rows.
                  </div>
                )}
                {sortedRows.length > 0 && sortedRows.length < records.length && (
                  <SaveGroupAsBasket rows={saveRows} suggestedName={groupName} testIdPrefix="global-universe" />
                )}
              </div>
              <div className="flex flex-col gap-1">
                <button
                  onClick={handleExportCsv}
                  disabled={sortedRows.length === 0}
                  className="text-[10px] font-mono font-bold px-2.5 py-1 rounded bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-40 flex items-center gap-1.5"
                  data-testid="global-universe-export"
                >
                  <Download className="w-3 h-3" /> Export CSV
                </button>
                <button
                  onClick={handleReset}
                  className="text-[10px] font-mono px-2.5 py-1 rounded bg-background text-muted-foreground border border-border hover:text-foreground flex items-center gap-1.5"
                  data-testid="global-universe-reset"
                >
                  <RotateCcw className="w-3 h-3" /> Reset
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Table */}
      <TagValueDatalists prefix="gu" />
      {classTax.keys.map((k) => (
        <datalist key={k} id={`gu-class-values-${k}`}>
          {(classValues[k] ?? []).map((v) => <option key={v} value={v} />)}
        </datalist>
      ))}
      {!loading && !error && (
        <div className="flex-shrink-0 px-4 py-1 border-b border-border bg-card/40 text-[10px] text-muted-foreground flex items-center gap-3 flex-wrap" data-testid="gu-reclass-bar">
          <span className="italic">Click any classification cell to reclassify (Enter saves, Esc cancels, clear the text to revert). Edits are shared with Universe › Workbook: a workbook name (<span className="text-primary">WB</span>) changes on both tabs, and groups, scopes and auto baskets follow. <span className="not-italic font-medium">+ Tag</span> at the end of the header adds your own tag column, shared with Workbook and filterable on every ticker picker.</span>
          {globalEditCount > 0 && <span className="text-amber-700 dark:text-amber-400" data-testid="gu-reclass-count">{globalEditCount} Global-only name{globalEditCount === 1 ? "" : "s"} reclassified</span>}
          {orphans.length > 0 && (
            <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400" data-testid="gu-reclass-orphans" title={orphans.join(", ")}>
              {orphans.length} reclassification{orphans.length === 1 ? "" : "s"} on names in neither file
              <button
                type="button"
                className="underline hover:text-foreground"
                data-testid="gu-reclass-orphans-clean"
                onClick={() => {
                  if (window.confirm(`Remove ${orphans.length} reclassification(s) on names that are in neither the workbook nor the global file?

${orphans.join(", ")}

(A workbook ticker that comes back later would lose its edit.)`)) {
                    for (const k of orphans) revertClassificationOverride(k);
                  }
                }}
              >
                clean up
              </button>
            </span>
          )}
        </div>
      )}
      {!loading && !error && (
        <GroupByBar
          prefix="gu"
          levels={classTax.keys.map((k) => ({ key: k, label: levelLabel(k) }))}
          groupBy={groupBy}
          onGroupBy={setGroupBy}
          nested={groupNested}
          onNested={setGroupNested}
          atTopLevel={atTopLevel}
          groupCount={groupTree ? groupKeys.length : null}
          nameCount={sortedRows.length}
          allCollapsed={groups.allCollapsed(groupKeys)}
          onToggleAll={() => groups.toggleAll(groupKeys)}
          hint={GLOBAL_GROUP_BY}
        />
      )}
      <ColumnFilterBar cf={cf} shown={sortedRows.length} total={baseRows.length} className="flex-shrink-0 px-4 py-1 border-b border-border bg-card/60" />
      <div className="flex-1 overflow-auto">
        {!loading && !error && (
          <table className="w-full border-collapse text-[11px] font-mono">
            <thead>
              <tr>
                {ColHeader("ticker", GLOBAL_COLS.ticker.label, "left", GLOBAL_COLS.ticker.hint)}
                {ColHeader("name", GLOBAL_COLS.name.label, "left", GLOBAL_COLS.name.hint)}
                {ColHeader("nation", GLOBAL_COLS.nation.label, "left", GLOBAL_COLS.nation.hint)}
                {ColHeader("exchange", GLOBAL_COLS.exchange.label, "left", GLOBAL_COLS.exchange.hint)}
                {classTax.keys.map((k) => <Fragment key={k}>{ColHeader(k, classTax.isBics ? classTax.label(k) : LABELS[k])}</Fragment>)}
                {ColHeader("price", GLOBAL_COLS.price.label, "right", GLOBAL_COLS.price.hint)}
                {ColHeader("marketCapMM", GLOBAL_COLS.marketCapMM.label, "right", GLOBAL_COLS.marketCapMM.hint)}
                {ColHeader("salesMM", GLOBAL_COLS.salesMM.label, "right", GLOBAL_COLS.salesMM.hint)}
                {ColHeader("adv", GLOBAL_COLS.adv.label, "right", GLOBAL_COLS.adv.hint)}
                {ColHeader("dollarVolMM", GLOBAL_COLS.dollarVolMM.label, "right", GLOBAL_COLS.dollarVolMM.hint)}
                {ColHeader("peFy2", GLOBAL_COLS.peFy2.label, "right", GLOBAL_COLS.peFy2.hint)}
                {ColHeader("nextEarnings", GLOBAL_COLS.nextEarnings.label, "left", GLOBAL_COLS.nextEarnings.hint)}
                {ColHeader("earnDays", GLOBAL_COLS.earnDays.label, "right", GLOBAL_COLS.earnDays.hint)}
                {ColHeader("reported", GLOBAL_COLS.reported.label, "left", GLOBAL_COLS.reported.hint)}
                {tagColumns.map((c) => {
                  const key = tagFilterKey(c.id);
                  return (
                    <th
                      key={key}
                      onClick={() => handleSort(key)}
                      className="px-2 py-1.5 text-[10px] font-mono font-bold tracking-wider text-muted-foreground border-b border-border bg-card sticky top-0 cursor-pointer select-none hover:text-foreground align-bottom text-left"
                      data-testid={`global-universe-tagcol-${c.id}`}
                      data-col={key}
                    >
                      <span className="inline-flex items-end gap-1">
                        <span><TagColumnLabel column={c} />{sortSuffix(key)}</span>
                        <ColumnFilterButton cf={cf} columnKey={key} rows={baseRows} />
                        <TagColumnMenu column={c} shownRows={sortedRows as GlobalRecord[]} testId={`global-universe-tagcol-${c.id}`} />
                      </span>
                    </th>
                  );
                })}
                <th className="px-1 py-1.5 border-b border-border bg-card sticky top-0 align-bottom">
                  <AddTagColumnButton testId="global-universe-add-tag-column" />
                </th>
                <th className="px-2 py-1.5 text-[10px] font-mono font-bold uppercase tracking-wider text-muted-foreground border-b border-border bg-card sticky top-0 w-10">
                  {" "}
                </th>
              </tr>
            </thead>
            <tbody>
              {pageItems
                ? pageItems.map((d) => (d.kind === "group" ? renderGroupHeader(d) : renderRow(d.row, d.depth)))
                : pageRows.map((row: any) => renderRow(row))}
              {sortedRows.length === 0 && (
                <tr>
                  <td
                    colSpan={99}
                    className="px-4 py-8 text-center text-muted-foreground text-xs"
                  >
                    No tickers match the current filters. Pick at least one facet, type in the
                    search box, or paste tickers above.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        )}
      </div>

      {/* Pagination */}
      {!loading && !error && totalPages > 1 && (
        <div className="flex-shrink-0 px-4 py-1.5 border-t border-border bg-card flex items-center gap-2 text-[10px] font-mono">
          <span className="text-muted-foreground">
            Page{" "}
            <span className="text-foreground font-bold" data-testid="gu-page">{safePage + 1}</span> / <span data-testid="gu-pages">{totalPages}</span> (
            {sortedRows.length.toLocaleString()} rows{groupDraw ? `, ${groupDraw.length.toLocaleString()} lines with group headers` : ""})
          </span>
          <button
            onClick={() => setPage(Math.max(0, safePage - 1))}
            disabled={safePage === 0}
            data-testid="gu-page-prev"
            className="px-2 py-0.5 rounded border border-border bg-background text-muted-foreground hover:text-foreground disabled:opacity-30"
          >
            ← Prev
          </button>
          <button
            onClick={() => setPage(Math.min(totalPages - 1, safePage + 1))}
            disabled={safePage >= totalPages - 1}
            data-testid="gu-page-next"
            className="px-2 py-0.5 rounded border border-border bg-background text-muted-foreground hover:text-foreground disabled:opacity-30"
          >
            Next →
          </button>
        </div>
      )}
    </div>
  );
}
