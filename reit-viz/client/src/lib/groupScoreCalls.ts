// Group calls from one score per name (docs/perf-group-calls-plan.md, phase P0).
//
// The Performance views (Monthly, Seasonal Rank, Periods, Event Returns, Regimes) each give one
// signed score per name — a month-of-year excess, a seasonal score, a trailing return, an event
// reaction. This rolls those up by classification group:
//
//   statistic  the group's mean score − the pool mean (scores winsorised at the scope's 5th / 95th
//              percentile so one wild name can't carry a group). Scores should already be RELATIVE
//              to the scope (excess / de-meaned): a market-wide move is never a call.
//   test       permutation — shuffle which group each scored name belongs to (sizes kept), one-sided
//              in the observed direction — then Benjamini–Hochberg across every test.
//   gates      ≥ minNames scored names; ≥ minShare of them on the call's side of the pool mean;
//              leave-one-name-out: still on the same side without its most extreme name.
//   status     call (q ≤ qCall) · lean (p ≤ pLean) · none · thin (failed a gate).
//
// Pure — worker-safe; scripts/test-group-score-calls.ts pins it.

export interface GSMeta { ticker: string; [level: string]: string | undefined }

export interface GSSettings {
  levels: string[];
  minNames: number;
  minShare: number;
  qCall: number;
  pLean: number;
  permutations: number;
  seed: number;
  winsor: number;
}

export const GS_DEFAULTS: Omit<GSSettings, "levels"> = {
  minNames: 3, minShare: 0.6, qCall: 0.1, pLean: 0.1, permutations: 2000, seed: 11, winsor: 0.05,
};

export type GSStatus = "call" | "lean" | "none" | "thin";

export interface GSRow {
  level: string;
  group: string;
  direction: "out" | "under" | "flat";
  status: GSStatus;
  /** Group mean (winsorised) and the pool mean at this level. */
  mean: number;
  poolMean: number;
  /** Scored names in the group / its members in scope. */
  n: number;
  members: number;
  /** Share of scored names on the call's side of the pool mean. */
  onSide: number;
  names: { name: string; score: number }[];
  p: number;
  q: number;
  thinWhy?: string;
}

export interface GSResult { levels: { level: string; groups: number; contrast: boolean }[]; rows: GSRow[]; tests: number; scored: number }

