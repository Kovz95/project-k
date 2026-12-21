// Long/Short Book correlation kernel (pages/Book.tsx). PURE: no DOM, no React,
// no `@/` imports, so it runs inside a Web Worker and under `npx tsx`
// (scripts/test-book-corr.ts).
//
// For each "focus" name (every long, every short, plus a quick-lookup name) it
// ranks the most correlated names in the candidate set, and it builds the
// focus × focus matrix the page reads hedges and overlaps from. It can also list
// the most correlated pairs among the candidates.
//
// Method — the same rules as the Correlation page's group runs (lib/groupMatrix):
//   - log returns of closes, on one axis = the union of every name's bar dates,
//     cut to the last `window` bars;
//   - a return runs from the name's OWN previous bar, so a local holiday doesn't
//     drop the next day's move;
//   - pairwise overlap: each pair uses the bars both names have.
// Differences: dates are epoch days (Int32Array) so thousands of names clone
// cheaply into a worker, and a neighbour needs real overlap (half the window,
// at least MIN_OVERLAP bars): a thin overlap can print ρ 0.95 by luck and would
// crowd a top-5 list.

export interface BookSeries {
  /** Unique key, the upper-case symbol. */
  label: string;
  /** Bar dates as days since 1970-01-01, ascending. */
  days: ArrayLike<number>;
  /** Closes aligned with `days` (NaN = no bar). */
  values: ArrayLike<number>;
}

export interface BookCorrTask {
  series: BookSeries[];
  /** Names to rank neighbours for. Missing labels are skipped (reported in tooShort). */
  focus: string[];
  /** Names eligible as neighbours; default = every series. Focus names may be in it. */
  candidates?: string[];
  /** Bars in the lookback (of `freq`). */
  window: number;
  freq: "daily" | "weekly";
  /** Neighbours kept per focus name. */
  topK: number;
  /** Also list the most correlated candidate pairs when there are at most this many candidates (0 = never). */
  pairsMaxNames?: number;
  /** Pairs to keep in that list. */
  pairsTop?: number;
}

export interface Neighbor { label: string; rho: number; n: number }
export interface BookPair { a: string; b: string; rho: number; n: number }

export interface BookCorrResult {
  /** Focus label → most correlated candidates, highest ρ first (never itself). */
  neighbors: Record<string, Neighbor[]>;
  /** Focus labels that had data, in task order. */
  focusLabels: string[];
  /** Row-major F×F ρ between focus names (NaN = too little overlap; diagonal 1). */
  focusRho: number[];
  /** Row-major F×F overlapping return counts. */
  focusN: number[];
  /** Per candidate (focus names included): its ρ with each focus name, in focusLabels order (NaN = too little
   *  overlap, or itself). The Book's Find tab reads a candidate's ρ with the other leg from it. */
  candidateRho: Record<string, number[]>;
  /** Most correlated candidate pairs, or null when skipped (too many names). */
  topPairs: BookPair[] | null;
  /** Candidates that had data. */
  candidateCount: number;
  /** Names with no or too little data in the window. */
  tooShort: string[];
  /** Return observations on the axis (window − 1 for a full window). */
  observations: number;
  /** Minimum overlap a correlation needed. */
  minOverlap: number;
  dateRange: { from: string; to: string };
  freq: "daily" | "weekly";
  /** The return axis as epoch days (a return at t ends on axisDays[t]; t = 0 has none). */
  axisDays: number[];
  /** Per focus label, in focusLabels order: log returns on the axis (NaN = no return
   *  that bar). The long leg vs short leg figures are built from these (legReturns). */
  focusReturns: Float64Array[];
}

export const MIN_OVERLAP = 10;

const DAY_MS = 86_400_000;

/** Days since 1970-01-01 of an ISO date (NaN when unparseable). */
export function isoToDay(iso: string): number {
  const t = Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);
  return Number.isFinite(t) ? Math.round(t / DAY_MS) : NaN;
}

