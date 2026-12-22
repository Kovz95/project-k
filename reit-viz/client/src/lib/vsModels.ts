// Weekly Ranks › Vs models: your ranking against the app's automated rankings (the Rank
// Matrix models). Pure. A "model run" is the models' percentiles for the ranking's names
// at one date: either run that day ("live") or rebuilt at a past month-end from each
// model's point-in-time history ("rebuilt", data up to that month-end only).
import { NOT_COUNTED, buildMatrix, type RMColKey, type RMColumn, type RMRow } from "./rankMatrix";
import { scoreRanking, type Bucket, type Horizon, type PriceBook, type RankingScore } from "./rankScorecard";
import { pointOnOrBefore, weekKey, type RankPoint } from "./rankTrends";

/** The models' consensus: equal-weight average percentile of the directional models
 *  (Level proximity says where support is, not a view, so it's shown but not counted; your HARSI pullback is shown but
 *  not counted either, rankMatrix NOT_COUNTED). */
export const CONSENSUS = "consensus" as const;
/** A saved Daily Ranks list (docs/daily-ranks-plan.md): its own nightly job makes it, so it isn't one
 *  of the models, isn't stored with their readings, and isn't in the consensus. */
export const DAILY = "daily" as const;
export type ModelKey = RMColKey | typeof CONSENSUS | typeof DAILY;

/** One day of a Daily Ranks list: place by name among the `n` ranked, 1 = beats the others by the most. */
export interface DailyDay { date: string; kind: "live" | "rebuilt"; n: number; places: Record<string, number> }

export interface ModelRun {
  date: string;
  /** Data mode the models ran in (their inputs differ by mode). */
  mode: string;
  kind: "live" | "rebuilt";
  /** When it was computed (ISO). */
  at: string;
  cols: RMColKey[];
  /** Per name: [consensus, then one percentile per column in `cols`], rounded; −1 = none. */
  rows: Record<string, number[]>;
  /** Who ran it: you (the Run button) or the server's nightly job. Absent = you. */
  by?: "you" | "nightly";
  /** The Daily Ranks list as it stood that day. Added when the page reads the runs (withDaily), never saved. */
  daily?: DailyDay;
}
/** The nightly job's last run, stored with its readings. */
export interface NightlyStatus {
  at: string;
  /** NY trading date it ran for. */
  date: string;
  summary: string;
  /** Per ranking key: "ok · 58 names · 2m 3s" or the error. */
  rankings: Record<string, string>;
}
export interface ModelRunsBlob {
  v: 1;
  runs: Record<string, ModelRun[]>;
  /** The settings (RMSettings) of your last run: the nightly job reuses them. */
  settings?: unknown;
  /** Only in the nightly store. */
  status?: NightlyStatus;
}
export const RUNS_KEEP = 60;
export const emptyRunsBlob = (): ModelRunsBlob => ({ v: 1, runs: {} });

const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;
export function normalizeRunsBlob(v: unknown): ModelRunsBlob {
  const out = emptyRunsBlob();
  const src = v as { runs?: unknown; settings?: unknown; status?: unknown } | null;
  if (src?.settings && typeof src.settings === "object") out.settings = src.settings;
  const st = src?.status as NightlyStatus | undefined;
  if (st && typeof st === "object" && typeof st.at === "string" && typeof st.summary === "string") {
    out.status = { at: st.at, date: typeof st.date === "string" ? st.date : "", summary: st.summary, rankings: st.rankings && typeof st.rankings === "object" ? st.rankings : {} };
  }
  const runs = src?.runs;
  if (!runs || typeof runs !== "object") return out;
  for (const [key, list] of Object.entries(runs as Record<string, unknown>)) {
    if (!Array.isArray(list)) continue;
    const ok = list.filter((r): r is ModelRun => !!r && typeof r === "object" && ISO_RE.test((r as ModelRun).date) && Array.isArray((r as ModelRun).cols) && !!(r as ModelRun).rows && typeof (r as ModelRun).rows === "object");
    if (ok.length) out.runs[key] = ok.map((r) => ({ ...r, kind: r.kind === "rebuilt" ? "rebuilt" : "live", mode: typeof r.mode === "string" ? r.mode : "", by: r.by === "nightly" ? "nightly" : "you" }));
  }
  return out;
}

