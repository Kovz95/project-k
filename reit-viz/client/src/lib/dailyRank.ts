// Daily Ranks (docs/daily-ranks-plan.md): what a setup is, and how a day's pair verdicts become one
// list. Pure (no fetch): the nightly worker (lib/dailyRankRun), the server's storage
// (server/dailyRanks), the page and the tests share it.
//
// The absolute reading (§5.2): the same judges that compare two names read ONE name against cash.
// Cash is a flat line, so the pair series ln(A / cash) is just ln A, and the kernel's scoreSeries
// takes it as is.
import {
  JUDGE_PRESETS, aggregate, assembleMatrix, getJudge, judgeHash, judgeSeriesKey, memberMatrix, orderByScore, scoreSeries,
  type CombineCfg, type JudgeDef, type JudgeSeries, type JudgeSpec,
} from "./pairRank";

import { normalizeSizes, type SizeSettings } from "./dailySizing";
import { HARSI_MAX_NAMES, HARSI_METHOD_ID, harsiRecipeKey } from "./dailyHarsi";

/** Judges that mean nothing without a second name: a multiple's level or a volatility is never
 *  "above zero" in a useful sense, so against cash they would always say the same thing. */
export const NEEDS_A_PEER: ReadonlySet<string> = new Set(["levelDiff", "volDiff"]);

/** The judges that can read a name on its own (gates always can). */
export function cashSpecs(specs: JudgeSpec[], extra?: Record<string, JudgeDef>): JudgeSpec[] {
  return specs.filter((s) => getJudge(s.id, extra) && !NEEDS_A_PEER.has(s.id));
}

const finite = (x: Float64Array): Float64Array => {
  let k = 0;
  const out = new Float64Array(x.length);
  for (let i = 0; i < x.length; i++) if (Number.isFinite(x[i])) out[k++] = x[i];
  return out.subarray(0, k);
};

export interface CashReading {
  /** −100 (down) … +100 (up). */
  score: number;
  conf: number;
  /** Judges that took part, and how many the setup has. */
  voters: number;
  of: number;
}

/**
 * One name against cash as of `endIdx` (exclusive). `own` = its ln price on the run's axis;
 * `panels[judgeSeriesKey]` = its own metric series on the same axis, for judges that read one.
 * Null when no judge can read it or the history is too short.
 */
export function cashReading(
  own: Float64Array, specs: JudgeSpec[], endIdx: number, minBars: number, confMin: number,
  panels?: Record<string, Float64Array>, combine?: CombineCfg, extra?: Record<string, JudgeDef>,
): CashReading | null {
  const use = cashSpecs(specs, extra);
  const voters = use.filter((s) => getJudge(s.id, extra)?.kind !== "gate").length;
  if (!voters) return null;
  const x = finite(own.subarray(0, endIdx));
  if (x.length < minBars) return null;
  const by = use.map((s) => {
    if (!s.series) return undefined;
    const p = panels?.[judgeSeriesKey(s.series)];
    const v = p ? finite(p.subarray(0, endIdx)) : null;
    return v && v.length >= minBars ? v : null;
  });
  const r = scoreSeries(x, use, extra, by, combine);
  if (r.conf < confMin) return null;
  const isVoter = (s: JudgeSpec) => getJudge(s.id, extra)?.kind !== "gate";
  return { score: 100 * r.s, conf: r.conf, voters: use.filter((s, i) => isVoter(s) && by[i] !== null).length, of: specs.filter(isVoter).length };
}

// ── How pairs are judged ────────────────────────────────────────────────────

const PFFO: JudgeSeries = { metric: "P/FFO (FY1)", mode: "ratio" };
const FFO: JudgeSeries = { metric: "FFO FY1 (roll-adjusted)", mode: "ratio" };
// ln(multiple A / multiple B) ÷ 0.35: cheaper outright wins, about ±0.35 for a 15% gap.
const cheaper = (weight: number): JudgeSpec => ({ id: "levelDiff", weight, sign: -1, series: PFFO, params: { scale: 0.35, k: 1 } });
const presetOf = (id: string) => JUDGE_PRESETS.find((p) => p.id === id)!;

