// Step 6 of docs/one-price-source-plan.md (choice V1): a workbook name's prices are the store's, and its price-based
// valuations move with them. Pure, apart from the small files at the end; server/priceExtension.ts applies it.
//
// - The check: each name's workbook closes against the store's on every workbook day both have (the bad rows and
//   placeholder rows the extension already knows left out), with the same comparison as the Price sources report
//   (server/priceCompare/compare.ts). A name quoted in pence against pounds gets a fixed factor (×100), never a
//   drifting one. A name is held on the workbook's prices when it disagrees: a day over 1%, another scale, a step,
//   the store's bars ending, no store bars at all, or the latest Price sources report listing it. You decide a held
//   name in Data Management (`workbook-prices.json`); another scale, or the store's bars ending, can only be kept.
//   A step (a split or spin-off one side never adjusted) can move since 2026-12-24: the prices become the store's,
//   and its valuations move with the store's close brought to the workbook's level on each side of the step
//   (`level`), so the adjustment the workbook's per-share figures don't share doesn't move them.
// - The rebuild: on every workbook day the store has, open/high/low/close become the store's × the factor, and each
//   price-based value on that day moves with its close by the overlay's rule (shared/valuationRules.ts
//   rescaleWithClose): a P/x multiple × f, a yield ÷ f. So a multiple is the store's close ÷ the workbook's own
//   estimate (its close ÷ its multiple that day), which is choice V1. The price statistics (N-month change, 52-week
//   high and low, % off them) are computed again from the rebuilt bars, as the extension computes them on its new
//   days (server/priceTail.ts makePriceStat), where their look-back lies inside the axis; on the axis's first
//   year they move with the close as above. EV multiples, estimates and fundamentals stay the workbook's. A day the
//   store lacks keeps the workbook's bar.
// - Undoing it: every series the rebuild changed is kept as the workbook had it, with a hash of what was written
//   (`price-rebuild/<TICKER>.json` in the mode's folder). The strip puts a series back only where the file still
//   holds what was written, as the overlay does cell by cell, so an upload still sees the workbook as uploaded.
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { DAILY_VOLUME, PRICE_CHG_RE, PRICE_STATS } from "@shared/valuationRules";
import { compareBars, type DailyBars, type PriceFlag } from "./priceCompare/compare";
import { makePriceStat } from "./priceTail";
import { rleDecode, rleEncode, type RleArray } from "./realign";
import type { PriceBars } from "./priceSources";

export type Dense = (number | null)[];
/** Whose prices a workbook name is drawn on. */
export type WorkbookUse = "store" | "workbook";

export interface WorkbookCheck {
  /** The store's symbol (null: the copy doesn't hold the name). */
  symbol: string | null;
  /** The store's prices × this are the workbook's units: 100 (or 0.01) for pence against pounds, else 1. */
  factor: number;
  /** Workbook days compared, and those whose closes are over 1% apart. */
  shared: number;
  over1: number;
  worst?: { date: string; pct: number };
  /** Lasting disagreements: another scale, a step, the store's bars ending. */
  flags: PriceFlag[];
  /** The latest Price sources report lists the name (with the days after the workbook). */
  listed?: boolean;
  /** Your decision (Data Management). */
  decision?: WorkbookUse;
  /** A step's two levels, the workbook's close ÷ the store's × the factor over each side's shared days, and the
   *  first day of the second. The rebuild moves the name's valuations by the close's change at that level. */
  level?: StepLevel;
  /** What the rebuild does with the name. */
  use: WorkbookUse;
  /** Why it is held on the workbook's prices. */
  why?: string[];
}

export interface StepLevel { date: string; before: number; after: number }

const BIG = 0.01;
const round6 = (v: number) => Math.round(v * 1e6) / 1e6;

/** Whether a name's flags hold it for good: you can keep it, not move it to the store. Another scale (a steady ratio
 *  far from 1) is another listing or currency, unless a step explains it; the store's bars ending leaves days FMP
 *  doesn't have. A step alone can move (its levels keep the valuations). The panel (WorkbookPricesPanel.tsx) has a
 *  copy of this rule. */
export const lastingFlags = (flags: PriceFlag[]): boolean =>
  flags.some((f) => f.kind === "stops" && f.side === "alert") || (flags.some((f) => f.kind === "scale") && !flags.some((f) => f.kind === "step"));

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** The workbook's level against the store's on each side of a step: the median of each side's shared days, so a
 *  side years long isn't read from the ten days the step was found on. */