/** Your runs and the nightly job's, one per date + mode: a live run beats a rebuilt one;
 *  between two of the same kind the later-computed wins (the nightly run after the close
 *  has the day's final bar; a run of yours after it is newer still). Sorted by date. */
export function mergeRuns(...lists: ModelRun[][]): ModelRun[] {
  const best = new Map<string, ModelRun>();
  for (const list of lists) for (const r of list) {
    const k = `${r.date}|${r.mode}`, cur = best.get(k);
    if (!cur || (cur.kind === "rebuilt" && r.kind === "live") || (cur.kind === r.kind && r.at > cur.at)) best.set(k, r);
  }
  return [...best.values()].sort((a, b) => a.date.localeCompare(b.date) || a.mode.localeCompare(b.mode)).slice(-RUNS_KEEP);
}

/** Add runs: same date + mode replaces (a live run beats a rebuilt one for the same date);
 *  keep the latest RUNS_KEEP by date. */
export function addRuns(list: ModelRun[], add: ModelRun[]): ModelRun[] {
  let out = list.slice();
  for (const r of add) {
    const same = out.find((x) => x.date === r.date && x.mode === r.mode);
    if (same && same.kind === "live" && r.kind === "rebuilt") continue;
    out = [...out.filter((x) => !(x.date === r.date && x.mode === r.mode)), r];
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.mode.localeCompare(b.mode)).slice(-RUNS_KEEP);
}

/** Directional columns count toward the consensus, but those shown and never counted (your HARSI pullback). */
export const consensusCols = (cols: RMColKey[]): RMColKey[] => cols.filter((k) => k !== "level" && !NOT_COUNTED.has(k));

/** Matrix rows → a compact run. */
export function runFromRows(rows: RMRow[], cols: RMColKey[], date: string, mode: string, kind: ModelRun["kind"], at: string, by: ModelRun["by"] = "you"): ModelRun {
  const out: Record<string, number[]> = {};
  for (const r of rows) {
    if (!Object.keys(r.cells).length) continue;
    out[r.name] = [r.agreement == null ? -1 : Math.round(r.agreement), ...cols.map((k) => (r.cells[k] ? Math.round(r.cells[k]!.pct) : -1))];
  }
  return { date, mode, kind, at, cols, rows: out, by };
}

/** Build a run from columns (live: today's cells; rebuilt: values at a month-end). */
export function buildRun(names: string[], columns: RMColumn[], date: string, mode: string, kind: ModelRun["kind"], at: string, minHave = 3, by: ModelRun["by"] = "you"): ModelRun {
  const cols = columns.map((c) => c.k);
  const rows = buildMatrix(names, columns, consensusCols(cols), minHave);
  return runFromRows(rows, cols, date, mode, kind, at, by);
}

/** A model's percentile for a name in a run (null = none). */
export function pctOf(run: ModelRun, t: string, k: ModelKey): number | null {
  if (k === DAILY) { const p = run.daily?.places[t], n = run.daily?.n ?? 0; return p == null ? null : n > 1 ? 100 * (1 - (p - 1) / (n - 1)) : 50; }
  const row = run.rows[t];
  if (!row) return null;
  const i = k === CONSENSUS ? 0 : run.cols.indexOf(k) + 1;
  if (i < 0 || (k !== CONSENSUS && i === 0)) return null;
  const v = row[i];
  return v == null || v < 0 ? null : v;
}
export const runHas = (run: ModelRun, k: ModelKey): boolean => (k === DAILY ? !!run.daily : k === CONSENSUS || run.cols.includes(k));

/** A list up to this much older than a reading still stands for it: past days of large groups are filled in weekly. */
const DAILY_LAG_MS = 7 * 86_400_000;
/** Give each reading the newest list made from closes on or before its date. */
export function withDaily(runs: readonly ModelRun[], days: readonly DailyDay[]): ModelRun[] {
  const asc = [...days].sort((a, b) => a.date.localeCompare(b.date));
  return runs.map((r) => {
    let day: DailyDay | undefined;
    for (const d of asc) if (d.date <= r.date) day = d; else break;
    return day && Date.parse(r.date) - Date.parse(day.date) <= DAILY_LAG_MS ? { ...r, daily: day } : r;
  });
}

