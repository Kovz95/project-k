// Yahoo's stand-in bars (server/yahooStandIns.ts): for a session it has no data for, Yahoo's daily history can hold a
// copy of the close before, with no volume. Santiago's has one for nearly every session from 2026-07-20 to 2026-10-09
// and often for the newest sessions, so Charts drew Chilean names flat and the Price sources report saw Chile's newest
// day differ on 96% of names (docs/indicator-gaps-plan.md step 2). The store fills each from the alert price
// database's real bar for that day, when the two sources agree on the real days around it.
// Run: npx tsx --test scripts/yahoo-stand-ins.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import type { PriceBars } from "../server/priceSources";
import type { YahooPriceData } from "../server/yahooPrices";

// The store lives under the working folder: give it a scratch one before the module reads it.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "yahoo-standins-"));
process.chdir(tmp);
const S = await import("../server/yahooStandIns");
const Y = await import("../server/yahooPrices");
const CACHE = path.join(tmp, "data", "yahoo-cache");

function weekdays(from: string, to: string): string[] {
  const out: string[] = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += 86_400_000) {
    const w = new Date(t).getUTCDay();
    if (w !== 0 && w !== 6) out.push(new Date(t).toISOString().slice(0, 10));
  }
  return out;
}
const DAYS = weekdays("2026-09-01", "2026-12-16");
/** The real close of day i: never the same two days running. */
const px = (i: number) => Math.round((100 + i * 0.5 + (i % 3) * 0.25) * 100) / 100;
const OUTAGE = new Set(["2026-10-05", "2026-10-06", "2026-10-07", "2026-10-08", "2026-10-09"]);
const NEWEST = new Set(["2026-12-14", "2026-12-15"]);

/** Yahoo's history: a stand-in (the close before, no volume) on `standIns`, real bars elsewhere. */
function yahooFile(standIns: Set<string>, adj = 0.9): YahooPriceData {
  const d: YahooPriceData = { ticker: "TEST-CL", dates: [], opens: [], highs: [], lows: [], closes: [], adjCloses: [], volumes: [], fetchedAt: "" };
  let last = 0;
  DAYS.forEach((day, i) => {
    const c = standIns.has(day) && last ? last : px(i);
    const real = !(standIns.has(day) && last);
    d.dates.push(day); d.opens.push(real ? c - 0.1 : c); d.highs.push(real ? c + 0.4 : c); d.lows.push(real ? c - 0.4 : c);
    d.closes.push(c); d.adjCloses.push(c * adj); d.volumes.push(real ? 1000 : 0);
    if (real) last = c;
  });
  return d;
}
/** The alert database: every day's real bar, closes `scale` × Yahoo's. */
function alertBars(from: string, opts: { scale?: number; missing?: Set<string>; noVolume?: Set<string> } = {}): PriceBars {
  const b: Required<PriceBars> = { dates: [], closes: [], opens: [], highs: [], lows: [], volumes: [] };
  DAYS.forEach((day, i) => {
    if (day < from || opts.missing?.has(day)) return;
    const c = px(i) * (opts.scale ?? 1);
    b.dates.push(day); b.closes.push(c); b.opens.push(c - 0.2); b.highs.push(c + 0.5); b.lows.push(c - 0.5);
    b.volumes.push(opts.noVolume?.has(day) ? 0 : 500);
  });
  return b;
}
function source(opts: Parameters<typeof alertBars>[1] = {}) {
  const asked: { ticker: string; from: string }[] = [];
  const fn: import("../server/yahooStandIns").StandInSource = async (ticker, from) => { asked.push({ ticker, from }); return alertBars(from, opts); };
  return { fn, asked };
}
const idx = (day: string) => DAYS.indexOf(day);

test("a stand-in is a day with no volume and one price", () => {
  const y = yahooFile(OUTAGE);
  assert.equal(S.isStandIn(y, idx("2026-10-05")), true);
  assert.equal(S.isStandIn(y, idx("2026-10-02")), false, "a real bar");
  const one = { opens: [5], highs: [5], lows: [5], closes: [5], volumes: [null as unknown as number] };
  assert.equal(S.isStandIn(one, 0), true, "no volume at all counts as none");
  assert.equal(S.isStandIn({ ...one, volumes: [10] }, 0), false, "it traded");
  assert.equal(S.isStandIn({ ...one, volumes: [0], highs: [5.5] }, 0), false, "a range: Yahoo had prices for the day");
});

