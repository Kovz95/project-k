// Workbook names on the store's prices (docs/one-price-source-plan.md step 6, server/workbookPrices.ts): the check, the
// rebuild, the record that undoes it, and the daily price update end to end with a copy of the store in a temp folder
// (Yahoo from a seeded cache, its requests answered "not found"; the alert database turned off).
// Run from reit-viz/: npx tsx --tsconfig tsconfig.json --test scripts/workbook-prices.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { checkWorkbookName, rebuildOnStore, recordOf, restoreRebuilt, seriesHash } from "../server/workbookPrices";
import { rescaleWithClose } from "../shared/valuationRules";
import { rleDecode, rleEncode } from "../server/realign";
import { lastClosedDay } from "../server/priceSources";

const near = (a: number | null | undefined, b: number, tol = 1e-6) => a != null && Math.abs(a / b - 1) < tol;
const days = (k: number) => Array.from({ length: k }, (_, i) => new Date(Date.UTC(2024, 0, 1) + i * 86_400_000).toISOString().slice(0, 10));
const bars = (dates: string[], closes: number[]) => ({ dates, closes, opens: closes.map((c) => c * 0.99), highs: closes.map((c) => c * 1.01), lows: closes.map((c) => c * 0.98) });

test("the check: a name whose closes agree with the store's moves to it, at a fixed factor", () => {
  const d = days(60), p = d.map((_, i) => 50 + Math.sin(i / 5));
  const ok = checkWorkbookName({ ticker: "A", symbol: "A", dates: d, close: p, store: bars(d, p.map((c) => c * 1.002)) });
  assert.equal(ok.use, "store");
  assert.equal(ok.factor, 1);
  assert.equal(ok.shared, 60);
  assert.equal(ok.over1, 0);
  assert.equal(ok.why, undefined);
  // Quoted in pence against the store's pounds: ×100, and then they agree.
  const pence = checkWorkbookName({ ticker: "V", symbol: "V.L", dates: d, close: p.map((c) => c * 100), store: bars(d, p) });
  assert.equal(pence.factor, 100);
  assert.equal(pence.use, "store");
  assert.equal(pence.over1, 0);
});

test("the check: a disagreement holds the name until you decide; another scale can only be kept", () => {
  const d = days(60), p = d.map((_, i) => 50 + Math.sin(i / 5));
  const off = p.map((c, i) => (i === 30 ? c * 1.03 : c));
  const one = checkWorkbookName({ ticker: "B", symbol: "B", dates: d, close: p, store: bars(d, off) });
  assert.equal(one.use, "workbook");
  assert.equal(one.over1, 1);
  assert.match(one.why!.join(), /1 day over 1% apart \(the most -2\.9% on 2024-01-31\)/);
  assert.equal(checkWorkbookName({ ticker: "B", symbol: "B", dates: d, close: p, store: bars(d, off), decision: "store" }).use, "store");
  // A row the extension already knows isn't a close (a bad row, a placeholder) is left out.
  assert.equal(checkWorkbookName({ ticker: "B", symbol: "B", dates: d, close: p, store: bars(d, off), skip: (i) => i === 30 }).use, "store");
  // Listed by the Price sources report: held, and yours to move.
  const listed = checkWorkbookName({ ticker: "B", symbol: "B", dates: d, close: p, store: bars(d, p), listed: true });
  assert.equal(listed.use, "workbook");
  assert.deepEqual(listed.why, ["the Price sources report lists it"]);
  assert.equal(checkWorkbookName({ ticker: "B", symbol: "B", dates: d, close: p, store: bars(d, p), listed: true, decision: "store" }).use, "store");
  assert.equal(checkWorkbookName({ ticker: "B", symbol: "B", dates: d, close: p, store: bars(d, p), decision: "workbook" }).use, "workbook");
  // A 2:1 split the workbook never adjusted: a step, held until you decide, and yours to move (since 2026-12-24),
  // with the workbook's level on each side of it. Half its days are at ×2, so it has another scale too, which the
  // step explains.
  const split = p.map((c, i) => (i < 30 ? c * 2 : c));
  const held = checkWorkbookName({ ticker: "C", symbol: "C", dates: d, close: split, store: bars(d, p) });
  assert.equal(held.use, "workbook");
  assert.ok(held.flags.some((f) => f.kind === "step"), JSON.stringify(held.flags));
  assert.match(held.why!.join(), /2:1 split/);
  const step = checkWorkbookName({ ticker: "C", symbol: "C", dates: d, close: split, store: bars(d, p), decision: "store" });
  assert.equal(step.use, "store");
  assert.ok(step.level && step.level.date === d[30] && near(step.level.before, 2) && near(step.level.after, 1), JSON.stringify(step.level));
  // Another scale with no step (another listing or currency): kept, whatever you decide.
  const scale = checkWorkbookName({ ticker: "E", symbol: "E", dates: d, close: p.map((c) => c * 1.5), store: bars(d, p), decision: "store" });
  assert.ok(scale.flags.some((f) => f.kind === "scale") && !scale.flags.some((f) => f.kind === "step"), JSON.stringify(scale.flags));
  assert.equal(scale.use, "workbook");
  assert.equal(scale.level, undefined);
  // The copy doesn't hold it.
  const none = checkWorkbookName({ ticker: "D", symbol: null, dates: d, close: p, store: null, decision: "store" });
  assert.equal(none.use, "workbook");
  assert.deepEqual(none.why, ["the copy of the store doesn't hold it"]);
});

