// Gap Fill Screener — scans the filtered universe's daily OHLC for price gaps
// that are STILL OPEN (unfilled) and shows the % return needed to fill each.
//
// Detection (full gaps only, on adjusted OHLC):
//   gap UP at bar t:   low[t]  > high[t-1]  → fill level = prior high[t-1];
//                      filled when a later bar's low  <= fill level.
//   gap DOWN at bar t: high[t] < low[t-1]   → fill level = prior low[t-1];
//                      filled when a later bar's high >= fill level.
//   % to fill = (fillLevel / currentPrice − 1) × 100 — negative for open
//   gap-ups (price must fall to fill), positive for open gap-downs.

import { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { fetchWorkbookTickers, type TickerMeta } from "@/lib/fetchWorkbookTickers";
import { fetchTickerOHLCV } from "@/lib/fetchTickerOHLCV";
import { DATE_PRESETS, getDateRangeFromPreset, sliceDateRange, dateRangeAsOf } from "@/lib/datePresets";
import DateInput from "@/components/DateInput";
import { sendConfigToCharts } from "@/lib/chartIndicatorHandoff";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { useWorkspaceState } from "@/lib/workspaceState";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { useUniverse } from "@/lib/universeContext";
import { useGroupScope } from "@/lib/useGroupScope";
import { inSelection, type ScopeRow } from "@/lib/groupScope";
import { GroupScopeControl } from "@/components/GroupScopeControl";
import { Hinted } from "@/components/Hinted";
import { TableWindow, SpacerRow } from "@/components/TableWindow";
import { SkippedNames } from "@/components/SkippedNames";
import { forEachBounded, scopeTargets, sessionRows } from "@/lib/boundedRun";
import { useTableSort, SortHeader } from "@/lib/useTableSort";
import type { Hint } from "@/lib/hints/types";
import { useBasketScope, BasketScopeSelect, BasketPriceOnlyNote } from "@/components/BasketScopeSelect";
import { useBasketOutsiders } from "@/lib/basketMembers";
import { PagePresets } from "@/components/PagePresets";
import { useUniversePin } from "@/lib/universePin";
import { UniversePinBanner } from "@/components/UniversePinBanner";
import { scanGapsItem, MIN_BARS, type GapRow } from "@/lib/gapFillEngine";
import { AlertMeButton } from "@/components/AlertMeButton";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { BacktestInUniversalButton } from "@/components/BacktestInUniversalButton";
import { GAP_FILL_SIGNALS } from "@/lib/universalHandoff";

// ─── Types ───────────────────────────────────────────────────────────────────


/** The gap's far edge; derived from gapSizePct for rows saved before farLevel existed. */
function gapFarLevel(row: GapRow): number {
  if (Number.isFinite(row.farLevel)) return row.farLevel as number;
  return row.direction === "up"
    ? row.fillLevel * (1 + row.gapSizePct / 100)
    : row.fillLevel * (1 - row.gapSizePct / 100);
}

/** Stable identity for row selection across sorts. */
const rowKey = (row: GapRow) => `${row.ticker}|${row.gapDate}|${row.direction}`;

interface SkippedEntry { ticker: string; reason: string; }

/** Gap rows kept in the session copy; a group run can make far more. */
const MAX_SESSION_ROWS = 5000;

// Column filters — % columns are already stored in % units. Labels match the
// headers below; GAP_HINTS are their hover definitions (docs/plain-english-headers-plan.md §E4).
const GAP_HINTS: Record<string, Hint> = {
  direction: { does: "Up gap = an unfilled zone below the price; down gap = an unfilled zone above it.", read: "(filled) = the gap has since been filled." },
  gapDate: { does: "Date of the gap bar." },
  gapSizePct: { does: "Size of the gap itself, as % of the fill level." },
  fillLevel: { does: "Price that fills the gap: the prior bar's close (open gaps) or high / low (full gaps)." },
  currentPrice: { does: "Latest close in the scanned range." },
  pctToFill: { does: "Signed % move from the last price to the fill level: (fill level ÷ price − 1) × 100.", read: "Negative = price must fall to fill (up gaps); positive = it must rise." },
  daysOpen: { does: "Bars since the gap bar: trading days, or weeks on a weekly scan.", read: "For a filled gap, the bars it took to fill." },
  odds: { does: "This name's own history: share of its past gaps in the same direction and size bucket that filled within 20 trading days (4 weeks on a weekly scan).", read: "Only gaps before this row's date count; n = how many such gaps." },
};
const GAP_COLUMNS: FilterColumn<GapRow>[] = [
  { key: "ticker", type: "text", label: "Ticker", get: (r) => r.ticker },
  { key: "direction", type: "cat", label: "Gap direction", get: (r) => (r.filled ? `${r.direction} (filled)` : r.direction) },
  { key: "gapDate", type: "date", label: "Gap date", get: (r) => r.gapDate },
  { key: "gapSizePct", type: "num", label: "Gap size %", get: (r) => r.gapSizePct },
  { key: "fillLevel", type: "num", label: "Fill level", get: (r) => r.fillLevel },
  { key: "currentPrice", type: "num", label: "Last price", get: (r) => r.currentPrice },
  { key: "pctToFill", type: "num", label: "Move to fill %", get: (r) => r.pctToFill },
  { key: "daysOpen", type: "num", label: "Bars open", get: (r) => r.daysOpen },
  { key: "odds", type: "num", label: "Own fill odds %", get: (r) => r.odds?.rate ?? null },
];


// ─── Component ───────────────────────────────────────────────────────────────

export default function GapFillScreener({ embedded = false }: { embedded?: boolean } = {}) {
  const { universeTickers } = useUniverse();
  const [allTickers, setAllTickers] = useState<TickerMeta[]>([]);
  useEffect(() => { fetchWorkbookTickers().then(setAllTickers).catch(() => {}); }, []);

  const [search, setSearch] = useState("");

  // Global universe narrowing first (so basket-as-universe works), then page filters.
  const universeNarrowed = useMemo(
    () => (universeTickers ? allTickers.filter((t) => universeTickers.has(t.ticker)) : allTickers),
    [allTickers, universeTickers],
  );
  // Source, levels, geography and typed names (docs/group-scope-plan.md).
  const group = useGroupScope(universeNarrowed as ScopeRow[], "gapfill");
  // Optional basket scope on top of the group filters (no-op when unset).
  const basketScope = useBasketScope("reit-viz:basket-scope:gap-fill");
  const universePin = useUniversePin();
  const basketOutside = useBasketOutsiders(basketScope.members, allTickers, group.pool);
  const basketExtras = useMemo(() => inSelection(basketOutside, group.selection), [basketOutside, group.selection]);
  // Scan targets under the live definition (group, basket, search, outsiders).
  const liveScanPool = useMemo(
    () => scopeTargets(group.rowsWithBasket(!!basketScope.members), { inScope: basketScope.inScope, manual: group.manual, search, extras: basketExtras }),
    [group.members, group.rowsWithBasket, group.manual, search, basketScope.members, basketExtras],
  );
  // Broadest targets (whole group pool + basket outsiders): a template's exact saved list picks from these.
  const fullPool = useMemo(
    () => scopeTargets(group.pool, { inScope: () => true, manual: new Set<string>(), extras: basketOutside }),
    [group.pool, basketOutside],
  );
  const scanPool = useMemo(
    () => (universePin.exact ? universePin.pick(fullPool, (t) => t.ticker) : liveScanPool),
    [universePin.exact, universePin.pick, fullPool, liveScanPool],
  );
  const liveScanTickers = useMemo(() => liveScanPool.map((t) => t.ticker), [liveScanPool]);
  const fullPoolTickers = useMemo(() => fullPool.map((t) => t.ticker), [fullPool]);

  // ── Scan config
  const [datePreset, setDatePreset] = useState("1y");
  const [minGapPct, setMinGapPct] = useState(0.5);
  const [dirFilter, setDirFilter] = useState<"both" | "up" | "down">("both");
  const [includeFilled, setIncludeFilled] = useState(false);
  // Daily or weekly full gaps (frequency plan F3 #11).
  const [bars, setBars] = useState<"daily" | "weekly">("daily");

  // ── Run state
  const [running, setRunning] = useState(false);
  // "As of": scan the preset's span ending on this date (what the screen showed that day). Empty = today.
  const [asOf, setAsOf] = useState("");
  const [progress, setProgress] = useState({ current: 0, total: 0 });
  const [results, setResults] = useState<GapRow[]>([]);
  const [skipped, setSkipped] = useState<SkippedEntry[]>([]);
  const cancelRef = useRef(false);

  const cf = useColumnFilters(GAP_COLUMNS, { persistKey: "gap-fill" });

  // ── Persistence (config + results)
  const serializeState = useCallback(
    () => ({
      groupScope: group.serialize(),
      search,
      datePreset,
      asOf,
      minGapPct,
      dirFilter,
      includeFilled,
      bars,
      colFilters: cf.filters,
      rows: sessionRows(results, MAX_SESSION_ROWS),
      skipped,
      universePin: universePin.serialize(),
    }),
    [universePin.serialize, group.serialize, search, datePreset, asOf, minGapPct, dirFilter, includeFilled, bars, cf.filters, results, skipped],
  );
  const hydrateState = useCallback((state: any) => {
    if (!state || typeof state !== "object") return;
    if (state.groupScope) group.hydrate(state.groupScope);
    // State saved before the group scope: always the workbook.
    else if (state.classFiltersSer) group.hydrate({ source: "workbook", filters: state.classFiltersSer, manual: Array.isArray(state.manualTickers) ? state.manualTickers.filter((t: any) => typeof t === "string") : [] });
    if (typeof state.search === "string") setSearch(state.search);
    if (typeof state.datePreset === "string" && DATE_PRESETS.some((p) => p.key === state.datePreset)) setDatePreset(state.datePreset);
    if (typeof state.asOf === "string") setAsOf(state.asOf);
    if (typeof state.minGapPct === "number" && Number.isFinite(state.minGapPct)) setMinGapPct(state.minGapPct);
    if (state.dirFilter === "both" || state.dirFilter === "up" || state.dirFilter === "down") setDirFilter(state.dirFilter);
    if (typeof state.includeFilled === "boolean") setIncludeFilled(state.includeFilled);
    setBars(state.bars === "weekly" ? "weekly" : "daily");
    if (Array.isArray(state.rows)) setResults(state.rows);
    if (Array.isArray(state.skipped)) setSkipped(state.skipped);
    if (state.colFilters !== undefined) cf.setAll(state.colFilters);
    if ("universePin" in state) universePin.hydrate(state.universePin);
  }, [cf.setAll, group.hydrate, universePin.hydrate]);
  useWorkspaceState("gap-fill", serializeState, hydrateState);

  // ── Run
  const handleStop = useCallback(() => { cancelRef.current = true; }, []);
  const handleRun = useCallback(async () => {
    if (scanPool.length === 0) return;
    cancelRef.current = false;
    setRunning(true);
    setResults([]);
    setSkipped([]);
    setProgress({ current: 0, total: scanPool.length });
    const dateRange = dateRangeAsOf(getDateRangeFromPreset(datePreset), asOf);
    // Slots keep input order, so the result doesn't depend on which load finishes first.
    const slots: Array<{ rows: GapRow[] } | { skip: SkippedEntry }> = new Array(scanPool.length);
    let done = 0;
    await forEachBounded(scanPool, async (item, i) => {
      try {
        const r = await scanGapsItem(item, { dateRange, minGapPct, dirFilter, includeFilled, withOdds: true, bars });
        slots[i] = "skip" in r ? { skip: { ticker: item.ticker, reason: r.skip } } : { rows: r.rows };
      } catch (err: any) {
        slots[i] = { skip: { ticker: item.ticker, reason: err?.message || "error" } };
      }
      setProgress({ current: ++done, total: scanPool.length });
      if (done % 5 === 0) await new Promise((r) => setTimeout(r, 0));
    }, { isCancelled: () => cancelRef.current });
    const rows: GapRow[] = [];
    const resultSkipped: SkippedEntry[] = [];
    for (const s of slots) {
      if (!s) continue;
      if ("skip" in s) resultSkipped.push(s.skip);
      else for (const r of s.rows) rows.push(r);
    }

    // Nearest-to-fill first (open gaps closest to price at top).
    rows.sort((a, b) => Math.abs(a.pctToFill) - Math.abs(b.pctToFill));
    setResults(rows);
    setSkipped(resultSkipped);
    setRunning(false);
  }, [scanPool, datePreset, asOf, minGapPct, dirFilter, includeFilled, bars]);

  // ── Sortable results
  const sort = useTableSort<GapRow>("", "desc", "desc", "gapfill");

  // ── Saved workspace: settings only (scan rows/skipped are run results)
  const serializeWorkspace = useCallback(() => {
    const { rows: _r, skipped: _s, ...settings } = serializeState() as any;
    return {
      ...settings,
      basketId: basketScope.basketId,
      sortKey: sort.sortKey,
      sortDir: sort.sortDir,
    };
  }, [serializeState, basketScope.basketId, sort.sortKey, sort.sortDir]);
  const restoreWorkspace = useCallback((state: any) => {
    if (!state || typeof state !== "object") return;
    const { rows: _r, skipped: _s, ...settings } = state;
    hydrateState(settings);
    // Workspaces saved before the group scope kept geography here.
    if (!state.groupScope) group.hydrate({ nations: Array.isArray(state.geoNations) ? state.geoNations : undefined, exchanges: Array.isArray(state.geoExchanges) ? state.geoExchanges : undefined });
    if (typeof state.basketId === "string") basketScope.setBasketId(state.basketId);
    if (typeof state.sortKey === "string") sort.setSort(state.sortKey, state.sortDir === "asc" ? "asc" : "desc");
  }, [hydrateState, group.hydrate, basketScope.setBasketId, sort.setSort]);
  useWorkspaceTab("gap-fill-screener", serializeWorkspace, restoreWorkspace);
  const cfResults = useMemo(() => cf.apply(results), [cf.apply, results]);
  const sortedResults = sort.apply(cfResults, (row, key) => {
    switch (key) {
      case "ticker": return row.ticker;
      case "direction": return row.direction;
      case "gapDate": return row.gapDate;
      case "gapSizePct": return row.gapSizePct;
      case "fillLevel": return row.fillLevel;
      case "currentPrice": return row.currentPrice;
      case "pctToFill": return row.pctToFill;
      case "daysOpen": return row.daysOpen;
      case "odds": return row.odds?.rate ?? null;
      default: return null;
    }
  });

  const openCount = cfResults.filter((r) => !r.filled).length;
  const tickerCount = useMemo(() => new Set(cfResults.map((r) => r.ticker)).size, [cfResults]);

  // ── Multi-select for sending several gaps at once.
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const toggleSelected = useCallback((key: string) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      next.has(key) ? next.delete(key) : next.add(key);
      return next;
    });
  }, []);

  // ── Send gaps to Charts as shaded gap zones (fill level + far edge + band).
  // Accepts any number of rows, possibly across tickers: seeds are written per
  // ticker and the chart opens on the first row's ticker — the other tickers'
  // zones appear when you switch to them.
  const sendToCharts = useCallback((rowsToSend: GapRow[]) => {
    if (rowsToSend.length === 0) return;
    try {
      const byTicker = new Map<string, GapRow[]>();
      for (const row of rowsToSend) {
        const t = row.ticker.toUpperCase();
        if (!byTicker.has(t)) byTicker.set(t, []);
        byTicker.get(t)!.push(row);
      }
      for (const key of ["reit-viz-srlevel-seeds-v1", "reit-viz-srlevel-persistent-v1"]) {
        const raw = localStorage.getItem(key);
        let store: Record<string, any[]> = {};
        try { store = raw ? JSON.parse(raw) : {}; } catch { store = {}; }
        for (const [ticker, tickerRows] of byTicker) {
          const existing = Array.isArray(store[ticker]) ? store[ticker] : [];
          existing.push(...tickerRows.map((row) => ({
            type: "gapzone", price: row.fillLevel, price2: gapFarLevel(row),
            direction: row.direction, gapDate: row.gapDate,
            maType: null, maPeriod: null, fibLevel: null,
            touchCount: 0, bounceReverseRate: 0, holdRate: 0,
            compositeScore: Math.min(1, row.gapSizePct / 10),
            futureBars: 60, createdAt: Date.now(),
          })));
          store[ticker] = existing;
        }
        localStorage.setItem(key, JSON.stringify(store));
      }
      const primary = rowsToSend[0].ticker.toUpperCase();
      const toast = document.createElement("div");
      toast.textContent =
        rowsToSend.length === 1
          ? `Sent gap zone $${rowsToSend[0].fillLevel.toFixed(2)} for ${primary} → Charts`
          : `Sent ${rowsToSend.length} gap zones (${byTicker.size} ticker${byTicker.size > 1 ? "s" : ""}) → Charts`;
      toast.className = "fixed top-4 right-4 z-50 px-3 py-2 rounded bg-cyan-500/20 text-cyan-300 text-xs font-mono border border-cyan-500/40 shadow-lg";
      document.body.appendChild(toast);
      setTimeout(() => toast.remove(), 2500);
      sendConfigToCharts({ ticker: primary, label: rowsToSend.length === 1 ? "Gap zone" : `${rowsToSend.length} gap zones`, source: "research:gapfill", indicators: [] });
    } catch (err) { console.error("[GapFillScreener] send failed", err); }
  }, []);

  // ── CSV export
  const exportCsv = useCallback(() => {
    if (sortedResults.length === 0) return;
    const headers = ["ticker", "name", "direction", "gap_date", "gap_size_pct", "fill_level", "current_price", "pct_to_fill", "days_open", "filled", "fill_date"];
    const dataRows = sortedResults.map((r) => [
      r.ticker, `"${r.name.replace(/"/g, '""')}"`, r.direction, r.gapDate, r.gapSizePct.toFixed(4),
      r.fillLevel.toFixed(4), r.currentPrice.toFixed(4), r.pctToFill.toFixed(4), r.daysOpen,
      r.filled ? "1" : "0", r.fillDate ?? "",
    ]);
    const csv = [headers.join(","), ...dataRows.map((r) => r.join(","))].join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `gap-fill-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }, [sortedResults]);

  const inputCls = "text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground";

  return (
    <div className={embedded ? "" : "h-full overflow-y-auto"} data-testid="gap-fill-page">
      <div className={`${embedded ? "" : "p-3 "}text-xs font-mono space-y-3`}>
        {/* Title */}
        <div className="flex items-start justify-between gap-2">
          <div className={embedded ? "hidden" : ""}>
          <h1 className="text-base font-bold">Gap Fill Screener</h1>
          <p className="text-[10px] text-muted-foreground">
            Scans {bars === "weekly" ? "weekly" : "daily"} OHLC for full price gaps (bar's low above the prior high, or high below the prior low) that
            are still open, and shows the % move from the current price needed to fill each one. Gap-ups above price
            need a decline to fill (negative %); gap-downs below price need a rally (positive %).
          </p>
          </div>
          <BacktestInUniversalButton signalIds={GAP_FILL_SIGNALS} from="Gap Fill" testId="gapfill-backtest-universal"
            title="Backtest gap fills in the Universal Hit-Rate screener (its 'Price gap (fill trade)' event uses this page's gap definition: long the fill of a gap down, short the fill of a gap up)" />
          <PagePresets
            storageKey="reit-viz:gap-fill:presets"
            capture={() => { const { rows, skipped: sk, ...cfg } = serializeState() as any; return cfg; }}
            apply={hydrateState}
            testIdPrefix="gapfill-presets"
            universe={() => scanPool.map((t) => t.ticker)}
            pin={universePin}
          />
        </div>

        {/* Source, classification, geography, typed names */}
        <GroupScopeControl scope={group} dailySessions={false} />
        <div className="flex items-center gap-1.5 flex-wrap">
          <Hinted id="shared-clf-search"><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search ticker or name" className={`${inputCls} w-44`} data-testid="gapfill-search" /></Hinted>
          <BasketScopeSelect scope={basketScope} />
          <BasketPriceOnlyNote scope={basketScope} count={basketExtras.length} />
          {(search || basketScope.basketId) && (<span className="text-[10px] text-muted-foreground" data-testid="gapfill-pool-count">{scanPool.length} of {group.members.length} after search and basket</span>)}
        </div>
        {universePin.state && (
          <UniversePinBanner pin={universePin} liveTickers={liveScanTickers} available={fullPoolTickers} testIdPrefix="gapfill-pin" />
        )}

        {/* Scan config */}
        <div className="flex flex-wrap items-end gap-3 border border-border rounded p-2 bg-card/40">
          <div className="flex flex-col">
            <label className="text-[9px] uppercase text-muted-foreground tracking-wider">Date range</label>
            <select value={datePreset} onChange={(e) => setDatePreset(e.target.value)} className={`${inputCls} mt-0.5`} data-testid="gapfill-date-preset">
              {DATE_PRESETS.map((p) => (<option key={p.key} value={p.key}>{p.label}</option>))}
            </select>
          </div>
          <div className="flex flex-col">
            <label className="text-[9px] uppercase text-muted-foreground tracking-wider" title="Scan as of this date: the preset's span ending there, so the screen shows what it showed that day. Empty = today.">As of</label>
            <div className="flex items-center gap-1 mt-0.5">
              <DateInput className="h-7 text-[11px] px-1.5 w-28" value={asOf} onChange={(v) => setAsOf(v || "")} data-testid="gapfill-asof" />
              {asOf && (<button type="button" className="text-[10px] text-muted-foreground hover:text-foreground" onClick={() => setAsOf("")} title="Back to today" data-testid="gapfill-asof-clear">Latest</button>)}
            </div>
          </div>
          <div className="flex flex-col">
            <label className="text-[9px] uppercase text-muted-foreground tracking-wider" title="Minimum gap size (low-to-prior-high distance) as % of the prior extreme">Min gap %</label>
            <input type="number" min={0} step={0.1} value={minGapPct}
              onChange={(e) => { const v = parseFloat(e.target.value); if (Number.isFinite(v) && v >= 0) setMinGapPct(v); }}
              className={`${inputCls} mt-0.5 w-20`} data-testid="gapfill-min-gap" />
          </div>
          <div className="flex flex-col">
            <label className="text-[9px] uppercase text-muted-foreground tracking-wider">Direction</label>
            <div className="flex items-center gap-0.5 mt-0.5">
              {(["both", "up", "down"] as const).map((d) => (
                <button key={d} onClick={() => setDirFilter(d)}
                  className={`text-[11px] px-2 py-1 rounded border ${dirFilter === d ? "bg-primary text-primary-foreground border-primary" : "bg-background text-muted-foreground border-border hover:text-foreground"}`}
                  data-testid={`gapfill-dir-${d}`}>
                  {d === "both" ? "Both" : d === "up" ? "▲ Up" : "▼ Down"}
                </button>
              ))}
            </div>
          </div>
          <div title="Bar size: daily full gaps, or weekly — a week's low above the prior week's high (or high below its low), on weekly OHLC. The unfinished current week can fill a gap but never makes one.">
            <div className="text-[10px] text-muted-foreground">Bars</div>
            <div className="flex gap-1 mt-0.5">
              {(["daily", "weekly"] as const).map((b) => (
                <button key={b} type="button" onClick={() => setBars(b)} data-testid={`gapfill-bars-${b}`}
                  className={`text-[11px] px-2 py-1 rounded border ${bars === b ? "bg-primary text-primary-foreground border-primary" : "bg-background text-muted-foreground border-border hover:text-foreground"}`}>
                  {b === "daily" ? "Daily" : "Weekly"}
                </button>
              ))}
            </div>
          </div>
          <label className="flex items-center gap-1.5 text-[11px] pb-1 cursor-pointer" title="Also list gaps that have already been filled (with their fill date)">
            <input type="checkbox" checked={includeFilled} onChange={(e) => setIncludeFilled(e.target.checked)} data-testid="gapfill-include-filled" />
            Include filled
          </label>
          <div className="flex-1" />
          {running ? (
            <button onClick={handleStop} className="text-[11px] font-bold px-4 py-1 rounded bg-rose-500/20 text-rose-300 border border-rose-500/40" data-testid="gapfill-stop">Stop</button>
          ) : (
            <button onClick={handleRun} disabled={scanPool.length === 0}
              className="text-[11px] font-bold px-4 py-1 rounded bg-primary text-primary-foreground disabled:opacity-50"
              data-testid="gapfill-run">
              Run · {scanPool.length} tickers
            </button>
          )}
          <AlertMeButton
            screenId="gap-fill"
            route="/gap-fill"
            presetKey="reit-viz:gap-fill:presets"
            defaultName={`Gap Fill · ${bars === "weekly" ? "weekly " : ""}${dirFilter === "both" ? "gaps" : `${dirFilter} gaps`} ≥ ${minGapPct}%`}
            getSpec={() => {
              if (scanPool.length === 0) return { error: "Nothing in scope to scan." };
              if (asOf) return { error: "Clear the as-of date first — a nightly alert runs on each night's data." };
              return {
                spec: { items: scanPool.map((t: any) => ({ ticker: t.ticker, name: t.name })), datePreset, minGapPct, dirFilter, ...(bars === "weekly" ? { bars } : {}) },
                summary: `Every night: scan ${scanPool.length} names and report each new open ${bars === "weekly" ? "weekly " : ""}${dirFilter === "both" ? "" : `${dirFilter} `}gap of ≥ ${minGapPct}%${bars === "weekly" ? " (completed weeks)" : ""}.`,
              };
            }}
            getConfig={() => { const { rows, skipped: sk, ...cfg } = serializeState() as any; return cfg; }}
            testIdPrefix="gapfill-alert"
          />
        </div>

        {/* Progress */}
        {running && (<div className="text-[10px] text-muted-foreground">Scanning {progress.current} / {progress.total}…</div>)}

        {/* Results */}
        <div className="border border-border rounded">
          <div className="flex items-center bg-card/50 border-b border-border">
            <span className="flex-1 px-2 py-1 text-[11px] font-bold">
              {openCount} open gap{openCount === 1 ? "" : "s"} across {tickerCount} ticker{tickerCount === 1 ? "" : "s"}
              {includeFilled && cfResults.length > openCount && (<span className="ml-2 text-[10px] text-muted-foreground">(+{cfResults.length - openCount} filled)</span>)}
              {skipped.length > 0 && (<span className="ml-2 text-[10px] text-muted-foreground">({skipped.length} skipped)</span>)}
            </span>
            <button
              onClick={() => sendToCharts(sortedResults.filter((r) => selectedKeys.has(rowKey(r))))}
              disabled={selectedKeys.size === 0}
              className="px-2 py-0.5 rounded text-[10px] bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 hover:bg-cyan-500/30 disabled:opacity-40 disabled:cursor-not-allowed"
              data-testid="gapfill-send-selected"
              title="Draw every checked gap on the Charts tab as a shaded zone">
              → Charts ({selectedKeys.size})
            </button>
            <button onClick={exportCsv} disabled={sortedResults.length === 0}
              className="mx-2 px-2 py-0.5 rounded text-[10px] border border-border text-muted-foreground hover:text-foreground hover:bg-card/80 disabled:opacity-40 disabled:cursor-not-allowed"
              data-testid="gapfill-export-csv">
              CSV
            </button>
          </div>
          {results.length === 0 && !running ? (
            <div className="p-3 text-[11px] text-muted-foreground">No gaps yet. Set the filters and date range above, then click Run.</div>
          ) : (
            <TableWindow count={sortedResults.length} testId="gapfill-table-window">{(w) => (<>
              <ColumnFilterBar cf={cf} shown={cfResults.length} total={results.length} className="px-2 py-1 border-b border-border" />
              <table className="w-full text-[11px]">
                <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card">
                  <tr>
                    <th className="px-2 py-1">
                      <input
                        type="checkbox"
                        checked={sortedResults.length > 0 && sortedResults.every((r) => selectedKeys.has(rowKey(r)))}
                        onChange={(e) =>
                          setSelectedKeys(e.target.checked ? new Set(sortedResults.map(rowKey)) : new Set())
                        }
                        title="Select all"
                        data-testid="gapfill-select-all"
                      />
                    </th>
                    <th className="text-left px-2 py-1 font-mono"><SortHeader label="Ticker" columnKey="ticker" sort={sort} filter={<ColumnFilterButton cf={cf} columnKey="ticker" rows={results} />} /></th>
                    <th className="text-left px-2 py-1 font-mono"><SortHeader label={<span className="whitespace-normal">Gap direction</span>} hint={GAP_HINTS.direction} columnKey="direction" sort={sort} filter={<ColumnFilterButton cf={cf} columnKey="direction" rows={results} />} /></th>
                    <th className="text-left px-2 py-1 font-mono"><SortHeader label={<span className="whitespace-normal">Gap date</span>} hint={GAP_HINTS.gapDate} columnKey="gapDate" sort={sort} filter={<ColumnFilterButton cf={cf} columnKey="gapDate" rows={results} />} /></th>
                    <th className="text-right px-2 py-1 font-mono"><SortHeader label={<span className="whitespace-normal">Gap size %</span>} hint={GAP_HINTS.gapSizePct} columnKey="gapSizePct" sort={sort} filter={<ColumnFilterButton cf={cf} columnKey="gapSizePct" rows={results} />} align="right" /></th>
                    <th className="text-right px-2 py-1 font-mono"><SortHeader label={<span className="whitespace-normal">Fill level</span>} hint={GAP_HINTS.fillLevel} columnKey="fillLevel" sort={sort} filter={<ColumnFilterButton cf={cf} columnKey="fillLevel" rows={results} />} align="right" /></th>
                    <th className="text-right px-2 py-1 font-mono"><SortHeader label={<span className="whitespace-normal">Last price</span>} hint={GAP_HINTS.currentPrice} columnKey="currentPrice" sort={sort} filter={<ColumnFilterButton cf={cf} columnKey="currentPrice" rows={results} />} align="right" /></th>
                    <th className="text-right px-2 py-1 font-mono"><SortHeader label={<span className="whitespace-normal">Move to fill %</span>} hint={GAP_HINTS.pctToFill} columnKey="pctToFill" sort={sort} filter={<ColumnFilterButton cf={cf} columnKey="pctToFill" rows={results} />} align="right" /></th>
                    <th className="text-right px-2 py-1 font-mono"><SortHeader label={<span className="whitespace-normal">{bars === "weekly" ? "Weeks open" : "Bars open"}</span>} hint={GAP_HINTS.daysOpen} columnKey="daysOpen" sort={sort} filter={<ColumnFilterButton cf={cf} columnKey="daysOpen" rows={results} />} align="right" /></th>
                    <th className="text-right px-2 py-1 font-mono"><SortHeader label={<span className="whitespace-normal">Own fill odds {bars === "weekly" ? "4wk" : "20d"} %</span>} hint={GAP_HINTS.odds} columnKey="odds" sort={sort} filter={<ColumnFilterButton cf={cf} columnKey="odds" rows={results} />} align="right" /></th>
                    <th className="px-2 py-1" />
                  </tr>
                </thead>
                <tbody>
                  {sortedResults.length === 0 && results.length > 0 && (
                    <tr><td colSpan={11} className="px-2 py-2 text-muted-foreground" data-testid="gapfill-cf-empty">No rows match the column filters.</td></tr>
                  )}
                  <SpacerRow height={w.padTop} colSpan={11} />
                  {sortedResults.slice(w.start, w.end).map((row, k) => { const idx = w.start + k; return (
                    <tr key={`${row.ticker}-${row.gapDate}-${idx}`} className="border-t border-border hover:bg-card/40" data-testid={`gapfill-row-${row.ticker}-${idx}`}>
                      <td className="px-2 py-1">
                        <input
                          type="checkbox"
                          checked={selectedKeys.has(rowKey(row))}
                          onChange={() => toggleSelected(rowKey(row))}
                          data-testid={`gapfill-check-${row.ticker}-${idx}`}
                        />
                      </td>
                      <td className="px-2 py-1 font-bold whitespace-nowrap">
                        {row.ticker}
                        <OpenInChartsButton ticker={row.ticker.toUpperCase()} source={embedded ? "Gap Analysis · Open gaps" : "Gap Fill Screener"} testId={`gapfill-open-charts-${row.ticker}`} className="ml-1.5" />
                      </td>
                      <td className="px-2 py-1">
                        <span className={row.direction === "up" ? "text-emerald-400 font-bold" : "text-rose-400 font-bold"}
                          title={row.direction === "up" ? "Gapped up — the unfilled zone sits below price" : "Gapped down — the unfilled zone sits above price"}>
                          {row.direction === "up" ? "▲ up" : "▼ down"}
                        </span>
                        {row.filled && (<span className="ml-1.5 px-1 py-0.5 rounded text-[9px] bg-muted text-muted-foreground" title={`Filled ${row.fillDate}`}>Filled</span>)}
                      </td>
                      <td className="px-2 py-1">{row.gapDate}{row.filled && row.fillDate ? <span className="text-muted-foreground"> → {row.fillDate}</span> : null}</td>
                      <td className="px-2 py-1 text-right">{row.gapSizePct.toFixed(2)}%</td>
                      <td className="px-2 py-1 text-right">{row.fillLevel.toFixed(2)}</td>
                      <td className="px-2 py-1 text-right">{row.currentPrice.toFixed(2)}</td>
                      <td className={`px-2 py-1 text-right font-bold ${row.pctToFill >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                        {row.pctToFill >= 0 ? "+" : ""}{row.pctToFill.toFixed(2)}%
                      </td>
                      <td className="px-2 py-1 text-right">{row.daysOpen}</td>
                      <td className="px-2 py-1 text-right" data-testid={`gapfill-odds-${row.ticker}-${idx}`}
                        title={row.odds ? `${row.odds.bucket} ${row.direction} gaps: ${row.odds.n} before this one; filled ever ${row.odds.everRate == null ? "—" : row.odds.everRate.toFixed(0) + "%"}; median ${row.odds.medianBars ?? "—"} bars` : "Run again to compute"}>
                        {row.odds && row.odds.rate != null ? <>{row.odds.rate.toFixed(0)}% <span className="text-muted-foreground">n={row.odds.n}</span></> : row.odds ? <span className="text-muted-foreground">n=0</span> : "—"}
                      </td>
                      <td className="px-2 py-1">
                        <button onClick={() => sendToCharts([row])}
                          className="text-[10px] px-2 py-0.5 rounded bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 hover:bg-cyan-500/30"
                          data-testid={`gapfill-send-${row.ticker}-${idx}`}
                          title="Draw this gap on the Charts tab as a shaded zone">
                          → Charts
                        </button>
                      </td>
                    </tr>
                  ); })}
                  <SpacerRow height={w.padBottom} colSpan={11} />
                </tbody>
              </table>
            </>)}</TableWindow>
          )}
        </div>

        {/* Skipped */}
        <SkippedNames skipped={skipped} testId="gapfill-skipped" />
      </div>
    </div>
  );
}
