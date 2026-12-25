// Charts' "Alert indicator" (docs/indicator-set-parity-plan.md §5 step 6): the bars it sends the alert engine, the store
// that asks for and keeps the engine's answers, the registry entries that draw them, the instance text plumbing and the
// panel's field. The engine's side is stockalert/apps/grpc/price_service/compute_series_test.go.
// Run: npx tsx --tsconfig tsconfig.json --test scripts/alert-indicator.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  alertSeriesBars,
  alertSeriesFor,
  alertSeriesStatus,
  engineTime,
  VALUATION_NOT_A_LINE,
  resetAlertSeriesForTests,
  alertSeriesServerOnlyForTests,
  subscribeAlertSeries,
  MAX_EXPRESSIONS_PER_CALL,
} from "@/stock-alerts/viz/alert-series/alert-series";
import type { AlertSeries, AlertSeriesBars } from "@/stock-alerts/viz/alert-series/alert-series-actions";
import { ALERT_EXPR_FUNCTIONS, alertExprNote } from "@/stock-alerts/viz/alert-series/alert-expr";
import { ALERT_EXPR_ID, ALERT_EXPR_PRICE_ID, getIndicatorDef, PANE_INDICATORS, OVERLAY_INDICATORS } from "@/lib/indicatorRegistry";
import { getInstances, instanceLabel, setInstances, textOf } from "@/lib/indicatorInstances";
import { regOverlayDef, regOverlayTargets } from "@/lib/indicatorLines";
import type { OhlcBar } from "@/lib/indicators";
import type { ActiveIndicators } from "@/components/ChartPane";
import catalog from "../shared/indicatorCatalog.json";
import { engineReadyNode } from "../server/engine";
import { engineDays, engineSeries } from "@/lib/engine";

const day = (i: number) => new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10);
function bars(n: number, seed = 1, volume = true): OhlcBar[] {
  return Array.from({ length: n }, (_, i) => {
    const c = 100 + seed + Math.sin(i / 3) * 5;
    return { time: day(i), open: c - 0.5, high: c + 1, low: c - 1, close: c, ...(volume ? { volume: 1000 + i } : {}) };
  });
}

/** A fake engine: each expression's series is its length + the bar's index, except "bad()" (refused), "gap()" (no
 *  reading on even bars) and "trima()" (in price units). Records every call. */
