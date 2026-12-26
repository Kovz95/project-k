// PCA group runs: the top-k solver must match the exact one, and a short history
// must not shrink the whole run's window.
// Run from reit-viz/: npx tsx --tsconfig tsconfig.json scripts/test-pca-group.ts
import { computePCA, computeTopPCA, prepGroupPrices, toLogReturns } from "../client/src/lib/pcaMath";

let fails = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) fails++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name} ${detail}`);
};
let seed = 3;
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
const days: string[] = [];
for (const d = new Date("2023-01-02T00:00:00Z"); days.length < 700; d.setUTCDate(d.getUTCDate() + 1)) {
  if (d.getUTCDay() % 6) days.push(d.toISOString().slice(0, 10));
}

function returns(names: number, T: number): number[][] {
  const f = Array.from({ length: 4 }, () => Array.from({ length: T }, gauss));
  const betas = Array.from({ length: names }, () => f.map((_, c) => gauss() * (1.5 / (c + 1))));
  return Array.from({ length: T }, (_, t) => betas.map((b) => b.reduce((s, x, c) => s + x * f[c][t], 0) * 0.01 + gauss() * 0.008));
}

for (const mode of ["correlation", "covariance"] as const) {
  const X = returns(60, 300);
  const input = { rowLabels: X.map((_, i) => String(i)), colLabels: X[0].map((_, i) => `N${i}`), matrix: X };
  const exact = computePCA(input, { mode, maxComponents: 10 });
  const top = computeTopPCA(input, { mode, maxComponents: 10 });
  let worstEig = 0, worstVar = 0, worstLoad = 0;
  for (let c = 0; c < 4; c++) { // the components a user reads; later ones are noise-level
    worstEig = Math.max(worstEig, Math.abs(exact.eigenvalues[c] - top.eigenvalues[c]) / exact.eigenvalues[c]);
    worstVar = Math.max(worstVar, Math.abs(exact.varianceExplained[c] - top.varianceExplained[c]));
    for (let v = 0; v < 60; v++) worstLoad = Math.max(worstLoad, Math.abs(exact.loadings[v][c] - top.loadings[v][c]));
  }
  check(`${mode}: eigenvalues match`, worstEig < 1e-6, worstEig.toExponential(2));
  check(`${mode}: variance explained matches`, worstVar < 1e-6, worstVar.toExponential(2));
  check(`${mode}: loadings match, signs included`, worstLoad < 1e-4, worstLoad.toExponential(2));
  check(`${mode}: scores have 10 columns`, top.scores[0].length === 10 && top.loadings.length === 60);
}

const t0 = performance.now();
const big = returns(1500, 756);
const built = performance.now();
const r = computeTopPCA({ rowLabels: big.map((_, i) => String(i)), colLabels: big[0].map((_, i) => `N${i}`), matrix: big }, { mode: "correlation", maxComponents: 10 });
const ms = performance.now() - built;
check("1,500 names x 756 bars finishes quickly", ms < 60_000, `${(ms / 1000).toFixed(1)}s, PC1 ${(r.varianceExplained[0] * 100).toFixed(1)}% (data built in ${((built - t0) / 1000).toFixed(1)}s)`);

const walk = (n: number) => { let p = 100; return Array.from({ length: n }, () => (p *= Math.exp(0.01 * gauss()))); };
const series = Array.from({ length: 12 }, (_, i) => ({ label: `N${i}`, dates: days, values: walk(700) }));
series.push({ label: "IPO", dates: days.slice(-130), values: walk(130) });
series.push({ label: "DEAD", dates: days.slice(0, 600), values: walk(600) });
const prep = prepGroupPrices(series, 120);
check("a recent listing is reported, not allowed to shrink the window", prep.tooShort.includes("IPO") && prep.dates.length === 700, prep.dates.length);
check("a dead listing is reported", prep.stale.includes("DEAD"));
check("the rest all run", prep.tickers.length === 12 && toLogReturns(prep.prices).length === 699);

process.exit(fails ? 1 : 0);
