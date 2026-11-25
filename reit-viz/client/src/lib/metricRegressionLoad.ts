// Inputs for Correlation › Regression (lib/metricRegression): each name's X and Y as
// one value per month, with the fiscal-year roll taken out of FY1 / FY2 estimates and
// the multiples and yields built on them. Main thread (dataService); the worker gets
// the small monthly arrays.
import { getMetricSeries, getMetricSeriesForTickers, getTickerEvents, type TimeValue } from "@/lib/dataService";
import { fetchMacroSeries } from "@/lib/macroStatic";
import { factorTransform } from "@/lib/macroSensEngine";
import { fetchTickerOHLCV } from "@/lib/fetchTickerOHLCV";
import { parseMultipleMetric } from "@/lib/tickerData";
import { detectFyRolls, fyRollsFromDates, getBasisDef, rollFactorsOn, type BasisFamily, type RollInfo } from "@/lib/attribution";
import { metricView } from "@/lib/metricView";
import { classifyDensity } from "@shared/metricDensity";
import { isPriceMetric, normalizeMetricParam, type ChangeMode } from "@shared/metricChange";
import type { RegData, RegName, RegSide } from "@/lib/metricRegression";

export type RegX =
  | { kind: "metric"; metric: string; change?: ChangeMode }
  | { kind: "macro"; id: string }
  | { kind: "ticker"; ticker: string; metric: string; change?: ChangeMode };
export interface RegSpec { x: RegX; y: { metric: string; change?: ChangeMode }; roll: boolean }
export interface RegLoad {
  data: RegData;
  /** Names with no usable X or Y. */
  skipped: string[];
  /** Plain-English remarks for the page. */
  notes: string[];
  /** Months of the shortest window the slower metric supports. */
  minWindow: 1 | 3;
  /** Y's other ingredient, when Y is built from X ("share price"). */
  restName: string;
}

// ── What a metric is made of ────────────────────────────────────────────────
/** Y = num ÷ den. A null part is implied (a dividend yield's dividend), so it can't be X. */
export interface Parts { num: string | null; den: string | null }
export function partsOf(metric: string): Parts | null {
  const m = normalizeMetricParam(metric);
  const pm = parseMultipleMetric(m);
  if (pm) return { num: "close", den: pm.estimateMetric };
  const y = m.match(/^(FFO|AFFO|EPS) Yield (FY0|FY1|FY2|LTM)$/);
  if (y) return { num: `${y[1]} ${y[2]}`, den: "close" };
  if (m === "Dividend Yield") return { num: null, den: "close" };
  if (/^P\s*\//.test(m)) return { num: "close", den: null };
  return null;
}
/** Contains the share price, but not as a plain ratio that can be split. */
const mixesPrice = (m: string) => /^EV\s*\//.test(m) || /^PEG\b/.test(m) || /yield \+ growth/i.test(m) || /growth fit z|similar growth/i.test(m) || /^Dividend Yield\s*[-−]/.test(m);

export interface BuiltIn { sign: 1 | -1; parts: Parts }
/** X is one of Y's own parts. */
export function builtInMath(y: string, x: string): BuiltIn | null {
  const p = partsOf(y);
  if (!p) return null;
  const xm = normalizeMetricParam(x);
  if (p.num != null && p.num === xm) return { sign: 1, parts: p };
  if (p.den != null && p.den === xm) return { sign: -1, parts: p };
  return null;
}
/** Both use the same ingredient without one being a part of the other (two multiples share the price). */
export function sharedPiece(y: string, x: string): string | null {
  if (builtInMath(y, x) || builtInMath(x, y)) return null;
  const list = (m: string) => { const p = partsOf(m); return new Set([normalizeMetricParam(m), ...(p ? [p.num, p.den].filter((v): v is string => !!v) : []), ...(mixesPrice(m) ? ["close"] : [])]); };
  const a = list(y);
  for (const v of list(x)) if (a.has(v)) return v === "close" ? "the share price" : v;
  return null;
}

// ── Fiscal-year roll ────────────────────────────────────────────────────────
export interface RollKind { family: BasisFamily; period: "FY1" | "FY2"; op: "mul" | "div" }
/** Estimates carry the roll (×); multiples on them carry it upside down (÷); yields like the estimate. */
export function rollKindOf(metric: string): RollKind | null {
  const m = normalizeMetricParam(metric);
  for (const family of ["FFO", "AFFO", "EPS", "EPRA"] as BasisFamily[]) for (const period of ["FY1", "FY2"] as const) {
    const est = getBasisDef(family, period).estimate;
    if (!est) continue;
    if (m === est || m === `${family} Yield ${period}`) return { family, period, op: "mul" };
    if (getBasisDef(family, period).multiples.includes(m) || parseMultipleMetric(m)?.estimateMetric === est) return { family, period, op: "div" };
  }
  return null;
}

// ── Monthly sampling ────────────────────────────────────────────────────────
const ym = (d: string) => d.slice(0, 7);
const abs = (m: string) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1;
const ymOf = (a: number) => `${Math.floor(a / 12)}-${String((a % 12) + 1).padStart(2, "0")}`;
const daysIn = (m: string) => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).getUTCDate();