test("the rebuild: the store's bars on the workbook's days, the price-based values moving with the close", () => {
  const d = days(5);
  const metrics: Record<string, (number | null)[]> = {
    close: [10, 10, null, 10, 10], open: [9.9, 9.9, null, 9.9, 9.9], high: [10.1, 10.1, null, 10.1, 10.1], low: [9.8, 9.8, null, 9.8, 9.8],
    "P/FFO FY2": [2.5, 2.5, null, 2.5, 2.5], "Dividend Yield": [4, 4, null, 4, 4], "FFO FY2": [4, 4, 4, 4, 4],
    "EV/EBITDA FY1": [12, 12, null, 12, 12], "Enterprise Value": [500, 500, null, 500, 500],
  };
  // The store lacks the 2nd day; the 3rd has no workbook close (left empty).
  const store = bars([d[0], d[2], d[3], d[4]], [10, 11, 11, 10]);
  const r = rebuildOnStore(metrics, d, store, 1, rescaleWithClose);
  assert.equal(r.days, 3);
  assert.equal(r.kept, 1);
  assert.deepEqual(metrics.close, [10, 10, null, 11, 10]);
  assert.ok(near(metrics.high[3], 11.11) && near(metrics.low[3], 10.78) && metrics.open[2] === null);
  assert.ok(near(metrics["P/FFO FY2"][3], 2.75) && metrics["P/FFO FY2"][1] === 2.5);
  assert.ok(near(metrics["Dividend Yield"][3], 4 / 1.1));
  // Estimates and EV are the workbook's.
  assert.deepEqual(metrics["FFO FY2"], [4, 4, 4, 4, 4]);
  assert.deepEqual(metrics["EV/EBITDA FY1"], [12, 12, null, 12, 12]);
  assert.deepEqual(metrics["Enterprise Value"], [500, 500, null, 500, 500]);
  assert.deepEqual([...r.changed].sort(), ["Dividend Yield", "P/FFO FY2", "close", "high", "low", "open"]);
});

