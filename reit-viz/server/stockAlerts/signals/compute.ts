// Signal Performance's tables, worked out from the scored fires
// (PriceService.GetSignalFires) so the browser gets rows, not tens of thousands of
// fires. Pure: ../vizActions/signal-actions.ts fetches and calls these.
// (reit-viz/docs/signal-performance-and-direction-ranks-plan.md §4, §5)
import type { GetSignalFiresResponse } from "../gen/price/v1/price";
import { signalFamily, signalLabel, TF_ORDER } from "@shared/signalNames";
import {
  MAIN_HORIZONS, beyondUsual, firstOfEachRun, headline, histogram, horizonStats, observe, statsFor, verdict, verdictHorizon,
  type HorizonStats, type Observation, type SignalFireRow, type SignalRead, type Verdict,
} from "@shared/signalStats";
import { trendCharts, type Trend, type TrendChart, type TrendOf } from "./trend";

/** What really fired, or the same signals run back over past prices. */
export type SignalSource = "live" | "replay";

/** "all", "stocks", "pairs", or a property type (RBICS sub-industry). */
export type SignalFilter = {
  source: SignalSource;
  /** Calendar days back; null = everything. */
  windowDays: number | null;
  names: string;
};

export interface SignalInfo {
  /** "daily|rsi(14)[-1] < 30" */
  id: string;
  timeframe: string;
  condition: string;
  label: string;
  family: string;
  read: SignalRead;
  defaultRead: SignalRead;
  retired: boolean;
  alerts: number;
  names: number;
  sampleAlertId: string;
  replayProblem: string;
}

export interface SignalStockInfo { name: string; country: string; sector: string; type: string; groupSize: number }

/** The reply, unpacked once and shared by every view of it. */
export interface SignalBookData {
  signals: SignalInfo[];
  horizons: number[];
  live: SignalFireRow[];
  replay: SignalFireRow[];
  stocks: Map<string, SignalStockInfo>;
  pricesTo: string;
  computedAtMs: number;
  replayReady: boolean;
}

export const signalId = (timeframe: string, condition: string): string => `${timeframe}|${condition}`;

const num = (v: number): number | null => (Number.isFinite(v) ? v : null);

export function unpack(rep: GetSignalFiresResponse, reads: Record<string, SignalRead>): SignalBookData {
  const signals = rep.signals.map((s): SignalInfo => {
    const id = signalId(s.timeframe, s.condition);
    const defaultRead: SignalRead = s.read === "up" || s.read === "down" ? s.read : "watch";
    return {
      id, timeframe: s.timeframe, condition: s.condition, label: signalLabel(s.timeframe, s.condition), family: signalFamily(s.condition),
      read: reads[id] ?? defaultRead, defaultRead, retired: s.retired, alerts: s.alerts, names: s.names,
      sampleAlertId: s.sampleAlertId, replayProblem: s.replayProblem,
    };
  });
  const live: SignalFireRow[] = [], replay: SignalFireRow[] = [];
  // One array per stock and bar size, shared by all its fires.
  const usual = new Map(rep.stocks.map((s) => [s.ticker, { daily: s.usual.map(num), hourly: s.usualHourly.map(num) }]));
  for (const f of rep.fires) {
    (f.replay ? replay : live).push({
      signal: f.signal, symbol: f.ticker2 ? `${f.ticker}/${f.ticker2}` : f.ticker, day: f.day, firedAtMs: Number(f.firedAtMs) || null,
      held: f.held, reading: num(f.reading), alertId: f.alertId, entryDay: f.entryDay || null,
      returns: f.returns.map(num), excess: f.excess.map(num),
      usual: f.ticker2 ? null : usual.get(f.ticker)?.[signals[f.signal].timeframe === "hourly" ? "hourly" : "daily"] ?? [], since: num(f.since), excessSince: num(f.excessSince),
    });
  }
  return {
    signals, horizons: rep.horizons, live, replay,
    stocks: new Map(rep.stocks.map((s) => [s.ticker, { name: s.name, country: s.country, sector: s.sector, type: s.subindustry, groupSize: s.groupSize }])),
    pricesTo: rep.pricesTo, computedAtMs: Number(rep.computedAtMs), replayReady: rep.replayReady,
  };
}

