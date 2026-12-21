// Signal names, the statistics behind Signal Performance, and its tables
// (docs/signal-performance-and-direction-ranks-plan.md §4, §5).
//   npx tsx --tsconfig tsconfig.json --test scripts/signals.test.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { before } from "node:test";
import { signalFamily, signalLabel, signalName } from "../shared/signalNames";
import { clusteredT, firstOfEachRun, headline, histogram, horizonStats, median, observe, verdict, type HorizonStats, type Observation, type SignalFireRow } from "../shared/signalStats";
import { dashboardSignals, signalDetail, signalStocks, signalTable, unpack, verdicts } from "../server/stockAlerts/signals/compute";
import { SignalReadStore } from "../server/stockAlerts/signals/reads";
import { trendReader, type DailyCloses, type Trend, type TrendOf } from "../server/stockAlerts/signals/trend";
import { stackSignals } from "../client/src/stock-alerts/viz/signals/activity";
import { engineOnNode } from "../server/engine";

// Indicators are the alert engine's (lib/engine/charts, one-indicator-library step 8): they compute only where it is on.
before(async () => {
  await engineOnNode();
});

const close = (a: number | null | undefined, b: number, eps = 1e-9) => assert.ok(a != null && Math.abs(a - b) < eps, `${a} is not ${b}`);

test("signals read as a person would say them", () => {
  for (const [condition, want] of [
    ["rsi(14)[-1] < 30", "RSI(14) under 30"],
    ["rsi(14)[-1] >= 70", "RSI(14) at or over 70"],
    ["harsi_flip(period=14, smoothing=1)[-1] == 2", "HARSI turned up"],
    ["harsi_flip(period=14, smoothing=1)[-1] == 1", "HARSI turned down"],
    ["Close[-1] > ema(20)_weekly[-1]", "Price above weekly EMA(20)"],
    ["(ema(10)[-1] > sma(50)[-1]) and (ema(10)[-2] <= sma(50)[-2])", "EMA(10) crossed above SMA(50)"],
    ["crossunder(ema(10), sma(50))[-1] == 1", "EMA(10) crossed below SMA(50)"],
    ["(auto_trendline_cross_both(lookback=20)[-1] == 1) and (Close[-1] > Close[-2])", "Crossed a trendline going up"],
    ["auto_trendline_new(lookback=20)[-1] == 1", "New trendline drawn"],
    ["(Close[-1] > ema(20)[-1]) and (rsi(14)[-1] < 40)", "Price above EMA(20) and RSI(14) under 40"],
    ["supertrend(period=10, multiplier=3)[-1] == 1", "SuperTrend bullish"],
    ["(obv_macd_signal(7, 10)[-1] != 0) and (obv_macd_signal(7, 10)[-1] < 0)", "OBV MACD bearish"],
    ["macd_sr_new_support(12, 26, 9)[-1] == 1", "New MACD support level"],
  ] as const) {
    assert.equal(signalName(condition), want, condition);
  }
  assert.equal(signalLabel("weekly", "harsi_flip(14, 1)[-1] == 2"), "1W HARSI turned up");
  assert.equal(signalLabel("daily", "[weekly] (Close[-1] > ema(20)[-1]) and [daily] (rsi(14)[-1] < 40)"), "1W Price above EMA(20) and 1D RSI(14) under 40");
  assert.equal(signalName("something odd"), "something odd");
  assert.equal(signalFamily("rsi(14)[-1] < 30"), "RSI");
  assert.equal(signalFamily("harsi_flip(14, 1)[-1] == 1"), "HARSI");
  assert.equal(signalFamily("auto_trendline_new(lookback=20)[-1] == 1"), "Trendlines");
});

const always = (t: Trend): TrendOf => () => t;
const HORIZONS = [1, 2, 3, 5, 10, 15, 20, 30, 40, 60];
const row = (day: string, over: Partial<SignalFireRow> = {}): SignalFireRow => ({
  signal: 0, symbol: "PLD", day, firedAtMs: Date.parse(`${day}T21:40:00Z`), held: false, reading: 28, alertId: "a1", entryDay: day,
  returns: HORIZONS.map(() => 0.01), excess: HORIZONS.map(() => 0.01), usual: HORIZONS.map(() => 0), since: 0.02, excessSince: 0.01, ...over,
});

