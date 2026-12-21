// Direction Ranks › one stock, or one pair: its three charts side by side, what each part of the
// score says, and how the score has moved. Worked out in the browser with the job's own code and
// the same finished bars, so the scores are the list's.
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { Line, LineChart, ReferenceLine, XAxis, YAxis } from "recharts";
import { Button } from "@/stock-alerts/components/ui/button";
import { ChartContainer, ChartTooltip, type ChartConfig } from "@/stock-alerts/components/ui/chart";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/stock-alerts/components/ui/sheet";
import { ReadingBadge } from "@/components/dailyRanks/parts";
import { smaSeries } from "@/lib/engine/charts";
import { buildDirPanel, dayOfKey, directionOf, DIRECTION_PARTS, DIR_TFS, DIR_TF_LABEL, groupBar, ratioTo, seriesTo, type DirectionLists, type DirectionReading, type DirTf } from "@/lib/directionRank";
import { hourlyEnd, loadDirectionPrices } from "@/lib/directionLoad";
import { navigateToPairs } from "@/lib/navigateToPairs";
import { isPhoneApp } from "@/lib/phoneApp";
import { formatCalendarDay, formatMoment, type TimeView } from "@/lib/timeFormat";
import { useTimeView } from "@/lib/timeZone";
import { cn } from "@/lib/utils";
import { ChartLink } from "@/stock-alerts/viz/chart-link";
import { CreateAlertButton } from "@/stock-alerts/viz/create-alert";
import { toAlertTicker } from "@/stock-alerts/viz/symbols";
import { SERIES_VARS } from "@/stock-alerts/viz/signals/signal-bits";
import { isUsListedSymbol } from "@shared/usMarketCalendar";
import { points } from "./direction-bits";

const BARS = 120, HISTORY = 60;

interface Point { label: string; price: number; a20: number | null; a50: number | null; score: number | null }
interface ChartData { tf: DirTf; now: DirectionReading | null; points: Point[] }

async function loadCharts(symbol: string, bars: DirectionLists["bars"], tv: TimeView): Promise<ChartData[]> {
  const legs = symbol.split("/");
  // Cut at the list's own bars: a candle that has finished since isn't in its scores either.
  const prices = await loadDirectionPrices(legs, { hourlyDays: 130, through: bars.daily!, now: bars.hourly ? Date.parse(bars.hourly) : Date.now() });
  const missing = legs.filter((t) => !prices.has(t));
  if (missing.length) throw new Error(`No prices for ${missing.join(" or ")}`);
  return DIR_TFS.map((tf) => {
    const none: ChartData = { tf, now: null, points: [] };
    const of = new Map(legs.flatMap((t) => { const c = prices.get(t)![tf]; return c ? [[t, c] as const] : []; }));
    if (of.size < legs.length) return none;
    const panel = buildDirPanel(tf, legs, of), end = groupBar(panel);
    if (end < 0) return none;
    const x = legs.length === 2 ? ratioTo(panel, 0, 1, end) : seriesTo(panel, 0, end);
    if (!x) return none;
    // The bars the series holds, newest last: the ones every leg has.
    const keys: number[] = [];
    for (let i = end; i >= 0 && keys.length < x.length; i--) if (panel.ln.every((s) => Number.isFinite(s[i]))) keys.unshift(panel.keys[i]);
    const p = Float64Array.from(x, Math.exp);
    // The 20- and 50-bar averages drawn with the price: the engine's.
    const a20 = smaSeries(Array.from(p), 20), a50 = smaSeries(Array.from(p), 50);
    const weekly = prices.get(legs[0])!.weekly, weekDay = new Map(tf === "weekly" && weekly ? Array.from(weekly.keys, (k, i) => [k, weekly.dates[i]] as const) : []);
    const hours = prices.get(legs[0])!.hourly, start = new Map(tf === "hourly" && hours ? hours.keys.map((k, i) => [k, hours.times[i]] as const) : []);
    const label = (k: number) => (tf === "hourly" ? formatMoment(hourlyEnd(start.get(k) ?? k * 3600, isUsListedSymbol(legs[0])), tv) : formatCalendarDay(tf === "daily" ? dayOfKey(k) : weekDay.get(k) ?? ""));
    const from = Math.max(0, p.length - BARS);
    return {
      tf, now: directionOf(x),
      points: Array.from(p.subarray(from), (price, j) => {
        const i = from + j;
        return { label: label(keys[i]), price, a20: a20[i] ?? null, a50: a50[i] ?? null, score: i >= p.length - HISTORY ? directionOf(x.subarray(0, i + 1))?.score ?? null : null };
      }),
    };
  });
}