const PAIRS = "Pairs";

/** "NNN Equity REITs" → "NNN"; what a name is filed under on the pages. */
export function propertyType(book: SignalBookData, symbol: string): string {
  if (symbol.includes("/")) return PAIRS;
  const t = book.stocks.get(symbol)?.type ?? "";
  return t.replace(/ Equity REITs?$/, "").replace(/ REITs?$/, "") || "Not classified";
}

function dayBefore(days: number, now: Date): string {
  return new Date(now.getTime() - days * 86_400_000).toISOString().slice(0, 10);
}

/** Fires of one source: the first of each run, and all of them for the raw counts. */
function select(book: SignalBookData, filter: SignalFilter, now: Date): { firsts: SignalFireRow[]; all: SignalFireRow[] } {
  const tf = (i: number) => book.signals[i].timeframe;
  const from = filter.windowDays == null ? "" : dayBefore(filter.windowDays, now);
  const keep = (f: SignalFireRow) =>
    f.day >= from &&
    (filter.names === "all" || (filter.names === "stocks" ? !f.symbol.includes("/") : filter.names === "pairs" ? f.symbol.includes("/") : propertyType(book, f.symbol) === filter.names));
  // Runs are worked out on the whole record: the window may start inside one.
  return { firsts: firstOfEachRun(book[filter.source], tf).firsts.filter(keep), all: book[filter.source].filter(keep) };
}

function bySignal(fires: SignalFireRow[]): Map<number, SignalFireRow[]> {
  const out = new Map<number, SignalFireRow[]>();
  for (const f of fires) {
    const list = out.get(f.signal);
    if (list) list.push(f);
    else out.set(f.signal, [f]);
  }
  return out;
}

export interface SignalVerdict {
  verdict: Verdict;
  /** Which record it rests on: real alerts once there are enough, the replay until then. */
  from: SignalSource;
  judged: HorizonStats;
}

/**
 * Each signal's verdict, on its whole record and every name, whatever the page is
 * filtered to: a verdict that moved with the window could be shopped for.
 */
export function verdicts(book: SignalBookData): SignalVerdict[] {
  const tf = (i: number) => book.signals[i].timeframe;
  const live = bySignal(firstOfEachRun(book.live, tf).firsts), replay = bySignal(firstOfEachRun(book.replay, tf).firsts);
  return book.signals.map((s, i) => judgeFires(book, s, live.get(i) ?? [], replay.get(i) ?? []));
}

/** The one rule, for a whole signal or a part of it: real alerts if there are enough of them, else the replay. */
function judgeFires(book: SignalBookData, s: SignalInfo, live: SignalFireRow[], replay: SignalFireRow[]): SignalVerdict {
  const days = verdictHorizon(s.timeframe), k = book.horizons.indexOf(days);
  const judge = (fires: SignalFireRow[]) => horizonStats(fires.map((f) => observe(f, k, s.read)).filter((o): o is Observation => o != null), days);
  const real = judge(live), v = verdict(real, s.read);
  if (v !== "early" || !replay.length) return { verdict: v, from: "live", judged: real };
  const back = judge(replay);
  return { verdict: verdict(back, s.read), from: "replay", judged: back };
}

export interface SignalTableRow extends SignalInfo, SignalVerdict {
  /** Times it fired in view, counting a run of days once. */
  fired: number;
  /** Fires left out as repeats of the one before. */
  repeats: number;
  /** Different names it fired on. */
  firedNames: number;
  lastDay: string | null;
  lastMs: number | null;
  stats: HorizonStats[];
}

