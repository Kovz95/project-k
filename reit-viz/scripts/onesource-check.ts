// verify-prod what=onesource (docs/one-price-source-plan.md §3.4, step 8 part 4): one price source, one set of numbers.
// For a fixed sample of names it reads each timeframe two ways and compares them:
//   - Charts' bars, as Charts loads them: a name's daily bars from /api/chart-bars (its own bars over its whole
//     history, client/src/lib/chartBars.ts; a workbook name's at the workbook's scale). Where that route isn't
//     deployed, or a workbook name is held on the workbook's prices, as Charts loaded them before: the hub's
//     (/api/yahoo-prices) or the ticker file's (/api/ticker), placed on the date axis (/api/dates) as getOhlcData
//     places them (a day off the axis is dropped). The weeks and months are built from those dailies by the one
//     period rule (shared/periodBars.ts), the hours read from /api/intraday;
//   - the alert price database's, as an alert reads them: PriceService.GetIndicatorSeries over every bar it holds
//     (scanner-actions.getIndicatorSeries, full history), the call the Scanner's chart view makes.
// Bars: every bar both hold over the span they share must have the same open, high, low and close (the workbook's
// units for a workbook name). Indicators: for every `same` entry of the indicator list (one expression each, from the
// parity fixture), Charts' value on the alert's last bar (the engine on Charts' bars, as Charts draws a `same` entry)
// must equal what the alert reads there (the condition's reading), to the printed decimal: within a unit of the second
// decimal, the fourth under 1. Volumes are compared apart (the OHLC check leaves them out). A difference is put down
// by the engine on the database's bars over Charts' own span (from Charts' first bar):
//   - the bars: that agrees with the alert, not with Charts (Charts' bars differ, its volume above all);
//   - the start: that agrees with Charts, not with the alert (Charts' series starts later than what the alert reads;
//     the list's `start` class is printed beside each entry);
//   - both: it agrees with neither;
//   - unexplained: no reading there, or it agrees with both.
// It signs in, picks the names itself and never prints one (the repo is public): counts, timeframes and the list's
// entry ids only. Saved state (/api/kv, /api/workspaces) must not move. Exits 1 on any difference.
//   node scripts/build-engine.mjs
//   VIZ_PASSWORD=… npx tsx --tsconfig tsconfig.json scripts/onesource-check.ts [base] [--names 6] [--workbook 3] [--hourly 4]
import fs from "node:fs";
import path from "node:path";
import { engineReadyNode } from "../server/engine";
import { engineDays, engineSeries, type EngineBars } from "@/lib/engine/index";
import { CASES } from "./indicator-parity-fixture";
import { periodBars, type PeriodFreq } from "@shared/periodBars";
import { fromWire } from "@shared/stockAlertsWire";

const args = process.argv.slice(2);
const BASE = (args.find((a) => /^https?:/.test(a)) ?? process.env.VIZ ?? "https://45-63-20-126.sslip.io").replace(/\/$/, "");
const num = (flag: string, d: number) => (args.includes(flag) ? Number(args[args.indexOf(flag) + 1]) || d : d);
const N_GU = num("--names", 6);
const N_WB = num("--workbook", 3);
const N_HOURLY = num("--hourly", 4);
/** Conditions per GetIndicatorSeries call. */
const BATCH = 40;
/** The most bars GetIndicatorSeries returns (price_service maxIndicatorBars). */
const MAX_BARS = 5000;

type Tf = "daily" | "weekly" | "monthly" | "hourly";
const TF_ENUM: Record<Tf, number> = { hourly: 1, daily: 2, weekly: 3, monthly: 4 };

const headers: Record<string, string> = { "content-type": "application/json" };

async function signIn(): Promise<void> {
  const st = await fetch(`${BASE}/api/auth/status`).then((r) => (r.ok ? r.json() : null), () => null);
  if (!st?.enabled) return;
  if (!process.env.VIZ_PASSWORD) throw new Error(`${BASE} has the login on: set VIZ_PASSWORD`);
  const r = await fetch(`${BASE}/login`, {
    method: "POST",
    headers: { ...headers, accept: "application/json" },
    body: JSON.stringify({ password: process.env.VIZ_PASSWORD }),
  });
  const c = (r.headers.getSetCookie?.() ?? []).map((x) => x.split(";")[0]).find((x) => x.startsWith("viz_session="));
  if (!r.ok || !c) throw new Error(`sign-in failed: HTTP ${r.status}`);
  headers.cookie = c;
}