function stepLevel(wb: DailyBars, store: PriceBars, factor: number, date: string): StepLevel | null {
  const at = new Map<string, number>();
  for (let i = 0; i < store.dates.length; i++) if (store.closes[i] > 0) at.set(store.dates[i], store.closes[i] * factor);
  const lo: number[] = [], hi: number[] = [];
  for (let i = 0; i < wb.dates.length; i++) {
    const s = at.get(wb.dates[i]);
    if (s !== undefined) (wb.dates[i] < date ? lo : hi).push(Math.log(wb.closes[i] / s));
  }
  if (!lo.length || !hi.length) return null;
  const lvl = (xs: number[]) => Number(Math.exp(median(xs)).toPrecision(10));
  return { date, before: lvl(lo), after: lvl(hi) };
}

function flagText(f: PriceFlag): string {
  switch (f.kind) {
    case "scale": return `another scale (workbook ÷ store ${f.ratio.toPrecision(3)}): another listing or currency`;
    case "step": return `the ratio steps from ${f.before.toPrecision(4)} to ${f.after.toPrecision(4)} on ${f.date}${f.split ? ` (a ${f.split} split one side didn't adjust)` : ""}`;
    case "stops": return `the store's bars end on ${f.last}`;
    case "units": return `units (${f.ratio.toPrecision(3)})`;
  }
}

const scaled = (b: PriceBars, k: number): DailyBars => {
  const keep: number[] = [];
  for (let i = 0; i < b.dates.length; i++) if (b.closes[i] > 0) keep.push(i);
  const at = (a: number[] | undefined, i: number) => (a && a[i] > 0 ? a[i] * k : null);
  return { dates: keep.map((i) => b.dates[i]), closes: keep.map((i) => b.closes[i] * k), highs: keep.map((i) => at(b.highs, i)), lows: keep.map((i) => at(b.lows, i)) };
};

export interface CheckInput {
  ticker: string;
  symbol: string | null;
  /** The workbook's days and the name's own closes (highs and lows when it has them), on those days. */
  dates: string[];
  close: Dense;
  high?: Dense;
  low?: Dense;
  /** Workbook rows to leave out: the bad rows and this name's placeholder rows. */
  skip?: (i: number) => boolean;
  store: PriceBars | null;
  listed?: boolean;
  decision?: WorkbookUse;
}

/** Whether a workbook name's prices can be the store's, and at what factor. */
export function checkWorkbookName(p: CheckInput): WorkbookCheck {
  const base = { symbol: p.symbol, factor: 1, shared: 0, over1: 0, flags: [] as PriceFlag[], ...(p.listed ? { listed: true } : {}), ...(p.decision ? { decision: p.decision } : {}) };
  if (!p.symbol || !p.store || !p.store.dates.length) return { ...base, use: "workbook", why: ["the copy of the store doesn't hold it"] };
  const wb: DailyBars = { dates: [], closes: [], highs: [], lows: [] };
  for (let i = 0; i < p.dates.length; i++) {
    const c = p.close[i];
    if (c == null || !(c > 0) || p.skip?.(i)) continue;
    wb.dates.push(p.dates[i]);
    wb.closes.push(c);
    wb.highs!.push(p.high?.[i] ?? null);
    wb.lows!.push(p.low?.[i] ?? null);
  }
  const axis = new Set(p.dates);
  const ids = { ticker: p.ticker, symbol: p.symbol, charts: "workbook" as const };
  let row = compareBars(ids, wb, scaled(p.store, 1), axis);
  const units = row.flags.find((f) => f.kind === "units");
  const factor = units ? (units.ratio > 1 ? 100 : 0.01) : 1;
  if (factor !== 1) row = compareBars(ids, wb, scaled(p.store, factor), axis);
  // The workbook ends weeks before the store does: that is every name, not a disagreement.
  const flags = row.flags.filter((f) => f.kind !== "units" && !(f.kind === "stops" && f.side === "charts"));
  const out: WorkbookCheck = {
    ...base, factor, shared: row.shared, over1: row.over1, flags,
    ...(row.worst ? { worst: { date: row.worst.date, pct: Math.round(row.worst.pct * 100) / 100 } } : {}),
    use: "store",
  };
  const why: string[] = flags.map(flagText);
  if (!row.shared) why.push("no workbook day the store also has");
  if (row.over1 > 0) why.push(`${row.over1} day${row.over1 === 1 ? "" : "s"} over 1% apart${row.worst ? ` (the most ${row.worst.pct > 0 ? "+" : ""}${row.worst.pct.toFixed(1)}% on ${row.worst.date})` : ""}`);
  if (p.listed) why.push("the Price sources report lists it");
  const step = flags.find((f): f is Extract<PriceFlag, { kind: "step" }> => f.kind === "step");
  if (step) out.level = stepLevel(wb, p.store, factor, step.date) ?? { date: step.date, before: step.before, after: step.after };
  const lasting = lastingFlags(flags) || !row.shared;
  if (p.decision === "workbook") out.use = "workbook";
  else if (p.decision === "store") out.use = lasting ? "workbook" : "store";
  else out.use = why.length ? "workbook" : "store";
  if (why.length) out.why = why;
  return out;
}

export interface RebuildResult {
  /** Series the rebuild changed. */
  changed: Set<string>;
  /** Workbook days set to the store's bar, and days with a workbook close the store lacks (kept). */
  days: number;
  kept: number;
}

/**
 * The store's bars over a workbook name's days, in place. `metrics` are dense arrays on `dates`; `rescale(m, v, f)`
 * gives a price-based value once its close moves by the factor f (undefined = not price-based: left alone). With a
 * step's `level`, that factor is the close's change at the workbook's level on the day's side of the step (the store's
 * close × the level ÷ the workbook's), so an adjustment only one side made doesn't move a multiple or a yield.
 */
export function rebuildOnStore(
  metrics: Record<string, Dense>, dates: string[], store: PriceBars, factor: number,
  rescale: (m: string, v: number, f: number) => number | undefined, level?: StepLevel,
): RebuildResult {
  const res: RebuildResult = { changed: new Set(), days: 0, kept: 0 };
  const close = metrics.close;
  if (!close) return res;
  const at = new Map<string, number>();
  for (let i = 0; i < store.dates.length; i++) if (store.closes[i] > 0) at.set(store.dates[i], i);
  const set = (m: string, i: number, v: number | null) => {
    const a = metrics[m];
    if (!a || a[i] === v) return;
    a[i] = v;
    res.changed.add(m);
  };
  const isStat = (m: string) => PRICE_CHG_RE.test(m) || PRICE_STATS.has(m);
  const others = Object.keys(metrics).filter((m) => m !== "close" && m !== "open" && m !== "high" && m !== "low" && !DAILY_VOLUME.has(m));
  const factors: number[] = new Array(close.length).fill(1);
  const orig = close.slice();
  for (let i = 0; i < dates.length && i < close.length; i++) {
    const c = close[i];
    if (c == null || !(c > 0)) continue;
    const si = at.get(dates[i]);
    if (si === undefined) { res.kept++; continue; }
    res.days++;
    const now = round6(store.closes[si] * factor);
    set("close", i, now);
    for (const [m, src] of [["open", store.opens], ["high", store.highs], ["low", store.lows]] as const) {
      const v = src?.[si];
      if (v != null && Number.isFinite(v) && v > 0) set(m, i, round6(v * factor));
    }
    const vol = store.volumes?.[si];
    if (vol != null && Number.isFinite(vol) && vol >= 0) for (const m of DAILY_VOLUME) set(m, i, vol);
    const f = level ? (now / c) * (dates[i] < level.date ? level.before : level.after) : now / c;
    factors[i] = f;
    if (f === 1) continue;
    for (const m of others) {
      if (isStat(m)) continue;
      const v = metrics[m][i];
      if (v == null) continue;
      const s = rescale(m, v, f);
      if (s !== undefined && Number.isFinite(s)) set(m, i, round6(s));
    }
  }
  if (!res.days) return res;
  // The price statistics, from the rebuilt bars: every day a value depends on may have moved, not only its own.
  const stats = others.filter(isStat);
  if (!stats.length) return res;
  const n = Math.min(dates.length, close.length);
  const ax = dates.slice(0, n);
  const stat = makePriceStat(ax, close.slice(0, n), (metrics.high ?? close).slice(0, n), (metrics.low ?? close).slice(0, n));
  const first = ax[0];
  const back = (d: string, months: number) => {
    const x = new Date(`${d}T00:00:00Z`);
    x.setUTCMonth(x.getUTCMonth() - months);
    return x.toISOString().slice(0, 10);
  };
  for (const m of stats) {
    const chg = PRICE_CHG_RE.exec(m);
    const months = chg ? (chg[2] === "Y" ? 12 : 1) * +chg[1] : 12;
    const a = metrics[m];
    for (let i = 0; i < n; i++) {
      const v = a[i];
      if (v == null || orig[i] == null) continue;
      // A look-back that starts before the axis can't be computed again: move it with the close.
      const s = back(ax[i], months) >= first ? stat(m, i) : (factors[i] === 1 ? v : rescale(m, v, factors[i]));
      if (s != null && Number.isFinite(s)) set(m, i, round6(s));
    }
  }
  return res;
}

/** What the strip needs to put a rebuilt name back: each changed series as the workbook had it, and a hash of the
 *  series written (on the workbook's `n` days). */
export interface RebuildRecord {
  n: number;
  metrics: Record<string, { orig: RleArray; now: string }>;
}

/** A series on the workbook's n days, in one spelling, hashed. */
export const seriesHash = (enc: RleArray, n: number): string =>
  crypto.createHash("sha1").update(JSON.stringify(rleEncode(rleDecode(enc, n)))).digest("hex");

/** The record of a rebuild: `orig` the workbook's series, `written` the file's (its first n days are the rebuild's). */
export function recordOf(orig: Record<string, RleArray>, written: Record<string, RleArray>, changed: Iterable<string>, n: number): RebuildRecord {
  const metrics: RebuildRecord["metrics"] = {};
  for (const m of changed) if (Array.isArray(orig[m]) && Array.isArray(written[m])) metrics[m] = { orig: orig[m], now: seriesHash(written[m], n) };
  return { n, metrics };
}

/** Puts back, in place, each series the file still holds as the rebuild wrote it. The others are listed: something
 *  wrote them since, and they are left as they are. */
export function restoreRebuilt(raw: Record<string, RleArray>, rec: RebuildRecord, n: number): { restored: string[]; changedSince: string[] } {
  const out = { restored: [] as string[], changedSince: [] as string[] };
  for (const [m, r] of Object.entries(rec.metrics)) {
    if (!Array.isArray(raw[m])) continue;
    if (rec.n === n && seriesHash(raw[m], n) === r.now) { raw[m] = r.orig; out.restored.push(m); }
    else out.changedSince.push(m);
  }
  return out;
}

// ── The files ──

const rebuildDir = (dir: string) => path.join(dir, "price-rebuild");
const decisionsFile = (dir: string) => path.join(dir, "workbook-prices.json");

function writeAtomic(file: string, body: string): void {
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, body);
  fs.renameSync(tmp, file);
}

