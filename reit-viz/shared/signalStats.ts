// The arithmetic behind Signal Performance and the Dashboard's signal table
// (reit-viz/docs/signal-performance-and-direction-ranks-plan.md §4), on the scored
// fires PriceService.GetSignalFires returns. Pure, so the server and the tests run
// the same code.
//
// Edge is the number everything is judged on: how far a stock beat the average of
// its country and sector, less how far it beats them on any ordinary day, in the
// direction the signal is read. Read "down", a stock that lagged by 1% more than
// usual is an edge of +1%. Returns here are fractions.
//
// The ordinary day matters because watched names aren't a fair sample of their
// group: on 2026-12-11 they beat US real estate by 0.4% over any 20 days, which
// alone made an oversold signal look good and an overbought one look wrong.

/** Which way a signal is read. "watch": it has no direction, so no edge and no verdict. */
export type SignalRead = "up" | "down" | "watch";

/** The columns shown; the API sends a few more in between, to draw the path. */
export const MAIN_HORIZONS = [1, 5, 10, 20, 60] as const;

/** The one horizon each timeframe is judged on, fixed before any result was seen. */
export const VERDICT_HORIZON: Record<string, number> = { hourly: 5, daily: 10, weekly: 20, monthly: 60 };
export const verdictHorizon = (timeframe: string): number => VERDICT_HORIZON[timeframe] ?? 10;

export const VERDICT_RULES = { minFires: 30, minWeeks: 12, minEdge: 0.002, minT: 2 } as const;

export interface SignalFireRow {
  /** Index of its signal. */
  signal: number;
  /** "PLD", or "PLD/BXP" for a pair. */
  symbol: string;
  /** The session it fired in. */
  day: string;
  firedAtMs: number | null;
  held: boolean;
  reading: number | null;
  alertId: string;
  entryDay: string | null;
  returns: (number | null)[];
  /** Beyond the rest of its group; a pair's, beyond its own ordinary days. */
  excess: (number | null)[];
  /** How far the stock beats its group on an ordinary day, per horizon. Null for a pair: already taken off. */
  usual: (number | null)[] | null;
  since: number | null;
  excessSince: number | null;
}

const DAY = 86_400_000;
const dayNumber = (day: string) => Math.floor(Date.parse(`${day}T00:00:00Z`) / DAY);

/** The longest gap between two fires of one run: the next session, over a long weekend, or the next bar. */
const RUN_GAP: Record<string, number> = { hourly: 4, daily: 4, weekly: 8, monthly: 35 };

/**
 * One event, counted once. An alert fires again every day its condition still
 * holds, and two alerts can watch for the same thing. `fires` oldest first.
 */
export function firstOfEachRun(fires: SignalFireRow[], timeframeOf: (signal: number) => string): { firsts: SignalFireRow[]; repeats: number } {
  const last = new Map<string, number>();
  const firsts: SignalFireRow[] = [];
  for (const f of fires) {
    const k = `${f.signal}|${f.symbol}`;
    const day = dayNumber(f.day);
    const prev = last.get(k);
    last.set(k, day);
    if (prev === day) continue;
    if (f.held && prev !== undefined && day - prev <= (RUN_GAP[timeframeOf(f.signal)] ?? 4)) continue;
    firsts.push(f);
  }
  return { firsts, repeats: fires.length - firsts.length };
}

/** One observation: what it did, and the week it was entered in. */
export interface Observation { week: number; day: number; ret: number; excess: number | null; usual: number | null; edge: number | null }

