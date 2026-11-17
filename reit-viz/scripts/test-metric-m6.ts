// M6 of docs/metric-expansion-plan.md: Universal Screener "Valuation z (any metric)" (§3.13).
//   • fires LONG when the planted metric is cheap and SHORT when rich; orientation flips for
//     a yield (high = cheap); a yield handed over ×100 (getMetricSeries) fires on the same bars
//   • preset ids carry a non-default metric ("z2@Dividend Yield"), so rows are self-describing;
//     getCatalogSignal / signalsForBundle / requiredValuationMetrics bind the metric
//   • no lookahead: truncating the future never changes a past event (two metrics)
//   • the fixed four valuation signals produce events bit-identical to verbatim copies of the
//     pre-M6 detectors; defaults / required metrics / evaluateBundle rows unchanged when the
//     new signal is off; the new signal on P/FFO FY2 = the fixed P/FFO signal
// Run: npx tsx scripts/test-metric-m6.ts
import {
  UNIVERSAL_SIGNAL_CATALOG, VAL_ANY_ID, VAL_ANY_DEFAULT_METRIC, valAnyMetricSignal, valAnyMetricOfPreset,
  getCatalogSignal, signalsForBundle, requiredValuationMetrics, defaultEnabledSignalIds,
  type SeriesBundle, type SignalDirection, type CatalogSignal,
} from "../client/src/lib/universalSignalCatalog";
import { evaluateBundle, DEFAULT_SWEEP_SETTINGS, type SweepSettings } from "../client/src/lib/universalSweep";
import { getRerateMetric } from "../client/src/lib/valuationRerate";
import { universalChartConfig } from "../client/src/lib/universalChartHandoff";

let fails = 0;
const check = (name: string, ok: boolean, extra = "") => { console.log(`${ok ? "ok  " : "FAIL"} ${name}${extra ? " — " + extra : ""}`); if (!ok) fails++; };
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const gauss = (r: () => number) => Math.sqrt(-2 * Math.log(Math.max(r(), 1e-12))) * Math.cos(2 * Math.PI * r());

function bundle(n: number, seed: number, valuation: Record<string, (number | null)[]> = {}): SeriesBundle {
  const r = rng(seed); const dates: string[] = []; const closes: number[] = []; let p = 50;
  for (let t = Date.parse("2014-01-02T00:00:00Z"); dates.length < n; t += 864e5) {
    const d = new Date(t); if (d.getUTCDay() === 0 || d.getUTCDay() === 6) continue;
    p *= Math.exp(0.0003 + 0.012 * gauss(r)); dates.push(d.toISOString().slice(0, 10)); closes.push(p);
  }
  return { subject: "SYN", dates, closes, valuation };
}
/** Quiet noise around `level` with a planted DIP at `dipAt` and SPIKE at `spikeAt` (each 20 bars). */
function planted(n: number, level: number, dipAt: number, spikeAt: number, seed: number): (number | null)[] {
  const r = rng(seed); const out: (number | null)[] = [];
  for (let i = 0; i < n; i++) {
    if (i < 100) { out.push(null); continue; } // the metric starts later than prices
    let v = level * (1 + 0.01 * gauss(r));
    if (i >= dipAt && i < dipAt + 20) v = level * 0.75;
    if (i >= spikeAt && i < spikeAt + 20) v = level * 1.25;
    out.push(v);
  }
  return out;
}
/** Random-walk-ish metric (log AR(1)), late start. */
function noisy(n: number, level: number, seed: number): (number | null)[] {
  const r = rng(seed); const out: (number | null)[] = []; let x = 0;
  for (let i = 0; i < n; i++) { x = 0.97 * x + 0.05 * gauss(r); out.push(i < 120 ? null : level * Math.exp(x)); }
  return out;
}

const N = 1200, DIP = 600, SPIKE = 900;
const run = (sig: CatalogSignal, b: SeriesBundle, presetIdx: number, dir: SignalDirection) => sig.detect(b, sig.paramPresets[presetIdx].params, dir);