test("a run of days counts once, and so do two alerts on the same thing", () => {
  const daily = () => "daily";
  const { firsts, repeats } = firstOfEachRun([
    row("2026-03-02"), row("2026-03-02", { alertId: "a2" }), row("2026-03-03", { held: true }), row("2026-03-06", { held: true }), row("2026-03-09", { held: true }),
    row("2026-03-10"), // dipped out and back in: a new event
    row("2026-03-20", { held: true }), // the start wasn't seen
    row("2026-03-20", { symbol: "BXP", held: true }),
  ], daily);
  assert.deepEqual(firsts.map((f) => `${f.symbol} ${f.day}`), ["PLD 2026-03-02", "PLD 2026-03-10", "PLD 2026-03-20", "BXP 2026-03-20"]);
  assert.equal(repeats, 4);
  assert.equal(firstOfEachRun([row("2026-03-06"), row("2026-03-13", { held: true })], () => "weekly").firsts.length, 1);
});

test("edge is measured the way the signal is read", () => {
  const f = row("2026-03-02", { excess: HORIZONS.map(() => -0.03) });
  close(observe(f, 3, "down")!.edge, 0.03);
  close(observe(f, 3, "up")!.edge, -0.03);
  assert.equal(observe(f, 3, "watch")!.edge, null);
  // Less what the stock does against its group on any day: it usually trails by 1%, or leads by 1%.
  close(observe({ ...f, usual: HORIZONS.map(() => -0.01) }, 3, "down")!.edge, 0.02);
  close(observe({ ...f, usual: HORIZONS.map(() => 0.01) }, 3, "down")!.edge, 0.04);
  // A pair's is taken off already; a stock whose usual lead isn't known can't be judged, but its plain return stands.
  close(observe({ ...f, usual: null }, 3, "down")!.edge, 0.03);
  for (const usual of [[], HORIZONS.map(() => null)]) {
    const o = observe({ ...f, usual }, 3, "down")!;
    assert.deepEqual([o.edge, o.excess, o.usual, o.ret], [null, null, null, 0.01]);
  }
  assert.equal(observe(row("2026-03-02", { entryDay: null }), 3, "up"), null);
  assert.equal(observe(row("2026-03-02", { returns: HORIZONS.map(() => null) }), 3, "up"), null);
  // Monday and the Sunday after it are one week; the next Monday isn't.
  const week = (d: string) => observe(row(d), 3, "up")!.week;
  assert.equal(week("2026-03-02"), week("2026-03-08"));
  assert.equal(week("2026-03-09"), week("2026-03-02") + 1);
});

// A small generator, so the tests don't change from run to run.
function rng(seed: number) {
  let a = seed;
  const u = () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return { u, n: () => Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(2 * Math.PI * u()) };
}

test("the t value allows for fires that share a week", () => {
  // Every week has a shared move; nothing has an edge. A plain t over all fires
  // would call a third of these "significant"; this one should be near 5%.
  const r = rng(7);
  let wrong = 0, plainWrong = 0;
  const trials = 400;
  for (let k = 0; k < trials; k++) {
    const obs: { week: number; value: number }[] = [];
    for (let w = 0; w < 100; w++) {
      const shared = r.n() * 0.02;
      for (let i = 0; i < 1 + Math.floor(r.u() * 8); i++) obs.push({ week: w, value: shared + r.n() * 0.02 });
    }
    if (Math.abs(clusteredT(obs, 5)!) > 2) wrong++;
    const m = obs.reduce((a, o) => a + o.value, 0) / obs.length, sd = Math.sqrt(obs.reduce((a, o) => a + (o.value - m) ** 2, 0) / obs.length);
    if (Math.abs(m / (sd / Math.sqrt(obs.length))) > 2) plainWrong++;
  }
  assert.ok(wrong / trials < 0.1, `called ${wrong} of ${trials} empty signals significant`);
  assert.ok(plainWrong / trials > 0.2, "the plain t should have failed here, or this test shows nothing");
  assert.equal(clusteredT([{ week: 1, value: 1 }, { week: 2, value: 2 }], 5), null);
  assert.equal(clusteredT(Array.from({ length: 20 }, (_, i) => ({ week: i, value: 0.01 })), 5), null); // no spread at all
});

