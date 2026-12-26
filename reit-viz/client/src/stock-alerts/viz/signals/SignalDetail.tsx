// One signal's record: what the stock did afterwards beside its group, how spread
// out the results were, where it worked, and every time it fired.
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { Download, PencilIcon } from "lucide-react";
import Link from "@/stock-alerts/lib/nav";
import { Button } from "@/stock-alerts/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/stock-alerts/components/ui/sheet";
import { ToggleGroup, ToggleGroupItem } from "@/stock-alerts/components/ui/toggle-group";
import { ChartLink } from "@/stock-alerts/viz/chart-link";
import { cn } from "@/lib/utils";
import { formatCalendarDay, formatMoment } from "@/lib/timeFormat";
import { useTimeView } from "@/lib/timeZone";
import { TF_SHORT } from "@shared/signalNames";
import { MAIN_HORIZONS, verdictHorizon } from "@shared/signalStats";
import { getSignalDetail, type BreakdownRow, type HorizonStats, type SignalDetail, type SignalQuery, type SignalTrigger, type TrendSplit } from "./signal-actions";
import { csvPct, downloadCsv, EdgeCell, reading, ReadPicker, SERIES_VARS, share, signed, SIGNALS_KEY, SOURCE_NAME, tone, VerdictBadge, verdictReason } from "./signal-bits";
import { PathChart, SpreadChart } from "./SignalCharts";
import { breakdownEnough, NAME_BREAKDOWN_MIN } from "./signalViews";

export function HorizonPicker({ value, onChange }: { value: number; onChange: (days: number) => void }) {
  return (
    <span className="inline-flex items-center gap-2 text-xs">
      <span className="text-muted-foreground">Trading days later</span>
      <ToggleGroup type="single" variant="outline" value={String(value)} onValueChange={(v) => v && onChange(Number(v))} aria-label="Trading days later">
        {MAIN_HORIZONS.map((d) => <ToggleGroupItem key={d} value={String(d)} className="h-7 px-2 text-xs">{d}</ToggleGroupItem>)}
      </ToggleGroup>
    </span>
  );
}

