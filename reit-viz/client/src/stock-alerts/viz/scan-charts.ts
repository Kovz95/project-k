// Scanner → Charts (reit-viz/docs/scan-to-charts-plan.md): a scan result opened on the Charts tab the way the
// scan saw it. One chart per timeframe the scan read, finest first. Each is on the alert engine's own bars
// (PriceService.GetIndicatorSeries: the scan's loaders and look-back, a pair's ratio built as the scan builds it),
// with the engine's own line for every indicator the conditions read and each condition's answer on every bar.
// Nothing is computed again in viz, so what is drawn is what the scan read.
//
// Pure: no page or .tsx imports (scripts/scan-charts.test.ts loads it).

import { normTf, type ScanQuestion } from "./scan-alerts";

export type ScanChartTf = "1h" | "1d" | "1wk" | "1mo";
/** Finest first: the order the charts stack in. */
export const SCAN_CHART_TFS: ScanChartTf[] = ["1h", "1d", "1wk", "1mo"];
export const SCAN_CHART_TF_NAME: Record<ScanChartTf, string> = { "1h": "Hourly", "1d": "Daily", "1wk": "Weekly", "1mo": "Monthly" };
/** The engine's Timeframe enum (gen/price/v1/price.ts): 1 hourly, 2 daily, 3 weekly, 4 monthly. */
export const SCAN_CHART_TF_ENUM: Record<ScanChartTf, number> = { "1h": 1, "1d": 2, "1wk": 3, "1mo": 4 };
/** Every bar the scan loaded (the engine caps a request at 5,000). */
export const SCAN_CHART_MAX_BARS = 5000;

export interface ScanChartGroup {
  conditions: string[];
  logic: "AND" | "OR";
}
/** One chart: a timeframe and the conditions the scan judged on its bars. */
export interface ScanChartPane {
  tf: ScanChartTf;
  groups: ScanChartGroup[];
}
export interface ScanChartSpec {
  v: 1;
  ticker: string;
  /** Set for a pair: the ratio ticker / ticker2. */
  ticker2?: string;
  /** "O/NNN" or "O". */
  name: string;
  /** The loaded template's or saved scan's name. */
  label: string | null;
  panes: ScanChartPane[];
  /** How a grouped scan's timeframes combine. */
  groupLogic: "AND" | "OR";
  /** The bar the result matched on (a look-back scan can match a past bar). */
  matchDate: string | null;
  lookbackDays: number;
  /** Where "Back" goes. */
  from: string;
  createdAt: number;
}

const logicOf = (s: string | undefined | null): "AND" | "OR" => (String(s ?? "").trim().toUpperCase() === "OR" ? "OR" : "AND");
const isTf = (t: string): t is ScanChartTf => (SCAN_CHART_TFS as string[]).includes(t);

/** A scan and one of its results → what Charts shows. Groups on the same timeframe share a chart. */
export function scanChartSpec(
  q: Pick<ScanQuestion, "timeframe" | "mixed" | "conditions" | "combinationLogic" | "groups" | "groupLogic" | "lookbackDays">,
  row: { ticker: string; ticker2?: string | null; isRatio?: boolean; matchDate?: string | null },
  opts: { label?: string | null; from?: string; now?: number } = {},
): ScanChartSpec {
  const pair = !!(row.isRatio && row.ticker2);
  const raw: { tf: string; conditions: string[]; logic: string }[] = q.mixed
    ? q.groups.map((g) => ({ tf: g.timeframe, conditions: g.conditions, logic: g.logic }))
    : [{ tf: q.timeframe, conditions: q.conditions, logic: q.combinationLogic }];
  const byTf = new Map<ScanChartTf, ScanChartGroup[]>();
  for (const g of raw) {
    const tf = normTf(g.tf);
    if (!isTf(tf)) continue;
    const conditions = g.conditions.map((c) => c.trim()).filter(Boolean);
    const list = byTf.get(tf) ?? [];
    if (conditions.length) list.push({ conditions, logic: logicOf(g.logic) });
    byTf.set(tf, list);
  }
  if (!byTf.size) {
    const tf: string = normTf(q.timeframe);
    byTf.set(isTf(tf) ? tf : "1d", []);
  }
  const panes = SCAN_CHART_TFS.filter((tf) => byTf.has(tf)).map((tf) => ({ tf, groups: byTf.get(tf)! }));
  const ticker = row.ticker.trim().toUpperCase();
  const ticker2 = pair ? String(row.ticker2).trim().toUpperCase() : undefined;
  return {
    v: 1,
    ticker,
    ...(ticker2 ? { ticker2 } : {}),
    name: ticker2 ? `${ticker}/${ticker2}` : ticker,
    label: opts.label?.trim() || null,
    panes,
    groupLogic: logicOf(q.groupLogic),
    matchDate: row.matchDate || null,
    lookbackDays: Number(q.lookbackDays) || 0,
    from: opts.from ?? "#/stock-alerts/scanner",
    createdAt: opts.now ?? Date.now(),
  };
}