export interface DailyMethod {
  id: string;
  label: string;
  /** One plain line: which of the two wins. */
  wins: string;
  specs: JudgeSpec[];
  confMin: number;
  /** Reads the workbook's multiples or estimates, so names without them can't be ranked. */
  needsWorkbook: boolean;
  /** t of the pair list vs the next 21 / 63 sessions on 71 workbook REITs (docs/daily-ranks-plan.md §3.1), over the
   *  month-ends `span` (default Dec 2016 to Oct 2026). */
  tested: { t21: number; t63: number; span?: string };
  /** A test of its own as well, in words. */
  testedText?: string;
  /** Names it ranks at most, when fewer than MAX_NAMES. */
  maxNames?: number;
}

/** The first eight were tested on prod's data on 2026-12-09; none reached t = 2. The ninth, your HARSI pullback
 *  (lib/dailyHarsi.ts, added 2026-12-22), reads each pair's own candles, not Pair Rank's judges. It took the same test
 *  on 2026-12-22 (a setup's own 10-year test, verify-prod what=dailyharsi, run 50948662403), and its own test
 *  (docs/long-short-candidates-plan.md §14.3) found no record either way. The first is the default. */
export const DAILY_METHODS: DailyMethod[] = [
  { id: "trend", label: "Ride relative strength", wins: "The one outperforming the other: 3 / 6 / 12-month momentum, moving averages, highs.", specs: presetOf("trend").specs, confMin: 0.5, needsWorkbook: false, tested: { t21: 0.77, t63: 0.9 } },
  { id: "breakout", label: "Catch the break", wins: "The one that just broke out against the other.", specs: presetOf("breakout").specs, confMin: 0.5, needsWorkbook: false, tested: { t21: 0.28, t63: 0.91 } },
  { id: "reversion", label: "Fade the extreme", wins: "The one that has fallen furthest behind versus their usual range.", specs: presetOf("reversion").specs, confMin: 0.3, needsWorkbook: false, tested: { t21: -0.28, t63: -0.73 } },
  { id: "valhist", label: "Cheap vs own history", wins: "The one whose P/FFO is low relative to the other, compared with their past.", specs: [{ id: "relZ", weight: 1, sign: 1, series: PFFO }, { id: "relPct", weight: 1, sign: 1, series: PFFO }], confMin: 0.5, needsWorkbook: true, tested: { t21: -0.24, t63: -0.97 } },
  { id: "cheap", label: "Cheaper outright", wins: "The lower P/FFO.", specs: [cheaper(1)], confMin: 0.5, needsWorkbook: true, tested: { t21: 0.48, t63: 0.49 } },
  { id: "revisions", label: "Estimates rising", wins: "The one whose FFO estimate is being raised faster.", specs: [{ id: "revDiff", weight: 1, sign: 1, series: FFO }], confMin: 0.5, needsWorkbook: true, tested: { t21: 0.66, t63: 0.13 } },
  { id: "strengthrev", label: "Strength + estimates", wins: "Relative strength and rising estimates, half each.", specs: [{ id: "mom", weight: 1, sign: 1 }, { id: "maTrend", weight: 1, sign: 1 }, { id: "revDiff", weight: 2, sign: 1, series: FFO }], confMin: 0.5, needsWorkbook: true, tested: { t21: 0.72, t63: 0.53 } },
  { id: "balanced", label: "Strength + value + estimates", wins: "Relative strength, a cheaper P/FFO and rising estimates, a third each.", specs: [{ id: "mom", weight: 1, sign: 1 }, { id: "maTrend", weight: 1, sign: 1 }, cheaper(1), { id: "relZ", weight: 1, sign: 1, series: PFFO }, { id: "revDiff", weight: 2, sign: 1, series: FFO }], confMin: 0.5, needsWorkbook: true, tested: { t21: 0.76, t63: 0.65 } },
  {
    id: HARSI_METHOD_ID, label: "Your HARSI pullback",
    wins: "The one whose chart against the other is in your HARSI pullback: the weekly HARSI back near 0 after a high and turning green, the trend holding, the daily HARSI at or below 0. A quarter for each part.",
    specs: [], confMin: 0.5, needsWorkbook: false, maxNames: HARSI_MAX_NAMES,
    tested: { t21: 1.03, t63: 0.24, span: "Dec 2016 to Nov 2026" },
    testedText: "Its own test, every week since 2010: pair charts in the full long setup rose 1.06% over the next three months (t 1.95, under 1.5 in each half), so no record either way; a name's own chart was in the full setup too rarely to test.",
  },
];
export const DEFAULT_METHOD = DAILY_METHODS[0];

