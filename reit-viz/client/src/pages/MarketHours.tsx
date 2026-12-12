// Market Hours: when each stock market's pre-market, open, close and post-market fall in
// the app's time zone (lib/timeZone), for any date. All timetable and DST logic is in
// shared/marketHours.ts; this page only renders it.
import { useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Clock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { API_BASE } from "@/lib/queryClient";
import { usePersistedState } from "@/lib/persistedState";
import { formatHourMark, formatWallClock, wallClockText, zoneCity, zoneLabel, type Clock as ClockStyle } from "@/lib/timeFormat";
import { useTimeView } from "@/lib/timeZone";
import { useTableSort, SortHeader } from "@/lib/useTableSort";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { Hinted } from "@/components/Hinted";
import { getHint } from "@/lib/hints/types";
import "@/lib/hints/marketHours"; // registers the page's control hints
import {
  EXCHANGES, addDays, buildHolidayMap, dateInZone, dayDelta, dayPlan, liveTradingDate, offsetLabel,
  statusAt, summarise, timeInZone, tzOffsetMin, upcomingChanges, usClockGaps, zonedToUtc,
  type DayPlan, type DaySummary, type ExchangeDef, type HolidayMap, type LiveStatus, type SessionKind, type Span,
} from "@shared/marketHours";

interface Row {
  ex: ExchangeDef;
  plan: DayPlan;
  sum: DaySummary;
  live: LiveStatus | null;
  status: string;
  offsetMin: number;
}

const LIVE_LABEL: Record<string, string> = {
  open: "Open", pre: "Pre-market", auction: "Auction", lunch: "Lunch", post: "Post-market", overnight: "Overnight", closed: "Closed",
};
const DAY_LABEL: Record<string, string> = { trading: "Trading", early: "Early close", holiday: "Holiday", weekend: "Weekend" };
const STATUS_TONE: Record<string, string> = {
  Open: "bg-emerald-500/15 text-emerald-800 dark:text-emerald-400", Trading: "bg-emerald-500/15 text-emerald-800 dark:text-emerald-400",
  "Pre-market": "bg-sky-500/15 text-sky-800 dark:text-sky-400", "Post-market": "bg-violet-500/15 text-violet-400",
  Auction: "bg-amber-500/15 text-amber-800 dark:text-amber-400", "Early close": "bg-amber-500/15 text-amber-800 dark:text-amber-400",
  Overnight: "bg-indigo-500/15 text-indigo-400", Holiday: "bg-red-500/15 text-red-400",
};
const KIND_BAR: Record<SessionKind, string> = {
  core: "bg-emerald-500", pre: "bg-sky-500/70", openAuction: "bg-amber-500", closeAuction: "bg-amber-500",
  lunch: "bg-muted-foreground/30", post: "bg-violet-500/70", overnight: "bg-indigo-500/50",
};
const LEGEND: Array<[string, string]> = [
  [KIND_BAR.core, "Continuous trading"], [KIND_BAR.pre, "Pre-market"], [KIND_BAR.openAuction, "Auction"],
  [KIND_BAR.lunch, "Lunch"], [KIND_BAR.post, "Post-market"], [KIND_BAR.overnight, "Overnight"],
];
const HOUR = 3_600_000;

const niceDate = (d: string) =>
  new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

function countdown(ms: number): string {
  const m = Math.max(0, Math.round(ms / 60_000));
  const d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${m % 60}m` : `${m}m`;
}

function HomeClock({ tz, clock }: { tz: string; clock: ClockStyle }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const secs = String(new Date(now).getUTCSeconds()).padStart(2, "0");
  return (
    <span className="font-mono text-sm tabular-nums" data-testid="mh-clock">
      {formatWallClock(timeInZone(now, tz), clock, secs)} <span className="text-muted-foreground">{zoneLabel(tz, now)}</span>
    </span>
  );
}

export default function MarketHours() {
  const { zone: home, clock } = useTimeView();
  const city = zoneCity(home);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);

  // null = live view, which follows the clock past midnight.
  const [picked, setPicked] = useState<string | null>(null);
  const [localView, setLocalView] = usePersistedState("reit-viz:market-hours:local-view", false);
  const today = dateInZone(now, home);
  const date = picked ?? today;
  const live = picked === null || picked === today;

  const [holidays, setHolidays] = useState<HolidayMap>(() => buildHolidayMap({}));
  const [holidayFeed, setHolidayFeed] = useState<"loading" | "ok" | "failed">("loading");
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(`${API_BASE}/api/market-holidays`);
        const ok = res.ok && (res.headers.get("content-type") || "").includes("application/json");
        const data = ok ? await res.json() : null;
        if (cancelled) return;
        if (data?.exchanges) setHolidays(data.exchanges);
        setHolidayFeed(data?.exchanges && data.fetchedAt ? "ok" : "failed");
      } catch {
        if (!cancelled) setHolidayFeed("failed");
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const rows = useMemo<Row[]>(() => EXCHANGES.map((ex) => {
    // Live view shows each market's own current or next trading day, so a Monday ASX session
    // is already visible on Sunday night in London. Any other date is that date everywhere.
    const plan = dayPlan(ex, live ? liveTradingDate(ex, now) : date, holidays);
    const liveStatus = live ? statusAt(ex, now, holidays) : null;
    const noon = zonedToUtc(plan.date, "12:00", ex.tz);
    return {
      ex, plan, sum: summarise(plan), live: liveStatus,
      status: liveStatus ? LIVE_LABEL[liveStatus.state] : DAY_LABEL[plan.state],
      offsetMin: tzOffsetMin(ex.tz, noon) - tzOffsetMin(home, noon),
    };
  }), [date, live, now, holidays, home]);

  const columns = useMemo<FilterColumn<Row>[]>(() => [
    { key: "exchange", type: "text", label: "Exchange", get: (r) => r.ex.name },
    { key: "region", type: "cat", label: "Region", get: (r) => r.ex.region },
    { key: "status", type: "cat", label: "Status", get: (r) => r.status },
  ], []);
  const cf = useColumnFilters<Row>(columns, { persistKey: "market-hours" });
  const sort = useTableSort<Row>("open", "asc", "asc", "market-hours");
  const shown = sort.apply(cf.apply(rows), (r, key) => {
    switch (key) {
      case "exchange": return r.ex.name;
      case "region": return r.ex.region;
      case "status": return r.status;
      case "offset": return r.offsetMin;
      case "pre": return r.sum.pre?.startUtc;
      case "open": return r.sum.open;
      case "lunch": return r.sum.lunch?.startUtc;
      case "close": return r.sum.close;
      case "post": return r.sum.post?.startUtc;
      case "overnight": return r.sum.overnight?.startUtc;
      case "next": return r.live?.next?.atUtc;
      default: return null;
    }
  });

  const changes = useMemo(() => upcomingChanges(now, now + 366 * 24 * HOUR, home), [today, home]); // eslint-disable-line react-hooks/exhaustive-deps
  const gaps = useMemo(() => usClockGaps(now, now + 366 * 24 * HOUR, home), [today, home]); // eslint-disable-line react-hooks/exhaustive-deps

  const zoneFor = (r: Row) => (localView ? r.ex.tz : home);
  const time = (r: Row, ms: number | null | undefined) => {
    if (ms == null) return <span className="text-muted-foreground dark:text-muted-foreground/85">—</span>;
    const tz = zoneFor(r);
    const delta = dayDelta(ms, date, tz);
    return (
      <span className="whitespace-nowrap">
        {formatWallClock(timeInZone(ms, tz), clock)}
        {delta !== 0 && <sup className="ml-0.5 text-[9px] text-amber-400" title={`Falls on ${niceDate(dateInZone(ms, tz))}`}>{delta > 0 ? `+${delta}` : `−${-delta}`}d</sup>}
      </span>
    );
  };
  const spanCell = (r: Row, x: Span | null) => {
    if (!x) return <span className="text-muted-foreground dark:text-muted-foreground/85">—</span>;
    return (
      <span className="inline-flex items-center gap-1.5">
        <span>{time(r, x.startUtc)}–{time(r, x.endUtc)}</span>
        <span className={`text-[9px] uppercase tracking-wide ${x.tradable ? "text-emerald-400 dark:text-emerald-400/80" : "text-muted-foreground dark:text-muted-foreground/85"}`}>{x.tradable ? "Trading" : "Auction"}</span>
      </span>
    );
  };

  // A day can be 23 or 25 hours long, so the axis uses real elapsed time.
  const dayStart = zonedToUtc(date, "00:00", home);
  const dayEnd = zonedToUtc(addDays(date, 1), "00:00", home);
  const dayLen = dayEnd - dayStart;
  const pct = (ms: number) => ((ms - dayStart) / dayLen) * 100;
  const ticks: number[] = [];
  for (let t = dayStart; t < dayEnd; t += 3 * HOUR) ticks.push(t);
  const timeline = useMemo(() => EXCHANGES.map((ex) => ({
    ex,
    blocks: [-1, 0, 1].flatMap((i) => dayPlan(ex, addDays(date, i), holidays).sessions)
      .filter((x) => x.endUtc > dayStart && x.startUtc < dayEnd),
  })), [date, holidays, dayStart, dayEnd]);

  const unconfirmedCount = rows.filter((r) => r.plan.unconfirmed).length;

  return (
    <div className="h-full overflow-y-auto p-4 space-y-4" data-testid="mh-page">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="flex items-center gap-2 text-sm font-semibold"><Clock className="w-4 h-4" /> Market Hours</h1>
        <HomeClock tz={home} clock={clock} />
        <div className="flex items-center gap-1 ml-auto">
          <Hinted id="mh-prev"><Button variant="outline" size="sm" className="h-7 w-7 p-0" onClick={() => setPicked(addDays(date, -1))} data-testid="mh-prev"><ChevronLeft className="w-3.5 h-3.5" /></Button></Hinted>
          <Hinted id="mh-date">
            <input
              type="date" value={date} data-testid="mh-date"
              onChange={(e) => { if (/^\d{4}-\d{2}-\d{2}$/.test(e.target.value)) setPicked(e.target.value); }}
              className="h-7 rounded border border-border bg-background px-2 text-xs"
            />
          </Hinted>
          <Hinted id="mh-next"><Button variant="outline" size="sm" className="h-7 w-7 p-0" onClick={() => setPicked(addDays(date, 1))} data-testid="mh-next"><ChevronRight className="w-3.5 h-3.5" /></Button></Hinted>
          <Hinted id="mh-today"><Button variant={live ? "secondary" : "outline"} size="sm" className="h-7 text-xs" onClick={() => setPicked(null)} data-testid="mh-today">Today</Button></Hinted>
          <Hinted id="mh-local"><Button variant={localView ? "secondary" : "outline"} size="sm" className="h-7 text-xs" onClick={() => setLocalView((v) => !v)} data-testid="mh-local">{localView ? "Exchange time" : `${city} time`}</Button></Hinted>
        </div>
      </div>

      <p className="text-xs text-muted-foreground" data-testid="mh-subtitle">
        {live ? "Each market's current or next trading day" : `Trading day of ${niceDate(date)}`}, in {localView ? "each exchange's local time" : `${city} time (${zoneLabel(home, dayStart + 12 * HOUR)})`}.
        {" "}A small −1d or +1d means the time falls on the day before or after {niceDate(date)}.
      </p>

      <ColumnFilterBar cf={cf} shown={shown.length} total={rows.length} />

      <div className="rounded border border-border bg-card overflow-x-auto">
        <table className="w-full text-xs" data-testid="mh-table">
          <thead className="text-[10px] text-muted-foreground border-b border-border">
            <tr className="[&>th]:px-2 [&>th]:py-1.5 [&>th]:text-left [&>th]:font-medium">
              <th data-testid="mh-col-status"><SortHeader label="Status" columnKey="status" sort={sort} hint={getHint("mh-col-status")} hintId="mh-col-status" filter={<ColumnFilterButton cf={cf} columnKey="status" rows={rows} />} /></th>
              <th data-testid="mh-col-exchange"><SortHeader label="Exchange" columnKey="exchange" sort={sort} hint={getHint("mh-col-exchange")} hintId="mh-col-exchange" filter={<ColumnFilterButton cf={cf} columnKey="exchange" rows={rows} />} /></th>
              <th data-testid="mh-col-region"><SortHeader label="Region" columnKey="region" sort={sort} hint={getHint("mh-col-region")} hintId="mh-col-region" filter={<ColumnFilterButton cf={cf} columnKey="region" rows={rows} />} /></th>
              <th data-testid="mh-col-offset"><SortHeader label={`vs ${city} (hours)`} columnKey="offset" sort={sort} hint={getHint("mh-col-offset")} hintId="mh-col-offset" /></th>
              <th data-testid="mh-col-pre"><SortHeader label="Pre-market" columnKey="pre" sort={sort} hint={getHint("mh-col-pre")} hintId="mh-col-pre" /></th>
              <th data-testid="mh-col-open"><SortHeader label="Open" columnKey="open" sort={sort} hint={getHint("mh-col-open")} hintId="mh-col-open" /></th>
              <th data-testid="mh-col-lunch"><SortHeader label="Lunch" columnKey="lunch" sort={sort} hint={getHint("mh-col-lunch")} hintId="mh-col-lunch" /></th>
              <th data-testid="mh-col-close"><SortHeader label="Close" columnKey="close" sort={sort} hint={getHint("mh-col-close")} hintId="mh-col-close" /></th>
              <th data-testid="mh-col-post"><SortHeader label="After-hours" columnKey="post" sort={sort} hint={getHint("mh-col-post")} hintId="mh-col-post" /></th>
              <th data-testid="mh-col-overnight"><SortHeader label="Overnight" columnKey="overnight" sort={sort} hint={getHint("mh-col-overnight")} hintId="mh-col-overnight" /></th>
              {live && <th data-testid="mh-col-next"><SortHeader label="Next change" columnKey="next" sort={sort} hint={getHint("mh-col-next")} hintId="mh-col-next" /></th>}
            </tr>
          </thead>
          <tbody className="font-mono tabular-nums">
            {shown.map((r) => (
              <tr key={r.ex.id} className="border-b border-border/50 last:border-0 [&>td]:px-2 [&>td]:py-1.5" data-testid={`mh-row-${r.ex.id}`}>
                <td className="font-sans whitespace-nowrap">
                  <span className={`rounded px-1.5 py-0.5 text-[10px] ${STATUS_TONE[r.status] ?? "bg-muted text-muted-foreground"}`} data-testid={`mh-status-${r.ex.id}`}>{r.status}</span>
                  {r.plan.state === "holiday" && live && <span className="ml-1 rounded px-1.5 py-0.5 text-[10px] bg-red-500/15 text-red-400">Holiday</span>}
                  {r.plan.state === "early" && live && <span className="ml-1 rounded px-1.5 py-0.5 text-[10px] bg-amber-500/15 text-amber-800 dark:text-amber-400">Early close</span>}
                  {r.plan.unconfirmed && <span className="ml-1 text-[10px] text-amber-400 dark:text-amber-400/80" title="The holiday calendar doesn't reach this date, so a closure can't be ruled out." data-testid={`mh-unconfirmed-${r.ex.id}`}>Not confirmed</span>}
                </td>
                <td className="font-sans whitespace-nowrap" title={`${r.ex.note ? `${wallClockText(r.ex.note, clock)}\n\n` : ""}Times checked ${r.ex.verifiedOn} against ${r.ex.quality === "primary" ? "the exchange's own information" : "secondary sources"}.`}>
                  {r.ex.name}
                  {r.plan.holidayName && <span className="ml-1.5 text-[10px] text-muted-foreground">{r.plan.holidayName}</span>}
                </td>
                <td className="font-sans whitespace-nowrap text-muted-foreground">{r.ex.region}</td>
                <td className="text-muted-foreground">{offsetLabel(r.offsetMin)}</td>
                <td data-testid={`mh-pre-${r.ex.id}`}>{spanCell(r, r.sum.pre)}</td>
                <td data-testid={`mh-open-${r.ex.id}`}>{time(r, r.sum.open)}</td>
                <td>{r.sum.lunch ? <span>{time(r, r.sum.lunch.startUtc)}–{time(r, r.sum.lunch.endUtc)}</span> : <span className="text-muted-foreground dark:text-muted-foreground/85">—</span>}</td>
                <td data-testid={`mh-close-${r.ex.id}`}>{time(r, r.sum.close)}</td>
                <td data-testid={`mh-post-${r.ex.id}`}>{spanCell(r, r.sum.post)}</td>
                <td>{r.sum.overnight ? <span>{time(r, r.sum.overnight.startUtc)}–{time(r, r.sum.overnight.endUtc)}</span> : <span className="text-muted-foreground dark:text-muted-foreground/85">—</span>}</td>
                {live && (
                  <td className="whitespace-nowrap font-sans" data-testid={`mh-next-${r.ex.id}`}>
                    {r.live?.next ? <>{r.live.next.label} <span className="font-mono text-muted-foreground">in {countdown(r.live.next.atUtc - now)}</span></> : "—"}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {(holidayFeed === "failed" || unconfirmedCount > 0) && (
        <p className="text-[11px] text-muted-foreground" data-testid="mh-holiday-note">
          {holidayFeed === "failed" ? "The holiday feed isn't available right now, so only the manual calendar applies. " : ""}
          {unconfirmedCount > 0 ? `${unconfirmedCount} of ${rows.length} markets show "Not confirmed": their holiday calendar doesn't reach this date, so check before relying on them being open.` : ""}
        </p>
      )}

      <section className="rounded border border-border bg-card p-3 space-y-2" data-testid="mh-timeline">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h2 className="text-xs font-semibold">{niceDate(date)} in {city}</h2>
          {LEGEND.map(([cls, label]) => (
            <span key={label} className="inline-flex items-center gap-1 text-[10px] text-muted-foreground"><span className={`inline-block w-2.5 h-2.5 rounded-sm ${cls}`} />{label}</span>
          ))}
        </div>
        <div className="min-w-[640px]">
          <div className="relative ml-24 h-4 text-[9px] text-muted-foreground">
            {ticks.map((t) => <span key={t} className="absolute -translate-x-1/2 first:translate-x-0" style={{ left: `${pct(t)}%` }}>{formatHourMark(timeInZone(t, home), clock)}</span>)}
          </div>
          {timeline.map(({ ex, blocks }) => (
            <div key={ex.id} className="flex items-center h-5" data-testid={`mh-lane-${ex.id}`}>
              <span className="w-24 shrink-0 truncate text-[10px] text-muted-foreground">{ex.short}</span>
              <div className="relative flex-1 h-3.5 rounded-sm bg-muted/30 overflow-hidden">
                {ticks.map((t) => <span key={t} className="absolute top-0 bottom-0 w-px bg-border/50" style={{ left: `${pct(t)}%` }} />)}
                {blocks.map((b, i) => {
                  const left = Math.max(0, pct(b.startUtc));
                  const right = Math.min(100, pct(b.endUtc));
                  return (
                    <span
                      key={i} className={`absolute top-0 bottom-0 ${KIND_BAR[b.kind]}`} style={{ left: `${left}%`, width: `${right - left}%` }}
                      title={`${ex.short}: ${formatWallClock(b.start, clock)}–${formatWallClock(b.end, clock)} local, ${formatWallClock(timeInZone(b.startUtc, home), clock)}–${formatWallClock(timeInZone(b.endUtc, home), clock)} ${city}`}
                      data-kind={b.kind}
                    />
                  );
                })}
                {now >= dayStart && now < dayEnd && <span className="absolute top-0 bottom-0 w-px bg-foreground" style={{ left: `${pct(now)}%` }} data-testid={`mh-now-${ex.id}`} />}
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="rounded border border-border bg-card p-3 space-y-2" data-testid="mh-changes">
        <h2 className="text-xs font-semibold">Clock changes in the next 12 months</h2>
        {gaps.map((g) => (
          <p key={g.from} className="text-xs text-amber-400 dark:text-amber-400/90" data-testid="mh-gap">
            US and {city} clocks are out of step from {niceDate(g.from)} to {niceDate(g.to)}, so NYSE and Nasdaq open at {formatWallClock(g.usOpen, clock)} in {city}{g.shiftMin ? `, ${Math.abs(g.shiftMin) === 60 ? "an hour" : `${Math.abs(g.shiftMin)} minutes`} ${g.shiftMin < 0 ? "earlier" : "later"} than usual` : ""}.
          </p>
        ))}
        <div className="space-y-1.5">
          {changes.map((c) => (
            <div key={c.date} className="text-xs" data-testid={`mh-change-${c.date}`}>
              <span className="font-medium">{niceDate(c.date)}</span>
              <span className="text-muted-foreground"> · {c.zones.map((z) => z.tz.split("/").pop()!.replace(/_/g, " ")).join(", ")} {c.zones[0].toMin > c.zones[0].fromMin ? "clocks go forward" : "clocks go back"}</span>
              {c.effects.length > 0 && (
                <div className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground font-mono tabular-nums">
                  {c.effects.map((e) => <span key={e.exchange.id}>{e.exchange.short} {wallClockText(e.before, clock)} → {wallClockText(e.after, clock)}</span>)}
                </div>
              )}
            </div>
          ))}
        </div>
        <p className="text-[11px] text-muted-foreground">Ranges are continuous trading hours in {city} time, before and after the change.</p>
      </section>

      <p className="text-[11px] text-muted-foreground">
        Open and Close are continuous trading. Pre and Post include auctions, labelled Auction when nothing executes until the auction ends and Trading when orders can execute. Hover an exchange for its caveats.
      </p>
    </div>
  );
}
