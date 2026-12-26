// Golden tests for Technical Strength Rank (lib/strengthRank). Run: npx tsx scripts/test-strength-rank.ts
import { computeStrength, scoreGroup, validateStrength, COMPONENTS, type StrBars, type StrTicker, type CompKey } from "../client/src/lib/strengthRank";

let failures = 0;
const check = (c: boolean, m: string) => { console.log(`${c ? "  ok  " : "  FAIL"} ${m}`); if (!c) failures++; };
function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const g = (r: () => number) => Math.sqrt(-2 * Math.log(Math.max(r(), 1e-12))) * Math.cos(2 * Math.PI * r());
const DATES: string[] = []; for (let t = Date.parse("2013-01-01T00:00:00Z"); DATES.length < 2600; t += 864e5) { const d = new Date(t); if (d.getUTCDay() % 6) DATES.push(d.toISOString().slice(0, 10)); }
const ALL: CompKey[] = COMPONENTS.map((c) => c.k);

function series(seed: number, drift: (i: number) => number): StrBars {
  const r = rng(seed); const c: number[] = [], h: number[] = [], l: number[] = []; let p = 50;
  for (let i = 0; i < DATES.length; i++) { p *= Math.exp(drift(i) + 0.012 * g(r)); c.push(p); h.push(p * (1 + Math.abs(0.005 * g(r)))); l.push(p * (1 - Math.abs(0.005 * g(r)))); }
  return { ticker: `S${seed}`, dates: DATES, closes: c, highs: h, lows: l };
}

console.log("1. a steady up-trend scores high, a down-trend low");
{
  const upT = computeStrength(series(1, () => 0.0012), 21, 5)!, dn = computeStrength(series(2, () => -0.0012), 21, 5)!;
  check(upT.now.ttD! >= 6 && upT.now.ttW! >= 6 && upT.now.slopeD === 1 && upT.now.mtf === 3, `up-trend: TT D ${upT.now.ttD}/7, W ${upT.now.ttW}/7, slope ${upT.now.slopeD}, timeframes ${upT.now.mtf}/3`);
  const avg = (r: StrTicker, f: (p: StrTicker["now"]) => number | null) => { const v = r.months.map(f).filter((x): x is number => x != null); return v.reduce((a, x) => a + x, 0) / v.length; };
  check(avg(dn, (p) => p.ttD) < 2 && avg(dn, (p) => p.slopeD) < -0.5 && avg(dn, (p) => p.mtf) < 0.7, `down-trend month-end averages: TT D ${avg(dn, (p) => p.ttD).toFixed(1)}, slope ${avg(dn, (p) => p.slopeD).toFixed(2)}, timeframes ${avg(dn, (p) => p.mtf).toFixed(2)}`);
  const sc = upT.months.map((p, k) => scoreGroup([p, dn.months[k]], ALL));
  const ma = sc.reduce((a, x) => a + (x[0].score ?? 0), 0) / sc.length, mb = sc.reduce((a, x) => a + (x[1].score ?? 0), 0) / sc.length;
  check(ma > 85 && mb < 20, `average composite ${ma.toFixed(0)} vs ${mb.toFixed(0)}`);
}

console.log("2. no look-ahead: month-end readings don't change when later bars are removed");
{
  const b = series(5, (i) => 0.0008 * Math.sin(i / 200));
  const full = computeStrength(b, 21, 6)!;
  const cut = 2200;
  const part = computeStrength({ ...b, dates: b.dates.slice(0, cut), closes: b.closes.slice(0, cut), highs: b.highs.slice(0, cut), lows: b.lows.slice(0, cut) }, 21, 6)!;
  const fm = new Map(full.months.map((p) => [p.ym, p]));
  const key = (p: any) => `${p.ttD}|${p.ttW}|${p.slopeD}|${p.slopeW}|${p.mtf}|${p.rsRaw?.toFixed(9)}`;
  let same = 0, diff = 0; const bad: string[] = [];
  for (const p of part.months) { const q = fm.get(p.ym); if (!q) continue; if (key(p) === key(q)) same++; else { diff++; bad.push(`${p.ym} ${key(p)} vs ${key(q)}`); } }
  check(diff === 0 && same > 30, `${same} month-ends identical, ${diff} differ${bad.length ? " — " + bad[0] : ""}`);
}

console.log("3. Validate: persistent trend → composite IC positive; noise → none");
{
  const mk = (seed: number, persist: boolean): StrTicker[] => Array.from({ length: 30 }, (_, s) => {
    // Regimes of ~1 year with a per-regime drift; with `persist`, the drift continues into the next month.
    const r = rng(seed * 100 + s); let mu = 0; const drifts: number[] = [];
    for (let i = 0; i < DATES.length; i++) { if (i % 252 === 0) mu = persist ? (r() - 0.5) * 0.003 : 0; drifts.push(mu); }
    return computeStrength(series(seed * 1000 + s, (i) => drifts[i]), 21, 5)!;
  });
  const v = validateStrength(mk(3, true), ALL, 21);
  const t = (k: string) => v.tests.find((x) => x.k === k)!;
  check((t("score").t ?? 0) > 3, `trending regimes: composite IC t ${t("score").t?.toFixed(2)} (mean ${t("score").ic?.toFixed(3)}) over ${t("score").months} months`);
  const n = validateStrength(mk(4, false), ALL, 21);
  check(Math.abs(n.tests.find((x) => x.k === "score")!.t ?? 0) < 2.5, `noise: composite IC t ${n.tests.find((x) => x.k === "score")!.t?.toFixed(2)}`);
}

console.log(failures ? `\n${failures} FAILURE(S)` : "\nall passed");
process.exit(failures ? 1 : 0);
