// Stock Alerts › Data › Breadth (reit-viz/docs/breadth-plan.md,
// breadth-universe-plan.md): for every group (an RBICS level, country,
// exchange, portfolio, book side, tag value or basket), the share of its names
// above their moving averages, today and over time, within any viz universe (a
// basket, a tag, the Long/Short Book) or the whole alert database. "60% of
// Apartment Equity REITs are above their 60-day", "55% of my book is above its
// 50-day and 200-day". The drill-down adds how members did after being this far
// from their average.
//
// Written in viz (the alert app's Next UI never had it). The numbers come
// from PriceService.GetBreadth over the alert app's daily prices.

import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { CartesianGrid, Line, LineChart, ReferenceLine, XAxis, YAxis } from "recharts";
import { Download, SlidersHorizontal, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/stock-alerts/components/ui/button";
import { Input } from "@/stock-alerts/components/ui/input";
import { Label } from "@/stock-alerts/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/stock-alerts/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/stock-alerts/components/ui/sheet";
import { ChartContainer, ChartTooltip, type ChartConfig } from "@/stock-alerts/components/ui/chart";
import { SortableTh } from "@/stock-alerts/components/sortable-th";
import { MarketDataFilters } from "@/stock-alerts/components/market-data-filters";
import { useFullStockMetadata } from "@/stock-alerts/lib/hooks/useStockDatabase";
import { usePathname, useRouter, useSearchParams } from "@/stock-alerts/lib/nav";
import {
  defaultStockDatabaseFilters,
  type StockDatabaseFiltersState,
} from "@/stock-alerts/app/database/stock/_components/types";
import { ChartLink } from "@/stock-alerts/viz/chart-link";
import { UniversePicker } from "@/components/UniversePicker";
import { useBaskets, savedBasketsLoaded } from "@/lib/useBaskets";
import { getAutoBaskets } from "@/lib/autoBaskets";
import { useBook } from "@/lib/bookStore";
import {
  getBreadth,
  type BreadthDetailData,
  type BreadthFilterInput,
  type BreadthGroupBy,
  type BreadthMAType,
  type BreadthMemberData,
  type BreadthMemberStudyData,
  type BreadthQuery,
  type BreadthResult,
  type BreadthRowData,
} from "./breadth-actions";
import { GroupStudySection, MemberStudyPanel, signedPct } from "./BreadthStudy";
import {

  customGroups,
  resolveUniverse,
  tagColumns,
  universeFromParam,
  type CustomGroupBy,
  type Universe,
} from "./universe";

// ── Settings (saved per browser) ─────────────────────────────────────────────

/** What the table's rows are: a GetBreadth level, or groups the page makes. */
type GroupChoice = Exclude<BreadthGroupBy, "custom"> | CustomGroupBy;

const GROUP_BY: { value: GroupChoice; label: string }[] = [
  { value: "all", label: "None (one row)" },
  { value: "rbics_economy", label: "Economy" },
  { value: "rbics_sector", label: "Sector" },
  { value: "rbics_subsector", label: "Subsector" },
  { value: "rbics_industry_group", label: "Industry group" },
  { value: "rbics_industry", label: "Industry" },
  { value: "rbics_subindustry", label: "Sub-industry" },
  { value: "country", label: "Country" },
  { value: "exchange", label: "Exchange" },
  { value: "portfolio", label: "Alert portfolio" },
  { value: "book_side", label: "Book side" },
  { value: "tag", label: "Tag column" },
  { value: "baskets", label: "My baskets" },
];
const CUSTOM: ReadonlySet<GroupChoice> = new Set<GroupChoice>(["book_side", "tag", "baskets"]);

/** Add Alert's averages, in its order, plus SLSMA; each with Add Alert's own parameters. */
const MA_TYPES: { value: BreadthMAType; label: string }[] = [
  { value: "sma", label: "Simple (SMA)" },
  { value: "ema", label: "Exponential (EMA)" },
  { value: "wma", label: "Weighted (WMA)" },
  { value: "rma", label: "Wilder (RMA)" },
  { value: "hma", label: "Hull (HMA)" },
  { value: "dema", label: "Double exponential (DEMA)" },
  { value: "tema", label: "Triple exponential (TEMA)" },
  { value: "trima", label: "Triangular (TRIMA)" },
  { value: "kama", label: "Kaufman adaptive (KAMA)" },
  { value: "frama", label: "Fractal adaptive (FRAMA)" },
  { value: "lsma", label: "Least squares (LSMA)" },
  { value: "slsma", label: "Smoothed least squares (SLSMA)" },
  { value: "t3", label: "Tillson T3" },
  { value: "vwma", label: "Volume-weighted (VWMA)" },
  { value: "alma", label: "Arnaud Legoux (ALMA)" },
  { value: "zlema", label: "Zero-lag (ZLEMA)" },
  { value: "vidya", label: "Variable index (VIDYA)" },
  { value: "mcginley", label: "McGinley Dynamic" },
];

const PRESET_PERIODS = [20, 50, 60, 100, 150, 200];
const MAX_PERIOD = 250;
/** Groups with fewer names with data are greyed out: one name swings them 20+ points. */
const SMALL_GROUP = 5;
/** The total row's group name on the wire (GetBreadth's detail_group for it). */
const TOTAL = "__all__";

type Combine = "all" | "any";
type SortKey = "group" | "names" | "pctAbove" | "pctBelow" | "each0" | "each1" | "change1w" | "change1m" | "percentile";

type Settings = {
  groupBy: GroupChoice;
  /** "" = every name in the alert database, else a UniversePicker key. */
  universe: string;
  /** groupBy "tag": the tag column's id. */
  tagColumn: string;
  maType: BreadthMAType;
  /** One or two, in the order clicked (a third replaces the first). */
  periods: number[];
  combine: Combine;
  filters: StockDatabaseFiltersState;
  /** The filters panel beside the table (hidden: the table gets the width). */
  filtersOpen: boolean;
  sort: { by: SortKey; desc: boolean };
};

const DEFAULT_FILTERS: StockDatabaseFiltersState = { ...defaultStockDatabaseFilters, assetType: "Stocks" };
/** A viz universe is already a choice of names: no asset-type cut, so a basket's ETF stays. */
const UNIVERSE_FILTERS: StockDatabaseFiltersState = { ...defaultStockDatabaseFilters, assetType: "All" };

const DEFAULT_SETTINGS: Settings = {
  groupBy: "rbics_sector",
  universe: "",
  tagColumn: "",
  maType: "sma",
  periods: [200],
  combine: "all",
  filters: DEFAULT_FILTERS,
  filtersOpen: true,
  sort: { by: "pctAbove", desc: true },
};

const SETTINGS_KEY = "stock-alerts:breadth:v1";

function loadSettings(): Settings {
  try {
    const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "null") as Partial<Settings> | null;
    if (!raw || typeof raw !== "object") return DEFAULT_SETTINGS;
    const periods = Array.isArray(raw.periods)
      ? raw.periods.filter((p) => Number.isInteger(p) && p >= 2 && p <= MAX_PERIOD).slice(0, 2)
      : [];
    return {
      groupBy: GROUP_BY.some((g) => g.value === raw.groupBy) ? raw.groupBy! : DEFAULT_SETTINGS.groupBy,
      universe: typeof raw.universe === "string" ? raw.universe : "",
      tagColumn: typeof raw.tagColumn === "string" ? raw.tagColumn : "",
      maType: MA_TYPES.some((m) => m.value === raw.maType) ? raw.maType! : DEFAULT_SETTINGS.maType,
      periods: periods.length ? [...new Set(periods)] : DEFAULT_SETTINGS.periods,
      combine: raw.combine === "any" ? "any" : "all",
      filters: { ...DEFAULT_FILTERS, ...(raw.filters ?? {}) },
      filtersOpen: raw.filtersOpen !== false,
      sort: raw.sort && typeof raw.sort.by === "string" ? raw.sort : DEFAULT_SETTINGS.sort,
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

function useSettings() {
  const [settings, setSettings] = React.useState<Settings>(loadSettings);
  React.useEffect(() => {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      // private mode: settings last for the visit
    }
  }, [settings]);
  const update = React.useCallback((patch: Partial<Settings>) => setSettings((s) => ({ ...s, ...patch })), []);
  return [settings, update] as const;
}

// ── Wording and formatting ───────────────────────────────────────────────────

const maName = (t: BreadthMAType) => (t === "mcginley" ? "McGinley" : t.toUpperCase());

/** "their 200-day SMA", "both their 50- and 200-day SMA", "either their 50- or 200-day SMA". */
function ruleText(periods: number[], maType: BreadthMAType, combine: Combine): string {
  if (periods.length === 1) return `their ${periods[0]}-day ${maName(maType)}`;
  const [a, b] = periods;
  return combine === "any"
    ? `either their ${a}- or ${b}-day ${maName(maType)}`
    : `both their ${a}- and ${b}-day ${maName(maType)}`;
}

const pct = (v: number | null, digits = 0) => (v == null ? "—" : `${v.toFixed(digits)}%`);

function ordinal(n: number): string {
  const r = Math.round(n);
  const s = r % 100 >= 11 && r % 100 <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[r % 10] ?? "th";
  return `${r}${s}`;
}

function price(v: number | null): string {
  if (v == null) return "—";
  const digits = Math.abs(v) < 1 ? 4 : 2;
  return v.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

function Change({ v }: { v: number | null }) {
  if (v == null) return <span className="text-muted-foreground">—</span>;
  const r = Math.round(v);
  if (r === 0) return <span className="text-muted-foreground">0</span>;
  return (
    <span className={r > 0 ? "text-emerald-700 dark:text-emerald-400" : "text-red-700 dark:text-red-400"}>
      <span aria-hidden className="mr-0.5 text-[9px]">{r > 0 ? "▲" : "▼"}</span>
      {r > 0 ? "+" : "−"}
      {Math.abs(r)}
    </span>
  );
}

function shortDate(d: string): string {
  return new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", year: "2-digit", timeZone: "UTC" });
}

function longDate(d: string): string {
  return new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

// Series colours: the first three slots of the dataviz reference palette,
// validated (all pairs, both modes) against this app's card surfaces. Set as
// CSS variables on the page and on the drill-down (a portal, outside the page).
const SERIES_VARS =
  "[--breadth-1:#257de0] [--breadth-2:#f47230] [--breadth-3:#00b894] dark:[--breadth-1:#338ced] dark:[--breadth-2:#e76624] dark:[--breadth-3:#00a888]";
const SERIES_COLORS = ["var(--breadth-1)", "var(--breadth-2)", "var(--breadth-3)"];

function compare<T>(a: T, b: T, get: (x: T) => number | string | null, desc: boolean): number {
  const x = get(a);
  const y = get(b);
  // Unknown values last, whichever way the column sorts.
  if (x == null || y == null) return x == null && y == null ? 0 : x == null ? 1 : -1;
  const c = typeof x === "string" ? x.localeCompare(y as string) : (x as number) - (y as number);
  return desc ? -c : c;
}

/** The shared filter state (the Scanner's field names) → GetBreadth's filter. */
function toBreadthFilter(f: StockDatabaseFiltersState): BreadthFilterInput {
  return {
    countries: f.countries,
    exchanges: f.exchanges,
    economies: f.economies,
    sectors: f.sectors,
    subsectors: f.subsectors,
    industryGroups: f.industryGroups,
    industries: f.industries,
    subindustries: f.subindustries,
    assetType: f.assetType,
    etfIssuers: f.issuers,
    etfAssetClasses: f.assetClasses,
    etfFocuses: f.focuses,
    etfNiches: f.niches,
  };
}

// ── Page ─────────────────────────────────────────────────────────────────────

export default function BreadthPage() {
  const [settings, update] = useSettings();
  const [detailGroup, setDetailGroup] = React.useState<string | null>(null);
  const [find, setFind] = React.useState("");
  const metadata = useFullStockMetadata();
  const { baskets } = useBaskets();
  const book = useBook();

  // ?universe=basket:<id> | book | book:long | book:short (links from Baskets and the Book).
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const fromLink = universeFromParam(params.get("universe"));
  React.useEffect(() => {
    if (fromLink == null) return;
    update({ universe: fromLink, filters: fromLink ? UNIVERSE_FILTERS : DEFAULT_FILTERS });
    router.replace(pathname);
  }, [fromLink, update, router, pathname]);

  const basketsReady = savedBasketsLoaded() && getAutoBaskets().length > 0;
  const universe: Universe = React.useMemo(
    () => resolveUniverse(settings.universe, baskets, book, basketsReady),
    [settings.universe, baskets, book, basketsReady]
  );
  const tagCols = React.useMemo(() => tagColumns(baskets), [baskets]);
  const tagColumn = tagCols.find((c) => c.id === settings.tagColumn) ?? tagCols[0];
  const custom = CUSTOM.has(settings.groupBy);
  const groups = React.useMemo(
    () => (custom ? customGroups(settings.groupBy as CustomGroupBy, baskets, book, tagColumn?.id ?? "") : undefined),
    [custom, settings.groupBy, baskets, book, tagColumn]
  );

  const periods = React.useMemo(() => [...settings.periods].sort((a, b) => a - b), [settings.periods]);
  const query: BreadthQuery = React.useMemo(
    () => ({
      groupBy: custom ? "custom" : (settings.groupBy as BreadthGroupBy),
      filter: toBreadthFilter(settings.filters),
      maType: settings.maType,
      periods,
      combine: settings.combine,
      universe: universe.tickers,
      groups,
    }),
    [custom, settings.groupBy, settings.filters, settings.maType, periods, settings.combine, universe.tickers, groups]
  );

  const breadth = useQuery({
    queryKey: ["breadth", query],
    queryFn: () => getBreadth(query),
    // A basket universe waits for the baskets (else it would read as every name).
    enabled: universe.state !== "loading",
    staleTime: 5 * 60_000,
    placeholderData: (prev) => prev,
  });

  const groupLabel =
    settings.groupBy === "tag" ? tagColumn?.name ?? "Tag" : GROUP_BY.find((g) => g.value === settings.groupBy)?.label ?? "Group";
  const data = breadth.data;
  const pickUniverse = (key: string) => {
    update({ universe: key, filters: key ? UNIVERSE_FILTERS : DEFAULT_FILTERS });
    setDetailGroup(null);
  };
  const bookCounts = {
    all: new Set([...book.longs, ...book.shorts].map((p) => p.t)).size,
    long: book.longs.length,
    short: book.shorts.length,
  };

  return (
    <div className={cn("space-y-6 p-6", SERIES_VARS)} data-testid="breadth-page">
      <div>
        <h1 className="text-2xl font-bold">Breadth</h1>
        <p className="text-sm text-muted-foreground">
          The share of each group&apos;s names trading above their moving averages, today and over time.
        </p>
      </div>

      <div className={cn("grid gap-6", settings.filtersOpen && "lg:grid-cols-[16rem_minmax(0,1fr)]")}>
        {settings.filtersOpen && (
        <aside className="space-y-3 self-start rounded-lg border bg-card p-4 lg:sticky lg:top-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">Filters</h2>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-xs"
              onClick={() => update({ filters: settings.universe ? UNIVERSE_FILTERS : DEFAULT_FILTERS })}
            >
              Clear
            </Button>
          </div>
          <MarketDataFilters
            data={metadata.data ?? []}
            filters={settings.filters}
            onFiltersChange={(filters) => update({ filters })}
          />
        </aside>
        )}

        <div className="min-w-0 space-y-4">
          <Controls
            settings={settings}
            update={update}
            universe={universe}
            onUniverse={pickUniverse}
            baskets={baskets}
            bookCounts={bookCounts}
            tagColumns={tagCols.map((c) => ({ id: c.id, name: c.name }))}
            tagColumnId={tagColumn?.id ?? ""}
          />

          {universe.state === "missing" && (
            <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-2 text-sm" data-testid="breadth-universe-missing">
              That basket no longer exists, so this shows all names.{" "}
              <button type="button" className="underline" onClick={() => pickUniverse("")}>Clear it</button>
            </div>
          )}

          {breadth.error ? (
            <div className="rounded-lg border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
              {(breadth.error as Error).message}
            </div>
          ) : !data ? (
            <div className="rounded-lg border bg-card p-6 text-sm text-muted-foreground">
              Loading prices… (the first visit after a restart reads every ticker&apos;s daily history)
            </div>
          ) : (
            <div className={cn("space-y-3 transition-opacity", breadth.isPlaceholderData && "opacity-60")}>
              <div className="flex flex-wrap items-end justify-between gap-3">
                <p className="text-sm" data-testid="breadth-summary">
                  Share of names above <strong>{ruleText(periods, settings.maType, settings.combine)}</strong>
                  {settings.groupBy !== "all" && <>, by {groupLabel.toLowerCase()}</>}
                  {universe.tickers && (
                    <>
                      , in <strong data-testid="breadth-universe-label">{universe.label}</strong>
                    </>
                  )}
                  {data.asOf && <span className="text-muted-foreground"> · as of {longDate(data.asOf)}</span>}
                </p>
                {settings.groupBy !== "all" && (
                  <Input
                    value={find}
                    onChange={(e) => setFind(e.target.value)}
                    placeholder={`Find a ${groupLabel.toLowerCase()}`}
                    className="h-8 w-56 text-sm"
                    aria-label="Find a group"
                  />
                )}
              </div>
              <Unmatched result={data} />
              <BreadthTable
                result={data}
                periods={periods}
                combine={settings.combine}
                find={find}
                groupLabel={settings.groupBy === "all" ? "Names" : groupLabel}
                totalLabel={universe.tickers ? `All of ${universe.label}` : "All names in these filters"}
                showTotal={settings.groupBy !== "all"}
                emptyText={
                  settings.groupBy === "tag" && !tagColumn
                    ? "No tag columns with values yet: tag names on the Universe page to group by them."
                    : settings.groupBy === "baskets" && !(groups ?? []).length
                      ? "No saved baskets yet."
                      : universe.tickers && universe.tickers.length === 0
                        ? `${universe.label} has no names.`
                        : "No groups: no names pass these filters."
                }
                sort={settings.sort}
                onSort={(by) =>
                  update({
                    sort: {
                      by,
                      desc: settings.sort.by === by ? !settings.sort.desc : by !== "group",
                    },
                  })
                }
                onOpen={setDetailGroup}
              />
              <p className="text-xs text-muted-foreground">
                Daily closes from the alert app&apos;s price database (every listed name; history from March 2021,
                so a 200-day line starts in early 2022, and no delisted names). A name counts once it has enough bars
                for the average and its last bar is under a week old; a close on its average counts as above.
                Each average uses Add Alert&apos;s own settings, so the count matches what an alert would find.
                Percentile: today&apos;s reading among every reading of the group&apos;s since its line starts
                {data.historyFrom ? ` (${longDate(data.historyFrom)} for the earliest)` : ""}; hover it for the last year&apos;s.
                {data.dataLoadedAt && <> Closes loaded {new Date(data.dataLoadedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}.</>}
              </p>
            </div>
          )}
        </div>
      </div>

      <DetailSheet
        group={detailGroup}
        title={detailGroup === TOTAL || settings.groupBy === "all" ? (universe.tickers ? universe.label : "All names in these filters") : detailGroup}
        query={query}
        onClose={() => setDetailGroup(null)}
        periods={periods}
        maType={settings.maType}
        combine={settings.combine}
      />
    </div>
  );
}

/** The universe's names the alert database doesn't hold, every time. */
function Unmatched({ result }: { result: BreadthResult }) {
  const [open, setOpen] = React.useState(false);
  if (!result.requested) return null;
  const miss = result.unmatched;
  const priced = result.requested - miss.length;
  if (!miss.length) {
    return (
      <p className="text-xs text-muted-foreground" data-testid="breadth-unmatched">
        All {result.requested} names found in the alert price database.
      </p>
    );
  }
  const shown = open ? miss : miss.slice(0, 12);
  return (
    <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-2 text-xs" data-testid="breadth-unmatched">
      <span className="font-medium">
        {priced} of {result.requested} names found.
      </span>{" "}
      Not in the alert app&apos;s price database, so not counted:{" "}
      {shown.map((u, i) => (
        <React.Fragment key={u.ticker}>
          {i > 0 && ", "}
          <span className="font-medium" data-testid="breadth-unmatched-ticker" title={u.tried !== u.ticker ? `Looked up as ${u.tried}` : undefined}>
            {u.ticker}
          </span>
          {u.tried !== u.ticker && <span className="text-muted-foreground"> ({u.tried})</span>}
        </React.Fragment>
      ))}
      {miss.length > shown.length && (
        <button type="button" className="ml-1 underline" onClick={() => setOpen(true)}>
          +{miss.length - shown.length} more
        </button>
      )}
    </div>
  );
}

// ── Controls ─────────────────────────────────────────────────────────────────

function Controls({
  settings,
  update,
  universe,
  onUniverse,
  baskets,
  bookCounts,
  tagColumns: cols,
  tagColumnId,
}: {
  settings: Settings;
  update: (p: Partial<Settings>) => void;
  universe: Universe;
  onUniverse: (key: string) => void;
  baskets: ReturnType<typeof useBaskets>["baskets"];
  bookCounts: { all: number; long: number; short: number };
  tagColumns: { id: string; name: string }[];
  tagColumnId: string;
}) {
  const [custom, setCustom] = React.useState("");
  const chosen = settings.periods;
  const shown = [...new Set([...PRESET_PERIODS, ...chosen])].sort((a, b) => a - b);

  const toggle = (p: number) => {
    if (chosen.includes(p)) {
      if (chosen.length > 1) update({ periods: chosen.filter((x) => x !== p) });
      return;
    }
    update({ periods: chosen.length < 2 ? [...chosen, p] : [chosen[1], p] });
  };
  const addCustom = () => {
    const p = Number(custom);
    if (Number.isInteger(p) && p >= 2 && p <= MAX_PERIOD) {
      toggle(p);
      setCustom("");
    }
  };

  const f = settings.filters;
  const baseline = settings.universe ? "All" : "Stocks";
  const activeFilters =
    [f.countries, f.exchanges, f.economies, f.sectors, f.subsectors, f.industryGroups, f.industries, f.subindustries, f.issuers, f.assetClasses, f.focuses, f.niches].filter((l) => l.length > 0).length +
    (f.assetType !== baseline ? 1 : 0);

  return (
    <div className="flex flex-wrap items-end gap-x-5 gap-y-3 rounded-lg border bg-card p-4">
      <Button
        type="button"
        size="sm"
        variant={settings.filtersOpen ? "secondary" : "outline"}
        className="h-8 gap-1.5 px-3 text-xs"
        aria-expanded={settings.filtersOpen}
        onClick={() => update({ filtersOpen: !settings.filtersOpen })}
        data-testid="breadth-filters-toggle"
      >
        <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden />
        {settings.filtersOpen ? "Hide filters" : "Filters"}
        {activeFilters > 0 && (
          <span className="rounded-full bg-primary px-1.5 text-[10px] font-semibold text-primary-foreground">{activeFilters}</span>
        )}
      </Button>

      <div className="space-y-1">
        <Label className="text-xs">Universe</Label>
        <div>
          <UniversePicker
            activeKey={settings.universe}
            activeLabel={universe.tickers || settings.universe === "" ? universe.label : universe.state === "loading" ? "Loading…" : "All names"}
            activeCount={universe.tickers ? universe.tickers.length : null}
            baskets={baskets}
            bookCounts={bookCounts}
            onPick={onUniverse}
            top={[{ key: "", label: "All names (the whole alert database)", count: null }]}
            testId="breadth-universe"
            triggerClassName="h-8 text-sm max-w-[260px]"
          />
        </div>
      </div>

      <div className="space-y-1">
        <Label className="text-xs">Group by</Label>
        <Select value={settings.groupBy} onValueChange={(v) => update({ groupBy: v as GroupChoice })}>
          <SelectTrigger className="h-8 w-40 text-sm" aria-label="Group by" data-testid="breadth-group-by">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {GROUP_BY.map((g) => (
              <SelectItem key={g.value} value={g.value}>
                {g.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {settings.groupBy === "tag" && cols.length > 0 && (
        <div className="space-y-1">
          <Label className="text-xs">Tag column</Label>
          <Select value={tagColumnId} onValueChange={(v) => update({ tagColumn: v })}>
            <SelectTrigger className="h-8 w-40 text-sm" aria-label="Tag column" data-testid="breadth-tag-column">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {cols.map((c) => (
                <SelectItem key={c.id} value={c.id}>
                  {c.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}

      <div className="space-y-1">
        <Label className="text-xs">Moving average</Label>
        <Select value={settings.maType} onValueChange={(v) => update({ maType: v as BreadthMAType })}>
          <SelectTrigger className="h-8 w-52 text-sm" aria-label="Moving average type" data-testid="breadth-ma-type">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {MA_TYPES.map((m) => (
              <SelectItem key={m.value} value={m.value}>
                {m.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-1">
        <Label className="text-xs">Periods (days, pick one or two)</Label>
        <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Moving average periods">
          {shown.map((p) => {
            const on = chosen.includes(p);
            return (
              <Button
                key={p}
                type="button"
                size="sm"
                variant={on ? "default" : "outline"}
                className="h-8 min-w-11 px-2 text-xs"
                aria-pressed={on}
                onClick={() => toggle(p)}
                data-testid={`breadth-period-${p}`}
              >
                {p}
                {on && !PRESET_PERIODS.includes(p) && <X className="ml-1 h-3 w-3" aria-hidden />}
              </Button>
            );
          })}
          <Input
            value={custom}
            onChange={(e) => setCustom(e.target.value.replace(/\D/g, ""))}
            onKeyDown={(e) => e.key === "Enter" && addCustom()}
            onBlur={addCustom}
            inputMode="numeric"
            placeholder="Other"
            className="h-8 w-16 text-xs"
            aria-label={`Another period, 2 to ${MAX_PERIOD} days`}
          />
        </div>
      </div>

      {chosen.length === 2 && (
        <div className="space-y-1">
          <Label className="text-xs">Counts as above</Label>
          <Select value={settings.combine} onValueChange={(v) => update({ combine: v as Combine })}>
            <SelectTrigger className="h-8 w-40 text-sm" aria-label="Counts as above">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Above both</SelectItem>
              <SelectItem value="any">Above either</SelectItem>
            </SelectContent>
          </Select>
        </div>
      )}
    </div>
  );
}

// ── Table ────────────────────────────────────────────────────────────────────

function PctBar({ v }: { v: number | null }) {
  return (
    <div className="flex items-center gap-2">
      <span className="w-10 text-right tabular-nums">{pct(v)}</span>
      <div className="h-1.5 w-16 overflow-hidden rounded-full bg-muted" aria-hidden>
        {v != null && <div className="h-full rounded-full bg-[var(--breadth-1)]" style={{ width: `${v}%` }} />}
      </div>
    </div>
  );
}

/** The last ~6 months of % above, on a fixed 0–100 scale so groups compare. */
function Sparkline({ values }: { values: (number | null)[] }) {
  const W = 96;
  const H = 24;
  if (values.filter((v) => v != null).length < 2) return <span className="text-muted-foreground">—</span>;
  const x = (i: number) => (values.length === 1 ? 0 : (i / (values.length - 1)) * W);
  const y = (v: number) => H - 1 - (v / 100) * (H - 2);
  const segments: string[] = [];
  let cur: string[] = [];
  values.forEach((v, i) => {
    if (v == null) {
      if (cur.length) segments.push(cur.join(" "));
      cur = [];
    } else cur.push(`${x(i).toFixed(1)},${y(v).toFixed(1)}`);
  });
  if (cur.length) segments.push(cur.join(" "));
  const known = values.filter((v): v is number => v != null);
  const lo = Math.min(...known);
  const hi = Math.max(...known);
  return (
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} className="overflow-visible" role="img" aria-label={`Last 6 months: ${lo.toFixed(0)}% to ${hi.toFixed(0)}%`}>
      <title>{`Last 6 months: ${lo.toFixed(0)}% to ${hi.toFixed(0)}% above`}</title>
      <line x1={0} x2={W} y1={y(50)} y2={y(50)} className="stroke-border" strokeWidth={1} />
      {segments.map((pts, i) => (
        <polyline key={i} points={pts} fill="none" stroke="var(--breadth-1)" strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
      ))}
    </svg>
  );
}

function BreadthTable({
  result,
  periods,
  combine,
  find,
  groupLabel,
  totalLabel,
  showTotal,
  emptyText,
  sort,
  onSort,
  onOpen,
}: {
  result: BreadthResult;
  periods: number[];
  combine: Combine;
  find: string;
  groupLabel: string;
  totalLabel: string;
  showTotal: boolean;
  emptyText: string;
  sort: Settings["sort"];
  onSort: (k: SortKey) => void;
  onOpen: (group: string) => void;
}) {
  const two = periods.length === 2;
  const rows = React.useMemo(() => {
    const q = find.trim().toLowerCase();
    const get: Record<SortKey, (r: BreadthRowData) => number | string | null> = {
      group: (r) => r.group,
      names: (r) => r.names,
      pctAbove: (r) => r.pctAbove,
      pctBelow: (r) => r.pctBelow,
      each0: (r) => r.pctAboveEach[0] ?? null,
      each1: (r) => r.pctAboveEach[1] ?? null,
      change1w: (r) => r.change1w,
      change1m: (r) => r.change1m,
      percentile: (r) => r.percentile,
    };
    // A per-average column that one average hides sorts as % above.
    const by = (!two && (sort.by === "each0" || sort.by === "each1") ? undefined : get[sort.by]) ?? get.pctAbove;
    return result.rows
      .filter((r) => !q || r.group.toLowerCase().includes(q))
      .sort((a, b) => compare(a, b, by, sort.desc) || a.group.localeCompare(b.group));
  }, [result.rows, find, sort, two]);

  const aboveLabel = two ? (combine === "any" ? "% above either" : "% above both") : "% above";
  const belowLabel = two ? "% below both" : "% below";
  const since = result.historyFrom ? ` (since ${shortDate(result.historyFrom)})` : "";

  if (result.rows.length === 0) {
    return <div className="rounded-lg border bg-card p-6 text-sm text-muted-foreground">{emptyText}</div>;
  }

  const row = (r: BreadthRowData, total: boolean) => {
    const small = r.withData < SMALL_GROUP;
    const name = total ? totalLabel : r.group === "All names" && !showTotal ? totalLabel : r.group;
    return (
      <tr
        key={total ? "__total__" : r.group}
        className={cn(
          "cursor-pointer border-b hover:bg-muted/40",
          total ? "bg-muted/30 font-medium" : "last:border-0",
          small && "text-muted-foreground"
        )}
        onClick={() => onOpen(total ? TOTAL : r.group)}
        title={small ? `Only ${r.withData} name${r.withData === 1 ? "" : "s"} with data: one name moves it ${r.withData ? Math.round(100 / r.withData) : 100} points` : undefined}
        data-testid={total ? "breadth-total-row" : "breadth-row"}
      >
        <td className="max-w-[16rem]">
          <button
            type="button"
            title={name}
            className="block max-w-full truncate text-left font-medium hover:underline focus-visible:underline focus-visible:outline-none"
            onClick={(e) => {
              e.stopPropagation();
              onOpen(total ? TOTAL : r.group);
            }}
          >
            {name}
          </button>
        </td>
        <td className="whitespace-nowrap text-right tabular-nums" data-names={r.names}>
          {r.names}
          {r.withData !== r.names && <div className="text-[11px] text-muted-foreground">{r.withData} with data</div>}
        </td>
        <td title={`${r.above} of ${r.withData}`} data-testid="breadth-pct-above">
          <PctBar v={r.pctAbove} />
        </td>
        <td className="tabular-nums" title={`${r.below} of ${r.withData}`} data-testid="breadth-pct-below">
          {pct(r.pctBelow)}
        </td>
        {two && <td className="tabular-nums" title={`${r.aboveEach[0]} of ${r.withData}`}>{pct(r.pctAboveEach[0])}</td>}
        {two && <td className="tabular-nums" title={`${r.aboveEach[1]} of ${r.withData}`}>{pct(r.pctAboveEach[1])}</td>}
        <td className="whitespace-nowrap tabular-nums"><Change v={r.change1w} /></td>
        <td className="whitespace-nowrap tabular-nums"><Change v={r.change1m} /></td>
        <td><Sparkline values={r.sparkline} /></td>
        <td
          className="tabular-nums"
          title={r.percentile1y == null ? undefined : `Last year: ${ordinal(r.percentile1y)}`}
          data-testid="breadth-percentile"
          data-pctile-1y={r.percentile1y ?? ""}
        >
          {r.percentile == null ? "—" : ordinal(r.percentile)}
        </td>
      </tr>
    );
  };

  return (
    <div className="overflow-x-auto rounded-lg border bg-card">
      <table className="w-full text-sm" data-testid="breadth-table">
        <thead className="whitespace-nowrap border-b bg-muted/40 text-xs [&_button]:px-3 [&_button]:py-2">
          <tr>
            <SortableTh label={groupLabel} sortKey="group" shown={sort} onSort={onSort} />
            <SortableTh label="Names" sortKey="names" shown={sort} onSort={onSort} className="text-right" />
            <SortableTh label={aboveLabel} sortKey="pctAbove" shown={sort} onSort={onSort} />
            <SortableTh label={belowLabel} sortKey="pctBelow" shown={sort} onSort={onSort} />
            {two && <SortableTh label={`> ${periods[0]}d`} sortKey="each0" shown={sort} onSort={onSort} />}
            {two && <SortableTh label={`> ${periods[1]}d`} sortKey="each1" shown={sort} onSort={onSort} />}
            <SortableTh label="Δ 1W (pts)" sortKey="change1w" shown={sort} onSort={onSort} />
            <SortableTh label="Δ 1M (pts)" sortKey="change1m" shown={sort} onSort={onSort} />
            <th className="px-3 py-2 text-left font-medium">6 months</th>
            <SortableTh label={`Percentile${since}`} sortKey="percentile" shown={sort} onSort={onSort} />
          </tr>
        </thead>
        <tbody className="[&_td]:px-3 [&_td]:py-2">
          {showTotal && result.total && row(result.total, true)}
          {rows.map((r) => row(r, false))}
        </tbody>
      </table>
      {rows.length === 0 && <p className="p-4 text-sm text-muted-foreground">No group matches “{find}”.</p>}
    </div>
  );
}

// ── Drill-down ───────────────────────────────────────────────────────────────

type Range = "1Y" | "3Y" | "All";

function DetailSheet({
  group,
  title,
  query,
  onClose,
  periods,
  maType,
  combine,
}: {
  group: string | null;
  title: string | null;
  query: BreadthQuery;
  onClose: () => void;
  periods: number[];
  maType: BreadthMAType;
  combine: Combine;
}) {
  const [periodIndex, setPeriodIndex] = React.useState(0);
  const [member, setMember] = React.useState<string | null>(null);
  React.useEffect(() => {
    setMember(null);
  }, [group, query]);
  const spi = Math.min(periodIndex, periods.length - 1);

  const detail = useQuery({
    queryKey: ["breadth", "detail", query, group],
    queryFn: async () => (await getBreadth({ ...query, detailGroup: group! })).detail,
    enabled: !!group,
    staleTime: 5 * 60_000,
  });
  // The study reads every member's whole history: its own call, so the chart and members show first.
  const study = useQuery({
    queryKey: ["breadth", "study", query, group, spi],
    queryFn: async () => (await getBreadth({ ...query, detailGroup: group!, study: true, studyPeriodIndex: spi })).detail,
    enabled: !!group && !!detail.data,
    staleTime: 5 * 60_000,
  });
  const memberStudy = useQuery({
    queryKey: ["breadth", "member", query, group, spi, member],
    queryFn: async () =>
      (await getBreadth({ ...query, detailGroup: group!, study: true, studyPeriodIndex: spi, studyMember: member! })).detail?.memberStudy ?? null,
    enabled: !!group && !!member,
    staleTime: 5 * 60_000,
  });
  const d = detail.data;

  return (
    <Sheet open={!!group} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className={cn("w-full overflow-y-auto sm:max-w-4xl", SERIES_VARS)} data-testid="breadth-detail">
        <SheetHeader>
          <SheetTitle>{title}</SheetTitle>
          <SheetDescription>
            Names above {ruleText(periods, maType, combine)}, over time; each member today; and how members did after being this far
            from their average.
          </SheetDescription>
        </SheetHeader>
        <div className="mt-4 space-y-6">
          {detail.error ? (
            <div className="rounded-lg border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
              {(detail.error as Error).message}
            </div>
          ) : detail.isLoading || !d ? (
            <p className="text-sm text-muted-foreground">{detail.isLoading ? "Loading the group's history…" : "This group isn't in the current filters."}</p>
          ) : (
            <DetailBody
              d={d}
              studied={study.data ?? null}
              studyLoading={study.isFetching}
              studyError={study.error ? (study.error as Error).message : null}
              periods={periods}
              periodIndex={spi}
              onPeriodIndex={setPeriodIndex}
              maType={maType}
              combine={combine}
              groupName={title ?? ""}
              member={member}
              onMember={setMember}
              memberStudy={memberStudy.data ?? null}
              memberLoading={memberStudy.isFetching}
            />
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

function DetailBody({
  d,
  studied,
  studyLoading,
  studyError,
  periods,
  periodIndex,
  onPeriodIndex,
  maType,
  combine,
  groupName,
  member,
  onMember,
  memberStudy,
  memberLoading,
}: {
  d: BreadthDetailData;
  studied: BreadthDetailData | null;
  studyLoading: boolean;
  studyError: string | null;
  periods: number[];
  periodIndex: number;
  onPeriodIndex: (i: number) => void;
  maType: BreadthMAType;
  combine: Combine;
  groupName: string;
  member: string | null;
  onMember: (s: string | null) => void;
  memberStudy: BreadthMemberStudyData | null;
  memberLoading: boolean;
}) {
  const [range, setRange] = React.useState<Range>("3Y");
  const last = d.history[d.history.length - 1];
  const firstWithData = d.history.find((p) => p.withData > 0);
  const withData = d.members.filter((m) => m.state !== "no_data").length;
  const two = periods.length === 2;
  // The study's members carry the distance percentile and past returns; until it loads, the plain ones.
  const members = studied?.members.length ? studied.members : d.members;
  const selected = member ? members.find((m) => m.symbol === member) ?? null : null;

  const series = two
    ? [
        { key: "above", label: combine === "any" ? "Above either" : "Above both" },
        { key: "ma0", label: `Above ${periods[0]}-day` },
        { key: "ma1", label: `Above ${periods[1]}-day` },
      ]
    : [{ key: "above", label: `Above ${periods[0]}-day ${maName(maType)}` }];

  const chartData = React.useMemo(() => {
    let from = "";
    if (range !== "All" && last) {
      const t = new Date(`${last.date}T00:00:00Z`);
      t.setUTCFullYear(t.getUTCFullYear() - (range === "1Y" ? 1 : 3));
      from = t.toISOString().slice(0, 10);
    }
    return d.history
      .filter((p) => p.date >= from && p.withData > 0)
      .map((p) => ({ date: p.date, withData: p.withData, above: p.pctAbove, ma0: p.pctAboveEach[0] ?? null, ma1: p.pctAboveEach[1] ?? null }));
  }, [d.history, range, last]);

  const config = Object.fromEntries(series.map((s, i) => [s.key, { label: s.label, color: SERIES_COLORS[i] }])) satisfies ChartConfig;
  const latest = (key: string) => {
    if (!last) return null;
    return key === "above" ? last.pctAbove : key === "ma0" ? last.pctAboveEach[0] : last.pctAboveEach[1];
  };

  const downloadCsv = () => {
    const head = ["date", "names_with_data", ...series.map((s) => s.label.toLowerCase().replace(/[^a-z0-9]+/g, "_"))];
    const lines = d.history.map((p) =>
      [p.date, p.withData, p.pctAbove, ...(two ? [p.pctAboveEach[0], p.pctAboveEach[1]] : [])]
        .map((v) => (v == null ? "" : typeof v === "number" ? +v.toFixed(2) : v))
        .join(",")
    );
    const blob = new Blob([[head.join(","), ...lines].join("\n")], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `breadth-${groupName.replace(/[^A-Za-z0-9]+/g, "-")}-${periods.join("-")}${maType}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <>
      <div className="flex flex-wrap items-end gap-x-8 gap-y-2">
        <div>
          <div className="text-3xl font-semibold" data-testid="breadth-detail-pct">{pct(last?.pctAbove ?? null)}</div>
          <div className="text-xs text-muted-foreground">
            of {last?.withData ?? 0} names with data{last ? `, ${longDate(last.date)}` : ""}
          </div>
        </div>
        {d.percentile != null && (
          <div>
            <div className="text-3xl font-semibold" data-testid="breadth-detail-pctile">{ordinal(d.percentile)}</div>
            <div className="text-xs text-muted-foreground">
              percentile since {firstWithData ? longDate(firstWithData.date) : "the start"}
              {d.percentile1y != null && (
                <span className="block" data-testid="breadth-detail-pctile-1y">
                  {ordinal(d.percentile1y)} over the last year
                </span>
              )}
            </div>
          </div>
        )}
        <div className="text-xs text-muted-foreground">
          {d.members.length} names · {withData} with data
        </div>
      </div>

      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs" aria-label="Legend">
            {series.map((s, i) => (
              <li key={s.key} className="flex items-center gap-1.5">
                <span className="inline-block h-0.5 w-4 rounded" style={{ background: SERIES_COLORS[i] }} aria-hidden />
                <span className="text-muted-foreground">{s.label}</span>
                <span className="font-medium tabular-nums">{pct(latest(s.key))}</span>
              </li>
            ))}
          </ul>
          <div className="flex items-center gap-1">
            {(["1Y", "3Y", "All"] as Range[]).map((r) => (
              <Button
                key={r}
                size="sm"
                variant={range === r ? "default" : "outline"}
                className="h-7 px-2 text-xs"
                aria-pressed={range === r}
                onClick={() => setRange(r)}
              >
                {r}
              </Button>
            ))}
            <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={downloadCsv} title="Download the history as CSV">
              <Download className="mr-1 h-3.5 w-3.5" aria-hidden />
              CSV
            </Button>
          </div>
        </div>
        {chartData.length < 2 ? (
          <p className="text-sm text-muted-foreground">Not enough history for this average yet.</p>
        ) : (
          <ChartContainer config={config} className="h-[300px] w-full" data-testid="breadth-history-chart">
            <LineChart data={chartData} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
              <CartesianGrid vertical={false} />
              <XAxis dataKey="date" tickFormatter={shortDate} minTickGap={48} tick={{ fontSize: 11 }} tickLine={false} />
              <YAxis domain={[0, 100]} ticks={[0, 20, 50, 80, 100]} tickFormatter={(v) => `${v}%`} width={40} tick={{ fontSize: 11 }} tickLine={false} axisLine={false} />
              <ReferenceLine y={20} stroke="hsl(var(--muted-foreground))" strokeOpacity={0.5} strokeDasharray="4 4" />
              <ReferenceLine y={80} stroke="hsl(var(--muted-foreground))" strokeOpacity={0.5} strokeDasharray="4 4" />
              <ChartTooltip content={<HistoryTooltip series={series} />} />
              {series.map((s, i) => (
                <Line
                  key={s.key}
                  dataKey={s.key}
                  type="monotone"
                  stroke={SERIES_COLORS[i]}
                  strokeWidth={2}
                  dot={false}
                  activeDot={{ r: 4, strokeWidth: 2, stroke: "hsl(var(--card))" }}
                  isAnimationActive={false}
                  connectNulls={false}
                />
              ))}
            </LineChart>
          </ChartContainer>
        )}
        <p className="text-[11px] text-muted-foreground">Dashed lines mark 20% and 80%.</p>
      </div>

      {selected && (
        <MemberStudyPanel
          member={selected}
          study={memberStudy}
          loading={memberLoading}
          period={periods[periodIndex]}
          onClose={() => onMember(null)}
        />
      )}

      <MembersTable
        members={members}
        periods={periods}
        maType={maType}
        studied={!!studied}
        studyPeriod={periods[periodIndex]}
        horizons={studied?.study?.horizons ?? [5, 21, 63]}
        selected={member}
        onSelect={(s) => onMember(s === member ? null : s)}
      />

      <GroupStudySection
        study={studied?.study ?? null}
        loading={studyLoading}
        error={studyError}
        periods={periods}
        periodIndex={periodIndex}
        onPeriodIndex={onPeriodIndex}
        groupName={groupName}
      />
    </>
  );
}

function HistoryTooltip({
  active,
  payload,
  series,
}: {
  active?: boolean;
  payload?: { dataKey?: string | number; value?: number | null; payload?: { date: string; withData: number } }[];
  series: { key: string; label: string }[];
}) {
  if (!active || !payload?.length) return null;
  const row = payload[0].payload;
  if (!row) return null;
  return (
    <div className="rounded-md border bg-background px-3 py-2 text-xs shadow-md">
      <div className="mb-1 font-medium">{longDate(row.date)}</div>
      {series.map((s, i) => {
        const v = payload.find((p) => p.dataKey === s.key)?.value ?? null;
        return (
          <div key={s.key} className="flex items-center gap-2">
            <span className="inline-block h-0.5 w-3 rounded" style={{ background: SERIES_COLORS[i] }} aria-hidden />
            <span className="text-muted-foreground">{s.label}</span>
            <span className="ml-auto font-medium tabular-nums">{pct(v, 1)}</span>
          </div>
        );
      })}
      <div className="mt-1 text-muted-foreground">{row.withData} names with data</div>
    </div>
  );
}

type MemberSort = "symbol" | "country" | "close" | "dist0" | "dist1" | "state" | "pctile" | "next";
const STATE_ORDER: Record<BreadthMemberData["state"], number> = { above: 0, mixed: 1, below: 2, no_data: 3 };

function StateBadge({ m }: { m: BreadthMemberData }) {
  const style = {
    above: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
    below: "bg-red-500/10 text-red-700 dark:text-red-400",
    mixed: "bg-amber-500/10 text-amber-700 dark:text-amber-400",
    no_data: "bg-muted text-muted-foreground",
  }[m.state];
  const text = { above: "▲ Above", below: "▼ Below", mixed: "Mixed", no_data: "No data" }[m.state];
  return <span className={cn("whitespace-nowrap rounded px-1.5 py-0.5 text-[11px] font-medium", style)}>{text}</span>;
}

function MembersTable({
  members,
  periods,
  maType,
  studied,
  studyPeriod,
  horizons,
  selected,
  onSelect,
}: {
  members: BreadthMemberData[];
  periods: number[];
  maType: BreadthMAType;
  studied: boolean;
  studyPeriod: number;
  horizons: number[];
  selected: string | null;
  onSelect: (symbol: string) => void;
}) {
  const [sort, setSort] = React.useState<{ by: MemberSort; desc: boolean }>({ by: "dist0", desc: true });
  const two = periods.length === 2;
  const m1 = Math.max(0, horizons.indexOf(21));
  const conditions = periods.map((p) => `${maType}(${p})`);
  const rows = React.useMemo(() => {
    const get: Record<MemberSort, (m: BreadthMemberData) => number | string | null> = {
      symbol: (m) => m.symbol,
      country: (m) => m.country || null,
      close: (m) => m.close,
      dist0: (m) => m.distancePct[0] ?? null,
      dist1: (m) => m.distancePct[1] ?? null,
      state: (m) => STATE_ORDER[m.state],
      pctile: (m) => m.distancePctile,
      next: (m) => (m.past[m1]?.n ? m.past[m1].meanExcess : null),
    };
    return [...members].sort((a, b) => compare(a, b, get[sort.by], sort.desc) || a.symbol.localeCompare(b.symbol));
  }, [members, sort, m1]);
  const onSort = (by: MemberSort) =>
    setSort((s) => ({ by, desc: s.by === by ? !s.desc : by !== "symbol" && by !== "country" && by !== "state" }));
  const dist = (v: number | null | undefined) =>
    v == null ? <span className="text-muted-foreground">—</span> : (
      <span className={v >= 0 ? "text-emerald-700 dark:text-emerald-400" : "text-red-700 dark:text-red-400"}>
        {v >= 0 ? "+" : "−"}
        {Math.abs(v).toFixed(1)}%
      </span>
    );

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold">Members</h3>
        {studied && (
          <p className="text-[11px] text-muted-foreground">
            Distance pctile: today&apos;s distance from the {studyPeriod}-day among the name&apos;s own past distances. Next 1M, past: its
            average 1-month return vs the group on past days in today&apos;s decile. Click a name for its history.
          </p>
        )}
      </div>
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-sm" data-testid="breadth-members">
          <thead className="whitespace-nowrap border-b bg-muted/40 text-xs">
            <tr>
              <SortableTh label="Name" sortKey="symbol" shown={sort} onSort={onSort} />
              <SortableTh label="Country" sortKey="country" shown={sort} onSort={onSort} />
              <SortableTh label="Close" sortKey="close" shown={sort} onSort={onSort} className="text-right" />
              <SortableTh label={`vs ${periods[0]}d`} sortKey="dist0" shown={sort} onSort={onSort} />
              {two && <SortableTh label={`vs ${periods[1]}d`} sortKey="dist1" shown={sort} onSort={onSort} />}
              {studied && <SortableTh label="Distance pctile" sortKey="pctile" shown={sort} onSort={onSort} />}
              {studied && <SortableTh label="Next 1M, past" sortKey="next" shown={sort} onSort={onSort} />}
              <SortableTh label="State" sortKey="state" shown={sort} onSort={onSort} />
              <th className="p-3" aria-label="Open in Charts" />
            </tr>
          </thead>
          <tbody>
            {rows.map((m) => {
              const past = m.past[m1];
              return (
                <tr
                  key={m.symbol}
                  className={cn("border-b last:border-0", studied && "cursor-pointer hover:bg-muted/40", selected === m.symbol && "bg-primary/10")}
                  onClick={studied && m.state !== "no_data" ? () => onSelect(m.symbol) : undefined}
                  data-testid="breadth-member"
                  data-symbol={m.symbol}
                >
                  <td className="max-w-[16rem] p-3">
                    <div className="font-medium">
                      {m.symbol}
                      {m.vizTicker && <span className="ml-1 text-[11px] font-normal text-muted-foreground" title="The name in your universe">({m.vizTicker})</span>}
                    </div>
                    <div className="truncate text-[11px] text-muted-foreground" title={m.name}>{m.name}</div>
                  </td>
                  <td className="p-3 text-xs">{m.country || "—"}</td>
                  <td className="p-3 text-right tabular-nums" title={m.lastDate ? `Last bar ${longDate(m.lastDate)}` : undefined}>
                    {price(m.close)}
                  </td>
                  <td className="p-3 tabular-nums" title={m.ma[0] != null ? `${periods[0]}-day ${maName(maType)} ${price(m.ma[0])}` : undefined}>
                    {dist(m.distancePct[0])}
                  </td>
                  {two && (
                    <td className="p-3 tabular-nums" title={m.ma[1] != null ? `${periods[1]}-day ${maName(maType)} ${price(m.ma[1])}` : undefined}>
                      {dist(m.distancePct[1])}
                    </td>
                  )}
                  {studied && (
                    <td className="p-3 tabular-nums" data-testid="breadth-member-pctile">
                      {m.distancePctile == null ? (
                        <span className="text-muted-foreground" title="Needs a year of readings">—</span>
                      ) : (
                        <span title={m.decile != null ? `Decile ${m.decile + 1} of its own range` : undefined}>{ordinal(m.distancePctile)}</span>
                      )}
                    </td>
                  )}
                  {studied && (
                    <td
                      className="whitespace-nowrap p-3 tabular-nums"
                      data-testid="breadth-member-next"
                      title={past?.n ? `${past.n} past days in this decile · ${past.hit == null ? "—" : past.hit.toFixed(0)}% beat the group · raw ${signedPct(past.meanRaw)}` : undefined}
                    >
                      {past?.n ? (
                        <>
                          <span className={(past.meanExcess ?? 0) >= 0 ? "text-emerald-700 dark:text-emerald-400" : "text-red-700 dark:text-red-400"}>
                            {signedPct(past.meanExcess)}
                          </span>
                          <span className="ml-1 text-[11px] text-muted-foreground">
                            {past.n}d · {past.hit == null ? "—" : past.hit.toFixed(0)}%
                          </span>
                        </>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                  )}
                  <td className="p-3">
                    <StateBadge m={m} />
                    {m.note && <div className="mt-0.5 text-[11px] text-muted-foreground">{m.note}</div>}
                  </td>
                  <td className="p-1" onClick={(e) => e.stopPropagation()}>
                    <ChartLink ticker={m.symbol} exchange={m.exchange} conditions={conditions} source="Breadth" />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