const CONFIG = { price: { label: "Price", color: "hsl(var(--foreground))" }, a20: { label: "20-bar average", color: "var(--sig-1)" }, a50: { label: "50-bar average", color: "var(--sig-2)" } } satisfies ChartConfig;
const LINES = ["price", "a20", "a50"] as const;
const SCORE = { score: { label: "Score", color: "var(--sig-1)" } } satisfies ChartConfig;
const money = (v: number) => (v >= 1000 ? Math.round(v).toLocaleString("en-US") : v >= 10 ? v.toFixed(2) : v.toFixed(3));

function Tip({ active, payload, kind, pair }: { active?: boolean; payload?: { payload?: Point }[]; kind: "price" | "score"; pair?: boolean }) {
  const p = active ? payload?.[0]?.payload : undefined;
  if (!p) return null;
  return (
    <div className="rounded-md border bg-background px-3 py-2 text-xs shadow-md">
      <div className="mb-1 font-medium">{p.label}</div>
      {kind === "score" ? <div className="tabular-nums">Score {points(p.score)}</div> : LINES.map((k) => p[k] != null && (
        <div key={k} className="flex items-center gap-2">
          <span className="inline-block h-0.5 w-3 rounded" style={{ background: CONFIG[k].color }} aria-hidden />
          <span className="text-muted-foreground">{k === "price" && pair ? "Ratio" : CONFIG[k].label}</span>
          <span className="ml-auto pl-3 tabular-nums">{money(p[k]!)}</span>
        </div>
      ))}
    </div>
  );
}

function Parts({ now }: { now: DirectionReading }) {
  return (
    <dl className="space-y-1 text-xs">
      {DIRECTION_PARTS.map((p, i) => {
        const v = now.parts[i], w = Math.min(50, Math.abs(v) / 2);
        return (
          <div key={p.key} className="grid grid-cols-[6.5rem_1fr_2rem] items-center gap-2" title={p.hint}>
            <dt className="text-muted-foreground">{p.label}</dt>
            <dd className="relative h-2 rounded-sm bg-muted" aria-hidden>
              <span className="absolute inset-y-0 left-1/2 w-px bg-border" />
              <span className={cn("absolute inset-y-0", v >= 0 ? "left-1/2 rounded-r-sm bg-emerald-600/80" : "right-1/2 rounded-l-sm bg-red-600/80")} style={{ width: `${w}%` }} />
            </dd>
            <dd className="text-right tabular-nums">{points(v)}</dd>
          </div>
        );
      })}
    </dl>
  );
}

function OneChart({ d, listed, pair }: { d: ChartData; listed: number | null; pair: boolean }) {
  const score = listed ?? d.now?.score ?? null;
  return (
    <section className="min-w-0 space-y-3 rounded-lg border bg-card p-3" data-testid="direction-chart" data-tf={d.tf} data-score={d.now ? Math.round(d.now.score) : ""}>
      <h3 className="flex items-baseline gap-2 text-sm font-semibold">
        {DIR_TF_LABEL[d.tf]}
        <ReadingBadge value={score} className="text-sm" />
        <span className="ml-auto font-normal tabular-nums text-muted-foreground">{points(score)}</span>
      </h3>
      {!d.now || d.points.length < 2 ? (
        <p className="py-10 text-center text-sm text-muted-foreground">Too little history to read this chart.</p>
      ) : (
        <>
          <ChartContainer config={CONFIG} className="aspect-auto h-[170px] w-full" data-testid="direction-price-chart">
            <LineChart data={d.points} margin={{ top: 6, right: 4, bottom: 0, left: 0 }}>
              <XAxis dataKey="label" hide />
              <YAxis domain={["auto", "auto"]} width={48} tick={{ fontSize: 10 }} tickLine={false} axisLine={false} tickFormatter={money} />
              <ChartTooltip content={<Tip kind="price" pair={pair} />} />
              {LINES.map((k) => <Line key={k} dataKey={k} type="linear" stroke={CONFIG[k].color} strokeWidth={k === "price" ? 1.5 : 2} dot={false} activeDot={{ r: 3 }} isAnimationActive={false} />)}
            </LineChart>
          </ChartContainer>
          <p className="flex justify-between gap-2 text-[11px] text-muted-foreground"><span>{d.points[0].label}</span><span className="text-right">{d.points[d.points.length - 1].label}</span></p>
          <Parts now={d.now} />
          <div>
            <p className="text-xs text-muted-foreground">Score over the last {HISTORY} bars</p>
            <ChartContainer config={SCORE} className="aspect-auto h-[80px] w-full">
              <LineChart data={d.points.filter((p) => p.score != null)} margin={{ top: 6, right: 4, bottom: 6, left: 0 }}>
                <XAxis dataKey="label" hide />
                <YAxis domain={[-100, 100]} ticks={[-100, 0, 100]} interval={0} width={48} tick={{ fontSize: 10 }} tickLine={false} axisLine={false} tickFormatter={(v: number) => points(v)} />
                <ReferenceLine y={0} stroke="hsl(var(--muted-foreground))" strokeOpacity={0.5} />
                <ChartTooltip content={<Tip kind="score" />} />
                <Line dataKey="score" type="linear" stroke="var(--sig-1)" strokeWidth={2} dot={false} activeDot={{ r: 3 }} isAnimationActive={false} />
              </LineChart>
            </ChartContainer>
          </div>
        </>
      )}
    </section>
  );
}

