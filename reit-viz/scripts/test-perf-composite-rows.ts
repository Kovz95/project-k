// Parity test for docs/eventlab-path-sparklines-plan.md S1.6: pair / basket rows built by the
// worker kernel (lib/perfCompositeRows buildPairRows / buildBasketRows, fed packed legs that went
// through structuredClone like a postMessage) must equal the old inline PerfFamily loop exactly.
// The old loop and lib/pairLegSeries.ratioBars are copied here verbatim.
// Run: npx tsx scripts/test-perf-composite-rows.ts
import { basketPerfRow, basketMonthlyRow, basketSeasonalRow, buildPairRows, buildBasketRows, buildSeasonalRows, packBarsArr, unpackBarsArr, type PackedLeg, type BasketBar } from "../client/src/lib/perfCompositeRows";
import { resampleBars, type BarMode } from "../shared/barMode";
import { SEASONAL_SCAN_DEFAULTS } from "../shared/seasonalScan";

let failures = 0;
const check = (c: boolean, m: string) => { console.log(`${c ? "  ok  " : "  FAIL"} ${m}`); if (!c) failures++; };
function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

interface LegPoint { time: string; value: number }
// lib/pairLegSeries.ratioBars, verbatim.
function ratioBars(a: readonly LegPoint[], b: readonly LegPoint[]): Array<{ date: string; close: number }> {
  const byDate = new Map(b.map((p) => [p.time, p.value]));
  const bars: Array<{ date: string; close: number }> = [];
  for (const p of a) {
    const v = byDate.get(p.time);
    if (v != null && v > 0 && p.value > 0) bars.push({ date: p.time, close: p.value / v });
  }
  return bars;
}

// Synthetic legs: weekday calendar, each leg with its own gaps, a late starter, a zero, a short leg.
const days: string[] = [];
for (let t = Date.parse("2008-01-02T00:00:00Z"); days.length < 4700; t += 864e5) { const d = new Date(t); if (d.getUTCDay() % 6) days.push(d.toISOString().slice(0, 10)); }
const legNames = ["AAA", "BBB", "CCC", "DDD", "EEE", "SHORT"];
const legs = new Map<string, LegPoint[]>();
legNames.forEach((sym, k) => {
  const r = rng(100 + k); let px = 20 + k * 7; const pts: LegPoint[] = [];
  const start = sym === "DDD" ? 1800 : 0, end = sym === "SHORT" ? 25 : days.length;
  for (let i = start; i < end; i++) { px *= 1 + (r() - 0.495) * 0.025; if (r() < 0.02) continue; pts.push({ time: days[i], value: sym === "EEE" && i === 2000 ? 0 : px }); }
  legs.set(sym, pts);
});
const defs: Array<{ def: string; legs: [string, string] | null }> = [];
for (let i = 0; i < legNames.length; i++) for (let j = i + 1; j < legNames.length; j++) defs.push({ def: `${legNames[i]}/${legNames[j]}`, legs: [legNames[i], legNames[j]] });
defs.push({ def: "BAD/PAIR", legs: null });
defs.push({ def: "AAA/NOPE", legs: ["AAA", "NOPE"] });

const PRICE_VIEW = { mode: "pct" as const, spec: { scale: 1 } };
const withBar = (bar: BarMode) => (bar === "daily" ? PRICE_VIEW : { ...PRICE_VIEW, bar });

// The old inline loop (PerfFamily pairRowData queryFn before S1.6), verbatim apart from inputs.
function oldPairRows(customStart: string | undefined, customEnd: string | undefined, touchNum: number, bar: BarMode) {
  const all = defs.map(({ def, legs: ab }) => {
    const sa = ab ? legs.get(ab[0]) : undefined, sb = ab ? legs.get(ab[1]) : undefined;
    return { def, legs: ab, bars: sa?.length && sb?.length ? ratioBars(sa, sb) : [] };
  });
  const perf: any[] = [], monthly: any[] = [], seasonal: any[] = [], skipped: string[] = [];
  const pmv = withBar(bar);
  for (let i = 0; i < all.length; i++) {
    const { def, legs: ab } = all[i];
    const bars = resampleBars(all[i].bars, bar);
    if (!ab || bars.length < 30) { skipped.push(def); continue; }
    try {
      const pseudo: any = { id: `PAIR:${def}`, name: def, tickers: ab };
      const brand = (row: any) => row && Object.assign(row, { name: "Pair · ratio", isPair: true });
      perf.push(brand(basketPerfRow(pseudo, bars as BasketBar[], customStart || undefined, customEnd || undefined, pmv)));
      monthly.push(brand(basketMonthlyRow(pseudo, bars as BasketBar[], touchNum, pmv)));
      seasonal.push(brand(basketSeasonalRow(pseudo, bars as BasketBar[], SEASONAL_SCAN_DEFAULTS, pmv)));
    } catch { skipped.push(def); }
  }
  return { perf: perf.filter(Boolean), monthly: monthly.filter(Boolean), seasonal: seasonal.filter(Boolean), skipped };
}