/** Average ranks (1 = smallest), ties share. */
function avgRanks(xs: number[]): number[] {
  const idx = xs.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
  const out = new Array<number>(xs.length);
  for (let r = 0; r < idx.length;) {
    let q = r; while (q + 1 < idx.length && idx[q + 1].v === idx[r].v) q++;
    for (let z = r; z <= q; z++) out[idx[z].i] = (r + q) / 2 + 1;
    r = q + 1;
  }
  return out;
}
function pearson(a: number[], b: number[]): number | null {
  const n = a.length;
  if (n < 3) return null;
  const ma = a.reduce((s, v) => s + v, 0) / n, mb = b.reduce((s, v) => s + v, 0) / n;
  let sab = 0, saa = 0, sbb = 0;
  for (let i = 0; i < n; i++) { sab += (a[i] - ma) * (b[i] - mb); saa += (a[i] - ma) ** 2; sbb += (b[i] - mb) ** 2; }
  return saa > 0 && sbb > 0 ? sab / Math.sqrt(saa * sbb) : null;
}
export function spearmanRho(a: number[], b: number[]): number | null {
  return pearson(avgRanks(a), avgRanks(b));
}

/** How closely a model agrees with your order: Spearman over the names both rank
 *  (+1 = same order, 0 = unrelated, −1 = reversed). Needs 5+ names in common. */
export function agreementWith(order: readonly string[], run: ModelRun, k: ModelKey): { rho: number | null; n: number } {
  const you: number[] = [], model: number[] = [];
  order.forEach((t, i) => { const p = pctOf(run, t, k); if (p != null) { you.push(order.length - i); model.push(p); } });
  return { rho: you.length >= 5 ? spearmanRho(you, model) : null, n: you.length };
}

/** A model's order of your names: the names it scored, highest percentile first. */
export function modelOrder(order: readonly string[], run: ModelRun, k: ModelKey): string[] {
  const pos = new Map(order.map((t, i) => [t, i]));
  return order.filter((t) => pctOf(run, t, k) != null)
    .sort((a, b) => (pctOf(run, b, k)! - pctOf(run, a, k)!) || pos.get(a)! - pos.get(b)!);
}

export interface Disagreement {
  ticker: string;
  /** Your rank among the names the consensus covers (1 = top). */
  yourRank: number;
  /** The consensus rank among the same names. */
  modelRank: number;
  /** modelRank − yourRank: + = you rank it higher than the models do. */
  gap: number;
}
/** Your rank vs the models' consensus rank, over the names both cover. */
export function disagreements(order: readonly string[], run: ModelRun, k: ModelKey = CONSENSUS): Disagreement[] {
  const common = order.filter((t) => pctOf(run, t, k) != null);
  const mOrder = modelOrder(common, run, k);
  const mRank = new Map(mOrder.map((t, i) => [t, i + 1]));
  return common.map((t, i) => ({ ticker: t, yourRank: i + 1, modelRank: mRank.get(t)!, gap: mRank.get(t)! - (i + 1) }));
}

/** Every model's rank of each of your names (within the names that model covers). */
export function ranksByModel(order: readonly string[], run: ModelRun): Map<ModelKey, Map<string, number>> {
  const out = new Map<ModelKey, Map<string, number>>();
  for (const k of [CONSENSUS as ModelKey, ...run.cols, ...(run.daily ? [DAILY] : [])]) out.set(k, new Map(modelOrder(order, run, k).map((t, i) => [t, i + 1])));
  return out;
}

// ── History ────────────────────────────────────────────────────────────────

/** The month-end dates (last trading day of each month) from the month of `from`
 *  through the last COMPLETE month before `today`. */
export function monthEndsSince(tradingDates: readonly string[], from: string, today: string): string[] {
  const curYm = today.slice(0, 7), fromYm = from.slice(0, 7);
  const byYm = new Map<string, string>();
  for (const d of tradingDates) { const ym = d.slice(0, 7); if (ym >= fromYm && ym < curYm && (!byYm.has(ym) || d > byYm.get(ym)!)) byYm.set(ym, d); }
  return [...byYm.values()].sort();
}

