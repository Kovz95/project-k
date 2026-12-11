// Direction Ranks — one group, run (docs/signal-performance-and-direction-ranks-plan.md §6): who is in
// it, their finished bars on three charts, every stock's and every pair's direction, and how they
// stood at the last close before today. Now and then, also how past lists did. Runs in the hourly
// worker (server/directionRanks/worker.ts) against this site's own API. Reads only.
import { describeNames, resolveDailyGroup, type GroupMember } from "@/lib/dailyGroup";
import { GROUP_LEVELS, type Dropped, type DailyGroup } from "@/lib/dailyRank";
import { weekKey } from "@/lib/pairRank";
import { isUsListedSymbol } from "@shared/usMarketCalendar";
import { groupOfKey } from "@/lib/dailyPlaces";
import {
  DIR_TFS, MAX_DIR_NAMES, MIN_DIR_BARS, MIN_DIR_NAMES, buildDirPanel, dayKey, dayOfKey, groupBar, hourKey, pairScoresAt, scoresAt, weekDone, winShare,
  type Closes, type DirPanel, type DirTf, type DirectionGroupKey, type DirectionLists, type Score,
} from "@/lib/directionRank";
import { hourlyEnd, loadDirectionPrices, type NamePrices } from "@/lib/directionLoad";
import { recordPart, weeksApart, type DirectionRecord, type PastList } from "@/lib/directionRecord";

/** A list made live, as the record needs it: scores by chart then name. */
export interface LiveList { date: string; names: string[]; s: Score[][] }

export interface DirectionJob {
  group: DirectionGroupKey;
  /** The group's names when the server already knows them (the alerts', an alert portfolio's), in viz's spelling. */
  names: string[] | null;
  now: number;
  /** The last session whose daily closes are settled. */
  through: string;
  /** Hourly prices must have been fetched since this moment. */
  freshFrom: number;
  refreshDaily: boolean;
  /** Also work out the record; the live lists it scores. */
  record: { live: LiveList[] } | null;
}

export interface DirectionOutput {
  lists: DirectionLists;
  labels: Record<string, string>;
  /** The finest classification each name has, for "same property type only". */
  kinds: Record<string, string>;
  dropped: Dropped[];
  record: DirectionRecord | null;
  ms: { load: number; score: number; record: number };
}

/** Enough for 253 hourly bars before the window, whatever the holidays. */
const HOURLY_DAYS = 130;
const RECORD_HOURLY_DAYS = 3650;
/** Pair readings the record may cost (about 7 µs each). */
const RECORD_BUDGET = 2_000_000;

async function membersOf(job: DirectionJob): Promise<GroupMember[]> {
  if (job.names) return describeNames(job.names);
  const daily = /^daily:(\d+)$/.exec(job.group);
  let group: DailyGroup | null;
  if (daily) {
    const j = await (await fetch("/api/daily-ranks")).json();
    const setup = (j?.setups ?? []).find((s: any) => s.id === Number(daily[1]));
    if (!setup) throw new Error("this Daily Ranks list no longer exists");
    group = setup.spec.group;
  } else group = groupOfKey(job.group);
  if (!group) throw new Error("this group can't be read");
  return resolveDailyGroup(group, true);
}

/** The newest bars a list made at the close of `day` had: [1H, 1D, 1W]. */
function barsAtClose(panels: DirPanel[], day: string): [number, number, number] {
  const endOfDay = hourKey(Date.parse(`${day}T23:59:59Z`) / 1000), week = weekKey(day);
  return [groupBar(panels[0], endOfDay), groupBar(panels[1], dayKey(day)), groupBar(panels[2], weekDone(week, day) ? week : week - 1)];
}