async function getJson(p: string): Promise<any> {
  const r = await fetch(`${BASE}${p}`, { headers });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

async function action(module: string, fn: string, arg: unknown): Promise<any> {
  const r = await fetch(`${BASE}/api/sa/${module}/${fn}`, { method: "POST", headers, body: JSON.stringify({ args: [arg] }) });
  const text = await r.text();
  const j = JSON.parse(text.trim() || "null");
  if (!r.ok || j?.error) throw new Error(`HTTP ${r.status}`);
  return fromWire(j?.result);
}

async function snapshot(): Promise<Record<string, string[]>> {
  const out: Record<string, string[]> = {};
  for (const p of ["/api/kv", "/api/workspaces"]) {
    try {
      const j = await getJson(p);
      const rows: any[] = Array.isArray(j) ? j : Array.isArray(j?.items) ? j.items : Object.entries(j ?? {}).map(([key, v]) => ({ key, ...(typeof v === "object" && v ? v : {}) }));
      out[p] = rows.map((x) => `${x.key ?? x.id ?? x.name}@${x.updatedAt ?? x.updated_at ?? ""}`).sort();
    } catch (e: any) {
      out[p] = [`unreadable: ${e?.message}`];
    }
  }
  return out;
}

/** A fixed sample: the names in order, every k-th. */
function sample<T>(all: T[], key: (t: T) => string, n: number): T[] {
  const sorted = [...all].sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
  const step = Math.max(1, Math.floor(sorted.length / Math.max(1, n)));
  return sorted.filter((_, i) => i % step === 0).slice(0, n);
}

/** Bars keyed by a time: a date (daily), a period's stamp (weekly: its Friday; monthly: its last day), or an hour's
 *  epoch seconds as text. */
interface Bars {
  keys: string[];
  open: number[];
  high: number[];
  low: number[];
  close: number[];
  volume: number[];
}
const empty = (): Bars => ({ keys: [], open: [], high: [], low: [], close: [], volume: [] });
// Each bar's day goes with daily, weekly and monthly bars, as the Alert indicator store sends it (a function that reads
// the dates, such as Major Levels' bar size, refuses bars without them); an hour's key isn't a day, so hours send none.
const engineBars = (b: Bars, from = 0, to = b.keys.length): EngineBars => ({
  open: b.open.slice(from, to),
  high: b.high.slice(from, to),
  low: b.low.slice(from, to),
  close: b.close.slice(from, to),
  volume: b.volume.slice(from, to),
  day: engineDays(b.keys.slice(from, to)),
});

function dailyOf(d: { dates: string[]; opens?: number[]; highs?: number[]; lows?: number[]; closes: number[]; volumes?: number[] }, factor = 1): Bars {
  const out = empty();
  d.dates.forEach((date, i) => {
    const c = d.closes[i];
    if (typeof c !== "number" || !Number.isFinite(c)) return;
    const o = d.opens?.[i], h = d.highs?.[i], l = d.lows?.[i], v = d.volumes?.[i];
    out.keys.push(date);
    out.open.push((Number.isFinite(o) ? (o as number) : c) / factor);
    out.high.push((Number.isFinite(h) ? (h as number) : c) / factor);
    out.low.push((Number.isFinite(l) ? (l as number) : c) / factor);
    out.close.push(c / factor);
    out.volume.push(Number.isFinite(v) ? (v as number) : 0);
  });
  return out;
}

function periodsOf(d: Bars, freq: PeriodFreq): Bars {
  const out = empty();
  for (const p of periodBars({ dates: d.keys, opens: d.open, highs: d.high, lows: d.low, closes: d.close, volumes: d.volume }, freq)) {
    out.keys.push(p.end);
    out.open.push(p.open);
    out.high.push(p.high);
    out.low.push(p.low);
    out.close.push(p.close);
    out.volume.push(p.volume ?? 0);
  }
  return out;
}

const expandRLE = (arr: unknown[]): unknown[] =>
  arr.some((v) => typeof v === "string")
    ? arr.flatMap((v) => (typeof v === "string" && v.startsWith("~") ? Array.from({ length: parseInt(v.slice(1), 10) }, () => null) : [v]))
    : arr;

/** Bars on the date axis only, as getOhlcData (client/src/lib/dataService.ts) draws them. */
function onAxis(b: Bars, axis: Set<string>): Bars {
  const out = empty();
  b.keys.forEach((k, i) => {
    if (!axis.has(k)) return;
    out.keys.push(k);
    out.open.push(b.open[i]);
    out.high.push(b.high[i]);
    out.low.push(b.low[i]);
    out.close.push(b.close[i]);
    out.volume.push(b.volume[i]);
  });
  return out;
}

/** Charts' daily bars of a name, in the store's units (÷ a workbook name's factor): /api/chart-bars where it answers
 *  (`own`: drawn as they are), else the workbook's ticker file or the hub (to be put on the date axis). */
async function chartsDaily(t: { ticker: string; workbook: boolean; factor: number }): Promise<{ bars: Bars; own: boolean } | null> {
  const own = await getJson(`/api/chart-bars/${encodeURIComponent(t.ticker)}`).catch(() => null);
  if (Array.isArray(own?.dates) && own.dates.length) return { bars: dailyOf(own, t.workbook ? t.factor : 1), own: true };
  const before = await axisDaily(t);
  return before && { bars: before, own: false };
}

/** Charts' daily bars before step 8 part 4: the workbook's ticker file (÷ factor), else the hub; put on the axis after. */
async function axisDaily(t: { ticker: string; workbook: boolean; factor: number }): Promise<Bars | null> {
  if (t.workbook) {
    const ms = ["close", "open", "high", "low", "Close", "Open", "High", "Low", "volume", "Volume", "Volume (shares)"];
    const d = await getJson(`/api/ticker/${encodeURIComponent(t.ticker)}?${ms.map((m) => "m=" + encodeURIComponent(m)).join("&")}`).catch(() => null);
    if (!Array.isArray(d?.dates) || !d.metrics) return null;
    const m = d.metrics as Record<string, unknown[]>;
    const col = (...names: string[]) => expandRLE(names.map((n) => m[n]).find(Array.isArray) ?? []) as number[];
    return dailyOf({ dates: d.dates, closes: col("close", "Close"), opens: col("open", "Open"), highs: col("high", "High"), lows: col("low", "Low"), volumes: col("volume", "Volume", "Volume (shares)") }, t.factor);
  }
  const d = await getJson(`/api/yahoo-prices/${encodeURIComponent(t.ticker)}`).catch(() => null);
  return Array.isArray(d?.dates) && d.dates.length ? dailyOf(d) : null;
}

/** Charts' hourly bars: /api/intraday as ChartArea asks for it (closed candles; the forming one comes apart). */
async function chartsHourly(ticker: string): Promise<Bars | null> {
  const d = await getJson(`/api/intraday/${encodeURIComponent(ticker)}?interval=60m`).catch(() => null);
  if (!Array.isArray(d?.timestamps) || !d.timestamps.length) return null;
  const out = empty();
  d.timestamps.forEach((ts: number, i: number) => {
    const c = d.closes?.[i];
    if (!Number.isFinite(c)) return;
    out.keys.push(String(ts));
    out.open.push(Number.isFinite(d.opens?.[i]) ? d.opens[i] : c);
    out.high.push(Number.isFinite(d.highs?.[i]) ? d.highs[i] : c);
    out.low.push(Number.isFinite(d.lows?.[i]) ? d.lows[i] : c);
    out.close.push(c);
    out.volume.push(Number.isFinite(d.volumes?.[i]) ? d.volumes[i] : 0);
  });
  return out;
}

const keyOfTime = (iso: string, tf: Tf): string => (tf === "hourly" ? String(Math.round(Date.parse(iso) / 1000)) : iso.slice(0, 10));

/** The database's bars of a name on a timeframe, the newest MAX_BARS, as GetIndicatorSeries reads them. */
async function storeBars(symbol: string, tf: Tf): Promise<Bars | null> {
  const r = await action("scanner-actions", "getIndicatorSeries", { ticker: symbol, timeframe: TF_ENUM[tf], conditions: ["close > 0"], maxBars: MAX_BARS, fullHistory: true });
  if (!Array.isArray(r?.bars) || !r.bars.length) return null;
  const out = empty();
  for (const b of r.bars) {
    if (!b.time) continue;
    out.keys.push(keyOfTime(b.time, tf));
    out.open.push(b.open);
    out.high.push(b.high);
    out.low.push(b.low);
    out.close.push(b.close);
    out.volume.push(b.volume);
  }
  return out;
}

/** What an alert reads on the last bar for each expression, through the conditions' readings. */
async function alertReadings(symbol: string, tf: Tf, expressions: string[]): Promise<{ last: string | null; values: Map<string, number | null> }> {
  const values = new Map<string, number | null>();
  let last: string | null = null;
  for (let i = 0; i < expressions.length; i += BATCH) {
    const part = expressions.slice(i, i + BATCH);
    const r = await action("scanner-actions", "getIndicatorSeries", { ticker: symbol, timeframe: TF_ENUM[tf], conditions: part.map((e) => `${e} > -999999999`), maxBars: 1, fullHistory: true });
    const t = r?.bars?.at(-1)?.time;
    if (t) last = keyOfTime(t, tf);
    const conds: any[] = Array.isArray(r?.conditions) ? r.conditions : [];
    part.forEach((e) => {
      const c = conds.find((x) => x.condition === `${e} > -999999999`);
      const reading = (c?.readings ?? []).find((x: any) => !/^-?\d+(\.\d+)?$/.test(String(x.operand).trim()));
      const v = reading?.values?.at(-1);
      // price_service's lastReading (scan.go) gives no reading for a series that is zero on every bar, which it takes
      // for go-talib's warm-up. A condition `> -999999999` that passes had a finite value, so with no reading the
      // series was all zeros and its value is 0 (pivot_sr with no signal in its last 20 bars).
      const passed = Array.isArray(c?.passes) && c.passes.at(-1) === true;
      values.set(e, typeof v === "number" && Number.isFinite(v) ? v : passed ? 0 : null);
    });
  }
  return { last, values };
}

/** Within a unit of the printed decimal: the second, the fourth under 1. */
const agrees = (a: number, b: number): boolean => Math.abs(a - b) <= (Math.abs(b) >= 1 ? 0.01 : 1e-4) + 1e-12 * Math.abs(b);
const close6 = (a: number, b: number): boolean => Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(b));

