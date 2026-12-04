// Stock Alerts › Data › Breadth (reit-viz/docs/breadth-plan.md): for every
// group (an RBICS level, country, exchange or portfolio), the share of its
// names above their moving averages, today and over time. "60% of Apartment
// Equity REITs are above their 60-day", "55% of Equity REITs are above their
// 50-day and 200-day".
//
// viz-owned (the Next UI never had it and P8 deletes that UI). The numbers come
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
import {
  defaultStockDatabaseFilters,
  type StockDatabaseFiltersState,
} from "@/stock-alerts/app/database/stock/_components/types";
import { ChartLink } from "@/stock-alerts/viz/chart-link";
import {
  getBreadth,
  type BreadthDetailData,
  type BreadthFilterInput,
  type BreadthGroupBy,
  type BreadthMAType,
  type BreadthMemberData,
  type BreadthQuery,
  type BreadthResult,
  type BreadthRowData,
} from "./breadth-actions";

// ── Settings (saved per browser) ─────────────────────────────────────────────

const GROUP_BY: { value: BreadthGroupBy; label: string }[] = [
  { value: "rbics_economy", label: "Economy" },
  { value: "rbics_sector", label: "Sector" },
  { value: "rbics_subsector", label: "Subsector" },
  { value: "rbics_industry_group", label: "Industry group" },
  { value: "rbics_industry", label: "Industry" },
  { value: "rbics_subindustry", label: "Sub-industry" },
  { value: "country", label: "Country" },
  { value: "exchange", label: "Exchange" },
  { value: "portfolio", label: "Portfolio" },
];

const MA_TYPES: { value: BreadthMAType; label: string }[] = [
  { value: "sma", label: "Simple (SMA)" },
  { value: "ema", label: "Exponential (EMA)" },
  { value: "wma", label: "Weighted (WMA)" },
  { value: "hma", label: "Hull (HMA)" },
];

const PRESET_PERIODS = [20, 50, 60, 100, 150, 200];
const MAX_PERIOD = 250;
/** Groups with fewer names with data are greyed out: one name swings them 20+ points. */
const SMALL_GROUP = 5;

type Combine = "all" | "any";
type SortKey = "group" | "names" | "pctAbove" | "pctBelow" | "each0" | "each1" | "change1w" | "change1m" | "percentile";