// ── A setup ─────────────────────────────────────────────────────────────────

export type DailyGroup =
  | { kind: "workbook" }
  | { kind: "book"; side: "all" | "long" | "short" }
  /** A saved basket or an auto basket (sector, country, exchange, your tag…), read every night. */
  | { kind: "basket"; id: string }
  /** A saved filter over the workbook or the Global Universe, replayed every night. */
  | { kind: "filter"; source: "workbook" | "global"; filters: Record<string, string[]>; nations?: string[]; exchanges?: string[]; manual?: string[]; limit?: number | null };

export type GroupLevel = "economy" | "sector" | "subsector" | "industryGroup" | "industry" | "subindustry";
export const GROUP_LEVELS: GroupLevel[] = ["economy", "sector", "subsector", "industryGroup", "industry", "subindustry"];
export const GROUP_LEVEL_LABEL: Record<GroupLevel, string> = { economy: "economy", sector: "sector", subsector: "subsector", industryGroup: "industry group", industry: "industry", subindustry: "subindustry" };

export interface DailyJudging {
  /** A DAILY_METHODS id, or "saved" for a composite copied from Pair Rank. */
  id: string;
  label: string;
  /** The setup's own copy: editing the composite later doesn't change this history. */
  specs: JudgeSpec[];
  combine?: CombineCfg;
  confMin: number;
  tau: number;
}

export interface DailySetupSpec {
  group: DailyGroup;
  /** The group's name when it was picked ("Data Center REITs"). */
  groupLabel: string;
  judging: DailyJudging;
  /** Compare names only with others of the same value at this level; null = every pair. */
  within: GroupLevel | null;
  /** Sessions the pair verdicts are averaged over (1 = today's alone). */
  smooth: number;
  /** How the Sizes tab turns places into sizes. Not part of the hash: it changes no ranking. */
  sizes?: SizeSettings;
}

export const MAX_NAMES = 1000;
export const MIN_NAMES = 3;
/** Above this, past days are filled in weekly and the 10-year test covers fewer months. */
export const LARGE_NAMES = 200;
export const MIN_BARS = 252;
export const DEFAULT_SMOOTH = 5;
export const FILL_DAYS = 60;

export const judgingOf = (m: DailyMethod): DailyJudging => ({ id: m.id, label: m.label, specs: m.specs, confMin: m.confMin, tau: 0.1 });
/** The most names a judging ranks: MAX_NAMES, or fewer for your HARSI pullback (every pair a chart of its own). */
export const maxNamesOf = (j: Pick<DailyJudging, "id">): number => DAILY_METHODS.find((m) => m.id === j.id)?.maxNames ?? MAX_NAMES;

const str = (v: unknown, max = 200): string => (typeof v === "string" ? v.trim().slice(0, max) : "");
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && !!x.trim()).map((x) => x.trim()) : []);

