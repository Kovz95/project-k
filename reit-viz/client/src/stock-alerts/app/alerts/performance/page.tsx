// Stock Alerts › Signal Performance (docs/signal-performance-and-direction-ranks-plan.md §5.1):
// is anything the alerts watch for worth acting on? One row per signal ("1D RSI(14)
// under 30"), all of them together, and a click-through record of each. Everything is
// measured against the rest of the stock's country and sector, less the stock's usual
// lead over them, from the first price that could have been traded after the alert.
//
// Rewritten in viz; the Next page it replaced averaged every alert into one number.
import * as React from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Download, TrendingUpIcon } from "lucide-react";
import { Button } from "@/stock-alerts/components/ui/button";
import { Label } from "@/stock-alerts/components/ui/label";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/stock-alerts/components/ui/select";
import { Skeleton } from "@/stock-alerts/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/stock-alerts/components/ui/toggle-group";
import { usePathname, useRouter, useSearchParams } from "@/stock-alerts/lib/nav";
import { cn } from "@/lib/utils";
import { formatCalendarDay, formatMoment, type TimeView } from "@/lib/timeFormat";
import { useTimeView } from "@/lib/timeZone";
import { VERDICT_HORIZON, VERDICT_LABEL, VERDICT_RULES } from "@shared/signalStats";
import { getSignalTable, type SignalQuery, type SignalTable } from "@/stock-alerts/viz/signals/signal-actions";
import { csvPct, downloadCsv, SERIES_VARS, SIGNALS_KEY } from "@/stock-alerts/viz/signals/signal-bits";
import { SignalDetailSheet } from "@/stock-alerts/viz/signals/SignalDetail";
import { SignalsTable, type SignalSort } from "@/stock-alerts/viz/signals/SignalsTable";
import { StocksPanel } from "@/stock-alerts/viz/signals/StocksPanel";

const WINDOWS = [30, 90, 180, 365] as const;
const TIMEFRAMES = [["all", "All"], ["hourly", "1H"], ["daily", "1D"], ["weekly", "1W"], ["monthly", "1M"]] as const;

interface Settings {
  source: "live" | "replay";
  /** 0 = everything. */
  window: number;
  timeframe: string;
  names: string;
  plain: boolean;
  retired: boolean;
  groupBy: "timeframe" | "family" | "none";
  sort: SignalSort;
  view: "signals" | "stocks";
}
const DEFAULTS: Settings = { source: "live", window: 0, timeframe: "all", names: "all", plain: false, retired: false, groupBy: "timeframe", sort: { by: "label", desc: false }, view: "signals" };
const KEY = "stock-alerts:signal-performance:v1";

function loadSettings(): Settings {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (!raw || typeof raw !== "object") return DEFAULTS;
    const s = { ...DEFAULTS, ...raw };
    return {
      ...s,
      source: s.source === "replay" ? "replay" : "live",
      window: [0, ...WINDOWS].includes(s.window) ? s.window : 0,
      timeframe: TIMEFRAMES.some(([v]) => v === s.timeframe) ? s.timeframe : "all",
      names: typeof s.names === "string" && s.names ? s.names : "all",
      groupBy: s.groupBy === "family" || s.groupBy === "none" ? s.groupBy : "timeframe",
      view: s.view === "stocks" ? "stocks" : "signals",
      sort: typeof s.sort?.by === "string" ? s.sort : DEFAULTS.sort,
    };
  } catch {
    return DEFAULTS;
  }
}