// ── 1. Orientation on a planted metric ────────────────────────────────────────
{
  check("orientation: P/FFO FY2 low = cheap", getRerateMetric("P/FFO FY2").lowIsCheap === true);
  check("orientation: Dividend Yield high = cheap", getRerateMetric("Dividend Yield").lowIsCheap === false);
  check("orientation: EV/EBITDA FY2 low = cheap", getRerateMetric("EV/EBITDA FY2").lowIsCheap === true);

  const pffo = valAnyMetricSignal("P/FFO FY2");
  const b = bundle(N, 1, { "P/FFO FY2": planted(N, 15, DIP, SPIKE, 7) });
  for (const pi of [0, 1]) {
    const L = run(pffo, b, pi, "long"), S = run(pffo, b, pi, "short");
    check(`P/FFO (${pffo.paramPresets[pi].id}): long fires on the dip (cheap)`, L.includes(DIP), `long ${L.join(",")}`);
    check(`P/FFO (${pffo.paramPresets[pi].id}): short fires on the spike (rich)`, S.includes(SPIKE), `short ${S.join(",")}`);
    check(`P/FFO (${pffo.paramPresets[pi].id}): long never on the spike, short never on the dip`, !L.includes(SPIKE) && !S.includes(DIP));
  }

  const dy = valAnyMetricSignal("Dividend Yield");
  const yieldDec = planted(N, 0.04, DIP, SPIKE, 7);           // as stored (decimal)
  const yieldX100 = yieldDec.map((v) => (v == null ? null : v * 100)); // as getMetricSeries hands it over
  const bDec = bundle(N, 1, { "Dividend Yield": yieldDec });
  const bX = bundle(N, 1, { "Dividend Yield": yieldX100 });
  for (const pi of [0, 1]) {
    const L = run(dy, bX, pi, "long"), S = run(dy, bX, pi, "short");
    check(`Dividend Yield (${dy.paramPresets[pi].id}): long fires on the SPIKE (high yield = cheap)`, L.includes(SPIKE), `long ${L.join(",")}`);
    check(`Dividend Yield (${dy.paramPresets[pi].id}): short fires on the DIP (low yield = rich)`, S.includes(DIP), `short ${S.join(",")}`);
    check(`Dividend Yield (${dy.paramPresets[pi].id}): ×100 scale fires on the same bars (z is scale-free)`,
      same(L, run(dy, bDec, pi, "long")) && same(S, run(dy, bDec, pi, "short")));
  }
  check("both directions offered (not long-only)", same(dy.directions, ["long", "short"]) && same(pffo.directions, ["long", "short"]));
}

// ── 2. Catalog wiring: ids, labels, binding ───────────────────────────────────
{
  const def = UNIVERSAL_SIGNAL_CATALOG.find((s) => s.id === VAL_ANY_ID);
  check("catalog has val.any_z in the valuation family", def?.family === "valuation" && def.label === "Valuation z (any metric)");
  check("default metric = P/FFO FY2", VAL_ANY_DEFAULT_METRIC === "P/FFO FY2" && same(def?.requires.valuation, ["P/FFO FY2"]));
  check("default presets = the fixed signals' z window + thresholds (252d, ±1.5σ / ±2σ)",
    same(def?.paramPresets.map((p) => [p.id, p.params.z, p.params.window]), [["z15", 1.5, 252], ["z2", 2, 252]]));
  const fixedPffo = UNIVERSAL_SIGNAL_CATALOG.find((s) => s.id === "val.pffo_z")!;
  check("same z / window as val.pffo_z", same(def?.paramPresets.map((p) => [p.params.z, p.params.window]), fixedPffo.paramPresets.map((p) => [p.params.z, p.params.window])));
  check("preset labels name the metric", def?.paramPresets[1].label === "P/FFO FY2, 252d ±2σ");
  const ev = valAnyMetricSignal("EV/EBITDA FY2");
  check("non-default metric rides in the preset id", same(ev.paramPresets.map((p) => p.id), ["z15@EV/EBITDA FY2", "z2@EV/EBITDA FY2"]));
  check("valAnyMetricOfPreset round-trips", valAnyMetricOfPreset("z2@EV/EBITDA FY2") === "EV/EBITDA FY2" && valAnyMetricOfPreset("z2") === "P/FFO FY2");
  check("getCatalogSignal(id, presetId) binds the row's metric",
    same(getCatalogSignal(VAL_ANY_ID, "z2@Dividend Yield")?.requires.valuation, ["Dividend Yield"])
    && !!getCatalogSignal(VAL_ANY_ID, "z2@Dividend Yield")?.paramPresets.find((p) => p.id === "z2@Dividend Yield"));
  check("getCatalogSignal(id) without presetId = the catalog entry", getCatalogSignal(VAL_ANY_ID) === def && getCatalogSignal("val.pffo_z") === fixedPffo);
  check("memoized per metric", valAnyMetricSignal("EV/EBITDA FY2") === ev && valAnyMetricSignal(undefined) === valAnyMetricSignal("P/FFO FY2"));

  const onlyDy = bundle(400, 3, { "Dividend Yield": noisy(400, 4, 5) });
  const ids = new Set([VAL_ANY_ID]);
  check("signalsForBundle: default metric absent → skipped", signalsForBundle(onlyDy, new Set(["valuation"]), ids).length === 0);
  const bound = signalsForBundle(onlyDy, new Set(["valuation"]), ids, "Dividend Yield");
  check("signalsForBundle: bound to Dividend Yield → runs", bound.length === 1 && same(bound[0].requires.valuation, ["Dividend Yield"]));
  check("requiredValuationMetrics: bound metric loaded", same(requiredValuationMetrics(ids, "EV/EBITDA FY2"), ["EV/EBITDA FY2"]));
  check("requiredValuationMetrics: absent = default", same(requiredValuationMetrics(ids), ["P/FFO FY2"]));
  check("requiredValuationMetrics: several row metrics", same(requiredValuationMetrics(ids, ["P/FFO FY2", "Dividend Yield"]), ["P/FFO FY2", "Dividend Yield"]));

  const cfg = universalChartConfig(VAL_ANY_ID, "z2@Dividend Yield", "AVB", "single");
  check("Charts hand-off plots the row's metric + its z", same(cfg.series, { kind: "metric", metric: "Dividend Yield" }) && cfg.indicators[0]?.kind === "registry");
  check("Charts hand-off default preset → P/FFO FY2", same(universalChartConfig(VAL_ANY_ID, "z15", "AVB", "single").series, { kind: "metric", metric: "P/FFO FY2" }));
}