/** A chart's conditions, each once, in order: what it asks the engine for. */
export function paneConditions(p: ScanChartPane): string[] {
  return [...new Set(p.groups.flatMap((g) => g.conditions))];
}

// ── What the engine sends back (server/stockAlerts/actions/scanner-actions.ts) ─────────────────────────

export interface ScanChartBar { time: string | null; open: number; high: number; low: number; close: number; volume: number }
export interface ScanChartLine { label: string; pane: string; values: (number | null)[] }
export interface ScanChartTrace {
  condition: string;
  operands: string[];
  passes: boolean[];
  /** Each operand's value on every bar, judged on that bar's own trailing scan window (the scan's own on the read
   *  bar), in the order of `operands`. Absent from an engine older than the full-history charts. */
  readings?: { operand: string; values: (number | null)[] }[];
}
export interface ScanChartData {
  bars: ScanChartBar[];
  series: ScanChartLine[];
  conditions: ScanChartTrace[];
  /** Where the scan's own bars start (0 unless the whole history was loaded). */
  scanStart?: number;
}

/**
 * The bar the scan read on this chart. A normal scan reads the last bar of every timeframe. A look-back match
 * reads its own bar, and on a coarser timeframe the last bar finished by then. An hourly match reads the daily
 * and longer bars from before its day: a day's bar isn't final during it.
 */
export function readIndex(bars: ScanChartBar[], tf: ScanChartTf, spec: Pick<ScanChartSpec, "matchDate" | "lookbackDays" | "panes">): number {
  const last = bars.length - 1;
  if (last < 0 || !spec.matchDate || spec.lookbackDays <= 1) return last;
  const m = spec.matchDate;
  const ms = Date.parse(m.length > 10 ? m : `${m}T00:00:00Z`);
  if (!Number.isFinite(ms)) return last;
  if (tf === "1h") {
    // A date-only match is a daily bar: every hour of that day had happened.
    const until = m.length > 10 ? ms : ms + 86_400_000 - 1;
    return lastAtOrBefore(bars, (b) => Date.parse(b.time ?? "") <= until);
  }
  const day = new Date(ms).toISOString().slice(0, 10);
  const hourlyMatch = m.length > 10 && spec.panes.some((p) => p.tf === "1h") && /T(?!00:00:00)/.test(m);
  return lastAtOrBefore(bars, (b) => {
    const d = (b.time ?? "").slice(0, 10);
    return hourlyMatch ? d < day : d <= day;
  });
}
/** The last bar that passes `ok`; -1 when the match is older than every bar on the chart. */
function lastAtOrBefore(bars: ScanChartBar[], ok: (b: ScanChartBar) => boolean): number {
  for (let i = bars.length - 1; i >= 0; i--) if (ok(bars[i])) return i;
  return -1;
}

// ── Levels: the numbers a condition compares a line with ───────────────────────────────────────────────

const NUM = /^[-+]?\d+(?:\.\d+)?$/;
const CMP_OPS = ["<=", ">=", "==", "!=", "<", ">"];

/** Split at a word (and / or) or at a comparator, outside brackets. */
function topLevel(s: string, at: (i: number) => number): string[] {
  const out: string[] = [];
  let depth = 0, start = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "(" || c === "[") depth++;
    else if (c === ")" || c === "]") depth--;
    else if (depth === 0) {
      const n = at(i);
      if (n > 0) { out.push(s.slice(start, i)); start = i + n; i += n - 1; }
    }
  }
  out.push(s.slice(start));
  return out.map((x) => x.trim());
}

/**
 * The numbers a condition compares one indicator with: "rsi(14)[-1] < 50" → 50 on rsi(14)'s line. A comparison of
 * two lines ("Close[-1] > sma(20)[-1]") has no level. `operands` are the engine's labels for what the condition reads.
 */
export function conditionLevels(condition: string, operands: string[]): { operand: string; level: number }[] {
  if (operands.length !== 1) return [];
  const parts = topLevel(condition, (i) => {
    const m = /^\s+(and|or)\s+/i.exec(condition.slice(i));
    return m && (i === 0 || /\s/.test(condition[i])) ? m[0].length : 0;
  });
  const out: { operand: string; level: number }[] = [];
  for (const part of parts) {
    const sides = topLevel(part, (i) => {
      const op = CMP_OPS.find((o) => part.startsWith(o, i));
      return op ? op.length : 0;
    });
    if (sides.length !== 2) continue;
    const num = NUM.test(sides[1]) ? sides[1] : NUM.test(sides[0]) ? sides[0] : null;
    if (num !== null && !(NUM.test(sides[0]) && NUM.test(sides[1]))) {
      const level = Number(num);
      if (!out.some((x) => x.level === level)) out.push({ operand: operands[0], level });
    }
  }
  return out;
}

