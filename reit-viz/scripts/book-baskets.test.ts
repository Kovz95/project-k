// The Book's legs as baskets (docs/book-baskets-plan.md B1, B1b). Run from reit-viz/:
//   npx tsx --tsconfig tsconfig.json --test scripts/book-baskets.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import {
  BOOK_BASKET_DEFAULTS, BOOK_BASKET_IDS, BOOK_BASKET_NAMES, bookBasketSide, bookLegRuleText, bookLegSpec, bookLegWeights, normBookBasketChoice,
  type BookBasketChoice,
} from "../shared/bookBaskets";
import { isAutoListId } from "../shared/lists";
import { buildAutoBasketDefs } from "../client/src/lib/autoBasketsCore";
import { BOOK_TAG_COLUMN_ID } from "../client/src/lib/tickerTagsCore";
import { computeBasketIndex, type MemberSeries, type SeriesLike } from "../server/basketIndex";
import { outsideCapSeries } from "../server/basketYahoo";

const near = (a: number, b: number, tol = 1e-12) => assert.ok(Math.abs(a - b) <= tol, `${a} vs ${b}`);
const choice = (c: Partial<BookBasketChoice> = {}): BookBasketChoice => normBookBasketChoice({ ...BOOK_BASKET_DEFAULTS, ...c });

test("your sizes: shares of the leg, a short's size read as its size", () => {
  const w = bookLegWeights([{ t: "A", w: 5 }, { t: "B", w: 3 }, { t: "C", w: -2 }]);
  assert.equal(w.rule, "sizes");
  near(w.weights.A, 0.5); near(w.weights.B, 0.3); near(w.weights.C, 0.2);
  assert.deepEqual(w.filled, []);
});

test("a name with no size (blank or 0) takes the side's average size", () => {
  const w = bookLegWeights([{ t: "A", w: 6 }, { t: "B", w: null }, { t: "C", w: 0 }, { t: "D", w: 2 }]);
  assert.equal(w.rule, "some");
  assert.deepEqual(w.filled, ["B", "C"]);
  // The sized average is 4: 6, 4, 4, 2 of 16.
  near(w.weights.A, 6 / 16); near(w.weights.B, 4 / 16); near(w.weights.C, 4 / 16); near(w.weights.D, 2 / 16);
  near(Object.values(w.weights).reduce((a, b) => a + b, 0), 1);
});

test("a side with no sizes is equal weight; an empty side has none", () => {
  const w = bookLegWeights([{ t: "A", w: null }, { t: "B", w: 0 }, { t: "C", w: null }]);
  assert.equal(w.rule, "none");
  for (const t of ["A", "B", "C"]) near(w.weights[t], 1 / 3);
  assert.deepEqual(bookLegWeights([]), { weights: {}, rule: "empty", filled: [] });
});

test("a name listed twice on a side counts once", () => {
  const w = bookLegWeights([{ t: "A", w: 1 }, { t: "A", w: 9 }, { t: "B", w: 1 }]);
  assert.deepEqual(Object.keys(w.weights), ["A", "B"]);
  near(w.weights.A, 0.5);
});

test("each scheme's spec is what the index reads", () => {
  const ps = [{ t: "A", w: 3 }, { t: "B", w: 1 }];
  const sizes = bookLegSpec(ps, choice());
  assert.equal(sizes.weighting, "custom");
  assert.equal(sizes.rebalance, "daily");
  near(sizes.customWeights.A, 0.75);
  const eq = bookLegSpec(ps, choice({ weighting: "equal", rebalance: "monthly" }));
  assert.equal(eq.weighting, "equal");
  assert.equal(eq.rebalance, "monthly");
  assert.deepEqual(eq.customWeights, {});
  // Market cap reads the caps afresh every day, whatever rebalance was stored.
  const cap = bookLegSpec(ps, choice({ weighting: "market_cap", rebalance: "quarterly" }));
  assert.equal(cap.weighting, "fmp_cap_daily");
  assert.equal(cap.rebalance, "daily");
  const vol = bookLegSpec(ps, choice({ weighting: "inverse_vol", rebalance: "monthly", volLookback: 90 }));
  assert.equal(vol.weighting, "inverse_vol");
  assert.equal(vol.volLookback, 90);
  assert.deepEqual(sizes.tickers, ["A", "B"]);
});