test("stand-ins take the alert database's bar where the sources agree", async () => {
  const src = source();
  const r = await S.fillStandIns(yahooFile(new Set([...OUTAGE, ...NEWEST])), null, src.fn);
  assert.equal(r.filled, 7);
  assert.equal(r.refused, 0);
  assert.equal(src.asked.length, 1, "one read for the whole file");
  assert.equal(src.asked[0].ticker, "TEST-CL");
  assert.equal(src.asked[0].from, "2026-09-05", "30 days before the first stand-in");
  assert.deepEqual(r.data.fromAlerts, ["2026-10-05", "2026-10-06", "2026-10-07", "2026-10-08", "2026-10-09", "2026-12-14", "2026-12-15"]);
  assert.equal(r.data.standInsCheckedThrough, "2026-12-16");
  DAYS.forEach((d, i) => assert.ok(Math.abs(r.data.closes[i] - px(i)) < 1e-9, `${d}: the real close`));
  const i = idx("2026-10-07");
  assert.equal(r.data.volumes[i], 500, "the alert database's volume");
  assert.ok(Math.abs(r.data.highs[i] - (px(i) + 0.5)) < 1e-9 && Math.abs(r.data.lows[i] - (px(i) - 0.5)) < 1e-9, "and its range");
  assert.ok(Math.abs(r.data.adjCloses[i] - px(i) * 0.9) < 1e-9, "Yahoo's adjustment of that day");
  assert.equal(r.data.volumes[idx("2026-10-02")], 1000, "a real Yahoo bar stays Yahoo's");
});

test("a stand-in stays when the sources disagree around it, or the alert database has no real bar", async () => {
  const off = await S.fillStandIns(yahooFile(OUTAGE), null, source({ scale: 1.02 }).fn);
  assert.equal(off.filled, 0);
  assert.equal(off.refused, 1, "2% apart on the real days around it: another listing or units");
  assert.equal(off.data.fromAlerts, undefined);
  assert.equal(off.data.standInsCheckedThrough, "2026-12-16", "asked, so not asked again");

  const close = await S.fillStandIns(yahooFile(OUTAGE), null, source({ scale: 1.003 }).fn);
  assert.equal(close.filled, 5, "0.3% apart (another closing price, as in Mexico) still counts as the same prices");

  const gaps = await S.fillStandIns(yahooFile(OUTAGE), null, source({ missing: new Set(["2026-10-06"]), noVolume: new Set(["2026-10-07"]) }).fn);
  assert.equal(gaps.filled, 3);
  assert.deepEqual(gaps.data.fromAlerts, ["2026-10-05", "2026-10-08", "2026-10-09"], "no bar, and a bar with no volume, fill nothing");
});

test("nothing is filled or marked when the alert database can't be asked", async () => {
  const failing = async () => { throw new Error("down"); };
  const r = await S.fillStandIns(yahooFile(OUTAGE), null, failing);
  assert.equal(r.filled, 0);
  assert.equal(r.asked, true);
  assert.equal(r.error, "down");
  assert.equal(r.data.standInsCheckedThrough, undefined, "asked again on the next write");
  const none = await S.fillStandIns(yahooFile(OUTAGE), null, null);
  assert.equal(none.asked, false);
  assert.equal(none.data.standInsCheckedThrough, undefined);
  const clean = await S.fillStandIns(yahooFile(new Set()), null, failing);
  assert.equal(clean.asked, false, "a file without stand-ins never asks");
  assert.equal(clean.data.standInsCheckedThrough, "2026-12-16");
});

test("filled days are kept without asking, until Yahoo has the day itself", async () => {
  const first = await S.fillStandIns(yahooFile(new Set([...OUTAGE, ...NEWEST])), null, source().fn);
  const src = source();
  const again = await S.fillStandIns(yahooFile(new Set([...OUTAGE, ...NEWEST])), first.data, src.fn);
  assert.equal(src.asked.length, 0, "Yahoo's copies again: the file's own filled bars");
  assert.deepEqual(again.data.fromAlerts, first.data.fromAlerts);
  assert.deepEqual(again.data.closes, first.data.closes);

  // Yahoo now has the 15th: its own bar is taken and the mark goes.
  const fixed = await S.fillStandIns(yahooFile(new Set([...OUTAGE, "2026-12-14"])), first.data, src.fn);
  assert.equal(src.asked.length, 0);
  assert.equal(fixed.data.fromAlerts?.includes("2026-12-15"), false);
  assert.equal(fixed.data.volumes[idx("2026-12-15")], 1000);
  assert.equal(fixed.data.fromAlerts?.includes("2026-12-14"), true);
});