export default function SignalPerformancePage() {
  const tv = useTimeView();
  const [s, setS] = React.useState<Settings>(loadSettings);
  const set = (patch: Partial<Settings>) => setS((old) => ({ ...old, ...patch }));
  React.useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(s));
    } catch {
      // private mode: settings last for the visit
    }
  }, [s]);

  // ?signal=<id> opens one signal (links from the Dashboard), and keeps it on reload.
  const params = useSearchParams(), router = useRouter(), pathname = usePathname();
  const open = params.get("signal");
  const setOpen = (id: string | null) => router.replace(id ? `${pathname}?signal=${encodeURIComponent(id)}` : pathname);

  const query: SignalQuery = React.useMemo(
    () => ({ source: s.source, windowDays: s.window || null, names: s.names, timeframe: s.timeframe, retired: s.retired }),
    [s.source, s.window, s.names, s.timeframe, s.retired],
  );
  const table = useQuery({
    queryKey: [...SIGNALS_KEY, "table", query],
    queryFn: () => getSignalTable(query),
    staleTime: 60_000,
    placeholderData: keepPreviousData,
    // The replay is worked out in the background after a restart: look again until it's there.
    refetchInterval: (q) => (q.state.data && !q.state.data.replayReady ? 15_000 : 5 * 60_000),
  });
  const t = table.data;
  const since = t ? t.firstDay[s.source] : null;

  const csv = () => {
    if (!t) return;
    const head = ["timeframe", "signal", "condition", "read_as", "record", "fired", "repeats", "names", "last_fired"];
    for (const h of t.horizons) head.push(`in_its_favour_${h}d_pct`, `plain_return_${h}d_pct`, `right_${h}d_pct`, `fires_${h}d`);
    head.push("verdict", "verdict_from", "judged_after_days", "t");
    downloadCsv(`signal-performance-${s.source}.csv`, head, t.rows.map((r) => [
      r.timeframe, r.label, r.condition, r.read, s.source, r.fired, r.repeats, r.firedNames, r.lastDay,
      ...r.stats.flatMap((h) => [csvPct(h.edge), csvPct(h.ret), csvPct(h.beat), h.nEdge]),
      VERDICT_LABEL[r.verdict], r.from, r.judged.days, r.judged.t == null ? null : +r.judged.t.toFixed(2),
    ]));
  };

  return (
    <div className={cn("space-y-5 p-4 sm:p-6", SERIES_VARS)} data-testid="signal-performance-page">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold">
          <TrendingUpIcon className="size-6" aria-hidden />
          Signal Performance
        </h1>
        <p className="text-sm text-muted-foreground">What each signal was worth: how the stock did afterwards, beyond what it usually does against its country and sector.</p>
      </div>

      {table.error && !t ? (
        <div className="rounded-lg border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive" data-testid="signals-error">
          {(table.error as Error).message}
        </div>
      ) : (
        <Headline table={t} />
      )}

      <div className="flex flex-wrap items-end gap-x-5 gap-y-3 rounded-lg border bg-card p-4">
        <Field label="Record">
          <ToggleGroup type="single" variant="outline" value={s.source} onValueChange={(v) => v && set({ source: v as Settings["source"] })} aria-label="Record">
            <ToggleGroupItem value="live" className="h-8 px-3 text-xs" title="What your alerts really did">Your alerts</ToggleGroupItem>
            <ToggleGroupItem value="replay" className="h-8 px-3 text-xs" title="The same signals run back over past prices, on the names that have them now">Replay</ToggleGroupItem>
          </ToggleGroup>
        </Field>
        <Field label="Period">
          <Select value={String(s.window)} onValueChange={(v) => set({ window: Number(v) })}>
            <SelectTrigger size="sm" className="w-36" aria-label="Period" data-testid="signals-window"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="0">Everything</SelectItem>
              {WINDOWS.map((d) => <SelectItem key={d} value={String(d)}>{d === 365 ? "Last year" : `Last ${d} days`}</SelectItem>)}
            </SelectContent>
          </Select>
        </Field>
        <Field label="Timeframe">
          <ToggleGroup type="single" variant="outline" value={s.timeframe} onValueChange={(v) => v && set({ timeframe: v })} aria-label="Timeframe">
            {TIMEFRAMES.map(([v, label]) => <ToggleGroupItem key={v} value={v} className="h-8 px-2.5 text-xs">{label}</ToggleGroupItem>)}
          </ToggleGroup>
        </Field>
        <Field label="Names">
          <Select value={s.names} onValueChange={(v) => set({ names: v })}>
            <SelectTrigger size="sm" className="w-48" aria-label="Names" data-testid="signals-names"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All names</SelectItem>
              <SelectItem value="stocks">Stocks only</SelectItem>
              <SelectItem value="pairs">Pairs only</SelectItem>
              <SelectGroup>
                <SelectLabel>Property type</SelectLabel>
                {/* The saved one stays listed while the table loads, or the picker would show nothing. */}
                {[...new Set([...(t?.nameFilters ?? []), ...(["all", "stocks", "pairs"].includes(s.names) ? [] : [s.names])])].map((n) => <SelectItem key={n} value={n}>{n}</SelectItem>)}
              </SelectGroup>
            </SelectContent>
          </Select>
        </Field>
        <Field label="Show">
          <ToggleGroup type="single" variant="outline" value={s.view} onValueChange={(v) => v && set({ view: v as Settings["view"] })} aria-label="Show">
            <ToggleGroupItem value="signals" className="h-8 px-3 text-xs">By signal</ToggleGroupItem>
            <ToggleGroupItem value="stocks" className="h-8 px-3 text-xs">By stock</ToggleGroupItem>
          </ToggleGroup>
        </Field>
        <Button variant="ghost" size="sm" className="ml-auto h-8 px-2 text-xs" onClick={csv} disabled={!t} title="Download the signals table as CSV">
          <Download className="mr-1 size-3.5" aria-hidden />
          CSV
        </Button>
      </div>

      {s.view === "stocks" ? (
        <StocksPanel query={query} />
      ) : !t ? (
        !table.error && (
          <div className="space-y-2" data-testid="signals-loading">
            {Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-10 w-full" />)}
            <p className="text-xs text-muted-foreground">Reading every past trigger and the prices after it. The first visit after a restart takes a minute or two.</p>
          </div>
        )
      ) : (
        <div className={cn("space-y-3 transition-opacity", table.isPlaceholderData && "opacity-60")}>
          {s.source === "replay" && !t.replayReady && (
            <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-2 text-sm" data-testid="replay-pending">
              Still running the signals back over past prices. The rows fill in when it&apos;s done.
            </p>
          )}
          <SignalsTable
            table={t}
            tv={tv}
            plain={s.plain}
            onPlain={(plain) => set({ plain })}
            retired={s.retired}
            onRetired={(retired) => set({ retired })}
            groupBy={s.groupBy}
            onGroupBy={(groupBy) => set({ groupBy })}
            sort={s.sort}
            onSort={(sort) => set({ sort })}
            onOpen={setOpen}
          />
        </div>
      )}

      {t && <Notes table={t} source={s.source} since={since} tv={tv} />}

      <SignalDetailSheet id={open} query={query} onClose={() => setOpen(null)} />
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <Label className="text-xs">{label}</Label>
      <div>{children}</div>
    </div>
  );
}

