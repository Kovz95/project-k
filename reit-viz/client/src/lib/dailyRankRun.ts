// Daily Ranks — one setup, run (docs/daily-ranks-plan.md §5, §8): resolve the group → load closes
// and the judges' own series → compare every pair as of each session wanted → lists, absolute
// readings, the monthly 10-year test and the record of the lists already stored. The scoring is Pair
// Rank's own (scorePairsAtDates = scorePairChunk per date), so with one session and no averaging the
// order equals Pair Rank's for the same names (scripts/daily-ranks.test.ts).
//
// Your HARSI pullback (lib/dailyHarsi.ts) judges each pair on its own candles instead: every pair's chart and every
// name's own are read once, on every day a list or the test needs, before the lists are made.
//
// Runs in the nightly worker (server/dailyRanks/worker.ts) against the site's own API. Reads only.
import { extraJudgesFor, loadJudgeSeries } from "@/lib/pairRankAlert";
import { resolvePipeSpecs } from "@/lib/pairRankPipe";
import { loadBars } from "@/lib/yahooBars";
import { resolveDailyGroup, type GroupMember } from "@/lib/dailyGroup";
import { getMetricSeries, getOhlcData, type TimeValue } from "@/lib/dataService";
import { fetchChartBars } from "@/lib/chartBars";
import type { OhlcBar } from "@/lib/indicators";
import { HARSI_LEAD_BARS, HARSI_METHOD_ID, harsiOwnScores, harsiPairScores } from "@/lib/dailyHarsi";
import {
  WITHIN_CONF_MIN, alignPanelTo, buildPanel, extraPanelsFor, judgeSeriesKey, pairCount, partitionLegs, scorePairsAtDates,
  type JudgeSpec,
} from "@/lib/pairRank";
import {
  FILL_DAYS, GROUP_LEVELS, GROUP_LEVEL_LABEL, LARGE_NAMES, MIN_BARS, MIN_NAMES, cashReading, cashSpecs, maxNamesOf, poolGroups, rankGroup,
  type DailyDetail, type DailyRow, type DailyRun, type DailySetupSpec, type DayVerdicts, type Dropped,
} from "@/lib/dailyRank";
import { RECORD_HORIZONS, aloneRecord, expectedModel, nextReturn, pairRecord, sizingRecord, type DailyRecord, type DailyTest, type ScoredDay } from "@/lib/dailyRankRecord";

/** A list already stored, as the record needs it. */
export interface StoredList { date: string; kind: "live" | "rebuilt"; names: Array<{ t: string; s: number; a: number | null }> }

export interface DailyJob {
  spec: DailySetupSpec;
  hash: string;
  /** New York date and minutes after midnight at the start of the run. */
  now: { date: string; mins: number };
  /** The session after a date on the NYSE calendar. */
  nextSession: (date: string) => string;
  have: StoredList[];
  /** Also run the 10-year test. */
  test: boolean;
}

export interface DailyJobOutput {
  /** The newest list last; earlier ones are days that were missing. */
  runs: DailyRun[];
  detail: DailyDetail;
  dropped: Dropped[];
  /** Company names, for names the page doesn't know. */
  labels: Record<string, string>;
  /** The finest classification each name has. */
  kinds: Record<string, string>;
  test: DailyTest | null;
  record: DailyRecord;
  ms: { load: number; score: number; test: number };
}

/** Pair-days one run may score to fill in the past, and for the test (about 0.05 ms each). The test
 *  needs two years of month-ends at least, so a group past about 570 names doesn't get one. */
const FILL_BUDGET = 3_000_000;
const TEST_BUDGET = 4_000_000;
const TEST_MONTHS = 120, MIN_TEST_MONTHS = 24;
/** A name whose last close is this many sessions behind the group's day isn't ranked on it. */
const STALE_SESSIONS = 3;
/** The same for a judge's own series (estimates are held between uploads, so a current one is never this old). */
const STALE_JUDGE_DAYS = 45;
/** Bars asked of Yahoo: the 10-year test plus its lookbacks, and no further than the workbook goes. */
const SINCE = "2010-01-01";
const MB = 1 << 20;
const MEM_BUDGET = 150 * MB;

