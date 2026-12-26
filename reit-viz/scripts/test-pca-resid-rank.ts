// Golden tests for PCA Residual Rank (lib/pcaResidRank). Run: npx tsx scripts/test-pca-resid-rank.ts
import { buildPRInput, computePcaResid, sScoresAt, validatePcaResid, PR_DEFAULTS, type PRInput } from "../client/src/lib/pcaResidRank";

let failures = 0;
const check = (c: boolean, m: string) => { console.log(`${c ? "  ok  " : "  FAIL"} ${m}`); if (!c) failures++; };
function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const g = (r: () => number) => Math.sqrt(-2 * Math.log(Math.max(r(), 1e-12))) * Math.cos(2 * Math.PI * r());
const DATES: string[] = []; for (let t = Date.parse("2016-01-01T00:00:00Z"); DATES.length < 2000; t += 864e5) { const d = new Date(t); if (d.getUTCDay() % 6) DATES.push(d.toISOString().slice(0, 10)); }

/** N stocks = 2 common factors + an idiosyncratic part that is OU (theta > 0) or a random walk (theta = 0). */
function universe(seed: number, N: number, theta: number) {
  const r = rng(seed), T = DATES.length;
  const b1 = Array.from({ length: N }, () => 0.8 + 0.4 * r()), b2 = Array.from({ length: N }, (_, j) => (j % 2 ? 1 : -1) * (0.3 + 0.3 * r()));
  const idio = new Float64Array(N); const px = Array.from({ length: N }, () => [50]);
  for (let t = 1; t < T; t++) {
    const f1 = 0.01 * g(r), f2 = 0.006 * g(r);
    for (let j = 0; j < N; j++) {
      const prev = idio[j]; idio[j] += -theta * idio[j] + 0.008 * g(r);
      px[j].push(px[j][t - 1] * Math.exp(b1[j] * f1 + b2[j] * f2 + (idio[j] - prev)));
    }
  }
  return px.map((closes, j) => ({ ticker: `S${j}`, dates: DATES, closes }));
}

console.log("1. alignment + mechanics");
{
  const u = universe(1, 20, 0.08);
  const inp = buildPRInput(u, 1800);
  check(inp.rets.length === 1800 && inp.tickers.length === 20, `${inp.rets.length} return rows × ${inp.tickers.length} names`);
  const d = sScoresAt(inp, inp.rets.length - 1, PR_DEFAULTS)!;
  check(d.explained > 0.5, `top 3 factors explain ${(d.explained * 100).toFixed(0)}% (2 planted factors)`);
  const ok = d.rows.filter((r) => r.s != null);
  check(ok.length >= 14 && ok.every((r) => r.halfLife! > 0), `${ok.length}/20 residuals mean-revert; median half-life ${ok.map((r) => r.halfLife!).sort((a, b) => a - b)[ok.length >> 1].toFixed(1)}d (true ≈ ${(Math.LN2 / 0.083).toFixed(1)}d)`);
  check(d.rows.every((r) => r.r2 > 0.3), `factors explain each stock (min R² ${Math.min(...d.rows.map((r) => r.r2)).toFixed(2)})`);
}

console.log("2. no look-ahead");
{
  const inp = buildPRInput(universe(2, 15, 0.08), 1500);
  const t = 1200;
  const full = sScoresAt(inp, t, PR_DEFAULTS)!;
  const cut: PRInput = { ...inp, dates: inp.dates.slice(0, t + 1), rets: inp.rets.slice(0, t + 1) };
  const part = sScoresAt(cut, t, PR_DEFAULTS)!;
  const same = full.rows.every((r, i) => r.s === part.rows[i].s && r.resid === part.rows[i].resid);
  check(same && part.rows.every((r) => r.fwd === null), "scores at t identical with every later row removed (and no forward return then)");
}

console.log("3. Validate: OU residuals revert, random-walk residuals don't");
{
  const cfg = { ...PR_DEFAULTS, years: 5 };
  const ou = computePcaResid(buildPRInput(universe(3, 30, 0.08), 1900), cfg);
  const v = validatePcaResid(ou.months, cfg);
  check((v.icRes.t ?? 0) > 3 && (v.signals.t ?? 0) > 2, `OU: residual IC t ${v.icRes.t?.toFixed(2)} (mean ${v.icRes.mean?.toFixed(3)}), signals ${v.signals.mean?.toFixed(2)}% per ${cfg.h}d (t ${v.signals.t?.toFixed(2)}, ${v.signals.perMonth.toFixed(1)}/month)`);
  const rw = computePcaResid(buildPRInput(universe(4, 30, 0), 1900), cfg);
  const w = validatePcaResid(rw.months, cfg);
  check(Math.abs(w.icRes.t ?? 0) < 2.5, `random walk: residual IC t ${w.icRes.t?.toFixed(2)}, signals t ${w.signals.t?.toFixed(2)}`);
}

console.log("4. fast eigen path (subspace iteration) matches the exact Jacobi path");
{
  const inp = buildPRInput(universe(7, 90, 0.08), 600);
  const t = inp.rets.length - 1;
  const a = sScoresAt(inp, t, { ...PR_DEFAULTS, eigen: "exact" })!, b = sScoresAt(inp, t, { ...PR_DEFAULTS, eigen: "fast" })!;
  const ds = a.rows.map((r, i) => (r.s == null || b.rows[i].s == null ? (r.s === b.rows[i].s ? 0 : 1) : Math.abs(r.s - b.rows[i].s!)));
  check(Math.abs(a.explained - b.explained) < 1e-6 && Math.max(...ds) < 1e-4, `90 names: explained ${a.explained.toFixed(4)} vs ${b.explained.toFixed(4)}, max |Δs| ${Math.max(...ds).toExponential(1)}`);
}

console.log("5. short gaps carry the last price; long gaps and the tail after the last price don't");
{
  const d = Array.from({ length: 30 }, (_, i) => `2026-01-${String(i + 1).padStart(2, "0")}`);
  const full = { ticker: "A", dates: d, closes: d.map((_, i) => 100 + i) };
  const holiday = { ticker: "B", dates: d.filter((_, i) => i !== 10), closes: d.filter((_, i) => i !== 10).map((_, i) => 50 + i) };
  const longGap = { ticker: "C", dates: d.filter((_, i) => i < 5 || i > 15), closes: d.filter((_, i) => i < 5 || i > 15).map(() => 20) };
  const ended = { ticker: "D", dates: d.slice(0, 20), closes: d.slice(0, 20).map(() => 10) };
  const inp = buildPRInput([full, holiday, longGap, ended], 40);
  const col = (j: number) => inp.rets.map((r) => r[j]);
  check(col(1).every(Number.isFinite), "B's one-day holiday: every return defined (0% on the holiday)");
  check(col(2).filter((v) => !Number.isFinite(v)).length > 0, "C's 10-day gap stays NaN past the 5-row carry");
  check(col(3).slice(19).every((v) => !Number.isFinite(v)), "D after its last price: NaN, not a flat line");
}

console.log(failures ? `\n${failures} FAILURE(S)` : "\nall passed");
process.exit(failures ? 1 : 0);
