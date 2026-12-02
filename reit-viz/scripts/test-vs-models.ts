// Weekly Ranks › Vs models maths (client/src/lib/vsModels.ts).
// Run from reit-viz/: npx tsx --tsconfig tsconfig.json scripts/test-vs-models.ts
import {
  CONSENSUS, addRuns, agreementOverTime, mergeRuns, agreementWith, buildRun, disagreements, headToHead, modelOrder, monthEndsSince,
  normalizeRunsBlob, pctOf, ranksByModel, RUNS_KEEP, spearmanRho, summarizeVs, weeklyRuns, yourOrderOn, type ModelRun,
} from "../client/src/lib/vsModels";
import type { RMColKey, RMColumn } from "../client/src/lib/rankMatrix";
import type { PriceBook } from "../client/src/lib/rankScorecard";

let fails = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) fails++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name} ${detail === "" ? "" : JSON.stringify(detail)}`);
};
const near = (a: number | null, b: number, eps = 1e-9) => a != null && Number.isFinite(a) && Math.abs(a - b) < eps;
const col = (k: RMColKey, vals: Record<string, number>): RMColumn => ({ k, cells: new Map(Object.entries(vals).map(([t, v]) => [t, { v, text: "" }])), t: null, tNote: "", missing: 0 });

// ── Spearman ────────────────────────────────────────────────────────────────
check("spearman: same order = +1", near(spearmanRho([1, 2, 3, 4, 5], [10, 20, 30, 40, 50]), 1));
check("spearman: reversed = −1", near(spearmanRho([1, 2, 3, 4, 5], [5, 4, 3, 2, 1]), -1));
check("spearman: monotone transform ignored", near(spearmanRho([1, 2, 3, 4, 5], [1, 4, 9, 16, 1000]), 1));
check("spearman: constant → null", spearmanRho([1, 2, 3], [7, 7, 7]) === null);

// ── Runs ────────────────────────────────────────────────────────────────────
const names = ["A", "B", "C", "D", "E", "F"];
// strength agrees with A>B>…>F; pca reversed; level likes A most (not counted).
const strength = col("strength", { A: 6, B: 5, C: 4, D: 3, E: 2, F: 1 });
const pca = col("pca", { A: 1, B: 2, C: 3, D: 4, E: 5, F: 6 });
const signal = col("signal", { A: 6, B: 5, C: 4, D: 3, E: 2 }); // F unscored
const level = col("level", { A: 100, B: 1, C: 2, D: 3, E: 4, F: 5 });
const run = buildRun(names, [strength, pca, signal, level], "2026-11-02", "bloomberg", "live", "t");
check("run keeps cols in order", run.cols.join() === "strength,pca,signal,level");
check("pctOf strength A = 100, F = 0", pctOf(run, "A", "strength") === 100 && pctOf(run, "F", "strength") === 0);
check("pctOf missing = null", pctOf(run, "F", "signal") === null && pctOf(run, "Z", "strength") === null && pctOf(run, "A", "analogs") === null);
// consensus of A = mean(100, 0, 100) = 67 (level not counted); F has 2 directional cells (< minHave 3) → none.
check("consensus excludes level", pctOf(run, "A", CONSENSUS) === 67, run.rows.A);
check("consensus needs 3 directional models", pctOf(run, "F", CONSENSUS) === null, run.rows.F);

const you = ["A", "B", "C", "D", "E", "F"];
check("agreement: strength agrees +1", near(agreementWith(you, run, "strength").rho, 1));
check("agreement: pca reversed −1", near(agreementWith(you, run, "pca").rho, -1));
check("agreement: signal over the 5 it scores", near(agreementWith(you, run, "signal").rho, 1) && agreementWith(you, run, "signal").n === 5);
check("agreement: <5 names → null", agreementWith(["A", "B", "C", "D"], run, "strength").rho === null);
check("modelOrder: pca order", modelOrder(you, run, "pca").join("") === "FEDCBA");
check("modelOrder: drops unscored", modelOrder(you, run, "signal").join("") === "ABCDE");

// Disagreements vs strength: you put F first.
const you2 = ["F", "A", "B", "C", "D", "E"];
const dis = disagreements(you2, run, "strength");
const dF = dis.find((d) => d.ticker === "F")!, dA = dis.find((d) => d.ticker === "A")!;
check("disagreement: F you #1, model #6, gap +5", dF.yourRank === 1 && dF.modelRank === 6 && dF.gap === 5);
check("disagreement: A you #2, model #1, gap −1", dA.yourRank === 2 && dA.modelRank === 1 && dA.gap === -1);
const rbm = ranksByModel(you, run);
check("ranksByModel: consensus covers 5", rbm.get(CONSENSUS)!.size === 5 && rbm.get("pca")!.get("F") === 1);

// ── Store ───────────────────────────────────────────────────────────────────
const mk = (date: string, kind: ModelRun["kind"], mode = "bloomberg", at = "x"): ModelRun => ({ date, mode, kind, at, cols: ["strength"], rows: { A: [50, 50] } });
let list = addRuns([], [mk("2026-10-30", "rebuilt"), mk("2026-11-02", "live")]);
check("addRuns sorts by date", list.map((r) => r.date).join() === "2026-10-30,2026-11-02");
list = addRuns(list, [mk("2026-11-02", "live", "bloomberg", "later")]);
check("addRuns: same date + mode replaces", list.length === 2 && list[1].at === "later");
list = addRuns(list, [mk("2026-11-02", "rebuilt", "bloomberg", "rb")]);
check("addRuns: a rebuilt run never replaces a live one", list.length === 2 && list[1].kind === "live" && list[1].at === "later");
list = addRuns(list, [mk("2026-10-30", "rebuilt", "bloomberg", "rb2")]);
check("addRuns: rebuilt replaces rebuilt", list[0].at === "rb2");
list = addRuns(list, [mk("2026-11-02", "live", "factset")]);
check("addRuns: another mode is kept apart", list.length === 3);
const many = addRuns([], Array.from({ length: RUNS_KEEP + 10 }, (_, i) => mk(`2026-${String(1 + Math.floor(i / 28)).padStart(2, "0")}-${String(1 + (i % 28)).padStart(2, "0")}`, "live")));
check(`addRuns keeps the latest ${RUNS_KEEP}`, many.length === RUNS_KEEP && many[0].date > "2026-01-01");
const nb = normalizeRunsBlob({ runs: { "book:all": [mk("2026-11-02", "live"), { date: "bad" }, null], junk: 5 } });
check("normalizeRunsBlob drops junk", nb.runs["book:all"].length === 1 && !("junk" in nb.runs));
check("normalizeRunsBlob(null)", normalizeRunsBlob(null).v === 1 && Object.keys(normalizeRunsBlob(null).runs).length === 0);

// mergeRuns: yours + the nightly job's.
const mine = [mk("2026-11-30", "live", "bloomberg", "2026-11-30T15:00:00Z"), mk("2026-10-30", "rebuilt", "bloomberg", "2026-11-30T15:00:00Z")];
const night = [
  { ...mk("2026-11-30", "live", "bloomberg", "2026-11-30T23:16:00Z"), by: "nightly" as const },
  { ...mk("2026-10-30", "rebuilt", "bloomberg", "2026-12-01T23:16:00Z"), by: "nightly" as const },
  { ...mk("2026-12-01", "live", "bloomberg", "2026-12-01T23:16:00Z"), by: "nightly" as const },
];
const merged = mergeRuns(mine, night);
check("mergeRuns: one per date, sorted", merged.map((r) => r.date).join() === "2026-10-30,2026-11-30,2026-12-01");
check("mergeRuns: the later live run wins the day", merged[1].by === "nightly");
check("mergeRuns: your run after the nightly one wins", mergeRuns(night, [mk("2026-12-01", "live", "bloomberg", "2026-12-02T09:00:00Z")]).find((r) => r.date === "2026-12-01")!.by !== "nightly");
check("mergeRuns: live beats a newer rebuilt", mergeRuns([mk("2026-11-30", "live", "bloomberg", "a")], [{ ...mk("2026-11-30", "rebuilt", "bloomberg", "z"), by: "nightly" as const }])[0].kind === "live");
check("mergeRuns: order of lists doesn't matter", JSON.stringify(mergeRuns(mine, night)) === JSON.stringify(mergeRuns(night, mine)));
check("normalizeRunsBlob keeps by + settings + status", (() => { const b = normalizeRunsBlob({ runs: { k: night }, settings: { strength: { enabled: ["tt"] } }, status: { at: "x", date: "2026-12-01", summary: "1 run", rankings: { k: "ok" } } }); return b.runs.k[0].by === "nightly" && (b.settings as any).strength.enabled[0] === "tt" && b.status!.rankings.k === "ok"; })());
check("normalizeRunsBlob: missing by = you", normalizeRunsBlob({ runs: { k: [mk("2026-11-30", "live")] } }).runs.k[0].by === "you");

// ── Dates ───────────────────────────────────────────────────────────────────
const tdates = ["2026-08-28", "2026-08-31", "2026-09-29", "2026-09-30", "2026-10-30", "2026-11-27", "2026-11-30", "2026-12-01"];
check("monthEndsSince: from its month, complete months only", monthEndsSince(tdates, "2026-08-15", "2026-12-02").join() === "2026-08-31,2026-09-30,2026-10-30,2026-11-30");
check("monthEndsSince: later start", monthEndsSince(tdates, "2026-10-03", "2026-12-02").join() === "2026-10-30,2026-11-30");

const points = [{ date: "2026-09-15", order: ["A", "B", "C", "D", "E", "F"] }, { date: "2026-10-20", order: ["F", "E", "D", "C", "B", "A"] }];
check("yourOrderOn: before first → null", yourOrderOn(points, "2026-09-01") === null);
check("yourOrderOn: latest on or before", yourOrderOn(points, "2026-10-30")![0] === "F");

const r1 = buildRun(names, [strength, pca, signal], "2026-09-30", "bloomberg", "rebuilt", "t");
const r0 = buildRun(names, [strength, pca, signal], "2026-08-31", "bloomberg", "rebuilt", "t");
const r2 = buildRun(names, [strength, pca, signal], "2026-10-30", "bloomberg", "rebuilt", "t");
const ot = agreementOverTime(points, [r0, r1, r2], [CONSENSUS, "strength", "pca", "analogs"]);
check("over time: skips runs before your first point", ot.dates.join() === "2026-09-30,2026-10-30");
check("over time: strength +1 then −1 (you flipped)", near(ot.series.get("strength")![0], 1) && near(ot.series.get("strength")![1], -1));
check("over time: a model the run lacks = null", ot.series.get("analogs")!.every((v) => v === null));
check("over time: carries who ran each reading", ot.by.join() === "you,you");

check("weeklyRuns: latest per week", weeklyRuns([mk("2026-11-30", "live"), mk("2026-12-02", "live"), mk("2026-12-04", "live"), mk("2026-12-08", "live")]).map((r) => r.date).join() === "2026-12-04,2026-12-08");

// ── Who was right ───────────────────────────────────────────────────────────
// 30 trading days; A rises most … F falls most after day 0.
const dates = Array.from({ length: 30 }, (_, i) => { const d = new Date(Date.UTC(2026, 9, 1 + i)); return d.toISOString().slice(0, 10); });
const drift: Record<string, number> = { A: 0.01, B: 0.005, C: 0.002, D: -0.002, E: -0.005, F: -0.01 };
const pb: PriceBook = { dates, closes: new Map(Object.entries(drift).map(([t, g]) => [t, new Map(dates.map((_, i) => [i, 100 * (1 + g) ** i]))])) };
// You rank F first (wrong); strength ranks A first (right).
const runH = buildRun(names, [strength, pca, signal], dates[0], "bloomberg", "live", "t");
const pts = [{ date: dates[0], order: ["F", "E", "D", "C", "B", "A"] }];
const hh = headToHead(pts, runH, "strength", 10, pb, { kind: "n", n: 2 })!;
check("headToHead: same names both sides", hh.n === 6 && hh.you.n === 6 && hh.model.n === 6);
check("headToHead: model spread > 0 > yours", hh.model.spread! > 0 && hh.you.spread! < 0 && near(hh.model.spread!, -hh.you.spread!, 1e-12));
check("headToHead: IC +1 vs −1", near(hh.model.ic, 1) && near(hh.you.ic, -1));
check("headToHead: window not passed → null", headToHead(pts, buildRun(names, [strength, pca, signal], dates[25], "bloomberg", "live", "t"), "strength", 10, pb, { kind: "n", n: 2 }) === null);
const sum = summarizeVs(pts, [runH], "strength", 10, pb, { kind: "n", n: 2 });
check("summarizeVs: 1 date, you won 0", sum.dates === 1 && sum.youWon === 0 && sum.modelSpread! > sum.youSpread!);
const sumP = summarizeVs(pts, [runH], "pca", 10, pb, { kind: "n", n: 2 });
check("summarizeVs vs pca (same order as you): tie, not a win", sumP.dates === 1 && sumP.youWon === 0 && near(sumP.youSpread!, sumP.modelSpread!, 1e-12));
check("summarizeVs: model missing from run → 0 dates", summarizeVs(pts, [runH], "analogs", 10, pb, { kind: "n", n: 2 }).dates === 0);

console.log(fails ? `\n${fails} FAILED` : "\nall passed");
process.exit(fails ? 1 : 0);