/** Last finished month of a daily data set: its own month when the next weekday is in a new one. */
export function lastCompleteMonth(lastDate: string): string {
  const d = new Date(`${lastDate}T00:00:00Z`);
  do { d.setUTCDate(d.getUTCDate() + 1); } while (d.getUTCDay() === 0 || d.getUTCDay() === 6);
  return d.toISOString().slice(0, 7) !== ym(lastDate) ? ym(lastDate) : ymOf(abs(ym(lastDate)) - 1);
}
/** One value per month: the last in the month. Dense series need it within 10 days of month-end. */
export function sampleMonths(pts: ReadonlyArray<{ time: string; value: number }>, months: Map<string, number>, n: number, dense: boolean): (number | null)[] {
  const out: (number | null)[] = new Array(n).fill(null), at: string[] = new Array(n).fill("");
  for (const p of pts) {
    const t = String(p.time), i = months.get(ym(t));
    if (i === undefined || !Number.isFinite(p.value) || t < at[i]) continue;
    out[i] = p.value; at[i] = t;
  }
  if (dense) for (let i = 0; i < n; i++) if (out[i] != null && daysIn(ym(at[i])) - Number(at[i].slice(8, 10)) > 10) out[i] = null;
  return out;
}

/** How often the POINTS arrive (not how often the value changes): a daily-stamped estimate is dense. */
function pointGap(pts: ReadonlyArray<{ time: string }>): number {
  const gaps: number[] = [];
  for (let i = Math.max(1, pts.length - 400); i < pts.length; i++) gaps.push((Date.parse(String(pts[i].time)) - Date.parse(String(pts[i - 1].time))) / 864e5);
  gaps.sort((a, b) => a - b);
  return gaps.length ? gaps[gaps.length >> 1] : Infinity;
}
const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : NaN; };

/** How a metric's change is read here unless the user picks: per-share estimates are % changes
 *  (the question is "moves x%"); a year at or below zero has none and is left out. Else the app's rule. */
export function regDefaultChange(metric: string): ChangeMode {
  const m = normalizeMetricParam(metric);
  if (/^(FFO|AFFO|EPS|EPRA)\b.*\b(FY0|FY1|FY2|LTM)\b/.test(m) && !/growth|yield|%|revision|surprise/i.test(m)) return "pct";
  return metricView(m).mode;
}
function sideOf(metric: string, change: ChangeMode | undefined, sparse: boolean): RegSide {
  const v = metricView(normalizeMetricParam(metric), change ?? regDefaultChange(metric));
  return v.spec.mode === "pct"
    ? { metric: v.metric, label: v.isPrice ? "Price" : v.metric, mode: "log", scale: 1, unit: "%", sparse }
    : { metric: v.metric, label: v.metric, mode: "level", scale: v.spec.scale, unit: v.spec.unit, sparse };
}

