// Regime split for Analogs: did a setup behave differently when, say, rates were
// rising than when they were falling? Pure and worker-safe.
//
// Rules that keep the numbers honest:
//  - An episode takes the regime known on its first bar, never a later one. The
//    macro reading is already carried with its publication lag.
//  - Each regime is judged against ordinary days in that same regime. REITs do
//    differently in rising rates anyway, and that isn't the setup's doing.
//  - The regimes share one spaced set of episodes, so their windows never overlap
//    and the two counts add up to the main table's.
//  - The luck test slides the regime series along the dates. Regimes last for
//    months and episodes bunch up, so reshuffling labels one by one would make
//    almost any gap look significant. Sliding keeps both of those intact.

export type RegimeMode = "direction" | "history" | "level";

export interface RegimeSpec {
  mode: RegimeMode;
  /** direction: bars to measure the change over. */
  bars: number;
  /** level: the line between the two regimes. */
  level: number;
}

/** 1 and -1 are the two regimes; 0 means neither on that bar. */
export type RegimeLabel = 1 | -1 | 0;

export interface RegimeCell {
  n: number;
  median: number | null;
  mean: number | null;
  hit: number | null;
  /** Mean minus an ordinary day's mean in this regime. */
  vsNormal: number | null;
}

export interface RegimeHorizon {
  h: number;
  a: RegimeCell;
  b: RegimeCell;
  /** How much better the setup did in regime A than in B, each against its own normal. */
  gap: number | null;
  /** Share of slid regime series that gave a gap at least this wide. */
  luck: number | null;
  /** Luck after allowing for every gap tested in this split. */
  q: number | null;
}

export interface RegimeRow { key: string; label: string; horizons: RegimeHorizon[] }

export interface RegimeResult {
  spec: RegimeSpec;
  /** Bars in each regime, and bars with a reading in neither. */
  daysA: number;
  daysB: number;
  daysNone: number;
  /** The regime on the last bar. */
  today: RegimeLabel;
  todayValue: number | null;
  /** Mean return on ordinary days in each regime, by horizon. */
  normalA: (number | null)[];
  normalB: (number | null)[];
  rows: RegimeRow[];
}

export interface RegimeSet { key: string; label: string; picks: number[][] }

export interface RegimeInput {
  spec: RegimeSpec;
  /** The regime series, one value per bar. */
  values: Float64Array;
  labels: Int8Array;
  horizons: number[];
  /** Forward returns and usable bars per horizon, as the main run has them. */
  rets: Float64Array[];
  valid: number[][];
  sets: RegimeSet[];
  trials: number;
  rand: () => number;
  adjust: (p: number[]) => number[];
}

const MIN_SHIFTS = 100;
const MIN_SIDE = 3;

export function regimeNames(spec: RegimeSpec): [string, string] {
  if (spec.mode === "direction") return ["Rising", "Falling"];
  if (spec.mode === "level") return [`Above ${spec.level}`, `Below ${spec.level}`];
  return ["High for its history", "Low for its history"];
}

/** Each bar's regime, from that bar and earlier ones only. `ranks` are causal
 *  percentiles, used by the history mode. */
export function regimeLabels(values: Float64Array, spec: RegimeSpec, ranks?: Float64Array): Int8Array {
  const out = new Int8Array(values.length);
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (!Number.isFinite(v)) continue;
    if (spec.mode === "direction") {
      const prev = i >= spec.bars ? values[i - spec.bars] : NaN;
      // An unchanged series, like a held Fed funds rate, is neither.
      if (Number.isFinite(prev) && v !== prev) out[i] = v > prev ? 1 : -1;
    } else if (spec.mode === "level") {
      if (v !== spec.level) out[i] = v > spec.level ? 1 : -1;
    } else if (ranks && Number.isFinite(ranks[i])) {
      out[i] = ranks[i] >= 50 ? 1 : -1;
    }
  }
  return out;
}