const stat = (over: Partial<HorizonStats> = {}): HorizonStats => ({ days: 10, n: 100, ret: 0.01, nEdge: 100, excess: 0.01, usual: 0, edge: 0.01, median: 0.01, beat: 0.6, t: 3, weeks: 50, halves: [0.01, 0.01], ...over });

test("the verdict rule", () => {
  assert.equal(verdict(stat(), "up"), "working");
  assert.equal(verdict(stat(), "watch"), "watch");
  assert.equal(verdict(stat({ nEdge: 29 }), "up"), "early");
  assert.equal(verdict(stat({ weeks: 11 }), "up"), "early");
  assert.equal(verdict(stat({ t: 1.9 }), "up"), "none");
  assert.equal(verdict(stat({ edge: 0.001 }), "up"), "none");
  assert.equal(verdict(stat({ halves: [0.03, -0.001] }), "up"), "none");
  assert.equal(verdict(stat({ edge: -0.01, t: -3, halves: [-0.01, -0.01] }), "up"), "backwards");
  assert.equal(verdict(stat({ edge: -0.01, t: -3, halves: [-0.01, 0.01] }), "up"), "none");
});

test("the sentence at the top", () => {
  const r = (label: string, v: ReturnType<typeof verdict>, over = {}) => ({ label, verdict: v, judged: stat(over) });
  assert.equal(headline([]).text, "No signal has fired in this window.");
  assert.equal(headline([r("A", "working"), r("B", "none"), r("C", "early")]).text, "1 of your 3 signals is beating its group by more than usual: A.");
  assert.equal(headline([r("A", "early"), r("B", "early")]).text, "Too early to say whether any of them works.");
  const none = headline([r("A", "none", { edge: 0.001, t: 1 }), r("B", "none", { edge: 0.004, t: 1.5 }), r("C", "backwards", { edge: -0.01 })]);
  assert.equal(none.text, "None of your 3 signals is beating its group by more than usual so far.");
  assert.equal(none.detail, "Closest: B, +0.4% more than usual after 10 days. Going the wrong way: C.");
});

test("medians, halves and bins", () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 2, 3]), 2.5);
  assert.equal(median([]), null);
  const o = (day: number, edge: number): Observation => ({ day, week: Math.floor(day / 7), ret: edge, excess: edge, usual: 0, edge });
  const h = horizonStats([o(30, 4), o(1, 1), o(2, 2), o(2, 2), o(2, 2), o(40, 5)], 5);
  assert.deepEqual(h.halves, [1.75, 4.5]); // day 2 stays whole
  assert.equal(h.beat, 1);
  const bins = histogram([-9, -0.015, 0, 0.009, 0.01, 9], 0.01, 4);
  assert.deepEqual(bins.map((b) => b.n), [2, 0, 2, 2]);
  close(bins[0].from, -0.02);
});

// ── The tables, on a made-up reply ──────────────────────────────────────────

const under = "rsi(14)[-1] < 30", over = "rsi(14)[-1] > 70", cross = "(auto_trendline_cross_both(20)[-1] == 1) and (Close[-1] > Close[-2])";
const NOW = new Date("2026-12-11T15:00:00Z");
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