export interface SignalTable {
  rows: SignalTableRow[];
  /** Every signal in view added up, each in the direction it is read. */
  total: { fired: number; repeats: number; firedNames: number; lastDay: string | null; lastMs: number | null; stats: HorizonStats[] };
  horizons: number[];
  headline: { text: string; detail: string };
  nameFilters: string[];
  /** The first day either record holds. */
  firstDay: { live: string | null; replay: string | null };
  pricesTo: string;
  computedAtMs: number;
  replayReady: boolean;
}

const last = (fires: SignalFireRow[]) => fires[fires.length - 1];

export function signalTable(book: SignalBookData, filter: SignalFilter, timeframe: string, now = new Date()): SignalTable {
  const { firsts, all } = select(book, filter, now);
  const read = (i: number) => book.signals[i].read;
  const shown = (i: number) => timeframe === "all" || book.signals[i].timeframe === timeframe;
  const group = bySignal(firsts), raw = bySignal(all);
  const judged = verdicts(book);
  const summary = (fires: SignalFireRow[], every: SignalFireRow[]) => ({
    fired: fires.length, repeats: every.length - fires.length, firedNames: new Set(every.map((f) => f.symbol)).size,
    lastDay: last(every)?.day ?? null, lastMs: last(every)?.firedAtMs ?? null, stats: statsFor(fires, book.horizons, read),
  });
  const rows = book.signals.flatMap((s, i) => (shown(i) && (!s.retired || raw.get(i)?.length) ? [{ ...s, ...judged[i], ...summary(group.get(i) ?? [], raw.get(i) ?? []) }] : []));
  rows.sort((a, b) => TF_ORDER[a.timeframe] - TF_ORDER[b.timeframe] || a.family.localeCompare(b.family) || a.label.localeCompare(b.label));
  const active = (f: SignalFireRow) => shown(f.signal) && !book.signals[f.signal].retired;
  const types = new Set([...book.live, ...book.replay].map((f) => propertyType(book, f.symbol)));
  types.delete(PAIRS);
  return {
    rows, total: summary(firsts.filter(active), all.filter(active)), horizons: [...MAIN_HORIZONS],
    headline: headline(rows.filter((r) => !r.retired)),
    nameFilters: [...types].sort(), firstDay: { live: book.live[0]?.day ?? null, replay: book.replay[0]?.day ?? null },
    pricesTo: book.pricesTo, computedAtMs: book.computedAtMs, replayReady: book.replayReady,
  };
}

export interface BreakdownRow { key: string; label: string; stats: HorizonStats }

export interface SignalTrigger {
  signal: string;
  signalLabel: string;
  symbol: string;
  name: string;
  day: string;
  firedAtMs: number | null;
  reading: number | null;
  alertId: string;
  /** The stock's plain return and its return beyond the group (its usual lead still in), 5 and 20 days on and to the newest close. */
  ret5: number | null; ret20: number | null; since: number | null;
  excess5: number | null; excess20: number | null; excessSince: number | null;
  read: SignalRead;
  repeat?: boolean;
}

/** One signal split by which way a slower chart was pointing when it fired. */
export interface TrendSplit {
  chart: TrendChart;
  /** Up, flat, down. `fires` and `stats` are the record in view; the verdict is on the whole one. */
  rows: ({ trend: Trend; fires: number; stats: HorizonStats[] } & SignalVerdict)[];
  /** Fires in view whose direction couldn't be read: too little history, or no prices. */
  unknown: number;
}

export interface SignalDetail {
  signal: SignalInfo & SignalVerdict;
  horizon: number;
  /** Average move by trading day, beside what was to be expected: the group's over the same days plus the stock's usual lead. */
  path: { days: number; n: number; stock: number | null; expected: number | null }[];
  spread: { from: number; to: number; n: number }[];
  live: HorizonStats[];
  replay: HorizonStats[];
  /** Empty when it fired on too many stocks to read (source.ts). */
  byTrend: TrendSplit[];
  byYear: BreakdownRow[];
  byType: BreakdownRow[];
  byStock: BreakdownRow[];
  triggers: SignalTrigger[];
  totalTriggers: number;
}