type Series = Record<string, TimeValue[]>;
/** metric → per ticker. Stored metrics come in one batch request; what the batch can't
 *  build loads per name, eight at a time. */
async function loadMetrics(tickers: string[], metrics: string[], onProgress?: (done: number, total: number) => void, cancelled?: () => boolean): Promise<Record<string, Series>> {
  const out: Record<string, Series> = Object.fromEntries(tickers.map((t) => [t, {} as Series]));
  let next = 0, done = 0;
  await Promise.all(Array.from({ length: Math.min(8, tickers.length) }, async () => {
    while (next < tickers.length && !cancelled?.()) {
      const t = tickers[next++];
      const got = await getMetricSeriesForTickers([t], metrics).catch(() => ({} as Record<string, Series>));
      // Keyed by the canonical name, in the order asked.
      const vals = Object.values(got[t] ?? {});
      metrics.forEach((m, i) => { out[t][m] = got[t]?.[m] ?? (vals.length === metrics.length ? vals[i] : []); });
      onProgress?.(++done, tickers.length);
    }
  }));
  return out;
}

export async function loadRegression(
  spec: RegSpec, members: { ticker: string; label: string; inWorkbook: boolean }[],
  onProgress?: (done: number, total: number) => void, cancelled?: () => boolean,
): Promise<RegLoad> {
  const notes: string[] = [];
  const yMetric = normalizeMetricParam(spec.y.metric);
  const xOwn = spec.x.kind === "metric" ? normalizeMetricParam(spec.x.metric) : null;
  if (xOwn && xOwn === yMetric) throw new Error("X and Y are the same metric. Pick two different ones.");

  // A name outside the workbook has prices only.
  const priceOnly = isPriceMetric(yMetric) && (!xOwn || isPriceMetric(xOwn));
  const book = members.filter((m) => m.inWorkbook);
  const outside = members.filter((m) => !m.inWorkbook);
  const skipped: string[] = priceOnly ? [] : outside.map((m) => m.label);

  const built = xOwn ? builtInMath(yMetric, xOwn) : null;
  const need = new Set<string>([yMetric, ...(xOwn ? [xOwn] : [])]);
  if (built?.parts.num) need.add(built.parts.num);
  if (built?.parts.den) need.add(built.parts.den);
  const yRoll = spec.roll ? rollKindOf(yMetric) : null, xRoll = spec.roll && xOwn ? rollKindOf(xOwn) : null;
  const fams = new Set([yRoll, xRoll].filter((r): r is RollKind => !!r).map((r) => r.family));
  for (const f of fams) { need.add(getBasisDef(f, "FY1").estimate); need.add(getBasisDef(f, "FY2").estimate); }

  const metrics = [...need];
  const tickers = book.map((m) => m.ticker);
  const got = await loadMetrics(tickers, metrics, onProgress, cancelled);
  if (cancelled?.()) throw Object.assign(new Error("aborted"), { name: "AbortError" });
  const closes: Series = {};
  if (priceOnly) {
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(8, outside.length) }, async () => {
      while (next < outside.length && !cancelled?.()) {
        const m = outside[next++];
        const o = await fetchTickerOHLCV(m.ticker).catch(() => null);
        if (o?.dates.length) closes[m.label] = o.dates.map((time, i) => ({ time, value: o.closes[i] })); else skipped.push(m.label);
      }
    }));
  }

  // ── A shared X ──
  let sharedPts: { time: string; value: number }[] | null = null;
  let xSide: RegSide | null = null;
  if (spec.x.kind === "macro") {
    const res = await fetchMacroSeries([spec.x.id]);
    const e = res[spec.x.id];
    sharedPts = (e?.data ?? []).filter((p) => p && Number.isFinite(p.value)).map((p) => ({ time: String(p.time).slice(0, 10), value: p.value }));
    const { kind, toBp } = factorTransform(e?.meta?.unit);
    const nonPos = sharedPts.some((p) => p.value <= 0);
    const label = e?.meta?.label ?? spec.x.id;
    const sparse = pointGap(sharedPts) > 5;
    xSide = kind === "diff" ? { metric: spec.x.id, label, mode: "level", scale: toBp, unit: "bp", sparse }
      : nonPos ? { metric: spec.x.id, label, mode: "level", scale: 1, unit: "", sparse }
      : { metric: spec.x.id, label, mode: "log", scale: 1, unit: "%", sparse };
    if (sparse) notes.push(`${label} isn't published daily: each window uses its last reading, by the date on the series, which can be before the release.`);
  } else if (spec.x.kind === "ticker") {
    const t = spec.x.ticker.trim().toUpperCase(), m = normalizeMetricParam(spec.x.metric);
    let pts: { time: string; value: number }[] = await getMetricSeries(t, m).catch(() => []);
    if (!pts.length && isPriceMetric(m)) { const o = await fetchTickerOHLCV(t).catch(() => null); if (o?.dates.length) pts = o.dates.map((time, i) => ({ time, value: o.closes[i] })); }
    sharedPts = pts;
    const s = sideOf(m, spec.x.change, pointGap(pts) > 5);
    xSide = { ...s, label: `${t} ${s.label}` };
  }
  if (sharedPts && sharedPts.length < 30) throw new Error(`No usable history for ${xSide?.label ?? "X"}.`);

  // ── Fiscal-year roll factors ──
  const rollOf = new Map<string, RollInfo | null>();
  const rollFor = async (t: string, r: RollKind): Promise<RollInfo | null> => {
    const key = `${t}|${r.family}|${r.period}`;
    if (rollOf.has(key)) return rollOf.get(key)!;
    const f1 = got[t]?.[getBasisDef(r.family, "FY1").estimate] ?? [], f2 = got[t]?.[getBasisDef(r.family, "FY2").estimate] ?? [];
    let info: RollInfo | null = null;
    if (f1.length > 1 && f2.length > 1) {
      const ev = await getTickerEvents(t).catch(() => ({} as Record<string, any>));
      const known: string[] = Array.isArray(ev?.fy_roll) ? ev.fy_roll.filter((d: unknown) => typeof d === "string") : [];
      const i = known.length ? fyRollsFromDates(f1 as any, f2 as any, r.period, known) : detectFyRolls(f1 as any, f2 as any, r.period);
      info = i.dates.length ? i : null;
    }
    rollOf.set(key, info);
    return info;
  };
  let rolled = 0, unrolled = 0;
  const adjust = async (t: string, pts: TimeValue[], r: RollKind | null): Promise<TimeValue[]> => {
    if (!r || !pts.length) return pts;
    const info = await rollFor(t, r);
    if (!info) { unrolled++; return pts; }
    rolled++;
    const f = rollFactorsOn(pts.map((p) => String(p.time)), info);
    return pts.map((p, i) => ({ ...p, value: r.op === "mul" ? p.value * f[i] : p.value / f[i] }));
  };

  // ── Which series are dense, and the month axis ──
  const all: { id: string; y: TimeValue[]; x: TimeValue[] | null; raw: Series }[] = [];
  for (const m of book) {
    const s = got[m.ticker] ?? {};
    all.push({ id: m.label, y: await adjust(m.ticker, s[yMetric] ?? [], yRoll), x: xOwn ? await adjust(m.ticker, s[xOwn] ?? [], xRoll) : null, raw: s });
  }
  for (const m of outside) if (closes[m.label]) all.push({ id: m.label, y: closes[m.label], x: null, raw: {} });
  const usable = all.filter((a) => a.y.length >= 12 && (!xOwn || (a.x?.length ?? 0) >= 12));
  for (const a of all) if (!usable.includes(a)) skipped.push(a.id);
  if (!usable.length) throw new Error(`No name in this group has both ${xOwn ?? xSide?.label ?? "X"} and ${yMetric}.`);

  const ySparse = median(usable.map((a) => pointGap(a.y))) > 5;
  const xSparse = xOwn ? median(usable.map((a) => pointGap(a.x!))) > 5 : xSide!.sparse;
  const ySide = sideOf(yMetric, spec.y.change, ySparse);
  const x: RegSide = xOwn ? sideOf(xOwn, spec.x.kind === "metric" ? spec.x.change : undefined, xSparse) : xSide!;

  let lo = "9999-12-31", hi = "";
  for (const a of usable) { if (String(a.y[0].time) < lo) lo = String(a.y[0].time); const e = String(a.y[a.y.length - 1].time); if (e > hi) hi = e; }
  const lastMonth = lastCompleteMonth(hi);
  const months: string[] = [];
  for (let k = abs(ym(lo)); k <= abs(lastMonth); k++) months.push(ymOf(k));
  const mi = new Map(months.map((m, i) => [m, i]));
  const sharedMonths = sharedPts ? sampleMonths(sharedPts, mi, months.length, !xSparse) : null;
  const names: RegName[] = usable.map((a) => ({
    id: a.id,
    y: sampleMonths(a.y, mi, months.length, !ySparse),
    x: sharedMonths ?? sampleMonths(a.x!, mi, months.length, !xSparse),
  }));

  // ── Does Y really equal its parts here? ──
  let mech: RegData["mech"] = null;
  if (built) {
    const { num, den } = built.parts;
    let ok = 0, tested = 0;
    if (num && den) {
      for (const a of usable) {
        const s = (m: string) => new Map((a.raw[m] ?? []).map((p) => [String(p.time), p.value]));
        const N = s(num), D = s(den), gaps: number[] = [];
        for (const p of a.raw[yMetric] ?? []) {
          const n = N.get(String(p.time)), d = D.get(String(p.time));
          if (n && d && n > 0 && d > 0 && p.value > 0) gaps.push(Math.log(p.value) - Math.log(n / d));
        }
        if (gaps.length < 50) continue;
        tested++;
        gaps.sort((p, q) => p - q);
        if (gaps[Math.floor(gaps.length * 0.9)] - gaps[Math.floor(gaps.length * 0.1)] < 0.02) ok++;
      }
    }
    if (!num || !den || (tested > 0 && ok / tested >= 0.8)) mech = { sign: built.sign };
    else notes.push(`${ySide.label} is built from ${x.label}, but the two don't line up exactly in this data (${ok} of ${tested} names), so the arithmetic can't be split out. Read the result as partly mechanical.`);
  } else if (xOwn) {
    if (builtInMath(xOwn, yMetric)) notes.push(`${x.label} is itself built from ${ySide.label}, so part of this link is arithmetic. Swap them to see it split out.`);
    const sp = sharedPiece(yMetric, xOwn);
    if (sp) notes.push(`Both metrics contain ${sp}, so part of this link is arithmetic and can't be split out.`);
  }
  if (spec.roll && (yRoll || xRoll) && unrolled) {
    const un = [...new Set([...rollOf.entries()].filter(([, v]) => !v).map(([k]) => k.split("|")[0]))];
    notes.push(rolled === 0 ? "The fiscal-year roll couldn't be found, so nothing was adjusted." : `No fiscal-year roll was found for ${un.slice(0, 4).join(", ")}${un.length > 4 ? ` and ${un.length - 4} more` : ""}, so ${un.length === 1 ? "its series is" : "their series are"} as stored.`);
  }

  // Quarterly readings can't fill 1-month windows.
  const slow = (pts: TimeValue[][]) => median(pts.map((p) => classifyDensity(p).freq === "quarterly" ? 1 : 0)) === 1 && median(pts.map(pointGap)) > 45;
  const quarterly = slow(usable.map((a) => a.y)) || (xOwn ? slow(usable.map((a) => a.x!)) : pointGap(sharedPts!) > 45);
  const other = built ? (built.sign === 1 ? built.parts.den : built.parts.num) : null;
  const restName = other === "close" ? "share price" : other ?? (yMetric === "Dividend Yield" ? "the dividend" : "everything else in it");
  return { data: { months, names, sharedX: !xOwn, x, y: ySide, mech }, skipped, notes, minWindow: quarterly ? 3 : 1, restName };
}
