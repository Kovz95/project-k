// Causality audit of the Universal signal catalog: a detector is causal when
// its events up to bar T are the same whether or not bars after T exist.
// Run: npx tsx scripts/audit-signal-causality.ts [--json]
// Valuation-family signals (and "Valuation z (any metric)" bound to two metrics,
// docs/metric-expansion-plan.md §3.13) run on a planted synthetic metric series.
// Technical signals on a metric (docs/metric-expansion-partial-plan.md P14): every close-only
// technical signal also runs on the sweep's metric view (techSourceView), keyed "id@metric".
import { UNIVERSAL_SIGNAL_CATALOG, valAnyMetricSignal, VAL_ANY_ID, type CatalogSignal, type SeriesBundle } from "../client/src/lib/universalSignalCatalog";
import { techSourceView } from "../client/src/lib/universalSweep";

function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const g = (r: () => number) => Math.sqrt(-2 * Math.log(Math.max(r(), 1e-12))) * Math.cos(2 * Math.PI * r());

function synth(nBars: number, seed: number): SeriesBundle {
  const r = rng(seed); const dates: string[] = [], o: number[] = [], h: number[] = [], l: number[] = [], c: number[] = [], v: number[] = [];
  let p = 50, regime = 0;
  for (let t = Date.parse("2012-01-02T00:00:00Z"); dates.length < nBars; t += 864e5) {
    const d = new Date(t); if (d.getUTCDay() === 0 || d.getUTCDay() === 6) continue;
    if (r() < 0.01) regime = (r() - 0.5) * 0.004;
    const open = p * Math.exp(0.003 * g(r)); const close = open * Math.exp(regime + 0.014 * g(r));
    const hi = Math.max(open, close) * (1 + Math.abs(0.006 * g(r))), lo = Math.min(open, close) * (1 - Math.abs(0.006 * g(r)));
    dates.push(d.toISOString().slice(0, 10)); o.push(open); h.push(hi); l.push(lo); c.push(close); v.push(Math.round(1e6 * Math.exp(0.4 * g(r)))); p = close;
  }
  return { subject: "SYN", dates, opens: o, highs: h, lows: l, closes: c, volumes: v };
}
const cut = (b: SeriesBundle, n: number): SeriesBundle => ({ ...b, dates: b.dates.slice(0, n), opens: b.opens!.slice(0, n), highs: b.highs!.slice(0, n), lows: b.lows!.slice(0, n), closes: b.closes.slice(0, n), volumes: b.volumes!.slice(0, n),
  ...(b.valuation ? { valuation: Object.fromEntries(Object.entries(b.valuation).map(([k, v]) => [k, v.slice(0, n)])) } : {}) });
/** A mean-reverting metric (log-AR(1) around a drifting level) with a late start
 *  (nulls before bar 150), attached under every key the signal reads. */
function withMetric(b: SeriesBundle, keys: string[], seed: number): SeriesBundle {
  const r = rng(seed); const vals: (number | null)[] = []; let x = 0;
  for (let i = 0; i < b.dates.length; i++) { x = 0.97 * x + 0.05 * g(r); vals.push(i < 150 ? null : 15 * Math.exp(x)); }
  return { ...b, valuation: Object.fromEntries(keys.map((k) => [k, vals])) };
}

const json = process.argv.includes("--json");
const bundles = [synth(2600, 3), synth(2600, 11)];
const cuts = [1500, 1900, 2250];
const verdict: Record<string, { causal: boolean; checked: number; mismatches: number; example?: string; ms: number }> = {};
// Price/volume signals on the plain bundles; valuation-family signals on the same
// bundles with a synthetic metric; the any-metric variants are keyed "id@metric".
const runs: { key: string; sig: CatalogSignal; bundles: SeriesBundle[] }[] = [];
for (const sig of UNIVERSAL_SIGNAL_CATALOG) {
  if (sig.mode !== "single") continue;
  if (!sig.requires.valuation) {
    runs.push({ key: sig.id, sig, bundles });
    if (sig.family === "technical" && !sig.requires.ohlc && !sig.requires.volume) {
      // The metric view starts at the metric's first value; cuts apply to the price bundle first.
      const metricRun: CatalogSignal = { ...sig, detect: (b, p, d) => {
        const tv = techSourceView(b, "P/FFO FY2");
        return "view" in tv ? sig.detect(tv.view, p, d).map((i) => i + tv.offset) : [];
      } };
      runs.push({ key: `${sig.id}@metric`, sig: metricRun, bundles: bundles.map((b, i) => withMetric(b, ["P/FFO FY2"], 201 + i)) });
    }
    continue;
  }
  if (sig.family !== "valuation") continue;
  const variants = sig.id === VAL_ANY_ID ? [valAnyMetricSignal("P/FFO FY2"), valAnyMetricSignal("Dividend Yield")] : [sig];
  for (const v of variants) {
    const keys = v.requires.valuation ?? [];
    runs.push({ key: v.id === VAL_ANY_ID ? `${v.id}@${keys[0]}` : v.id, sig: v, bundles: bundles.map((b, i) => withMetric(b, keys, 101 + i)) });
  }
}
for (const { key, sig, bundles } of runs) {
  const t0 = Date.now(); let checked = 0, mism = 0; let example: string | undefined;
  for (const b of bundles) for (const preset of sig.paramPresets) for (const dir of sig.directions) {
    let full: number[];
    try { full = sig.detect(b, preset.params, dir); } catch { continue; }
    for (const n of cuts) {
      let part: number[]; try { part = sig.detect(cut(b, n), preset.params, dir); } catch { continue; }
      const want = full.filter((i) => i < n);
      checked++;
      const a = new Set(want), bb = new Set(part);
      const extra = part.filter((i) => !a.has(i)), missing = want.filter((i) => !bb.has(i));
      if (extra.length || missing.length) { mism++; example ??= `${preset.id}/${dir} cut ${n}: ${missing.length} events vanish (e.g. ${missing.slice(-3).join(",")}), ${extra.length} appear (e.g. ${extra.slice(-3).join(",")})`; }
    }
  }
  verdict[key] = { causal: mism === 0, checked, mismatches: mism, example, ms: Date.now() - t0 };
  if (!json) console.log(`${mism === 0 ? "  ok  " : "  NONC"} ${key.padEnd(28)} ${String(checked).padStart(4)} checks${sig.costly ? " (costly)" : ""}${example ? "  " + example : ""}  ${Date.now() - t0}ms`);
}
if (json) console.log(JSON.stringify(verdict));
else { const bad = Object.entries(verdict).filter(([, v]) => !v.causal).map(([k]) => k); console.log(`\n${bad.length} non-causal of ${Object.keys(verdict).length}: ${bad.join(", ")}`); }