function trigger(book: SignalBookData, f: SignalFireRow): SignalTrigger {
  const s = book.signals[f.signal], five = book.horizons.indexOf(5), twenty = book.horizons.indexOf(20);
  return {
    signal: s.id, signalLabel: s.label, symbol: f.symbol, name: f.symbol.split("/").map((t) => book.stocks.get(t)?.name ?? "").filter(Boolean).join(" / "),
    day: f.day, firedAtMs: f.firedAtMs, reading: f.reading, alertId: f.alertId, read: s.read,
    ret5: f.returns[five] ?? null, ret20: f.returns[twenty] ?? null, since: f.since,
    excess5: f.excess[five] ?? null, excess20: f.excess[twenty] ?? null, excessSince: f.excessSince,
  };
}

function breakdown(book: SignalBookData, fires: SignalFireRow[], days: number, keyOf: (f: SignalFireRow) => string): BreakdownRow[] {
  const k = book.horizons.indexOf(days), groups = new Map<string, Observation[]>();
  for (const f of fires) {
    const o = observe(f, k, book.signals[f.signal].read);
    if (!o) continue;
    const key = keyOf(f), list = groups.get(key);
    if (list) list.push(o);
    else groups.set(key, [o]);
  }
  return [...groups].map(([key, obs]) => ({ key, label: key, stats: horizonStats(obs, days) }));
}

/** 1%, 2%, 5%…: the bin width that fits nine in ten outcomes into twenty bins. */
function binWidth(values: number[]): number {
  if (!values.length) return 0.01;
  const reach = [...values].map(Math.abs).sort((a, b) => a - b)[Math.floor(values.length * 0.9)];
  return [0.002, 0.005, 0.01, 0.02, 0.05].find((w) => w * 10 >= reach) ?? 0.1;
}

function trendSplits(book: SignalBookData, at: number, fires: SignalFireRow[], trendOf: TrendOf): TrendSplit[] {
  const s = book.signals[at], tf = () => s.timeframe;
  const whole = (list: SignalFireRow[]) => firstOfEachRun(list.filter((f) => f.signal === at), tf).firsts;
  const live = whole(book.live), replay = whole(book.replay);
  return trendCharts(s.timeframe).map((chart) => {
    const split = (list: SignalFireRow[]) => Map.groupBy(list, (f) => trendOf(f.symbol, f.day, s.timeframe, chart) ?? "unknown");
    const shown = split(fires), real = split(live), back = split(replay);
    return {
      chart, unknown: shown.get("unknown")?.length ?? 0,
      rows: (["up", "flat", "down"] as const).map((trend) => ({
        trend, fires: shown.get(trend)?.length ?? 0, stats: statsFor(shown.get(trend) ?? [], book.horizons, () => s.read),
        ...judgeFires(book, s, real.get(trend) ?? [], back.get(trend) ?? []),
      })),
    };
  });
}

const MAX_TRIGGERS = 400;

