// Daily Ranks › Track record: did higher places do better, and did Up calls rise? Lists made live are
// counted apart from ones filled in later, and both apart from the 10-year test.
import { Hinted } from "@/components/Hinted";
import { JUDGE_AFTER, RECORD_HORIZONS, type AloneRecord, type PairRecord } from "@/lib/dailyRankRecord";
import type { DailyLatest, DailySetupInfo } from "@/lib/dailyRanksApi";
import { closeDay, listProof, monthYear, pct, proofOf, t1, testSentence, type Proof } from "@/lib/dailyRanksClient";

const AHEAD: Record<number, string> = { 5: "1 week", 21: "1 month", 63: "3 months" };
/** How often they rose, and the average move. */
const part = (x: { rose: number | null; mean: number | null }) => (x.rose == null ? "—" : <>{Math.round(100 * x.rose)}% <span className="text-muted-foreground">({pct(x.mean)})</span></>);
/** Six results' worth of days that don't share a return window. */
const apart = (l: { h: number; n: number }) => l.n / l.h >= 6;
interface Line { h: number; n: number; pair: PairRecord; alone: AloneRecord }

function Verdict({ t, n, proof }: { t: number | null; n: number; proof: Proof }) {
  if (t == null) return <span className="text-muted-foreground">{n ? "not a test" : "no results yet"}</span>;
  return proof === "some" ? <span className="text-emerald-700 dark:text-emerald-400 font-semibold">promising</span> : <span className="text-muted-foreground">{t <= -2 ? "worked backwards" : t >= 2 ? "mixed" : "could be luck"}</span>;
}

/** `judged`: whether a t means anything here. Daily lists need several stretches that don't overlap. */
function Tables({ lines, unit, testId, judged }: { lines: Line[]; unit: string; testId: string; judged: (l: Line) => boolean }) {
  const base = "px-2 py-1 font-medium text-muted-foreground", th = `${base} text-right`, tl = `${base} text-left`, td = "px-2 py-1 text-right tabular-nums";
  const alone = lines.some((l) => l.alone.all.n > 0);
  return (
    <div className="grid gap-4 grid-cols-[minmax(0,1fr)] xl:grid-cols-2 items-start" data-testid={testId}>
      <div className="overflow-x-auto"><table className="w-full text-xs whitespace-nowrap"><caption className="text-left text-[11px] font-semibold pb-1">The list: did the top do better than the bottom?</caption>
        <thead><tr className="border-b border-border"><th className={tl}>Over the next</th><th className={th}>{unit}</th><th className={th}>Top fifth − bottom fifth</th><th className={th}><Hinted id="dr-rec-ic" span><span>Rank match</span></Hinted></th><th className={th}><Hinted id="dr-rec-t" span><span>t</span></Hinted></th><th className={tl}>Reading</th></tr></thead>
        <tbody>{lines.map((l) => <tr key={l.h} className="border-b border-border/50"><td className="px-2 py-1">{AHEAD[l.h]}</td><td className={td}>{l.pair.ic.n}</td><td className={td}>{pct(l.pair.fifths.v, 2)}</td><td className={td}>{l.pair.ic.v == null ? "—" : `${l.pair.ic.v > 0 ? "+" : ""}${l.pair.ic.v.toFixed(3)}`}</td><td className={td}>{judged(l) ? t1(l.pair.ic.t) : "—"}</td><td className="px-2 py-1"><Verdict t={judged(l) ? l.pair.ic.t : null} n={l.pair.ic.n} proof={listProof(l.pair)} /></td></tr>)}</tbody>
      </table></div>
      {alone && <div className="overflow-x-auto"><table className="w-full text-xs whitespace-nowrap"><caption className="text-left text-[11px] font-semibold pb-1">Each stock on its own: did Up calls rise, and Down calls fall? (average move)</caption>
        <thead><tr className="border-b border-border"><th className={tl}>Over the next</th><th className={th}>Up calls rose</th><th className={th}>Down calls rose</th><th className={th}>All names rose</th><th className={th}><Hinted id="dr-rec-diff" span><span>Up − Down, same day</span></Hinted></th><th className={th}><Hinted id="dr-rec-t" span><span>t</span></Hinted></th><th className={tl}>Reading</th></tr></thead>
        <tbody>{lines.map((l) => <tr key={l.h} className="border-b border-border/50"><td className="px-2 py-1">{AHEAD[l.h]}</td><td className={td}>{part(l.alone.up)}</td><td className={td}>{part(l.alone.down)}</td><td className={td}>{part(l.alone.all)}</td><td className={td}>{pct(l.alone.diff.v, 2)}</td><td className={td}>{judged(l) ? t1(l.alone.diff.t) : "—"}</td><td className="px-2 py-1"><Verdict t={judged(l) ? l.alone.diff.t : null} n={l.alone.all.n} proof={proofOf(l.alone.diff.t)} /></td></tr>)}</tbody>
      </table></div>}
    </div>
  );
}

export function RecordTab({ d, setup }: { d: DailyLatest; setup: DailySetupInfo }) {
  const { test, record } = d;
  const lines = (k: "live" | "rebuilt"): Line[] => (record ? RECORD_HORIZONS.map((h) => ({ h, n: record[k][h].days, pair: record[k][h].pair, alone: record[k][h].alone })) : []);
  const live = lines("live"), rebuilt = lines("rebuilt");
  const card = "rounded border border-border bg-card p-3 space-y-2", sub = "text-[11px] text-muted-foreground leading-snug max-w-[80ch]";
  return (
    <div className="space-y-3 p-3" data-testid="dr-record">
      <section className={card}>
        <h2 className="text-xs font-semibold">Live lists</h2>
        {setup.live < JUDGE_AFTER
          ? <p className="text-xs" data-testid="dr-too-early"><b>Too early to judge: {setup.live} of {JUDGE_AFTER} live days</b> (about six months). These are the only results that can't have been flattered by hindsight.</p>
          : <p className={sub}>{setup.live} lists made live{record?.liveFrom ? ` since ${closeDay(record.liveFrom)}` : ""}, each scored on what the stocks did after it.</p>}
        {live.some((l) => l.n > 0) && <Tables lines={live} unit="Days" testId="dr-record-live" judged={apart} />}
      </section>
      <section className={card}>
        <h2 className="text-xs font-semibold">Ten-year test</h2>
        {test ? <>
          <p className="text-xs" data-testid="dr-test-sentence">{testSentence(test).text}</p>
          <Tables lines={[{ h: 21, n: test.months, pair: test.h21.pair, alone: test.h21.alone }, { h: 63, n: test.months, pair: test.h63.pair, alone: test.h63.alone }]} unit="Month-ends" testId="dr-record-test" judged={() => true} />
          <p className={sub}>{test.names} names ranked at each month-end from {monthYear(test.from)} to {monthYear(test.to)}, bought at the next close, dividends included. It uses today's members, so companies that failed or were bought are missing, which flatters every number. Each month uses that day's comparison alone, without the five-day average. Rerun every four weeks.</p>
        </> : <p className={sub}>Not run yet. It runs with the first list.</p>}
      </section>
      {rebuilt.some((l) => l.n > 0) && (
        <section className={card}>
          <h2 className="text-xs font-semibold">Days filled in later</h2>
          <Tables lines={rebuilt} unit="Days" testId="dr-record-rebuilt" judged={() => false} />
          <p className={sub}>Recent days ranked after the fact, from prices up to each day. Neighbouring days share most of their results and the stretch is short, so these numbers describe the last few months and don't test the list.</p>
        </section>
      )}
    </div>
  );
}