const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
const lastOf = (p: TimeValue[] | undefined): string => (p?.length ? p[p.length - 1].time : "");

/** Days on which at least half the names have a close: one market's early bar doesn't make a new day. */
export function groupSessions(dates: string[], series: Float64Array[]): number[] {
  const need = Math.max(1, Math.ceil(series.length / 2)), out: number[] = [];
  for (let d = 0; d < dates.length; d++) { let c = 0; for (const s of series) if (Number.isFinite(s[d]) && ++c >= need) break; if (c >= need) out.push(d); }
  return out;
}

const closedLive = (date: string, now: DailyJob["now"], next: DailyJob["nextSession"]): boolean => { const n = next(date); return now.date < n || (now.date === n && now.mins < 16 * 60); };

/** Each name's daily candles as Charts draws them, the bars the Book's HARSI judge reads (POST /api/harsi-setup): the
 *  store's whole history (× the factor for a workbook name rebuilt on it), else, for a workbook name held on its own
 *  prices, the workbook's. From `from` on. A name without them gets the reason instead. */
export async function loadHarsiCandles(members: ReadonlyArray<{ t: string; inWorkbook: boolean }>, from: string): Promise<Map<string, OhlcBar[] | string>> {
  const out = new Map<string, OhlcBar[] | string>();
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(6, members.length) }, async () => {
    while (next < members.length) {
      const m = members[next++];
      try {
        let pts: Array<{ time: string; open: number; high: number; low: number; close: number }> | null = await fetchChartBars(m.t);
        if (!pts?.length && m.inWorkbook) pts = await getOhlcData(m.t, { slim: true });
        const bars = (pts ?? []).filter((p) => typeof p.time === "string" && p.time.slice(0, 10) >= from && p.close > 0)
          .map((p) => ({ time: p.time.slice(0, 10), open: p.open, high: p.high, low: p.low, close: p.close }));
        out.set(m.t, bars.length ? bars : "no daily candles for your HARSI pullback");
      } catch (e: any) {
        out.set(m.t, `no daily candles for your HARSI pullback: ${e?.message ?? String(e)}`);
      }
    }
  }));
  return out;
}