function reply() {
  const r = rng(11);
  const fires: any[] = [];
  const fire = (signal: number, ticker: string, day: string, excess: number, over: object = {}) => fires.push({
    signal, ticker, ticker2: "", day, firedAtMs: Date.parse(`${day}T21:40:00Z`), replay: false, held: false, reading: 25, alertId: "a1", entryDay: addDays(day, 1),
    returns: HORIZONS.map((h) => excess * h / 10 + 0.002 * h), excess: HORIZONS.map((h) => excess * h / 10), since: excess, excessSince: excess, ...over,
  });
  // Two years of replay: oversold names beat their group, overbought ones beat it too.
  for (let w = 0; w < 104; w++) {
    const day = addDays("2024-11-18", w * 7);
    for (const t of ["PLD", "BXP", "O"]) {
      fire(0, t, day, 0.01 + r.n() * 0.01, { replay: true, alertId: "", firedAtMs: 0, reading: NaN });
      fire(1, t, day, 0.01 + r.n() * 0.01, { replay: true, alertId: "", firedAtMs: 0, reading: NaN });
    }
  }
  fire(0, "PLD", "2026-12-08", 0.03);
  fire(0, "PLD", "2026-12-09", 0.03, { held: true });
  fire(1, "O", "2026-12-10", -0.01, { alertId: "a2", reading: 71.5, entryDay: "", returns: HORIZONS.map(() => NaN), excess: HORIZONS.map(() => NaN), since: NaN, excessSince: NaN });
  fire(2, "BXP", "2026-11-03", 0.01, { alertId: "gone" });
  return {
    signals: [
      { timeframe: "daily", condition: under, read: "up", retired: false, alerts: 3, names: 3, sampleAlertId: "a1", replayProblem: "" },
      { timeframe: "daily", condition: over, read: "down", retired: false, alerts: 3, names: 3, sampleAlertId: "a1", replayProblem: "" },
      { timeframe: "daily", condition: cross, read: "up", retired: true, alerts: 0, names: 0, sampleAlertId: "", replayProblem: "" },
    ],
    horizons: HORIZONS, fires: fires.sort((a, b) => a.day.localeCompare(b.day)),
    stocks: [["PLD", "Prologis", "Industrial and Warehouse Equity REITs"], ["BXP", "BXP", "Office Equity REITs"], ["O", "Realty Income", "NNN Equity REITs"]]
      .map(([ticker, name, subindustry]) => ({ ticker, name, country: "UNITED STATES", sector: "Real Estate", subindustry, groupSize: 189, usual: HORIZONS.map(() => 0), usualHourly: [] })),
    pricesTo: "2026-12-10", computedAtMs: 1, replayReady: true,
  } as any;
}

test("the signals table", () => {
  const book = unpack(reply(), {});
  const t = signalTable(book, { source: "live", windowDays: 90, names: "all" }, "all", NOW);
  assert.deepEqual(t.rows.map((r) => [r.label, r.fired, r.repeats, r.lastDay]), [
    ["1D RSI(14) over 70", 1, 0, "2026-12-10"], ["1D RSI(14) under 30", 1, 1, "2026-12-09"], ["1D Crossed a trendline going up", 1, 0, "2026-11-03"],
  ]);
  assert.equal(t.total.fired, 2, "retired signals stay out of the total");
  assert.deepEqual(t.nameFilters, ["Industrial and Warehouse", "NNN", "Office"]);
  // Too few live fires, so the verdict is the replay's, in the direction each is read.
  const [o, u] = t.rows;
  assert.deepEqual([u.verdict, u.from, o.verdict, o.from], ["working", "replay", "backwards", "replay"]);
  assert.match(t.headline.text, /^1 of your 2 signals is beating its group by more than usual: 1D RSI\(14\) under 30\.$/);
  assert.match(t.headline.detail, /Going the wrong way: 1D RSI\(14\) over 70/);

  const replay = signalTable(book, { source: "replay", windowDays: null, names: "all" }, "all", NOW);
  const ru = replay.rows.find((r) => r.label === "1D RSI(14) under 30")!;
  assert.equal(ru.fired, 312);
  close(ru.stats[1].edge! * 2, ru.stats[2].edge!, 1e-12); // 5 days is half of 10 here
  assert.equal(signalTable(book, { source: "replay", windowDays: null, names: "Office" }, "all", NOW).rows.find((r) => r.id === ru.id)!.fired, 104);
  assert.equal(signalTable(book, { source: "replay", windowDays: null, names: "pairs" }, "all", NOW).total.fired, 0);
});

test("a verdict doesn't move with the window, and follows how the signal is read", () => {
  const rep = reply();
  const of = (reads: any, filter: any) => signalTable(unpack(rep, reads), filter, "all", NOW).rows.map((r) => `${r.id} ${r.verdict}`).sort();
  assert.deepEqual(of({}, { source: "replay", windowDays: 30, names: "Office" }), of({}, { source: "live", windowDays: null, names: "all" }).filter((x) => !x.startsWith(`daily|${cross}`)));
  const flipped = verdicts(unpack(rep, { [`daily|${over}`]: "up", [`daily|${under}`]: "watch" }));
  assert.deepEqual(flipped.slice(0, 2).map((v) => v.verdict), ["watch", "working"]);
});