test("a step you moved: the store's prices, and its valuations at the workbook's level on each side of the step", () => {
  const d = days(60), p = d.map((_, i) => 50 + Math.sin(i / 5));
  // The workbook never adjusted a 2:1 split on day 30: its closes and its per-share FFO are both ×2 before it, so its
  // P/FFO (close ÷ FFO) is right on both sides. The store's closes are adjusted, and 0.5% off the workbook's on day 45.
  const wb = p.map((c, i) => (i < 30 ? c * 2 : c));
  const st = p.map((c, i) => (i === 45 ? c * 1.005 : c));
  const ffo = d.map((_, i) => (i < 30 ? 8 : 4));
  const c = checkWorkbookName({ ticker: "C", symbol: "C", dates: d, close: wb, store: bars(d, st), decision: "store" });
  assert.equal(c.use, "store");
  const metrics: Record<string, (number | null)[]> = {
    close: wb.slice(), "P/FFO FY2": wb.map((x, i) => x / ffo[i]), "Dividend Yield": d.map(() => 4), "FFO FY2": ffo.slice(),
  };
  const r = rebuildOnStore(metrics, d, bars(d, st), c.factor, rescaleWithClose, c.level);
  assert.equal(r.days, 60);
  // The prices are the store's, the split's step and all (what Charts and the alerts read).
  assert.deepEqual(metrics.close, st.map((x) => Math.round(x * 1e6) / 1e6));
  // The multiples didn't halve before the split: they moved only where the store's close is off the workbook's level.
  for (const i of [0, 29, 30, 59]) assert.ok(near(metrics["P/FFO FY2"][i], wb[i] / ffo[i], 1e-5), `day ${i}: ${metrics["P/FFO FY2"][i]} vs ${wb[i] / ffo[i]}`);
  assert.ok(near(metrics["P/FFO FY2"][45], (wb[45] / ffo[45]) * 1.005, 1e-5));
  assert.ok(near(metrics["Dividend Yield"][10], 4, 1e-5) && near(metrics["Dividend Yield"][45], 4 / 1.005, 1e-5));
  assert.deepEqual(metrics["FFO FY2"], ffo);
  // Without the levels the multiples before the split would have halved: the reason the levels are there.
  const plain: Record<string, (number | null)[]> = { close: wb.slice(), "P/FFO FY2": wb.map((x, i) => x / ffo[i]) };
  rebuildOnStore(plain, d, bars(d, st), 1, rescaleWithClose);
  assert.ok(near(plain["P/FFO FY2"][10], wb[10] / ffo[10] / 2, 1e-5));
});

test("a rebuilt name's daily volume is the store's, unscaled; the series built from it stay the workbook's", () => {
  const d = days(4);
  const metrics: Record<string, (number | null)[]> = {
    close: [1000, 1000, 1000, 1000], "Volume (shares)": [7, 7, 7, null], "3M Avg Daily Volume (shares)": [5, 5, 5, 5], "HV 30D": [20, 20, 20, 20],
  };
  // Pence against pounds: the prices move ×100, the volume (shares) doesn't.
  const store = { ...bars(d, [10, 10, 10, 10]), volumes: [100, 0, 300, 400] };
  const r = rebuildOnStore(metrics, d, store, 100, rescaleWithClose);
  assert.equal(r.days, 4);
  assert.deepEqual(metrics["Volume (shares)"], [100, 0, 300, 400]);
  assert.ok(r.changed.has("Volume (shares)"));
  assert.deepEqual(metrics["3M Avg Daily Volume (shares)"], [5, 5, 5, 5]);
  assert.deepEqual(metrics["HV 30D"], [20, 20, 20, 20]);
});

