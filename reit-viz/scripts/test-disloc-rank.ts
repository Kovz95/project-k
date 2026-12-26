// Golden tests for Correlation › Disloc › Reversion rank (lib/dislocRank). Run: npx tsx scripts/test-disloc-rank.ts
import { pairSpread, trailingZ, findEpisodes, pairNow, pairHistory, statsOf, validateDisloc, drScore, DR_DEFAULTS, type TickerSeries } from "../client/src/lib/dislocRank";

let failures = 0;
const check = (c: boolean, m: string) => { console.log(`${c ? "  ok  " : "  FAIL"} ${m}`); if (!c) failures++; };
function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const g = (r: () => number) => Math.sqrt(-2 * Math.log(Math.max(r(), 1e-12))) * Math.cos(2 * Math.PI * r());
const dates: string[] = []; for (let t = Date.parse("2010-01-04T00:00:00Z"); dates.length < 3200; t += 864e5) { const d = new Date(t); if (d.getUTCDay() % 6) dates.push(d.toISOString().slice(0, 10)); }
/** A common factor + an idiosyncratic spread: OU (theta > 0, mean-reverting) or a random walk (theta = 0). */
function family(n: number, seed: number, theta: number): TickerSeries[] {
  const r = rng(seed); const f: number[] = [0]; for (let i = 1; i < dates.length; i++) f.push(f[i - 1] + 0.01 * g(r));
  return Array.from({ length: n }, (_, k) => {
    let u = 0; const c = new Float64Array(dates.length);
    for (let i = 0; i < dates.length; i++) { if (i) u += -theta * u + 0.008 * g(r); c[i] = 100 * Math.exp(f[i] + u); }
    return { ticker: `T${seed}_${k}`, dates, closes: c };
  });
}

console.log("1. mechanics");
{
  const [A, B] = family(2, 1, 0.05);
  const { s } = pairSpread(A, B);
  const z = trailingZ(s, 252);
  const mean = s.slice(500 - 251, 501).reduce((a, b) => a + b, 0) / 252;
  const sd = Math.sqrt(s.slice(500 - 251, 501).reduce((a, b) => a + (b - mean) ** 2, 0) / 252);
  check(Math.abs(z[500] - (s[500] - mean) / sd) < 1e-9, "trailing z = (s − mean) / sd over the last 252 days");
  const eps = findEpisodes(s, z, DR_DEFAULTS);
  check(eps.length > 10 && eps.every((e, k) => k === 0 || e.i >= eps[k - 1].i + DR_DEFAULTS.h), `${eps.length} episodes, never overlapping`);
  check(eps.every((e) => Math.abs(z[e.i]) >= 2 && Math.abs(z[e.i - 1]) < 2), "each starts on the crossing of |z| = 2");
  const e = eps[0];
  check(Math.abs(e.ret - (-e.side * (s[e.i + 21] - s[e.i]) * 100)) < 1e-12, "fade return = −side × spread change over h");
  const p = pairNow(A, B)!;
  check(p.side === 0 || (p.side > 0 ? p.short === A.ticker && p.long === B.ticker : p.long === A.ticker), "A rich (z > 0) → short A, long B");
}

console.log("2. today's track record uses only finished episodes (no look-ahead)");
{
  const [A, B] = family(2, 7, 0.04);
  const cut = 2500;
  const trunc = (x: TickerSeries): TickerSeries => ({ ...x, dates: x.dates.slice(0, cut + 1), closes: x.closes.slice(0, cut + 1) });
  const now = pairNow(trunc(A), trunc(B))!;
  const { s } = pairSpread(A, B); const z = trailingZ(s, 252);
  const fromFull = findEpisodes(s, z, DR_DEFAULTS).filter((e) => e.doneAt <= cut && (now.side === 0 || e.side === now.side));
  const st = statsOf(fromFull);
  check(now.stats.n === st.n && now.stats.mean === st.mean, `as of day ${cut}: ${now.stats.n} episodes, same as the full history's episodes finished by then`);
}

console.log("3. mean-reverting spreads: fading pays and the ranking finds the faster reverters");
{
  const fast = family(6, 21, 0.06), slow = family(6, 22, 0.004);
  const v = validateDisloc([...fast, ...slow], { ...DR_DEFAULTS, by: "expected", years: 6, maxPairs: 10_000 });
  console.log(`     fade-all ${v.fadeAll.mean?.toFixed(3)}% (t ${v.fadeAll.t?.toFixed(2)}) · IC ${v.ic.mean?.toFixed(3)} (t ${v.ic.t?.toFixed(2)}) · |z| IC t ${v.icZ.t?.toFixed(2)} · ${v.candidates} candidates`);
  check((v.fadeAll.mean ?? 0) > 0 && (v.fadeAll.t ?? 0) > 2, "fading stretched pairs pays on OU spreads");
  const pf = pairNow(fast[0], fast[1])!, ps = pairNow(slow[0], slow[1])!;
  check((pf.stats.mean ?? 0) > (ps.stats.mean ?? 0), `a fast-reverting pair's track record beats a slow one (${pf.stats.mean?.toFixed(2)} vs ${ps.stats.mean?.toFixed(2)})`);
  check(drScore(pf, "expected", 1) === pf.stats.expected && drScore(pf, "expected", 10_000) === null, "min episodes gates the score");
}

console.log("4. random-walk spreads: fading doesn't pay");
{
  const rw = family(8, 31, 0);
  const v = validateDisloc(rw, { ...DR_DEFAULTS, by: "expected", years: 6, maxPairs: 10_000 });
  console.log(`     fade-all ${v.fadeAll.mean?.toFixed(3)}% (t ${v.fadeAll.t?.toFixed(2)}) · IC t ${v.ic.t?.toFixed(2)}`);
  check(Math.abs(v.fadeAll.t ?? 0) < 2.5, "no fade edge on random-walk spreads");
}

console.log("pairHistory = pairNow on the truncated series (Rank Matrix Validate)");
{
  const fam = family(3, 91, 0.05);
  const A = fam[0], B = fam[1];
  const asOfs = [400, 700, 1000, 1300, A.dates.length - 1].map((i) => A.dates[i]);
  const hist = pairHistory(A, B, asOfs, DR_DEFAULTS);
  let same = 0, diff = 0;
  asOfs.forEach((d, k) => {
    const cut = (x: TickerSeries) => { const n = x.dates.filter((q) => q <= d).length; return { ticker: x.ticker, dates: x.dates.slice(0, n), closes: x.closes.slice(0, n) }; };
    const a = pairNow(cut(A), cut(B), DR_DEFAULTS), b = hist[k];
    const key = (p: any) => (p ? `${p.z?.toFixed(9)}|${p.side}|${p.stretched}|${p.stats.n}|${p.stats.expected?.toFixed(9)}|${p.allEpisodes}` : "null");
    if (key(a) === key(b)) same++; else { diff++; console.log("   ", d, key(a), "vs", key(b)); }
  });
  check(diff === 0 && same === asOfs.length, `${same}/${asOfs.length} dates identical`);
}

console.log(failures ? `\n${failures} FAILURE(S)` : "\nall passed");
process.exit(failures ? 1 : 0);