/** Anything from the page or the database → a usable spec, or what is wrong with it. */
export function normalizeSetupSpec(v: any): { spec: DailySetupSpec } | { error: string } {
  if (!v || typeof v !== "object") return { error: "no setup" };
  const g = v.group;
  let group: DailyGroup | null = null;
  if (g?.kind === "workbook") group = { kind: "workbook" };
  else if (g?.kind === "book") group = { kind: "book", side: g.side === "long" || g.side === "short" ? g.side : "all" };
  else if (g?.kind === "basket" && str(g.id)) group = { kind: "basket", id: str(g.id) };
  else if (g?.kind === "filter") {
    const filters: Record<string, string[]> = {};
    for (const [k, x] of Object.entries(g.filters ?? {})) { const l = strs(x); if (l.length) filters[k] = l; }
    const f = { kind: "filter" as const, source: g.source === "global" ? ("global" as const) : ("workbook" as const), filters, nations: strs(g.nations), exchanges: strs(g.exchanges), manual: strs(g.manual).map((x) => x.toUpperCase()), limit: Number.isFinite(g.limit) && g.limit > 0 ? Math.floor(g.limit) : null };
    if (!Object.keys(filters).length && !f.nations.length && !f.exchanges.length && !f.manual.length) return { error: "pick at least one filter or name" };
    group = f;
  }
  if (!group) return { error: "pick a group of stocks" };
  const j = v.judging;
  const method = DAILY_METHODS.find((m) => m.id === j?.id);
  let judging: DailyJudging;
  if (method) judging = judgingOf(method);
  else {
    const specs: JudgeSpec[] = Array.isArray(j?.specs) ? j.specs.filter((s: any) => s && typeof s.id === "string" && Number.isFinite(s.weight) && (s.sign === 1 || s.sign === -1)) : [];
    if (!specs.length) return { error: "pick how pairs are judged" };
    judging = { id: "saved", label: str(j.label, 80) || "Saved judging", specs, ...(j.combine && typeof j.combine === "object" ? { combine: j.combine } : {}), confMin: Number.isFinite(j.confMin) ? j.confMin : 0.5, tau: Number.isFinite(j.tau) ? j.tau : 0.1 };
  }
  const smooth = v.smooth === 1 ? 1 : DEFAULT_SMOOTH;
  return { spec: { group, groupLabel: str(v.groupLabel, 120), judging, within: GROUP_LEVELS.includes(v.within) ? v.within : null, smooth, ...(v.sizes && typeof v.sizes === "object" ? { sizes: normalizeSizes(v.sizes) } : {}) } };
}

/** How Pair Rank's kernel computes, as part of every stretch: raised when its numbers change, so a stretch never mixes
 *  lists from two. 2 (2026-12-18): its RSI, MACD and moving averages are the alert engine's (one indicator library step
 *  4 part 3), whose RSI has no reading on a frozen ratio and whose MACD's averages start from their first SMA. */
export const DAILY_RECIPE = 2;

/** What a stretch of history shares. A change to any of it starts a new stretch, so ranks from two
 *  methods (or two groups) are never read as a stock having moved. The labels don't count. */
export function setupHash(s: DailySetupSpec): string {
  const g = s.group.kind === "filter"
    ? { ...s.group, filters: Object.entries(s.group.filters).map(([k, v]) => [k, [...v].sort()] as const).sort((a, b) => a[0].localeCompare(b[0])) }
    : s.group;
  // Recipe 1's hashes had no recipe in them (its lists are kept under those). Your HARSI pullback has no Pair Rank
  // judges: its rule and recipe go in instead (the other ways' hashes are as they were).
  const text = JSON.stringify([judgeHash(s.judging.specs, "daily", "close", MIN_BARS, s.judging.combine), s.judging.confMin, s.judging.tau, s.within, s.smooth, g, DAILY_RECIPE,
    ...(s.judging.id === HARSI_METHOD_ID ? [harsiRecipeKey()] : [])]);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16).padStart(8, "0");
}

// ── One day's list ──────────────────────────────────────────────────────────

/** One name in a day's list. Short keys: a year of these is stored per setup. */
export interface DailyRow {
  t: string;
  /** Place in the pair list, 1 = beats the others by the most. */
  r: number;
  /** Average margin over its pairs, −100 … +100 (averaged over the setup's sessions). */
  s: number;
  /** Best and worst place when each judge ranks alone. */
  lo: number;
  hi: number;
  /** Pairs won, lost, too close to call. */
  w: number;
  l: number;
  c: number;
  /** On its own: −100 (down) … +100 (up); null when no judge can read one name alone. */
  a: number | null;
  /** Annualised 60-session volatility. */
  v: number | null;
  /** Within-group setups: its group, its place there, and how many are in it. */
  g?: string;
  gr?: number;
  gn?: number;
}