test("only recent stand-ins are asked about again, and none before the alert database starts", async () => {
  // A stand-in the alert database had nothing for (a closed day), checked through the 16th: not asked about again.
  const checked = { ...yahooFile(new Set()), standInsCheckedThrough: "2026-12-16" };
  const src = source();
  await S.fillStandIns(yahooFile(OUTAGE), checked, src.fn);
  assert.equal(src.asked.length, 0, "October is more than 30 days before the last check");
  await S.fillStandIns(yahooFile(NEWEST), checked, src.fn);
  assert.equal(src.asked.length, 1, "December's are asked about again");

  const old: YahooPriceData = { ticker: "OLD", dates: ["2021-02-25", "2021-02-26", "2021-03-01"], opens: [1, 1, 1.2], highs: [1, 1, 1.3], lows: [1, 1, 1.1], closes: [1, 1, 1.2], adjCloses: [1, 1, 1.2], volumes: [5, 0, 5], fetchedAt: "" };
  const s2 = source();
  const r = await S.fillStandIns(old, null, s2.fn);
  assert.equal(s2.asked.length, 0, "February 2021 is before the alert database's first day");
  assert.equal(r.data.standInsCheckedThrough, "2021-03-01");
});

// The store end to end: a Santiago listing downloaded from a stubbed Yahoo.
let yahooStandIns = new Set([...OUTAGE, ...NEWEST]);
let yahooCalls = 0;
function stubYahoo(): void {
  globalThis.fetch = (async (url: string | URL) => {
    const u = new URL(String(url));
    const from = Number(u.searchParams.get("period1") ?? 0);
    yahooCalls++;
    const f = yahooFile(yahooStandIns, 1);
    const keep = f.dates.map((d, i) => ({ d, i, t: Date.parse(`${d}T13:30:00Z`) / 1000 })).filter((x) => x.t >= from);
    const pick = <T,>(xs: T[]) => keep.map((x) => xs[x.i]);
    return new Response(JSON.stringify({
      chart: {
        error: null,
        result: [{
          meta: { currency: "CLP", exchangeTimezoneName: "America/Santiago", gmtoffset: -10800 },
          timestamp: keep.map((x) => x.t),
          indicators: { quote: [{ open: pick(f.opens), high: pick(f.highs), low: pick(f.lows), close: pick(f.closes), volume: pick(f.volumes) }], adjclose: [{ adjclose: pick(f.adjCloses) }] },
        }],
      },
    }), { status: 200 });
  }) as typeof fetch;
}
const stored = (ticker: string) => JSON.parse(fs.readFileSync(path.join(CACHE, `${ticker}.json`), "utf8")) as YahooPriceData;

test("the store fills stand-ins, and a tail refresh keeps them without going whole", async () => {
  stubYahoo();
  const src = source();
  Y.setStandInSource(src.fn);
  try {
    const before = Y.yahooFetchStats().standIns.filled;
    const data = await Y.fetchYahooPrices("TEST-CL", true, { full: true });
    assert.equal(Y.yahooFetchStats().standIns.filled, before + 7);
    assert.deepEqual(stored("TEST-CL").fromAlerts, data.fromAlerts);
    assert.equal(data.fromAlerts?.length, 7);
    DAYS.forEach((d, i) => assert.ok(Math.abs(data.closes[i] - px(i)) < 1e-9, `${d}: the real close`));

    // The next refresh: Yahoo's tail still holds the copies for the 14th and 15th.
    const s = Y.yahooFetchStats();
    yahooCalls = 0;
    const next = await Y.fetchYahooPrices("TEST-CL", true);
    assert.equal(yahooCalls, 1, "one tail request");
    assert.equal(Y.yahooFetchStats().tail, s.tail + 1);
    assert.equal(Y.yahooFetchStats().tailRejected, s.tailRejected, "the filled days don't read as revised history");
    assert.equal(src.asked.length, 1, "the filled bars were kept, not asked for again");
    assert.deepEqual(next.fromAlerts, data.fromAlerts);
    assert.deepEqual(next.closes, data.closes);

    // Yahoo fills in the 15th itself: its bar is taken.
    yahooStandIns = new Set([...OUTAGE, "2026-12-14"]);
    const fixed = await Y.fetchYahooPrices("TEST-CL", true);
    assert.equal(fixed.fromAlerts?.includes("2026-12-15"), false);
    assert.equal(fixed.volumes[idx("2026-12-15")], 1000);
  } finally {
    Y.setStandInSource(null);
    yahooStandIns = new Set([...OUTAGE, ...NEWEST]);
  }
});

test("with no source the store writes Yahoo's bars as they came", async () => {
  stubYahoo();
  Y.setStandInSource(null);
  const data = await Y.fetchYahooPrices("PLAIN-CL", true, { full: true });
  assert.equal(data.fromAlerts, undefined);
  assert.equal(data.volumes[idx("2026-10-05")], 0);
});