export function signalDetail(book: SignalBookData, filter: SignalFilter, id: string, horizon: number, trendOf: TrendOf | null, now = new Date()): SignalDetail {
  const at = book.signals.findIndex((s) => s.id === id);
  if (at < 0) throw new Error("No alert watches for this signal any more.");
  const s = book.signals[at], read = () => s.read;
  const mine = (source: SignalSource) => select(book, { ...filter, source }, now).firsts.filter((f) => f.signal === at);
  const live = mine("live"), replay = mine("replay");
  const fires = filter.source === "live" ? live : replay;
  const k = book.horizons.indexOf(horizon);
  if (k < 0) throw new Error(`No ${horizon}-day returns.`);
  const path = [{ days: 0, n: fires.length, stock: 0 as number | null, expected: 0 as number | null }];
  book.horizons.forEach((days, j) => {
    const both = fires.filter((f) => f.returns[j] != null && beyondUsual(f, j) != null);
    const own = both.reduce((a, f) => a + f.returns[j]!, 0) / both.length, beyond = both.reduce((a, f) => a + beyondUsual(f, j)!, 0) / both.length;
    path.push({ days, n: both.length, stock: both.length ? own : null, expected: both.length ? own - beyond : null });
  });
  const side = s.read === "down" ? -1 : 1;
  const outcomes = fires.map((f) => beyondUsual(f, k)).filter((v): v is number => v != null).map((v) => v * side);
  const best = (a: BreakdownRow, b: BreakdownRow) => (b.stats.edge ?? b.stats.excess ?? -9) - (a.stats.edge ?? a.stats.excess ?? -9);
  return {
    signal: { ...s, ...verdicts(book)[at] }, horizon, path, spread: outcomes.length ? histogram(outcomes, binWidth(outcomes), 20) : [],
    live: statsFor(live, book.horizons, read), replay: statsFor(replay, book.horizons, read),
    byTrend: trendOf ? trendSplits(book, at, fires, trendOf) : [],
    byYear: breakdown(book, fires, horizon, (f) => f.day.slice(0, 4)).sort((a, b) => b.key.localeCompare(a.key)),
    byType: breakdown(book, fires, horizon, (f) => propertyType(book, f.symbol)).sort(best),
    byStock: breakdown(book, fires, horizon, (f) => f.symbol).sort(best),
    triggers: fires.slice(-MAX_TRIGGERS).reverse().map((f) => trigger(book, f)), totalTriggers: fires.length,
  };
}

export interface StockRow { symbol: string; name: string; type: string; fired: number; stats: HorizonStats; bySignal: { label: string; n: number; edge: number | null }[] }

/** Which names the signals work on: all signals in view added up, per name. */
export function signalStocks(book: SignalBookData, filter: SignalFilter, timeframe: string, horizon: number, now = new Date()): StockRow[] {
  const fires = select(book, filter, now).firsts.filter((f) => {
    const s = book.signals[f.signal];
    return !s.retired && (timeframe === "all" || s.timeframe === timeframe);
  });
  const names = new Map<string, SignalFireRow[]>();
  for (const f of fires) {
    const list = names.get(f.symbol);
    if (list) list.push(f);
    else names.set(f.symbol, [f]);
  }
  const k = book.horizons.indexOf(horizon);
  if (k < 0) throw new Error(`No ${horizon}-day returns.`);
  const statsOf = (list: SignalFireRow[]) => horizonStats(list.map((f) => observe(f, k, book.signals[f.signal].read)).filter((o): o is Observation => o != null), horizon);
  return [...names].map(([symbol, list]) => ({
    symbol, name: symbol.split("/").map((t) => book.stocks.get(t)?.name ?? "").filter(Boolean).join(" / "), type: propertyType(book, symbol),
    fired: list.length, stats: statsOf(list),
    bySignal: [...bySignal(list)].map(([i, own]) => {
      const st = statsOf(own);
      return { label: book.signals[i].label, n: st.nEdge, edge: st.edge };
    }).sort((a, b) => b.n - a.n),
  }));
}

export interface DashboardSignals {
  rows: (SignalInfo & SignalVerdict & { today: number; week: number; lastMs: number | null; lastDay: string | null; stats: HorizonStats[]; statsFrom: SignalSource })[];
  /** Live fires per day per signal id, repeats included, as the trigger counts are. */
  activity: { day: string; counts: Record<string, number> }[];
  /** Signals in `activity`, most fired first. */
  activitySignals: { id: string; label: string; retired: boolean }[];
  recent: SignalTrigger[];
  /** For each alert: how often each side fired in the last 30 days. */
  sides: Record<string, { label: string; n: number }[]>;
  headline: { text: string; detail: string };
  pricesTo: string;
  computedAtMs: number;
}