export function dayToIso(day: number): string {
  return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

/** Friday of the day's week; a weekend bar folds back to the Friday before (lib/groupMatrix weekEnding). */
export function weekEndingDay(day: number): number {
  const dow = (((day + 4) % 7) + 7) % 7; // 1970-01-01 was a Thursday; 0 = Sunday
  const shift = dow === 6 ? -1 : dow === 0 ? -2 : 5 - dow;
  return day + shift;
}

/** Last bar of each week, dated that week's Friday. */
export function toWeeklySeries(s: BookSeries): BookSeries {
  const days: number[] = [];
  const values: number[] = [];
  for (let i = 0; i < s.days.length; i++) {
    const v = s.values[i];
    if (!(v === v)) continue;
    const w = weekEndingDay(s.days[i]);
    if (days[days.length - 1] === w) values[values.length - 1] = v;
    else { days.push(w); values.push(v); }
  }
  return { label: s.label, days, values };
}

function corr(x: Float64Array, y: Float64Array): { rho: number; n: number } {
  let n = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
  for (let t = 0; t < x.length; t++) {
    const a = x[t], b = y[t];
    if (a !== a || b !== b) continue;
    n++; sx += a; sy += b; sxx += a * a; syy += b * b; sxy += a * b;
  }
  if (n < 3) return { rho: NaN, n };
  const vx = sxx - (sx * sx) / n, vy = syy - (sy * sy) / n;
  const den = Math.sqrt(vx * vy);
  return { rho: den > 0 ? (sxy - (sx * sy) / n) / den : NaN, n };
}

function keepTop<T extends { rho: number }>(list: T[], item: T, k: number): void {
  if (k <= 0) return;
  if (list.length === k && !(item.rho > list[k - 1].rho)) return;
  let i = list.length;
  while (i > 0 && item.rho > list[i - 1].rho) i--;
  list.splice(i, 0, item);
  if (list.length > k) list.pop();
}

export function computeBookCorr(task: BookCorrTask): BookCorrResult {
  const { focus, window, freq, topK } = task;
  const pairsMaxNames = task.pairsMaxNames ?? 0;
  const pairsTop = task.pairsTop ?? 10;

  // De-duplicate by label (first wins) and resample.
  const byLabel = new Map<string, BookSeries>();
  const raw: BookSeries[] = [];
  for (const s of task.series) {
    if (!s || !s.label || byLabel.has(s.label)) continue;
    raw.push(s);
    byLabel.set(s.label, freq === "weekly" ? toWeeklySeries(s) : s);
  }
  const series = [...byLabel.values()];

  // One axis: the union of every name's bar dates, cut to the window. It ends at
  // the MEDIAN name's last bar, so a few names priced further (or a few stale ones)
  // can't slide everyone else's window off their data.
  const lastDays: number[] = [];
  for (const s of series) {
    for (let i = s.days.length - 1; i >= 0; i--) if (s.values[i] === s.values[i]) { lastDays.push(s.days[i]); break; }
  }
  lastDays.sort((a, b) => a - b);
  const endDay = lastDays.length ? lastDays[(lastDays.length - 1) >> 1] : Infinity;
  const seen = new Set<number>();
  for (const s of series) for (let i = 0; i < s.days.length; i++) if (s.values[i] === s.values[i] && s.days[i] <= endDay) seen.add(s.days[i]);
  const axis = [...seen].sort((a, b) => a - b).slice(-Math.max(2, Math.round(window)));
  const T = axis.length;
  const at = new Map(axis.map((d, i) => [d, i] as const));
  const obs = Math.max(0, T - 1);
  const minOverlap = Math.max(MIN_OVERLAP, Math.floor(obs / 2));

  // Per name: log returns on the axis.
  const rows = new Map<string, Float64Array>();
  const tooShort: string[] = [];
  for (const s of series) {
    const row = new Float64Array(T).fill(NaN);
    let prev = NaN, valid = 0;
    for (let k = 0; k < s.days.length; k++) {
      const v = s.values[k];
      if (!(v === v)) continue;
      const t = at.get(s.days[k]);
      if (t !== undefined && t > 0 && prev === prev && v > 0 && prev > 0) {
        row[t] = Math.log(v / prev);
        valid++;
      }
      prev = v;
    }
    if (valid < minOverlap) tooShort.push(s.label);
    else rows.set(s.label, row);
  }
  for (const f of focus) if (!byLabel.has(f) && !tooShort.includes(f)) tooShort.push(f);

  const candLabels = (task.candidates ?? series.map((s) => s.label)).filter((l, i, a) => rows.has(l) && a.indexOf(l) === i);
  const focusLabels = focus.filter((l, i, a) => rows.has(l) && a.indexOf(l) === i);

  // Pairs are symmetric: compute each once.
  const memo = new Map<string, { rho: number; n: number }>();
  const pair = (a: string, b: string) => {
    const key = a < b ? `${a}\u0001${b}` : `${b}\u0001${a}`;
    let r = memo.get(key);
    if (!r) {
      r = corr(rows.get(a)!, rows.get(b)!);
      if (r.n < minOverlap) r = { rho: NaN, n: r.n };
      memo.set(key, r);
    }
    return r;
  };

  const neighbors: Record<string, Neighbor[]> = {};
  const candidateRho: Record<string, number[]> = {};
  for (const c of candLabels) candidateRho[c] = new Array<number>(focusLabels.length).fill(NaN);
  focusLabels.forEach((f, fi) => {
    const list: Neighbor[] = [];
    for (const c of candLabels) {
      if (c === f) continue;
      const { rho, n } = pair(f, c);
      candidateRho[c][fi] = rho;
      if (rho === rho) keepTop(list, { label: c, rho, n }, topK);
    }
    neighbors[f] = list;
  });

  const F = focusLabels.length;
  const focusRho = new Array<number>(F * F).fill(NaN);
  const focusN = new Array<number>(F * F).fill(0);
  for (let i = 0; i < F; i++) {
    focusRho[i * F + i] = 1;
    focusN[i * F + i] = obs;
    for (let j = i + 1; j < F; j++) {
      const { rho, n } = pair(focusLabels[i], focusLabels[j]);
      focusRho[i * F + j] = focusRho[j * F + i] = rho;
      focusN[i * F + j] = focusN[j * F + i] = n;
    }
  }

  let topPairs: BookPair[] | null = null;
  if (pairsMaxNames > 0 && candLabels.length <= pairsMaxNames) {
    topPairs = [];
    for (let i = 0; i < candLabels.length; i++) {
      const x = rows.get(candLabels[i])!;
      for (let j = i + 1; j < candLabels.length; j++) {
        const r = corr(x, rows.get(candLabels[j])!);
        if (r.n < minOverlap || !(r.rho === r.rho)) continue;
        keepTop(topPairs, { a: candLabels[i], b: candLabels[j], rho: r.rho, n: r.n }, pairsTop);
      }
    }
  }

  return {
    neighbors,
    focusLabels,
    focusRho,
    focusN,
    candidateRho,
    topPairs,
    candidateCount: candLabels.length,
    tooShort,
    observations: obs,
    minOverlap,
    dateRange: T ? priceDateRange(raw, axis, freq) : { from: "", to: "" },
    freq,
    axisDays: axis,
    focusReturns: focusLabels.map((l) => rows.get(l)!),
  };
}

/**
 * The axis ends as real price dates. Daily axis days already are; a weekly bar is
 * dated by its Friday, which for the current week can be after the last price
 * (and a holiday Friday has none). Then `from` = the latest price in the first
 * week, `to` = the median name's last price (the bar the axis end came from).
 */
function priceDateRange(raw: BookSeries[], axis: number[], freq: "daily" | "weekly"): { from: string; to: string } {
  const first = axis[0], last = axis[axis.length - 1];
  if (freq !== "weekly") return { from: dayToIso(first), to: dayToIso(last) };
  let from = -Infinity;
  const lastDays: number[] = [];
  for (const s of raw) {
    let end = NaN;
    for (let i = 0; i < s.days.length; i++) {
      if (!(s.values[i] === s.values[i])) continue;
      const d = s.days[i];
      if (d > from && weekEndingDay(d) === first) from = d;
      end = d;
    }
    if (end === end) lastDays.push(end);
  }
  lastDays.sort((a, b) => a - b);
  const median = lastDays.length ? lastDays[(lastDays.length - 1) >> 1] : NaN;
  return {
    from: dayToIso(from > -Infinity ? from : first),
    to: dayToIso(median === median && weekEndingDay(median) === last ? median : last),
  };
}

/** ρ between two focus names from a result (NaN when either is missing). */
/**
 * The series up to and including `endDay` (an "as of" date, docs/book-redesign-plan.md
 * §4.4). Run the kernel on cut series and the window ends there; positionReturn on a cut
 * series gives the return up to that day. NaN / undefined endDay = the whole series.
 */
export function cutSeries<T extends Pick<BookSeries, "days" | "values">>(s: T, endDay?: number): T {
  if (endDay === undefined || !(endDay === endDay)) return s;
  let n = s.days.length;
  while (n > 0 && s.days[n - 1] > endDay) n--;
  if (n === s.days.length) return s;
  const head = (a: ArrayLike<number>): ArrayLike<number> =>
    typeof (a as Float64Array).subarray === "function" ? (a as Float64Array).subarray(0, n) : Array.prototype.slice.call(a, 0, n);
  return { ...s, days: head(s.days), values: head(s.values) };
}

export function focusPairRho(r: BookCorrResult, a: string, b: string): { rho: number; n: number } {
  const F = r.focusLabels.length;
  const i = r.focusLabels.indexOf(a), j = r.focusLabels.indexOf(b);
  if (i < 0 || j < 0) return { rho: NaN, n: 0 };
  return { rho: r.focusRho[i * F + j], n: r.focusN[i * F + j] };
}

/** A candidate's average ρ with some focus names (each counted once; NaN pairs left out; NaN when none has one). */
export function candidateLegRho(r: Pick<BookCorrResult, "focusLabels" | "candidateRho">, cand: string, names: string[]): { rho: number; n: number } {
  const row = r.candidateRho?.[cand];
  if (!row) return { rho: NaN, n: 0 };
  let s = 0, n = 0;
  for (const t of new Set(names)) {
    const v = row[r.focusLabels.indexOf(t)];
    if (v === v && v !== undefined) { s += v; n++; }
  }
  return { rho: n ? s / n : NaN, n };
}

// ── Position returns ───────────────────────────────────────────────────────

export interface PositionReturn {
  /** Bar the position is measured from: the close on the added date, or the last bar before it. */
  entryDay: number;
  entry: number;
  lastDay: number;
  last: number;
  /** Price return since added (last ÷ entry − 1), before the side is applied. */
  ret: number;
  /** Last bar's change (last ÷ previous − 1). */
  ret1d: number;
}

/** Entry at the last bar on or before `addedDay` (no more than `maxStaleDays` calendar days back). */
export function positionReturn(s: Pick<BookSeries, "days" | "values">, addedDay: number, maxStaleDays = 7): PositionReturn | null {
  let entryIdx = -1, lastIdx = -1, prevIdx = -1;
  for (let i = 0; i < s.days.length; i++) {
    const v = s.values[i];
    if (!(v === v) || !(v > 0)) continue;
    if (s.days[i] <= addedDay) entryIdx = i;
    prevIdx = lastIdx;
    lastIdx = i;
  }
  if (lastIdx < 0) return null;
  const ret1d = prevIdx >= 0 ? s.values[lastIdx] / s.values[prevIdx] - 1 : NaN;
  if (entryIdx < 0 || addedDay - s.days[entryIdx] > maxStaleDays) {
    return { entryDay: NaN, entry: NaN, lastDay: s.days[lastIdx], last: s.values[lastIdx], ret: NaN, ret1d };
  }
  return {
    entryDay: s.days[entryIdx],
    entry: s.values[entryIdx],
    lastDay: s.days[lastIdx],
    last: s.values[lastIdx],
    ret: s.values[lastIdx] / s.values[entryIdx] - 1,
    ret1d,
  };
}

export interface VsLeg {
  /** The position's price return since added, and the other leg's equal-weight average over the same closes. */
  ret: number;
  legRet: number;
  /** Other-leg names with a return over those closes. */
  names: number;
  entryDay: number;
  lastDay: number;
}

/**
 * A position against the other leg since it was added (docs/long-short-candidates-plan.md §4, "live record"): its own
 * price return from its entry close to its last close, and the other leg's names' price returns over the same span,
 * each from its own close on or before the entry day to its own last close on or before the position's last day,
 * averaged with each name counted once. The page signs the gap: a long's ret − legRet, a short's legRet − ret.
 */
export function vsOtherLegSince(
  self: Pick<BookSeries, "days" | "values">,
  others: Pick<BookSeries, "days" | "values">[],
  addedDay: number,
  maxStaleDays = 7,
): VsLeg | null {
  const own = positionReturn(self, addedDay, maxStaleDays);
  if (!own || !(own.ret === own.ret)) return null;
  let s = 0, n = 0;
  for (const o of others) {
    const r = positionReturn(cutSeries(o, own.lastDay), own.entryDay, maxStaleDays);
    if (!r || !(r.ret === r.ret)) continue;
    s += r.ret;
    n++;
  }
  if (!n) return null;
  return { ret: own.ret, legRet: s / n, names: n, entryDay: own.entryDay, lastDay: own.lastDay };
}

// ── Long leg vs short leg (docs/book-corr-matrix-plan.md §4) ──────────────────

export interface LegMember { label: string; weight: number }

/**
 * One side of the book as a single return series on the result's axis: each bar the
 * weighted average of its names' SIMPLE returns (e^r − 1). A bar where names holding
 * less than `minCover` of the side's weight have a return (a local holiday, a late
 * listing) is NaN rather than a thin average. Names with no data in the window are left
 * out of the side (they're in result.tooShort), and so are zero or negative weights.
 */
export function legReturns(
  r: Pick<BookCorrResult, "focusLabels" | "focusReturns">,
  members: LegMember[],
  minCover = 0.5,
): Float64Array {
  const rows: { ret: Float64Array; w: number }[] = [];
  for (const m of members) {
    const i = r.focusLabels.indexOf(m.label);
    if (i < 0 || !(m.weight > 0)) continue;
    rows.push({ ret: r.focusReturns[i], w: m.weight });
  }
  const T = r.focusReturns[0]?.length ?? 0;
  const out = new Float64Array(T).fill(NaN);
  if (!rows.length) return out;
  const total = rows.reduce((a, x) => a + x.w, 0);
  for (let t = 0; t < T; t++) {
    let sw = 0, sr = 0;
    for (const x of rows) {
      const v = x.ret[t];
      if (v !== v) continue;
      sw += x.w;
      sr += x.w * Math.expm1(v);
    }
    if (sw > 0 && sw >= minCover * total) out[t] = sr / sw;
  }
  return out;
}

export interface LegStats {
  /** ρ between the long leg's and the short leg's returns over the window. */
  rho: number;
  /** β of the long leg on the short leg: cov(L, S) ÷ var(S). */
  beta: number;
  /** Bars both legs have. */
  n: number;
  /** Rolling ρ over `rollWindow` bars, one point per bar from the first full window
   *  (rho NaN where the window has fewer than half its bars on both legs). */
  rolling: { day: number; rho: number }[];
  rollWindow: number;
}

export function legStats(axisDays: ArrayLike<number>, longLeg: Float64Array, shortLeg: Float64Array, rollWindow: number): LegStats {
  const { rho, n } = corr(longLeg, shortLeg);
  let sx = 0, sy = 0, sxx = 0, sxy = 0, k = 0;
  for (let t = 0; t < longLeg.length; t++) {
    const a = longLeg[t], b = shortLeg[t];
    if (a !== a || b !== b) continue;
    k++; sx += b; sy += a; sxx += b * b; sxy += a * b;
  }
  const varS = k >= 3 ? sxx - (sx * sx) / k : NaN;
  const beta = varS > 0 ? (sxy - (sx * sy) / k) / varS : NaN;
  const W = Math.max(3, Math.round(rollWindow));
  const need = Math.max(3, Math.ceil(W / 2));
  const rolling: { day: number; rho: number }[] = [];
  for (let end = W; end < longLeg.length; end++) {
    const c = corr(longLeg.subarray(end - W + 1, end + 1), shortLeg.subarray(end - W + 1, end + 1));
    rolling.push({ day: axisDays[end], rho: c.n >= need ? c.rho : NaN });
  }
  return { rho: n >= 3 ? rho : NaN, beta, n, rolling, rollWindow: W };
}

