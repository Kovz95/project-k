// Each name ÷ the equal-weight index of the OTHER names (docs/seasonal-group-calls-plan.md G2):
// a relative series per name, so a bullish seasonal window on it means "beats everything else
// in scope" — not "goes up with the market". Pure.
//
// Index: daily-rebalanced equal weight of the others' close-to-close returns on the union
// calendar (a name contributes on days it has two consecutive closes), self excluded via
// sum − own: r_idx(t) = (Σ r(t) − r_self(t)) / (n(t) − 1). The ratio is close ÷ index level on
// the name's own dates.

export interface ClosePoint { time: string; value: number }
export interface Bar { date: string; close: number }

export function excessVsOthersBars(series: Map<string, readonly ClosePoint[]>, minOthers = 3): Map<string, Bar[]> {
  const dates = [...new Set([...series.values()].flatMap((s) => s.map((p) => p.time)))].sort();
  const T = dates.length;
  const at = new Map(dates.map((d, i) => [d, i]));
  // Per name: return on each axis day (NaN when no close that day or the day before on the axis).
  const rets = new Map<string, Float64Array>();
  const sum = new Float64Array(T), cnt = new Float64Array(T);
  for (const [name, s] of series) {
    const close = new Float64Array(T).fill(NaN);
    for (const p of s) if (p.value > 0 && Number.isFinite(p.value)) close[at.get(p.time)!] = p.value;
    const r = new Float64Array(T).fill(NaN);
    for (let t = 1; t < T; t++) {
      const a = close[t - 1], b = close[t];
      if (a > 0 && b > 0) { r[t] = b / a - 1; sum[t] += r[t]; cnt[t]++; }
    }
    rets.set(name, r);
  }
  const out = new Map<string, Bar[]>();
  for (const [name, s] of series) {
    const r = rets.get(name)!;
    let level = 1;
    const idx = new Float64Array(T);
    for (let t = 0; t < T; t++) {
      if (t > 0) {
        const own = Number.isFinite(r[t]) ? r[t] : 0;
        const n = cnt[t] - (Number.isFinite(r[t]) ? 1 : 0);
        if (n >= minOthers) level *= 1 + (sum[t] - own) / n;
      }
      idx[t] = level;
    }
    const bars: Bar[] = [];
    for (const p of s) {
      const i = at.get(p.time)!;
      if (p.value > 0 && Number.isFinite(p.value)) bars.push({ date: p.time, close: p.value / idx[i] });
    }
    out.set(name, bars);
  }
  return out;
}

/**
 * Level version for a metric measured in level change (docs/metric-expansion-plan.md §3.5:
 * yields, spreads, anything that can be ≤ 0): each name MINUS a cumulative index of the
 * others' average daily level change, r_idx(t) = (Σ Δ(t) − Δ_self(t)) / (n(t) − 1). A level
 * change of the result over any span = the name's change − the others' average change, so
 * a "rising" window on it means "rises more than the rest of scope". Values can be ≤ 0, so
 * downstream pricing must use level mode.
 */
export function excessVsOthersLevelBars(series: Map<string, readonly ClosePoint[]>, minOthers = 3): Map<string, Bar[]> {
  const dates = [...new Set([...series.values()].flatMap((s) => s.map((p) => p.time)))].sort();
  const T = dates.length;
  const at = new Map(dates.map((d, i) => [d, i]));
  const diffs = new Map<string, Float64Array>();
  const sum = new Float64Array(T), cnt = new Float64Array(T);
  for (const [name, s] of series) {
    const v = new Float64Array(T).fill(NaN);
    for (const p of s) if (Number.isFinite(p.value)) v[at.get(p.time)!] = p.value;
    const d = new Float64Array(T).fill(NaN);
    for (let t = 1; t < T; t++) {
      if (Number.isFinite(v[t - 1]) && Number.isFinite(v[t])) { d[t] = v[t] - v[t - 1]; sum[t] += d[t]; cnt[t]++; }
    }
    diffs.set(name, d);
  }
  const out = new Map<string, Bar[]>();
  for (const [name, s] of series) {
    const d = diffs.get(name)!;
    let level = 0;
    const idx = new Float64Array(T);
    for (let t = 0; t < T; t++) {
      if (t > 0) {
        const own = Number.isFinite(d[t]) ? d[t] : 0;
        const n = cnt[t] - (Number.isFinite(d[t]) ? 1 : 0);
        if (n >= minOthers) level += (sum[t] - own) / n;
      }
      idx[t] = level;
    }
    const bars: Bar[] = [];
    for (const p of s) {
      if (!Number.isFinite(p.value)) continue;
      bars.push({ date: p.time, close: p.value - idx[at.get(p.time)!] });
    }
    out.set(name, bars);
  }
  return out;
}
