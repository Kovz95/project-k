// Stock Alerts › Data › Direction Ranks (docs/signal-performance-and-direction-ranks-plan.md §6):
// which way each stock, and each pair, is pointing on its 1H, 1D and 1W chart, ranked. The lists
// come from the hourly job (server/directionRanks); this page only arranges them.
import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Compass, Download, Loader2, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { UniversePicker } from "@/components/UniversePicker";
import { getAutoBaskets } from "@/lib/autoBaskets";
import { useBook } from "@/lib/bookStore";
import { useDailySetups, useWorkbookCount } from "@/lib/dailyRanksClient";
import { DEFAULT_DIRECTION_GROUP, isDirectionGroupKey, MAX_DIR_NAMES, pairRows, stockRows } from "@/lib/directionRank";
import { isPhoneApp } from "@/lib/phoneApp";
import { formatCalendarDay, formatEventTime, formatMoment, type TimeView } from "@/lib/timeFormat";
import { useTimeView } from "@/lib/timeZone";
import { savedBasketsLoaded, useBaskets } from "@/lib/useBaskets";
import { Button } from "@/stock-alerts/components/ui/button";
import { Skeleton } from "@/stock-alerts/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/stock-alerts/components/ui/tabs";
import { usePathname, useRouter, useSearchParams } from "@/stock-alerts/lib/nav";
import { bookTickers, resolveUniverse } from "@/stock-alerts/viz/breadth/universe";
import { getLastSignals, type LastSignal } from "@/stock-alerts/viz/signals/signal-actions";
import { downloadCsv, SIGNALS_KEY } from "@/stock-alerts/viz/signals/signal-bits";
import { toAlertTicker } from "@/stock-alerts/viz/symbols";
import { useVizLists } from "@/stock-alerts/viz/lists/lists-api";
import { listPairMarks, portfoliosLeft } from "@/stock-alerts/viz/lists/lists-model";
import { followDirectionRanks, getDirectionPortfolios, getDirectionRanks, type DirectionView } from "./direction-actions";
import { DirectionSheet } from "./DirectionSheet";
import { PAIR_SORT, PairsTable, usePairRows, type PairsView } from "./PairsTable";
import { recordSentence, RecordTab } from "./RecordTab";
import { STOCK_SORT, StocksTable, useStockRows, type StocksView } from "./StocksTable";

const TABS = [["stocks", "Stocks"], ["pairs", "Pairs"], ["record", "Track record"]] as const;
type Tab = (typeof TABS)[number][0];
interface Settings { group: string; label: string; tab: Tab; stocks: StocksView; pairs: PairsView }
const DEFAULT_LABEL = "Names with alerts";
const DEFAULTS: Settings = {
  group: DEFAULT_DIRECTION_GROUP, label: DEFAULT_LABEL, tab: "stocks",
  stocks: { show: "all", versus: false, find: "", sort: STOCK_SORT },
  pairs: { agree: false, sameType: false, mine: false, stock: "", cap: 3, sort: PAIR_SORT },
};
const KEY = "stock-alerts:direction:v1";

/** What was on show last time. The search boxes start empty: a forgotten one hides rows. */
function loadSettings(): Settings {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (!raw || typeof raw !== "object") return DEFAULTS;
    const group = isDirectionGroupKey(raw.group) ? raw.group : DEFAULTS.group;
    const sort = (s: any, d: StocksView["sort"]) => (typeof s?.by === "string" ? { by: s.by, desc: s.desc === true } : d);
    return {
      group, label: group === DEFAULTS.group ? DEFAULT_LABEL : String(raw.label ?? group), tab: TABS.some(([t]) => t === raw.tab) ? raw.tab : "stocks",
      stocks: { ...DEFAULTS.stocks, show: ["up", "down"].includes(raw.stocks?.show) ? raw.stocks.show : "all", versus: raw.stocks?.versus === true, sort: sort(raw.stocks?.sort, STOCK_SORT) },
      pairs: { ...DEFAULTS.pairs, agree: raw.pairs?.agree === true, sameType: raw.pairs?.sameType === true, mine: raw.pairs?.mine === true, cap: [0, 1, 3, 5].includes(raw.pairs?.cap) ? raw.pairs.cap : 3, sort: sort(raw.pairs?.sort, PAIR_SORT) },
    };
  } catch {
    return DEFAULTS;
  }
}