export function SignalDetailSheet({ id, query, onClose }: { id: string | null; query: SignalQuery; onClose: () => void }) {
  const [picked, setPicked] = React.useState<number | null>(null);
  React.useEffect(() => setPicked(null), [id]);
  const horizon = picked ?? verdictHorizon((id ?? "").split("|")[0]);
  const q = useQuery({
    queryKey: [...SIGNALS_KEY, "detail", id, query, horizon],
    // A link may name a retired signal, so always look among those too.
    queryFn: () => getSignalDetail(id!, { ...query, retired: true }, horizon),
    enabled: !!id,
    staleTime: 60_000,
    placeholderData: (prev, old) => (old?.queryKey[2] === id ? prev : undefined),
  });
  return (
    <Sheet open={!!id} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className={cn("w-full overflow-y-auto sm:max-w-4xl", SERIES_VARS)} data-testid="signal-detail">
        <SheetHeader>
          <SheetTitle>{q.data?.signal.label ?? "Signal"}</SheetTitle>
          <SheetDescription>
            {query.source === "live" ? "What your alerts on it did." : "This signal run back over past prices, on the names that have it now."}
          </SheetDescription>
        </SheetHeader>
        <div className="mt-4">
          {q.error ? (
            <p className="rounded-lg border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">{(q.error as Error).message}</p>
          ) : !q.data ? (
            <p className="text-sm text-muted-foreground">Loading its record…</p>
          ) : (
            <Body d={q.data} source={query.source} horizon={horizon} onHorizon={setPicked} dim={q.isPlaceholderData} />
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

function Body({ d, source, horizon, onHorizon, dim }: { d: SignalDetail; source: SignalQuery["source"]; horizon: number; onHorizon: (d: number) => void; dim: boolean }) {
  const s = d.signal;
  return (
    <div className={cn("space-y-6", dim && "opacity-60")}>
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-3">
          <VerdictBadge v={s} read={s.read} />
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">Read as <ReadPicker signal={s} /></span>
          {s.sampleAlertId && s.alerts === 1 ? (
            <Button variant="outline" size="sm" className="h-7 text-xs" asChild>
              <Link href={`/alerts/${s.sampleAlertId}/edit`}><PencilIcon className="mr-1 size-3" aria-hidden />Edit the alert</Link>
            </Button>
          ) : (
            <span className="text-xs text-muted-foreground">{s.retired ? "No alert watches for this now." : `${s.alerts} alerts watch for this.`}</span>
          )}
        </div>
        <p className="text-sm">{verdictReason(s, s.read)}</p>
        <p className="break-words font-mono text-[11px] text-muted-foreground">{s.condition}</p>
        {s.replayProblem && <p className="text-xs text-muted-foreground">No replay: {s.replayProblem}</p>}
      </div>

      <section className="space-y-2">
        <h3 className="text-sm font-semibold">Your alerts beside the replay</h3>
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm" data-testid="signal-records">
            <thead className="border-b bg-muted/40 text-xs">
              <tr>
                <th className="px-3 py-2 text-left font-medium">In its favour</th>
                {d.live.map((h) => <th key={h.days} className="px-3 py-2 text-right font-medium">{h.days}d</th>)}
              </tr>
            </thead>
            <tbody className="[&_td]:px-3 [&_td]:py-1.5">
              {([["Your alerts", d.live], ["Replay", d.replay]] as [string, HorizonStats[]][]).map(([label, stats]) => (
                <React.Fragment key={label}>
                  <tr>
                    <td className="font-medium">{label}</td>
                    {stats.map((h) => <EdgeCell key={h.days} h={h} />)}
                  </tr>
                  <tr className="border-b text-[11px] text-muted-foreground last:border-0">
                    <td>fires · right</td>
                    {stats.map((h) => <td key={h.days} className="whitespace-nowrap text-right tabular-nums">{h.nEdge ? `${h.nEdge.toLocaleString("en-US")} · ${share(h.beat)}` : "—"}</td>)}
                  </tr>
                </React.Fragment>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <PathChart d={d} source={source} />
        <SpreadChart d={d} />
      </div>

      {d.byTrend.length > 0 && <TrendSplits d={d} source={source} />}

      <section className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">Where it worked</h3>
          <HorizonPicker value={horizon} onChange={onHorizon} />
        </div>
        <Breakdown title="Year" rows={d.byYear} />
        <Breakdown title="Property type" rows={d.byType} min={NAME_BREAKDOWN_MIN} />
        <Breakdown title="Name" rows={d.byStock} min={NAME_BREAKDOWN_MIN} ends />
      </section>

      <Triggers d={d} source={source} />
    </div>
  );
}

const TREND = { up: "▲ up", flat: "flat", down: "▼ down" } as const;

/** "1D RSI under 30 while 1W was up": the same signal, split by the direction of a slower chart. */
function TrendSplits({ d, source }: { d: SignalDetail; source: SignalQuery["source"] }) {
  const s = d.signal, pair = d.byStock.length > 0 && d.byStock.every((r) => r.label.includes("/"));
  return (
    <section className="space-y-2" data-testid="signal-trends">
      <h3 className="text-sm font-semibold">Which way the {pair ? "pair" : "stock"} was pointing when it fired</h3>
      {d.byTrend.map((t: TrendSplit) => (
        <div key={t.chart} className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm" data-testid={`signal-trend-${t.chart}`}>
            <thead className="whitespace-nowrap border-b bg-muted/40 text-xs">
              <tr>
                <th className="px-3 py-1.5 text-left font-medium">While {TF_SHORT[t.chart]} was</th>
                <th className="px-3 py-1.5 text-left font-medium">Verdict</th>
                <th className="px-3 py-1.5 text-right font-medium">Fired</th>
                {t.rows[0].stats.map((h) => <th key={h.days} className="px-3 py-1.5 text-right font-medium">{h.days}d</th>)}
              </tr>
            </thead>
            <tbody className="[&_td]:px-3 [&_td]:py-1">
              {t.rows.map((r) => (
                <tr key={r.trend} className="border-b last:border-0" data-trend={r.trend}>
                  <td className="whitespace-nowrap">{TREND[r.trend]}</td>
                  <td><VerdictBadge v={r} read={s.read} /></td>
                  <td className="text-right tabular-nums">{r.fires.toLocaleString("en-US")}</td>
                  {r.stats.map((h) => <EdgeCell key={h.days} h={h} plain={s.read === "watch"} />)}
                </tr>
              ))}
            </tbody>
          </table>
          {t.unknown > 0 && <p className="border-t px-3 py-1.5 text-xs text-muted-foreground">{t.unknown.toLocaleString("en-US")} more fired too early to read a direction, or have no prices.</p>}
        </div>
      ))}
      <p className="text-[11px] text-muted-foreground">
        The direction is Direction Ranks&apos; own, from the closes known at the time: up from +20, down from −20. {s.read === "watch" ? "Plain returns" : "In its favour"}, on {SOURCE_NAME[source]}. Each part is
        judged by the same rules as the whole signal. In a test with directions borrowed from other stocks, 1 part in 16 passed by luck, so take a single pass as a lead, not a finding.
      </p>
    </section>
  );
}

/** `min`: rows with fewer fires are left out, and counted. `ends`: only the five best and five worst until opened. */
function Breakdown({ title, rows, min = 1, ends }: { title: string; rows: BreakdownRow[]; min?: number; ends?: boolean }) {
  const [all, setAll] = React.useState(false);
  const [thin, setThin] = React.useState(false);
  const enough = breakdownEnough(rows, min);
  const usable = thin ? rows : enough;
  const left = rows.length - enough.length;
  const cut = ends && !all && usable.length > 12;
  const shown: (BreakdownRow | null)[] = cut ? [...usable.slice(0, 5), null, ...usable.slice(-5)] : usable;
  return (
    <div className="overflow-x-auto rounded-lg border">
      <table className="w-full text-sm">
        <thead className="whitespace-nowrap border-b bg-muted/40 text-xs">
          <tr>
            <th className="px-3 py-1.5 text-left font-medium">{title}</th>
            <th className="px-3 py-1.5 text-right font-medium">Fires</th>
            <th className="px-3 py-1.5 text-right font-medium">In favour</th>
            <th className="px-3 py-1.5 text-right font-medium">Right</th>
            <th className="px-3 py-1.5 text-right font-medium">Plain return</th>
          </tr>
        </thead>
        <tbody className="[&_td]:px-3 [&_td]:py-1">
          {shown.map((r) =>
            r ? (
              <tr key={r.key} className="border-b last:border-0">
                <td>{r.label}</td>
                <td className="text-right tabular-nums">{r.stats.n.toLocaleString("en-US")}</td>
                <EdgeCell h={r.stats} />
                <td className="text-right tabular-nums">{share(r.stats.beat)}</td>
                <td className={cn("text-right tabular-nums", tone(r.stats.ret))}>{signed(r.stats.ret)}</td>
              </tr>
            ) : (
              <tr key="more" className="border-b">
                <td colSpan={5} className="text-center text-xs">
                  <button type="button" className="text-muted-foreground underline" onClick={() => setAll(true)}>{usable.length - 10} more in between</button>
                </td>
              </tr>
            ),
          )}
          {rows.length === 0 && (
            <tr>
              <td colSpan={5} className="text-xs text-muted-foreground">No results yet.</td>
            </tr>
          )}
          {left > 0 && (
            <tr>
              <td colSpan={5} className="text-xs text-muted-foreground">
                <button type="button" className="underline" onClick={() => setThin(!thin)}>
                  {thin ? `Hide the ${left} with under ${min} fires` : `${left} with under ${min} fires left out`}
                </button>
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

const isoMoment = (t: SignalTrigger) => (t.firedAtMs ? new Date(t.firedAtMs).toISOString() : null);

function Triggers({ d, source }: { d: SignalDetail; source: SignalQuery["source"] }) {
  const tv = useTimeView();
  const [shown, setShown] = React.useState(25);
  const measured = d.triggers.some((t) => t.reading != null);
  const csv = () =>
    downloadCsv(
      `signal-${d.signal.label.replace(/[^A-Za-z0-9]+/g, "-")}-${source}.csv`,
      ["day", "fired_at_utc", "symbol", "name", "reading", "return_5d_pct", "beyond_group_5d_pct", "return_20d_pct", "beyond_group_20d_pct", "return_since_pct", "beyond_group_since_pct"],
      d.triggers.map((t) => [t.day, isoMoment(t), t.symbol, t.name, t.reading, csvPct(t.ret5), csvPct(t.excess5), csvPct(t.ret20), csvPct(t.excess20), csvPct(t.since), csvPct(t.excessSince)]),
    );
  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold">
          {d.totalTriggers > d.triggers.length ? `The last ${d.triggers.length} of ${d.totalTriggers.toLocaleString("en-US")} times it fired` : `Every time it fired (${d.totalTriggers.toLocaleString("en-US")})`}
        </h3>
        <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={csv}>
          <Download className="mr-1 size-3.5" aria-hidden />
          CSV
        </Button>
      </div>
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-sm" data-testid="signal-triggers">
          <thead className="whitespace-nowrap border-b bg-muted/40 text-xs [&_th]:px-3 [&_th]:py-1.5 [&_th]:font-medium">
            <tr>
              <th className="text-left">Fired</th>
              <th className="text-left">Name</th>
              {measured && <th className="text-right">Measured</th>}
              <th className="text-right">5d</th>
              <th className="text-right">vs group</th>
              <th className="text-right">20d</th>
              <th className="text-right">vs group</th>
              <th className="text-right">Since</th>
              <th className="text-right">vs group</th>
              <th aria-label="Chart" />
            </tr>
          </thead>
          <tbody className="[&_td]:px-3 [&_td]:py-1">
            {d.triggers.slice(0, shown).map((t, i) => {
              const [a, b] = t.symbol.split("/");
              return (
                <tr key={i} className="border-b last:border-0 hover:bg-muted/40">
                  <td className="whitespace-nowrap text-xs">{t.firedAtMs ? formatMoment(t.firedAtMs, tv) : formatCalendarDay(t.day)}</td>
                  <td title={t.name}><span className="font-mono font-medium">{t.symbol}</span></td>
                  {measured && <td className="text-right tabular-nums">{reading(t.reading)}</td>}
                  {([[t.ret5, t.excess5], [t.ret20, t.excess20], [t.since, t.excessSince]] as const).map(([own, beyond], j) => (
                    <React.Fragment key={j}>
                      <td className="text-right tabular-nums text-muted-foreground">{signed(own)}</td>
                      <td className={cn("text-right tabular-nums", tone(beyond))}>{signed(beyond)}</td>
                    </React.Fragment>
                  ))}
                  <td className="text-right">
                    <ChartLink ticker={a} ticker2={b} timeframe={d.signal.timeframe} conditions={[d.signal.condition]} triggeredAt={isoMoment(t) ?? t.day} source="Signal Performance" />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {d.triggers.length === 0 && <p className="p-4 text-sm text-muted-foreground">It hasn&apos;t fired in {SOURCE_NAME[source]} over this period.</p>}
      </div>
      {d.triggers.length > shown && (
        <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => setShown(shown + 100)}>Show more</Button>
      )}
      <p className="text-[11px] text-muted-foreground">&quot;vs group&quot; here is the plain difference: plus means the stock did better than its group. Its usual lead isn&apos;t taken off.</p>
    </section>
  );
}
