// Earnings Calendar — month-grid view of upcoming earnings dates (FMP forward
// calendar via /api/earnings-calendar) with the standard 6-classification +
// Country/Exchange filters, so you can see e.g. only one subindustry's prints.
// Near-term dates are effectively company-confirmed; further-out ones are
// FMP's projection from past cadence (noted in tooltips).
import { useCallback, useEffect, useMemo, useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  emptyClassFilters,
  applyClassFilters,
  serializeClassFilters,
  deserializeClassFilters,
  type ClassFilters,
} from "@/components/ClassificationFilters";
import { ClassificationFiltersWithSource } from "@/components/ClassificationFiltersWithSource";
import { fetchWorkbookTickers, type TickerMeta } from "@/lib/fetchWorkbookTickers";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { useGeoFilter } from "@/lib/useGeoFilter";
import { useBasketScope, BasketScopeSelect } from "@/components/BasketScopeSelect";
import { useGlobalUniverse } from "@/lib/globalUniverse";
import { API_BASE } from "@/lib/queryClient";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { basketSymbolOf } from "@/lib/basketMembers";
import { useExcludedTickers } from "@/lib/excludedTickers";

// `tickers`: the exact internal tickers (workbook / Global Universe keys) the
// server matched this FMP symbol to (BKG.L → BKG-GB) — never a stripped base.
interface CalRow { symbol: string; date: string; time: string; epsEstimated: number | null; tickers?: string[] }