type Settings = {
  groupBy: BreadthGroupBy;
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

const DEFAULT_SETTINGS: Settings = {
  groupBy: "rbics_sector",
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

const maName = (t: BreadthMAType) => t.toUpperCase();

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

  const periods = React.useMemo(() => [...settings.periods].sort((a, b) => a - b), [settings.periods]);
  const query: BreadthQuery = React.useMemo(
    () => ({
      groupBy: settings.groupBy,
      filter: toBreadthFilter(settings.filters),
      maType: settings.maType,
      periods,
      combine: settings.combine,
    }),
    [settings.groupBy, settings.filters, settings.maType, periods, settings.combine]
  );

  const breadth = useQuery({
    queryKey: ["breadth", query],
    queryFn: () => getBreadth(query),
    staleTime: 5 * 60_000,
    placeholderData: (prev) => prev,
  });

  const groupLabel = GROUP_BY.find((g) => g.value === settings.groupBy)?.label ?? "Group";
  const data = breadth.data;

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
              onClick={() => update({ filters: DEFAULT_FILTERS })}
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
          <Controls settings={settings} update={update} />

          {breadth.error ? (
            <div className="rounded-lg border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
              {(breadth.error as Error).message}
            </div>
          ) : !data ? (
            <div className="rounded-lg border bg-card p-6 text-sm text-muted-foreground">
              Loading closes… (the first visit after a restart reads every ticker&apos;s last two years)
            </div>
          ) : (
            <div className={cn("space-y-3 transition-opacity", breadth.isPlaceholderData && "opacity-60")}>
              <div className="flex flex-wrap items-end justify-between gap-3">
                <p className="text-sm" data-testid="breadth-summary">
                  Share of names above <strong>{ruleText(periods, settings.maType, settings.combine)}</strong>, by{" "}
                  {groupLabel.toLowerCase()}
                  {data.asOf && <span className="text-muted-foreground"> · as of {longDate(data.asOf)}</span>}
                </p>
                <Input
                  value={find}
                  onChange={(e) => setFind(e.target.value)}
                  placeholder={`Find a ${groupLabel.toLowerCase()}`}
                  className="h-8 w-56 text-sm"
                  aria-label="Find a group"
                />
              </div>
              <BreadthTable
                result={data}
                periods={periods}
                combine={settings.combine}
                find={find}
                groupLabel={groupLabel}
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
                Percentile: today&apos;s reading among the group&apos;s own since {data.historyFrom ? longDate(data.historyFrom) : "the start"}.
                Closes loaded {new Date(data.dataLoadedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}.
              </p>
            </div>
          )}
        </div>
      </div>

      <DetailSheet
        group={detailGroup}
        query={query}
        onClose={() => setDetailGroup(null)}
        periods={periods}
        maType={settings.maType}
        combine={settings.combine}
      />
    </div>
  );
}

// ── Controls ─────────────────────────────────────────────────────────────────

function Controls({ settings, update }: { settings: Settings; update: (p: Partial<Settings>) => void }) {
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
  const activeFilters =
    [f.countries, f.exchanges, f.economies, f.sectors, f.subsectors, f.industryGroups, f.industries, f.subindustries, f.issuers, f.assetClasses, f.focuses, f.niches].filter((l) => l.length > 0).length +
    (f.assetType !== "Stocks" ? 1 : 0);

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
        <Label className="text-xs">Group by</Label>
        <Select value={settings.groupBy} onValueChange={(v) => update({ groupBy: v as BreadthGroupBy })}>
          <SelectTrigger className="h-8 w-40 text-sm" aria-label="Group by">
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

      <div className="space-y-1">
        <Label className="text-xs">Moving average</Label>
        <Select value={settings.maType} onValueChange={(v) => update({ maType: v as BreadthMAType })}>
          <SelectTrigger className="h-8 w-44 text-sm" aria-label="Moving average type">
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
  sort,
  onSort,
  onOpen,
}: {
  result: BreadthResult;
  periods: number[];
  combine: Combine;
  find: string;
  groupLabel: string;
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

  if (result.rows.length === 0) {
    return (
      <div className="rounded-lg border bg-card p-6 text-sm text-muted-foreground">
        No groups: no names pass these filters.
      </div>
    );
  }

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
            <SortableTh label="Δ 1W" sortKey="change1w" shown={sort} onSort={onSort} />
            <SortableTh label="Δ 1M" sortKey="change1m" shown={sort} onSort={onSort} />
            <th className="px-3 py-2 text-left font-medium">6 months</th>
            <SortableTh label="Percentile" sortKey="percentile" shown={sort} onSort={onSort} />
          </tr>
        </thead>
        <tbody className="[&_td]:px-3 [&_td]:py-2">
          {rows.map((r) => {
            const small = r.withData < SMALL_GROUP;
            return (
              <tr
                key={r.group}
                className={cn("cursor-pointer border-b last:border-0 hover:bg-muted/40", small && "text-muted-foreground")}
                onClick={() => onOpen(r.group)}
                title={small ? `Only ${r.withData} name${r.withData === 1 ? "" : "s"} with data: one name moves it ${r.withData ? Math.round(100 / r.withData) : 100} points` : undefined}
                data-testid="breadth-row"
              >
                <td className="max-w-[16rem]">
                  <button
                    type="button"
                    title={r.group}
                    className="block max-w-full truncate text-left font-medium hover:underline focus-visible:underline focus-visible:outline-none"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpen(r.group);
                    }}
                  >
                    {r.group}
                  </button>
                </td>
                <td className="whitespace-nowrap text-right tabular-nums" data-names={r.names}>
                  {r.names}
                  {r.withData !== r.names && (
                    <div className="text-[11px] text-muted-foreground">{r.withData} with data</div>
                  )}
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
                <td className="tabular-nums">{r.percentile == null ? "—" : ordinal(r.percentile)}</td>
              </tr>
            );
          })}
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
  query,
  onClose,
  periods,
  maType,
  combine,
}: {
  group: string | null;
  query: BreadthQuery;
  onClose: () => void;
  periods: number[];
  maType: BreadthMAType;
  combine: Combine;
}) {
  const detail = useQuery({
    queryKey: ["breadth", "detail", query, group],
    queryFn: async () => (await getBreadth({ ...query, detailGroup: group! })).detail,
    enabled: !!group,
    staleTime: 5 * 60_000,
  });
  const d = detail.data;

  return (
    <Sheet open={!!group} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className={cn("w-full overflow-y-auto sm:max-w-3xl", SERIES_VARS)} data-testid="breadth-detail">
        <SheetHeader>
          <SheetTitle>{group}</SheetTitle>
          <SheetDescription>
            Names above {ruleText(periods, maType, combine)}, over time, and each member today.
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
            <DetailBody d={d} periods={periods} maType={maType} combine={combine} />
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

function DetailBody({ d, periods, maType, combine }: { d: BreadthDetailData; periods: number[]; maType: BreadthMAType; combine: Combine }) {
  const [range, setRange] = React.useState<Range>("3Y");
  const last = d.history[d.history.length - 1];
  const firstWithData = d.history.find((p) => p.withData > 0);
  const withData = d.members.filter((m) => m.state !== "no_data").length;
  const two = periods.length === 2;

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
    a.download = `breadth-${d.group.replace(/[^A-Za-z0-9]+/g, "-")}-${periods.join("-")}${maType}.csv`;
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
            <div className="text-3xl font-semibold">{ordinal(d.percentile)}</div>
            <div className="text-xs text-muted-foreground">
              percentile since {firstWithData ? longDate(firstWithData.date) : "the start"}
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

      <MembersTable members={d.members} periods={periods} maType={maType} />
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

type MemberSort = "symbol" | "country" | "close" | "dist0" | "dist1" | "state";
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

function MembersTable({ members, periods, maType }: { members: BreadthMemberData[]; periods: number[]; maType: BreadthMAType }) {
  const [sort, setSort] = React.useState<{ by: MemberSort; desc: boolean }>({ by: "dist0", desc: true });
  const two = periods.length === 2;
  const conditions = periods.map((p) => `${maType}(${p})`);
  const rows = React.useMemo(() => {
    const get: Record<MemberSort, (m: BreadthMemberData) => number | string | null> = {
      symbol: (m) => m.symbol,
      country: (m) => m.country || null,
      close: (m) => m.close,
      dist0: (m) => m.distancePct[0] ?? null,
      dist1: (m) => m.distancePct[1] ?? null,
      state: (m) => STATE_ORDER[m.state],
    };
    return [...members].sort((a, b) => compare(a, b, get[sort.by], sort.desc) || a.symbol.localeCompare(b.symbol));
  }, [members, sort]);
  const onSort = (by: MemberSort) =>
    setSort((s) => ({ by, desc: s.by === by ? !s.desc : by === "dist0" || by === "dist1" || by === "close" }));
  const dist = (v: number | null | undefined) =>
    v == null ? <span className="text-muted-foreground">—</span> : (
      <span className={v >= 0 ? "text-emerald-700 dark:text-emerald-400" : "text-red-700 dark:text-red-400"}>
        {v >= 0 ? "+" : "−"}
        {Math.abs(v).toFixed(1)}%
      </span>
    );

  return (
    <div className="space-y-2">
      <h3 className="text-sm font-semibold">Members</h3>
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-sm" data-testid="breadth-members">
          <thead className="whitespace-nowrap border-b bg-muted/40 text-xs">
            <tr>
              <SortableTh label="Name" sortKey="symbol" shown={sort} onSort={onSort} />
              <SortableTh label="Country" sortKey="country" shown={sort} onSort={onSort} />
              <SortableTh label="Close" sortKey="close" shown={sort} onSort={onSort} className="text-right" />
              <SortableTh label={`vs ${periods[0]}d`} sortKey="dist0" shown={sort} onSort={onSort} />
              {two && <SortableTh label={`vs ${periods[1]}d`} sortKey="dist1" shown={sort} onSort={onSort} />}
              <SortableTh label="State" sortKey="state" shown={sort} onSort={onSort} />
              <th className="p-3" aria-label="Open in Charts" />
            </tr>
          </thead>
          <tbody>
            {rows.map((m) => (
              <tr key={m.symbol} className="border-b last:border-0" data-testid="breadth-member">
                <td className="max-w-[16rem] p-3">
                  <div className="font-medium">{m.symbol}</div>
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
                <td className="p-3">
                  <StateBadge m={m} />
                  {m.note && <div className="mt-0.5 text-[11px] text-muted-foreground">{m.note}</div>}
                </td>
                <td className="p-1">
                  <ChartLink ticker={m.symbol} exchange={m.exchange} conditions={conditions} source="Breadth" />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