// ── Readings and answers on the read bar ───────────────────────────────────────────────────────────────

export interface ScanChartReading {
  condition: string;
  /** The engine's answer on the read bar; null when it sent none. */
  passed: boolean | null;
  values: { label: string; value: number | null }[];
}

/** Each condition's answer and readings on one bar: the engine's own trailing-window readings when it sent them
 *  (what the scan read), else the value of the line drawn there. */
export function readingsAt(data: ScanChartData, idx: number): ScanChartReading[] {
  const byLabel = new Map(data.series.map((s) => [s.label, s.values]));
  const clean = (v: number | null | undefined) => (v === undefined || v === null || !Number.isFinite(v) ? null : v);
  return data.conditions.map((t) => ({
    condition: t.condition,
    passed: idx >= 0 && idx < t.passes.length ? t.passes[idx] : null,
    values: t.operands.map((label, k) => {
      const own = t.readings?.[k];
      return { label, value: clean(own && own.operand === label ? own.values[idx] : byLabel.get(label)?.[idx]) };
    }),
  }));
}

/** Bars where the chart's conditions all held (each group by its logic, groups by the scan's): the shading. */
export function paneHeld(pane: ScanChartPane, data: ScanChartData, groupLogic: "AND" | "OR"): boolean[] {
  const n = data.bars.length;
  const passesOf = new Map(data.conditions.map((t) => [t.condition, t.passes]));
  const groups = pane.groups.filter((g) => g.conditions.length);
  if (!groups.length) return new Array(n).fill(false);
  return Array.from({ length: n }, (_, i) => {
    const each = groups.map((g) => {
      const hits = g.conditions.map((c) => !!passesOf.get(c)?.[i]);
      return g.logic === "OR" ? hits.some(Boolean) : hits.every(Boolean);
    });
    return groupLogic === "OR" ? each.some(Boolean) : each.every(Boolean);
  });
}

/** The whole scan's answer from each chart's answer on its read bar (null = a chart sent none). */
export function scanVerdict(heldOnRead: (boolean | null)[], groupLogic: "AND" | "OR"): boolean | null {
  if (!heldOnRead.length || heldOnRead.some((x) => x === null)) return null;
  return groupLogic === "OR" ? heldOnRead.some(Boolean) : heldOnRead.every(Boolean);
}

/** A reading as the strip shows it: up to two decimals, a real minus sign. */
export function formatReading(v: number | null): string {
  if (v === null || !Number.isFinite(v)) return "—";
  const abs = Math.abs(v);
  const s = abs >= 1000 ? abs.toFixed(0) : abs >= 1 ? abs.toFixed(2).replace(/\.?0+$/, "") : abs.toPrecision(3).replace(/\.?0+$/, "");
  return v < 0 && s !== "0" ? `−${s}` : s;
}

/** A condition as the strip shows it: without the "latest bar" [-1]. */
export const shortCondition = (c: string): string => c.replace(/\[-1\]/g, "").replace(/\s+/g, " ").trim();

// ── The hand-off: Scanner → Charts (one window, through sessionStorage) ─────────────────────────────────

const KEY = "reit-viz:scan-chart";
const MAX_AGE_MS = 60 * 60 * 1000;

export function stashScanChart(spec: ScanChartSpec): void {
  try { sessionStorage.setItem(KEY, JSON.stringify(spec)); } catch { /* storage full or off: Charts opens as usual */ }
}

/** Whether a hand-off holds a view Charts can open (peekScanChart's check; a link's, lib/chartLinks, adds its own). */
export function isScanChartSpec(s: ScanChartSpec | null | undefined): s is ScanChartSpec {
  return !(!s || s.v !== 1 || !s.ticker || !Array.isArray(s.panes) || !s.panes.length);
}

/** Read without clearing (a state initializer may run twice); clearScanChart() once mounted. */
export function peekScanChart(now = Date.now()): ScanChartSpec | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return null;
    const s = JSON.parse(raw) as ScanChartSpec;
    if (!isScanChartSpec(s)) return null;
    if (typeof s.createdAt === "number" && now - s.createdAt > MAX_AGE_MS) return null;
    return s;
  } catch {
    return null;
  }
}

export function clearScanChart(): void {
  try { sessionStorage.removeItem(KEY); } catch { /* nothing to clear */ }
}