export interface DailyDetail {
  /** Judge labels, in the setup's order. */
  judges: string[];
  /** Per name: the others whose daily moves match its own most closely, [other, correlation over a year]. */
  near?: Record<string, Array<[string, number]>>;
  /** Per name: strongest wins and losses [other, margin ×100], and each judge's own place. */
  names: Record<string, { win: Array<[string, number]>; lose: Array<[string, number]>; by: number[] }>;
}

export interface DailyRun {
  /** The date of the closes ranked. */
  date: string;
  /** "live" = ranked before the next session closed; "rebuilt" = filled in afterwards with today's members. */
  kind: "live" | "rebuilt";
  hash: string;
  computedAt: string;
  names: DailyRow[];
  /** Where cash (a flat line) would rank; null when names are compared within groups or can't be read alone. */
  cash: number | null;
  pairs: number;
}

export interface Dropped { t: string; why: string }

/** A session's verdicts over the canonical pairs (scorePairsAtDates). */
export interface DayVerdicts { s: ArrayLike<number>; conf: ArrayLike<number>; parts?: ArrayLike<number> }

/** Average the sessions' verdicts pair by pair: each pair's margin weighted by its confidence that day. */
export function averageDays(days: DayVerdicts[], nSpecs: number): { s: Float32Array; conf: Float32Array; parts: Float32Array } {
  const P = days[0].s.length;
  const s = new Float32Array(P), conf = new Float32Array(P), parts = new Float32Array(days[0].parts ? P * nSpecs : 0);
  for (let p = 0; p < P; p++) {
    let w = 0, x = 0;
    for (const d of days) { w += d.conf[p]; x += d.conf[p] * d.s[p]; }
    if (w > 0) { s[p] = x / w; conf[p] = w / days.length; }
    if (parts.length) for (let k = 0; k < nSpecs; k++) { let q = 0; for (const d of days) q += d.parts![p * nSpecs + k]; parts[p * nSpecs + k] = q / days.length; }
  }
  return { s, conf, parts };
}

const r1 = (x: number) => Math.round(x * 10) / 10;
const TOP = 5;

export interface RankInput {
  names: string[];
  days: DayVerdicts[];
  specs: JudgeSpec[];
  confMin: number;
  tau: number;
  /** Each name's own reading, or null. */
  alone: Array<number | null>;
  /** Cash's pair verdicts are the mirror of `alone`; pass true to place it in the list. */
  cashLine: boolean;
  vol: Array<number | null>;
  extra?: Record<string, JudgeDef>;
}

