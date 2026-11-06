// The group ratio matrix must equal the Heatmap table's cell math.
// Run from reit-viz/: npx tsx --tsconfig tsconfig.json scripts/test-ratio-matrix.ts
import { computeRatioMatrix, historicalPercentile, historicalZScore, meanReversionHalfLife, type RatioSeries } from "../client/src/lib/ratioMatrix";

let fails = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) fails++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name} ${detail}`);
};
let seed = 5;
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
const days: string[] = [];
for (const d = new Date("2023-01-02T00:00:00Z"); days.length < 400; d.setUTCDate(d.getUTCDate() + 1)) {
  if (d.getUTCDay() % 6) days.push(d.toISOString().slice(0, 10));
}
const series: RatioSeries[] = Array.from({ length: 9 }, (_, i) => {
  let p = 50 + i;
  const closes = days.map(() => (p *= Math.exp(0.01 * gauss())));
  const keep = days.map((_, k) => !(i === 2 && k % 11 === 0) && !(i === 7 && k > 380)); // holes, a dead tail
  return { label: `N${i}`, times: days.filter((_, k) => keep[k]), closes: closes.filter((_, k) => keep[k]), market: i === 4 ? "GB" : "US" };
});
series.push({ label: "NEW", times: days.slice(-10), closes: days.slice(-10).map(() => 10 + rnd()), market: "US" });

// The Heatmap table's loop, as written there.
function oldCell(a: RatioSeries, b: RatioSeries, trailingDays: number, asOf: number) {
  const mb = new Map(b.times.map((t, i) => [t, b.closes[i]]));
  const ratios: number[] = [];
  a.times.forEach((t, i) => {
    const ca = a.closes[i], cb = mb.get(t);
    if (cb !== undefined && cb !== 0) ratios.push(ca / cb);
  });
  const asOfRatios = asOf > 0 ? ratios.slice(0, Math.max(0, ratios.length - asOf)) : ratios;
  const windowed = trailingDays > 0 ? asOfRatios.slice(-trailingDays) : asOfRatios;
  if (windowed.length < 20) return null;
  const cur = windowed[windowed.length - 1];
  return { cur, z: historicalZScore(cur, windowed), pct: historicalPercentile(cur, windowed), n: windowed.length, hl: meanReversionHalfLife(windowed) };
}

async function main() {
  for (const [trailingDays, asOf] of [[250, 0], [60, 0], [125, 7], [0, 0], [0, 12]]) {
    const r = await computeRatioMatrix(series, { trailingDays, asOf });
    const N = series.length;
    let worst = 0, cells = 0, gaps = 0;
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
      if (i === j) continue;
      const o = oldCell(series[i], series[j], trailingDays, asOf);
      const k = i * N + j;
      if (!o) { if (r.ratio[k] === r.ratio[k]) gaps++; continue; }
      cells++;
      if (o.n !== r.n[k]) gaps++;
      worst = Math.max(worst, Math.abs(o.cur - r.ratio[k]) / o.cur, Math.abs(o.z! - r.z[k]), Math.abs(o.pct! - r.pct[k]));
    }
    check(`cells match, window ${trailingDays}, as-of ${asOf}`, worst < 1e-4 && gaps === 0 && cells > 50, `cells ${cells} worst ${worst.toExponential(2)}`);
    const t = r.top.find((p) => !p.cross && p.hl != null);
    if (t) {
      const o = oldCell(series[t.a], series[t.b], trailingDays, asOf)!;
      check("half-life matches for a top pair", Math.abs(o.hl! - t.hl!) < 1e-9);
    }
  }
  const r = await computeRatioMatrix(series, { trailingDays: 250, asOf: 0 });
  check("a name too new to pair is reported, not dropped", r.noOverlap.includes("NEW") && r.labels.includes("NEW"));
  check("top pairs are sorted by |z|", r.top.every((p, i) => i === 0 || Math.abs(r.top[i - 1].z) >= Math.abs(p.z)));
  check("cross-calendar pairs get no half-life", r.top.filter((p) => p.cross).every((p) => p.hl == null));
  process.exit(fails ? 1 : 0);
}
void main();
