// Valuation Screener (docs/valuation-pairs-consolidation-plan.md X4): the Attribution
// Screener and the P/D Screener as two tabs under ONE scope (classification cascade /
// search / manual names / country-exchange / basket). Tab bodies are the former pages,
// verbatim except the scope wiring: components/valuation/AttributionScreenerTab.tsx,
// components/valuation/PremiumDiscountScreenerTab.tsx. A tab stays mounted (hidden)
// once visited so its results and in-flight runs survive switches, like the Research
// hub's sections. Aliases: /attribution-screener → Attribution, /pd-screener → P/D;
// the Research hub mounts this page as the "valscreen" entry.
import { useState, useEffect, useMemo, useCallback } from "react";
import { fetchWorkbookTickers, type TickerMeta } from "@/lib/fetchWorkbookTickers";
import { useUniverse } from "@/lib/universeContext";
import { useGeoFilter } from "@/lib/useGeoFilter";
import { useBasketScope, BasketScopeSelect, BasketLeftOutNote } from "@/components/BasketScopeSelect";
import ClassificationFilters, {
  emptyClassFilters, applyClassFilters, serializeClassFilters, deserializeClassFilters, type ClassFilters,
} from "@/components/ClassificationFilters";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { AttributionScreenerTab } from "@/components/valuation/AttributionScreenerTab";
import { PremiumDiscountScreenerTab } from "@/components/valuation/PremiumDiscountScreenerTab";
import { BullBearScreenerTab } from "@/components/valuation/BullBearScreenerTab";
import type { ScreenerScope } from "@/components/valuation/screenerScope";

export type ValuationScreenerTabKey = "attribution" | "pd" | "bullbear";
const TABS: { key: ValuationScreenerTabKey; label: string; blurb: string }[] = [
  { key: "attribution", label: "Attribution", blurb: "re-rating vs estimate revisions (own history + peers), and what happened after any attribution setup" },
  { key: "pd", label: "Premium ÷ Discount", blurb: "peer-relative premium ÷ discount adjusted for growth, with an RV verdict per name" },
  { key: "bullbear", label: "Bull / Bear", blurb: "bear and bull P/FFO per name from four anchors, the implied prices and upside ÷ downside (Skew)" },
];