export async function runDailySetup(job: DailyJob): Promise<DailyJobOutput> {
  const t0 = Date.now();
  const { spec } = job;
  const harsi = spec.judging.id === HARSI_METHOD_ID;
  const specs: JudgeSpec[] = resolvePipeSpecs(spec.judging.specs, "close", "ratio");
  const K = specs.length;
  const members = await resolveDailyGroup(spec.group, true);
  const limit = maxNamesOf(spec.judging);
  if (members.length < MIN_NAMES) throw new Error(`the group has ${members.length} name${members.length === 1 ? "" : "s"}; ranking needs at least ${MIN_NAMES}`);
  if (members.length > limit) throw new Error(`the group has ${members.length.toLocaleString()} names; the limit is ${limit.toLocaleString()}${harsi ? " for your HARSI pullback, which reads every pair's own chart" : ""}`);
  const dropped: Dropped[] = [];

  // ── Load ──
  // Yahoo's bars for every name in one bulk read: total returns for the record, and the closes of
  // names outside the workbook. Workbook names rank on the workbook's close, as Pair Rank does.
  const closes = new Map<string, TimeValue[]>(), tr = new Map<string, TimeValue[]>();
  const alsoStored = [...new Set(job.have.flatMap((h) => h.names.map((x) => x.t)))];
  const wanting = [...new Set([...members.map((m) => m.t), ...alsoStored])], abroad = new Set(members.filter((m) => !m.inWorkbook).map((m) => m.t));
  const series = (dates: string[], v: number[] | undefined): TimeValue[] => dates.map((time, i) => ({ time, value: v?.[i] as number })).filter((p) => p.value > 0);
  await loadBars(wanting, { since: SINCE, fields: ["closes", "adjCloses"], onChunk: (rows) => {
    for (const [k, r] of Object.entries(rows)) { const t = k.toUpperCase(); tr.set(t, series(r.dates, r.adjCloses)); if (abroad.has(t)) closes.set(t, series(r.dates, r.closes)); }
  } });
  const inBook = members.filter((m) => m.inWorkbook);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(6, inBook.length) }, async () => {
    while (next < inBook.length) { const m = inBook[next++]; try { closes.set(m.t, (await getMetricSeries(m.t, "close", { slim: true })).filter((p) => p.value > 0)); } catch { /* said below */ } }
  }));
  const day = lastGroupDay([...closes.values()]);
  const current = members.filter((m) => {
    const p = closes.get(m.t) ?? [];
    if (!p.length) { dropped.push({ t: m.t, why: "no prices" }); return false; }
    const behind = day ? sessionsAfter(closes, lastOf(p), day) : 0;
    if (behind > STALE_SESSIONS) { dropped.push({ t: m.t, why: `prices stop ${lastOf(p)}` }); return false; }
    if (p.length < MIN_BARS) { dropped.push({ t: m.t, why: `only ${p.length} days of prices (needs ${MIN_BARS})` }); return false; }
    return true;
  });
  let used: GroupMember[] = current;
  let groups: Array<{ label: string; idx: number[] }>;
  if (spec.within) {
    const levelName = GROUP_LEVEL_LABEL[spec.within];
    const of = new Map(used.map((m) => [m.t, m.levels[spec.within!] ?? ""]));
    const pre = partitionLegs(used.map((m) => m.t), (t) => of.get(t) ?? "", MIN_NAMES);
    for (const t of pre.skipped.unclassified) dropped.push({ t, why: `no ${levelName}` });
    for (const t of pre.skipped.small) dropped.push({ t, why: `fewer than ${MIN_NAMES} names in ${of.get(t)}` });
    const keep = new Set(pre.groups.flatMap((g) => g.idx.map((i) => used[i].t)));
    used = used.filter((m) => keep.has(m.t));
    groups = partitionLegs(used.map((m) => m.t), (t) => of.get(t) ?? "", MIN_NAMES).groups;
    if (!groups.length) throw new Error(`no ${levelName} in this group has ${MIN_NAMES} names with enough prices`);
  } else {
    groups = [{ label: "", idx: used.map((_, i) => i) }];
  }
  if (used.length < MIN_NAMES) throw new Error(`only ${used.length} of ${members.length} names have enough current prices`);

  const legs = used.map((m) => m.t), n = legs.length;
  const judgeSeries = await loadJudgeSeries(legs, specs, "close");
  const shortOf = new Map<string, string>();
  for (const { series, closes: m } of judgeSeries.values()) for (const t of legs) {
    const p = m.get(t);
    if (!p?.length) { shortOf.set(t, `no ${series.metric}`); continue; }
    if (day && daysBetween(lastOf(p), day) > STALE_JUDGE_DAYS) { shortOf.set(t, `${series.metric} stops ${lastOf(p)}`); m.delete(t); }
    else if (p.length < MIN_BARS) shortOf.set(t, `only ${p.length} days of ${series.metric} (needs ${MIN_BARS})`);
  }
  const extra = extraJudgesFor(specs);
  const panel = buildPanel(legs, closes, true);
  const panels = judgeSeries.size ? extraPanelsFor(legs, panel.dates, judgeSeries) : {};
  const sessions = groupSessions(panel.dates, panel.series);
  if (!sessions.length) throw new Error("the names share no trading days");
  const T = panel.dates.length;
  const msLoad = Date.now() - t0, t1 = Date.now();

  // ── Scoring ──
  const confMin = spec.within ? Math.max(spec.judging.confMin, WITHIN_CONF_MIN) : spec.judging.confMin;
  const P = groups.reduce((a, g) => a + pairCount(g.idx.length), 0);
  /** Your HARSI pullback's readings, made below once the days are known: each group's pair verdicts and each name's
   *  own reading (× 100) by list end. */
  let harsiAt: { pairs: Map<{ idx: number[] }, Map<number, DayVerdicts>>; own: Map<number, Array<number | null>> } | null = null;
  const scoreGroup = (g: { idx: number[] }, ends: number[], keepParts: boolean): Map<number, DayVerdicts> => {
    if (harsiAt) { const m = harsiAt.pairs.get(g)!; return new Map(ends.map((e) => [e, m.get(e)!])); }
    const val = scorePairsAtDates({
      dates: panel.dates, series: g.idx.map((i) => panel.series[i]), panels: Object.fromEntries(Object.entries(panels).map(([k, v]) => [k, g.idx.map((i) => v[i])])),
      specs, n: g.idx.length, minBars: MIN_BARS, freq: "daily", endIdxs: ends, keepParts, combine: spec.judging.combine,
    }, extra);
    return new Map(ends.map((e, k) => [e, { s: val.s[k], conf: val.conf[k], ...(val.parts ? { parts: val.parts[k] } : {}) }]));
  };
  const canAlone = harsi || cashSpecs(specs, extra).length > 0;
  const readAlone = (i: number, end: number): number | null => harsiAt ? (harsiAt.own.get(end)?.[i] ?? null) :
    cashReading(panel.series[i], specs, end, MIN_BARS, spec.judging.confMin, Object.fromEntries(Object.entries(panels).map(([k, v]) => [k, v[i]])), spec.judging.combine, extra)?.score ?? null;
  const volAt = (i: number, end: number): number | null => {
    const x: number[] = []; let prev = NaN;
    for (let k = end - 1; k >= 0 && x.length < 61; k--) if (Number.isFinite(panel.series[i][k])) x.push(panel.series[i][k]);
    if (x.length < 41) return null;
    const d: number[] = []; for (const v of x) { if (Number.isFinite(prev)) d.push(prev - v); prev = v; }
    const m = d.reduce((a, b) => a + b, 0) / d.length;
    return Math.sqrt(d.reduce((a, b) => a + (b - m) ** 2, 0) / (d.length - 1)) * Math.sqrt(252);
  };
  /** The exclusive ends a session's list averages: itself and the group sessions before it. */
  const endsOf = (pos: number): number[] => sessions.slice(Math.max(0, pos - spec.smooth + 1), pos + 1).map((d) => d + 1);

  // Which sessions: today's list always; then the ones missing since the last stored list, or the
  // past FILL_DAYS for a new setup (weekly for a large group, fewer when even that is too much work).
  const lastPos = sessions.length - 1, runDate = panel.dates[sessions[lastPos]];
  const stored = new Set(job.have.map((h) => h.date));
  const newest = job.have.reduce((d, h) => (h.date > d ? h.date : d), "");
  if (newest > runDate) throw new Error(`the closes end ${runDate}, before the last list (${newest})`);
  const perList = Math.max(1, P * spec.smooth);
  const room = Math.max(0, Math.floor(FILL_BUDGET / perList) - 1);
  const step = newest || n <= LARGE_NAMES ? 1 : 5;
  const past: number[] = [];
  for (let p = lastPos - step; p >= 0 && past.length < room && (lastPos - p) <= FILL_DAYS; p -= step) {
    const d = panel.dates[sessions[p]];
    if (newest && d <= newest) break;
    if (!stored.has(d)) past.push(p);
  }
  const wanted = [...past.reverse(), lastPos];

  // The 10-year test's month-ends (each session's own verdicts, no averaging), and those its pair list can afford.
  const testPlan = (() => {
    if (!job.test) return null;
    const since = `${+runDate.slice(0, 4) - 10}${runDate.slice(4)}`;
    const monthEnds: number[] = [];
    for (let p = MIN_BARS; p < sessions.length - 1; p++) { const a = panel.dates[sessions[p]], b = panel.dates[sessions[p + 1]]; if (a >= since && a.slice(0, 7) !== b.slice(0, 7)) monthEnds.push(sessions[p] + 1); }
    const months = Math.min(TEST_MONTHS, monthEnds.length), afford = Math.floor(TEST_BUDGET / Math.max(1, P));
    return { monthEnds, months, pairEnds: afford >= MIN_TEST_MONTHS ? monthEnds.slice(-Math.min(months, afford)) : [] };
  })();

  if (harsi) {
    const ends = [...new Set([...wanted.flatMap(endsOf), ...(testPlan ? testPlan.monthEnds.slice(-testPlan.months) : [])])].sort((x, y) => x - y);
    const days = ends.map((e) => panel.dates[e - 1]);
    const candles = await loadHarsiCandles(used, panel.dates[Math.max(0, ends[0] - 1 - HARSI_LEAD_BARS)]);
    const bars = legs.map((t) => { const c = candles.get(t); if (typeof c === "string") shortOf.set(t, c); return Array.isArray(c) ? c : null; });
    const own = harsiOwnScores(legs, bars, days);
    harsiAt = {
      pairs: new Map(groups.map((g) => {
        const v = harsiPairScores(g.idx.map((i) => legs[i]), g.idx.map((i) => bars[i]), days);
        return [g, new Map(ends.map((e, k) => [e, { s: v.s[k], conf: v.conf[k] }]))] as const;
      })),
      own: new Map(ends.map((e, k) => [e, own[k]])),
    };
  }

  const runs: DailyRun[] = [];
  let detail: DailyDetail = { judges: [], names: {} };
  const unranked = new Set<string>();
  const perEnd = P * (K + 2) * 4;
  const batch = Math.max(1, Math.floor(MEM_BUDGET / Math.max(1, perEnd * spec.smooth)));
  const computedAt = new Date().toISOString();
  for (let b = 0; b < wanted.length; b += batch) {
    const some = wanted.slice(b, b + batch);
    const ends = [...new Set(some.flatMap(endsOf))].sort((x, y) => x - y);
    const verdicts = groups.map((g) => scoreGroup(g, ends, true));
    for (const pos of some) {
      const mine = endsOf(pos), at = sessions[pos] + 1;
      const alone = legs.map((_, i) => { if (!canAlone) return null; const v = mine.map((e) => readAlone(i, e)).filter((x): x is number => x != null); return v.length ? v.reduce((x, y) => x + y, 0) / v.length : null; });
      const vol = legs.map((_, i) => volAt(i, at));
      const parts = groups.map((g, gi) => ({ label: g.label, ...rankGroup({ names: g.idx.map((i) => legs[i]), days: mine.map((e) => verdicts[gi].get(e)!), specs, confMin, tau: spec.judging.tau, alone: g.idx.map((i) => alone[i]), cashLine: canAlone && !spec.within, vol: g.idx.map((i) => vol[i]), extra }) }));
      const one = spec.within ? poolGroups(parts) : { rows: parts[0].rows, detail: parts[0].detail };
      const date = panel.dates[sessions[pos]];
      runs.push({ date, kind: pos === lastPos && closedLive(date, job.now, job.nextSession) ? "live" : "rebuilt", hash: job.hash, computedAt, names: one.rows, cash: spec.within ? null : parts[0].cash, pairs: parts.reduce((q, p) => q + pairCount(p.rows.length), 0) });
      if (pos === lastPos) { detail = one.detail; for (const p of parts) for (const t of p.unranked) unranked.add(t); }
    }
  }
  detail.near = nearest(legs.filter((t) => !unranked.has(t)), panel, sessions);
  for (const t of unranked) dropped.push({ t, why: shortOf.get(t) ?? "too little history shared with the others" });
  if (!runs[runs.length - 1].names.length) throw new Error(`no pair could be judged by "${spec.judging.label}": ${[...shortOf.values()][0] ?? "too little history"}`);
  const msScore = Date.now() - t1, t2 = Date.now();

  // ── What the stocks did next: total returns where Yahoo has them, else the close. ──
  const retNames = [...new Set([...legs, ...alsoStored])];
  for (const t of retNames) if (!tr.get(t)?.length) tr.set(t, closes.get(t) ?? []);
  const ln = new Map(retNames.map((t, i) => [t, i]));
  const rets = alignPanelTo(panel.dates, buildPanel(retNames, tr, true));
  const at = new Map(panel.dates.map((d, i) => [d, i]));

  // A list made live stands, as it does in storage: a later rerun of the same day doesn't replace it.
  const keepLive = new Set(job.have.filter((h) => h.kind === "live" && runs.some((r) => r.date === h.date && r.kind !== "live")).map((h) => h.date));
  const lists: StoredList[] = [...job.have.filter((h) => keepLive.has(h.date) || !runs.some((r) => r.date === h.date)), ...runs.filter((r) => !keepLive.has(r.date)).map((r) => ({ date: r.date, kind: r.kind, names: r.names.map((x) => ({ t: x.t, s: x.s, a: x.a })) }))];
  const scored = (kind: "live" | "rebuilt", h: number): ScoredDay[] => lists.filter((l) => l.kind === kind && at.has(l.date)).sort((x, y) => x.date.localeCompare(y.date))
    .map((l) => ({ date: l.date, s: l.names.map((x) => x.s), a: l.names.map((x) => x.a), r: l.names.map((x) => { const i = ln.get(x.t); return i === undefined ? null : nextReturn(rets[i], at.get(l.date)!, h); }) }))
    .filter((d) => d.r.some((x) => x != null));
  const record: DailyRecord = { at: computedAt, hash: job.hash, live: {}, rebuilt: {}, liveFrom: lists.filter((l) => l.kind === "live").map((l) => l.date).sort()[0] ?? null };
  for (const h of RECORD_HORIZONS) for (const kind of ["live", "rebuilt"] as const) { const days = scored(kind, h); record[kind][h] = { pair: pairRecord(days, h - 1), alone: aloneRecord(days, h - 1), days: days.length }; }

  // ── The 10-year test: month-ends, each session's own verdicts (no averaging). ──
  let test: DailyTest | null = null;
  if (testPlan) {
    const { monthEnds, months, pairEnds } = testPlan;
    const pairAt = new Map<number, Array<number | null>>();
    if (pairEnds.length) {
      const size = Math.max(1, Math.floor(MEM_BUDGET / Math.max(1, P * 8)));
      for (let b = 0; b < pairEnds.length; b += size) {
        const some = pairEnds.slice(b, b + size), v = groups.map((g) => scoreGroup(g, some, false));
        for (const e of some) {
          const out: Array<number | null> = legs.map(() => null);
          groups.forEach((g, gi) => { for (const r of rankGroup({ names: g.idx.map((i) => legs[i]), days: [v[gi].get(e)!], specs, confMin, tau: spec.judging.tau, alone: g.idx.map(() => null), cashLine: false, vol: g.idx.map(() => null), extra }).rows) out[legs.indexOf(r.t)] = r.s; });
          pairAt.set(e, out);
        }
      }
    }
    const days = (h: number): ScoredDay[] => monthEnds.slice(-months).map((e) => ({ date: panel.dates[e - 1], s: pairAt.get(e) ?? legs.map(() => null), a: aloneAt(e), r: legs.map((_, i) => nextReturn(rets[i], e - 1, h)) })).filter((d) => d.r.some((x) => x != null));
    const aloneMemo = new Map<number, Array<number | null>>();
    const aloneAt = (e: number) => { let v = aloneMemo.get(e); if (!v) { v = canAlone ? legs.map((_, i) => readAlone(i, e)) : legs.map(() => null); aloneMemo.set(e, v); } return v; };
    const one = (h: number, lag: number) => { const d = days(h); return { pair: pairRecord(d, lag), alone: aloneRecord(d, lag), model: canAlone ? expectedModel(d) : null }; };
    const dates = monthEnds.slice(-months).map((e) => panel.dates[e - 1]);
    // Uncapped by volume: today's volume says nothing about what could be traded ten years ago.
    const sizing = pairEnds.length ? sizingRecord(monthEnds.slice(-months).filter((e) => pairAt.has(e)).map((e) => ({ date: panel.dates[e - 1], s: pairAt.get(e)!, a: aloneAt(e), v: legs.map((_, i) => volAt(i, e)), r: legs.map((_, i) => nextReturn(rets[i], e - 1, 21)) })).filter((d) => d.r.some((x) => x != null)), spec.judging.tau) : null;
    test = { at: computedAt, hash: job.hash, names: n, from: dates[0] ?? null, to: dates[dates.length - 1] ?? null, months, h21: one(21, 1), h63: one(63, 3), sizing };
  }

  const finest = (m: GroupMember) => [...GROUP_LEVELS].reverse().map((k) => m.levels[k]).find(Boolean) ?? "";
  return { runs, detail, dropped, labels: Object.fromEntries(members.map((m) => [m.t, m.name])), kinds: Object.fromEntries(members.map((m) => [m.t, finest(m)])), test, record, ms: { load: msLoad, score: msScore, test: Date.now() - t2 } };
}