/** One group's pair verdicts → its list. `unranked` = names with no pair that could be judged. */
export function rankGroup(x: RankInput): { rows: DailyRow[]; cash: number | null; unranked: string[]; detail: DailyDetail } {
  const n = x.names.length, K = x.specs.length;
  const avg = averageDays(x.days, K);
  const m = assembleMatrix(n, [{ start: 0, s: avg.s, conf: avg.conf, parts: new Float32Array(0), whys: [], bars: new Int32Array(0) }]);
  const judged = x.names.map((_, i) => { for (let j = 0; j < n; j++) if (i !== j && m.conf[i * n + j] >= x.confMin) return true; return false; });
  const score = aggregate(m, "mean", x.tau, x.confMin);
  // Unjudged names sort last and are dropped, so the places of the rest are 1..N without gaps.
  // Rounded first: equal scores summed in another order differ by a hair, and a tie must always go by name.
  const place = (sc: number[]) => { const order = orderByScore(sc.map((v) => Math.round(v * 1e6) / 1e6), x.names).filter((i) => judged[i]); const r = new Array<number>(n).fill(0); order.forEach((i, k) => { r[i] = k + 1; }); return { order, r }; };
  const all = place(score);
  const voters = x.specs.map((s, k) => ({ k, def: getJudge(s.id, x.extra) })).filter((v) => v.def && v.def.kind !== "gate");
  const alone = avg.parts.length ? voters.map((v) => place(aggregate(memberMatrix(n, avg.parts, K, v.k, m.conf), "mean", x.tau, x.confMin)).r) : [];
  const rows: DailyRow[] = [];
  const detail: DailyDetail = { judges: voters.map((v) => v.def!.label), names: {} };
  for (const i of all.order) {
    let w = 0, l = 0, c = 0;
    const margins: Array<[string, number]> = [];
    for (let j = 0; j < n; j++) {
      if (i === j || !judged[j]) continue;
      const q = i * n + j, v = m.s[q];
      if (m.conf[q] < x.confMin || Math.abs(v) < x.tau) { c++; continue; }
      if (v > 0) w++; else l++;
      margins.push([x.names[j], Math.round(100 * v)]);
    }
    const by = alone.map((r) => r[i]);
    rows.push({ t: x.names[i], r: all.r[i], s: r1(100 * score[i]), lo: Math.min(all.r[i], ...by), hi: Math.max(all.r[i], ...by), w, l, c, a: x.alone[i] == null ? null : Math.round(x.alone[i]!), v: x.vol[i] == null ? null : Math.round(1000 * x.vol[i]!) / 1000 });
    margins.sort((p, q) => q[1] - p[1] || p[0].localeCompare(q[0]));
    detail.names[x.names[i]] = { win: margins.filter((q) => q[1] > 0).slice(0, TOP), lose: margins.filter((q) => q[1] < 0).slice(-TOP).reverse(), by };
  }
  // Cash's average margin is minus the average reading of the names: its place among their scores.
  const read = all.order.filter((i) => x.alone[i] != null);
  const cash = x.cashLine && read.length >= all.order.length / 2 && read.length > 0
    ? 1 + all.order.filter((i) => score[i] > -read.reduce((a, j) => a + x.alone[j]!, 0) / read.length / 100).length
    : null;
  return { rows, cash, unranked: x.names.filter((_, i) => !judged[i]), detail };
}

/** Lists from several groups → one list, by place within the group (first of 4 beats second of 9). */
export function poolGroups(groups: Array<{ label: string; rows: DailyRow[]; detail: DailyDetail }>): { rows: DailyRow[]; detail: DailyDetail } {
  const pct = (r: DailyRow) => (r.gr! - 1) / Math.max(1, r.gn! - 1);
  const rows = groups.flatMap((g) => g.rows.map((r) => ({ ...r, g: g.label, gr: r.r, gn: g.rows.length })))
    .sort((a, b) => pct(a) - pct(b) || b.s - a.s || a.t.localeCompare(b.t))
    .map((r, i) => ({ ...r, r: i + 1 }));
  return { rows, detail: { judges: groups[0]?.detail.judges ?? [], names: Object.assign({}, ...groups.map((g) => g.detail.names)) } };
}

// ── The absolute reading in words ───────────────────────────────────────────

export type Reading = "up" | "leanUp" | "flat" | "leanDown" | "down";
export const READING_LABEL: Record<Reading, string> = { up: "Up", leanUp: "Lean up", flat: "Flat", leanDown: "Lean down", down: "Down" };
export const readingOf = (a: number): Reading => (a >= 50 ? "up" : a >= 20 ? "leanUp" : a > -20 ? "flat" : a > -50 ? "leanDown" : "down");

/** Place on the absolute list, 1 = the most up; ties share the better place. */
export function aloneRanks(rows: DailyRow[]): Map<string, number> {
  const xs = rows.filter((r) => r.a != null).sort((p, q) => q.a! - p.a! || p.r - q.r);
  const out = new Map<string, number>();
  xs.forEach((r, i) => out.set(r.t, i > 0 && xs[i - 1].a === r.a ? out.get(xs[i - 1].t)! : i + 1));
  return out;
}