export async function runDirection(job: DirectionJob): Promise<DirectionOutput> {
  const t0 = Date.now();
  const members = await membersOf(job);
  if (members.length < MIN_DIR_NAMES) throw new Error(`the group has ${members.length} name${members.length === 1 ? "" : "s"}; ranking needs at least ${MIN_DIR_NAMES}`);
  if (members.length > MAX_DIR_NAMES) throw new Error(`the group has ${members.length.toLocaleString("en-US")} names; the limit is ${MAX_DIR_NAMES}, because each needs hourly prices`);
  const dropped: Dropped[] = [];
  const prices = await loadDirectionPrices(members.map((m) => m.t), { hourlyDays: job.record ? RECORD_HOURLY_DAYS : HOURLY_DAYS, freshFrom: job.freshFrom, through: job.through, refreshDaily: job.refreshDaily, now: job.now });
  const names = members.map((m) => m.t).filter((t) => {
    const p = prices.get(t);
    if (!p?.daily.keys.length) { dropped.push({ t, why: "no prices" }); return false; }
    if (p.daily.keys.length < MIN_DIR_BARS) { dropped.push({ t, why: `only ${p.daily.keys.length} day${p.daily.keys.length === 1 ? "" : "s"} of prices (needs ${MIN_DIR_BARS})` }); return false; }
    return true;
  });
  if (names.length < MIN_DIR_NAMES) throw new Error(`only ${names.length} of ${members.length} names have prices`);
  const of = (pick: (p: NamePrices) => Closes | null) => new Map(names.flatMap((t) => { const c = pick(prices.get(t)!); return c ? [[t, c] as const] : []; }));
  const panels = [buildDirPanel("hourly", names, of((p) => p.hourly)), buildDirPanel("daily", names, of((p) => p.daily)), buildDirPanel("weekly", names, of((p) => p.weekly))];
  const msLoad = Date.now() - t0, t1 = Date.now();

  // ── Now, and at the last close before today ──
  const now = panels.map((p) => groupBar(p)) as [number, number, number];
  if (now[1] < 0) throw new Error("the names share no trading days");
  const lastDaily = dayOfKey(panels[1].keys[now[1]]);
  const hourDay = now[0] >= 0 ? new Date(panels[0].keys[now[0]] * 3_600_000).toISOString().slice(0, 10) : lastDaily;
  const today = hourDay > lastDaily ? hourDay : lastDaily;
  const prevBar = groupBar(panels[1], dayKey(today) - 1);
  const prevDay = prevBar >= 0 ? dayOfKey(panels[1].keys[prevBar]) : null;
  const before: [number, number, number] = prevDay ? barsAtClose(panels, prevDay) : [-1, -1, -1];

  const score = (bars: number[]) => {
    const s = panels.map((p, k) => scoresAt(p, bars[k])), p = panels.map((x, k) => pairScoresAt(x, bars[k]));
    return { s, p, w: p.map((x) => winShare(names.length, x)) };
  };
  const cur = score(now);
  // Most runs move only the 1H chart on: a chart on the same bar as before has the same readings.
  const old = score(before.map((b, k) => (b === now[k] ? -1 : b)));
  const keep = (k: number) => (before[k] === now[k] ? cur : old);
  const prev = { s: panels.map((_, k) => keep(k).s[k]), w: panels.map((_, k) => keep(k).w[k]), p: panels.map((_, k) => keep(k).p[k]) };
  names.forEach((t, i) => {
    const short = DIR_TFS.filter((_, k) => cur.s[k][i] == null).map((tf) => ({ hourly: "1H", daily: "1D", weekly: "1W" })[tf]);
    if (short.length) dropped.push({ t, why: `no ${short.join(" or ")} reading: too little history, or its prices have stopped` });
  });
  // The moment the newest hourly candle finished.
  let hourEnd: string | null = null;
  if (now[0] >= 0) {
    const key = panels[0].keys[now[0]];
    let last = 0;
    for (const t of names) { const h = prices.get(t)!.hourly, i = h ? h.keys.lastIndexOf(key) : -1; if (h && i >= 0) last = Math.max(last, hourlyEnd(h.times[i], isUsListedSymbol(t))); }
    hourEnd = new Date(last).toISOString();
  }
  const weekEnd = (): string | null => {
    if (now[2] < 0) return null;
    const key = panels[2].keys[now[2]];
    return names.reduce<string | null>((d, t) => { const w = prices.get(t)!.weekly, i = w.keys.lastIndexOf(key); return i >= 0 && (!d || w.dates[i] > d) ? w.dates[i] : d; }, null);
  };
  const lists: DirectionLists = { names, s: cur.s, w: cur.w, p: cur.p, prev, prevDay, bars: { hourly: hourEnd, daily: lastDaily, weekly: weekEnd() } satisfies Record<DirTf, string | null> };
  const msScore = Date.now() - t1, t2 = Date.now();

  // ── How past lists did ──
  let record: DirectionRecord | null = null;
  if (job.record) {
    const daily = panels[1], at = new Map(daily.keys.map((k, i) => [k, i]));
    const ret = names.map((t) => { const out = new Float64Array(daily.keys.length).fill(NaN), d = prices.get(t)!.daily; d.keys.forEach((k, i) => { out[at.get(k)!] = Math.log(d.adj[i]); }); return out; });
    // Closes of the last session of each week the hourly prices reach.
    const firstHour = panels[0].keys.length > 260 ? dayOfKey(Math.floor(panels[0].keys[260] / 24)) : "9999";
    const ends: string[] = [];
    for (let i = 0; i < daily.keys.length - 1; i++) {
      const d = dayOfKey(daily.keys[i]);
      if (d >= firstHour && groupBar(daily, daily.keys[i]) === i && weekKey(d) !== weekKey(dayOfKey(daily.keys[i + 1]))) ends.push(d);
    }
    const step = weeksApart(ends.length, names.length, RECORD_BUDGET);
    const past: PastList[] = ends.filter((_, i) => (ends.length - 1 - i) % step === 0).map((date) => {
      const bars = barsAtClose(panels, date);
      return { date, at: at.get(dayKey(date))!, s: panels.map((p, k) => scoresAt(p, bars[k])), p: panels.map((p, k) => pairScoresAt(p, bars[k])) };
    });
    // A live list keeps the scores it was made with; its pairs are read again, among the names it had.
    const live: PastList[] = job.record.live.filter((l) => at.has(dayKey(l.date))).map((l) => {
      const idx = new Map(l.names.map((t, i) => [t, i])), bars = barsAtClose(panels, l.date), here = names.map((t) => idx.has(t));
      const pairs = panels.map((p, k) => pairScoresAt(p, bars[k]));
      let q = 0;
      for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++, q++) if (!here[i] || !here[j]) for (const p of pairs) p[q] = null;
      return { date: l.date, at: at.get(dayKey(l.date))!, s: l.s.map((x) => names.map((t) => { const i = idx.get(t); return i === undefined ? null : x[i]; })), p: pairs };
    });
    record = { at: new Date(job.now).toISOString(), names: names.length, everyWeeks: step, past: recordPart(past, ret, 5 * step), live: recordPart(live, ret, 1) };
  }

  const finest = (m: GroupMember) => [...GROUP_LEVELS].reverse().map((k) => m.levels[k]).find(Boolean) ?? "";
  return {
    lists, dropped, record,
    labels: Object.fromEntries(members.map((m) => [m.t, m.name])), kinds: Object.fromEntries(members.map((m) => [m.t, finest(m)])),
    ms: { load: msLoad, score: msScore, record: Date.now() - t2 },
  };
}