const NEAR_AT = 0.7, NEAR_KEEP = 8, NEAR_SESSIONS = 252;
/** Each name's closest companions: correlation of daily moves over the last year of the group's sessions. */
export function nearest(names: string[], panel: { legs: string[]; series: Float64Array[] }, sessions: number[]): Record<string, Array<[string, number]>> {
  const days = sessions.slice(-NEAR_SESSIONS - 1), at = new Map(panel.legs.map((t, i) => [t, i])), kept: string[] = [], z: Float64Array[] = [];
  for (const t of names) {
    const s = panel.series[at.get(t)!], d = new Float64Array(days.length - 1);
    let have = 0, prev = NaN, sum = 0;
    // A session without a close carries no move; the next close carries both.
    days.forEach((i, k) => { const v = s[i]; if (!Number.isFinite(v)) return; if (k && Number.isFinite(prev)) { d[k - 1] = v - prev; sum += d[k - 1]; have++; } prev = v; });
    if (have < NEAR_SESSIONS / 2) continue;
    const m = sum / d.length; let q = 0;
    for (let k = 0; k < d.length; k++) { d[k] -= m; q += d[k] * d[k]; }
    if (!(q > 0)) continue;
    const r = 1 / Math.sqrt(q);
    for (let k = 0; k < d.length; k++) d[k] *= r;
    kept.push(t); z.push(d);
  }
  const all: Array<Array<[string, number]>> = kept.map(() => []);
  for (let i = 0; i < kept.length; i++) for (let j = i + 1; j < kept.length; j++) { let c = 0; const a = z[i], b = z[j]; for (let k = 0; k < a.length; k++) c += a[k] * b[k]; if (c >= NEAR_AT) { const x = Math.round(100 * c) / 100; all[i].push([kept[j], x]); all[j].push([kept[i], x]); } }
  const out: Record<string, Array<[string, number]>> = {};
  all.forEach((l, i) => { if (l.length) out[kept[i]] = l.sort((p, q) => q[1] - p[1] || p[0].localeCompare(q[0])).slice(0, NEAR_KEEP); });
  return out;
}

/** The newest day at least half the names have a close on. */
function lastGroupDay(series: TimeValue[][]): string | null {
  const lasts = series.filter((s) => s.length).map((s) => lastOf(s)).sort();
  return lasts.length ? lasts[Math.floor((lasts.length - 1) / 2)] : null;
}

/** Sessions of the group between a name's last close and the group's day. */
function sessionsAfter(closes: Map<string, TimeValue[]>, last: string, day: string): number {
  if (last >= day) return 0;
  let best: TimeValue[] = [];
  for (const s of closes.values()) if (lastOf(s) >= day && s.length > best.length) best = s;
  let k = 0;
  for (let i = best.length - 1; i >= 0 && best[i].time > last; i--) if (best[i].time <= day) k++;
  return k;
}
export type { DailyRow };