export function DirectionSheet({ symbol, lists, labels, kinds, scores, onClose, onPairs }: {
  /** "WELL" or "WELL/BXP"; null = closed. */
  symbol: string | null;
  lists: DirectionLists;
  labels: Record<string, string>;
  kinds: Record<string, string>;
  /** The list's own scores for it: 1H, 1D, 1W. */
  scores: (symbol: string) => (number | null)[];
  onClose: () => void;
  /** Every pair with this stock in it. */
  onPairs: (t: string) => void;
}) {
  const tv = useTimeView(), pair = !!symbol?.includes("/"), [a, b] = (symbol ?? "").split("/");
  const q = useQuery({
    queryKey: ["direction", "charts", symbol, lists.bars, tv.zone, tv.clock],
    queryFn: () => loadCharts(symbol!, lists.bars, tv),
    enabled: !!symbol && !!lists.bars.daily, staleTime: 10 * 60_000, retry: 1,
  });
  const own = symbol ? scores(symbol) : [];
  return (
    <Sheet open={!!symbol} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className={cn("w-full overflow-y-auto sm:max-w-5xl", SERIES_VARS)} data-testid="direction-sheet">
        <SheetHeader>
          <SheetTitle>{pair ? <>{a} over {b}</> : <>{symbol} <span className="font-normal text-muted-foreground">{labels[a] !== a && labels[a]}</span></>}</SheetTitle>
          <SheetDescription>
            {pair ? `One share of ${a} priced in ${b}: up means ${a} is pulling ahead, whatever the market does.` : kinds[a] || "Which way each of its charts is pointing."}
          </SheetDescription>
        </SheetHeader>
        {symbol && (
          <div className="mt-4 space-y-4">
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <ul className="flex flex-wrap gap-x-4" aria-label="Legend">
                {LINES.map((k) => (
                  <li key={k} className="flex items-center gap-1.5">
                    <span className="inline-block h-0.5 w-4 rounded" style={{ background: CONFIG[k].color }} aria-hidden />
                    <span className="text-muted-foreground">{k === "price" && pair ? "Ratio" : CONFIG[k].label}</span>
                  </li>
                ))}
              </ul>
              <span className="ml-auto flex items-center gap-3">
                {!pair && <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => onPairs(a)} data-testid="direction-its-pairs">Its pairs</Button>}
                {pair && !isPhoneApp && <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => navigateToPairs(a, b)}>Open in Pairs</Button>}
                <ChartLink ticker={toAlertTicker(a)} ticker2={pair ? toAlertTicker(b) : undefined} timeframe="daily" source="Direction Ranks" />
                <CreateAlertButton prefill={{ symbol, timeframe: "1d", from: "Direction Ranks" }} />
              </span>
            </div>
            {q.error ? (
              <p className="rounded-lg border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">{(q.error as Error).message}</p>
            ) : !q.data ? (
              <p className="py-10 text-center text-sm text-muted-foreground">Loading its prices…</p>
            ) : (
              <div className="grid gap-3 md:grid-cols-3">{q.data.map((d, k) => <OneChart key={d.tf} d={d} listed={own[k] ?? null} pair={pair} />)}</div>
            )}
            <p className="text-[11px] text-muted-foreground">
              Momentum and the averages count for twice as much as the other two parts. Each looks back the same number of bars on every chart, so 1H covers days, 1D weeks and 1W most of a year.
            </p>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
