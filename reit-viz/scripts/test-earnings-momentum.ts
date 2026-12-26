// Golden tests for Earnings Momentum Rank (lib/earningsMomentum). Run: npx tsx scripts/test-earnings-momentum.ts
import { computeEarningsMomentum, emPointAt, scoreEM, validateEM, EM_DEFAULTS, type EMInputs, type EMTicker } from "../client/src/lib/earningsMomentum";

let failures = 0;
const check = (c: boolean, m: string) => { console.log(`${c ? "  ok  " : "  FAIL"} ${m}`); if (!c) failures++; };
function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const g = (r: () => number) => Math.sqrt(-2 * Math.log(Math.max(r(), 1e-12))) * Math.cos(2 * Math.PI * r());
const DATES: string[] = []; for (let t = Date.parse("2015-01-01T00:00:00Z"); DATES.length < 2600; t += 864e5) { const d = new Date(t); if (d.getUTCDay() % 6) DATES.push(d.toISOString().slice(0, 10)); }

/** Prints every 63 bars; `pead` = share of the reaction that keeps drifting over the next 40 bars. */
function stock(seed: number, pead: number): EMInputs {
  const r = rng(seed), n = DATES.length; const drift = new Float64Array(n); const prints: EMInputs["prints"] = []; const shock = new Float64Array(n);
  for (let i = 40 + (seed % 60); i < n; i += 63) {
    const react = 4 * g(r); shock[i] = react / 100;
    for (let k = 1; k <= 40 && i + k < n; k++) drift[i + k] += (pead * react) / 100 / 40;
    prints.push({ reactionIdx: i, reactionDate: DATES[i], reportDate: DATES[i], reactionRet: react, surprisePct: react / 2 + g(r), surpriseBars: 3 });
  }
  const closes: number[] = []; let p = 30; for (let i = 0; i < n; i++) { p *= Math.exp(shock[i] + drift[i] + 0.01 * g(r)); closes.push(p); }
  for (const pr of prints) pr.reactionRet = (closes[pr.reactionIdx] / closes[pr.reactionIdx - 1] - 1) * 100;
  const guidance = prints.filter((_, k) => k % 4 === 0).map((pr) => ({ time: DATES[pr.reactionIdx], value: pr.reactionRet / 3 }));
  return { ticker: `E${seed}`, dates: DATES, closes, prints, guidance };
}

console.log("1. point-in-time reads");
{
  const x = stock(3, 0);
  const pr = x.prints[5], i = pr.reactionIdx;
  const at0 = emPointAt(x, i, EM_DEFAULTS), at3 = emPointAt(x, i + 3, EM_DEFAULTS);
  check(at0.reaction === pr.reactionRet && at0.surprise === null && at0.drift === 0, `on the reaction bar: reaction known, surprise not yet (window open), drift 0`);
  check(at3.surprise === pr.surprisePct, "3 bars later the surprise is known");
  const before = emPointAt(x, i - 1, EM_DEFAULTS);
  check(before.reactionDate === x.prints[4].reactionDate, "the bar before uses the previous print");
  const stale = emPointAt({ ...x, prints: x.prints.slice(0, 1) }, x.prints[0].reactionIdx + 200, EM_DEFAULTS);
  check(stale.reaction === null && stale.drift === null, "a print older than 95 bars doesn't count");
  const full = computeEarningsMomentum(x, EM_DEFAULTS)!;
  const cut = 2000;
  const part = computeEarningsMomentum({ ...x, dates: x.dates.slice(0, cut), closes: x.closes.slice(0, cut), prints: x.prints.filter((p) => p.reactionIdx < cut), guidance: x.guidance.filter((p) => p.time <= x.dates[cut - 1]) }, EM_DEFAULTS)!;
  const fm = new Map(full.months.map((p) => [p.ym, p]));
  const key = (p: any) => `${p.reaction}|${p.surprise}|${p.drift}|${p.guidance}`;
  let same = 0, diff = 0; for (const p of part.months) { const q = fm.get(p.ym); if (!q) continue; if (key(p) === key(q)) same++; else diff++; }
  check(diff === 0 && same > 30, `no look-ahead: ${same} month-ends identical, ${diff} differ`);
}

console.log("2. scoring");
{
  const pts = [stock(1, 0), stock(2, 0), stock(3, 0)].map((x) => computeEarningsMomentum(x, EM_DEFAULTS)!.now);
  const sc = scoreEM(pts, ["reaction", "drift"]);
  check(sc.every((s) => s.score != null && s.score >= 0 && s.score <= 100), `scores in 0–100 (${sc.map((s) => s.score?.toFixed(0)).join(", ")})`);
}

console.log("3. Validate: planted PEAD found, none without it");
{
  const mk = (base: number, pead: number): EMTicker[] => Array.from({ length: 40 }, (_, s) => computeEarningsMomentum(stock(base + s, pead), EM_DEFAULTS)!);
  const all = ["reaction", "surprise", "drift", "guidance"] as const;
  const v = validateEM(mk(100, 0.8), [...all], 21);
  const t = (k: string) => v.tests.find((x) => x.k === k)!;
  check((t("score").t ?? 0) > 3 && (t("reaction").t ?? 0) > 2, `PEAD: composite IC t ${t("score").t?.toFixed(2)}, reaction t ${t("reaction").t?.toFixed(2)}, surprise t ${t("surprise").t?.toFixed(2)}`);
  const n = validateEM(mk(500, 0), [...all], 21);
  check(Math.abs(n.tests.find((x) => x.k === "score")!.t ?? 0) < 2.5, `no drift: composite IC t ${n.tests.find((x) => x.k === "score")!.t?.toFixed(2)}`);
}

console.log(failures ? `\n${failures} FAILURE(S)` : "\nall passed");
process.exit(failures ? 1 : 0);