function rng(seed: number) {
  let a = seed >>> 0;
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

function bh(p: number[]): number[] {
  const n = p.length, idx = p.map((_, i) => i).sort((a, b) => p[a] - p[b]), q = new Array<number>(n);
  let min = 1;
  for (let r = n - 1; r >= 0; r--) { const i = idx[r]; min = Math.min(min, (p[i] * n) / (r + 1)); q[i] = Math.min(1, min); }
  return q;
}

const quantileSorted = (s: number[], q: number) => {
  if (!s.length) return NaN;
  const pos = (s.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos);
  return s[lo] + (s[hi] - s[lo]) * (pos - lo);
};

export function groupScoreCalls(scores: Map<string, number>, metas: GSMeta[], scope: string[], settingsIn: Partial<GSSettings> & { levels: string[] }): GSResult {
  const s: GSSettings = { ...GS_DEFAULTS, ...settingsIn };
  const metaBy = new Map(metas.map((m) => [m.ticker, m]));
  const scored = scope.filter((t) => Number.isFinite(scores.get(t)));
  // Winsorise across the scored scope.
  const sorted = scored.map((t) => scores.get(t)!).sort((a, b) => a - b);
  const lo = quantileSorted(sorted, s.winsor), hi = quantileSorted(sorted, 1 - s.winsor);
  const val = new Map(scored.map((t) => [t, Math.min(hi, Math.max(lo, scores.get(t)!))]));
  const rand = rng(s.seed);
  const rows: GSRow[] = [];
  const levels: GSResult["levels"] = [];

  for (const level of s.levels) {
    const members = new Map<string, number>();
    for (const t of scope) { const g = metaBy.get(t)?.[level]; if (g) members.set(g, (members.get(g) ?? 0) + 1); }
    const names = scored.filter((t) => metaBy.get(t)?.[level]);
    const groupOf = names.map((t) => metaBy.get(t)![level]!);
    const groups = [...new Set(groupOf)];
    const contrast = groups.length > 1;
    levels.push({ level, groups: members.size, contrast });
    if (!contrast || !names.length) continue;
    const v = names.map((t) => val.get(t)!);
    const poolMean = v.reduce((a, b) => a + b, 0) / v.length;
    const gIdx = new Map(groups.map((g, i) => [g, i]));
    const lab = groupOf.map((g) => gIdx.get(g)!);
    const size = new Array(groups.length).fill(0), sum = new Array(groups.length).fill(0);
    lab.forEach((g, i) => { size[g]++; sum[g] += v[i]; });
    const obs = sum.map((x, g) => x / size[g] - poolMean);
    const ge = new Array(groups.length).fill(0), le = new Array(groups.length).fill(0);
    const perm = lab.slice();
    const psum = new Array(groups.length);
    for (let k = 0; k < s.permutations; k++) {
      for (let i = perm.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); const tmp = perm[i]; perm[i] = perm[j]; perm[j] = tmp; }
      psum.fill(0);
      for (let i = 0; i < perm.length; i++) psum[perm[i]] += v[i];
      for (let g = 0; g < groups.length; g++) {
        const d = psum[g] / size[g] - poolMean;
        if (d >= obs[g] - 1e-12) ge[g]++;
        if (d <= obs[g] + 1e-12) le[g]++;
      }
    }
    for (let g = 0; g < groups.length; g++) {
      const gi = names.map((t, i) => i).filter((i) => lab[i] === g);
      const dev = obs[g];
      const direction: GSRow["direction"] = dev > 1e-12 ? "out" : dev < -1e-12 ? "under" : "flat";
      // Two-sided: the direction is read off the data, so the one-sided tail is doubled.
      const p = direction === "flat" ? 1 : Math.min(1, (2 * (1 + (direction === "out" ? ge[g] : le[g]))) / (1 + s.permutations));
      const side = gi.filter((i) => (direction === "out" ? v[i] > poolMean : v[i] < poolMean)).length / gi.length;
      const thin: string[] = [];
      if (gi.length < s.minNames) thin.push(`${gi.length} scored name${gi.length === 1 ? "" : "s"} (< ${s.minNames})`);
      if (direction !== "flat" && side < s.minShare) thin.push(`${Math.round(side * 100)}% of names on its side (< ${Math.round(s.minShare * 100)}%)`);
      if (direction !== "flat" && gi.length >= 2) {
        const extreme = gi.reduce((best, i) => (direction === "out" ? (v[i] > v[best] ? i : best) : (v[i] < v[best] ? i : best)), gi[0]);
        const rest = gi.filter((i) => i !== extreme);
        const m = rest.reduce((a, i) => a + v[i], 0) / rest.length - poolMean;
        if (direction === "out" ? m <= 0 : m >= 0) thin.push(`rests on ${names[extreme]}`);
        // Leave-one-group-out: vs the rest of scope with any ONE other group removed, the gap must
        // keep its sign and at least half its size (a strong Storage lifts the pool and would
        // otherwise make every other group "underperform").
        const gm = sum[g] / size[g];
        for (let h = 0; h < groups.length; h++) {
          if (h === g) continue;
          const restN = v.length - size[g] - size[h];
          if (restN <= 0) continue;
          const restMean = (v.reduce((acc, x) => acc + x, 0) - sum[g] - sum[h]) / restN;
          const full = gm - (v.reduce((acc, x) => acc + x, 0) - sum[g]) / (v.length - size[g]);
          const d = gm - restMean;
          if (Math.sign(d) !== Math.sign(full) || Math.abs(d) < 0.5 * Math.abs(full)) { thin.push(`rests on ${groups[h]} (vs the rest without it: ${d >= 0 ? "+" : ""}${d.toFixed(2)})`); break; }
        }
      }
      rows.push({
        level, group: groups[g], direction, status: thin.length ? "thin" : "none",
        mean: dev + poolMean, poolMean, n: gi.length, members: members.get(groups[g]) ?? gi.length, onSide: side,
        names: gi.map((i) => ({ name: names[i], score: scores.get(names[i])! })).sort((a, b) => b.score - a.score),
        p, q: NaN, thinWhy: thin.length ? thin.join("; ") : undefined,
      });
    }
  }
  const tested = rows.filter((r) => r.status !== "thin" && r.direction !== "flat");
  const q = bh(tested.map((r) => r.p));
  tested.forEach((r, i) => { r.q = q[i]; r.status = r.q <= s.qCall ? "call" : r.p <= s.pLean ? "lean" : "none"; });
  const rank = (r: GSRow) => ({ call: 0, lean: 1, none: 2, thin: 3 })[r.status];
  rows.sort((a, b) => rank(a) - rank(b) || (a.q || 1) - (b.q || 1) || a.p - b.p);
  return { levels, rows, tests: tested.length, scored: scored.length };
}
