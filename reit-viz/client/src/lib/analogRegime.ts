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

export function splitByRegime(input: RegimeInput): RegimeResult {
  const { spec, values, labels, horizons, rets, valid, sets, trials, rand, adjust } = input;
  const last = labels.length - 1;
  // The stretch the regime covers. Sliding wraps round inside it.
  let first = 0, end = last - 1;
  while (first <= end && !labels[first]) first++;
  while (end >= first && !labels[end]) end--;
  const span = end - first + 1;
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