test("a stored choice read back: missing or unknown is the default, a scheme brings its own rebalance", () => {
  assert.deepEqual(normBookBasketChoice(null), BOOK_BASKET_DEFAULTS);
  assert.deepEqual(normBookBasketChoice({ weighting: "price", rebalance: "hourly", volLookback: 3 }), BOOK_BASKET_DEFAULTS);
  assert.deepEqual(normBookBasketChoice({ weighting: "inverse_vol" }), { weighting: "inverse_vol", rebalance: "monthly", volLookback: 60 });
  assert.deepEqual(normBookBasketChoice({ weighting: "equal", rebalance: "none", volLookback: 120 }), { weighting: "equal", rebalance: "none", volLookback: 120 });
});

test("the words for each rule", () => {
  const ps = [{ t: "A", w: 3 }, { t: "B", w: null }];
  assert.match(bookLegRuleText(bookLegSpec(ps, choice()), choice()), /^by your sizes \(1 of 2 with no size take the side's average\), held at those weights every day$/);
  assert.match(bookLegRuleText(bookLegSpec([{ t: "A", w: null }], choice()), choice()), /^equal weight: no sizes set/);
  assert.match(bookLegRuleText(bookLegSpec(ps, choice({ weighting: "market_cap" })), choice({ weighting: "market_cap" })), /^by market cap, reset to the caps every day$/);
  assert.equal(bookLegRuleText(bookLegSpec([], choice()), choice()), "no names");
});

test("the ids are the Book tag baskets' own, so what named those opens these; the server refuses saving them", () => {
  const defs = buildAutoBasketDefs({
    workbook: [{ ticker: "A" }, { ticker: "B" }],
    globalRecords: [],
    tags: { columns: [{ id: BOOK_TAG_COLUMN_ID, name: "Book" }], values: { [BOOK_TAG_COLUMN_ID]: { A: "Long", B: "Short" } } } as any,
    tagKeys: (row) => [String(row.ticker ?? "")],
  });
  const ids = defs.filter((d) => d.id.startsWith(`auto:tag:${BOOK_TAG_COLUMN_ID}:`)).map((d) => d.id).sort();
  assert.deepEqual(ids, [BOOK_BASKET_IDS.long, BOOK_BASKET_IDS.short].sort());
  for (const side of ["long", "short"] as const) {
    assert.ok(isAutoListId(BOOK_BASKET_IDS[side]));
    assert.equal(bookBasketSide(BOOK_BASKET_IDS[side]), side);
    // The derived lists group baskets by the name before ":" (lib/autoBaskets): both are "Book".
    assert.equal(BOOK_BASKET_NAMES[side].split(":")[0], "Book");
  }
  assert.equal(bookBasketSide("auto:tag:c_x:Long"), null);
});

// ── The index on made-up bars ───────────────────────────────────────────────────────────────────────────────────────

class S implements SeriesLike {
  constructor(private m: Map<number, number>) {}
  get(i: number) { return this.m.get(i); }
  has(i: number) { return this.m.has(i); }
  get size() { return this.m.size; }
  keys() { return this.m.keys(); }
}
const series = (vals: number[]) => new S(new Map(vals.map((v, i) => [i, v])));
const member = (ticker: string, closes: number[], extra: Partial<MemberSeries> = {}): MemberSeries => ({ ticker, close: series(closes), ...extra });
const DATES = Array.from({ length: 6 }, (_, i) => `2025-01-0${i + 1}`);
const A = [100, 102, 101, 105, 103, 104];
const B = [50, 49, 51, 50, 52, 55];

test("your sizes, held daily: each bar moves by the weighted average of the names' returns", () => {
  const spec = bookLegSpec([{ t: "A", w: 3 }, { t: "B", w: 1 }], choice());
  const { bars } = computeBasketIndex(spec, [member("A", A), member("B", B)], DATES);
  let level = 100;
  for (let i = 1; i < DATES.length; i++) {
    level *= 1 + 0.75 * (A[i] / A[i - 1] - 1) + 0.25 * (B[i] / B[i - 1] - 1);
    near(bars[i].close, level, 1e-9);
  }
});

test("equal, held daily: the plain average of the returns", () => {
  const spec = bookLegSpec([{ t: "A", w: 3 }, { t: "B", w: 1 }], choice({ weighting: "equal" }));
  const { bars } = computeBasketIndex(spec, [member("A", A), member("B", B)], DATES);
  let level = 100;
  for (let i = 1; i < DATES.length; i++) {
    level *= 1 + 0.5 * (A[i] / A[i - 1] - 1) + 0.5 * (B[i] / B[i - 1] - 1);
    near(bars[i].close, level, 1e-9);
  }
});

// ── B1b: market caps for a name off the workbook ────────────────────────────────────────────────────────────────────

test("a dollar listing takes FMP's caps as they are; another keeps today's snapshot level with FMP's shape", () => {
  const axis = new Map(DATES.map((d, i) => [d, i]));
  const fmp = new Map([["2025-01-01", 10], ["2025-01-03", 20], ["2025-01-06", 40], ["2024-12-31", 5]]);
  assert.deepEqual([...outsideCapSeries(fmp, axis, { usd: true })!], [[0, 10], [2, 20], [5, 40]]);
  // In another currency: FMP's newest cap (40) is scaled to the snapshot (400).
  assert.deepEqual([...outsideCapSeries(fmp, axis, { usd: false, snapshot: 400 })!], [[0, 100], [2, 200], [5, 400]]);
  assert.equal(outsideCapSeries(fmp, axis, { usd: false }), null);
  assert.equal(outsideCapSeries(new Map(), axis, { usd: true }), null);
  assert.equal(outsideCapSeries(undefined, axis, { usd: true }), null);
});

test("with a cap history the name off the workbook is weighted by its cap as of each day, not today's", () => {
  const spec = { tickers: ["W", "X"], weighting: "fmp_cap_daily" };
  const capW = series([100, 100, 100, 100, 100, 100]);
  // X's cap grows from 100 to 300 over the days; today's snapshot is 300.
  const histX = new Map(DATES.map((d, i) => [d, 100 + 40 * i]));
  const axis = new Map(DATES.map((d, i) => [d, i]));
  const capX = outsideCapSeries(histX, axis, { usd: true })!;
  const withHistory = computeBasketIndex(spec, [member("W", A, { cap: capW }), member("X", B, { cap: new S(capX), capSnapshot: 300 })], DATES);
  const snapshotOnly = computeBasketIndex(spec, [member("W", A, { cap: capW }), member("X", B, { capSnapshot: 300 })], DATES);
  // On the first day the history weighs X at 100 of 200; the snapshot at 300 of 400.
  near(withHistory.schedule[0].weights.X, 0.5);
  near(snapshotOnly.schedule[0].weights.X, 0.75);
  assert.equal(withHistory.sources.X, "fmp");
  assert.equal(snapshotOnly.sources.X, "snapshot");
});

// ── The browser's baskets (lib/bookBaskets) ─────────────────────────────────────────────────────────────────────────

test("the Book's baskets: the legs with names, under the picked scheme, as baskets", async () => {
  const { setBook, BOOK_DEFAULTS } = await import("../client/src/lib/bookStore");
  const { bookBaskets, setBookBasketChoice, getBookBasketChoice } = await import("../client/src/lib/bookBaskets");
  setBook({ ...BOOK_DEFAULTS, longs: [{ t: "A", w: 4, note: "", at: "2026-12-01" }, { t: "B", w: null, note: "", at: "2026-12-01" }], shorts: [] });
  let bs = bookBaskets();
  assert.deepEqual(bs.map((b) => [b.id, b.name]), [[BOOK_BASKET_IDS.long, BOOK_BASKET_NAMES.long]]);
  assert.equal(bs[0].weighting, "custom");
  near(bs[0].customWeights.A, 0.5); // B takes the side's average, 4
  setBook({ ...BOOK_DEFAULTS, longs: [{ t: "A", w: 4, note: "", at: "2026-12-01" }], shorts: [{ t: "C", w: -2, note: "", at: "2026-12-01" }] });
  setBookBasketChoice({ weighting: "inverse_vol" });
  assert.equal(getBookBasketChoice().rebalance, "daily"); // a picked scheme keeps the stored rebalance; the page sets its default
  bs = bookBaskets();
  assert.deepEqual(bs.map((b) => b.id), [BOOK_BASKET_IDS.long, BOOK_BASKET_IDS.short]);
  assert.deepEqual(bs.map((b) => b.weighting), ["inverse_vol", "inverse_vol"]);
  assert.deepEqual(bs[1].tickers, ["C"]);
});