export interface HorizonStats {
  days: number;
  /** Fires with a price that day. */
  n: number;
  /** Average plain return. */
  ret: number | null;
  /** Fires that could be compared. */
  nEdge: number;
  /** Average return beyond the group and the stock's usual lead over it, whichever way it is read. */
  excess: number | null;
  /** The usual lead that was taken off, on average. */
  usual: number | null;
  edge: number | null;
  median: number | null;
  /** Share with a positive edge. */
  beat: number | null;
  t: number | null;
  weeks: number;
  /** Edge in the first and second half of the period. */
  halves: [number | null, number | null];
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

const signOf = (read: SignalRead) => (read === "up" ? 1 : read === "down" ? -1 : 0);

/** What a fire did beyond its group and beyond its usual lead over it. Null when either isn't known. */
export function beyondUsual(f: SignalFireRow, k: number): number | null {
  const excess = f.excess[k], usual = f.usual ? f.usual[k] : 0;
  return excess == null || usual == null ? null : excess - usual;
}

export function observe(f: SignalFireRow, k: number, read: SignalRead): Observation | null {
  const ret = f.returns[k];
  if (ret == null || !f.entryDay) return null;
  const excess = beyondUsual(f, k);
  const day = dayNumber(f.entryDay);
  // Weeks run Monday to Sunday; day 0 was a Thursday.
  return { week: Math.floor((day + 3) / 7), day, ret, excess, usual: excess == null ? null : f.usual?.[k] ?? 0, edge: excess == null || read === "watch" ? null : excess * signOf(read) };
}

/**
 * How sure the average edge is. Fires in one week, and in weeks whose holding
 * periods overlap, move together, so they are added up by week before the spread
 * is measured (Newey-West weights over the overlap). Same average as the one shown,
 * so the two never disagree on sign. Null under 5 weeks.
 */
export function clusteredT(obs: { week: number; value: number }[], horizonDays: number): number | null {
  const n = obs.length;
  if (n < 2) return null;
  const avg = obs.reduce((a, o) => a + o.value, 0) / n;
  const byWeek = new Map<number, number>();
  for (const o of obs) byWeek.set(o.week, (byWeek.get(o.week) ?? 0) + (o.value - avg));
  const weeks = byWeek.size;
  if (weeks < 5) return null;
  const lag = Math.ceil(horizonDays / 5);
  let v = 0;
  byWeek.forEach((sum, w) => {
    v += sum * sum;
    for (let d = 1; d <= lag; d++) {
      const other = byWeek.get(w + d);
      if (other !== undefined) v += 2 * (1 - d / (lag + 1)) * sum * other;
    }
  });
  if (!(v > 1e-18)) return null;
  return avg / (Math.sqrt(v) / n) * Math.sqrt((weeks - 1) / weeks);
}

export function horizonStats(obs: Observation[], days: number): HorizonStats {
  const edges = obs.filter((o): o is Observation & { edge: number } => o.edge != null);
  const excess = obs.filter((o) => o.excess != null).map((o) => o.excess!);
  const sorted = [...edges].sort((a, b) => a.day - b.day);
  // Halves by fire, but never splitting a day.
  let cut = sorted.length >> 1;
  while (cut > 0 && cut < sorted.length && sorted[cut].day === sorted[cut - 1].day) cut++;
  return {
    days,
    n: obs.length,
    ret: mean(obs.map((o) => o.ret)),
    nEdge: edges.length,
    excess: mean(excess),
    usual: mean(obs.filter((o) => o.usual != null).map((o) => o.usual!)),
    edge: mean(edges.map((o) => o.edge)),
    median: median(edges.map((o) => o.edge)),
    beat: edges.length ? edges.filter((o) => o.edge > 0).length / edges.length : null,
    t: clusteredT(edges.map((o) => ({ week: o.week, value: o.edge })), days),
    weeks: new Set(edges.map((o) => o.week)).size,
    halves: [mean(sorted.slice(0, cut).map((o) => o.edge)), mean(sorted.slice(cut).map((o) => o.edge))],
  };
}

export type Verdict = "working" | "backwards" | "none" | "early" | "watch";

export const VERDICT_LABEL: Record<Verdict, string> = {
  working: "Working", backwards: "Backwards", none: "No edge so far", early: "Too early", watch: "Just watching",
};

/** The rule, the same for every signal (plan §4). `h` is its verdict horizon. */
export function verdict(h: HorizonStats, read: SignalRead): Verdict {
  if (read === "watch") return "watch";
  const { minFires, minWeeks, minEdge, minT } = VERDICT_RULES;
  if (h.nEdge < minFires || h.weeks < minWeeks || h.edge == null || h.t == null) return "early";
  const [a, b] = h.halves;
  if (h.edge > minEdge && h.t >= minT && a != null && a > 0 && b != null && b > 0) return "working";
  if (h.edge < -minEdge && h.t <= -minT && a != null && a < 0 && b != null && b < 0) return "backwards";
  return "none";
}

/** The columns' figures for a set of fires. `readOf` gives each signal's direction. */
export function statsFor(fires: SignalFireRow[], horizons: number[], readOf: (signal: number) => SignalRead, which: readonly number[] = MAIN_HORIZONS): HorizonStats[] {
  return which.map((days) => {
    const k = horizons.indexOf(days);
    const obs = k < 0 ? [] : fires.map((f) => observe(f, k, readOf(f.signal))).filter((o): o is Observation => o != null);
    return horizonStats(obs, days);
  });
}

/** Counts of `values` in equal bins of `width`, the ends holding everything beyond. */
export function histogram(values: number[], width: number, bins: number): { from: number; to: number; n: number }[] {
  const start = (-bins / 2) * width;
  const out = Array.from({ length: bins }, (_, i) => ({ from: start + i * width, to: start + (i + 1) * width, n: 0 }));
  for (const v of values) out[Math.max(0, Math.min(bins - 1, Math.floor((v - start) / width + 1e-9)))].n++;
  return out;
}

const pct = (v: number) => `${v >= 0 ? "+" : "−"}${Math.abs(v * 100).toFixed(1)}%`;

/** The page's first sentence: is anything working? */
export function headline(rows: { label: string; verdict: Verdict; judged: HorizonStats }[]): { text: string; detail: string } {
  const judged = rows.filter((r) => r.verdict !== "watch");
  const of = (v: Verdict) => judged.filter((r) => r.verdict === v);
  const count = (n: number) => (n === 1 ? "1 signal" : `${n} signals`);
  const names = (list: typeof judged) => list.map((r) => r.label).join(", ");
  if (!judged.length) return { text: "No signal has fired in this window.", detail: "" };
  const working = of("working"), backwards = of("backwards"), early = of("early");
  const parts: string[] = [];
  if (backwards.length) parts.push(`Going the wrong way: ${names(backwards)}.`);
  if (working.length) {
    if (early.length) parts.push(`${count(early.length)} ${early.length === 1 ? "has" : "have"} too few fires to judge.`);
    return { text: `${working.length} of your ${count(judged.length)} ${working.length === 1 ? "is" : "are"} beating ${working.length === 1 ? "its" : "their"} group by more than usual: ${names(working)}.`, detail: parts.join(" ") };
  }
  if (early.length === judged.length) {
    const { minFires, minWeeks } = VERDICT_RULES;
    return { text: "Too early to say whether any of them works.", detail: `A signal needs ${minFires} fires over ${minWeeks} different weeks first.` };
  }
  const best = judged.filter((r) => r.verdict === "none" && r.judged.edge != null && r.judged.edge > 0).sort((a, b) => (b.judged.t ?? 0) - (a.judged.t ?? 0))[0];
  if (best) parts.unshift(`Closest: ${best.label}, ${pct(best.judged.edge!)} more than usual after ${best.judged.days} days.`);
  if (early.length) parts.push(`${count(early.length)} ${early.length === 1 ? "has" : "have"} too few fires to judge.`);
  return { text: judged.length === 1 ? "Your one signal isn't beating its group by more than usual so far." : `None of your ${count(judged.length)} is beating its group by more than usual so far.`, detail: parts.join(" ") };
}