export interface LastSignal { id: string; label: string; read: SignalRead; atMs: number }

/** What fired last for each symbol; Direction Ranks shows it beside the direction. */
export function lastSignals(book: SignalBookData): Record<string, LastSignal> {
  const out: Record<string, LastSignal> = {};
  for (const f of book.live) {
    const atMs = f.firedAtMs ?? Date.parse(`${f.day}T21:00:00Z`), s = book.signals[f.signal];
    if (!s.retired && !(out[f.symbol]?.atMs >= atMs)) out[f.symbol] = { id: s.id, label: s.label, read: s.read, atMs };
  }
  return out;
}

/** `dayOf` turns a moment into the reader's calendar day. */
export function dashboardSignals(book: SignalBookData, dayOf: (ms: number) => string, now = new Date(), days = 90, recent = 12): DashboardSignals {
  const tf = (i: number) => book.signals[i].timeframe, read = (i: number) => book.signals[i].read;
  const judged = verdicts(book);
  const live = bySignal(book.live), liveFirsts = bySignal(firstOfEachRun(book.live, tf).firsts), replayFirsts = bySignal(firstOfEachRun(book.replay, tf).firsts);
  const today = dayOf(now.getTime()), at = (f: SignalFireRow) => f.firedAtMs ?? Date.parse(`${f.day}T21:00:00Z`);
  const weekAgo = now.getTime() - 7 * 86_400_000, monthAgo = now.getTime() - 30 * 86_400_000;

  const perDay = new Map<string, Record<string, number>>(), totals = new Map<number, number>(), sides = new Map<string, Map<number, number>>();
  for (const f of book.live) {
    const ms = at(f);
    if (ms < now.getTime() - days * 86_400_000) continue;
    const day = dayOf(ms), id = book.signals[f.signal].id;
    const counts = perDay.get(day) ?? {};
    counts[id] = (counts[id] ?? 0) + 1;
    perDay.set(day, counts);
    totals.set(f.signal, (totals.get(f.signal) ?? 0) + 1);
    if (f.alertId && ms >= monthAgo) {
      const of = sides.get(f.alertId) ?? new Map<number, number>();
      of.set(f.signal, (of.get(f.signal) ?? 0) + 1);
      sides.set(f.alertId, of);
    }
  }
  const rows = book.signals.flatMap((s, i) => {
    if (s.retired) return [];
    const fires = live.get(i) ?? [], from = judged[i].from;
    return [{
      ...s, ...judged[i], statsFrom: from, stats: statsFor((from === "live" ? liveFirsts : replayFirsts).get(i) ?? [], book.horizons, read),
      today: fires.filter((f) => dayOf(at(f)) === today).length, week: fires.filter((f) => at(f) >= weekAgo).length,
      lastMs: last(fires)?.firedAtMs ?? null, lastDay: last(fires)?.day ?? null,
    }];
  }).sort((a, b) => TF_ORDER[a.timeframe] - TF_ORDER[b.timeframe] || a.label.localeCompare(b.label));
  return {
    rows, activity: [...perDay].sort(([a], [b]) => a.localeCompare(b)).map(([day, counts]) => ({ day, counts })),
    activitySignals: [...totals].sort((a, b) => b[1] - a[1]).map(([i]) => ({ id: book.signals[i].id, label: book.signals[i].label, retired: book.signals[i].retired })),
    recent: [...book.live].sort((a, b) => at(b) - at(a)).slice(0, recent).map((f) => ({ ...trigger(book, f), repeat: f.held })),
    sides: Object.fromEntries([...sides].map(([id, m]) => [id, [...m].sort((a, b) => b[1] - a[1]).map(([i, n]) => ({ label: book.signals[i].label, n }))])),
    headline: headline(rows), pricesTo: book.pricesTo, computedAtMs: book.computedAtMs,
  };
}