// ── 3. No lookahead (two metrics) ─────────────────────────────────────────────
{
  for (const metric of ["P/FFO FY2", "Dividend Yield"]) {
    const sig = valAnyMetricSignal(metric);
    let checked = 0, bad = 0;
    for (const seed of [11, 12, 13]) {
      const b = bundle(1600, seed, { [metric]: noisy(1600, metric === "Dividend Yield" ? 4 : 15, seed + 50) });
      for (const p of sig.paramPresets) for (const dir of sig.directions) {
        const full = sig.detect(b, p.params, dir);
        for (const n of [700, 1000, 1300]) {
          const cut: SeriesBundle = { ...b, dates: b.dates.slice(0, n), closes: b.closes.slice(0, n), valuation: { [metric]: b.valuation![metric].slice(0, n) } };
          const part = sig.detect(cut, p.params, dir);
          checked++;
          if (!same(part, full.filter((i) => i < n))) bad++;
        }
      }
    }
    check(`no lookahead on ${metric}: events up to T unchanged by later bars`, bad === 0 && checked > 0, `${checked} cuts`);
  }
}

// ── 4. Fixed four bit-identical to the pre-M6 detectors (verbatim copies) ─────
function OLD_detectCrossings(values: (number | null)[], inZone: (v: number) => boolean): number[] {
  const out: number[] = []; let prev: boolean | null = null;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v === null || !Number.isFinite(v)) { prev = null; continue; }
    const cur = inZone(v);
    if (prev === false && cur) out.push(i);
    prev = cur;
  }
  return out;
}
function OLD_rollingZScoreN(values: (number | null)[], window: number): (number | null)[] {
  const out: (number | null)[] = new Array(values.length).fill(null);
  for (let i = window - 1; i < values.length; i++) {
    const cur = values[i];
    if (cur === null) continue;
    let sum = 0, sumSq = 0, n = 0;
    for (let j = i - window + 1; j <= i; j++) { const v = values[j]; if (v === null) continue; sum += v; sumSq += v * v; n++; }
    if (n < Math.floor(window / 2)) continue;
    const mean = sum / n;
    const std = Math.sqrt(Math.max(0, sumSq / n - mean * mean));
    if (std > 0) out[i] = (cur - mean) / std;
  }
  return out;
}
function OLD_rollingPercentileRank(values: (number | null)[], window: number): (number | null)[] {
  const out: (number | null)[] = new Array(values.length).fill(null);
  for (let i = window; i < values.length; i++) {
    const cur = values[i];
    if (cur === null) continue;
    let below = 0, n = 0;
    for (let j = i - window; j < i; j++) { const v = values[j]; if (v === null) continue; n++; if (v < cur) below++; }
    if (n >= Math.floor(window / 2)) out[i] = (100 * below) / n;
  }
  return out;
}
const OLD_valZ = (metric: string, lowIsCheap: boolean) => (b: SeriesBundle, p: Record<string, number | string>, dir: SignalDirection) => {
  const series = b.valuation?.[metric];
  if (!series) return [];
  const z = OLD_rollingZScoreN(series, Number(p.window) || 252);
  const lim = Number(p.z);
  const cheapTest = lowIsCheap ? (v: number) => v <= -lim : (v: number) => v >= lim;
  const richTest = lowIsCheap ? (v: number) => v >= lim : (v: number) => v <= -lim;
  return OLD_detectCrossings(z, dir === "long" ? cheapTest : richTest);
};
const OLD_DETECT: Record<string, { detect: (b: SeriesBundle, p: Record<string, number | string>, d: SignalDirection) => number[]; presets: [string, string, Record<string, number>][]; dirs: SignalDirection[]; metric: string }> = {
  "val.pffo_z": { detect: OLD_valZ("P/FFO FY2", true), presets: [["z15", "252d ±1.5σ", { z: 1.5, window: 252 }], ["z2", "252d ±2σ", { z: 2, window: 252 }]], dirs: ["long", "short"], metric: "P/FFO FY2" },
  "val.ev_ebitda_z": { detect: OLD_valZ("EV/EBITDA FY2", true), presets: [["z15", "252d ±1.5σ", { z: 1.5, window: 252 }], ["z2", "252d ±2σ", { z: 2, window: 252 }]], dirs: ["long", "short"], metric: "EV/EBITDA FY2" },
  "val.ffo_yield_z": { detect: OLD_valZ("FFO Yield FY2", false), presets: [["z15", "252d +1.5σ", { z: 1.5, window: 252 }]], dirs: ["long"], metric: "FFO Yield FY2" },
  "val.div_yield_pctile": {
    detect: (b, p, dir) => {
      const series = b.valuation?.["Dividend Yield"];
      if (!series) return [];
      const pct = OLD_rollingPercentileRank(series, 252);
      return dir === "long" ? OLD_detectCrossings(pct, (v) => v >= Number(p.hi)) : OLD_detectCrossings(pct, (v) => v <= Number(p.lo));
    },
    presets: [["p90", "252d 90th/10th", { hi: 90, lo: 10 }]], dirs: ["long", "short"], metric: "Dividend Yield",
  },
};
{
  const valuation: Record<string, (number | null)[]> = {
    "P/FFO FY2": noisy(2000, 15, 21), "EV/EBITDA FY2": noisy(2000, 18, 22), "FFO Yield FY2": noisy(2000, 6, 23), "Dividend Yield": noisy(2000, 4, 24),
  };
  const bundles = [bundle(2000, 31, valuation), bundle(2000, 32, { ...valuation, "P/FFO FY2": planted(2000, 15, 700, 1500, 9) })];
  let events = 0;
  for (const [id, old] of Object.entries(OLD_DETECT)) {
    const sig = UNIVERSAL_SIGNAL_CATALOG.find((s) => s.id === id)!;
    const shapeOk = same(sig.paramPresets.map((p) => [p.id, p.label, p.params]), old.presets) && same(sig.directions, old.dirs)
      && same(sig.requires.valuation, [old.metric]) && !sig.defaultOff && sig.label === ({ "val.pffo_z": "P/FFO z-score extreme", "val.ev_ebitda_z": "EV/EBITDA z-score extreme", "val.ffo_yield_z": "FFO yield cheap vs history", "val.div_yield_pctile": "Dividend yield percentile" } as Record<string, string>)[id];
    let ok = true;
    for (const b of bundles) for (const p of sig.paramPresets) for (const d of sig.directions) {
      const now = sig.detect(b, p.params, d), was = old.detect(b, p.params, d);
      events += was.length;
      if (!same(now, was)) ok = false;
    }
    check(`${id}: presets / directions / label / metric unchanged`, shapeOk);
    check(`${id}: events bit-identical to the pre-M6 detector`, ok);
  }
  check("(the bit-identity check saw real events)", events > 20, `${events} events`);
  // The new signal on its default metric = the fixed P/FFO signal, event for event.
  const anyDef = valAnyMetricSignal(VAL_ANY_DEFAULT_METRIC), fixed = UNIVERSAL_SIGNAL_CATALOG.find((s) => s.id === "val.pffo_z")!;
  let eq = true;
  for (const b of bundles) for (let i = 0; i < 2; i++) for (const d of ["long", "short"] as const) if (!same(anyDef.detect(b, anyDef.paramPresets[i].params, d), fixed.detect(b, fixed.paramPresets[i].params, d))) eq = false;
  check("val.any_z on P/FFO FY2 = val.pffo_z events", eq);
}