test("the rebuild computes the price statistics again from the rebuilt bars, where their look-back is on the axis", () => {
  const d = days(500);
  const wbClose = d.map((_, i) => 100 + 10 * Math.sin(i / 20));
  const st = wbClose.map((c, i) => c * (1 + 0.004 * Math.sin(i / 3)));
  const idx = (iso: string) => d.findIndex((x) => x >= iso);
  const chg3 = (c: number[], i: number) => {
    let j = i;
    const t = new Date(`${d[i]}T00:00:00Z`); t.setUTCMonth(t.getUTCMonth() - 3);
    while (j > 0 && d[j] > t.toISOString().slice(0, 10)) j--;
    return (c[i] / c[j] - 1) * 100;
  };
  const metrics: Record<string, (number | null)[]> = {
    close: wbClose.slice(), high: wbClose.map((c) => c * 1.01), low: wbClose.map((c) => c * 0.99),
    "3M Price Chg%": wbClose.map((_, i) => (i >= 92 ? chg3(wbClose, i) : 5)),
    "52wk High": wbClose.map(() => 999),
  };
  rebuildOnStore(metrics, d, bars(d, st), 1, rescaleWithClose);
  const late = idx("2025-03-01"), early = idx("2024-02-01");
  // Three months back and a year back both inside the axis: from the store's bars.
  assert.ok(near(metrics["3M Price Chg%"][late], chg3(st, late), 1e-5), `${metrics["3M Price Chg%"][late]} vs ${chg3(st, late)}`);
  assert.ok(near(metrics["52wk High"][late], Math.max(...st.slice(0, late + 1).filter((_, j) => d[j] > "2024-03-01").map((c) => c * 1.01)), 1e-5));
  // The axis's first months: moved with the close, as the extension's overlay moves them.
  assert.ok(near(metrics["3M Price Chg%"][early], ((1.05 * st[early]) / wbClose[early] - 1) * 100, 1e-5));
  assert.equal(metrics["52wk High"][early], 999);
});

test("the record puts back what the rebuild wrote, and leaves a series written since", () => {
  const orig = { close: rleEncode([10, 10, null, 10]), x: rleEncode([1, 2, 3, 4]) };
  const written = { close: rleEncode([10.5, 10, null, 11, 99, 98]), x: rleEncode([1, 2, 3, 5, 7]) };
  const rec = recordOf(orig, written, ["close", "x"], 4);
  assert.equal(rec.metrics.close.now, seriesHash(rleEncode([10.5, 10, null, 11]), 4));
  // As the strip finds it: the days after the workbook still on (they are cut after), x changed since.
  const raw = { close: written.close, x: rleEncode([1, 2, 3, 6, 7]) };
  const r = restoreRebuilt(raw, rec, 4);
  assert.deepEqual(r, { restored: ["close"], changedSince: ["x"] });
  assert.deepEqual(rleDecode(raw.close, 4), [10, 10, null, 10]);
  assert.deepEqual(rleDecode(raw.x, 4), [1, 2, 3, 6]);
  // Another axis than the record's: nothing goes back.
  assert.deepEqual(restoreRebuilt({ close: written.close }, rec, 5).changedSince, ["close"]);
});