type Reason = "bars" | "start" | "both" | "unexplained";
const REASONS: Reason[] = ["bars", "start", "both", "unexplained"];
const noReasons = (): Record<Reason, number> => ({ bars: 0, start: 0, both: 0, unexplained: 0 });
interface TfTally {
  names: number;
  noBars: number;
  barsShared: number;
  barsDiffer: number;
  volumeDiffer: number;
  chartsOnly: number;
  storeOnly: number;
  chartsStartsLater: number;
  behind: number;
  agree: number;
  neither: number;
  oneSide: number;
  differ: Record<Reason, number>;
  entries: Map<string, Record<Reason, number>>;
  /** Entries only one side reads: [Charts only, the alert only]. */
  oneSided: Map<string, [number, number]>;
}
const tally = (): TfTally => ({ names: 0, noBars: 0, barsShared: 0, barsDiffer: 0, volumeDiffer: 0, chartsOnly: 0, storeOnly: 0, chartsStartsLater: 0, behind: 0, agree: 0, neither: 0, oneSide: 0, differ: noReasons(), entries: new Map(), oneSided: new Map() });

async function main(): Promise<void> {
  const t0 = Date.now();
  await engineReadyNode();
  await signIn();
  const before = await snapshot();

  // The indicator list's `same` entries, one expression each (the parity fixture's first), and each one's start class.
  const catalog: { entries: { id: string; status: string; start?: string }[] } = JSON.parse(
    fs.readFileSync(path.resolve(import.meta.dirname, "../shared/indicatorCatalog.json"), "utf8"),
  );
  const entryOf = new Map(catalog.entries.map((e) => [e.id, e]));
  const exprs: { id: string; expression: string; start: string }[] = [];
  for (const c of CASES) {
    const e = entryOf.get(c.id);
    if (e?.status === "same" && !exprs.some((x) => x.id === c.id)) exprs.push({ id: c.id, expression: c.expression, start: e.start ?? "?" });
  }

  // The names: Global Universe listings off the workbook (the hub) and workbook names rebuilt on the store's bars.
  const wp = await getJson("/api/workbook-prices").catch(() => null);
  const wbNames: Record<string, { symbol: string | null; factor: number; use: string; rebuilt?: boolean }> = wp?.workbook?.names ?? {};
  const wbAll = Object.entries(wbNames);
  const rebuilt = wbAll.filter(([, c]) => c.use === "store" && c.symbol && c.factor === 1);
  const gu = await getJson("/api/global-universe/live").catch(() => null);
  const rows: any[] = (Array.isArray(gu) ? gu : gu?.records ?? []).filter(
    (r: any) => r?.ticker && r.alertSymbol && r.listed !== false && r.prices !== false && !(String(r.ticker).toUpperCase() in wbNames),
  );
  const names = [
    ...sample(rows, (r) => String(r.ticker), N_GU).map((r) => ({ ticker: String(r.ticker), symbol: String(r.alertSymbol), workbook: false, factor: 1 })),
    ...sample(rebuilt, ([t]) => t, N_WB).map(([t, c]) => ({ ticker: t, symbol: String(c.symbol), workbook: true, factor: c.factor })),
  ];
  console.log(
    `names: ${names.filter((n) => !n.workbook).length} Global Universe names off the workbook (of ${rows.length}), ` +
      `${names.filter((n) => n.workbook).length} workbook names rebuilt on the store's bars (of ${rebuilt.length} in the store's units; ` +
      `${wbAll.filter(([, c]) => c.use !== "store").length} held on the workbook's prices, not compared); ` +
      `${exprs.length} \`same\` entries of the indicator list, one expression each`,
  );

  const axisDates: string[] = await getJson("/api/dates");
  const axis = new Set(axisDates);
  console.log(`the date axis: ${axisDates.length} days, ${axisDates[0]} to ${axisDates.at(-1)}`);
  let offAxis = 0;
  const via = { own: 0, axis: 0 };
  const tallies: Record<Tf, TfTally> = { daily: tally(), weekly: tally(), monthly: tally(), hourly: tally() };
  let failedCalls = 0;

  for (const [k, n] of names.entries()) {
    const read = await chartsDaily(n).catch(() => null);
    if (read) via[read.own ? "own" : "axis"]++;
    const raw = read?.bars ?? null;
    const daily = raw && (read!.own ? raw : onAxis(raw, axis));
    if (raw && daily) offAxis += raw.keys.length - daily.keys.length;
    const frames: [Tf, Bars | null][] = [
      ["daily", daily],
      ["weekly", daily && periodsOf(daily, "weekly")],
      ["monthly", daily && periodsOf(daily, "monthly")],
    ];
    if (!n.workbook && k < N_HOURLY) frames.push(["hourly", await chartsHourly(n.ticker).catch(() => null)]);
    for (const [tf, charts] of frames) {
      const t = tallies[tf];
      t.names++;
      let store: Bars | null;
      try {
        store = await storeBars(n.symbol, tf);
      } catch {
        failedCalls++;
        store = null;
      }
      if (!charts?.keys.length || !store?.keys.length) {
        t.noBars++;
        continue;
      }
      // Bars over the span both hold. A period that begins before either side's first day is partial: left out.
      const at = new Map(store.keys.map((x, i) => [x, i]));
      const from = (tf === "weekly" || tf === "monthly" ? 1 : 0);
      const lo = charts.keys[from] > store.keys[0] ? charts.keys[from] : store.keys[0];
      const hi = charts.keys.at(-1)! < store.keys.at(-1)! ? charts.keys.at(-1)! : store.keys.at(-1)!;
      const chartsAt = new Map(charts.keys.map((x, i) => [x, i]));
      for (const [i, key] of charts.keys.entries()) {
        if (key < lo || key > hi) continue;
        const j = at.get(key);
        if (j === undefined) {
          t.chartsOnly++;
          continue;
        }
        t.barsShared++;
        if (!(close6(charts.open[i], store.open[j]) && close6(charts.high[i], store.high[j]) && close6(charts.low[i], store.low[j]) && close6(charts.close[i], store.close[j]))) t.barsDiffer++;
        if (!close6(charts.volume[i] || 0, store.volume[j] || 0)) t.volumeDiffer++;
      }
      for (const key of store.keys) if (key >= lo && key <= hi && !chartsAt.has(key)) t.storeOnly++;

      // Indicators on the alert's last bar.
      let read: Awaited<ReturnType<typeof alertReadings>>;
      try {
        read = await alertReadings(n.symbol, tf, exprs.map((x) => x.expression));
      } catch {
        failedCalls++;
        continue;
      }
      const ci = read.last === null ? undefined : chartsAt.get(read.last);
      if (ci === undefined) {
        t.behind++;
        continue;
      }
      // The database's bars over Charts' own span, to tell the bars from the start.
      const s0 = at.get(charts.keys[0]) ?? store.keys.findIndex((x) => x >= charts.keys[0]);
      const sLast = at.get(read.last!);
      if (store.keys[0] < charts.keys[0]) t.chartsStartsLater++;
      for (const x of exprs) {
        const want = read.values.get(x.expression) ?? null;
        let got: number | null = null;
        let span: number | null = null;
        try {
          const v = engineSeries(x.expression, engineBars(charts, 0, ci + 1)).at(-1);
          got = Number.isFinite(v) ? (v as number) : null;
          if (s0 >= 0 && sLast !== undefined) {
            const w = engineSeries(x.expression, engineBars(store, s0, sLast + 1)).at(-1);
            span = Number.isFinite(w) ? (w as number) : null;
          }
        } catch {
          /* no reading */
        }
        if (got === null && want === null) {
          t.neither++;
          continue;
        }
        if (got === null || want === null) {
          t.oneSide++;
          const o = t.oneSided.get(x.id) ?? [0, 0];
          o[got === null ? 1 : 0]++;
          t.oneSided.set(x.id, o);
          continue;
        }
        if (agrees(got, want)) {
          t.agree++;
          continue;
        }
        const withAlert = span !== null && agrees(span, want), withCharts = span !== null && agrees(span, got);
        const reason: Reason = span === null || (withAlert && withCharts) ? "unexplained" : withAlert ? "bars" : withCharts ? "start" : "both";
        t.differ[reason]++;
        const e = t.entries.get(x.id) ?? noReasons();
        e[reason]++;
        t.entries.set(x.id, e);
      }
    }
  }

  let bad = failedCalls > 0;
  console.log("\ntimeframe | names (no bars) | bars both hold over the shared span: compared, OHLC differ, volume differs | only Charts, only the database | Charts starts later | the copy behind the database | indicators: agree, differ (the bars; the start; both; unexplained), one side only, neither reads");
  for (const tf of ["daily", "weekly", "monthly", "hourly"] as Tf[]) {
    const t = tallies[tf];
    const differ = REASONS.reduce((a, r) => a + t.differ[r], 0);
    console.log(
      `${tf} | ${t.names} (${t.noBars}) | ${t.barsShared}, ${t.barsDiffer}, ${t.volumeDiffer} | ${t.chartsOnly}, ${t.storeOnly} | ${t.chartsStartsLater} | ${t.behind} | ` +
        `${t.agree}, ${differ} (${REASONS.map((r) => t.differ[r]).join("; ")}), ${t.oneSide}, ${t.neither}`,
    );
    if (t.barsDiffer || t.volumeDiffer || t.chartsOnly || t.storeOnly || differ || t.oneSide || t.noBars) bad = true;
  }
  for (const tf of ["daily", "weekly", "monthly", "hourly"] as Tf[]) {
    const list = [...tallies[tf].entries].sort(([a], [b]) => (a < b ? -1 : 1));
    if (!list.length) continue;
    console.log(`\n${tf}: the entries that differ (names: the bars; the start; both; unexplained), with the list's start class`);
    for (const [id, e] of list) console.log(`  ${id} [${entryOf.get(id)?.start ?? "?"}]: ${REASONS.map((r) => e[r]).join("; ")}`);
  }
  for (const tf of ["daily", "weekly", "monthly", "hourly"] as Tf[]) {
    const list = [...tallies[tf].oneSided].sort(([a], [b]) => (a < b ? -1 : 1));
    if (!list.length) continue;
    console.log(`\n${tf}: the entries one side reads (names: Charts only; the alert only)`);
    for (const [id, [c, a]] of list) console.log(`  ${id} [${entryOf.get(id)?.start ?? "?"}]: ${c}; ${a}`);
  }
  console.log(`\nCharts' daily bars read from /api/chart-bars (each name's own): ${via.own} names; from the date axis: ${via.axis}`);
  console.log(`Charts' daily bars off the date axis, so not drawn: ${offAxis} (in the sample's names)`);
  if (failedCalls) console.log(`\n${failedCalls} calls failed`);
  const after = await snapshot();
  const same = JSON.stringify(before) === JSON.stringify(after);
  console.log(`\nsaved state (/api/kv, /api/workspaces) ${same ? "unchanged" : "CHANGED"}`);
  if (!same) bad = true;
  console.log(bad ? "\nONE SOURCE: FAIL" : "\nONE SOURCE: every bar and every `same` entry agree");
  console.log(`(${((Date.now() - t0) / 1000).toFixed(0)} s)`);
  process.exitCode = bad ? 1 : 0;
}

main().catch((e) => {
  console.error(String(e?.message ?? e));
  process.exitCode = 2;
});