// What prod showed on 2026-12-11: the names with alerts beat US real estate on any
// day, so oversold read "working" and overbought "backwards" with nothing behind either.
test("names that always beat their group don't make a signal look good or bad", () => {
  const rep = reply(), lead = HORIZONS.map((h) => 0.01 * h / 10); // what these fires beat it by, on average
  for (const s of rep.stocks) s.usual = lead;
  const book = unpack(rep, {}), [u, o] = verdicts(book);
  assert.deepEqual([u.verdict, o.verdict], ["none", "none"]);
  close(u.judged.usual, 0.01);
  assert.ok(Math.abs(u.judged.edge!) < 0.002, `left with ${u.judged.edge}`);
  const d = signalDetail(book, { source: "replay", windowDays: null, names: "all" }, `daily|${under}`, 10, always("up"), NOW);
  close(d.path.find((p) => p.days === 10)!.expected, 0.03); // the group's 2% and the usual 1%
  close(d.live.find((h) => h.days === 5)!.excess, 0.03 / 2 - 0.005);
  close(signalDetail(book, { source: "live", windowDays: null, names: "all" }, `daily|${under}`, 10, always("up"), NOW).triggers[0].excess5, 0.03 / 2); // "vs group" is the plain difference
  // Too little history to know what is usual: no verdict, rather than a flattering one.
  for (const s of rep.stocks) s.usual = HORIZONS.map(() => NaN);
  assert.deepEqual(verdicts(unpack(rep, {})).slice(0, 2).map((v) => v.verdict), ["early", "early"]);
});

test("an hourly signal uses the lead measured from hourly candles, and a pair none", () => {
  const rep = reply();
  rep.signals[0].timeframe = "hourly";
  Object.assign(rep.stocks.find((s: any) => s.ticker === "PLD"), { usual: HORIZONS.map(() => 0.5), usualHourly: HORIZONS.map(() => 0.001) });
  rep.fires.push({ ...rep.fires.find((f: any) => f.ticker === "PLD" && !f.replay), ticker2: "BXP" });
  const { live } = unpack(rep, {});
  assert.equal(live.find((f) => f.symbol === "PLD")!.usual![3], 0.001);
  assert.equal(live.find((f) => f.symbol === "PLD/BXP")!.usual, null);
});

test("one signal's record", () => {
  const book = unpack(reply(), {}), q = { source: "replay" as const, windowDays: null, names: "all" };
  const d = signalDetail(book, q, `daily|${over}`, 10, always("up"), NOW);
  assert.equal(d.path[0].stock, 0);
  const ten = d.path.find((p) => p.days === 10)!;
  close(ten.expected, 0.02, 1e-9); // every fire's group made 0.2% a day
  close(ten.stock! - ten.expected!, d.replay[2].excess!, 1e-12);
  close(d.replay[2].edge, -d.replay[2].excess!, 1e-12);
  assert.equal(d.spread.reduce((a, b) => a + b.n, 0), 312);
  assert.ok(d.spread.slice(0, 10).reduce((a, b) => a + b.n, 0) > 200, "read down, most outcomes sit left of zero");
  assert.deepEqual(d.byYear.map((y) => y.key), ["2026", "2025", "2024"]);
  assert.equal(d.byYear.reduce((a, y) => a + y.stats.nEdge, 0), 312);
  assert.equal(d.byType.length, 3);
  assert.equal(d.triggers[0].day > d.triggers[1].day || d.triggers[0].day === d.triggers[1].day, true);
  assert.equal(signalDetail(book, { ...q, source: "live" }, `daily|${over}`, 10, always("up"), NOW).triggers[0].reading, 71.5);
  assert.throws(() => signalDetail(book, q, "daily|nope", 10, always("up"), NOW), /No alert watches/);
  const stocks = signalStocks(book, q, "all", 10, NOW);
  assert.deepEqual(stocks.map((s) => s.fired), [208, 208, 208]);
  assert.equal(stocks[0].bySignal.length, 2);
});