test("the daily price update rebuilds the names that pass, holds the rest, and the strip puts the workbook back", async () => {
  const D: string[] = [];
  const CLOSED = lastClosedDay();
  for (let d = new Date(`${CLOSED}T00:00:00Z`); D.length < 300; d = new Date(d.getTime() - 86400_000)) if (d.getUTCDay() % 6 !== 0) D.unshift(d.toISOString().slice(0, 10));
  const N = D.length, n = N - 3, wb = D.slice(0, n);
  const px = (seed: number) => D.map((_, i) => 100 + seed + 10 * Math.sin(i / 9 + seed));
  const EST = 4;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "wb-prices-"));
  const dir = path.join(root, "mode"), barsDir = path.join(root, "bars");
  fs.mkdirSync(path.join(dir, "tickers"), { recursive: true });
  const realFetch = globalThis.fetch;
  try {
    // Workbook closes p; the store's per name.
    const names: Record<string, { seed: number; wbAt?: (p: number, i: number) => number; store?: (p: number, i: number) => number }> = {
      WBOK: { seed: 1, store: (p, i) => p * (1 + 0.002 * Math.sin(i)) },
      WBPENCE: { seed: 2, store: (p) => p / 100 },
      WBBAD: { seed: 3, store: (p, i) => (i === 50 ? p * 1.03 : p) },
      WBSPLIT: { seed: 4, wbAt: (p, i) => (i < 100 ? p * 2 : p), store: (p) => p },
      WBNONE: { seed: 5 },
    };
    const original: Record<string, unknown> = {};
    const { BarStore } = await import("../server/bars/store");
    const { dayOf, seriesOf } = await import("../server/bars/format");
    const s = new BarStore(barsDir);
    for (const [t, x] of Object.entries(names)) {
      const p = px(x.seed);
      const close = wb.map((_, i) => (x.wbAt ? x.wbAt(p[i], i) : p[i]));
      const raw = {
        close: rleEncode(close), open: rleEncode(close.map((v) => v * 0.99)), high: rleEncode(close.map((v) => v * 1.01)), low: rleEncode(close.map((v) => v * 0.98)),
        "P/FFO FY2": rleEncode(close.map((v) => v / EST)), "FFO FY2": rleEncode(close.map(() => EST)), "Dividend Yield": rleEncode(close.map((v) => 400 / v)),
        "Enterprise Value": rleEncode(close.map((v) => v * 50)), "Volume (shares)": rleEncode(close.map(() => 7)),
      };
      original[t] = JSON.parse(JSON.stringify(raw));
      fs.writeFileSync(path.join(dir, "tickers", `${t}.json`), JSON.stringify(raw));
      if (x.store) {
        const c = D.map((_, i) => x.store!(p[i], i));
        s.put(t, 1, { daily: seriesOf("daily", D.map(dayOf), [c.map((v) => v * 0.99), c.map((v) => v * 1.01), c.map((v) => v * 0.98), c, c.map(() => 1000)]) }, true);
      }
    }
    s.read().cursor = new Date().toISOString();
    s.saveManifest();
    fs.writeFileSync(path.join(dir, "dates.json"), JSON.stringify(wb));

    process.env.BARS_DIR = barsDir;
    // No alert database here: a held name gets no new days (its only source since step 8 part 3b), and nothing is fetched.
    process.env.PRICE_EXTENSION_ALERT_DB = "0";
    globalThis.fetch = (async (u: unknown) => { throw new Error(`no network in this test: ${String(u)}`); }) as typeof fetch;
    const { setWorkbookSwitch } = await import("../server/bars/switch");
    setWorkbookSwitch(true, barsDir);
    const pe = await import("../server/priceExtension");
    const wp = await import("../server/workbookPrices");
    pe.initPriceExtension({ dataDir: () => dir, invalidate: () => {}, reports: () => new Map() }, false);
    const read = (t: string) => JSON.parse(fs.readFileSync(path.join(dir, "tickers", `${t}.json`), "utf8"));
    const val = (t: string, m: string) => rleDecode(read(t)[m], N);
    const storeOf = (t: string) => D.map((_, i) => names[t].store!(px(names[t].seed)[i], i));

    const msg = await pe.runPriceExtension();
    const st = pe.readExtensionState(dir);
    const w = st.workbook!;
    assert.ok(w.on && w.synced, JSON.stringify(w));
    assert.deepEqual(Object.entries(w.names).filter(([, c]) => c.rebuilt).map(([t]) => t).sort(), ["WBOK", "WBPENCE"], msg);
    assert.equal(w.names.WBPENCE.factor, 100);
    assert.equal(w.names.WBBAD.use, "workbook");
    assert.ok(w.names.WBSPLIT.flags.some((f) => f.kind === "step"));
    assert.equal(w.names.WBNONE.symbol, null);
    assert.match(msg, /2 workbook names on the store's prices/);
    // Every day the store's close, the multiple on the store's close ÷ the held estimate, EV the workbook's.
    const ok = storeOf("WBOK"), okP = px(1);
    for (const i of [0, 77, n - 1, n, N - 1]) {
      assert.ok(near(val("WBOK", "close")[i], ok[i]), `close ${i}`);
      assert.ok(near(val("WBOK", "P/FFO FY2")[i], ok[i] / EST), `P/FFO ${i}`);
      assert.ok(near(val("WBOK", "Dividend Yield")[i], 400 / ok[i]), `yield ${i}`);
    }
    assert.ok(near(val("WBOK", "Enterprise Value")[77], okP[77] * 50) && val("WBOK", "FFO FY2")[77] === EST);
    // Its daily volume is the store's, on the workbook's days and the new ones; a held name's stays the workbook's.
    assert.deepEqual([0, 77, n - 1, n, N - 1].map((i) => val("WBOK", "Volume (shares)")[i]), [1000, 1000, 1000, 1000, 1000]);
    assert.deepEqual([0, n - 1].map((i) => val("WBBAD", "Volume (shares)")[i]), [7, 7]);
    assert.equal(st.sources?.WBOK, "store");
    assert.ok(near(val("WBPENCE", "close")[N - 1], px(2)[N - 1]), "pence: the store × 100");
    // A held name keeps the workbook's prices, and its new days are the alert database's (off here: none).
    assert.deepEqual(rleDecode(read("WBBAD").close, n), rleDecode((original.WBBAD as any).close, n));
    assert.equal(st.sources?.WBBAD, undefined);
    assert.match(st.skipped?.WBBAD ?? "", /alert price database/);
    assert.deepEqual(wp.rebuiltTickers(dir).sort(), ["WBOK", "WBPENCE"]);
    assert.match(await pe.runPriceExtension(), /no new bars/);

    // Your decisions: the name a day apart moves; so does the split (since 2026-12-24), on the store's adjusted bars,
    // its multiples at the workbook's level on each side of the split (the workbook's P/FFO there is its unadjusted
    // close ÷ its estimate).
    wp.setDecision(dir, "WBBAD", "store");
    wp.setDecision(dir, "WBSPLIT", "store");
    await pe.runPriceExtension();
    const st2 = pe.readExtensionState(dir).workbook!;
    assert.ok(st2.names.WBBAD.rebuilt && st2.names.WBSPLIT.rebuilt && st2.names.WBSPLIT.decision === "store");
    assert.ok(near(val("WBBAD", "close")[50], px(3)[50] * 1.03) && near(val("WBBAD", "P/FFO FY2")[50], px(3)[50] * 1.03 / EST));
    const sp = px(4), lv = st2.names.WBSPLIT.level!;
    assert.ok(near(lv.before, 2) && near(lv.after, 1), JSON.stringify(lv));
    for (const i of [50, 150]) {
      assert.ok(near(val("WBSPLIT", "close")[i], sp[i]), `split close ${i}`);
      assert.ok(near(val("WBSPLIT", "P/FFO FY2")[i], (i < 100 ? 2 : 1) * sp[i] / EST, 1e-5), `split P/FFO ${i}: ${val("WBSPLIT", "P/FFO FY2")[i]}`);
    }

    // The strip puts every workbook series back exactly, and keeps no record.
    await pe.stripPriceExtension();
    const back = Object.keys(names).filter((t) => JSON.stringify(read(t)) !== JSON.stringify(original[t]));
    assert.deepEqual(back, []);
    assert.deepEqual(wp.rebuiltTickers(dir), []);

    // Switched off: the next run leaves every name on the workbook's prices.
    setWorkbookSwitch(false, barsDir);
    await pe.runPriceExtension();
    const off = pe.readExtensionState(dir).workbook!;
    assert.ok(!off.on && off.rebuilt === 0 && off.names.WBOK.use === "store", JSON.stringify(off.names.WBOK));
    assert.deepEqual(rleDecode(read("WBOK").close, n), rleDecode((original.WBOK as any).close, n));
    assert.equal(pe.readExtensionState(dir).sources?.WBOK, undefined);
    assert.match(pe.readExtensionState(dir).skipped?.WBOK ?? "", /alert price database/);
  } finally {
    globalThis.fetch = realFetch;
    fs.rmSync(root, { recursive: true, force: true });
  }
});