const packed: PackedLeg[] = structuredClone([...legs].filter(([, s]) => s.length).map(([sym, s]) => ({ sym, dates: s.map((p) => p.time), values: Float64Array.from(s, (p) => p.value) })));
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

console.log("1. Pair rows: worker kernel == old inline loop");
for (const bar of ["daily", "weekly", "monthly"] as BarMode[]) {
  for (const [cs, ce] of [[undefined, undefined], ["2015-03-02", "2019-07-15"]] as Array<[string | undefined, string | undefined]>) {
    const want = oldPairRows(cs, ce, 3, bar);
    const got = buildPairRows(packed, structuredClone(defs), { customStart: cs, customEnd: ce, scan: SEASONAL_SCAN_DEFAULTS, touchNum: 3, bar });
    const tag = `${bar}${cs ? " custom" : ""}`;
    check(same(got.perf, want.perf), `${tag}: ${want.perf.length} Periods rows identical`);
    check(same(got.monthly, want.monthly), `${tag}: Monthly rows identical`);
    check(same(got.seasonal, want.seasonal), `${tag}: Seasonal rows identical (${want.seasonal.reduce((n, r: any) => n + r.bullish.length + r.bearish.length, 0)} windows)`);
    check(same(got.skipped, want.skipped), `${tag}: skipped ${JSON.stringify(want.skipped)}`);
  }
}

console.log("2. Basket rows: kernel (bars through pack → clone → unpack) == old per-basket code");
for (const view of [{ mode: "pct" as const, spec: { scale: 1 } }, { mode: "level" as const, spec: { scale: 100 } }]) {
  for (const bar of ["daily", "weekly"] as BarMode[]) {
    const mv = bar === "daily" ? view : { ...view, bar };
    const items = ["AAA", "CCC", "DDD"].map((sym) => ({ subject: { id: `B:${sym}`, name: `Basket ${sym}`, tickers: ["x", "y", "z"] }, bars: legs.get(sym)!.map((p) => ({ date: p.time, close: p.value })) }));
    const want = { perf: [] as any[], monthly: [] as any[], seasonal: [] as any[] };
    for (const { subject, bars } of items) {
      const cb = resampleBars(bars, bar);
      want.perf.push(basketPerfRow(subject, cb, undefined, undefined, mv));
      want.monthly.push(basketMonthlyRow(subject, cb, 3, mv));
      want.seasonal.push(basketSeasonalRow(subject, cb, SEASONAL_SCAN_DEFAULTS, mv));
    }
    const wire = structuredClone(items.map((it) => ({ subject: it.subject, ...packBarsArr(it.bars) })));
    const got = buildBasketRows(wire.map((it) => ({ subject: it.subject, bars: unpackBarsArr(it) })), { scan: SEASONAL_SCAN_DEFAULTS, touchNum: 3, bar, view: mv });
    const tag = `${view.mode} ${bar}`;
    check(same(got.perf, want.perf) && same(got.monthly, want.monthly) && same(got.seasonal, want.seasonal), `${tag}: Periods / Monthly / Seasonal rows identical`);
  }
}

console.log("3. Seasonal-only rows (excess vs scope / sub-industry): kernel == the old per-name loop");
for (const view of [{ mode: "pct" as const, spec: { scale: 1 } }, { mode: "level" as const, spec: { scale: 100 } }]) {
  for (const bar of ["daily", "weekly", "monthly"] as BarMode[]) {
    const mv = bar === "daily" ? view : { ...view, bar };
    const items = ["AAA", "BBB", "DDD"].map((sym) => ({ subject: { id: `EX:${sym}`, name: `${sym} ÷ scope`, tickers: [sym] }, bars: legs.get(sym)!.map((p) => ({ date: p.time, close: p.value })) }));
    const want = items.map(({ subject, bars }) => ({ id: subject.id, row: basketSeasonalRow(subject, resampleBars(bars, bar), SEASONAL_SCAN_DEFAULTS, mv) }));
    const wire = structuredClone(items.map((it) => ({ subject: it.subject, ...packBarsArr(it.bars) })));
    const got = buildSeasonalRows(wire.map((it) => ({ subject: it.subject, bars: unpackBarsArr(it) })), { scan: SEASONAL_SCAN_DEFAULTS, bar, view: mv });
    check(same(got, want), `${view.mode} ${bar}: ${want.length} seasonal rows identical`);
  }
}

console.log(failures ? `\n${failures} FAILED` : "\nall passed");
process.exit(failures ? 1 : 0);