test("the dashboard's parts", () => {
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" });
  const d = dashboardSignals(unpack(reply(), {}), (ms) => day.format(ms), new Date("2026-12-10T23:00:00Z"));
  const [o, u] = d.rows;
  assert.deepEqual([o.label, o.today, o.week], ["1D RSI(14) over 70", 1, 1]);
  assert.deepEqual([u.label, u.today, u.week], ["1D RSI(14) under 30", 0, 2]);
  assert.deepEqual(d.activity.map((a) => [a.day, Object.values(a.counts).reduce((x, y) => x + y, 0)]), [["2026-11-03", 1], ["2026-12-08", 1], ["2026-12-09", 1], ["2026-12-10", 1]]);
  assert.deepEqual(d.recent.map((r) => r.symbol), ["O", "PLD", "PLD", "BXP"]);
  assert.equal(d.recent[0].since, null);
  assert.equal(d.recent[1].repeat, true);
  assert.deepEqual(d.sides.a1, [{ label: "1D RSI(14) under 30", n: 2 }]);
  assert.equal(d.rows.length, 2, "retired signals have no row");
});

test("how a signal is read is kept", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "signal-reads-"));
  try {
    const file = path.join(dir, "signal-reads.json");
    const a = new SignalReadStore(file);
    assert.deepEqual(a.all(), {});
    a.set(`daily|${under}`, "down");
    a.set(`daily|${over}`, "watch");
    assert.deepEqual(new SignalReadStore(file).all(), { [`daily|${under}`]: "down", [`daily|${over}`]: "watch" });
    a.set(`daily|${under}`, null);
    assert.deepEqual(new SignalReadStore(file).all(), { [`daily|${over}`]: "watch" });
    fs.writeFileSync(file, '{"reads":{"x":"sideways"}}');
    assert.deepEqual(new SignalReadStore(file).all(), {});
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the activity chart's stacks", () => {
  const signals = [["hourly|a", "1H A"], ["daily|b", "1D B"], ["weekly|c", "1W C"], ["daily|d", "1D D"], ["daily|e", "1D E"], ["daily|f", "1D F"], ["daily|g", "1D G"]]
    .map(([id, label]) => ({ id, label, retired: false }));
  const { series, rows } = stackSignals(
    [{ date: "2026-12-09", count: 0 }, { date: "2026-12-10", count: 10 }],
    { activity: [{ day: "2026-12-10", counts: { "daily|b": 3, "hourly|a": 2, "daily|g": 1, "daily|old": 1 } }], signals: [...signals, { id: "daily|old", label: "Old", retired: true }] },
  );
  assert.deepEqual(series.map((s) => [s.label, s.total]), [["1H A", 2], ["1D B", 3], ["1D D", 0], ["1D E", 0], ["1D F", 0], ["1W C", 0], ["Other and retired signals", 2], ["Not identified", 3]]);
  assert.equal(series.reduce((a, s) => a + s.total, 0), 10, "the stack adds up to the day's count");
  assert.equal(rows[0].total, 0);
  const plain = stackSignals([{ date: "2026-12-10", count: 4 }], null);
  assert.deepEqual(plain.series.map((s) => [s.label, s.total]), [["Triggers", 4]]);
});

// ── The direction at the time ──

/** Weekdays from a Monday, with a price for each. */
function weekdays(n: number, price: (i: number) => number, from = "2024-01-01"): DailyCloses {
  const dates: string[] = [], closes: number[] = [];
  for (let d = new Date(`${from}T00:00:00Z`); dates.length < n; d = new Date(d.getTime() + 86_400_000)) {
    if ([0, 6].includes(d.getUTCDay())) continue;
    closes.push(price(dates.length));
    dates.push(d.toISOString().slice(0, 10));
  }
  return { dates, closes };
}
const wobble = (i: number) => 0.004 * Math.sin(i * 1.7);

test("the direction when it fired uses nothing that came later", () => {
  const up = weekdays(700, (i) => 50 * Math.exp(0.004 * i + wobble(i)));
  const turn = 600, day = up.dates[turn];
  const crash: DailyCloses = { dates: up.dates, closes: up.closes.map((c, i) => (i > turn ? c * Math.exp(-0.03 * (i - turn)) : c)) };
  for (const [tf, chart] of [["daily", "weekly"], ["hourly", "daily"], ["hourly", "weekly"], ["weekly", "weekly"]] as const) {
    assert.equal(trendReader(() => up)("PLD", day, tf, chart), "up", `${tf} ${chart}`);
    assert.equal(trendReader(() => crash)("PLD", day, tf, chart), "up", `${tf} ${chart} with a crash the day after`);
  }
  assert.equal(trendReader(() => crash)("PLD", up.dates[turn + 60], "hourly", "daily"), "down");
});