const rowTickers = (r: CalRow): string[] => (r.tickers?.length ? r.tickers : [r.symbol]).map((t) => t.toUpperCase());

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DOW = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export default function EarningsCalendar() {
  const { records: globalRecords } = useGlobalUniverse();
  // Universe source: the REIT workbook by default; Global adds every Global
  // Universe name the FMP feed covers (thousands of prints a month).
  const [source, setSource] = useState<"workbook" | "global">("workbook");
  const [workbookTickers, setWorkbookTickers] = useState<TickerMeta[]>([]);
  useEffect(() => { fetchWorkbookTickers().then(setWorkbookTickers).catch(() => {}); }, []);
  const records: any[] = source === "global" ? globalRecords : workbookTickers;
  // Hide names excluded in the workbook (stale / merged), as other pages do.
  const excluded = useExcludedTickers("workbook");
  const [rows, setRows] = useState<CalRow[]>([]);
  const [loading, setLoading] = useState(true);
  // "Today" in US/Eastern (the market calendar's day) — a UTC date rolls to
  // tomorrow at 8pm ET and mislabeled the evening's after-market reporters.
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
  const [monthAnchor, setMonthAnchor] = useState(() => today.slice(0, 7)); // YYYY-MM

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(`${API_BASE}/api/earnings-calendar`);
        const data = res.ok && (res.headers.get("content-type") || "").includes("application/json") ? await res.json() : [];
        if (!cancelled) setRows(Array.isArray(data) ? data : []);
      } catch {
        if (!cancelled) setRows([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // ── Quick find: ticker/name → jump to its print, highlight it ──
  const [findQuery, setFindQuery] = useState("");
  const [highlight, setHighlight] = useState<string | null>(null);
  const [findResult, setFindResult] = useState<string>("");
  const findMatches = useMemo(() => {
    const q = findQuery.trim().toLowerCase();
    if (!q) return [];
    return (records as any[])
      .filter((r) => String(r.ticker).toLowerCase().includes(q) || String(r.name ?? "").toLowerCase().includes(q))
      .slice(0, 8);
  }, [records, findQuery]);
  const jumpTo = (meta: any) => {
    const tk = String(meta.ticker).toUpperCase();
    const prints = rows
      .filter((r) => rowTickers(r).includes(tk))
      .sort((a, b) => a.date.localeCompare(b.date));
    const next = prints.find((p) => p.date >= today) ?? prints[0];
    setFindQuery("");
    if (!next) {
      setHighlight(null);
      setFindResult(`${tk}: no earnings date in the next ~90 days`);
      return;
    }
    const when = next.time === "bmo" ? "pre-market" : next.time === "amc" ? "after close" : "time TBD";
    const days = Math.round((new Date(next.date + "T00:00:00Z").getTime() - new Date(today + "T00:00:00Z").getTime()) / 86400000);
    setFindResult(`${tk}: ${next.date} (${when})${days >= 0 ? ` — in ${days}d` : ""}`);
    setHighlight(tk);
    setMonthAnchor(next.date.slice(0, 7));
  };

  // ── Filters (same bar as everywhere else) ──
  const [classFilters, setClassFilters] = useState<ClassFilters>(() => emptyClassFilters());
  const [search, setSearch] = useState("");
  const [manualTickers, setManualTickers] = useState<Set<string>>(new Set());
  const geo = useGeoFilter(records as { ticker: string }[], "earncal-geo");
  const basketScope = useBasketScope("reit-viz:basket-scope:earnings-calendar");

  // ── Workspace save/restore (filters + visible month; quick-find is transient) ──
  const serializeEarningsCal = useCallback(() => ({
    monthAnchor,
    source,
    classFilters: serializeClassFilters(classFilters),
    search,
    manualTickers: [...manualTickers],
    geoNations: [...geo.state.nations],
    geoExchanges: [...geo.state.exchanges],
    basketId: basketScope.basketId,
  }), [monthAnchor, source, classFilters, search, manualTickers, geo.state.nations, geo.state.exchanges, basketScope.basketId]);
  const { setNations: setGeoNations, setExchanges: setGeoExchanges } = geo;
  const { setBasketId: setCalBasketId } = basketScope;
  const restoreEarningsCal = useCallback((state: any) => {
    if (!state) return;
    if (typeof state.monthAnchor === "string" && /^\d{4}-\d{2}$/.test(state.monthAnchor)) setMonthAnchor(state.monthAnchor);
    if (state.source === "workbook" || state.source === "global") setSource(state.source);
    if (state.classFilters !== undefined) setClassFilters(deserializeClassFilters(state.classFilters));
    if (typeof state.search === "string") setSearch(state.search);
    if (Array.isArray(state.manualTickers)) setManualTickers(new Set(state.manualTickers));
    if (Array.isArray(state.geoNations)) setGeoNations(new Set(state.geoNations));
    if (Array.isArray(state.geoExchanges)) setGeoExchanges(new Set(state.geoExchanges));
    if (typeof state.basketId === "string") setCalBasketId(state.basketId);
  }, [setGeoNations, setGeoExchanges, setCalBasketId]);
  useWorkspaceTab("earnings-calendar", serializeEarningsCal, restoreEarningsCal);

  const filteredPool = useMemo(
    () => geo.filterByGeo(applyClassFilters(records as any[], classFilters, search, manualTickers))
      .filter((r: any) => basketScope.inScope(String(r.ticker)) && !excluded.has(String(r.ticker).toUpperCase())),
    [records, classFilters, search, manualTickers, geo.filterByGeo, basketScope.members, basketScope.inScope, excluded],
  );
  const filteredTickerSet = useMemo(() => {
    const s = new Set<string>();
    for (const r of filteredPool) s.add(String(r.ticker).toUpperCase());
    // The quick-find highlight must stay visible even if filters exclude it.
    if (highlight) s.add(highlight);
    return s;
  }, [filteredPool, highlight]);

  // Labels/tooltips resolve against both universes (workbook rows win).
  const metaByTicker = useMemo(() => {
    const m = new Map<string, any>();
    for (const r of globalRecords as any[]) m.set(String(r.ticker).toUpperCase(), r);
    for (const r of workbookTickers) m.set(String(r.ticker).toUpperCase(), r);
    return m;
  }, [globalRecords, workbookTickers]);

  // Calendar rows filtered to the classification pool, keyed by date.
  const byDate = useMemo(() => {
    const m = new Map<string, CalRow[]>();
    const seen = new Set<string>(); // date|symbol — O(1) dedupe (arr.some was O(k²) on 1k-print days)
    for (const r of rows) {
      if (!rowTickers(r).some((t) => filteredTickerSet.has(t))) continue;
      // dedupe (FMP has duplicate rows)
      const k = `${r.date}|${r.symbol}`;
      if (seen.has(k)) continue;
      seen.add(k);
      const arr = m.get(r.date) ?? [];
      arr.push(r);
      m.set(r.date, arr);
    }
    for (const arr of m.values()) arr.sort((a, b) => a.symbol.localeCompare(b.symbol));
    return m;
  }, [rows, filteredTickerSet]);

  const visibleCount = useMemo(() => [...byDate.values()].reduce((s, a) => s + a.length, 0), [byDate]);

  // ── Month grid (Mon-first) ──
  const [y, mo] = monthAnchor.split("-").map(Number);
  const shiftMonth = (d: number) => {
    const nd = new Date(Date.UTC(y, mo - 1 + d, 1));
    setMonthAnchor(nd.toISOString().slice(0, 7));
  };
  const weeks = useMemo(() => {
    const first = new Date(Date.UTC(y, mo - 1, 1));
    const startOffset = (first.getUTCDay() + 6) % 7; // Mon=0
    const daysInMonth = new Date(Date.UTC(y, mo, 0)).getUTCDate();
    const cells: (string | null)[] = [];
    for (let i = 0; i < startOffset; i++) cells.push(null);
    for (let d = 1; d <= daysInMonth; d++) {
      cells.push(`${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`);
    }
    while (cells.length % 7 !== 0) cells.push(null);
    const out: (string | null)[][] = [];
    for (let i = 0; i < cells.length; i += 7) out.push(cells.slice(i, i + 7));
    return out;
  }, [y, mo]);

  // A symbol can map to several internal tickers (workbook BKG-GB + its Global
  // Universe row) — prefer one that is in the filtered pool.
  const rowMeta = (r: CalRow) => {
    const tks = rowTickers(r);
    const tk = tks.find((t) => filteredTickerSet.has(t) && metaByTicker.has(t)) ?? tks.find((t) => metaByTicker.has(t));
    return tk ? metaByTicker.get(tk) : undefined;
  };
  // Chartable symbol: a Global row charts by its price symbol (FactSet
  // regional form for non-US listings), a workbook row by its ticker.
  const chartSymbol = (r: CalRow): string => {
    const meta = rowMeta(r);
    if (!meta) return rowTickers(r)[0];
    if (meta.fdsTicker) return basketSymbolOf(meta as any) ?? String(meta.ticker);
    return String(meta.ticker);
  };
  const tickerLabel = (r: CalRow) => {
    const meta = rowMeta(r);
    // Non-US Global Universe rows key on an opaque code (Tencent = BMMV2K);
    // show their FactSet regional symbol (700-HK) instead. US listings of
    // foreign-domiciled names (ALLE-US) keep the plain ticker.
    const fds = String(meta?.fdsTicker ?? "");
    if (fds && !fds.endsWith("-US") && meta.nation && meta.nation !== "UNITED STATES") return fds;
    return meta ? String(meta.ticker) : r.symbol;
  };
  const tickerTitle = (r: CalRow, d: string) => {
    const meta = rowMeta(r);
    const when = r.time === "bmo" ? "pre-market" : r.time === "amc" ? "after close" : "time TBD";
    return `${meta?.name ?? r.symbol} — ${d} (${when})` +
      (r.epsEstimated !== null ? `, est EPS ${r.epsEstimated}` : "") +
      (meta?.subindustry ? `\n${meta.subindustry}` : "") +
      `\nSource: FMP calendar — nearer dates are effectively confirmed, further-out ones are projections`;
  };

  return (
    <div className="flex flex-col h-full overflow-hidden" data-testid="earnings-calendar-page">
      <div className="flex-shrink-0 px-3 py-2 border-b border-border bg-card space-y-2">
        <div className="flex items-center gap-3 flex-wrap">
          <span className="inline-flex items-center gap-1.5 text-sm font-bold">
            <CalendarDays className="w-4 h-4 text-primary" /> Earnings Calendar
          </span>
          <div className="flex items-center gap-1">
            <Button variant="outline" size="sm" className="h-6 w-6 p-0" onClick={() => shiftMonth(-1)} data-testid="earncal-prev">
              <ChevronLeft className="w-3.5 h-3.5" />
            </Button>
            <span className="text-xs font-semibold w-32 text-center" data-testid="earncal-month">
              {MONTHS[mo - 1]} {y}
            </span>
            <Button variant="outline" size="sm" className="h-6 w-6 p-0" onClick={() => shiftMonth(1)} data-testid="earncal-next">
              <ChevronRight className="w-3.5 h-3.5" />
            </Button>
            <Button variant="ghost" size="sm" className="h-6 px-2 text-[10px]" onClick={() => setMonthAnchor(today.slice(0, 7))}>
              Today
            </Button>
          </div>
          {/* Quick find: jump to a company's print */}
          <div className="relative">
            <input
              value={findQuery}
              onChange={(e) => setFindQuery(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && findMatches[0]) jumpTo(findMatches[0]); }}
              placeholder="Find company…"
              className="h-6 w-44 text-[11px] bg-background border border-border rounded px-2 focus:outline-none focus:ring-1 focus:ring-primary"
              data-testid="earncal-find"
            />
            {findMatches.length > 0 && (
              <div className="absolute z-50 mt-1 w-72 rounded-md border border-border bg-popover shadow-lg max-h-56 overflow-auto">
                {findMatches.map((m: any) => (
                  <button
                    key={m.ticker}
                    className="flex items-center gap-2 w-full px-2 py-1 text-[11px] text-left hover:bg-accent"
                    onClick={() => jumpTo(m)}
                    data-testid={`earncal-find-sug-${m.ticker}`}
                  >
                    <span className="font-mono font-bold w-16">{m.ticker}</span>
                    <span className="truncate text-muted-foreground">{m.name}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
          {findResult && (
            <span className="text-[11px] font-mono text-primary" data-testid="earncal-find-result">
              {findResult}
            </span>
          )}
          <span className="text-[10px] text-muted-foreground ml-auto">
            {loading ? "Loading…" : `${visibleCount} prints in view · rolling ~90-day FMP calendar (near = confirmed, far = projected)`}
          </span>
        </div>
        <ClassificationFiltersWithSource
          workbookTickers={workbookTickers}
          source={source}
          onSourceChange={(s) => setSource(s === "global" ? "global" : "workbook")}
          filters={classFilters}
          onFiltersChange={setClassFilters}
          search={search}
          onSearchChange={setSearch}
          manualTickers={manualTickers}
          onManualTickersChange={setManualTickers}
          filteredCount={filteredPool.length}
          totalCount={records.length}
          testIdPrefix="earncal"
          extraFilters={
            <>
              {geo.geoFilterUI}
              <BasketScopeSelect scope={basketScope} className="h-6 w-[140px] text-[10px] font-mono" />
            </>
          }
        />
      </div>

      <div className="flex-1 overflow-auto p-3">
        <div className="grid grid-cols-7 gap-px bg-border/60 rounded overflow-hidden text-xs">
          {DOW.map((d) => (
            <div key={d} className="bg-card px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground text-center">
              {d}
            </div>
          ))}
          {weeks.flat().map((date, i) => {
            const prints = date ? byDate.get(date) ?? [] : [];
            const isToday = date === today;
            const isPast = date !== null && date < today;
            return (
              <div
                key={i}
                className={`bg-background min-h-[92px] p-1.5 ${isPast ? "opacity-40" : ""} ${isToday ? "ring-1 ring-inset ring-primary/60" : ""}`}
                data-testid={date ? `earncal-day-${date}` : undefined}
              >
                {date && (
                  <>
                    <div className={`text-[10px] font-mono mb-1 ${isToday ? "text-primary font-bold" : "text-muted-foreground"}`}>
                      {Number(date.slice(8))}
                    </div>
                    <div className="flex flex-wrap gap-0.5">
                      {prints.map((r) => (
                        <span
                          key={r.symbol}
                          className={`px-1 py-px rounded text-[9px] font-mono font-semibold leading-tight cursor-help ${
                            highlight && rowTickers(r).includes(highlight) ? "ring-2 ring-primary shadow-lg shadow-primary/40 " : ""
                          }${
                            r.time === "bmo"
                              ? "bg-sky-500/15 text-sky-300 border border-sky-500/30"
                              : r.time === "amc"
                                ? "bg-violet-500/15 text-violet-300 border border-violet-500/30"
                                : "bg-muted text-muted-foreground border border-border"
                          }`}
                          title={tickerTitle(r, date)}
                          data-testid={`earncal-print-${tickerLabel(r)}`}
                        >
                          {tickerLabel(r)}
                          {r.time === "bmo" ? "·am" : r.time === "amc" ? "·pm" : ""}
                          <OpenInChartsButton
                            ticker={chartSymbol(r)}
                            label={tickerLabel(r)}
                            source="Earnings Calendar"
                            className="ml-0.5 text-current opacity-50 hover:opacity-100"
                            iconClassName="w-2.5 h-2.5"
                            testId={`earncal-open-charts-${tickerLabel(r)}`}
                          />
                        </span>
                      ))}
                    </div>
                  </>
                )}
              </div>
            );
          })}
        </div>
        <div className="mt-2 flex items-center gap-3 text-[10px] text-muted-foreground">
          <span><span className="inline-block w-2 h-2 rounded-sm bg-sky-500/40 mr-1" />pre-market</span>
          <span><span className="inline-block w-2 h-2 rounded-sm bg-violet-500/40 mr-1" />after close</span>
          <span><span className="inline-block w-2 h-2 rounded-sm bg-muted mr-1" />time TBD</span>
        </div>
      </div>
    </div>
  );
}