const busy = (v: DirectionView | undefined) => !!v && (v.running || v.queued);

export default function DirectionPage() {
  const tv = useTimeView(), qc = useQueryClient();
  const [s, setS] = React.useState<Settings>(loadSettings);
  const set = React.useCallback((patch: Partial<Settings>) => setS((old) => ({ ...old, ...patch })), []);
  const setStocks = React.useCallback((p: Partial<StocksView>) => setS((old) => ({ ...old, stocks: { ...old.stocks, ...p } })), []);
  const setPairs = React.useCallback((p: Partial<PairsView>) => setS((old) => ({ ...old, pairs: { ...old.pairs, ...p } })), []);
  React.useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(s));
    } catch {
      // private mode: settings last for the visit
    }
  }, [s]);

  // ?open=WELL or WELL/BXP keeps one open on reload. ?group= and ?tab= (links from Daily Ranks) are read, then dropped.
  const params = useSearchParams(), router = useRouter(), pathname = usePathname();
  const open = params.get("open");
  const setOpen = (x: string | null) => router.replace(x ? `${pathname}?open=${encodeURIComponent(x)}` : pathname);
  React.useEffect(() => {
    const g = params.get("group"), t = params.get("tab");
    if (g == null && t == null) return;
    if (g && isDirectionGroupKey(g)) set({ group: g, label: g === DEFAULT_DIRECTION_GROUP ? DEFAULT_LABEL : params.get("label")?.slice(0, 120) || g });
    if (TABS.some(([k]) => k === t)) set({ tab: t as Tab });
    router.replace(pathname);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);

  const key = ["direction", "ranks", s.group] as const;
  const view = useQuery({
    queryKey: key, queryFn: () => getDirectionRanks(s.group), staleTime: 15_000, refetchOnWindowFocus: true,
    refetchInterval: (q) => (busy(q.state.data) ? 2500 : 60_000),
  });
  const v = view.data;
  const follow = async (force = false) => {
    try {
      qc.setQueryData(key, await followDirectionRanks(s.group, s.label, force));
    } catch (e) {
      toast.error("Couldn't start the run", { description: (e as Error).message });
    }
  };
  // A group is kept up to date from the moment it's opened. The default one always is, by the hourly job.
  const asked = React.useRef("");
  React.useEffect(() => {
    if (!v || v.key !== s.group || asked.current === s.group) return;
    if (s.group === DEFAULT_DIRECTION_GROUP && v.data && !v.behind) return;
    asked.current = s.group;
    void follow();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [v, s.group]);

  // ── What the rows carry besides their direction ──
  const book = useBook();
  const signals = useQuery({ queryKey: [...SIGNALS_KEY, "last"], queryFn: () => getLastSignals(), staleTime: 60_000, retry: 1 });
  const last = React.useCallback((t: string): LastSignal | undefined => signals.data?.[toAlertTicker(t)], [signals.data]);
  const sides = React.useMemo(() => new Map([...book.longs.map((p) => [p.t.toUpperCase(), "Long"] as const), ...book.shorts.map((p) => [p.t.toUpperCase(), "Short"] as const)]), [book]);
  const side = React.useCallback((t: string) => sides.get(t) ?? "", [sides]);
  const portfolios = useQuery({ queryKey: ["direction", "portfolios"], queryFn: () => getDirectionPortfolios(), staleTime: 5 * 60_000, retry: 1 });
  // viz's lists (plan L4): a list is the Universe picker's own row, and its pairs are "mine". The alert app's
  // portfolios are offered only until they are imported (a group saved as `portfolio:<id>` still runs: the server
  // reads the alert app's copy, where an imported list keeps the portfolio's id).
  const vizLists = useVizLists();
  const savedLists = React.useMemo(() => vizLists.data?.lists ?? [], [vizLists.data]);
  const listNames = React.useMemo(() => new Map(savedLists.map((l) => [l.id, l.name])), [savedLists]);
  const leftPortfolios = React.useMemo(() => portfoliosLeft(portfolios.data ?? [], new Set(listNames.keys())), [portfolios.data, listNames]);

  const data = v?.key === s.group ? v.data : null;
  const lists = data?.lists ?? null;
  const mine = React.useMemo(() => {
    const out = new Map<string, string>();
    if (!lists) return out;
    const add = (pair: string, where: string) => out.set(pair, out.has(pair) ? `${out.get(pair)}, ${where}` : where);
    const here = new Set(lists.names);
    for (const l of book.longs) for (const x of book.shorts) {
      const a = l.t.toUpperCase(), b = x.t.toUpperCase();
      if (here.has(a) && here.has(b)) add(`${a}/${b}`, "Book");
    }
    for (const [x, names] of listPairMarks(savedLists)) {
      const [a, b] = x.split("/");
      if (here.has(a) && here.has(b)) for (const n of names) add(x, n);
    }
    for (const p of leftPortfolios) for (const x of p.pairs) {
      const [a, b] = x.split("/");
      if (here.has(a) && here.has(b)) add(x, p.name);
    }
    return out;
  }, [lists, book, savedLists, leftPortfolios]);

  return (
    <div className="space-y-4 p-4 sm:p-6" data-testid="direction-page">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold">
          <Compass className="size-6" aria-hidden />
          Direction Ranks
        </h1>
        <p className="max-w-3xl text-sm text-muted-foreground">
          Which way each stock, and each pair, is pointing on its 1H, 1D and 1W chart right now. It is a map, not a forecast.
          {!isPhoneApp && <> For how much of each to own, see <a href="#/daily-ranks" className="underline">Daily Ranks</a>: 3 to 12 months of relative strength, once a night.</>}
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-lg border bg-card p-3">
        <GroupPicker value={s.group} label={s.label} count={lists?.names.length ?? null} portfolios={leftPortfolios} listNames={listNames} onPick={(group, label) => set({ group, label })} />
        <Tabs value={s.tab} onValueChange={(t) => set({ tab: t as Tab })}>
          <TabsList>{TABS.map(([t, label]) => <TabsTrigger key={t} value={t} data-testid={`direction-tab-${t}`}>{label}</TabsTrigger>)}</TabsList>
        </Tabs>
        <Status v={v?.key === s.group ? v : undefined} tv={tv} onRun={() => void follow(true)} />
      </div>

      {v?.last && !v.last.ok && (
        <p className="rounded-lg border border-destructive/50 bg-destructive/10 px-4 py-2 text-sm text-destructive" data-testid="direction-failed">
          The last run ({formatEventTime(v.last.at, tv)}) failed: {v.last.status}.{data && ` These are the lists from ${formatEventTime(data.madeAt, tv)}.`}
        </p>
      )}
      {view.error && !v ? (
        <p className="rounded-lg border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">{(view.error as Error).message}</p>
      ) : !data || !lists ? (
        v && !busy(v) && v.last && !v.last.ok ? null : (
          <div className="space-y-2" data-testid="direction-loading">
            {Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-9 w-full" />)}
            <p className="text-xs text-muted-foreground">Reading hourly, daily and weekly prices for this group. The first time takes up to a few minutes.</p>
          </div>
        )
      ) : (
        <>
          {s.tab !== "record" && (
            <p className="text-xs text-muted-foreground" data-testid="direction-proof">
              {v?.record ? recordSentence(v.record.past) : "Unproven: none of the three charts has been shown to predict returns."}{" "}
              <button type="button" className="underline" onClick={() => set({ tab: "record" })}>Track record</button>
            </p>
          )}
          <Body s={s} data={data} view={v!} mine={mine} last={last} side={side} tv={tv} onStocks={setStocks} onPairs={setPairs} onOpen={setOpen} />
          {data.dropped.length > 0 && s.tab !== "record" && (
            <details className="text-xs text-muted-foreground" data-testid="direction-dropped">
              <summary className="cursor-pointer">{data.dropped.length} name{data.dropped.length === 1 ? "" : "s"} left out or not fully read</summary>
              <ul className="mt-1 space-y-0.5">{data.dropped.map((d) => <li key={d.t + d.why}><strong className="font-medium text-foreground">{d.t}</strong>: {d.why}</li>)}</ul>
            </details>
          )}
          <DirectionSheet
            symbol={open} lists={lists} labels={data.labels} kinds={data.kinds} onClose={() => setOpen(null)}
            onPairs={(t) => { set({ tab: "pairs" }); setPairs({ stock: t, agree: false, sameType: false, mine: false }); setOpen(null); }}
            scores={(x) => (x.includes("/") ? pairRows(lists) : stockRows(lists, false)).find((r) => r.t === x)?.s ?? []}
          />
        </>
      )}
    </div>
  );
}

function Body({ s, data, view, mine, last, side, tv, onStocks, onPairs, onOpen }: {
  s: Settings;
  data: NonNullable<DirectionView["data"]>;
  view: DirectionView;
  mine: ReadonlyMap<string, string>;
  last: (t: string) => LastSignal | undefined;
  side: (t: string) => string;
  tv: TimeView;
  onStocks: (p: Partial<StocksView>) => void;
  onPairs: (p: Partial<PairsView>) => void;
  onOpen: (x: string) => void;
}) {
  const { lists, labels, kinds } = data;
  const stocks = useStockRows(lists, labels, s.stocks, last, side);
  const pairs = usePairRows(lists, kinds, s.pairs, mine);
  if (s.tab === "record") return <RecordTab record={view.record} busy={busy(view)} />;
  const csv = () => {
    const three = (x: (number | null)[], y: (number | null)[]) => [0, 1, 2].flatMap((k) => [x[k], y[k]]);
    const cols = ["1h_place", "1h_score", "1d_place", "1d_score", "1w_place", "1w_score", "average", "all_three", "change_since_last_close"];
    if (s.tab === "stocks") {
      downloadCsv("direction-stocks.csv", ["order", "stock", "name", "type", ...cols, "last_signal", "book"],
        stocks.map((r) => [r.order, r.t, labels[r.t] ?? "", kinds[r.t] ?? "", ...three(r.r, r.s), r.avg, r.agree, r.change, last(r.t)?.label ?? null, side(r.t) || null]));
    } else {
      downloadCsv("direction-pairs.csv", ["order", "rising", "falling", ...cols, "you_hold"],
        pairs.rows.map((r) => [r.order, r.a, r.b, ...three(r.r, r.s), r.avg, r.agree, r.change, mine.get(r.t) ?? mine.get(`${r.b}/${r.a}`) ?? null]));
    }
  };
  return (
    <div className="space-y-2">
      {s.tab === "stocks"
        ? <StocksTable lists={lists} labels={labels} kinds={kinds} view={s.stocks} onView={onStocks} rows={stocks} last={last} side={side} tv={tv} onOpen={onOpen} />
        : <PairsTable lists={lists} kinds={kinds} view={s.pairs} onView={onPairs} result={pairs} mine={mine} onOpen={onOpen} />}
      <div className="flex flex-wrap items-start gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <p className="min-w-0 max-w-3xl flex-1 basis-64">
          Each chart: the place, then the score from −100 (down) to +100 (up). Past ±20 it leans, past ±50 it points. # is the place of the three scores averaged, and Change is places moved
          {lists.prevDay && ` since the close of ${formatCalendarDay(lists.prevDay, "monthDay")}`}.
        </p>
        <Button variant="ghost" size="sm" className="ml-auto h-7 px-2 text-xs" onClick={csv} title="Download these rows as CSV" data-testid="direction-csv">
          <Download className="mr-1 size-3.5" aria-hidden />
          CSV
        </Button>
      </div>
    </div>
  );
}

/** "1H to Dec 11, 4:30 PM GMT · 1D to Dec 10 · 1W to Dec 4", and when the next run is. */
function Status({ v, tv, onRun }: { v: DirectionView | undefined; tv: TimeView; onRun: () => void }) {
  const b = v?.data?.lists.bars;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground sm:ml-auto" data-testid="direction-status">
      {b && <span>1H to {b.hourly ? formatMoment(b.hourly, tv) : "—"} · 1D to {b.daily ? formatCalendarDay(b.daily, "monthDay") : "—"} · 1W to {b.weekly ? formatCalendarDay(b.weekly, "monthDay") : "—"}</span>}
      {busy(v)
        ? <span className="inline-flex items-center gap-1"><Loader2 className="size-3 animate-spin" aria-hidden />{v!.data ? "Updating" : "Working it out"}</span>
        : v && (
          <button type="button" onClick={onRun} className="inline-flex items-center gap-1 hover:text-foreground" data-testid="direction-run"
            title={v.nextAt ? `Updates by itself after each hourly candle and in the evening. Next: ${formatMoment(v.nextAt, tv)}. Press to run it now.` : "Run it again now"}>
            <RefreshCw className="size-3" aria-hidden />{v.nextAt ? `Next ${formatEventTime(v.nextAt, tv)}` : "Update"}
          </button>
        )}
    </div>
  );
}

function GroupPicker({ value, label, count, portfolios, listNames, onPick }: {
  value: string;
  label: string;
  count: number | null;
  /** The alert app's portfolios not imported as lists yet. */
  portfolios: { id: string; name: string; count: number }[];
  /** viz's lists by id: a group saved as an imported portfolio's `portfolio:<id>` is named by its list. */
  listNames: ReadonlyMap<string, string>;
  onPick: (key: string, label: string) => void;
}) {
  const { baskets } = useBaskets(), book = useBook(), workbook = useWorkbookCount(), daily = useDailySetups().data?.setups ?? [];
  const ready = savedBasketsLoaded() && getAutoBaskets().length > 0;
  const counts = React.useMemo(() => ({ all: bookTickers(book, "all").length, long: bookTickers(book, "long").length, short: bookTickers(book, "short").length }), [book]);
  const more = [
    ...portfolios.map((p) => ({ key: `portfolio:${p.id}`, label: p.name, count: p.count, extra: "alert portfolio, not imported" })),
    ...daily.map((d) => ({ key: `daily:${d.id}`, label: d.name, count: null, extra: "Daily Ranks list" })),
  ];
  const nameOf = (key: string): string =>
    key === DEFAULT_DIRECTION_GROUP ? DEFAULT_LABEL : key === "workbook" ? "Whole workbook" : more.find((m) => m.key === key)?.label ?? (key.startsWith("portfolio:") ? listNames.get(key.slice(10)) : undefined) ?? resolveUniverse(key, baskets, book, ready).label;
  return (
    <UniversePicker
      activeKey={value}
      activeLabel={label}
      activeCount={count}
      baskets={baskets}
      bookCounts={counts}
      top={[{ key: DEFAULT_DIRECTION_GROUP, label: DEFAULT_LABEL, count: value === DEFAULT_DIRECTION_GROUP ? count : null }, { key: "workbook", label: "Whole workbook", count: workbook || null }]}
      afterSaved={more.length ? { heading: "Portfolios not imported, and Daily Ranks lists", rows: more } : undefined}
      footer={() => <p className="px-3 py-2 text-[11px] text-muted-foreground">Up to {MAX_DIR_NAMES} names. A group is kept up to date for two weeks after you last open it.</p>}
      onPick={(key) => onPick(key, nameOf(key))}
      testId="direction-group"
      searchPlaceholder="Search baskets and tags…"
      triggerClassName="h-8 text-sm max-w-[260px]"
    />
  );
}
