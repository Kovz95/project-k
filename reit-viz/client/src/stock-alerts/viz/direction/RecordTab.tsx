// Direction Ranks › Track record: has a direction been worth anything? It says so plainly,
// whatever the answer.
import * as React from "react";
import type { Stat } from "@/lib/dailyRankRecord";
import { DIR_HORIZONS, type DirHorizon, type DirRecordPart, type DirectionRecord } from "@/lib/directionRecord";
import { formatCalendarDay, formatMoment } from "@/lib/timeFormat";
import { useTimeView } from "@/lib/timeZone";
import { cn } from "@/lib/utils";
import { Choice } from "./direction-bits";

const pct = (v: number | null, dp = 2) => (v == null ? "—" : `${v < 0 ? "−" : "+"}${Math.abs(100 * v).toFixed(dp)}%`);
const t1 = (v: number | null) => (v == null ? "—" : v.toFixed(1).replace("-", "−"));
/** Further from nothing than luck usually gets, either way. */
const clear = (s: Stat) => s.t != null && Math.abs(s.t) >= 2;

function Figure({ s, as }: { s: Stat; as: "corr" | "pct" }) {
  if (s.v == null) return <td className="text-right text-muted-foreground">—</td>;
  return (
    <td className={cn("whitespace-nowrap text-right tabular-nums", clear(s) ? "font-semibold" : "text-muted-foreground")} title={`${s.n} lists`}>
      {as === "corr" ? s.v.toFixed(2).replace("-", "−") : pct(s.v)} <span className="text-xs">(t {t1(s.t)})</span>
    </td>
  );
}

/** One sentence, from the numbers: which of them, if any, stood apart from luck. */
export function recordSentence(p: DirRecordPart | null): string {
  if (!p) return "No past list could be tested yet.";
  const all = DIR_HORIZONS.flatMap((h) => [...p.by[h].order, p.by[h].up, p.by[h].pairsAgree, ...p.by[h].pairs]);
  const right = all.filter((s) => clear(s) && s.t! > 0).length, wrong = all.filter((s) => clear(s) && s.t! < 0).length;
  const span = `${p.lists} past lists from ${formatCalendarDay(p.from)} to ${formatCalendarDay(p.to)}`;
  if (!right && !wrong) return `Unproven. Over ${span}, no chart's direction told you what a stock or a pair did next.`;
  const found = [right && `${right} paid off`, wrong && `${wrong} went the opposite way`].filter(Boolean).join(" and ");
  return `${right > wrong && right > 2 ? "Some signs of life" : "Unproven"}. Over ${span}, ${found} more often than luck explains, out of ${all.length} things tried. One or two do by chance.`;
}

const COLS = ["1H", "1D", "1W", "All three averaged"] as const;

function Part({ p, h }: { p: DirRecordPart; h: DirHorizon }) {
  const s = p.by[h];
  return (
    <div className="overflow-x-auto rounded-lg border bg-card">
      <table className="w-full text-sm" data-testid="direction-record-table">
        <thead className="border-b bg-muted/40 text-xs">
          <tr>
            <th className="px-3 py-2 text-left font-medium">After {h} trading days</th>
            {COLS.map((c) => <th key={c} className="px-3 py-2 text-right font-medium">{c}</th>)}
          </tr>
        </thead>
        <tbody className="[&_td]:px-3 [&_td]:py-2 [&_th]:px-3 [&_th]:py-2">
          <tr className="border-b">
            <th className="text-left font-normal">Did a higher place go with a better return?<span className="block text-xs text-muted-foreground">1.00 = always, 0 = no link</span></th>
            {s.order.map((x, k) => <Figure key={k} s={x} as="corr" />)}
          </tr>
          <tr>
            <th className="text-left font-normal">Pairs: the rising side less the falling side<span className="block text-xs text-muted-foreground">Total return, every pair past ±20</span></th>
            {s.pairs.map((x, k) => <Figure key={k} s={x} as="pct" />)}
          </tr>
        </tbody>
      </table>
      <table className="w-full border-t text-sm">
        <tbody className="[&_td]:px-3 [&_td]:py-2 [&_th]:px-3 [&_th]:py-2">
          <tr className="border-b"><th className="text-left font-normal">Stocks up on all three, less the group&apos;s average</th><Figure s={s.up} as="pct" /></tr>
          <tr className="border-b"><th className="text-left font-normal">Stocks down on all three, less the group&apos;s average</th><Figure s={s.down} as="pct" /></tr>
          <tr><th className="text-left font-normal">Pairs pointing the same way on all three</th><Figure s={s.pairsAgree} as="pct" /></tr>
        </tbody>
      </table>
    </div>
  );
}

export function RecordTab({ record, busy }: { record: DirectionRecord | null; busy: boolean }) {
  const tv = useTimeView();
  const [h, setH] = React.useState<DirHorizon>(5);
  return (
    <div className="max-w-4xl space-y-4" data-testid="direction-record">
      <p className="rounded-lg border bg-card px-4 py-3 text-sm">
        {record ? recordSentence(record.past) : busy ? "Working out how past lists did. It takes a minute or two for a new group." : "How this group's past lists did is worked out in the evening, once a week."}
      </p>
      {!record && (
        <p className="text-sm text-muted-foreground">
          Until then, the test that came before this page: 55 of the names with alerts and their 1,485 pairs, every week from July 2024 to December 2026. None of the three charts told you what
          a stock or a pair did over the next 5 or 20 days. Stocks up on all three trailed the group by 0.14% the next week (t −1.0).
        </p>
      )}
      {record && (
        <>
          <Choice label="Trading days later" value={String(h) as `${DirHorizon}`} onChange={(v) => setH(Number(v) as DirHorizon)} options={DIR_HORIZONS.map((d) => [`${d}` as const, `After ${d} days`] as const)} />
          {record.past && (
            <section className="space-y-2">
              <h2 className="text-sm font-semibold">Past lists, rebuilt</h2>
              <Part p={record.past} h={h} />
            </section>
          )}
          <section className="space-y-2">
            <h2 className="text-sm font-semibold">Lists made live</h2>
            {record.live ? (
              <>
                <p className="text-xs text-muted-foreground">{record.live.lists} trading days since {formatCalendarDay(record.live.from)}. This is the record that counts: nobody could look ahead.</p>
                <Part p={record.live} h={h} />
              </>
            ) : <p className="text-sm text-muted-foreground">None is old enough to score yet. One list is kept for every trading day from now on.</p>}
          </section>
          <div className="space-y-1.5 text-xs text-muted-foreground">
            <p>
              Getting in is at the next day&apos;s close after a list, so no list is credited with the move that made it. Returns include dividends, and one stock counts for at most ±50%.
              The t value allows for overlapping periods: under 2, luck explains the figure.
            </p>
            <p>
              The rebuilt lists are one every {record.everyWeeks === 1 ? "week" : `${record.everyWeeks} weeks`}, from today&apos;s {record.names} names and as far back as their hourly prices go.
              Names that failed or were bought out since aren&apos;t in them. Worked out {formatMoment(record.at, tv)}.
            </p>
          </div>
        </>
      )}
    </div>
  );
}
