// One indicator library (docs/one-indicator-library-plan.md, step 8 part 3): every indicator in the app is the
// engine's, reached through the door (client/src/lib/engine). Two tests hold it there.
//   - The source test: no file of the app's (the client, the server, shared) does an indicator's arithmetic itself.
//     Statistics with their own definitions (z-scores, regressions, correlations, returns, a scale) are allowed, each
//     file listed with what it computes.
//   - The list test: every Charts indicator in the list (shared/indicatorCatalog.json) is an engine call, but the three
//     that stay Charts' own TypeScript (choice K1 of the gaps plan): HMM Regimes, S/R Levels and Chart Patterns.
// Run from reit-viz/: npx tsx --tsconfig tsconfig.json --test scripts/one-library.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const walk = (d: string): string[] =>
  fs.readdirSync(path.resolve(ROOT, d), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? (e.name === "node_modules" ? [] : walk(`${d}/${e.name}`)) : /\.(ts|tsx|mts)$/.test(e.name) ? [`${d}/${e.name}`] : []);
/** The door, and the gRPC client's generated code. */
const NOT_THE_APP = /^client\/src\/lib\/engine\/|^server\/stockAlerts\/gen\//;
const APP = ["client/src", "server", "shared"].flatMap(walk).filter((f) => !NOT_THE_APP.test(f));
/** A file's code without its comments (a comment may say how an indicator is computed). */
const code = (f: string) =>
  fs.readFileSync(path.resolve(ROOT, f), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
    .replace(/(^|[^:"'`\\])\/\/[^\n]*/g, "$1");

// ── The source test ─────────────────────────────────────────────────────────────────────────────────────────────────

// A loop over a trailing window: up from an index less a length (k = i - w + 1; k <= i; k++), or down from an index
// to one (k = i; k > i - w; k--).
const LOOP = String.raw`for\s*\(\s*let\s+(\w+)\s*=\s*(?:(?:Math\.max\(\s*0\s*,\s*)?[\w.]+(?:\s*\+\s*\d+)?\s*-\s*[\w.]+(?:\s*[-+]\s*\d+)?\s*\)?\s*;\s*\1\s*<=?\s*[^;]+;\s*\1(?:\+\+|\s*\+=\s*1)|[\w.]+\s*;\s*\1\s*>=?\s*[\w.]+\s*-\s*[^;]+;\s*\1--)\s*\)`;

/** An indicator's arithmetic, as the copies wrote it. */
const KINDS = {
  "RSI's averages": /\bavg(?:Gain|Loss)\b/,
  "RSI's formula": /100\s*-\s*100\s*\/\s*\(\s*1\s*\+/,
  "an EMA's smoothing factor": /\b2\s*\/\s*\(\s*[\w.]+\s*\+\s*1\s*\)/,
  "a true range": /Math\.max\(\s*[\w.[\]]+\s*-\s*[\w.[\]]+\s*,\s*Math\.abs\([^()]*-[^()]*\)\s*,\s*Math\.abs\(/,
  "Heikin-Ashi's close": /\(\s*[\w.[\]]+\s*\+\s*[\w.[\]]+\s*\+\s*[\w.[\]]+\s*\+\s*[\w.[\]]+\s*\)\s*\/\s*4\b/,
  "a path of bar-to-bar moves": /\+=\s*Math\.abs\(\s*[\w.]+\[\s*(\w+)\s*\]\s*-\s*[\w.]+\[\s*\1\s*-\s*1\s*\]\s*\)/,
  "a running window sum": /\b\w+\s*-=\s*[\w.]+\[\s*\w+\s*-\s*[\w.]+\s*\]/,
  "a trailing window's high or low": new RegExp(LOOP + String.raw`[\s\S]{0,220}?(?:[<>]=?\s*(\w+)\s*(?::[^)]*)?\)\s*\{?\s*\2\s*=|(\w+)\s*=\s*Math\.(?:max|min)\(\s*\3\s*,)`),
  "a trailing window's sum": new RegExp(LOOP + String.raw`\s*\{?\s*(?:const\s+\w+\s*=\s*[^;]+;\s*)?(?:if\s*\([^)]*\)\s*\{?\s*)?\w+\s*\+=\s*(?:[\w.]+\[\s*\1\s*\]|\w+)\s*;`),
} satisfies Record<string, RegExp>;
type Kind = keyof typeof KINDS;

/** Files whose arithmetic of one of those kinds is a statistic with its own definition, or no indicator at all: each
 *  kind it holds, and what it computes. */
const ALLOWED: Record<string, { kinds: Kind[]; why: string }> = {
  "client/src/components/CorrelationPanel.tsx": { kinds: ["a trailing window's sum"], why: "a rolling z-score of the pair's log ratio, and correlations" },
  "client/src/lib/pairMath.ts": { kinds: ["a trailing window's sum"], why: "rolling z-scores, betas and correlations of a pair's log ratio" },
  "server/pairsScreen.ts": { kinds: ["a trailing window's sum"], why: "the pairs screen's z-score of the log ratio and its rolling statistics" },
  "client/src/lib/corrMatrixMath.ts": { kinds: ["a running window sum"], why: "rolling means and deviations for z-scores and correlations" },
  "client/src/lib/dislocRank.ts": { kinds: ["a running window sum"], why: "a rolling z-score of a spread" },
  "client/src/lib/dislocKernel.ts": { kinds: ["a running window sum", "a trailing window's sum"], why: "returns summed over a window (a move, not an average)" },
  "client/src/lib/correlationEngine.ts": { kinds: ["a running window sum"], why: "partial autocorrelations (Durbin–Levinson's recursion)" },
  "client/src/lib/dataService.ts": { kinds: ["a trailing window's sum"], why: "a rolling regression's hedge ratio for a pair's spread" },
  "client/src/lib/pairBacktest.ts": { kinds: ["a trailing window's sum"], why: "a rolling regression's hedge ratio, lagged a bar" },
  "client/src/lib/pairsScreenerMath.ts": { kinds: ["a trailing window's sum"], why: "a rolling regression's residual z-score" },
  "server/routes.ts": { kinds: ["a trailing window's sum"], why: "a workbook metric's average over the days asked for (a screen's value, not a line)" },
  "client/src/lib/workerPool.ts": {
    kinds: ["a running window sum"],
    why: "the EWO optimizer's threshold scale: the mean of the closes so far, a year's once there is one; the EWO is the engine's",
  },
  "client/src/lib/eventStudy.ts": { kinds: ["RSI's averages"], why: "avgLoss is a study's average losing return, not an RSI" },
  "client/src/lib/priceVariant.ts": { kinds: ["Heikin-Ashi's close"], why: "the OHLC/4 price an input can read, not a candle" },
  "client/src/lib/inputSeriesSelector.tsx": { kinds: ["Heikin-Ashi's close"], why: "the OHLC/4 price an input can read, not a candle" },
  "client/src/lib/ratesForward.ts": { kinds: ["Heikin-Ashi's close"], why: "the convexity score: the average of its four parts (moved from pages/RatesForward.tsx)" },
  "client/src/lib/hints/maCrossover.ts": { kinds: ["an EMA's smoothing factor"], why: "help text: says how an EMA weighs its bars" },
  "client/src/lib/hints/harsiOptimizer.ts": { kinds: ["Heikin-Ashi's close"], why: "help text: says how a Heikin-Ashi candle is made" },
};

test("no file of the app's does an indicator's arithmetic itself: it asks the door", () => {
  const found: Record<string, Kind[]> = {};
  for (const f of APP) {
    const src = code(f);
    for (const [kind, re] of Object.entries(KINDS) as [Kind, RegExp][]) if (re.test(src)) (found[f] ??= []).push(kind);
  }
  const bad = Object.entries(found).flatMap(([f, kinds]) => kinds.filter((k) => !ALLOWED[f]?.kinds.includes(k)).map((k) => `${f}: ${k}`));
  assert.deepEqual(bad, [], "compute these through @/lib/engine/charts (or, for a statistic of its own, list the file in ALLOWED with why)");
  // The list is kept honest: an exception nothing needs any more is taken off.
  const stale = Object.entries(ALLOWED).flatMap(([f, { kinds }]) => kinds.filter((k) => !found[f]?.includes(k)).map((k) => `${f}: ${k}`));
  assert.deepEqual(stale, [], "no longer hold this: remove them from ALLOWED");
});

test("each kind of arithmetic is found where it is written", () => {
  // What the copies looked like before the door took them over (step 8 part 3): each is found.
  const COPIES: [Kind, string][] = [
    ["a running window sum", "let sum = 0;\nfor (let i = 0; i < n; i++) {\n  sum += c[i];\n  if (i >= L) sum -= c[i - L];\n  if (i >= L - 1) sma[i] = sum / L;\n}"],
    ["a trailing window's sum", "for (let k = i + 1 - n; k <= i; k++) s += p[k];"],
    ["a trailing window's high or low", "for (let j = i - window + 1; j <= i; j++) {\n  const c = tf.closes[j];\n  if (kind === \"max\" ? c > ext : c < ext) ext = c;\n}"],
    ["a trailing window's high or low", "for (let i = n - L; i < n; i++) { if (x[i] >= hi) { hi = x[i]; iHi = i; } if (x[i] <= lo) { lo = x[i]; iLo = i; } }"],
    ["a trailing window's high or low", "for (let k = i; k > i - w && k >= 0; k--) { const v = macd[k]; if (!Number.isFinite(v)) continue; if (v > h) h = v; if (v < l) l = v; }"],
    ["a trailing window's high or low", "for (let k = Math.max(0, i - spec.year + 1); k <= i; k++) { lo = Math.min(lo, fb[k].low); hi = Math.max(hi, fb[k].high); }"],
    ["a path of bar-to-bar moves", "let path = 0; for (let i = n - w; i < n; i++) path += Math.abs(x[i] - x[i - 1]);"],
    ["Heikin-Ashi's close", "const haC = (o + h + l + c) / 4;"],
    ["RSI's formula", "out[i] = 100 - 100 / (1 + avgGain / avgLoss);"],
    ["RSI's averages", "avgGain = (avgGain * (p - 1) + g) / p;"],
    ["an EMA's smoothing factor", "const k = 2 / (period + 1);"],
    ["a true range", "const tr = Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1]));"],
  ];
  for (const [kind, src] of COPIES) assert.ok(KINDS[kind].test(src), `${kind}: ${src}`);
  // …and a whole-series scan (an axis's range) or a loop from the start is no window.
  for (const src of ["for (let i = 0; i < v.length; i++) { if (v[i] > hi) hi = v[i]; }", "for (let k = order.length - 1; k >= 0; k--) { run = Math.min(run, p[k]); }"]) {
    assert.ok(!KINDS["a trailing window's high or low"].test(src), src);
  }
});

// ── The list test ───────────────────────────────────────────────────────────────────────────────────────────────────

interface Entry { id: string; status: string; charts?: string[]; engine?: string[] }
const CATALOG: { entries: Entry[] } = JSON.parse(fs.readFileSync(path.resolve(ROOT, "shared/indicatorCatalog.json"), "utf8"));

/** The three Charts tools that stay TypeScript (gaps plan K1: they look ahead, and no alert reads them), and their
 *  files. */
const CHARTS_OWN: Record<string, string> = {
  hmm_regime: "client/src/lib/adaptiveModels.ts",
  sr_levels: "client/src/lib/srLevels.ts",
  patterns: "client/src/lib/detectChartPatterns.ts",
};

test("every Charts indicator is an engine call, but HMM Regimes, S/R Levels and Chart Patterns", () => {
  const bad: string[] = [];
  for (const e of CATALOG.entries) {
    if (!e.charts?.length) continue;
    if (CHARTS_OWN[e.id]) {
      if (e.status !== "never") bad.push(`${e.id}: one of the three is listed as ${e.status}`);
      continue;
    }
    // `same`: the engine's functions, with parity cases; `bridge`: the Alert indicator, any engine expression.
    if (!((e.status === "same" && e.engine?.length) || e.status === "bridge")) bad.push(`${e.id}: ${e.status}`);
  }
  assert.deepEqual(bad, [], "a Charts indicator draws from the engine (status same, with its functions)");
  for (const [id, file] of Object.entries(CHARTS_OWN)) {
    assert.ok(CATALOG.entries.some((e) => e.id === id && e.charts?.length), `${id} is in the list`);
    assert.ok(fs.existsSync(path.resolve(ROOT, file)), `${id}'s TypeScript is ${file}`);
  }
});