test("an hourly alert doesn't know its own day's close, a daily one does", () => {
  const n = 300, flat = weekdays(n, (i) => 50 * Math.exp(wobble(i)));
  // One day big enough to turn the daily chart by itself.
  const jump: DailyCloses = { dates: flat.dates, closes: flat.closes.map((c, i) => (i === n - 1 ? c * 1.6 : c)) };
  const last = flat.dates[n - 1], read = trendReader(() => jump);
  assert.notEqual(read("PLD", last, "hourly", "daily"), "up");
  assert.equal(read("PLD", last, "daily", "daily"), "up");
});

test("a week counts once it's over, and a pair is its ratio", () => {
  const n = 700, flat = weekdays(n, (i) => 50 * Math.exp(wobble(i)));
  // Nothing happens until one Wednesday near the end.
  const at = flat.dates.findIndex((d, i) => i > n - 30 && new Date(`${d}T00:00:00Z`).getUTCDay() === 3);
  const leap: DailyCloses = { dates: flat.dates, closes: flat.closes.map((c, i) => (i >= at ? c * 2 : c)) };
  const read = trendReader(() => leap);
  assert.notEqual(read("PLD", flat.dates[at], "daily", "weekly"), "up", "the week is still open");
  assert.equal(read("PLD", flat.dates[at + 2], "daily", "weekly"), "up", "Friday's close ends it");
  assert.notEqual(read("PLD", flat.dates[at + 2], "hourly", "weekly"), "up", "not yet for an hourly alert on that Friday");
  assert.equal(read("PLD", flat.dates[at + 3], "hourly", "weekly"), "up", "known on Monday");

  const rise = weekdays(n, (i) => 50 * Math.exp(0.004 * i + wobble(i))), steady = weekdays(n, () => 20);
  const pair = trendReader((t) => (t === "PLD" ? rise : t === "BXP" ? steady : null)), end = rise.dates[n - 1];
  assert.equal(pair("PLD/BXP", end, "daily", "weekly"), "up");
  assert.equal(pair("BXP/PLD", end, "daily", "weekly"), "down");
  assert.equal(pair("PLD/XXX", end, "daily", "weekly"), null);
  assert.equal(pair("PLD", "2023-01-02", "daily", "weekly"), null, "before any price");
  assert.equal(pair("PLD", "2030-01-02", "daily", "weekly"), null, "prices stopped long before");
});

test("a signal's split adds up to the signal", () => {
  const book = {
    signals: [{ id: "daily|rsi(14)[-1] < 30", timeframe: "daily", condition: "rsi(14)[-1] < 30", label: "1D RSI(14) under 30", family: "RSI", read: "up", defaultRead: "up", retired: false, alerts: 1, names: 1, sampleAlertId: "", replayProblem: "" }],
    horizons: HORIZONS, live: [row("2026-03-02"), row("2026-03-11"), row("2026-03-20"), row("2026-04-01")], replay: [], stocks: new Map(), pricesTo: "2026-06-01", computedAtMs: 0, replayReady: true,
  } as Parameters<typeof signalDetail>[0];
  const trend: TrendOf = (_s, day) => (day < "2026-03-05" ? "up" : day < "2026-03-25" ? "down" : null);
  const d = signalDetail(book, { source: "live", windowDays: null, names: "all" }, "daily|rsi(14)[-1] < 30", 10, trend);
  assert.equal(d.byTrend.length, 1);
  assert.equal(d.byTrend[0].chart, "weekly");
  assert.deepEqual(d.byTrend[0].rows.map((r) => [r.trend, r.fires]), [["up", 1], ["flat", 0], ["down", 2]]);
  assert.equal(d.byTrend[0].unknown, 1);
  assert.equal(d.byTrend[0].rows[0].verdict, "early");
});