/** The tickers with a rebuild record in a mode's folder. */
export function rebuiltTickers(dir: string): string[] {
  try { return fs.readdirSync(rebuildDir(dir)).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)); } catch { return []; }
}
export function readRebuildRecord(dir: string, ticker: string): RebuildRecord | null {
  try { const r = JSON.parse(fs.readFileSync(path.join(rebuildDir(dir), `${ticker}.json`), "utf8")); return r && typeof r.metrics === "object" ? r : null; } catch { return null; }
}
/** Written before the ticker file it describes: a record whose series the file doesn't hold is simply not used. */
export function writeRebuildRecord(dir: string, ticker: string, rec: RebuildRecord): void {
  fs.mkdirSync(rebuildDir(dir), { recursive: true });
  writeAtomic(path.join(rebuildDir(dir), `${ticker}.json`), JSON.stringify(rec));
}
export function removeRebuildRecord(dir: string, ticker: string): void {
  fs.rmSync(path.join(rebuildDir(dir), `${ticker}.json`), { force: true });
}

export interface Decision { use: WorkbookUse; at: string }

/** Your decisions on held names, by ticker. */
export function readDecisions(dir: string): Record<string, Decision> {
  try {
    const j = JSON.parse(fs.readFileSync(decisionsFile(dir), "utf8"));
    const out: Record<string, Decision> = {};
    for (const [t, d] of Object.entries(j?.decisions ?? {})) {
      const x = d as Partial<Decision>;
      if (x?.use === "store" || x?.use === "workbook") out[t.toUpperCase()] = { use: x.use, at: String(x.at ?? "") };
    }
    return out;
  } catch { return {}; }
}
/** Sets (or with null clears) one name's decision. */
export function setDecision(dir: string, ticker: string, use: WorkbookUse | null): Record<string, Decision> {
  const all = readDecisions(dir);
  const t = ticker.trim().toUpperCase();
  if (use) all[t] = { use, at: new Date().toISOString() };
  else delete all[t];
  writeAtomic(decisionsFile(dir), JSON.stringify({ decisions: all }, null, 1));
  return all;
}

/** The workbook names the latest Price sources report lists (a day over 1% apart, or a flag but units or a side
 *  stopping), from `price-compare.json` in the mode's folder. */
export function listedByReport(dir: string): Set<string> {
  const out = new Set<string>();
  try {
    const r = JSON.parse(fs.readFileSync(path.join(dir, "price-compare.json"), "utf8"));
    for (const row of r?.rows ?? []) {
      if (row?.charts !== "workbook") continue;
      const flags: PriceFlag[] = Array.isArray(row.flags) ? row.flags : [];
      if ((row.over1 ?? 0) > 0 || flags.some((f) => f.kind !== "units" && f.kind !== "stops")) out.add(String(row.ticker).toUpperCase());
    }
  } catch { /* no report in this mode */ }
  return out;
}