function fakeEngine() {
  const calls: { bars: AlertSeriesBars; exprs: string[] }[] = [];
  let fail = false;
  const fetcher = async (b: AlertSeriesBars, exprs: string[]): Promise<AlertSeries[]> => {
    calls.push({ bars: b, exprs });
    if (fail) throw new Error("bridge down");
    return exprs.map((e) => ({
      expression: e,
      label: e.toUpperCase(),
      pane: e.startsWith("trima") ? "price" : e.replace(/\(.*$/, ""),
      error: e === "bad()" ? "the engine can't read it" : "",
      values: e === "bad()" ? [] : b.times.map((_, i) => (e === "gap()" && i % 2 === 0 ? null : e.length + i)),
    }));
  };
  return { calls, fetcher, setFail: (f: boolean) => (fail = f) };
}
const settle = () => new Promise((r) => setTimeout(r, 0));

test("bar times reach the engine as it reads them: dates as they are, intraday epoch seconds as RFC3339 UTC", () => {
  assert.equal(engineTime("2026-03-04"), "2026-03-04");
  assert.equal(engineTime(1767619800), "2026-01-05T13:30:00Z");
  assert.equal(engineTime("1767619800"), "2026-01-05T13:30:00Z");
});

test("the request says what the bars lack instead of making it up", () => {
  const b = bars(3);
  const own = alertSeriesBars(b, { candles: true, volume: true });
  assert.deepEqual(own.volume, [1000, 1001, 1002]);
  assert.equal(own.closesOnly, false);
  assert.equal(own.noVolume, false);
  assert.deepEqual(own.close, b.map((x) => x.close));

  const index = alertSeriesBars(bars(3, 1, false), { candles: true, volume: false });
  assert.equal(index.volume, undefined, "no volume is sent, not zeros");
  assert.equal(index.noVolume, true);
  assert.equal(index.closesOnly, false);

  const line = alertSeriesBars(b, { candles: false, volume: false });
  assert.equal(line.volume, undefined);
  assert.equal(line.closesOnly, true);
  assert.equal(line.noVolume, false);
});

test("asks once per bars for every expression drawn in the same tick, then draws the engine's numbers on those bars", async () => {
  const eng = fakeEngine();
  resetAlertSeriesForTests(eng.fetcher, { serverOnly: true });
  let redraws = 0;
  const off = subscribeAlertSeries(() => redraws++);
  const b = bars(6);
  const src = { candles: true, volume: true };
  assert.deepEqual(alertSeriesFor(b, "mfi(14)", src), { state: "pending" });
  assert.deepEqual(alertSeriesFor(b, " gap() ", src), { state: "pending" });
  assert.deepEqual(alertSeriesFor(b, "mfi(14)", src), { state: "pending" }, "asked once");
  assert.deepEqual(alertSeriesStatus("mfi(14)"), { state: "pending" });
  await settle();
  assert.equal(eng.calls.length, 1);
  assert.deepEqual(eng.calls[0].exprs, ["mfi(14)", "gap()"]);
  assert.ok(redraws >= 1, "the panes are told to draw again");

  const r = alertSeriesFor(b, "mfi(14)", src);
  assert.equal(r.state, "ok");
  if (r.state !== "ok") return;
  assert.equal(r.label, "MFI(14)");
  assert.deepEqual(r.data.map((p) => p.time), b.map((x) => x.time));
  assert.deepEqual(r.data.map((p) => p.value), [7, 8, 9, 10, 11, 12]);
  const g = alertSeriesFor(b, "gap()", src);
  assert.ok(g.state === "ok" && g.data.length === 3 && g.data.every((p, i) => p.time === b[2 * i + 1].time), "a bar without a reading is left out");
  assert.deepEqual(alertSeriesStatus("mfi(14)"), { state: "ok", label: "MFI(14)", pane: "mfi" });

  // The same bars in another array share the answer; one changed bar asks again.
  assert.equal(alertSeriesFor(bars(6), "mfi(14)", src).state, "ok");
  const moved = bars(6);
  moved[5] = { ...moved[5], close: moved[5].close + 0.01 };
  assert.equal(alertSeriesFor(moved, "mfi(14)", src).state, "pending");
  // So does the same bars read as closes only: the engine answers differently for them.
  assert.equal(alertSeriesFor(b, "mfi(14)", { candles: false, volume: false }).state, "pending");
  await settle();
  assert.equal(eng.calls.length, 3, "one call for each new set of bars");
  off();
});

test("more expressions than the engine takes at once go in more calls", async () => {
  const eng = fakeEngine();
  resetAlertSeriesForTests(eng.fetcher, { serverOnly: true });
  const b = bars(4);
  const exprs = Array.from({ length: MAX_EXPRESSIONS_PER_CALL + 3 }, (_, i) => `rsi(${i + 2})`);
  for (const e of exprs) alertSeriesFor(b, e, { candles: true, volume: true });
  await settle();
  assert.deepEqual(eng.calls.map((c) => c.exprs.length), [MAX_EXPRESSIONS_PER_CALL, 3]);
  assert.ok(exprs.every((e) => alertSeriesFor(b, e, { candles: true, volume: true }).state === "ok"));
});

test("an expression the engine refuses stays refused; a call that failed is asked again later", async () => {
  const eng = fakeEngine();
  resetAlertSeriesForTests(eng.fetcher, { serverOnly: true });
  const b = bars(4);
  const src = { candles: true, volume: true };
  alertSeriesFor(b, "bad()", src);
  await settle();
  assert.deepEqual(alertSeriesFor(b, "bad()", src), { state: "error", message: "the engine can't read it" });
  await settle();
  assert.equal(eng.calls.length, 1, "a refusal isn't asked again");
  assert.deepEqual(alertExprNote(alertSeriesStatus("bad()"), false), { text: "Alert engine: the engine can't read it", problem: true });

  eng.setFail(true);
  alertSeriesFor(b, "cci(20)", src);
  await settle();
  const down = alertSeriesFor(b, "cci(20)", src);
  assert.ok(down.state === "error" && /didn't answer: bridge down/.test(down.message));
  await settle();
  assert.equal(eng.calls.length, 2, "not asked again at once");
  eng.setFail(false);
  const realNow = Date.now;
  Date.now = () => realNow() + 31_000;
  try {
    assert.deepEqual(alertSeriesFor(b, "cci(20)", src), { state: "pending" }, "asked again after the wait");
    await settle();
    assert.equal(eng.calls.length, 3);
    assert.equal(alertSeriesFor(b, "cci(20)", src).state, "ok");
  } finally {
    Date.now = realNow;
  }
});

test("no expression or no bars is an answer of its own, never a call", async () => {
  const eng = fakeEngine();
  resetAlertSeriesForTests(eng.fetcher, { serverOnly: true });
  assert.equal(alertSeriesFor(bars(3), "  ", { candles: true, volume: true }).state, "error");
  assert.equal(alertSeriesFor([], "rsi(14)", { candles: true, volume: true }).state, "error");
  await settle();
  assert.equal(eng.calls.length, 0);
});

test("a valuation is refused here with where it is drawn, never asked of the server (valuation-alerts-and-lists-plan.md V3)", async () => {
  const eng = fakeEngine();
  resetAlertSeriesForTests(eng.fetcher, { serverOnly: true });
  const r = alertSeriesFor(bars(40), "zscore(input=valuation(key='p_ffo_fy1'), lookback=20)", { candles: true, volume: true });
  assert.equal(r.state, "error");
  assert.equal((r as { message: string }).message, VALUATION_NOT_A_LINE);
  assert.match(VALUATION_NOT_A_LINE, /^drawn as the metric on Charts/);
  await settle();
  assert.equal(eng.calls.length, 0);
});

/** A chart that records the lines added to it. */
function fakeCtx(text?: Record<string, string>, source = { candles: true, volume: true }) {
  const lines: { title: string; color: string; data: { time: unknown; value: number }[] }[] = [];
  const chart = {
    addSeries: (_t: unknown, opts: { title: string; color: string }) => {
      const line = { title: opts.title, color: opts.color, data: [] as { time: unknown; value: number }[] };
      lines.push(line);
      return { setData: (d: { time: unknown; value: number }[]) => (line.data = d) };
    },
  };
  const colors = new Proxy({}, { get: (_o, k) => `color:${String(k)}` });
  const registered: unknown[] = [];
  const ctx = { chart, colors, baseLabel: "", register: (s: unknown) => registered.push(s), refLine: () => {}, text, source };
  return { ctx: ctx as never, lines, registered };
}

test("the Alert indicator draws the engine's line once it has come, and nothing before or without an expression", async () => {
  const eng = fakeEngine();
  resetAlertSeriesForTests(eng.fetcher, { serverOnly: true });
  const pane = getIndicatorDef(ALERT_EXPR_ID)!;
  const onPrice = getIndicatorDef(ALERT_EXPR_PRICE_ID)!;
  assert.ok(PANE_INDICATORS.includes(pane) && OVERLAY_INDICATORS.includes(onPrice));
  assert.ok(pane.ownCandles && onPrice.ownCandles, "both read the stock's own candles");
  assert.equal(pane.textParams?.[0].key, "expr");
  const b = bars(5);

  const none = fakeCtx(undefined);
  pane.renderPane!(none.ctx, b, {});
  const blank = fakeCtx({ expr: " " });
  pane.renderPane!(blank.ctx, b, {});
  await settle();
  assert.equal(none.lines.length + blank.lines.length, 0, "other callers pass no text: nothing is drawn");
  assert.equal(eng.calls.length, 0);

  const first = fakeCtx({ expr: "mfi(14)" });
  pane.renderPane!(first.ctx, b, {});
  assert.equal(first.lines.length, 0, "nothing while the engine is asked");
  await settle();
  const again = fakeCtx({ expr: "mfi(14)" });
  pane.renderPane!(again.ctx, b, {});
  assert.equal(again.lines.length, 1);
  assert.equal(again.lines[0].title, "Alert MFI(14)");
  assert.equal(again.lines[0].color, "color:alertexpr_line");
  assert.deepEqual(again.lines[0].data.map((p) => p.value), [7, 8, 9, 10, 11]);
  assert.equal(again.registered.length, 1);

  // On the candles only what is in price units.
  const price = fakeCtx({ expr: "trima(20)" });
  onPrice.renderOverlay!(price.ctx, b, {});
  const osc = fakeCtx({ expr: "mfi(14)" });
  onPrice.renderOverlay!(osc.ctx, b, {});
  await settle();
  const price2 = fakeCtx({ expr: "trima(20)" });
  onPrice.renderOverlay!(price2.ctx, b, {});
  const osc2 = fakeCtx({ expr: "mfi(14)" });
  onPrice.renderOverlay!(osc2.ctx, b, {});
  assert.equal(price2.lines.length, 1);
  assert.equal(price2.lines[0].color, "color:alertexpr_price");
  assert.equal(osc2.lines.length, 0, "an oscillator isn't drawn on the candles");
  assert.equal(alertExprNote(alertSeriesStatus("mfi(14)"), true).problem, true);
  assert.equal(alertExprNote(alertSeriesStatus("trima(20)"), true).problem, false);
});

test("closes standing in for candles are flagged to the engine", async () => {
  const eng = fakeEngine();
  resetAlertSeriesForTests(eng.fetcher, { serverOnly: true });
  const pane = getIndicatorDef(ALERT_EXPR_ID)!;
  pane.renderPane!(fakeCtx({ expr: "rsi(14)" }, { candles: false, volume: false }).ctx, bars(4), {});
  await settle();
  assert.equal(eng.calls[0].bars.closesOnly, true);
});

test("an instance keeps its expression: in the instance list, the legacy registry slot and its label", () => {
  let ind: ActiveIndicators = {} as ActiveIndicators;
  ind = setInstances(ind, ALERT_EXPR_ID, [
    { iid: "i1", params: {}, text: { expr: "vidya()" } },
    { iid: "i2", params: {}, text: { expr: "mfi(14)" }, freq: "weekly" },
  ]);
  const list = getInstances(ind, ALERT_EXPR_ID);
  assert.deepEqual(list.map((i) => i.text?.expr), ["vidya()", "mfi(14)"]);
  assert.equal(list[1].freq, "weekly");
  assert.deepEqual(ind.registry?.[ALERT_EXPR_ID]?.text, { expr: "vidya()" });
  assert.equal(instanceLabel(ALERT_EXPR_ID, list[1]), "Alert indicator mfi(14) W");

  // A layout saved before instances: the registry slot alone.
  const legacy = { registry: { [ALERT_EXPR_ID]: { enabled: true, params: {}, text: { expr: "cmo(14)" } } } } as unknown as ActiveIndicators;
  assert.equal(getInstances(legacy, ALERT_EXPR_ID)[0].text?.expr, "cmo(14)");

  // Stored text is strings only, and no longer than the engine reads.
  assert.deepEqual(textOf({ expr: "x".repeat(500), n: 3, bad: null }), { expr: "x".repeat(400) });
  assert.equal(textOf({ n: 3 }), undefined);
  assert.equal(textOf("rsi(14)"), undefined);
  const junk = setInstances({} as ActiveIndicators, ALERT_EXPR_ID, [{ iid: "i1", params: {}, text: { expr: 7 } as never }]);
  assert.equal(getInstances(junk, ALERT_EXPR_ID)[0].text, undefined);
});

test("the Alert indicator isn't offered to draw on another indicator's line (it reads the stock's own candles)", () => {
  assert.ok(!regOverlayTargets().some((d) => d.id === ALERT_EXPR_ID));
  assert.equal(regOverlayDef(ALERT_EXPR_ID), undefined);
});

test("the field offers every function Charts has no line of its own for, once each", () => {
  const calls = ALERT_EXPR_FUNCTIONS.map((f) => f.call);
  assert.equal(new Set(calls).size, calls.length);
  // Events and sides of Charts' indicators (the list's `!` lines).
  for (const c of ["kalman_roc_stoch_crossover()", "auto_trendline_break_up()", "trend_magic_signal()", "pivot_sr_crossover()"]) assert.ok(calls.includes(c), c);
  // Charts draws these under their own names (step 3 part 3b): MFI and VIDYA are the engine's own lines there.
  for (const c of ["rsi()", "mfi()", "vidya()", "stoch_rsi_k()", "fisher()"]) assert.ok(!calls.includes(c), `${c} is Charts' own, not offered here`);
});

test("the note under the expression says what the engine said", () => {
  assert.equal(alertExprNote(undefined, false).problem, false);
  assert.match(alertExprNote({ state: "pending" }, false).text, /Asking/);
  assert.deepEqual(alertExprNote({ state: "ok", label: "MFI(14)", pane: "mfi" }, false), { text: "MFI(14), the alert engine's own numbers.", problem: false });
  assert.match(alertExprNote({ state: "ok", label: "TRIMA(20)", pane: "price" }, false).text, /on price/);
  assert.match(alertExprNote({ state: "ok", label: "MFI(14)", pane: "mfi" }, true).text, /isn't in price units/);
});

// The engine in this thread (one-indicator-library step 3 part 3): once it is started the store answers at once, with
// expr.ComputeLine's numbers and refusals, and never asks the server.
test("with the engine started, the Alert indicator is computed here, at once, and the server isn't asked", async () => {
  await engineReadyNode();
  const fake = fakeEngine();
  resetAlertSeriesForTests(fake.fetcher);
  try {
    const b = bars(300);
    const r = alertSeriesFor(b, "rsi(14)", { candles: true, volume: true });
    assert.equal(r.state, "ok");
    if (r.state !== "ok") return;
    const want = engineSeries("rsi(14)", b.map((x) => x.close));
    const got = new Map(r.data.map((p) => [p.time, p.value]));
    b.forEach((x, i) => assert.equal(got.get(x.time), Number.isFinite(want[i]) ? want[i] : undefined, `bar ${i}`));
    assert.notEqual(r.pane, "price");
    assert.equal(alertSeriesFor(b, "vidya()", { candles: true, volume: true }).state, "ok");
    const v = alertSeriesFor(b, "vidya()", { candles: true, volume: true });
    assert.ok(v.state === "ok" && v.pane === "price");
    // What the bars lack is refused, as the server refuses it.
    const onCloses = alertSeriesFor(b, "atr(14)", { candles: false, volume: false });
    assert.ok(onCloses.state === "error" && /only closes/.test(onCloses.message), JSON.stringify(onCloses));
    const noVolume = alertSeriesFor(b, "mfi(14)", { candles: true, volume: false });
    assert.ok(noVolume.state === "error" && /volume/.test(noVolume.message), JSON.stringify(noVolume));
    const bad = alertSeriesFor(b, "rsi(14) + 1", { candles: true, volume: true });
    assert.ok(bad.state === "error" && /arithmetic/.test(bad.message));
    assert.equal(alertSeriesStatus("rsi(14)")?.state, "ok");
    await settle();
    assert.equal(fake.calls.length, 0, "the server was asked");
  } finally {
    resetAlertSeriesForTests(fakeEngine().fetcher);
  }
});

test("daily bars carry their days to the engine here, as the server's carry their dates (HARSI MTF's weekly decile)", async () => {
  await engineReadyNode();
  const fake = fakeEngine();
  resetAlertSeriesForTests(fake.fetcher);
  try {
    const b = bars(400);
    const e = "harsi_week_decile(5, 20)";
    const r = alertSeriesFor(b, e, { candles: true, volume: true });
    assert.equal(r.state, "ok", JSON.stringify(r));
    if (r.state !== "ok") return;
    const want = engineSeries(e, {
      open: b.map((x) => x.open), high: b.map((x) => x.high), low: b.map((x) => x.low), close: b.map((x) => x.close),
      volume: b.map((x) => x.volume ?? 0), day: engineDays(b.map((x) => x.time)),
    });
    assert.ok(r.data.length > 100, `${r.data.length} readings`);
    const got = new Map(r.data.map((p) => [p.time, p.value]));
    b.forEach((x, i) => assert.equal(got.get(x.time), Number.isFinite(want[i]) ? want[i] : undefined, `bar ${i}`));
    // A line's closes carry them too: its line is the closes' as candles that are the close (what the engine makes of
    // closes alone), unless made-up candles would change it; never refused for the dates.
    const onCloses = alertSeriesFor(b, e, { candles: false, volume: false });
    if (onCloses.state === "ok") {
      const c = b.map((x) => x.close);
      const flat = engineSeries(e, { open: c, high: c, low: c, close: c, volume: c.map(() => 0), day: engineDays(b.map((x) => x.time)) });
      const line = new Map(onCloses.data.map((p) => [p.time, p.value]));
      b.forEach((x, i) => assert.equal(line.get(x.time), Number.isFinite(flat[i]) ? flat[i] : undefined, `closes, bar ${i}`));
    } else assert.ok(onCloses.state === "error" && /only closes/.test(onCloses.message) && !/dates/.test(onCloses.message), JSON.stringify(onCloses));
    // Intraday bars have no day of their own here (their session day isn't their UTC date): refused, as the server
    // refuses them.
    const hourly = b.map((x, i) => ({ ...x, time: 1_700_000_000 + 3600 * i }) as unknown as OhlcBar);
    const h = alertSeriesFor(hourly, e, { candles: true, volume: true });
    assert.ok(h.state === "error" && /dates/.test(h.message), JSON.stringify(h));
    assert.equal(alertSeriesFor(b, "harsi_decile(5, 20)", { candles: true, volume: true }).state, "ok");
    await settle();
    assert.equal(fake.calls.length, 0, "the server was asked");
  } finally {
    resetAlertSeriesForTests(fakeEngine().fetcher);
  }
});

test("a server answer that failed is computed here once the engine is started", async () => {
  await engineReadyNode();
  const fake = fakeEngine();
  resetAlertSeriesForTests(fake.fetcher, { serverOnly: true });
  fake.setFail(true);
  const b = bars(120);
  assert.equal(alertSeriesFor(b, "rsi(14)", { candles: true, volume: true }).state, "pending");
  await settle();
  await settle();
  assert.equal(alertSeriesFor(b, "rsi(14)", { candles: true, volume: true }).state, "error");
  alertSeriesServerOnlyForTests(false);
  try {
    assert.equal(alertSeriesFor(b, "rsi(14)", { candles: true, volume: true }).state, "ok");
  } finally {
    resetAlertSeriesForTests(fakeEngine().fetcher);
  }
});