/** Point-in-time values at a month-end from a model's history (keyed by month). */
export function histAt(hist: Map<string, Map<string, number>> | undefined, monthEnd: string): Map<string, number> | null {
  return hist?.get(monthEnd.slice(0, 7)) ?? null;
}

/** Your order on a date: the latest recorded point on or before it (snapshot or automatic). */
export function yourOrderOn(points: readonly RankPoint[], date: string): string[] | null {
  return pointOnOrBefore(points, date)?.order ?? null;
}

export interface AgreementSeries { dates: string[]; kinds: Array<ModelRun["kind"]>; by: Array<NonNullable<ModelRun["by"]>>; daily: Array<DailyDay | null>; series: Map<ModelKey, Array<number | null>> }
/** For each run (one per date, this mode), each model's agreement with your order as it
 *  stood that day. Runs before your first recorded point are skipped. */
export function agreementOverTime(points: readonly RankPoint[], runs: readonly ModelRun[], keys: ModelKey[]): AgreementSeries {
  const dates: string[] = [], kinds: Array<ModelRun["kind"]> = [], by: AgreementSeries["by"] = [], daily: AgreementSeries["daily"] = [];
  const series = new Map<ModelKey, Array<number | null>>(keys.map((k) => [k, []]));
  for (const run of runs) {
    const order = yourOrderOn(points, run.date);
    if (!order || order.length < 5) continue;
    dates.push(run.date); kinds.push(run.kind); by.push(run.by ?? "you"); daily.push(run.daily ?? null);
    for (const k of keys) series.get(k)!.push(runHas(run, k) ? agreementWith(order, run, k).rho : null);
  }
  return { dates, kinds, by, daily, series };
}

/** One run per ISO week (the latest), so overlapping windows don't count many times. */
export function weeklyRuns(runs: readonly ModelRun[]): ModelRun[] {
  const byWeek = new Map<string, ModelRun>();
  for (const r of [...runs].sort((a, b) => a.date.localeCompare(b.date))) byWeek.set(weekKey(r.date), r);
  return [...byWeek.values()];
}

export interface HeadToHead {
  date: string;
  kind: ModelRun["kind"];
  by: NonNullable<ModelRun["by"]>;
  /** Names both ranked and priced at both ends. */
  n: number;
  you: RankingScore;
  model: RankingScore;
}
/** You vs one model on one date: both orders scored on the SAME names over the same window. */
export function headToHead(points: readonly RankPoint[], run: ModelRun, k: ModelKey, h: Horizon, pb: PriceBook, bucket: Bucket): HeadToHead | null {
  const order = yourOrderOn(points, run.date);
  if (!order || !runHas(run, k)) return null;
  const common = order.filter((t) => pctOf(run, t, k) != null);
  if (common.length < 4) return null;
  const you = scoreRanking(common, run.date, h, pb, bucket);
  if (!you.window) return null;
  const model = scoreRanking(modelOrder(common, run, k), run.date, h, pb, bucket);
  return { date: run.date, kind: k === DAILY ? run.daily!.kind : run.kind, by: k === DAILY ? "nightly" : run.by ?? "you", n: you.n, you, model };
}

export interface VsSummary {
  k: ModelKey;
  dates: number;
  youSpread: number | null; modelSpread: number | null;
  youIc: number | null; modelIc: number | null;
  /** Dates where your top-minus-bottom beat the model's (on the same names). */
  youWon: number;
  rows: HeadToHead[];
}
const avg = (xs: Array<number | null>): number | null => { const v = xs.filter((x): x is number => x != null && Number.isFinite(x)); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
export function summarizeVs(points: readonly RankPoint[], runs: readonly ModelRun[], k: ModelKey, h: Horizon, pb: PriceBook, bucket: Bucket): VsSummary {
  const rows = weeklyRuns(runs).map((r) => headToHead(points, r, k, h, pb, bucket)).filter((x): x is HeadToHead => !!x && x.you.spread != null && x.model.spread != null);
  return {
    k, dates: rows.length, rows,
    youSpread: avg(rows.map((r) => r.you.spread)), modelSpread: avg(rows.map((r) => r.model.spread)),
    youIc: avg(rows.map((r) => r.you.ic)), modelIc: avg(rows.map((r) => r.model.ic)),
    youWon: rows.filter((r) => r.you.spread! > r.model.spread!).length,
  };
}