export default function ValuationScreener({ initialTab }: { initialTab?: ValuationScreenerTabKey } = {}) {
  const { universeTickers } = useUniverse();
  const [allTickers, setAllTickers] = useState<TickerMeta[]>([]);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    let alive = true;
    fetchWorkbookTickers().then((t) => { if (alive) setAllTickers(t); }).catch(() => {}).finally(() => { if (alive) setLoaded(true); });
    return () => { alive = false; };
  }, []);

  // ── The one scope ──
  const [classFilters, setClassFilters] = useState<ClassFilters>(emptyClassFilters);
  const [search, setSearch] = useState("");
  const [manualTickers, setManualTickers] = useState<Set<string>>(new Set());
  const universeNarrowed = useMemo(
    () => (universeTickers ? allTickers.filter((t) => universeTickers.has(t.ticker)) : allTickers),
    [allTickers, universeTickers],
  );
  const geo = useGeoFilter(universeNarrowed, "vscr-geo");
  const basketScope = useBasketScope("reit-viz:basket-scope:valuation-screener");
  const filteredPool = useMemo(
    () => geo.filterByGeo(applyClassFilters(universeNarrowed as any[], classFilters, search, manualTickers))
      .filter((t: TickerMeta) => basketScope.inScope(t.ticker)),
    [universeNarrowed, classFilters, search, manualTickers, geo.filterByGeo, basketScope.members],
  );
  const scope: ScreenerScope = useMemo(() => ({
    allTickers, loaded, universeNarrowed, filteredPool,
    classFilters, setClassFilters, search, setSearch, manualTickers, setManualTickers, geo, basketScope,
  }), [allTickers, loaded, universeNarrowed, filteredPool, classFilters, search, manualTickers, geo, basketScope]);

  // ── Tabs: mount on first visit, keep mounted (hidden) afterwards ──
  const [tab, setTab] = useState<ValuationScreenerTabKey>(initialTab ?? "attribution");
  const [mounted, setMounted] = useState<Set<ValuationScreenerTabKey>>(() => new Set([initialTab ?? "attribution"]));
  useEffect(() => { setMounted((m) => (m.has(tab) ? m : new Set([...m, tab]))); }, [tab]);

  // ── Workspace: the tab + the shared scope. Declared after nothing else here, but
  // the tab bodies (children) restore their own snapshots first; this one runs last,
  // so a saved Valuation Screener scope wins and an older per-screener snapshot
  // still seeds the scope when this key has never been saved. ──
  const serializeWs = useCallback(() => ({
    tab,
    classFiltersSer: serializeClassFilters(classFilters), search, manualTickers: [...manualTickers],
    geoNations: [...geo.state.nations], geoExchanges: [...geo.state.exchanges],
    basketId: basketScope.basketId,
  }), [tab, classFilters, search, manualTickers, geo.state.nations, geo.state.exchanges, basketScope.basketId]);
  const restoreWs = useCallback((s: any) => {
    if (!s || typeof s !== "object") return;
    if (s.tab === "attribution" || s.tab === "pd" || s.tab === "bullbear") setTab(s.tab);
    if (s.classFiltersSer) setClassFilters(deserializeClassFilters(s.classFiltersSer));
    if (typeof s.search === "string") setSearch(s.search);
    if (Array.isArray(s.manualTickers)) setManualTickers(new Set(s.manualTickers.filter((t: any) => typeof t === "string")));
    if (Array.isArray(s.geoNations)) geo.setNations(new Set(s.geoNations.filter((x: any) => typeof x === "string")));
    if (Array.isArray(s.geoExchanges)) geo.setExchanges(new Set(s.geoExchanges.filter((x: any) => typeof x === "string")));
    if (typeof s.basketId === "string") basketScope.setBasketId(s.basketId);
  }, [geo.setNations, geo.setExchanges, basketScope.setBasketId]);
  useWorkspaceTab("valuation-screener", serializeWs, restoreWs);
  // Alias entrances win on that visit (declared after the restore; the instance
  // survives hash navigation between this page's routes, so re-run per entrance).
  useEffect(() => { if (initialTab) setTab(initialTab); }, [initialTab]);

  const segBtn = (on: boolean) => `px-2.5 py-1 text-[11px] ${on ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted/40"}`;
  return (
    <div className="flex flex-col h-full bg-background text-foreground overflow-hidden" data-testid="valuation-screener-page">
      <div className="px-3 py-2 border-b border-border flex items-center gap-3 flex-wrap text-xs font-mono flex-shrink-0">
        <h1 className="text-sm font-bold tracking-tight" data-testid="vscr-title">Valuation Screener</h1>
        <div className="flex rounded border border-border overflow-hidden" data-testid="vscr-tabs">
          {TABS.map((t) => (
            <button key={t.key} onClick={() => setTab(t.key)} className={segBtn(tab === t.key)} title={t.blurb} data-testid={`vscr-tab-${t.key}`} data-active={tab === t.key ? "true" : undefined}>
              {t.label}
            </button>
          ))}
        </div>
        <span className="text-[10px] text-muted-foreground">{TABS.find((t) => t.key === tab)?.blurb}</span>
      </div>
      {/* One scope for both tabs */}
      <div className="px-3 py-1.5 border-b border-border/60 flex items-center gap-1.5 flex-wrap text-xs font-mono flex-shrink-0" data-testid="vscr-scope">
        <ClassificationFilters
          filters={classFilters}
          onFiltersChange={setClassFilters}
          search={search}
          onSearchChange={setSearch}
          manualTickers={manualTickers}
          onManualTickersChange={setManualTickers}
          filteredCount={filteredPool.length}
          totalCount={universeNarrowed.length}
          testIdPrefix="vscr"
          extraFilters={geo.geoFilterUI}
        />
        <BasketScopeSelect scope={basketScope} />
        <BasketLeftOutNote scope={basketScope} />
        <span className="text-[10px] text-muted-foreground" data-testid="vscr-count">{filteredPool.length} in scope</span>
      </div>
      <div className="flex-1 min-h-0 relative">
        {mounted.has("attribution") && (
          <div className={tab === "attribution" ? "h-full" : "hidden"} data-testid="vscr-pane-attribution"><AttributionScreenerTab scope={scope} /></div>
        )}
        {mounted.has("pd") && (
          <div className={tab === "pd" ? "h-full" : "hidden"} data-testid="vscr-pane-pd"><PremiumDiscountScreenerTab scope={scope} /></div>
        )}
        {mounted.has("bullbear") && (
          <div className={tab === "bullbear" ? "h-full" : "hidden"} data-testid="vscr-pane-bullbear"><BullBearScreenerTab scope={scope} /></div>
        )}
      </div>
    </div>
  );
}