const avg = (a: number[]) => a.reduce((s, v) => s + v, 0) / a.length;
function medianOf(a: number[]): number {
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function cell(vals: number[], normal: number | null): RegimeCell {
  if (!vals.length) return { n: 0, median: null, mean: null, hit: null, vsNormal: null };
  const mean = avg(vals);
  return { n: vals.length, median: medianOf(vals), mean, hit: (vals.filter((v) => v > 0).length / vals.length) * 100, vsNormal: normal == null ? null : mean - normal };
}

/** The stretch of past bars the regime covers. Sliding wraps round inside it. */
function regimeStretch(labels: Int8Array): { first: number; end: number; span: number } {
  let first = 0, end = labels.length - 2;
  while (first <= end && !labels[first]) first++;
  while (end >= first && !labels[end]) end--;
  return { first, end, span: end - first + 1 };
}

export function splitByRegime(input: RegimeInput): RegimeResult {
  const { spec, values, labels, horizons, rets, valid, sets, trials, rand, adjust } = input;
  const last = labels.length - 1;
  const { first, end, span } = regimeStretch(labels);
  const inSpan = (i: number) => i >= first && i <= end;

  const rows: RegimeRow[] = sets.map((s) => ({ key: s.key, label: s.label, horizons: [] }));
  const normalA: (number | null)[] = [];
  const normalB: (number | null)[] = [];

  horizons.forEach((h, k) => {
    const ret = rets[k];
    const usable = valid[k].filter(inSpan);
    const side = (want: number) => usable.filter((i) => labels[i] === want).map((i) => ret[i]);
    const a = side(1), b = side(-1);
    const nA = a.length ? avg(a) : null, nB = b.length ? avg(b) : null;
    normalA.push(nA);
    normalB.push(nB);

    // Normal in each regime on each slid series, shared by every set at this horizon.
    const shifts: { s: number; nA: number; nB: number }[] = [];
    if (span >= 4 * h && trials > 0) {
      for (let t = 0; t < trials; t++) {
        const s = h + Math.floor(rand() * (span - 2 * h + 1));
        let sumA = 0, cntA = 0, sumB = 0, cntB = 0;
        for (const i of usable) {
          const l = labels[first + ((i - first + s) % span)];
          if (l === 1) { sumA += ret[i]; cntA++; } else if (l === -1) { sumB += ret[i]; cntB++; }
        }
        if (cntA && cntB) shifts.push({ s, nA: sumA / cntA, nB: sumB / cntB });
      }
    }

    sets.forEach((set, si) => {
      const picks = set.picks[k].filter(inSpan);
      const ca = cell(picks.filter((i) => labels[i] === 1).map((i) => ret[i]), nA);
      const cb = cell(picks.filter((i) => labels[i] === -1).map((i) => ret[i]), nB);
      const gap = ca.vsNormal != null && cb.vsNormal != null ? ca.vsNormal - cb.vsNormal : null;
      let luck: number | null = null;
      if (gap != null && ca.n >= MIN_SIDE && cb.n >= MIN_SIDE) {
        let hits = 0, used = 0;
        for (const sh of shifts) {
          let sumA = 0, cntA = 0, sumB = 0, cntB = 0;
          for (const i of picks) {
            const l = labels[first + ((i - first + sh.s) % span)];
            if (l === 1) { sumA += ret[i]; cntA++; } else if (l === -1) { sumB += ret[i]; cntB++; }
          }
          if (!cntA || !cntB) continue;
          used++;
          if (Math.abs(sumA / cntA - sh.nA - (sumB / cntB - sh.nB)) >= Math.abs(gap)) hits++;
        }
        if (used >= MIN_SHIFTS) luck = (hits + 1) / (used + 1);
      }
      rows[si].horizons.push({ h, a: ca, b: cb, gap, luck, q: null });
    });
  });

  const cells = rows.flatMap((r) => r.horizons.filter((x) => x.luck != null));
  const adjusted = adjust(cells.map((x) => x.luck!));
  cells.forEach((x, i) => { x.q = adjusted[i]; });

  let daysA = 0, daysB = 0, daysNone = 0;
  for (let i = 0; i < last; i++) {
    if (labels[i] === 1) daysA++; else if (labels[i] === -1) daysB++; else daysNone++;
  }
  return {
    spec, daysA, daysB, daysNone, today: (labels[last] ?? 0) as RegimeLabel,
    todayValue: Number.isFinite(values[last]) ? values[last] : null, normalA, normalB, rows,
  };
}

// ── Across peers. One calendar for every name, from the anchor stock's bars, so a
// date has the same regime wherever it appears. The luck test slides that calendar
// by the same amount for all names, which keeps peers moving together. Totals go
// straight into an accumulator, so a big group costs no more memory than a small one.

export interface RegimeCalendar {
  spec: RegimeSpec;
  /** The dates of the covered stretch, and each one's regime. */
  times: string[];
  labels: Int8Array;
  /** Unbroken stretches of one regime, for summing without visiting every bar. */
  runs: { start: number; end: number; label: 1 | -1 }[];
  shifts: number[];
  today: RegimeLabel;
  todayValue: number | null;
}

export function regimeCalendar(spec: RegimeSpec, times: string[], values: Float64Array, labels: Int8Array, shifts: (span: number) => number[]): RegimeCalendar {
  const { first, end, span } = regimeStretch(labels);
  const covered = span > 0 ? labels.slice(first, end + 1) : new Int8Array(0);
  const runs: RegimeCalendar["runs"] = [];
  for (let i = 0; i < covered.length;) {
    let j = i;
    while (j < covered.length && covered[j] === covered[i]) j++;
    if (covered[i]) runs.push({ start: i, end: j, label: covered[i] as 1 | -1 });
    i = j;
  }
  const last = labels.length - 1;
  return {
    spec, times: span > 0 ? times.slice(first, end + 1) : [], labels: covered, runs, shifts: span > 0 ? shifts(span) : [],
    today: (labels[last] ?? 0) as RegimeLabel, todayValue: Number.isFinite(values[last]) ? values[last] : null,
  };
}

/** Each date's place on the calendar: the last calendar date on or before it, or
 *  -1 if it falls outside. Never a later date. */
export function calendarPositions(cal: RegimeCalendar, dates: string[]): Int32Array {
  const out = new Int32Array(dates.length).fill(-1);
  const end = cal.times[cal.times.length - 1];
  let k = -1;
  for (let i = 0; i < dates.length; i++) {
    while (k + 1 < cal.times.length && cal.times[k + 1] <= dates[i]) k++;
    if (k >= 0 && dates[i] <= end) out[i] = k;
  }
  return out;
}

interface PoolSide { rets: number[]; excess: number[]; months: string[]; names: number; sim: Float64Array; cnt: Int32Array }
export interface RegimePoolAcc { cal: RegimeCalendar; horizons: { a: PoolSide; b: PoolSide }[] }

export function regimePoolAcc(cal: RegimeCalendar, horizons: number[]): RegimePoolAcc {
  const side = (): PoolSide => ({ rets: [], excess: [], months: [], names: 0, sim: new Float64Array(cal.shifts.length), cnt: new Int32Array(cal.shifts.length) });
  return { cal, horizons: horizons.map(() => ({ a: side(), b: side() })) };
}

/** Adds one name at one horizon. `pos` and `rets` run over the name's usable bars;
 *  `picks` are its counted episodes, as indexes into them; `months` goes with picks. */
export function addNameToRegime(acc: RegimePoolAcc, k: number, pos: Int32Array, rets: number[], picks: number[], months: string[]): void {
  const { labels, runs, shifts } = acc.cal;
  const span = labels.length;
  if (!span) return;
  const sum = new Float64Array(span + 1), cnt = new Int32Array(span + 1);
  for (let j = 0; j < rets.length; j++) if (pos[j] >= 0) { sum[pos[j] + 1] += rets[j]; cnt[pos[j] + 1]++; }
  for (let p = 0; p < span; p++) { sum[p + 1] += sum[p]; cnt[p + 1] += cnt[p]; }
  const between = (a: Float64Array | Int32Array, lo: number, len: number) => {
    const hi = lo + len;
    return hi <= span ? a[hi] - a[lo] : a[span] - a[lo] + a[hi - span];
  };
  // A name's ordinary mean in each regime, with the calendar slid by s.
  const normals = (s: number): [number, number] => {
    let sA = 0, cA = 0, sB = 0, cB = 0;
    for (const r of runs) {
      const lo = (((r.start - s) % span) + span) % span, len = r.end - r.start;
      if (r.label === 1) { sA += between(sum, lo, len); cA += between(cnt, lo, len); } else { sB += between(sum, lo, len); cB += between(cnt, lo, len); }
    }
    return [sA / cA, sB / cB];
  };
  const inside = picks.map((j, i) => ({ j, month: months[i] })).filter((x) => pos[x.j] >= 0);
  const { a, b } = acc.horizons[k];
  const [nA, nB] = normals(0);
  let inA = false, inB = false;
  for (const { j, month } of inside) {
    const l = labels[pos[j]];
    if (l === 1) { a.rets.push(rets[j]); a.excess.push(rets[j] - nA); a.months.push(month); inA = true; }
    else if (l === -1) { b.rets.push(rets[j]); b.excess.push(rets[j] - nB); b.months.push(month); inB = true; }
  }
  if (inA) a.names++;
  if (inB) b.names++;
  if (!inside.length) return;
  for (let t = 0; t < shifts.length; t++) {
    const s = shifts[t];
    const [mA, mB] = normals(s);
    for (const { j } of inside) {
      const l = labels[(pos[j] + s) % span];
      if (l === 1) { a.sim[t] += rets[j] - mA; a.cnt[t]++; } else if (l === -1) { b.sim[t] += rets[j] - mB; b.cnt[t]++; }
    }
  }
}

export interface PoolRegimeCell extends RegimeCell { names: number; months: number; normal: number | null }
export interface PoolRegimeRow { h: number; a: PoolRegimeCell; b: PoolRegimeCell; gap: number | null; luck: number | null; q: number | null }
export interface PoolRegimeResult { spec: RegimeSpec; today: RegimeLabel; todayValue: number | null; from: string; to: string; rows: PoolRegimeRow[] }

export function summarizeRegimePool(acc: RegimePoolAcc, horizons: number[], adjust: (p: number[]) => number[]): PoolRegimeResult {
  const pooled = (s: PoolSide): PoolRegimeCell => {
    const base = cell(s.rets, null);
    const vsNormal = s.excess.length ? avg(s.excess) : null;
    return { ...base, vsNormal, names: s.names, months: new Set(s.months).size, normal: base.mean != null && vsNormal != null ? base.mean - vsNormal : null };
  };
  const rows: PoolRegimeRow[] = horizons.map((h, k) => {
    const { a: sa, b: sb } = acc.horizons[k];
    const a = pooled(sa), b = pooled(sb);
    const gap = a.vsNormal != null && b.vsNormal != null ? a.vsNormal - b.vsNormal : null;
    let luck: number | null = null;
    if (gap != null && a.n >= MIN_SIDE && b.n >= MIN_SIDE) {
      let hits = 0, used = 0;
      for (let t = 0; t < sa.sim.length; t++) {
        if (!sa.cnt[t] || !sb.cnt[t]) continue;
        used++;
        if (Math.abs(sa.sim[t] / sa.cnt[t] - sb.sim[t] / sb.cnt[t]) >= Math.abs(gap)) hits++;
      }
      if (used >= MIN_SHIFTS) luck = (hits + 1) / (used + 1);
    }
    return { h, a, b, gap, luck, q: null };
  });
  const tested = rows.filter((r) => r.luck != null);
  const adjusted = adjust(tested.map((r) => r.luck!));
  tested.forEach((r, i) => { r.q = adjusted[i]; });
  const { cal } = acc;
  return { spec: cal.spec, today: cal.today, todayValue: cal.todayValue, from: cal.times[0] ?? "", to: cal.times[cal.times.length - 1] ?? "", rows };
}