function Headline({ table }: { table: SignalTable | undefined }) {
  if (!table) return <Skeleton className="h-16 w-full" />;
  return (
    <div className="rounded-lg border bg-card px-4 py-3" data-testid="signals-headline">
      <p className="text-base font-medium">{table.headline.text}</p>
      {table.headline.detail && <p className="text-sm text-muted-foreground">{table.headline.detail}</p>}
    </div>
  );
}

function Notes({ table, source, since, tv }: { table: SignalTable; source: Settings["source"]; since: string | null; tv: TimeView }) {
  return (
    <div className="max-w-4xl space-y-1.5 text-xs text-muted-foreground" data-testid="signals-notes">
      <p>
        <strong className="font-medium text-foreground">How it&apos;s measured.</strong> You get in at the next session&apos;s open after the alert (an hourly one: the next
        candle&apos;s open) and out at the close. The stock is compared with the average of the other stocks of its country and sector over the same days; a pair with its own
        average over every day. Some stocks beat their group on any day, signal or not, so each one&apos;s usual lead (its average over every day on
        record) is taken off too. One with under 120 sessions of prices isn&apos;t judged. &quot;In its favour&quot; follows how the signal is read: on one read Down, +0.5% means the stock did
        0.5% worse against its group than usual. &quot;Right&quot; is how often it went that way.
        A run of days with the condition still true counts once. No costs are taken off.
      </p>
      <p>
        <strong className="font-medium text-foreground">The verdict</strong> uses one rule, set before any result was seen: at least {VERDICT_RULES.minFires} fires over {VERDICT_RULES.minWeeks} different
        weeks, more than {VERDICT_RULES.minEdge * 100}% in its favour, a t value of {VERDICT_RULES.minT} or more, and ahead in both halves of the record. It is read after {VERDICT_HORIZON.hourly} trading
        days for 1H, {VERDICT_HORIZON.daily} for 1D, {VERDICT_HORIZON.weekly} for 1W and {VERDICT_HORIZON.monthly} for 1M, on your alerts once there are enough of them and on the replay until then. The
        filters above don&apos;t change it. With several signals on trial, one can pass by luck.
      </p>
      <p>
        {source === "replay"
          ? "The replay runs today's signals over past prices of today's names. Names that failed or were bought out since aren't in it, which flatters buying."
          : "Your alerts: every trigger the app recorded, with what it measured at the time."}
        {since && ` From ${formatCalendarDay(since)}.`} Prices to {formatCalendarDay(table.pricesTo)}, worked out {formatMoment(table.computedAtMs, tv)}.
      </p>
    </div>
  );
}