// ── 5. Defaults, required metrics and sweep rows unchanged while the new signal is off ──
{
  const oldDefaults = UNIVERSAL_SIGNAL_CATALOG.filter((s) => s.id !== VAL_ANY_ID && !s.costly).map((s) => s.id);
  check("defaultEnabledSignalIds unchanged (new signal is opt-in)", same(defaultEnabledSignalIds(), oldDefaults) && !defaultEnabledSignalIds().includes(VAL_ANY_ID));
  // Verbatim pre-M6 requiredValuationMetrics.
  const OLD_required = (enabledIds: Set<string>) => {
    const metrics = new Set<string>();
    for (const s of UNIVERSAL_SIGNAL_CATALOG) { if (!enabledIds.has(s.id) || !s.requires.valuation) continue; for (const m of s.requires.valuation) metrics.add(m); }
    return [...metrics];
  };
  const defIds = new Set(defaultEnabledSignalIds());
  check("requiredValuationMetrics(defaults) unchanged", same(requiredValuationMetrics(defIds), OLD_required(defIds)));
  check("requiredValuationMetrics(defaults) ignores the any-metric setting while it is off", same(requiredValuationMetrics(defIds, "EV/EBITDA FY2"), OLD_required(defIds)));

  const valuation: Record<string, (number | null)[]> = {
    "P/FFO FY2": planted(2400, 15, 700, 1500, 9), "EV/EBITDA FY2": noisy(2400, 18, 22), "FFO Yield FY2": noisy(2400, 6, 23), "Dividend Yield": noisy(2400, 4, 24),
  };
  const b = bundle(2400, 41, valuation);
  const loose: SweepSettings = { ...DEFAULT_SWEEP_SETTINGS, families: ["valuation"], minOccurrences: 1, hitRateThreshold: -1, valuationFreqFloorPerYear: 0, targetPct: 1 };
  const noop = async () => {};
  const base = await evaluateBundle(b, { ...loose, enabledSignalIds: defaultEnabledSignalIds() }, noop);
  const withSetting = await evaluateBundle(b, { ...loose, enabledSignalIds: defaultEnabledSignalIds(), valAnyMetric: "EV/EBITDA FY2" }, noop);
  check("sweep rows identical with/without the any-metric setting while the signal is off", base.length > 0 && same(base, withSetting), `${base.length} rows`);
  check("no val.any_z rows in a default sweep", !base.some((r) => r.signalId === VAL_ANY_ID));

  const anyRows = await evaluateBundle(b, { ...loose, enabledSignalIds: [VAL_ANY_ID], valAnyMetric: "Dividend Yield" }, noop);
  check("bound sweep: val.any_z rows carry the metric in presetId + params label",
    anyRows.length > 0 && anyRows.every((r) => r.presetId.endsWith("@Dividend Yield") && r.paramsLabel.startsWith("Dividend Yield, ") && r.key.includes("|val.any_z|")),
    anyRows.map((r) => `${r.presetId}/${r.direction}`).join(" "));
  const defRows = await evaluateBundle(b, { ...loose, enabledSignalIds: [VAL_ANY_ID] }, noop);
  const pffoRows = await evaluateBundle(b, { ...loose, enabledSignalIds: ["val.pffo_z"] }, noop);
  const strip = (rs: typeof defRows) => rs.map((r) => ({ ...r, key: r.key.replace(/\|[^|]+\|/, "|S|"), signalId: "", signalLabel: "", paramsLabel: "" }));
  check("default-metric sweep rows = val.pffo_z rows (stats, dates, presets)", defRows.length > 0 && same(strip(defRows), strip(pffoRows)), `${defRows.length} rows`);
}

console.log(fails ? `\n${fails} FAILED` : "\nall passed");
process.exit(fails ? 1 : 0);
