// Page runs (server/alerts/pageRuns.ts, docs/mcp-full-app-plan.md B6): a page outside Research run in the screens'
// worker on the page's own code. Here the runs themselves, on the real engine, against a small fake site, and the
// settings each page moved into a module so that the connector reads its rule.
// Run from reit-viz/: npx tsx --tsconfig tsconfig.json --test scripts/page-runs.test.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import { before, test } from "node:test";
import { engineOnNode } from "../server/engine";
import { JUDGE_PRESETS } from "@/lib/pairRankPresets";
import {
  PAIR_RANK_DEFAULTS, PRESET_MULTIPLE, addedJudge, basisModeOf, canRunOf, confMinOf, ladderOf, pairingOf, presetPatch, presetSpecs, priceGateOf, runCfgOf, scopeOf, skippedOf,
  pairRankScreenSpec,
} from "@/lib/pairRankSettings";
import { getJudge, WITHIN_CONF_MIN } from "@/lib/pairRank";
import { pipeJudgeSpec } from "@/lib/pairRankJudgeBuild";
import { STARTER_JUDGES } from "@/lib/pairRankPipe";
import { computeClassTaxonomy } from "@/lib/classTaxonomy";

// ── Browser stand-ins (the worker's) and a fake site ──
const BASE = "http://pages.test";
const g = globalThis as any;
const mem = new Map<string, string>();
g.__vizServerThread = true; // as server/alerts/browserStandIns.ts sets it
g.localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) };
g.sessionStorage = g.localStorage;
g.window = { location: { pathname: "/", origin: BASE, href: `${BASE}/`, search: "", hash: "", host: "pages.test" }, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => true, setTimeout, clearTimeout };
g.self = g.window;

// Four years of weekdays up to today.
const axis: string[] = [];
for (const d = new Date(Date.now() - 4 * 365.25 * 86_400_000); d.getTime() <= Date.now(); d.setUTCDate(d.getUTCDate() + 1)) if (d.getUTCDay() % 6) axis.push(d.toISOString().slice(0, 10));
let seed = 11;
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
/** A walk with its own drift: the names trend apart, so the trend judges decide most pairs. */
const walk = (drift: number, n = axis.length) => { let p = 100; return Array.from({ length: n }, () => (p *= 1 + drift + (rnd() - 0.5) * 0.02)); };
const series: Record<string, number[]> = {
  UP1: walk(0.0012), UP2: walk(0.0009), MID: walk(0.0002), DN1: walk(-0.0006), DN2: walk(-0.001), FLAT: walk(0), SHORT: walk(0.001, 60),
};
const spy = walk(0.0004);
const SUBSECTOR: Record<string, string> = { UP1: "Office", DN1: "Office", MID: "Office", UP2: "Retail", DN2: "Retail", FLAT: "Alone", SHORT: "Office" };
const pfo: Record<string, number[]> = Object.fromEntries(Object.entries(series).map(([t, c]) => [t, c.map((v, i) => 10 + v / 50 + Math.sin(i / 40))]));
const asked: string[] = [];
/** Bull / Bear: your P/FFO for one name and basis (the page's server pref). */
const BB_TARGETS: Record<string, number> = { "UP1|FY1": 15 };
/** The Premium / Discount lens's growth series (stored as a fraction; shown ×100), a slow wave a name. */
const GROWTH = (t: string, n: number) => Array.from({ length: n }, (_, i) => 0.03 + 0.02 * Math.sin(i / 55 + t.charCodeAt(0) + t.charCodeAt(1) / 3));
/** Bull / Bear's FFO estimates (Correlation's Regression reads them too): FY1 = close ÷ P/FFO (FY1), FY2 a few % above it. */
const FFO = (t: string) => {
  const c = series[t], ffo1 = c.map((v, i) => v / pfo[t].slice(-c.length)[i]);
  return { ffo1, ffo2: ffo1.map((v, i) => v * (1.04 + 0.02 * Math.sin(i / 70 + t.charCodeAt(0)))) };
};
/** Event Lab's Guidance walk: uploaded fundamentals' guidance rows through the concept map (on only while its test runs,
 *  `g.__guidance`). UP1 guides FFO / share as a low–high range from its 2Q23 print (so FY23's initial is only the first on
 *  file), with FY actuals; MID guides EPS as a midpoint only, with no actuals and no Street series; DN1 maps a row but no
 *  guidance. A print sits on the first weekday 30 days after its quarter's end. */
const printOn = (end: string) => { const d = new Date(Date.parse(end) + 30 * 86_400_000).toISOString().slice(0, 10); return axis.find((a) => a >= d)!; };
const qLabel = (end: string) => `${Math.ceil(Number(end.slice(5, 7)) / 3)}Q${end.slice(2, 4)}`;
const UP1_GUIDE: [string, number, number][] = [
  ["2023-06-30", 1.9, 2.0], ["2023-09-30", 1.95, 2.05], ["2023-12-31", 2.0, 2.1], ["2024-03-31", 2.0, 2.1], ["2024-06-30", 1.95, 2.05],
  ["2024-09-30", 2.0, 2.1], ["2024-12-31", 2.1, 2.2], ["2025-03-31", 2.15, 2.25], ["2025-06-30", 2.15, 2.25], ["2025-09-30", 2.2, 2.3],
  ["2025-12-31", 2.25, 2.35], ["2026-03-31", 2.25, 2.35], ["2026-06-30", 2.3, 2.4], ["2026-09-30", 2.3, 2.4],
];
const UP1_ACTUAL: [string, number][] = [["2023-12-31", 2.02], ["2024-12-31", 2.08], ["2025-12-31", 2.31]];
const MID_GUIDE: [string, number][] = [["2025-03-31", 1.1], ["2025-06-30", 1.15], ["2025-09-30", 1.12], ["2025-12-31", 1.2]];
const sparse = (pts: [string, number][]) => { const at = new Map(pts.map(([end, v]) => [printOn(end), v])); return axis.map((d) => at.get(d) ?? null); };
const GUIDE: Record<string, Record<string, (number | null)[]>> = {
  UP1: {
    "UP1 · FFO guidance, low (Q)": sparse(UP1_GUIDE.map(([e, l]) => [e, l])),
    "UP1 · FFO guidance, high (Q)": sparse(UP1_GUIDE.map(([e, , h]) => [e, h])),
    "UP1 · Core FFO per share (FY)": sparse(UP1_ACTUAL),
  },
  MID: { "MID · EPS guidance, midpoint (Q)": sparse(MID_GUIDE) },
};
const GUIDE_CATALOG = {
  version: 1, updatedAt: "2026-12-20", categories: [],
  metrics: { "UP1 · FFO guidance, low (Q)": { ticker: "UP1", row: "FFO guidance, low", cadence: "Q" } },
  concepts: {
    UP1: { guidance_ffo_ps_low: { row: "FFO guidance, low" }, guidance_ffo_ps_high: { row: "FFO guidance, high" }, ffo_ps: { row: "Core FFO per share" } },
    MID: { guidance_eps_mid: { row: "EPS guidance, midpoint" } },
    DN1: { ffo_ps: { row: "FFO per share" } },
  },
};
const periodsOf = (ends: string[], fyEnds: string[]) => ({
  fiscalYearEndMonth: 12,
  Q: ends.map((end) => ({ label: qLabel(end), end, reported: printOn(end), print: printOn(end) })),
  FY: fyEnds.map((end) => ({ label: `FY${end.slice(2, 4)}`, end, reported: printOn(end), print: printOn(end) })),
});
const GUIDE_PERIODS = { UP1: periodsOf(UP1_GUIDE.map(([e]) => e), UP1_ACTUAL.map(([e]) => e)), MID: periodsOf(MID_GUIDE.map(([e]) => e), []) };
/** Event Lab's Fundamental drivers: reported KPIs on the days the fake's earnings history reports (on only while its test
 *  runs, `g.__drivers`). UP1, MID and DN1 map FFO per share, occupancy and same-store NOI growth (a percent stored as a
 *  fraction); FLAT maps nothing. */
const REPORTS = axis.filter((_, i) => i % 63 === 30);
const KPI_ROWS: Record<string, { row: string; unit: string; at: (k: number, t: string) => number }> = {
  ffo_ps: { row: "Core FFO per share", unit: "usd", at: (k, t) => 0.5 + 0.012 * k + 0.02 * Math.sin(k * 1.7 + t.charCodeAt(0)) },
  occupancy: { row: "Occupancy", unit: "pct", at: (k, t) => 0.92 + 0.015 * Math.sin(k * 0.9 + t.charCodeAt(1)) },
  ss_noi_growth: { row: "Same-store NOI growth", unit: "pct", at: (k, t) => 0.03 + 0.012 * Math.cos(k * 1.3 + t.charCodeAt(0) / 7) },
};
const DRIVE_NAMES = ["UP1", "MID", "DN1"];
/** Print k's quarter ends exactly 3k months after 2022-11-30 (each before its report: the reports come 63 weekdays
 *  apart), so a change finds the quarter it compares with; the period-end companion carries it on the report's day. */
const QUARTER_END = REPORTS.map((_, k) => new Date(Date.UTC(2022, 11 + 3 * k, 0)).toISOString().slice(0, 10));
const DRIVE: Record<string, Record<string, (number | null)[]>> = Object.fromEntries(DRIVE_NAMES.map((t) => [t, {
  ...Object.fromEntries(Object.values(KPI_ROWS).map((c) => {
    const at = new Map(REPORTS.map((d, k) => [d, c.at(k, t)]));
    return [`${t} · ${c.row} (Q)`, axis.map((d) => at.get(d) ?? null)];
  })),
  "__fiscal_period_end (Q)": (() => { const at = new Map(REPORTS.map((d, k) => [d, Number(QUARTER_END[k].replace(/-/g, ""))])); return axis.map((d) => at.get(d) ?? null); })(),
}]));
const DRIVE_CATALOG = {
  version: 1, updatedAt: "2026-12-20", categories: [],
  metrics: Object.fromEntries(DRIVE_NAMES.flatMap((t) => Object.entries(KPI_ROWS).map(([id, c]) => [`${t} · ${c.row} (Q)`, {
    base: `${t} · ${c.row}`, ticker: t, row: c.row, cadence: "Q", kind: "fundamental", category: "KPIs", subcategory: "", unit: c.unit, unitLabel: c.unit,
    source: "sheet", decimals: 2, tickers: 1, order: 0, concept: id, conceptSource: "auto",
  }]))),
  concepts: Object.fromEntries(DRIVE_NAMES.map((t) => [t, Object.fromEntries(Object.entries(KPI_ROWS).map(([id, c]) => [id, { row: c.row }]))])),
};
const DRIVE_PERIODS = Object.fromEntries(DRIVE_NAMES.map((t) => [t, {
  fiscalYearEndMonth: 12,
  Q: REPORTS.map((d, k) => ({ label: `P${k + 1}`, end: QUARTER_END[k], reported: d, print: d })),
  FY: [],
}]));
/** Charts' own bars over a name's whole history (/api/chart-bars, lib/chartBars): UP2 only, seven years of weekday
 *  candles from a seeded walk of its own (the shared `rnd` keeps its sequence); any other name is held (404), so its
 *  chart falls back to the workbook axis's bars, as Charts does. */
const CHART_BARS: Record<string, { dates: string[]; opens: number[]; highs: number[]; lows: number[]; closes: number[] }> = (() => {
  let z = 97; const r = () => (z = (z * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const dates: string[] = [], opens: number[] = [], highs: number[] = [], lows: number[] = [], closes: number[] = [];
  let px = 40;
  for (const d = new Date(Date.parse(axis.at(-1)!) - 7 * 365.25 * 86_400_000); d.toISOString().slice(0, 10) <= axis.at(-1)!; d.setUTCDate(d.getUTCDate() + 1)) {
    if (!(d.getUTCDay() % 6)) continue;
    const o = px; px *= 1 + Math.sin(dates.length / 90) * 0.004 + (r() - 0.5) * 0.03;
    dates.push(d.toISOString().slice(0, 10)); opens.push(o); closes.push(px);
    highs.push(Math.max(o, px) * (1 + r() * 0.01)); lows.push(Math.min(o, px) * (1 - r() * 0.01));
  }
  return { UP2: { dates, opens, highs, lows, closes } };
})();
/** Ranking's metrics, the ones the workbook holds (each name's `metrics`): a stored yield is a decimal. */
const RANK_SERIES: Record<string, (t: string) => number[]> = {
  "P/FFO FY2": (t) => series[t].map((v, i) => 12 + v / 40 + Math.cos(i / 30 + t.charCodeAt(1))),
  "P/AFFO FY2": (t) => series[t].map((v, i) => 15 + v / 30 + Math.sin(i / 45 + t.charCodeAt(0))),
  "Dividend Yield": (t) => series[t].map((v) => 4 / v),
};
/** A metric's value at a date index, the mean over `n` days ending there (the series ends on the axis' last day). */
const rankAt = (vals: number[], idx: number, n: number) => {
  const k = idx - (axis.length - vals.length), w = vals.slice(Math.max(0, k - n + 1), k + 1);
  return k < 0 || !w.length ? null : w.reduce((a, b) => a + b, 0) / w.length;
};
/** Templates saved on the Ranking page, as /api/ranking-templates answers them. */
const SAVED_RANKINGS = [{ id: 7, label: "Cheap and yielding", metrics: '["P/FFO FY2","Dividend Yield"]', showRevisions: 0, revMetric: "", metricWeights: '{"P/FFO FY2":2}', metricDirections: '{"P/FFO FY2":-1}' }];
const writes: string[] = [];
/** The Long/Short Book as the server holds it (lib/bookStore's pref); a test sets it before a run. */
let BOOK: Record<string, unknown> | null = null;
/** The Book's weighting choice for its two baskets (lib/bookBaskets' pref), and the index's weights today per scheme
 *  (POST /api/basket/weights' latest holdings; a scheme missing here is a server that can't give them). */
let BOOK_BASKETS: Record<string, unknown> | null = null;
const CAPS: Record<string, number> = { UP1: 6, UP2: 2, DN1: 1, MID: 3, SHORT: 1 };
const basketWeightsAnswer = (b: { tickers: string[]; weighting?: string }) => {
  if (b.weighting !== "fmp_cap_daily") return null;
  const tot = b.tickers.reduce((a, t) => a + (CAPS[t] ?? 0), 0);
  return { weighting: b.weighting, rebalance: "daily", sources: Object.fromEntries(b.tickers.map((t) => [t, "fmp"])), latest: { date: "2026-12-24", weights: Object.fromEntries(b.tickers.map((t) => [t, (CAPS[t] ?? 0) / tot])) }, asOf: null, point: null, holdings: null, schedule: [] };
};
/** Basket Performance's presets saved on the page (components/PagePresets' server pref). */
const BP_PRESETS = [
  { id: "p1", name: "Mine weekly", config: { sets: ["mine", "Auto Sect"], sortPeriod: "1W", sortCol: "breadth", sortDir: "asc", weighting: "equal", bench: "b-scratch", customStart: "", metric: "P/AFFO FY2", search: "zzz" } },
  { id: "p2", name: "Old FactSet", dataMode: "factset", config: { sets: ["Auto Sect"], sortPeriod: "6M" } },
  { id: "p3", name: "Bad start", config: { customStart: "soon" } },
];
/** Rates Forward: FRED's Treasury tenors (the 10-year is DGS10 above; the curve under it inverted, by a changing amount)
 *  and the 10-year's parts. The 7-year misses a day a week (the page reads a tenor as of a day). RF_OFF: ids left out. */
const RF_OFF = new Set<string>();
const RF_TENOR: Record<string, number> = { DGS1MO: 1 / 12, DGS3MO: 0.25, DGS6MO: 0.5, DGS1: 1, DGS2: 2, DGS3: 3, DGS5: 5, DGS7: 7 };
const tenorAt = (y: number, i: number) => 3 + Math.sin(i / 90) + (1 - y / 10) * (0.8 + 0.5 * Math.cos(i / 120));
/** Macro Regime: FRED's GDP by quarter (ending two quarters back, so GDPNow reads the quarter after), CPI and Fed
 *  funds by month, the HY and IG spreads by day, and GDPNow's last two months. Growth and inflation cycle at different
 *  speeds, so the regime moves through all four. RF_OFF leaves any of them out too. */
const MONTHS = [...new Set(axis.map((d) => `${d.slice(0, 7)}-01`))];
const QUARTERS = MONTHS.filter((m) => ["01", "04", "07", "10"].includes(m.slice(5, 7))).slice(0, -2);
const GDP = (() => { let l = 20000; return QUARTERS.map((time, q) => ({ time, value: +(l *= 1 + (0.02 + 0.03 * Math.sin(q / 2.2)) / 4).toFixed(1) })); })();
const CPI = (() => { let l = 300; return MONTHS.map((time, m) => ({ time, value: +(l *= 1 + (0.03 + 0.03 * Math.cos(m / 5)) / 12).toFixed(3) })); })();
const MACRO_FAKE: Record<string, () => { time: string; value: number }[]> = {
  GDPC1: () => GDP, CPIAUCSL: () => CPI,
  FEDFUNDS: () => MONTHS.map((time, m) => ({ time, value: +(4 + Math.sin(m / 10)).toFixed(2) })),
  BAMLH0A0HYM2: () => axis.map((time, i) => ({ time, value: +(3.5 + 0.5 * Math.sin(i / 50)).toFixed(2) })),
  BAMLC0A0CM: () => axis.map((time, i) => ({ time, value: +(1.2 + 0.2 * Math.sin(i / 70)).toFixed(2) })),
  GDPNOW: () => axis.slice(-40).map((time, i) => ({ time, value: +(1.5 + i / 40).toFixed(2) })),
};
/** The Ratings backtest: each name's Buy, Hold and Sell analyst counts (on only while its test runs, `g.__ratings`).
 *  Buy swings slowly between few and many, so Buy% visits loved and unloved, rising and falling; a day in 97 has no
 *  Hold count, so it has no Buy%. */
const RATINGS_OF = (t: string, n: number) => {
  const k = t.charCodeAt(0) % 7;
  const buy = Array.from({ length: n }, (_, i) => Math.round(8 + 6 * Math.sin(i / (70 + 9 * k) + k)));
  const hold = Array.from({ length: n }, (_, i) => (i % 97 === 50 ? null : Math.round(6 + 2 * Math.cos(i / 130))));
  const sell = Array.from({ length: n }, (_, i) => Math.max(0, Math.round(1 + 1.5 * Math.sin(i / 45))));
  return { "Buy Ratings": buy, "Hold Ratings": hold, "Sell Ratings": sell };
};
/** The Short Interest backtest: each name's short interest (on only while its test runs, `g.__si`), the workbook's every
 *  day bar one in 89, FINRA's held from one report to the next (a report every ten days, the first 30 days before its
 *  first). It swings slowly between little and much, so it visits high and low, rising and falling. */
const SI_OF = (t: string, n: number) => {
  const k = t.charCodeAt(1) % 5;
  const si = Array.from({ length: n }, (_, i) => (i % 89 === 40 ? null : +(5 + 3.5 * Math.sin(i / (60 + 11 * k) + k) + 0.6 * Math.sin(i / 17)).toFixed(3)));
  const finra = Array.from({ length: n }, (_, i) => (i < 30 ? null : +(4 + 3 * Math.cos((i - (i % 10)) / (75 + 7 * k))).toFixed(3)));
  return { "Short Interest%": si, "Short Interest% (FINRA)": finra };
};
/** The ratings counts and short interest at a date, as the pages' one batch scan reads them (dateIdx -1 = the last
 *  day), while their tests run; FLAT has neither. A short-interest change is the level less its level a report (10 days),
 *  1, 3 or 6 months before. */
const LATEST_EXTRA = (t: string, m: string, dateIdx: number): number | null => {
  const n = series[t]?.length ?? 0, k = (dateIdx < 0 ? axis.length - 1 : dateIdx) - (axis.length - n);
  if (!n || k < 0 || t === "FLAT") return null;
  if (g.__ratings && /^(Buy|Hold|Sell) Ratings$/.test(m)) return (RATINGS_OF(t, n) as Record<string, (number | null)[]>)[m][k] ?? null;
  if (g.__si && /^(Short Interest%|SI Δ)/.test(m)) {
    const lv = SI_OF(t, n)[m.includes("(FINRA)") ? "Short Interest% (FINRA)" : "Short Interest%"];
    if (m.startsWith("Short Interest%")) return lv[k] ?? null;
    const back = /Last Report/.test(m) ? 10 : / 1M/.test(m) ? 21 : / 3M/.test(m) ? 63 : 126;
    return lv[k] != null && lv[k - back] != null ? +(lv[k]! - lv[k - back]!).toFixed(3) : null;
  }
  return null;
};
/** Names off the workbook the hub holds (Sigma Snapshot's custom names and a list's outsiders). */
const off: Record<string, number[]> = { OFF1: walk(0.0003), OFF2: walk(-0.0002, 700) };
/** POSTs that only read: the batch of a metric's series, the bulk bars, the live quotes. */
const READ_POSTS = new Set(["/api/batch-series", "/api/yahoo-prices/bars", "/api/quotes/live", "/api/harsi-setup", "/api/batch-metrics", "/api/batch-trailing", "/api/batch-trailing-multi", "/api/performance/group"]);
/** A live quote: the last close moved by a name's own amount; none for MID. */
const quoteOf = (s: string) => { const c = series[s] ?? off[s]; return c && s !== "MID" ? { symbol: s, last: c[c.length - 1] * (1 + ((s.charCodeAt(1) % 9) - 4) / 100), previousClose: c[c.length - 1], regularMarketTime: "2026-12-24T21:00:00Z", marketState: "CLOSED" } : null; };
/** A day this many days from today (UTC), for the report columns' dates. */
const dayFrom = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } });
g.fetch = async (u: any, init?: RequestInit) => {
  const url = new URL(String(u), `${BASE}/`);
  const p = url.pathname;
  asked.push(p);
  if (init?.method && init.method !== "GET" && !READ_POSTS.has(p)) writes.push(`${init.method} ${p}`);
  if (p === "/api/classification-overrides") return json({ overrides: {} });
  // Workbook names hidden on the server, and the Global Universe's rows for names off the workbook (Rank Matrix).
  if (p === "/api/excluded-tickers/workbook") return json({ tickers: hiddenWb });
  if (p === "/api/global-universe/live") return json({ basis: "live", records: [{ ticker: "OFF1 GR", fdsTicker: "OFF1", subindustry: "Office", industry: "Office REITs", sector: "REIT" }, { ticker: "OFF2", subindustry: "Retail", sector: "REIT", listed: false }, { ticker: "OFF3", subindustry: "Office", sector: "REIT" }] });
  if (p === "/api/dates") return json(axis);
  const cbars = /^\/api\/chart-bars\/([^/]+)$/.exec(p)?.[1];
  if (cbars) return CHART_BARS[decodeURIComponent(cbars)] ? json(CHART_BARS[decodeURIComponent(cbars)]) : json({ error: "held on the workbook" }, 404);
  if (p === "/api/data/status") return json({ lastDate: axis.at(-1) });
  if (g.__guidance && p === "/api/metric-catalog") return json(GUIDE_CATALOG);
  if (g.__drivers && p === "/api/metric-catalog") return json(DRIVE_CATALOG);
  if (g.__drivers && p === "/api/fundamentals/periods") return json({ tickers: DRIVE_PERIODS });
  if (g.__guidance && p === "/api/fundamentals/periods") return json({ tickers: GUIDE_PERIODS });
  if (p === "/api/tickers") return json(Object.keys(series).map((ticker) => ({ ticker, name: ticker, sector: "REIT", subsector: SUBSECTOR[ticker], metrics: Object.keys(RANK_SERIES) })));
  // Ranking: every name's values at a date (averaged), a metric's trail for every name, the saved templates.
  if (p === "/api/batch-metrics") {
    const b = JSON.parse(String(init?.body ?? "{}"));
    return json({ data: Object.fromEntries(Object.keys(series).map((t) => [t, Object.fromEntries((b.metrics as string[]).map((m) => [m, RANK_SERIES[m] ? rankAt(RANK_SERIES[m](t), b.dateIdx, Math.max(1, b.avgDays || 0)) : LATEST_EXTRA(t, m, b.dateIdx)]))])) });
  }
  // The Heatmap's trailing values (its own-history reference): none held, so a peers reading is all it has.
  if (p === "/api/batch-trailing-multi") return json({ data: {} });
  if (p === "/api/batch-trailing") {
    const b = JSON.parse(String(init?.body ?? "{}"));
    return json({ data: Object.fromEntries(Object.keys(series).flatMap((t) => {
      if (!RANK_SERIES[b.metric]) return [];
      const vals = RANK_SERIES[b.metric](t), dates = axis.slice(-vals.length);
      const upTo = dates.filter((d) => !b.end || d <= b.end).length, from = Math.max(0, upTo - b.trailingDays);
      return [[t, { current: vals[upTo - 1] ?? null, values: vals.slice(from, upTo), dates: dates.slice(from, upTo) }]];
    })) });
  }
  if (p === "/api/ranking-templates") return json(SAVED_RANKINGS);
  if (/^\/api\/prefs\/reit-viz:pair-rank:snapshots(@\w+)?$/.test(decodeURIComponent(p))) return init?.method === "POST" ? json({ ok: true }) : json({ value: pairSnaps }); // mode-scoped
  if (/^\/api\/prefs\/reit-viz:bullbear:targets(@\w+)?$/.test(decodeURIComponent(p))) return json({ value: BB_TARGETS }); // mode-scoped
  if (decodeURIComponent(p) === "/api/prefs/reit-viz:book" && (!init?.method || init.method === "GET")) return json({ value: BOOK });
  if (decodeURIComponent(p) === "/api/prefs/reit-viz:book-baskets" && (!init?.method || init.method === "GET")) return json({ value: BOOK_BASKETS });
  if (decodeURIComponent(p) === "/api/prefs/reit-viz:basket-performance:presets" && (!init?.method || init.method === "GET")) return json({ value: BP_PRESETS });
  if (p === "/api/excluded-tickers/global") return json({ tickers: [] });
  if (p.startsWith("/api/prefs") || p.startsWith("/api/kv")) return json({ value: null });
  // One macro series, for Analogs' regime split and its macro conditions.
  if (p === "/data/macro/catalog.json") return json([{ id: "DGS10", label: "10-Year Treasury", category: "Rates", unit: "%", freq: "daily", cached: true }]);
  const fred = /^\/data\/macro\/(\w+)\.json$/.exec(p)?.[1];
  if (fred && RF_OFF.has(fred)) return json({ error: "left out" }, 404);
  if (fred && fred in RF_TENOR) return json(axis.flatMap((time, i) => (fred === "DGS7" && i % 5 === 3 ? [] : [{ time, value: +tenorAt(RF_TENOR[fred], i).toFixed(2) }])));
  if (fred && fred in MACRO_FAKE) return json(MACRO_FAKE[fred]());
  if (fred === "THREEFYTP10") return json(axis.map((time, i) => ({ time, value: +(0.5 + 0.4 * Math.sin(i / 60)).toFixed(4) })));
  if (fred === "THREEFY10") return json(axis.map((time, i) => ({ time, value: +(2.5 + Math.sin(i / 90) - 0.4 * Math.sin(i / 60)).toFixed(4) })));
  if (fred === "THREEFF10") return json(axis.map((time, i) => ({ time, value: +(3 + Math.sin(i / 90) + 0.01 * Math.sin(i / 7)).toFixed(4) })));
  if (p === "/data/macro/DGS10.json") return json(axis.map((time, i) => ({ time, value: 3 + Math.sin(i / 90) })));
  // SPY, Similar Setups' benchmark (off the workbook: its price cache), a saved list and that list's index.
  if (p === "/api/yahoo-prices/SPY") return json({ dates: axis, closes: spy });
  // Sigma Snapshot: a metric's series for every workbook name, a held name's prices, a list's outsiders in bulk, live quotes.
  if (p === "/api/batch-series") {
    const data: Record<string, Record<string, { i: number[]; v: number[] }>> = {};
    for (const [t, c] of Object.entries(series)) {
      data[t] = {};
      for (const m of JSON.parse(String(init?.body ?? "{}")).metrics as string[]) {
        const vals = /close/i.test(m) ? c : m === "P/FFO (FY1)" ? pfo[t] : m === "FFO FY1" ? FFO(t).ffo1 : m === "FFO FY2" ? FFO(t).ffo2 : RANK_SERIES[m]?.(t) ?? null;
        if (vals) data[t][m] = { i: vals.map((_, k) => axis.length - vals.length + k), v: vals };
      }
    }
    return json({ data });
  }
  const held = /^\/api\/yahoo-prices\/([A-Z0-9]+)$/.exec(p)?.[1];
  const heldBars = held ? off[held] ?? series[held] : undefined;
  if (heldBars) return json({ dates: axis.slice(-heldBars.length), closes: heldBars });
  if (p === "/api/yahoo-prices/bars") {
    const asks: string[] = JSON.parse(String(init?.body ?? "{}")).tickers;
    return json({ results: Object.fromEntries(asks.filter((x) => off[x]).map((x) => [x, { dates: axis.slice(-off[x].length), closes: off[x], adjCloses: off[x] }])), missing: asks.filter((x) => !off[x]) });
  }
  if (p === "/api/quotes/live") return json({ quotes: (JSON.parse(String(init?.body ?? "{}")).symbols as string[]).map(quoteOf).filter(Boolean), fetchedAt: "2026-12-24T21:05:00Z" });
  if (p === "/api/baskets") return json({ baskets: [{ id: "b-scratch", name: "Scratch", tickers: ["UP1", "MID", "DN1"] }] });
  // A metric's latest value per name (lib/wallData fetchLatestValues, a wall sorted by a metric): DN1 has none.
  if (decodeURIComponent(p) === "/api/metric/P/FFO FY2/latest") return json([{ ticker: "UP1", value: 1 }, { ticker: "mid", value: 3 }, { ticker: "DN1", value: null }, { ticker: "UP2", value: 2 }]);
  if (p === "/api/basket/weights") {
    const a = basketWeightsAnswer(JSON.parse(String(init?.body ?? "{}")).basket ?? { tickers: [] });
    return a ? json(a) : new Response("no weights", { status: 500 });
  }
  if (p === "/api/basket/ohlc") {
    const legs = (JSON.parse(String(init?.body ?? "{}")).basket?.tickers ?? []).map((x: string) => series[x]).filter(Boolean);
    return json(axis.map((date, i) => { const c = legs.reduce((a: number, l: number[]) => a + l[i], 0) / legs.length; return { date, open: c, high: c * 1.01, low: c * 0.99, close: c, volume: 3e6 }; }));
  }
  // Performance › Seasonal Patterns: the scan's rows for the workbook (each ask kept), and a name outside it scanned on
  // its own (the group loader).
  if (p === "/api/performance/seasonal-patterns") { seasonalAsks.push(Object.fromEntries(url.searchParams)); return json(SEASONAL_ROWS); }
  if (p === "/api/performance/group") {
    const b = JSON.parse(String(init?.body ?? "{}"));
    if (b.view === "seasonal") return json({ rows: SEASONAL_OFF.filter((r) => b.tickers.includes(r.ticker)), missing: b.tickers.filter((t: string) => !SEASONAL_OFF.some((r) => r.ticker === t)) });
  }
  // Performance › Regimes: today's state since a date, and each name's rank score in it (the regime-flip screen's read).
  if (p === "/api/performance/regimes") return json({ names: ["Rising", "Falling", "Flat"], nStates: 3, valid: [0, 1, 2], summary: { today: 1, since: axis[axis.length - 30] },
    rows: [{ ticker: "UP1", rankScore: 2, rankScoreRel: 1.5 }, { ticker: "DN1", rankScore: -1, rankScoreRel: -2 }, { ticker: "MID", rankScore: 0.5, rankScoreRel: null }] });
  // Price action's calendars: each workbook name's quarterly reports, and the macro prints.
  const eh = /^\/api\/earnings-history\/([A-Z0-9]+)$/.exec(p)?.[1];
  if (eh) return json({ rows: (series[eh] ? axis.filter((_, i) => i % 63 === 30) : []).map((date) => ({ date, time: "bmo", epsActual: 1, epsEstimated: 1, revenueActual: null, revenueEstimated: null })) });
  // Universe › Global's report columns: FMP's forward calendar (one name ahead, one date already past) and its last reports.
  if (p === "/api/earnings-calendar") return json([
    { symbol: "OFF1.DE", date: dayFrom(9), time: "bmo", epsEstimated: 0.42, confirmed: true, tickers: ["OFF1 GR"] },
    { symbol: "OFF3", date: dayFrom(-3), time: "amc", epsEstimated: 0.1, confirmed: false },
  ]);
  if (p === "/api/earnings-last") return json({ updatedAt: 1, stale: false, rows: [{ symbol: "OFF3", date: dayFrom(-3), time: "amc", epsActual: 0.11, epsEstimated: 0.1, revenueActual: null, revenueEstimated: null, tickers: ["OFF3"] }] });
  if (p === "/api/events") return json({ __macro__: { CPI: axis.filter((_, i) => i % 21 === 9) } });
  // Yield Correlation's spread: 600 days of 10y-2y (a slow wave and a drift), 5y-2y empty (no dataset yet).
  if (p === "/api/yc/spread-ta") {
    const which = url.searchParams.get("spread");
    if (which === "5y2y") return json({ data: [] });
    return json({ data: axis.slice(-600).map((time, i) => ({ time, value: +(0.5 + 0.4 * Math.sin(i / 23) + i / 2000 + (which === "10y5y" ? -0.3 : 0)).toFixed(4) })) });
  }
  const t = /^\/api\/ticker\/([A-Z0-9]+)$/.exec(p)?.[1];
  if (t && series[t]) {
    const c = series[t];
    // Re-rate's metrics too (a name's slim record: every metric it holds).
    const rerate = Object.fromEntries(Object.entries(RANK_SERIES).map(([m, f]) => [m, f(t)]));
    const { ffo1, ffo2 } = FFO(t);
    const analysts = g.__ratings && t !== "FLAT" ? RATINGS_OF(t, c.length) : {};
    const shorts = g.__si && t !== "FLAT" ? SI_OF(t, c.length) : {};
    return json({ dates: axis.slice(-c.length), metrics: { ...analysts, ...shorts, close: c, Close: c, Open: c, High: c.map((v) => v * 1.01), Low: c.map((v) => v * 0.99), Volume: c.map(() => 1e6), "P/FFO (FY1)": pfo[t].slice(-c.length), ...rerate, "FFO FY1": ffo1, "FFO FY2": ffo2, "FY2 FFO Growth": GROWTH(t, c.length), ...(GUIDE[t] ?? {}), ...(g.__drivers ? DRIVE[t] ?? {} : {}) } });
  }
  return json({ error: "not stubbed" }, 404);
};

let run: (spec: any) => Promise<any>;
let validate: (spec: any) => Promise<any>;
let order: typeof import("@/lib/pairRankAlert").runPairRankOrder;
before(async () => {
  await engineOnNode();
  run = (await import("../server/alerts/pageRuns")).PAGE_RUNS["research-pair-rank"] as typeof run;
  validate = (await import("../server/alerts/pageRuns")).PAGE_RUNS["research-pair-rank-validate"] as typeof run;
  order = (await import("@/lib/pairRankAlert")).runPairRankOrder;
});

// ── Pair Rank's settings: one module, the page's and the connector's ──

test("Pair Rank's settings are the page's: defaults, presets, the run's settings", () => {
  const page = fs.readFileSync("client/src/pages/PairRank.tsx", "utf8");
  assert.match(page, /from "@\/lib\/pairRankSettings"/);
  assert.match(page, /const DEFAULT_CFG: PairRankConfig = PAIR_RANK_DEFAULTS;/, "the page's defaults are the module's");
  assert.ok(page.includes("getSpec={() => pairRankScreenSpec({ cfg, within, canRun, levelLabel: pairingLevelLabel, scope, specs: activeSpecs, presetLabel, pairing })}"), "Alert me is the module's");
  assert.match(fs.readFileSync("client/src/lib/pairRankSettings.ts", "utf8"), /const runCfg = runCfgOf\(cfg, within\);/, "Alert me hands the nightly run the module's settings");
  for (const gone of [/isPercentMetric\(cfg\.basis\) \? "spread"/, /Math\.max\(cfg\.confMin, WITHIN_CONF_MIN\)/, /const NON_PRICE_FAMILIES/, /interface PairRankConfig/]) assert.doesNotMatch(page, gone, `the page no longer writes ${gone} itself`);

  assert.equal(PAIR_RANK_DEFAULTS.presetId, JUDGE_PRESETS[0].id);
  assert.deepEqual(presetSpecs(PAIR_RANK_DEFAULTS), { rawSpecs: JUDGE_PRESETS[0].specs, presetLabel: JUDGE_PRESETS[0].label });
  assert.equal(presetSpecs({ presetId: "custom", customSpecs: [] }).presetLabel, "Custom composite");
  const relval = JUDGE_PRESETS.find((p) => p.basis === "multiple")!;
  assert.deepEqual(presetPatch({ basis: "close" }, relval.id), { presetId: relval.id, tau: relval.tau, confMin: relval.confMin, basis: PRESET_MULTIPLE }, "a valuation preset moves a price run onto the multiple");
  assert.equal(presetPatch({ basis: "EV/EBITDA (FY1)" }, relval.id)!.basis, "EV/EBITDA (FY1)", "and keeps a multiple already picked");
  assert.equal(presetPatch({ basis: "P/FFO (FY1)" }, "trend")!.basis, "close", "a price preset goes back to price");
  assert.equal(presetPatch({ basis: "close" }, "nope"), null);

  assert.equal(confMinOf({ confMin: 0 }, true), WITHIN_CONF_MIN, "within, a no-pair cell never counts as decided");
  assert.equal(confMinOf({ confMin: 0 }, false), 0);
  assert.equal(basisModeOf({ basisMode: "auto", basis: "close" }), "ratio");
  assert.equal(basisModeOf({ basisMode: "spread", basis: "close" }), "spread");
  assert.equal(ladderOf({ mode: "single", ladder: PAIR_RANK_DEFAULTS.ladder }), null);
  assert.deepEqual(ladderOf({ mode: "ladder", ladder: { rungs: ["daily", "weekly"], rule: "stack" } }), { rungs: ["weekly", "daily"], rule: "stack" }, "top rung first");
  assert.equal(ladderOf({ mode: "ladder", ladder: { rungs: ["daily"], rule: "ladder" } }), null, "one rung is no ladder");

  // What the page built inline before the move, for a ladder within groups.
  const cfg = { ...PAIR_RANK_DEFAULTS, mode: "ladder" as const, ladder: { rungs: ["daily" as const, "weekly" as const], rule: "ladder" as const }, partial: true, confMin: 0 };
  assert.deepEqual(runCfgOf(cfg, true), {
    aggregation: "mean", tau: 0.1, confMin: WITHIN_CONF_MIN, freq: "weekly", basis: "close", basisMode: "ratio", minBars: 126,
    combine: PAIR_RANK_DEFAULTS.combine, ladder: { rungs: ["weekly", "daily"], rule: "ladder" }, partial: true,
  });
  assert.equal("ladder" in runCfgOf(PAIR_RANK_DEFAULTS, false), false);

  const tax = computeClassTaxonomy(Object.keys(series).map((ticker) => ({ ticker, sector: "REIT", subsector: SUBSECTOR[ticker] } as any)));
  const within = pairingOf({ pairing: { mode: "within", level: "subsector", minGroup: 0 } }, tax);
  assert.deepEqual(within, { mode: "within", level: "subsector", minGroup: 2 }, "at least two a group");
  const scope = scopeOf(["UP1", "FLAT", "DN1", "UP2", "DN2", "NOPE"], within, (t) => SUBSECTOR[t] ?? "");
  assert.deepEqual(scope.legs, ["DN1", "DN2", "UP1", "UP2"], "a group of one and a name without a value are left out");
  assert.deepEqual(skippedOf(["UP1", "FLAT", "DN1", "UP2", "DN2", "NOPE"], scope.legs, (t) => SUBSECTOR[t] ?? "", true), { small: ["FLAT"], unclassified: ["NOPE"] });
  assert.equal(canRunOf(PAIR_RANK_DEFAULTS, { legs: ["A", "B"], partition: null }, false), false, "all pairs needs three names");

  assert.match(priceGateOf(relval.specs, "P/FFO (FY1)")!, /Price-only names have no "P\/FFO \(FY1\)"/);
  assert.equal(priceGateOf(JUDGE_PRESETS[0].specs, "close"), null, "a price preset judges price-only names");
  const valueJudge = ["relZ", "relPct", "levelDiff"].map((id) => getJudge(id)).find((j) => j?.defaultSeries);
  if (valueJudge) assert.deepEqual(addedJudge(valueJudge.id, valueJudge).series, valueJudge.defaultSeries, "a value judge comes with the series it was made for");
  assert.deepEqual(addedJudge("mom", getJudge("mom")), { id: "mom", weight: 1, sign: 1 });
});

// ── research-pair-rank: the page's run with its derived numbers ──

test("research-pair-rank ranks every pair on the page's own run, with each name's record", async () => {
  const names = ["UP1", "UP2", "MID", "DN1", "DN2", "FLAT", "SHORT"];
  writes.length = 0;
  const out = await run({ legs: names, cfg: {}, calls: 5 });
  assert.equal(out.presetLabel, JUDGE_PRESETS[0].label, "the page's default preset");
  assert.deepEqual(out.judges.map((j: any) => j.id), JUDGE_PRESETS[0].specs.map((s) => s.id));
  assert.ok(out.judges.every((j: any) => typeof j.label === "string" && j.label !== j.id), "each judge by its page label");
  assert.deepEqual(out.dropped, ["SHORT"], "under the page's 126 bars, said, not ranked");
  assert.equal(out.asked, 7);
  assert.equal(out.ranked, 6);
  assert.deepEqual(out.rows.map((r: any) => r.place), [1, 2, 3, 4, 5, 6]);
  for (const r of out.rows) assert.equal(r.wins + r.losses + r.neutral, 5, `${r.t}: every other name once`);
  // The order is the nightly's own (the same function without the page's derived numbers).
  const plain = await order(names, runCfgOf(PAIR_RANK_DEFAULTS, false), JUDGE_PRESETS[0].specs);
  assert.deepEqual(out.rows.map((r: any) => r.t), plain.order);
  assert.deepEqual(out.rows.map((r: any) => r.score), plain.scores.map((v) => +v.toPrecision(6)));
  assert.equal(out.rows[0].t, "UP1", "the strongest trend leads");
  assert.equal(out.rows.at(-1).t, "DN2");
  assert.ok(out.calls.length > 0 && out.calls.length <= 5);
  for (let i = 1; i < out.calls.length; i++) assert.ok(out.calls[i - 1].s >= out.calls[i].s, "strongest call first");
  assert.ok(out.calls.every((c: any) => names.includes(c.a) && names.includes(c.b) && c.s > 0), "a over b, by a positive margin");
  assert.ok(out.consistency > 0 && out.consistency <= 1);
  assert.equal(out.decidedPairs + out.neutralPairs, 15);
  assert.equal(out.lastDate, axis.at(-1));
  assert.deepEqual(writes, [], "a run writes nothing");
});

test("research-pair-rank within groups: the page's groups, places inside each, what was left out", async () => {
  const out = await run({ legs: ["UP1", "MID", "DN1", "UP2", "DN2", "FLAT"], cfg: { within: { level: "subsector" } } });
  assert.deepEqual(out.settings.within, { level: "subsector", minGroup: 2 });
  assert.deepEqual(out.leftOut, { small: ["FLAT"], unclassified: [] });
  assert.deepEqual(out.groups.map((x: any) => [x.label, x.size]), [["Office", 3], ["Retail", 2]]);
  assert.deepEqual(out.rows.map((r: any) => [r.group, r.place, r.t]), [["Office", 1, "UP1"], ["Office", 2, "MID"], ["Office", 3, "DN1"], ["Retail", 1, "UP2"], ["Retail", 2, "DN2"]]);
  for (const r of out.rows) assert.equal(r.wins + r.losses + r.neutral, r.groupSize - 1, `${r.t}: its group-mates only`);
  assert.ok(out.rows.every((r: any) => typeof r.pooled === "number" && r.pooled > 0), "the pooled place across groups");
  assert.equal(out.settings.confMin >= WITHIN_CONF_MIN, true);
});

test("research-pair-rank: presets, judges and ladders as the page takes them, and its refusals", async () => {
  const rev = await run({ legs: ["UP1", "UP2", "MID", "DN1"], cfg: { presetId: "reversion" } });
  assert.equal(rev.presetLabel, JUDGE_PRESETS.find((p) => p.id === "reversion")!.label);
  assert.equal(rev.settings.confMin, JUDGE_PRESETS.find((p) => p.id === "reversion")!.confMin, "the preset's own confidence floor");
  const val = await run({ legs: ["UP1", "UP2", "MID", "DN1"], cfg: { presetId: "relval" } });
  assert.equal(val.settings.basis, PRESET_MULTIPLE, "a valuation preset reads the multiple");
  assert.equal(val.ranked, 4);
  const custom = await run({ legs: ["UP1", "UP2", "MID", "DN1"], cfg: { judges: [{ id: "mom", params: { l1: 21 } }, { id: "rsi", sign: -1, weight: 0.5 }] } });
  assert.equal(custom.presetLabel, "Custom composite");
  assert.deepEqual(custom.judges.map((j: any) => [j.id, j.weight, j.sign, j.params ?? null]), [["mom", 1, 1, { l1: 21 }], ["rsi", 0.5, -1, null]]);
  // A saved composite, as the page's Load sets it: its judges as the custom ones, its combine over the defaults.
  const comp = await run({ legs: ["UP1", "UP2", "MID", "DN1"], cfg: { composite: { specs: [{ id: "mom", weight: 2, sign: -1, params: { l1: 21 } }, { id: "rsi", weight: 1, sign: 1 }], combine: { rule: "vote", minAgree: 0.5 } } } });
  assert.equal(comp.presetLabel, "Custom composite");
  assert.deepEqual(comp.judges.map((j: any) => [j.id, j.weight, j.sign, j.params ?? null]), [["mom", 2, -1, { l1: 21 }], ["rsi", 1, 1, null]]);
  assert.deepEqual(comp.settings.combine, { rule: "vote", minAgree: 0.5, voteTau: 0.1 });
  // One with a builder judge (the connector's save_pair_composite `starter` / `saved`), as the page's "+ starter / my
  // judges…" adds it: the run makes its judge from the pipe, under the judge's own name.
  const fade = STARTER_JUDGES.find((x) => x.id === "pct8020")!;
  const fadeSpec = pipeJudgeSpec({ ...fade.pipe, name: fade.label }, fade.sign);
  const built = await run({ legs: ["UP1", "UP2", "MID", "DN1"], cfg: { composite: { specs: [{ id: "mom", weight: 1, sign: 1 }, fadeSpec] } } });
  assert.deepEqual(built.judges.map((j: any) => [j.id, j.label, j.sign]), [["mom", "Ratio momentum", 1], [fadeSpec.id, fade.label, -1]]);
  assert.equal(built.ranked, 4);
  const lad = await run({ legs: ["UP1", "UP2", "MID", "DN1"], cfg: { ladder: { rungs: ["daily", "weekly"] } } });
  assert.equal(lad.rungCount, 2);
  assert.deepEqual(lad.settings.ladder.rungs, ["weekly", "daily"]);
  assert.ok(lad.rows.some((r: any) => typeof r.aligned === "number"), "how many rungs agree with the top one");

  await assert.rejects(run({ legs: ["UP1", "UP2"], cfg: {} }), /at least 3 names/);
  await assert.rejects(run({ legs: ["UP1", "UP2", "MID"], cfg: { presetId: "nope" } }), /no preset "nope": the page's presets are trend, reversion, breakout, relval/);
  await assert.rejects(run({ legs: ["UP1", "UP2", "MID"], cfg: { judges: [{ id: "nope" }] } }), /no judge "nope": the page's judges are mom \(Ratio momentum\)/);
  await assert.rejects(run({ legs: ["UP1", "UP2", "MID"], cfg: { judges: [{ id: "mom", params: { zz: 1 } }] } }), /judge mom has no setting zz: its settings are l1 \(63\)/);
  await assert.rejects(run({ legs: ["UP1", "UP2", "MID", "OFFBOOK"], cfg: { presetId: "relval" } }), /Price-only names have no "P\/FFO \(FY1\)".*\(1 of the names aren't workbook names\)/, "the page's price-only gate");
  await assert.rejects(run({ legs: ["UP1", "FLAT", "UP2"], cfg: { within: { level: "subsector" } } }), /no subsector group has 2 or more of these names/);
  await assert.rejects(run({ legs: ["UP1", "UP2", "MID"], cfg: { ladder: { rungs: ["daily"] } } }), /a ladder needs two bar sizes or more/);
});

// ── Pair Rank's Validate tab: lib/pairRankValidate, the page's walk-forward ──
test("research-pair-rank-validate: the page's walk-forward, its dates scored in one job as the page's slices score them", async () => {
  const names = ["UP1", "UP2", "MID", "DN1", "DN2", "FLAT", "SHORT"];
  writes.length = 0;
  const out = await validate({ legs: names, cfg: {}, years: 2 });
  assert.deepEqual([out.presetLabel, out.validated, out.dropped, out.years], [JUDGE_PRESETS[0].label, 6, ["SHORT"], 2]);
  assert.deepEqual([out.dates.count, out.dates.every, out.horizons], [24, "month-ends", ["1M", "3M"]], "two years of month-ends, the page's two horizons");
  assert.ok(out.dates.first < out.dates.last && out.dates.last <= axis.at(-1)!);
  assert.equal(out.entries.length, 1);
  const [e] = out.entries;
  assert.deepEqual([e.label, e.names, e.ranking.map((m: any) => m.horizon)], [JUDGE_PRESETS[0].label, 6, ["1M", "3M"]]);
  assert.ok(e.ranking[0].periods > 0 && typeof e.ranking[0].meanIc === "number" && typeof e.ranking[0].icT === "number");
  assert.ok(e.ranking[0].meanIc > 0, "names that keep their drift: the trend judge's ranking held");
  assert.ok(e.members.length >= 2 && e.members.every((m: any) => m.ranking.length === 2), "each member alone");
  assert.ok(e.fit && e.fit.weights.length === e.fit.members.length && e.fit.signs.every((x: number) => x === 1 || x === -1), "the fitted weights' proposal");
  assert.deepEqual(Object.keys(e.pairBook.horizons[0].ic).sort(), ["direct", "excess", "implied"]);
  assert.deepEqual(e.pairBook.topKs, [10, 25]);
  assert.deepEqual(writes, [], "a validation writes nothing");

  // The page scores the dates on its workers in slices; the run, in one job a group: the same numbers.
  const V = await import("@/lib/pairRankValidate");
  const R = await import("@/lib/pairRank");
  const { loadPairSeries } = await import("@/lib/pairRankSeries");
  const closes = new Map<string, Array<{ time: string; value: number }>>();
  for (const t of names) closes.set(t, await loadPairSeries(t, "close", "ratio", "daily"));
  const cfg = { ...PAIR_RANK_DEFAULTS };
  const { usable, valGroups } = V.validationScope(names, closes, cfg, null);
  const panel = R.buildPanel(usable, closes, true);
  const endIdxs = V.validationDates(panel, cfg, 2);
  const [set] = V.validationSets(cfg, false, false, presetSpecs(cfg).presetLabel, presetSpecs(cfg).rawSpecs, confMinOf(cfg, false));
  const outs = V.validationJobs(valGroups, endIdxs, 3).map((job) => ({ gi: job.gi, r: R.scorePairsAtDates(V.validationPayload(panel, null, job, set, cfg, R.DEFAULT_COMBINE)) }));
  const page = V.validationEntry({ set, outs, valGroups, usable, within: false, levelLabel: "", panel, returnSeries: panel.series, cfg, combineCfg: R.DEFAULT_COMBINE, ms: 0 });
  assert.deepEqual(e.ranking.map((m: any) => [m.meanIc, m.icT, m.annSpread]), page.wf.summaries.map((m) => [m.meanIc, m.icT, m.annSpread].map((v) => (v === null ? null : +v.toPrecision(6)))));
  assert.deepEqual(e.fit.weights, page.fit!.weights.map((v) => +v.toPrecision(6)));
});

test("research-pair-rank-validate: every preset, within groups, a multiple's price returns, and its refusals", async () => {
  const names = ["UP1", "UP2", "MID", "DN1", "DN2", "FLAT"];
  const all = await validate({ legs: names, cfg: {}, years: 1, allPresets: true });
  assert.deepEqual(all.entries.map((e: any) => e.presetId), JUDGE_PRESETS.filter((p) => p.basis === "close").map((p) => p.id), "every preset of the price basis");
  assert.deepEqual(all.entries.map((e: any) => e.confMin), JUDGE_PRESETS.filter((p) => p.basis === "close").map((p) => p.confMin), "each with its own floor");
  const icT = all.entries.map((e: any) => e.ranking[0].icT ?? -99);
  assert.equal(all.best, icT.indexOf(Math.max(...icT)), "the set the page opens first: the strongest 1M t");
  const grouped = await validate({ legs: [...names, "DN2"], cfg: { within: { level: "subsector" } }, years: 1 });
  assert.deepEqual(grouped.groups, [{ label: "Office", size: 3 }, { label: "Retail", size: 2 }]);
  assert.deepEqual(grouped.leftOut, { small: ["FLAT"], unclassified: [] });
  assert.ok(grouped.entries[0].confMin >= WITHIN_CONF_MIN);
  const val = await validate({ legs: names, cfg: { presetId: "relval" }, years: 1 });
  assert.equal(val.settings.basis, PRESET_MULTIPLE);
  assert.ok(val.entries[0].ranking[0].periods > 0, "judged on the multiple, held to the price returns that followed");

  await assert.rejects(validate({ legs: ["UP1", "UP2", "MID", "DN1"], cfg: {} }), /Need at least 5 legs to validate/);
  await assert.rejects(validate({ legs: names, cfg: { ladder: { rungs: ["daily", "weekly"] } } }), /the ladder's validation isn't in the connector yet/);
  await assert.rejects(validate({ legs: ["UP1", "MID", "DN1", "UP2", "DN2"], cfg: { minBars: 5000 } }), /Only 0 leg\(s\) have ≥5000 bars of "close"/, "the page's own refusal");
});

// ── Correlation: the page's tabs on lib/correlationEngine, lib/hrp and the dislocation scan ──
const pageRun = async (id: string, spec: unknown) => (await import("../server/alerts/pageRuns")).PAGE_RUNS[id](spec as any) as Promise<any>;
test("research-correlation-pair: the Pairwise tab's numbers, the page's own call", async () => {
  writes.length = 0;
  const out = await pageRun("research-correlation-pair", { a: "UP1", b: "up2", timeframes: true });
  assert.deepEqual([out.a, out.b, out.mode, out.window, out.freq, out.lag, out.sample], ["UP1:close", "UP2:close", "returns", 60, "daily", 0, "all"], "the tab's defaults");
  const E = await import("@/lib/correlationEngine");
  const page = await E.fetchPairwiseCorrelation("UP1:close", "UP2:close", 60, "returns", { lagBars: 0, startDate: "", extraWindows: [], freq: "daily" });
  assert.equal(out.summary.correlation, +page.summary.correlation.toPrecision(6));
  assert.equal(out.summary.observations, page.summary.observations);
  assert.equal(out.rolling.last, +page.rolling.at(-1)!.value.toFixed(4));
  assert.ok(out.rolling.month_ends.length > 0 && out.rolling.month_ends.length <= 24);
  assert.deepEqual(out.timeframes.map((t: any) => t.timeframe), ["hourly", "daily", "weekly", "monthly"]);
  assert.equal(out.timeframes[1].correlation, +page.summary.correlation.toFixed(4), "the TF pane's daily is the main call");
  assert.ok(out.lags.length > 0 && out.diagnostics.fisherCI.lower <= out.diagnostics.fisherCI.upper);
  const lagged = await pageRun("research-correlation-pair", { a: "UP1", b: "DN1", mode: "levels", window: 120, freq: "weekly", lag: 2, sample: "1y", extraWindow: 30 });
  assert.deepEqual([lagged.mode, lagged.window, lagged.freq, lagged.lag, lagged.sample, lagged.extraWindow.window], ["levels", 120, "weekly", 2, "1y", 30]);
  assert.ok(lagged.since && lagged.since > axis[0]);
  await assert.rejects(pageRun("research-correlation-pair", { a: "UP1", b: "BASKET:b1" }), /a basket leg \(BASKET:b1\) isn't taken here/);
  await assert.rejects(pageRun("research-correlation-pair", { a: "UP1", b: "UP2", mode: "ranks" }), /no mode "ranks": the page's modes are returns, changes, levels, sensitivity/);
  assert.deepEqual(writes, []);
});

test("research-correlation-matrix: the Matrix tab's path by the page's rule, its clusters and HRP weights", async () => {
  const names = ["UP1", "UP2", "MID", "DN1", "DN2", "FLAT"];
  const out = await pageRun("research-correlation-matrix", { specs: names, clusters: 2 });
  assert.deepEqual([out.path, out.mode, out.window, out.freq, out.names], ["matrix", "returns", 252, "daily", 6], "a small daily workbook matrix stays on the old path");
  const E = await import("@/lib/correlationEngine");
  const page = await E.fetchMatrixCorrelation(names.map((t) => `${t}:close`), "returns", "252", { transform: null, lagBars: 0 });
  assert.deepEqual(out.matrix, page.matrix.map((r) => r.map((v) => +v.toFixed(3))));
  assert.equal(out.clusters.length, 2);
  const weights = out.clusters.flatMap((c: any) => c.members.map((m: any) => m.hrpWeight));
  assert.ok(Math.abs(weights.reduce((s: number, v: number) => s + v, 0) - 1) < 1e-4, "HRP weights add to 1");
  const { hrpCluster } = await import("@/lib/hrp");
  const C = await import("@/lib/correlationRuns");
  const h = hrpCluster(page.matrix, await C.hrpVols(page.labels, "daily"), 2);
  assert.deepEqual(out.clusters.map((c: any) => c.members.map((m: any) => m.label)), h.clusters.map((cl) => cl.map((i) => page.labels[i])), "the panel's own clustering");
  const weekly = await pageRun("research-correlation-matrix", { specs: names, freq: "weekly" });
  assert.deepEqual([weekly.path, weekly.window, weekly.windowDays], ["group", 50, 252], "weekly bars are a group run, its lookback in weeks");
  assert.ok(weekly.highest.length > 0 && weekly.byName.length === 6);
  await assert.rejects(pageRun("research-correlation-matrix", { specs: ["UP1"] }), /two series or more/);
});

test("research-correlation-dislocation: the tab's scan on its settings", async () => {
  const names = ["UP1", "UP2", "MID", "DN1", "DN2", "FLAT"].map((t) => ({ ticker: t, inWorkbook: true, subindustry: SUBSECTOR[t] }));
  const out = await pageRun("research-correlation-dislocation", { names, mode: "breakdown" });
  assert.deepEqual([out.path, out.settings.mode, out.settings.window, out.settings.zThreshold, out.settings.anchorThreshold, out.settings.minBaselineCorr], ["scan", "breakdown", 60, 1.5, 0.75, 0.3], "the tab's defaults");
  assert.equal(out.totalPairs, 15);
  assert.ok(Array.isArray(out.rows) && out.found === out.rows.length);
  const weekly = await pageRun("research-correlation-dislocation", { names, mode: "spreadZ", base: "weekly", window: 1000 });
  assert.deepEqual([weekly.settings.baseTf, weekly.settings.window], ["weekly", 500], "clamped as the tab clamps");
  const crossTf = await pageRun("research-correlation-dislocation", { names, base: "weekly" });
  assert.equal(crossTf.settings.baseTf, undefined, "a weekly base is for the single-timeframe modes only");
  await assert.rejects(pageRun("research-correlation-dislocation", { names: names.slice(0, 1) }), /Need at least 2 tickers/);
  await assert.rejects(pageRun("research-correlation-dislocation", { names, mode: "nope" }), /no mode "nope"/);
});

// ── Analogs: the page's run on lib/analogsRun and lib/analogEngine ──
test("research-analogs: the page's run, its defaults, a regime split, and the page reads the same module", async () => {
  const page = fs.readFileSync("client/src/pages/Analogs.tsx", "utf8");
  assert.match(page, /from "@\/lib\/analogsRun"/);
  for (const call of [/await loadAnalogBars\(/, /await loadAnalogExtra\(/, /await analogRequest\(/, /defaultAnalogConfig\(\)/]) assert.match(page, call, `the page calls ${call}`);
  for (const gone of [/function pricesFor/, /function benchOn/, /ratioOhlcv\(o, b\)/, /const HORIZONS: Record/]) assert.doesNotMatch(page, gone, "moved out of the page");
  writes.length = 0;
  const run = (await import("../server/alerts/pageRuns")).PAGE_RUNS["research-analogs"];
  const out = await run({ ticker: "up1" });
  assert.equal(out.subject, "UP1");
  assert.deepEqual(out.conditions.map((c: any) => [c.measure, c.mode, c.width]), [["rsi", "near", 3], ["madist", "near", out.conditions[1].width]], "the page's two conditions");
  assert.deepEqual(out.horizons, ["1W", "2W", "1M", "3M", "6M", "1Y"]);
  assert.equal(out.asOf, axis.at(-1));
  assert.deepEqual(out.regime.names, ["Rising", "Falling"], "the page's regime (the 10-year's direction over 3 months) is on by default");
  // The run is runAnalogs on the module's request: the same numbers.
  const C = await import("@/lib/analogsRun");
  const { runAnalogs } = await import("@/lib/analogEngine");
  const cfg = { ...C.defaultAnalogConfig(), ticker: "UP1", conditions: out.conditions.map((c: any, i: number) => ({ id: `c${i}`, measure: c.measure, params: c.params, mode: c.mode, width: c.width, lo: null, hi: null, direction: c.direction })) };
  const series = await C.loadAnalogBars(cfg);
  const times = series.bars.map((b) => String(b.time));
  const extra = await C.loadAnalogExtra(cfg.conditions, "UP1", times);
  const { payload } = await C.analogRequest({ series, cfg, outcome: null, outcomePts: null, outcomeGate: null, regime: C.DEFAULT_REGIME, barTimes: times, horizons: C.ANALOG_HORIZONS.daily, extra });
  const ref = runAnalogs(payload);
  assert.equal(out.sets[0].episodes, ref.sets[0].episodes);
  assert.deepEqual(out.sets.map((x: any) => x.byHorizon["1M"].n), ref.sets.map((x) => x.rows[2].n));
  assert.deepEqual(out.sets.map((x: any) => x.byHorizon["1M"].median), ref.sets.map((x) => (x.rows[2].median == null ? null : +x.rows[2].median.toPrecision(6))));
  assert.equal(out.episodes.count, ref.episodes.length);
  assert.deepEqual(writes, []);
});

test("research-analogs: bar sizes, pairs, a benchmark, the regime off, and the page's refusals", async () => {
  const run = (await import("../server/alerts/pageRuns")).PAGE_RUNS["research-analogs"];
  const weekly = await run({ ticker: "UP1", freq: "weekly", bench: "MID", regime: null, conditions: [{ measure: "rsi", params: { period: 10 }, mode: "percentile", width: 15 }] });
  assert.deepEqual([weekly.freq, weekly.horizons[0], weekly.outcome, "regime" in weekly], ["weekly", "1W", "return less MID's", false]);
  assert.deepEqual(weekly.conditions[0].params, { period: 10 });
  assert.ok(weekly.asOf <= axis.at(-1)!, "finished weeks only");
  const pair = await run({ ticker: "UP1", pairB: "DN1", regime: null });
  assert.equal(pair.subject, "UP1/DN1");
  const macro = await run({ ticker: "UP1", regime: null, conditions: [{ measure: "macro", params: { series: "DGS10", change: 0 }, mode: "near", width: 0.5 }] });
  assert.equal(macro.conditions[0].name, "DGS10");
  assert.ok(Number.isFinite(macro.conditions[0].reading.today), "a macro reading on the bars");
  await assert.rejects(run({ ticker: "UP1", conditions: [{ measure: "nope" }] }), /no measure "nope": the page's are rsi\(period=14\), /);
  await assert.rejects(run({ ticker: "UP1", conditions: [{ measure: "rsi", mode: "wide" }] }), /no mode "wide" for rsi/);
  await assert.rejects(run({ ticker: "UP1", conditions: [{ measure: "rsi", mode: "range" }] }), /a range needs lo or hi/);
  await assert.rejects(run({ ticker: "UP1", conditions: [{ measure: "rsi", params: { length: 9 } }] }), /rsi has no setting length: it takes period/);
  await assert.rejects(run({ ticker: "NOPE" }), /No prices for NOPE\./);
  await assert.rejects(run({ ticker: "UP1", freq: "hourly" }), /no bar size "hourly"/);
});

// ── Similar Setups: the page's search on a name, a pair, a list's index or a group, through lib/similarSetupsRun ──

test("research-similar-setups: the page's search on a name, with its defaults, the module's own numbers", async () => {
  const page = fs.readFileSync("client/src/pages/SimilarSetups.tsx", "utf8");
  assert.match(page, /from "@\/lib\/similarSetupsRun"/);
  for (const call of [/await loadSimilarTarget\(/, /similarConsensus\(priceSeries, consensusPresets, algoParams\)/, /perTickerRow\(item, featSet, params, runMetrics\)/, /perTickerItems\(mode, \{/, /SIMILAR_SETUPS_CHOICES\.n\.map/, /React\.useState<number>\(SIMILAR_SETUPS_DEFAULTS\.n\)/]) {
    assert.match(page, call, `the page calls ${call}`);
  }
  for (const gone of [/function computeSetupResult/, /async function loadTargetSeries/, /const loadOne = /, /\[10, 20, 30, 50, 100\]\.map/, /const wtAvg = /]) assert.doesNotMatch(page, gone, "moved out of the page");
  writes.length = 0;
  const run = (await import("../server/alerts/pageRuns")).PAGE_RUNS["research-similar-setups"];
  const S = await import("@/lib/similarSetupsRun");
  const out = await run({ ticker: "up1" });
  assert.deepEqual([out.subject, out.mode, out.bars, out.spy, typeof out.volume], ["UP1", "single", axis.length, true, "boolean"]);
  assert.deepEqual(out.settings, { ...S.SIMILAR_SETUPS_DEFAULTS }, "the page's settings when nothing is asked");
  assert.deepEqual(out.features.map((f: any) => f.key).sort(), [...S.defaultSimilarFeatures()].sort(), "the page's six features");
  assert.equal(out.matched, S.SIMILAR_SETUPS_DEFAULTS.n, "KNN: the 20 nearest");
  // The run is the module's search on the module's series.
  const series = (await S.loadSimilarTarget({ mode: "single", singleTicker: "UP1", typedPair: "", basketSymbol: "", basket: null, industryTickers: [], industryLabel: "", pairA: "UP1", pairB: "" }))!;
  const ref = S.computeSetupResult(series, S.defaultSimilarFeatures(), { ...S.SIMILAR_SETUPS_DEFAULTS }, null)!;
  assert.equal(out.candidates, ref.total);
  assert.deepEqual(out.horizons["3M"].median, +ref.h3M!.median.toPrecision(6));
  assert.deepEqual(out.horizons["1Y"].up_usually, +ref.h1Y!.baseLong.toPrecision(6));
  assert.deepEqual(out.matches.map((m: any) => m.date), [...ref.matches].sort((a, b) => a.distance - b.distance).map((m) => m.date), "nearest first, as the page's table opens");
  assert.equal("weight" in out.matches[0], false, "a weight only for the kernel");
  assert.deepEqual(writes, []);
});

test("research-similar-setups: the consensus, a pair, a list's index, a group and its names, and the page's refusals", async () => {
  const run = (await import("../server/alerts/pageRuns")).PAGE_RUNS["research-similar-setups"];
  const S = await import("@/lib/similarSetupsRun");
  const cons = await run({ ticker: "UP1", consensus: true, algo: "kernel", n: 30, matches: 5 });
  assert.deepEqual(cons.consensus.presets.map((r: any) => r.preset), [...S.defaultConsensusPresets()]);
  assert.match(cons.consensus.verdict, /^(Strong|Moderate|Weak|Mixed)/);
  assert.equal(cons.matches.length, 5);
  assert.ok("weight" in cons.matches[0]);
  const pair = await run({ ticker: "UP1", pairB: "DN1" });
  assert.deepEqual([pair.subject, pair.mode, pair.volume], ["UP1 / DN1", "pair", false]);
  const typed = await run({ ticker: "UP1/DN1" });
  assert.deepEqual([typed.subject, typed.mode], ["UP1 / DN1", "single"]);
  const list = await run({ list: "scratch", perName: true });
  assert.deepEqual([list.subject, list.mode], ["Scratch", "basket"]);
  assert.deepEqual(list.per_name.map((r: any) => r.ticker).sort(), ["DN1", "MID", "UP1"]);
  const group = await run({ group: ["UP1", "MID", "DN1", "UP2", "SHORT"], perName: true, features: ["ret20", "rsi14", "volumeZ20"] });
  assert.deepEqual([group.mode, group.coverage], ["industry", { used: 5, total: 5 }]);
  assert.deepEqual(group.left_out, [{ key: "volumeZ20", label: group.left_out[0].label, why: "needs volume, which this series has none of" }], "the composite has no volume");
  const meds = group.per_name.map((r: any) => r.median["3M"]).filter((v: any) => v !== null);
  assert.deepEqual(meds, [...meds].sort((a: number, b: number) => b - a), "by median 3M, highest first");
  assert.equal(group.per_name.at(-1).note, "<252 bars (60)", "a name too short says so, last");
  const one = await S.perTickerRow({ kind: "single", ticker: "UP2" }, new Set(["ret20", "rsi14", "volumeZ20"]), { ...S.SIMILAR_SETUPS_DEFAULTS }, []);
  assert.equal(group.per_name.find((r: any) => r.ticker === "UP2").median["3M"], +one.med3M.toPrecision(6), "each name's row is the page's");
  await assert.rejects(run({}), /give one of: a ticker/);
  await assert.rejects(run({ ticker: "UP1", list: "Scratch" }), /give one of/);
  await assert.rejects(run({ ticker: "UP1", perName: true }), /the per-name run goes with a list or a group/);
  await assert.rejects(run({ list: "nope" }), /no saved list named "nope"/);
  await assert.rejects(run({ ticker: "UP1", features: ["rsi99"] }), /no feature "rsi99": the page's are smaDist20, smaDist50, .*dowSin, dowCos, moySin, moyCos, or a metric's as m:z252:<metric>/);
  await assert.rejects(run({ ticker: "UP1", algo: "lstm" }), /no algorithm "lstm": knn, kernel, dtw, regime/);
  await assert.rejects(run({ ticker: "UP1", n: 25 }), /n is one of 10, 20, 30, 50, 100/);
  await assert.rejects(run({ ticker: "UP1", consensus: true, presets: ["Nope"] }), /no preset "Nope"/);
  await assert.rejects(run({ ticker: "SHORT" }), /only 60 bars/);
  await assert.rejects(run({ ticker: "NOPE" }), /No data returned for this selection\./);
});

// ── The Setups Screener: the page's Run over a group, through lib/setupsScreenEngine ──

test("research-setups-screen: the page's Run on a group, its defaults, its table order, the module's own numbers", async () => {
  const page = fs.readFileSync("client/src/pages/SetupsScreener.tsx", "utf8");
  assert.match(page, /from "@\/lib\/setupsScreenDefaults"/);
  for (const call of [/await runSetupsScreen\(/, /await loadSetupsBench\(\)/, /withComposite\(results, selectedHorizon, consensusMode\)/, /sortSetupsRows\(filteredResults, sortCol, sortDir, selectedHorizon\)/, /topSetups\(resultsWithComposite, "long"\)/, /setupsPresetsMap\(consensusPresets\)/, /SETUPS_SCREEN_CHOICES\.n\.map/]) {
    assert.match(page, call, `the page calls ${call}`);
  }
  for (const gone of [/const BATCH = consensusMode \? 4 : 6;/, /fetchOhlcSeries\("SPY"\)/, /\[10, 20, 30, 50, 100\]\.map/, /case "hitLongEdge"/]) assert.doesNotMatch(page, gone, "moved out of the page");
  writes.length = 0;
  const run = (await import("../server/alerts/pageRuns")).PAGE_RUNS["research-setups-screen"];
  const E = await import("@/lib/setupsScreenEngine");
  const SD = await import("@/lib/setupsScreenDefaults");
  const names = ["UP1", "UP2", "MID", "DN1", "DN2", "FLAT", "SHORT", "NOPE"];
  const out = await run({ tickers: names.map((x) => x.toLowerCase()) });
  assert.deepEqual([out.names, out.horizon, out.bars, out.algorithm], [8, "3M", "daily", "KNN"]);
  assert.deepEqual(out.settings, { n: 20, dtwWindow: 60, kernelH: 0, regimeK: 5, exclusion: 252 }, "the page's settings when nothing is asked");
  assert.deepEqual(out.features, [...SD.defaultSetupsFeatures()]);
  assert.deepEqual(out.not_searched.map((r: any) => r.ticker).sort(), ["NOPE", "SHORT"], "too short and unknown aren't searched, with why");
  assert.ok(out.not_searched.every((r: any) => r.why), "each says why");
  // The run is the module's: the page's Run, composite and order.
  const ref = E.sortSetupsRows(E.withComposite(await E.runSetupsScreen({ tickers: names, consensusMode: false, enabled: SD.defaultSetupsFeatures(), presetsMap: {}, algo: "knn", algoParams: { n: 20, dtwWindow: 60, kernelH: 0, regimeK: 5 }, exclusion: 252, bars: "daily" }, await E.loadSetupsBench()), "3M", false), "composite", "desc", "3M");
  const refOk = ref.filter((r) => r.status === "ok");
  assert.deepEqual(out.rows.map((r: any) => r.ticker), refOk.map((r) => r.ticker));
  assert.deepEqual(out.rows.map((r: any) => r.composite), refOk.map((r) => (Number.isFinite(r.composite) ? +r.composite!.toPrecision(6) : null)));
  assert.equal(out.searched, 6);
  assert.deepEqual(out.top_long, E.topSetups(ref, "long").map((r) => r.ticker));
  assert.deepEqual(writes, []);
});

test("research-setups-screen: the consensus, weekly bars, an as-of date, a horizon, and the page's refusals", async () => {
  const run = (await import("../server/alerts/pageRuns")).PAGE_RUNS["research-setups-screen"];
  const cons = await run({ tickers: ["UP1", "DN1", "MID"], consensus: true, presets: ["Trend", "Momentum"], horizon: "1M", top: 2 });
  assert.deepEqual(cons.presets, ["Trend", "Momentum"]);
  assert.equal(cons.features, null);
  assert.equal(cons.rows.length, 2);
  assert.equal(cons.more, 1);
  assert.ok(["verdict", "agreement", "presets_valid"].every((k) => k in cons.rows[0]), "the consensus columns");
  assert.ok(!("p25" in (await run({ tickers: ["UP1"], horizon: "6M" })).rows[0]), "6M has no quartiles on the page");
  const weekly = await run({ tickers: ["UP1", "DN2"], bars: "weekly", asOf: axis.at(-300), algo: "regime", regimeK: 3 });
  assert.deepEqual([weekly.bars, weekly.asOf, weekly.algorithm], ["weekly", axis.at(-300), "Regime"]);
  await assert.rejects(run({}), /Universe is empty/);
  await assert.rejects(run({ tickers: ["UP1"], features: ["rsi99"] }), /no feature "rsi99"/);
  await assert.rejects(run({ tickers: ["UP1"], algo: "lstm" }), /no algorithm "lstm"/);
  await assert.rejects(run({ tickers: ["UP1"], n: 25 }), /n is one of 10, 20, 30, 50, 100/);
  await assert.rejects(run({ tickers: ["UP1"], bars: "hourly" }), /bars is daily or weekly/);
  await assert.rejects(run({ tickers: ["UP1"], horizon: "2Y" }), /horizon is one of 1M, 3M, 6M, 1Y/);
  await assert.rejects(run({ tickers: ["UP1"], consensus: true, presets: ["Nope"] }), /no preset "Nope"/);
});

test("research-sigma-snapshot: the page's live table on its own code, its defaults, and the page reads the same module", async () => {
  const page = fs.readFileSync("client/src/pages/eventlab/SigmaFamily.tsx", "utf8");
  assert.match(page, /from "@\/lib\/sigmaRun"/);
  assert.match(page, /from "@\/lib\/sigmaDefaults"/);
  for (const call of [/await loadSigmaRows\(/, /sigmaQuoteSymbols\(liveRows, splitPair\)/, /sigmaQuoteMap\(data, pairRowTickers, splitPair\)/, /withSigmaQuote\(row, quoteMap, horizonN, lookbackDays\)/,
    /sortSigmaRows\(liveRows, liveSort\)/, /sortSigmaRows\(periodRows, liveSort\)/, /sigmaSummary\(liveRows\)/, /sigmaPeriodRows\(liveRows, periodWindow, lookbackDays, lvl\)/]) {
    assert.match(page, call, `the page calls ${call}`);
  }
  for (const gone of [/interface LiveRow \{/, /const LOOKBACK_OPTIONS/, /const quoteMap = new Map/, /customPairs\s*\.filter\(\(p, i, a\)/, /const liveSummaryStats = React\.useMemo\(\(\) => \{/]) assert.ok(!gone.test(page), `moved out of the page: ${gone}`);
  writes.length = 0;
  const run = (await import("../server/alerts/pageRuns")).PAGE_RUNS["research-sigma-snapshot"];
  const R = await import("@/lib/sigmaRun");
  const D = await import("@/lib/sigmaDefaults");
  const out = await run({});
  assert.deepEqual([out.mode, out.bars, out.on, out.lookback, out.horizon, out.market_state, out.quotes_at], ["live", "daily", "price", D.DEFAULT_LOOKBACK_DAYS, D.DEFAULT_HORIZON_N, "CLOSED", "2026-12-24T21:05:00Z"]);
  assert.deepEqual(out.rows.map((r: any) => r.ticker).sort(), ["DN1", "DN2", "FLAT", "MID", "UP1", "UP2"], "the whole workbook when nothing is asked; a name shorter than the page loads is left out, as on the page");
  assert.deepEqual(out.sort, { by: "absSigmaMove", dir: "desc" });
  const abs = out.rows.filter((r: any) => r.sigma_move != null).map((r: any) => Math.abs(r.sigma_move));
  assert.deepEqual(abs, [...abs].sort((a, b) => b - a), "biggest move either way first");
  assert.equal(out.rows.at(-1).ticker, "MID", "no quote: no move, last");
  assert.equal(out.rows.at(-1).sigma_move, null);
  // The run is the module's: its rows, the quotes, each row's move.
  const io = { stale: () => false, analogHistoryRef: { current: new Map() }, customHistoryCache: { current: new Map() }, pairLegHistoryCache: { current: new Map() }, groupStop: { current: false }, needQuoteRefreshRef: { current: false }, setGroupLoad() {}, setCustomTickerError() {} };
  const base = (await R.loadSigmaRows({
    tickerList: Object.keys(series).map((ticker) => ({ ticker })), customTickers: [], customPairs: [], lookbackDays: 90, horizonN: 1, distLookback: D.DEFAULT_DIST_LOOKBACK, isPeriodMode: false, isEarningsMode: false,
    periodWindow: D.DEFAULT_PERIOD_WINDOW, freq: "daily", groupPriceOnly: [], isMetric: false, seriesMetric: "close", noMetricNote: "no close", mvMetric: "close", splitPair: () => [],
  }, io))!;
  const { pairRowTickers, symbols } = R.sigmaQuoteSymbols(base, () => []);
  const qm = R.sigmaQuoteMap({ quotes: symbols.map(quoteOf).filter(Boolean) }, pairRowTickers, () => []);
  const ref = R.sortSigmaRows(base.map((r) => R.withSigmaQuote(r, qm, 1, 90)), D.SIGMA_LIVE_SORT);
  const six = (v: number | null) => (v == null ? null : +v.toPrecision(6));
  assert.deepEqual(out.rows.map((r: any) => [r.ticker, r.sigma_move, r.percentile, r.vol_annual, r.change_today]), ref.map((r) => [r.ticker, six(r.sigmaMove), six(r.percentile), six(r.sigmaAnnualized), six(r.pctChange)]));
  assert.deepEqual(out.counts, R.sigmaSummary(ref));
  assert.ok(out.rows.filter((r: any) => r.sigma_move != null).length >= 5, "moves to read");
  assert.deepEqual(writes, []);
});

test("research-sigma-snapshot: period mode, weekly bars, a metric, pairs, names off the workbook, a list's outsiders, and the page's refusals", async () => {
  const run = (await import("../server/alerts/pageRuns")).PAGE_RUNS["research-sigma-snapshot"];
  const period = await run({ tickers: ["up1", "dn1"], mode: "period", period: 21, lookback: 252 });
  assert.deepEqual([period.mode, period.period, period.lookback, "market_state" in period], ["period", 21, 252, false]);
  assert.ok(period.rows.every((r: any) => r.sigma_move != null && !("change_today" in r)), "a closes-only move for each");
  const weekly = await run({ tickers: ["UP1", "UP2"], freq: "weekly", horizon: 5 });
  assert.equal(weekly.bars, "weekly");
  assert.ok(weekly.rows.every((r: any) => typeof r.vol_annual === "number"));
  const mixed = await run({ tickers: ["UP1", "OFF1", "NOPE"], pairs: ["up1/dn1"], list: { name: "Mixed", tickers: ["DN2", "OFF2", "GONE"] } });
  assert.deepEqual(mixed.rows.map((r: any) => r.ticker).sort(), ["DN2", "OFF1", "OFF2", "UP1", "UP1/DN1"]);
  assert.deepEqual(mixed.no_prices.sort(), ["GONE", "NOPE"], "names with no prices are named");
  const pair = mixed.rows.find((r: any) => r.ticker === "UP1/DN1");
  assert.ok(pair.sigma_move != null && Math.abs(pair.last - quoteOf("UP1")!.last / quoteOf("DN1")!.last) < 1e-6 * pair.last, "a pair is quoted from its legs");
  const metric = await run({ tickers: ["UP1", "DN1"], metric: "P/FFO (FY1)" });
  assert.ok(metric.on.startsWith("P/FFO (FY1)"));
  assert.equal("market_state" in metric, false, "no quotes on a metric");
  assert.ok(metric.rows.every((r: any) => r.sigma_move != null));
  const level = await run({ tickers: ["UP1"], metric: "P/FFO (FY1)", change: "level" });
  assert.notEqual(level.moves_in, metric.moves_in);
  await assert.rejects(run({ mode: "earnings" }), /mode is live or period/);
  await assert.rejects(run({ freq: "hourly" }), /bars is one of daily, weekly, monthly/);
  await assert.rejects(run({ lookback: 45 }), /lookback is one of 30, 60, 90, 180, 252, 504/);
  await assert.rejects(run({ horizon: 3 }), /horizon is one of 1, 5, 10, 21/);
  await assert.rejects(run({ mode: "period", period: 10 }), /period is one of 1, 5, 21, 42, 63/);
  await assert.rejects(run({ metric: "P/FFO (FY1)", change: "bp" }), /change is pct or level/);
  await assert.rejects(run({ sort: "nope" }), /sort is one of absSigmaMove/);
  await assert.rejects(run({ tickers: ["UP1"], metric: "Nope Metric" }), /no name here has a Nope Metric series/);
  await assert.rejects(run({ pairs: ["UP1"] }), /a pair is two names with a slash/);
});

const STUDY = { conditions: [] as any[], combinator: "AND" as const, barMode: "daily" as const, outcome: null };
test("research-price-action: the page's study on its own code, its defaults, and the page reads the same module", async () => {
  const page = fs.readFileSync("client/src/pages/eventlab/StudyFamily.tsx", "utf8");
  assert.match(page, /from "@\/lib\/priceActionRun"/);
  for (const call of [/loadStudySeries\(symbol, dates, baskets as any\[\]\)/, /await loadSingleInputs\(runConfig, loadAnySeries\)/, /singleStudy\(runConfig, \{ \.\.\.singleData, series: singleData\.series \}\)/,
    /await loadPairInputs\(runConfig as StudyAsk/, /pairStudy\(runConfig, \{ \.\.\.pairsData/, /await runCrossRows\(cfg, dates, /, /await runPairSetRows\(cfg, dates, loadAnySeries, /,
    /sortCrossRows\(filteredCrossResults, sortKey, sortDir, effRankHorizon\)/, /crossAggregateOf\(crossResults, horizons\)/]) {
    assert.match(page, call, `the page calls ${call}`);
  }
  for (const gone of [/interface CrossTickerResult \{/, /function ratioBundle\(/, /async function fetchMetricInputs\(/, /const withEvents = crossResults\.filter/, /for \(let i = 0; i < wbTickers\.length; i \+= batchSize\)/]) {
    assert.ok(!gone.test(page), `moved out of the page: ${gone}`);
  }
  // The condition vocabulary is pure (the connector's settings read it) and lib/eventSources still gives every name.
  const sc = fs.readFileSync("client/src/lib/studyConditions.ts", "utf8");
  assert.ok(!/^import (?!type )/m.test(sc), "studyConditions imports types only");
  assert.match(fs.readFileSync("client/src/lib/eventSources.ts", "utf8"), /export \* from "\.\/studyConditions"/);
  const C = await import("@/lib/studyConditions");
  const picker = page.slice(page.indexOf('data-testid="select-condition-type"'), page.indexOf("</SelectContent>", page.indexOf('data-testid="select-condition-type"')));
  assert.deepEqual(C.STUDY_CONDITION_TYPES, [...picker.matchAll(/<SelectItem value="([^"]+)"/g)].map((m) => m[1]), "the list is the page's Type picker, in its order");

  writes.length = 0;
  const run = (await import("../server/alerts/pageRuns")).PAGE_RUNS["research-price-action"];
  const R = await import("@/lib/priceActionRun");
  const out = await run({ ticker: "UP1" });
  assert.deepEqual([out.subject, out.mode, out.bars, out.combine, out.outcome], ["UP1", "single", "daily", "AND", "price"]);
  assert.deepEqual(out.horizons, ["1d", "5d", "20d", "60d"]);
  assert.equal(out.conditions.length, 1, "the page's new condition: an N-σ move");
  // The module's own study, on the page's new sigma condition.
  const ask = { ...STUDY, symbol: "UP1", conditions: [{ ...C.newStudyCondition("sigma"), id: "c1" }] };
  const load = (s: string) => R.loadStudySeries(s, axis, []);
  const inp = await R.loadSingleInputs(ask, load);
  const ref = R.singleStudy(ask, { ...inp, series: inp.series! });
  const six = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? null : +v.toPrecision(6));
  assert.equal(out.events, ref.events.length);
  assert.ok(out.events >= 5, "events to read");
  assert.deepEqual(out.stats.map((r: any) => [r.events, r.mean, r.median, r.share_up, r.baseline_mean]), ref.stats.map((st, i) => [st.count, six(st.mean), six(st.median), six(st.pUp), six(ref.baseline[i].mean)]));
  assert.deepEqual(out.recent_events.map((e: any) => e.date), ref.events.slice(-50).reverse().map((e) => e.date), "newest first, the 50 newest");
  assert.equal(out.more_events ?? 0, Math.max(0, ref.events.length - 50));
  // A calendar condition and a metric condition fire as the module's do.
  const earn = await run({ ticker: "UP1", conditions: [{ type: "earnings" }] });
  const eAsk = { ...STUDY, symbol: "UP1", conditions: [{ ...C.newStudyCondition("earnings"), id: "c1" }] };
  const eIn = await R.loadSingleInputs(eAsk, load);
  assert.equal(earn.events, R.singleStudy(eAsk, { ...eIn, series: eIn.series! }).events.length);
  assert.ok(earn.events >= 10, "the reports fire");
  const mc = { type: "metric", mcMetric: "P/FFO (FY1)", mcOp: "zLte", mcK: 1, mcWindow: 126 };
  const met = await run({ ticker: "UP1", conditions: [mc], combine: "OR" });
  const mAsk = { ...STUDY, combinator: "OR" as const, symbol: "UP1", conditions: [{ ...C.newStudyCondition("metric"), ...mc, id: "c1" } as any] };
  const mIn = await R.loadSingleInputs(mAsk, load);
  assert.equal(met.events, R.singleStudy(mAsk, { ...mIn, series: mIn.series! }).events.length);
  assert.equal(met.combine, "OR");
  assert.deepEqual(writes, []);
});

test("research-price-action: a group in the page's order, a pair, a set of pairs, other bars, an outcome, and the page's refusals", async () => {
  writes.length = 0;
  const run = (await import("../server/alerts/pageRuns")).PAGE_RUNS["research-price-action"];
  const R = await import("@/lib/priceActionRun");
  const C = await import("@/lib/studyConditions");
  const cond = [{ ...C.newStudyCondition("sigma"), sigma: 1.5, id: "c1" }];
  // The whole workbook: each name's study, the page's table by edge at 20 bars, the pooled summary.
  const all = await run({ conditions: [{ type: "sigma", sigma: 1.5 }] });
  assert.deepEqual([all.mode, all.ranked_at, all.names], ["group", "20d", Object.keys(series).length]);
  assert.deepEqual(all.sort, { by: "edge", dir: "desc" });
  const tickers = Object.keys(series).map((ticker) => ({ ticker, name: ticker }));
  const rows = (await R.runCrossRows({ tickers, conditions: cond, combinator: "AND", barMode: "daily" }, axis, { stale: () => false, crossStopRef: { current: false }, setCrossProgress: () => {}, setGroupLoad: () => {} }))!;
  assert.deepEqual(all.rows.map((r: any) => r.ticker), R.sortCrossRows(rows, "edge", "desc", 20).map((r) => r.ticker));
  const pooled = R.crossAggregateOf(rows, [1, 5, 20, 60])!;
  const six = (v: number) => (Number.isFinite(v) ? +v.toPrecision(6) : null);
  assert.deepEqual(all.pooled.map((p: any) => [p.names, p.average_mean, p.average_edge]), pooled.map((p) => [p.nTickers, six(p.avgMean), six(p.avgEdge)]));
  // Names off the workbook: the price store's bars, or why not.
  const off3 = await run({ tickers: ["UP1", "OFF1", "GONE"] });
  assert.deepEqual(off3.rows.map((r: any) => r.ticker).sort(), ["OFF1", "UP1"]);
  assert.deepEqual(off3.no_prices, ["GONE"]);
  const offE = await run({ tickers: ["UP1", "OFF1"], conditions: [{ type: "earnings" }] });
  assert.deepEqual(offE.rows.map((r: any) => r.ticker), ["UP1"]);
  assert.match(offE.off_workbook_left_out, /^1: "earnings" conditions need workbook data/);
  // A saved list is its names; a sort and a horizon of the page's.
  const byMean = await run({ list: { name: "Scratch", tickers: ["UP1", "MID", "DN1"] }, sort: "mean", dir: "asc", horizon: 5 });
  assert.deepEqual([byMean.names, byMean.ranked_at], [3, "5d"]);
  const means = byMean.rows.map((r: any) => r.mean).filter((v: any) => v != null);
  assert.deepEqual(means, [...means].sort((a, b) => a - b));
  // A pair's ratio, a set of pairs (one it can't load is skipped), weekly bars.
  const pair = await run({ ticker: "UP1", pairB: "DN1" });
  assert.deepEqual([pair.subject, pair.mode], ["UP1/DN1", "pair"]);
  const set = await run({ pairs: ["UP1/DN1", "UP2/OFF1", "MID/GONE"] });
  assert.equal(set.mode, "pairs");
  assert.deepEqual(set.rows.map((r: any) => r.pair).sort(), ["UP1/DN1", "UP2/OFF1"]);
  assert.deepEqual(set.skipped, ["MID/GONE"]);
  const wk = await run({ ticker: "UP1", bars: "weekly" });
  assert.deepEqual(wk.horizons, ["1w", "4w", "13w", "26w"]);
  assert.equal((await run({ tickers: ["UP1", "DN1"], bars: "monthly" })).ranked_at, "6mo", "20 isn't a monthly horizon: the page's third");
  // An outcome metric: its change, not price.
  const o = await run({ ticker: "UP1", outcome: "P/FFO (FY1)" });
  assert.equal(o.outcome, "P/FFO (FY1) (% change)", "the page's own label");
  assert.ok(o.events > 0);
  assert.deepEqual(writes, []);
  // The page's refusals.
  await assert.rejects(run({ ticker: "UP1", outcome: "P/FFO (FY1)", conditions: [{ type: "gap" }] }), /opening-gap trigger needs price opens/);
  await assert.rejects(run({ ticker: "UP1", pairB: "DN1", outcome: "P/FFO (FY1)" }), /a pair stays on its ratio's price/);
  await assert.rejects(run({ ticker: "UP1", pairB: "UP1" }), /a pair is two different names/);
  await assert.rejects(run({ ticker: "GONE" }), /no prices for GONE/);
  await assert.rejects(run({ conditions: [{ type: "nope" }] }), /condition 1: type is one of sigma, high52/);
  await assert.rejects(run({ conditions: [{ type: "sigma", sigmaDirection: "sideways" }] }), /condition 1: sigmaDirection is one of either, up, down/);
  await assert.rejects(run({ conditions: [{ type: "fundamental", fundMeasure: "nope" }] }), /fundMeasure is one of level/);
  await assert.rejects(run({ conditions: [{ type: "fundamental", fundConcept: "nope" }] }), /fundConcept "nope" is no concept/);
  await assert.rejects(run({ conditions: [{ type: "sigma" }, { type: "month", month: 13 }] }), /condition 2: month is 1 to 12/);
  await assert.rejects(run({ conditions: [{ type: "window", startMMDD: "1-1" }] }), /startMMDD is "MM-DD"/);
  await assert.rejects(run({ combine: "XOR" }), /combine is AND or OR/);
  await assert.rejects(run({ bars: "hourly" }), /bars is one of daily, weekly, monthly/);
  await assert.rejects(run({ sort: "nope" }), /sort is one of ticker, name, events/);
  await assert.rejects(run({ pairs: ["UP1/UP1"] }), /a pair is two different names with a slash/);
});

/** Seasonal windows around today, so the panel's look-ahead has something to find: MM-DD `d` days from now. The ones
 *  that should be found are live (begun, not ended): the page reads a month-day in today's year (lib/seasonalWindows
 *  checkWindowRelevance), so a window starting after New Year isn't "upcoming" in late December. */
const mmdd = (d: number) => { const t = new Date(Date.now() + d * 864e5); return `${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`; };
const sw = (from: number, to: number, avg: number, t: number) => ({ startMMDD: mmdd(from), endMMDD: mmdd(to), startLabel: mmdd(from), endLabel: mmdd(to), avgReturn: avg, winRate: 80, years: 10, tStat: t, medianReturn: avg });
const SEASONAL_ROWS = [
  { ticker: "UP1", name: "UP1", yearsOfData: 12, bullish: [sw(-2, 30, 4, 3), sw(120, 150, 2, 1)], bearish: [sw(200, 230, -3, -2.5)] },
  { ticker: "DN1", name: "DN1", yearsOfData: 12, bullish: [], bearish: [sw(-3, 25, -5, -4), sw(10, 30, -1, -2.1)] },
  { ticker: "UP2", name: "UP2", yearsOfData: 12, bullish: [sw(50, 80, 3, 2.2)], bearish: [] },
];
const SEASONAL_OFF = [{ ticker: "OFF1", name: "OFF1", yearsOfData: 8, bullish: [sw(-1, 20, 2, 2.4)], bearish: [] }];
const seasonalAsks: Record<string, string>[] = [];

const RM_NAMES = [...Object.keys(series), "OFF1", "OFF2"];
let hiddenWb: string[] = [];
let pairSnaps: unknown = null;
test("research-rank-matrix: the group as the page builds it (hidden names out, names off the workbook classified by the Global Universe)", async () => {
  const { matrixNames, PAGE_RUNS } = await import("../server/alerts/pageRuns");
  const got = await matrixNames(["UP1", "OFF1", "OFF2", "NOPE"]);
  assert.deepEqual(got.map((n) => [n.ticker, n.inWorkbook, n.group, n.levels.subsector, n.levels.industry]), [
    ["UP1", true, "", "Office", ""], ["OFF1", false, "Office", "", "Office REITs"], ["OFF2", false, "Retail", "", ""], ["NOPE", false, "", "", ""],
  ], "a workbook name its own classification; one off it its Global Universe row's, by FactSet code too, delisted rows included");
  await assert.rejects(PAGE_RUNS["research-rank-matrix"]({}), /8 names or more \(the page's rule\): 7 asked/, "the whole workbook");
  hiddenWb = ["FLAT"];
  try {
    assert.deepEqual((await matrixNames([])).map((n) => n.ticker), Object.keys(series).filter((t) => t !== "FLAT"), "a hidden name is out of the whole workbook, as on the page");
    assert.equal((await matrixNames(["FLAT"]))[0].inWorkbook, false);
  } finally { hiddenWb = []; }
});
test("research-rank-matrix: the page's Run, Agreement and order on its own code, and the page reads the same module", async () => {
  const page = fs.readFileSync("client/src/pages/RankMatrix.tsx", "utf8");
  assert.match(page, /from "@\/lib\/rankMatrixTable"/);
  for (const call of [/await runMatrixColumns\(names, S, want, \{/, /matrixInclude\(visible\.map\(\(c\) => c\.k\), levelCounts\)/, /shownRows\(rows, \{/, /await matrixExtraHistories\(px, names, S, vis, cols, extraHist, /,
    /matrixHists\(visible, cols, extra\)/, /matrixValidate\(hists, px, visible, include, minHave\)/]) {
    assert.match(page, call, `the page calls ${call}`);
  }
  for (const gone of [/function peerGroups\(/, /const settle = \(k: RMColKey/, /const VAL_YEARS = /, /const key = \(r: RMRow\)/]) assert.ok(!gone.test(page), `moved out of the page: ${gone}`);
  writes.length = 0;
  const run = (await import("../server/alerts/pageRuns")).PAGE_RUNS["research-rank-matrix"];
  const T = await import("@/lib/rankMatrixTable");
  const RR = await import("@/lib/rankMatrixRun");
  const RM = await import("@/lib/rankMatrix");
  const out = await run({ tickers: RM_NAMES });
  assert.equal(out.names, RM_NAMES.length);
  assert.deepEqual(out.columns.map((c: any) => c.column), RM.RM_COLUMNS.map((c) => c.k), "every column, in the page's order");
  assert.equal(out.columns.find((c: any) => c.column === "harsi").counted, false, "HARSI is shown, never counted");
  assert.deepEqual(out.sort, { by: "agreement", dir: "desc" });
  assert.deepEqual(out.no_prices, ["SHORT"], "a name with too few bars has no prices, as on the page");
  // The module's own Run, Agreement and order on the page's defaults.
  const names = RM_NAMES.map((ticker) => series[ticker]
    ? { ticker, inWorkbook: true, group: "", levels: { subindustry: "", industry: "", industryGroup: "", subsector: SUBSECTOR[ticker], sector: "REIT" } }
    : { ticker, inWorkbook: false, group: ticker === "OFF2" ? "Retail" : "Office", levels: ticker === "OFF2" ? { subindustry: "Retail", industry: "", industryGroup: "", subsector: "", sector: "REIT" } : { subindustry: "Office", industry: "Office REITs", industryGroup: "", subsector: "", sector: "REIT" } });
  const cols: any = {};
  await T.runMatrixColumns(names, RR.resolveSettings(false), new Set(RM.RM_COLUMNS.map((c) => c.k)), { prog: () => {}, isCancelled: () => false, done: (k, c) => { cols[k] = c; }, failed: () => {}, prices: () => {} });
  const visible = RM.RM_COLUMNS.map((c) => c.k);
  const rows = RM.buildMatrix(RM_NAMES, visible.map((k) => cols[k]).filter(Boolean), T.matrixInclude(visible, true), 3);
  const ref = T.shownRows(rows, { onlySplits: false, sort: { k: "agreement", dir: -1 } });
  assert.deepEqual(out.rows.map((r: any) => [r.ticker, r.agreement]), ref.map((r) => [r.name, r.agreement == null ? null : +r.agreement.toFixed(1)]));
  assert.ok(out.rows.filter((r: any) => r.agreement != null).length >= 5, "Agreement to read");
  assert.ok(Object.keys(cols).length >= 4, "columns that ran");
  assert.deepEqual(writes, []);
});

test("research-rank-matrix: some columns, a sort, splits only, Validate, and the page's refusals", async () => {
  writes.length = 0;
  const run = (await import("../server/alerts/pageRuns")).PAGE_RUNS["research-rank-matrix"];
  const three = await run({ tickers: RM_NAMES, columns: ["seasonal", "strength", "level"], sort: "strength", dir: "asc", validate: true, minHave: 2 });
  assert.deepEqual(three.columns.map((c: any) => c.column), ["strength", "seasonal", "level"], "the page's order, not the asking order");
  const pcts = three.rows.map((r: any) => r.strength?.percentile).filter((v: any) => v != null);
  assert.deepEqual(pcts, [...pcts].sort((a, b) => a - b), "lowest strength first");
  assert.ok(three.validate.months > 0, "every column shown has a history: the page's test");
  assert.equal(three.validate.forward_bars, 21);
  assert.deepEqual(three.validate.columns.map((c: any) => c.column), ["strength", "seasonal", "level"]);
  const off = await run({ tickers: RM_NAMES, columns: ["strength", "level"], levelCounts: false, minHave: 1 });
  assert.deepEqual(off.columns.map((c: any) => c.counted), [true, false], "level left out of Agreement");
  const splits = await run({ tickers: RM_NAMES, columns: ["strength", "seasonal", "level"], onlySplits: true, minHave: 2 });
  assert.ok(splits.rows.length <= splits.splits);
  const lacking = await run({ tickers: RM_NAMES, validate: true });
  assert.match(lacking.validate.not_run, /no month-end history for /, "a column with no history: the page's test can't run, and says which");
  assert.deepEqual(writes, []);
  await assert.rejects(run({ tickers: ["UP1", "UP2"] }), /8 names or more/);
  await assert.rejects(run({ tickers: RM_NAMES, columns: ["nope"] }), /columns are strength, earnings/);
  await assert.rejects(run({ tickers: RM_NAMES, columns: ["strength", "level"], minHave: 3 }), /min_have is a whole number from 1 to the columns shown \(2\)/);
  await assert.rejects(run({ tickers: RM_NAMES, sort: "course" }), /sort is one of agreement, split, name/);
  await assert.rejects(run({ tickers: RM_NAMES, dir: "up" }), /dir is asc or desc/);
});

const SNAP = { id: "s1", date: "2026-12-20", presetLabel: "Direct", order: ["UP1", "DN1", "UP2", "DN2"], book: { d: ["UP1>DN1", "DN2>UP2", "GONE>UP1"] } };
test("research-rank-matrix-pairs: the tab's Run, consensus and order on its own code, and the tab reads the same module", async () => {
  const tab = fs.readFileSync("client/src/components/rankMatrix/PairMatrixTab.tsx", "utf8");
  assert.match(tab, /from "@\/lib\/pairMatrixTable"/);
  for (const call of [/matrixPairs\(names, peers, snap\)/, /await runPairColumns\(names, pairs, snap, \{/, /pairRows\(cols\)/, /shownPairRows\(rows, \{ minHave, onlyConflict, sort, chart: chartSpread \}\)/,
    /await pairExtraHistories\(px, pairsRef\.current, extra, /, /pairHists\(cols, extra\)/, /pairValidate\(hists, px, minHave\)/]) assert.match(tab, call, `the tab calls ${call}`);
  for (const gone of [/scopePairs\(/, /colDisloc\(/, /validatePairMatrix\(/, /const key = \(r: PMRow\)/]) assert.ok(!gone.test(tab), `moved out of the tab: ${gone}`);
  const worker = fs.readFileSync("client/src/workers/dislocRank.worker.ts", "utf8");
  assert.match(worker, /result = pairsNow\(series, /); assert.match(worker, /result = pairsHistory\(series, /);
  assert.match(fs.readFileSync("server/alerts/browserStandIns.ts", "utf8"), /g\.__vizServerThread = true;/);
  writes.length = 0; pairSnaps = [SNAP];
  try {
    const run = (await import("../server/alerts/pageRuns")).PAGE_RUNS["research-rank-matrix-pairs"];
    const T = await import("@/lib/pairMatrixTable");
    const { matrixNames } = await import("../server/alerts/pageRuns");
    const out = await run({ tickers: RM_NAMES, peers: "any" });
    assert.equal(out.pairs, 36, "every two of nine names");
    assert.deepEqual(out.pair_book, { date: "2026-12-20", preset: "Direct", legs: 4 });
    assert.equal(out.columns.find((c: any) => c.column === "book").calls, 2, "the Pair Book's pairs in the group");
    assert.deepEqual(out.sort, { by: "consensus", dir: "desc" });
    // The module's own Run, rows and order on the tab's defaults.
    const names = await matrixNames(RM_NAMES);
    const snaps = await (await import("@/lib/pairMatrixRun")).listBookSnaps();
    const pairs = T.matrixPairs(names, "any", snaps[0]);
    const cols: any = {};
    await T.runPairColumns(names, pairs, snaps[0], { prog: () => {}, isCancelled: () => false, book: (c) => { cols.book = c; }, done: (k, c) => { cols[k] = c; }, failed: () => {}, prices: () => {} });
    const ref = T.shownPairRows(T.pairRows(cols), { minHave: 2, onlyConflict: false, sort: { k: "consensus", dir: -1 } });
    assert.deepEqual(out.rows.map((r: any) => [r.pair, r.consensus?.long ?? null]), ref.map((r) => [`${r.a}/${r.b}`, r.consensus?.long ?? null]));
    assert.ok(out.rows.length >= 5, "pairs to read");
    assert.ok(["disloc", "seasonal", "earnings"].filter((k) => cols[k]).length >= 2, "rankings that ran");
    assert.deepEqual(writes, []);
  } finally { pairSnaps = null; }
});

test("research-rank-matrix-pairs: sub-industry peers, the Pair Book's pairs, Validate, refusals, and no pref posted back", async () => {
  const run = (await import("../server/alerts/pageRuns")).PAGE_RUNS["research-rank-matrix-pairs"];
  writes.length = 0;
  // A copy left in the thread's localStorage from an earlier read: the server has none now, so there is none.
  localStorage.setItem("reit-viz:pair-rank:snapshots", JSON.stringify([SNAP]));
  const none = await run({ tickers: ["UP1", "DN1", "OFF1", "OFF3"] });
  assert.equal(none.pair_book, "none saved");
  assert.deepEqual(writes, [], "no Pair Book posted back to the server");
  // In a browser the same read posts the local copy (the one-time migration): the flag is what stops it here.
  (globalThis as any).__vizServerThread = false;
  try { await (await import("@/lib/pairMatrixRun")).listBookSnaps(); } finally { (globalThis as any).__vizServerThread = true; }
  assert.equal(writes.length, 1, "without the flag, a write");
  assert.match(decodeURIComponent(writes[0]), /^POST \/api\/prefs\/reit-viz:pair-rank:snapshots/);
  writes.length = 0;
  assert.equal(none.pairs, 1, "one pair: the two Office names (Global Universe rows)");
  assert.deepEqual(none.no_prices, ["OFF3"]);
  pairSnaps = [SNAP];
  try {
    const withBook = await run({ tickers: ["UP1", "DN1", "OFF1", "OFF3"], minHave: 1, sort: "pair", dir: "asc" });
    assert.equal(withBook.pairs, 2, "the Pair Book's pair joins whatever the peer rule");
    const sorted = withBook.rows.map((r: any) => r.pair);
    assert.deepEqual(sorted, [...sorted].sort());
    const left = await run({ tickers: ["UP1", "DN1", "OFF1", "OFF3"], book: "none" });
    assert.equal(left.pair_book, "left out"); assert.equal(left.pairs, 1);
    await assert.rejects(run({ tickers: ["UP1", "DN1"], book: "2020-01-01" }), /no saved Pair Book of 2020-01-01: the saved ones are of 2026-12-20/);
  } finally { pairSnaps = null; localStorage.removeItem("reit-viz:pair-rank:snapshots"); }
  const v = await run({ tickers: RM_NAMES, peers: "any", validate: true, onlyConflict: true });
  assert.ok(v.rows.every((r: any) => r.conflict), "conflicts only");
  assert.ok(v.validate.months > 0, `the tab's test: ${JSON.stringify(v.validate).slice(0, 200)}`);
  assert.deepEqual(v.validate.columns.map((c: any) => c.column), ["disloc", "seasonal", "earnings"], "the Pair Book has no history");
  assert.equal(v.validate.forward_bars, 21);
  assert.deepEqual(writes, []);
  await assert.rejects(run({ tickers: ["UP1", "DN1"], book: "none" }), /no pairs in these 2 names: with peers subindustry/);
  await assert.rejects(run({ tickers: RM_NAMES, minHave: 5 }), /min_have is 1, 2, 3 or 4/);
  await assert.rejects(run({ tickers: RM_NAMES, sort: "chart" }), /sort is one of consensus, split, pair, book/);
  await assert.rejects(run({ tickers: RM_NAMES, peers: "all" }), /peers is subindustry or any/);
  await assert.rejects(run({ tickers: RM_NAMES, book: "latest" }), /book is newest, none or a saved Pair Book's date/);
});

// ── Ranking: the Table's composite and the Validate tab, on the page's own modules ──
const HELD = Object.keys(RANK_SERIES);
test("research-ranking: the Table on the page's own code (a template's held metrics, weights, signs and order), and the page reads the same module", async () => {
  const R = (await import("../server/alerts/pageRuns")).PAGE_RUNS["research-ranking"] as typeof run;
  const [T, TM, DS] = await Promise.all([import("@/lib/rankingTable"), import("@/lib/rankingTemplates"), import("@/lib/dataService")]);
  writes.length = 0;
  const out = await R({ template: "valuation multiples" });
  const tpl = TM.RANKING_TEMPLATES.find((t) => t.label === "Valuation Multiples")!;
  const metrics = tpl.metrics.filter((m) => HELD.includes(m));
  assert.ok(metrics.length >= 2 && metrics.length < tpl.metrics.length, "the fake holds some of the template's metrics");
  assert.equal(out.template, "Valuation Multiples");
  assert.deepEqual(out.metrics.map((m: { metric: string }) => m.metric), metrics, "the template's metrics the workbook holds, in its order (the page's applyTemplate)");
  const o = TM.templateOrder(tpl);
  assert.deepEqual(out.sort, { by: o.sortCol, dir: o.sortDir });
  // The page's own numbers, from the same modules.
  const raw = await DS.getMultiMetricForAllTickers(metrics, undefined, 0);
  const trails = await T.loadRankingTrails(raw, metrics, 250, "");
  const rows = T.sortRankingRows(T.compositeRowsOf(raw, metrics, trails, {}, {}).filter((r) => metrics.some((m) => r.values[m] !== null)), o.sortCol, o.sortDir, {});
  assert.equal(out.ranked, Object.keys(series).length);
  assert.deepEqual(out.rows.map((r: { ticker: string }) => r.ticker), rows.map((r) => r.ticker), "the page's order");
  assert.deepEqual(out.rows.map((r: { composite: number }) => r.composite), rows.map((r) => +r.compositeZ!.toPrecision(6)));
  const first = out.rows[0], row = rows[0];
  assert.equal(DS.metricMultiplier("Dividend Yield"), 100, "a stored decimal");
  assert.equal(first.metrics["Dividend Yield"].value, +row.values["Dividend Yield"]!.toPrecision(6), "in the page's units: the loader's rows carry them");
  assert.equal(first.metrics["Dividend Yield"].value, +(rankAt(RANK_SERIES["Dividend Yield"](first.ticker), axis.length - 1, 1)! * 100).toPrecision(6));
  assert.equal(first.metrics["Dividend Yield"].own_percentile, +row.histPctile["Dividend Yield"]!.toFixed(1), "its own history's percentile, from the trail");
  assert.equal(first.metrics["P/FFO FY2"].group_z, row.groupZScore["P/FFO FY2"].subindustry == null ? null : +row.groupZScore["P/FFO FY2"].subindustry!.toPrecision(6));
  assert.equal(first.group, null, "the fake's names have no subindustry");
  assert.deepEqual(writes, [], "a read");
  // The page and its Validate tab read these modules.
  const page = fs.readFileSync("client/src/pages/Ranking.tsx", "utf8"), tab = fs.readFileSync("client/src/components/ranking/RankingValidate.tsx", "utf8");
  for (const f of ["compositeRowsOf(", "loadRankingTrails(", "sortRankingRows(", "templateOrder(", "customTemplatesFrom(", "RANKING_TEMPLATES.map("]) assert.ok(page.includes(f), f);
  for (const f of ["runRankingValidate(", "validateRefusal(", "validateWeights(", "validateDirs(", "fittedWeights(", "fitBeatsNoise(", "VAL_EVERY.map(", "VAL_LIMITS.years"]) assert.ok(tab.includes(f), f);
});

test("research-ranking: a saved template, metrics with weights and signs, a reading's order, a group, a past day, and the page's refusals", async () => {
  const R = (await import("../server/alerts/pageRuns")).PAGE_RUNS["research-ranking"] as typeof run;
  const [T, DS] = await Promise.all([import("@/lib/rankingTable"), import("@/lib/dataService")]);
  const saved = await R({ template: "cheap and yielding" });
  assert.equal(saved.template, "Cheap and yielding (saved)");
  assert.deepEqual(saved.metrics, [{ metric: "P/FFO FY2", weight: 2, sign: "lower is better" }, { metric: "Dividend Yield", weight: 1, sign: "higher is better" }]);
  assert.deepEqual(saved.sort, { by: "compositeZ", dir: "asc" }, "a saved template sorts as the menu's custom items do");
  const raw = await DS.getMultiMetricForAllTickers(["P/FFO FY2", "Dividend Yield"], undefined, 0);
  const comp = T.compositeRowsOf(raw, ["P/FFO FY2", "Dividend Yield"], {}, { "P/FFO FY2": 2 }, { "P/FFO FY2": -1 });
  for (const r of saved.rows) assert.equal(r.composite, +comp.find((x) => x.ticker === r.ticker)!.compositeZ!.toPrecision(6), "(−2·z P/FFO + z yield) ÷ 3");
  // Given metrics and signs, a group, ordered on a group reading.
  const ask = { metrics: ["Dividend Yield", "P/AFFO FY2"], lowerIsBetter: ["P/AFFO FY2"] };
  const grp = await R({ ...ask, tickers: ["up1", "DN1", "MID", "UP2", "NOPE"], sort: "Dividend Yield", reading: "group_percentile", level: "subsector", dir: "desc" });
  assert.equal(grp.ranked, 4);
  assert.deepEqual(grp.not_ranked, ["NOPE"]);
  assert.deepEqual(grp.sort, { by: "sub:gp:subsector:Dividend Yield", dir: "desc" });
  const gp = grp.rows.map((r: any) => r.metrics["Dividend Yield"].group_percentile);
  for (let i = 1; i < gp.length; i++) assert.ok(gp[i] == null || gp[i - 1] >= gp[i], "highest group percentile first");
  assert.ok(grp.rows.every((r: any) => r.group === SUBSECTOR[r.ticker]));
  const whole = await R(ask);
  for (const r of grp.rows) assert.equal(r.metrics["Dividend Yield"].z, whole.rows.find((x: any) => x.ticker === r.ticker).metrics["Dividend Yield"].z, "z's over the whole workbook, as on the page");
  // A past day, averaged.
  const day = axis[axis.length - 300];
  const past = await R({ metrics: ["Dividend Yield"], asOf: day, avgDays: 5, top: 50 });
  assert.equal(past.as_of, day);
  const up1 = past.rows.find((r: any) => r.ticker === "UP1");
  assert.equal(up1.metrics["Dividend Yield"].value, +(rankAt(RANK_SERIES["Dividend Yield"]("UP1"), axis.length - 300, 5)! * 100).toPrecision(6));
  // The page's refusals.
  await assert.rejects(R({}), /give a template or metrics/);
  await assert.rejects(R({ template: "Nope" }), /no template "Nope": the page's are Reported growth & quality, .*; saved: Cheap and yielding/);
  await assert.rejects(R({ template: "Estimate Revisions" }), /none of Estimate Revisions's metrics is held/);
  await assert.rejects(R({ metrics: ["P/E FY2"] }), /the workbook holds no P\/E FY2/);
  await assert.rejects(R({ metrics: ["Dividend Yield"], weights: { "P/FFO FY2": 1 } }), /a weight for P\/FFO FY2, which isn't ranked/);
  await assert.rejects(R({ metrics: ["Dividend Yield"], lowerIsBetter: ["P/FFO FY2"] }), /isn't ranked/);
  await assert.rejects(R({ metrics: ["Dividend Yield"], sort: "P/FFO FY2" }), /sort is composite or a ranked metric/);
  await assert.rejects(R({ metrics: ["Dividend Yield"], sort: "Dividend Yield", reading: "rank" }), /reading is one of value, z/);
  await assert.rejects(R({ metrics: ["Dividend Yield"], level: "country" }), /level is one of/);
  await assert.rejects(R({ metrics: ["Dividend Yield"], asOf: "June" }), /as_of is a date/);
  await assert.rejects(R({ metrics: ["Dividend Yield"], avgDays: -1 }), /avg_days/);
});

test("research-screen-ranking: the Table's \"Alert me\" on the names the page ranks, the page's builder, and the nightly kind reads it", async () => {
  const S = (await import("../server/alerts/pageScreenSpecs")).SCREEN_SPECS["research-screen-ranking"] as typeof run;
  const [T, DS] = await Promise.all([import("@/lib/rankingTable"), import("@/lib/dataService")]);
  const { ADAPTERS } = await import("../server/alerts/adapters");
  writes.length = 0;
  const ask = { metrics: ["Dividend Yield", "P/AFFO FY2"], lowerIsBetter: ["P/AFFO FY2"], weights: { "Dividend Yield": 2 } };
  const out = await S({ ...ask, avgDays: 5, tickers: ["up1", "DN1", "MID", "UP2", "NOPE"] });
  const raw = await DS.getMultiMetricForAllTickers(["Dividend Yield", "P/AFFO FY2"], undefined, 5);
  const base = raw.filter((r) => ["Dividend Yield", "P/AFFO FY2"].some((m) => r.values[m] !== null) && ["UP1", "DN1", "MID", "UP2"].includes(r.ticker)).map((r) => r.ticker);
  const page = T.rankingScreenSpec(base, ["Dividend Yield", "P/AFFO FY2"], 5, { "Dividend Yield": 2 }, { "P/AFFO FY2": -1 });
  assert.ok("spec" in page);
  assert.deepEqual([out.spec, out.summary, out.name], [page.spec, page.summary, "Ranking · Dividend Yield + P/AFFO FY2"], "the page's builder on the names it ranks, in its rows' order");
  assert.deepEqual([out.spec.topN, out.names, out.left_out], [1, 4, ["NOPE"]], "a third of four, and the name the page holds no row for");
  assert.deepEqual(out.config, { metrics: ["Dividend Yield", "P/AFFO FY2"], avgDays: "5", metricWeights: { "Dividend Yield": 2 }, metricDirections: { "P/AFFO FY2": -1 } }, "the page's own keys (restoreRanking)");
  assert.deepEqual(out.asked, { metrics: [{ metric: "Dividend Yield", weight: 2, sign: "higher is better" }, { metric: "P/AFFO FY2", weight: 1, sign: "lower is better" }], avg_days: 5 });
  // A number off the page's menu is its Custom; a template is read as the page reads it.
  const custom = await S({ metrics: ["Dividend Yield"], avgDays: 7 });
  assert.deepEqual([custom.config.avgDays, custom.config.customDays, custom.names], ["custom", "7", Object.keys(series).length], "no names: the whole workbook");
  const tpl = await S({ template: "cheap and yielding" });
  assert.deepEqual([tpl.asked.template, tpl.spec.weights, tpl.spec.dirs], ["Cheap and yielding (saved)", { "P/FFO FY2": 2 }, { "P/FFO FY2": -1 }], "the template's weights and signs as the page holds them");
  // The page's refusal, in its words.
  assert.deepEqual(await S({ metrics: ["Dividend Yield"], tickers: ["UP1", "DN1"] }), { refused: "Need at least 3 names in scope." });
  await assert.rejects(S({}), /give a template or metrics/);
  // The nightly kind runs the spec: the top and the bottom of the names ranked.
  const hits = await ADAPTERS.ranking(out.spec as never);
  assert.deepEqual(hits.map((h) => h.direction).sort(), [-1, 1]);
  assert.deepEqual(writes, [], "a read");
  // The page's "Alert me" calls the same builder.
  const src = fs.readFileSync("client/src/pages/Ranking.tsx", "utf8");
  for (const f of ["getSpec={() => rankingScreenSpec(baseRows.map((r) => r.ticker), activeMetrics, effectiveAvgDays, metricWeights, metricDirections)}", "defaultName={rankingScreenName(activeMetrics)}", "AVG_PRESETS.map("]) assert.ok(src.includes(f), f);
});

test("research-screen-heatmap-conviction: the Metrics view's \"Alert me\" on the page's rows in scope, min |z|, a pin to the names asked, and the nightly kind reads it", async () => {
  const S = (await import("../server/alerts/pageScreenSpecs")).SCREEN_SPECS["research-screen-heatmap-conviction"] as typeof run;
  const [eng, mc] = await Promise.all([import("@/lib/heatmapEngine"), import("@/lib/metricCategories")]);
  const { ADAPTERS } = await import("../server/alerts/adapters");
  writes.length = 0;
  const ask = { reference: "peers", groupBy: "subsector", peerScope: "group", trailingDays: 250, minZ: 0 };
  const out = await S({ ...ask, tickers: ["up1", "DN1", "MID", "UP2", "DN2", "NOPE"] });
  // The page's own rows (its opening columns), in its order, within the names asked.
  const rows = eng.enrichHeatmapRows(eng.buildHeatmapRows(await eng.fetchHeatmapSnapshot() as any[]), {
    columns: eng.ALL_COLUMNS.filter((c) => !mc.isMetricUnavailable(c.metric)), reference: "peers", trailingMap: eng.buildTrailingMap({}), groupBy: "subsector", peerScope: "group", asOfIdx: null,
  });
  const scope = rows.filter((r) => ["UP1", "DN1", "MID", "UP2", "DN2"].includes(r.ticker));
  assert.equal(scope.length, 5);
  const page = eng.heatmapScreenSpec(scope.map((r) => r.ticker), "peers", "subsector", "group", 250);
  assert.ok("spec" in page);
  assert.deepEqual([out.spec, out.summary, out.name, out.spec.topN], [page.spec, page.summary, "Heatmap conviction · vs subsector", 1], "the page's builder on its rows in scope");
  assert.deepEqual(out.config, { viewMode: "metrics", ...ask, universePin: { name: "Nightly screen", tickers: scope.map((r) => r.ticker), savedAt: "", mode: "exact" } }, "restoreHeatmap's keys, the names pinned as a template's exact list");
  assert.deepEqual([out.names, out.left_out], [5, ["NOPE"]]);
  // min |z|: the page's |z|≥ buttons keep names whose strongest |z| reaches it.
  const strong = scope.filter((r) => r.maxAbsZ >= 1);
  const z1 = await S({ ...ask, minZ: 1, tickers: scope.map((r) => r.ticker) });
  if (strong.length >= 3) assert.deepEqual(z1.spec.tickers, strong.map((r) => r.ticker));
  else assert.deepEqual(z1, { refused: "Need at least 3 names in scope." });
  // No names: every workbook name but the hidden ones, and no pin.
  hiddenWb = ["FLAT"];
  try {
    const all = await S({ ...ask, groupBy: "none", peerScope: "universe" });
    assert.deepEqual([all.spec.tickers.includes("FLAT"), all.names, "universePin" in all.config, all.name], [false, rows.length - 1, false, "Heatmap conviction · vs universe"]);
  } finally { hiddenWb = []; }
  assert.deepEqual(await S({ ...ask, tickers: ["UP1", "DN1"] }), { refused: "Need at least 3 names in scope." });
  // The nightly kind runs the spec: the cheapest and the richest on Conviction.
  const hits = await ADAPTERS["heatmap-conviction"](out.spec as never);
  assert.deepEqual(hits.map((h) => h.direction).sort(), [-1, 1]);
  assert.deepEqual(writes, [], "a read");
  const src = fs.readFileSync("client/src/pages/Heatmap.tsx", "utf8");
  for (const f of ["getSpec={() => heatmapScreenSpec(baseRows.map((r) => r.ticker), reference, groupBy, peerScope, trailingDays)}", "defaultName={heatmapScreenName(reference, peerScope, groupBy)}"]) assert.ok(src.includes(f), f);
});

test("research-screen-val-rerate: the names table's \"Alert me\" on the page's own rows, its settings read as the table's run reads them, and the nightly kind reads it", async () => {
  const S = (await import("../server/alerts/pageScreenSpecs")).SCREEN_SPECS["research-screen-val-rerate"] as typeof run;
  const [T, D] = await Promise.all([import("@/lib/vrrTable"), import("@/lib/vrrDefaults")]);
  const { ADAPTERS } = await import("../server/alerts/adapters");
  const { fetchWorkbookTickers } = await import("@/lib/fetchWorkbookTickers");
  writes.length = 0;
  const out = await S({ metrics: ["Dividend Yield"], lookback: "1Y", move: 5, tickers: ["UP1", "MID", "DN1", "SHORT", "NOPE"] });
  const settings = { basis: D.VRR_DEFAULTS.basis, lookbackDays: 250, pctMove: 5, levelMode: D.VRR_DEFAULTS.levelMode, indMaType: D.VRR_DEFAULTS.indMaType, indMaPeriod: D.VRR_DEFAULTS.indMaPeriod, indBasis: D.VRR_DEFAULTS.indBasis };
  const metas = (await fetchWorkbookTickers()).filter((t) => ["UP1", "MID", "DN1", "SHORT"].includes(t.ticker)).map((t) => ({
    ticker: t.ticker, name: t.name, economy: t.economy, sector: t.sector, subsector: t.subsector, industryGroup: t.industryGroup, industry: t.industry, subindustry: t.subindustry,
  })) as import("@/lib/rerateEngine").TickerMetaLite[];
  const rows = await T.vrrSingleRows(metas, ["Dividend Yield"], settings as never);
  const page = D.vrrScreenSpec(rows.map((r) => r.meta), ["Dividend Yield"], settings);
  assert.ok("spec" in page);
  assert.deepEqual([out.spec, out.summary, out.name], [page.spec, page.summary, "Re-Rate · Dividend Yield · rich/cheap tails"], "the page's builder on its own rows");
  assert.deepEqual(out.config, { metricKeys: ["Dividend Yield"], ...settings, pairMode: false, universePin: { name: "Nightly screen", tickers: ["UP1", "MID", "DN1", "SHORT"], savedAt: "", mode: "exact" } }, "restoreVrr's keys");
  assert.deepEqual(out.asked, { metrics: ["Dividend Yield"], anchor: settings.levelMode, move: 5, ma_type: settings.indMaType, ma_period: settings.indMaPeriod, ma_on: settings.indBasis, basis: settings.basis, lookback: "1Y" });
  assert.deepEqual([out.names, out.left_out], [rows.length, ["UP1", "MID", "DN1", "SHORT", "NOPE"].filter((t) => !rows.some((r) => r.meta.ticker === t))], "a name with no reading has no row");
  // The table run's refusals are the screen's.
  await assert.rejects(S({ anchor: "nope" }), /anchor is percent/);
  await assert.rejects(S({ lookback: 5 }), /lookback is 1Y/);
  assert.deepEqual(await S({ tickers: ["NOPE"] }), { refused: "Nothing in scope." });
  const hits = await ADAPTERS["val-rerate"](out.spec as never);
  for (const h of hits) assert.ok(["UP1", "MID", "DN1", "SHORT"].includes(h.subject));
  assert.deepEqual(writes, [], "a read");
  const src = fs.readFileSync("client/src/pages/ValuationRerateResidence.tsx", "utf8");
  for (const f of ["getSpec={() => vrrScreenSpec(baseRows.filter((r) => !r.meta.legA).map((r) => r.meta), metricKeys, rerateSettings)}", "defaultName={vrrScreenName(metricKeys)}"]) assert.ok(src.includes(f), f);
  assert.match(fs.readFileSync("server/alerts/pageRuns.ts", "utf8"), /const \{ metricKeys, settings \} = await vrrAsked\(spec\);/, "the table's run reads its settings the same way");
});

test("research-screen-ratings and -short-interest: the pages' \"Alert me\" through column filters as the boxes take them, the pages' rows in scope, and the nightly kinds read them", async () => {
  const SS = (await import("../server/alerts/pageScreenSpecs")).SCREEN_SPECS;
  const R = SS["research-screen-ratings"] as typeof run, SI = SS["research-screen-short-interest"] as typeof run;
  const [RE, SE, CF, DS, U] = await Promise.all([import("@/lib/ratingsEngine"), import("@/lib/shortInterestEngine"), import("@/lib/columnFilters"), import("@/lib/dataService"), import("@/lib/unitMigrations")]);
  const { ADAPTERS } = await import("../server/alerts/adapters");
  const stamp = { [CF.UNITS_STAMP_KEY]: String(U.UNITS_VERSION) };
  writes.length = 0;
  g.__ratings = true; g.__si = true; DS.clearTickerDataCache();
  try {
    // Ratings: a column by its key and one by its label, as the page's boxes set them; FLAT has no analysts, so no row.
    const cols = RE.ratingsFilterColumns("subsector"), d3 = cols.find((c) => c.key === "buyD3M")!.label!;
    const out = await R({ filters: { buyPct: ">10", [d3.toUpperCase()]: "blank", group: "Office" }, groupBy: "subsector", tickers: ["UP1", "DN1", "MID", "FLAT", "NOPE"] });
    let state = {};
    for (const [k, v] of [["buyPct", ">10"], ["buyD3M", "blank"], ["group", ["Office"]]] as const) state = CF.withFilter(state, k, v as never);
    assert.deepEqual(out.spec.colFilters, { ...state, ...stamp }, "the boxes' state, stamped in today's units");
    const raw = await RE.fetchRatingsRaw();
    const rows = RE.buildRatingsRows(raw, raw.filter((t) => ["UP1", "DN1", "MID", "FLAT"].includes(t.ticker)), null);
    assert.deepEqual(rows.map((r) => r.ticker).sort(), ["DN1", "MID", "UP1"]);
    const page = RE.ratingsScreenSpec(3, rows.map((r) => r.ticker), state, "subsector");
    assert.ok("spec" in page);
    assert.deepEqual([out.spec, out.summary, out.name], [page.spec, page.summary, `Ratings · ${cols.find((c) => c.key === "buyPct")!.label}, ${d3}, ${cols.find((c) => c.key === "group")!.label}`]);
    assert.deepEqual([out.config, out.left_out], [{ groupBy: "subsector", colFilters: page.spec.colFilters }, ["FLAT", "NOPE"]]);
    // The nightly kind: the rows through the filters (no history here, so Δ3M is blank on every row).
    const hits = await ADAPTERS.ratings(out.spec as never);
    const expected = CF.applyColumnFilterState(RE.buildRatingsRows(raw, raw.filter((t) => page.spec.tickers.includes(t.ticker)), null), cols, page.spec.colFilters).map((r) => r.ticker);
    assert.deepEqual(hits.map((h) => h.subject).sort(), expected.sort());
    assert.ok(expected.length > 0 && expected.every((t) => ["UP1", "DN1", "MID"].includes(t)));
    // The page's refusals, and the boxes' own.
    assert.deepEqual(await R({ filters: {}, groupBy: "subsector" }), { refused: "Set at least one column filter (e.g. Δ3M ≥ 10) — the alert reports names that newly pass them." });
    assert.deepEqual(await R({ filters: { buyPct: ">10" }, groupBy: "subsector", tickers: ["FLAT"] }), { refused: "Nothing in scope." });
    await assert.rejects(R({ filters: { nope: ">1" }, groupBy: "subsector" }), /no column "nope"\. The page's are ticker \(/);
    await assert.rejects(R({ filters: { buyPct: "lots" }, groupBy: "subsector" }), /doesn't read "lots" \(a number filter/);
    await assert.rejects(R({ filters: { group: "Office" }, groupBy: "none" }), /no column "group"/, "no group column without a grouping");
    // Short Interest: every roster name in scope is a row; FINRA's source rides in the spec, the workbook's doesn't.
    const si = await SI({ filters: { siPct: ">=5" }, source: "finra", tickers: ["UP1", "FLAT", "NOPE"] });
    const siState = { ...CF.withFilter({}, "siPct", ">=5") };
    const siPage = SE.siScreenSpec(1, ["UP1", "FLAT"], siState, "finra");
    assert.ok("spec" in siPage);
    assert.deepEqual([si.spec, si.summary, si.name, si.config, si.left_out], [siPage.spec, siPage.summary, `Short Interest · ${SE.SI_COLUMNS.find((c) => c.key === "siPct")!.label}`, { viewMode: "table", colFilters: siState, source: "finra" }, ["NOPE"]]);
    const wb = await SI({ filters: { siPct: ">=5" } });
    assert.deepEqual(["source" in wb.spec, wb.names, wb.config.source], [false, Object.keys(series).length, "workbook"], "none asked: the whole workbook");
    const siHits = await ADAPTERS["short-interest"](wb.spec as never);
    assert.ok(siHits.length > 0 && siHits.every((h) => h.subject !== "FLAT"), "FLAT has no short interest");
    assert.deepEqual(await SI({ filters: {} }), { refused: "Set at least one column filter (e.g. SI vs own 3Y (%ile) ≥ 80) — the alert reports names that newly pass them." });
  } finally { g.__ratings = false; g.__si = false; DS.clearTickerDataCache(); }
  assert.deepEqual(writes, [], "a read");
  for (const [file, fs_] of [["client/src/pages/Ratings.tsx", ["getSpec={() => ratingsScreenSpec(cf.active.length, rows.map((r) => r.ticker), cf.filters, groupBy)}", "defaultName={ratingsScreenName(cf.active.map((f) => f.label))}"]],
    ["client/src/pages/ShortInterest.tsx", ["getSpec={() => siScreenSpec(cf.active.length, baseRows.map((r) => r.ticker), cf.filters, source)}", "defaultName={siScreenName(cf.active.map((f) => f.label))}"]],
    ["client/src/lib/columnFilters.ts", ["setFilters((prev) => withFilter(prev, key, value));", "const active = useMemo(() => activeFiltersOf(filters, byKey), [filters, byKey]);"]]] as const) {
    const src = fs.readFileSync(file, "utf8");
    for (const f of fs_) assert.ok(src.includes(f), `${file}: ${f}`);
  }
});

test("research-screen-trend-template: the page's \"Alert me\" on the workbook's names in scope, its thresholds held to the inputs' bounds, the reopen scope, and the nightly kind reads it", async () => {
  const S = (await import("../server/alerts/pageScreenSpecs")).SCREEN_SPECS["research-screen-trend-template"] as typeof run;
  const [T, SC] = await Promise.all([import("@/lib/trendTemplate"), import("@/lib/scanScopeDefaults")]);
  const { fetchWorkbookTickers } = await import("@/lib/fetchWorkbookTickers");
  const { ADAPTERS } = await import("../server/alerts/adapters");
  writes.length = 0;
  const book = await fetchWorkbookTickers();
  const out = await S({ frame: "weekly", quick: "six", params: { aboveLowPct: 500, rsMin: 0.5, slopeMonths: 3 }, tickers: ["dn1", "UP1", "MID", "NOPE"] });
  const params = { aboveLowPct: 300, withinHighPct: 25, rsMin: 1, slopeMonths: 3 };
  // The page's targets: the scope's rows in its order, each named as its scope lists it.
  const targets = book.filter((t) => ["DN1", "UP1", "MID"].includes(t.ticker)).map((t) => ({ ticker: t.ticker, name: t.name || t.ticker }));
  const page = T.trendTemplateScreenSpec(targets, "weekly", params, "six", null);
  assert.ok("spec" in page);
  assert.deepEqual([out.spec, out.summary, out.name], [page.spec, page.summary, "Trend Template · Weekly · 7+ of 8"], "the page's builder on its scope");
  assert.equal(out.spec.mode, "near");
  assert.deepEqual(out.config, { groupScope: SC.typedNamesScope(targets.map((t) => t.ticker)), frame: "weekly", params, quick: "six" }, "hydrateState's keys: the names typed into the scope");
  assert.deepEqual([out.asked, out.names, out.left_out], [{ frame: "weekly", quick: "six", passing: "at least 7 of 8", params }, 3, ["NOPE"]]);
  // None asked: every workbook name but the hidden, reopened on the whole workbook.
  hiddenWb = ["FLAT"];
  try {
    const all = await S({});
    assert.deepEqual([all.spec.targets.some((t: any) => t.ticker === "FLAT"), all.names, all.config.groupScope, all.spec.mode, all.name], [false, book.length - 1, SC.wholeWorkbookScope(), "all", "Trend Template · Daily · all 8"]);
  } finally { hiddenWb = []; }
  assert.deepEqual(await S({ tickers: ["NOPE"] }), { refused: "Nothing in scope: pick a group, add names or choose a basket." });
  await assert.rejects(S({ frame: "hourly" }), /frame is daily, weekly or monthly/);
  await assert.rejects(S({ quick: "most" }), /quick is any, all, near or six/);
  // The nightly kind grades the spec's names.
  const hits = await ADAPTERS["trend-template"](out.spec as never);
  assert.ok(hits.every((h) => ["DN1", "UP1", "MID"].includes(h.subject) && h.direction === 1));
  assert.deepEqual(writes, [], "a read");
  const src = fs.readFileSync("client/src/pages/TrendTemplate.tsx", "utf8");
  for (const f of ["defaultName={trendTemplateScreenName(frame, quick)}", "getSpec={() => trendTemplateScreenSpec(targets, frame, params, quick, metricSel)}", "[min, max] = TREND_PARAM_BOUNDS[k]", "type Quick = TrendQuick;"]) assert.ok(src.includes(f), f);
});

test("research-screen-setups-screener: the page's \"Alert me\" on its settings as the table's run reads them, its column filters or its top 10, the reopen state, and the nightly kind reads it", async () => {
  const S = (await import("../server/alerts/pageScreenSpecs")).SCREEN_SPECS["research-screen-setups-screener"] as typeof run;
  const [SD, E, CF] = await Promise.all([import("@/lib/setupsScreenDefaults"), import("@/lib/setupsScreenEngine"), import("@/lib/columnFilters")]);
  const { ADAPTERS } = await import("../server/alerts/adapters");
  writes.length = 0;
  const names = ["UP1", "MID", "DN1", "DN2"];
  const out = await S({ tickers: [...names, "NOPE"], algo: "regime", regimeK: 3, horizon: "1M" });
  const page = SD.setupsScreenSpec({
    asOf: "", universeTickers: names, consensusMode: false, consensusPresets: SD.defaultSetupsConsensusPresets(), algo: "regime", exclusion: 252, selectedHorizon: "1M", setupsBars: "daily",
    enabledFeatures: SD.defaultSetupsFeatures(), nNeighbors: 20, dtwWindow: 60, kernelH: 0, regimeK: 3, active: 0, filters: {},
  });
  assert.ok("spec" in page);
  assert.deepEqual([out.spec, out.summary, out.name, out.spec.colFilters, out.spec.topN], [page.spec, page.summary, "Setups · regime · 1M · top 10", null, 10], "the page's builder, its top 10");
  assert.deepEqual(out.config, {
    universeMode: "all", algo: "regime", dtwWindow: 60, kernelH: 0, regimeK: 3, nNeighbors: 20, exclusion: 252, enabledFeatures: [...SD.defaultSetupsFeatures()], selectedHorizon: "1M",
    consensusMode: false, consensusPresets: [...SD.defaultSetupsConsensusPresets()], asOf: "", classFilters: {}, classSearch: "", manualTickers: [], geoNations: [], geoExchanges: [], colFilters: {},
    universePin: { name: "Nightly screen", tickers: names, savedAt: "", mode: "exact" },
  }, "restoreWorkspace's keys, pinned to the names asked");
  assert.deepEqual([out.names, out.left_out, out.asked.top, out.asked.features], [4, ["NOPE"], 10, [...SD.defaultSetupsFeatures()]]);
  // Filters: by key or label as the boxes set them, on the columns the page shows for the horizon and mode.
  const cols = E.setupsColumns("3M", true), med = cols.find((c) => c.key === "median")!.label!;
  const f = await S({ tickers: names, consensus: true, presets: ["Trend", "Momentum"], filters: { [med.toLowerCase()]: ">0", verdict: ["Strong", "Moderate"] } });
  let state = {};
  for (const [k, v] of [["median", ">0"], ["verdict", ["Strong", "Moderate"]]] as const) state = CF.withFilter(state, k, v as never);
  assert.deepEqual([f.spec.colFilters, f.spec.consensusMode, Object.keys(f.spec.presets), f.config.colFilters, f.name, f.asked.filters], [state, true, ["Trend", "Momentum"], state, "Setups · consensus · 3M · filtered", [med, cols.find((c) => c.key === "verdict")!.label]]);
  assert.match(f.summary, /newly pass all 2 column filters/);
  await assert.rejects(S({ filters: { mean: ">0" }, consensus: true }), /no column "mean"/, "the consensus table has no mean");
  // None asked: the whole workbook, no pin.
  hiddenWb = ["FLAT"];
  try {
    const all = await S({});
    assert.deepEqual([all.spec.tickers.includes("FLAT"), all.config.universePin, "left_out" in all], [false, null, false]);
  } finally { hiddenWb = []; }
  // The table run's refusals are the screen's.
  await assert.rejects(S({ algo: "nope" }), /no algorithm "nope"/);
  await assert.rejects(S({ n: 7 }), /n is one of 10, 20, 30, 50, 100/);
  assert.deepEqual(await S({ tickers: ["NOPE"] }), { refused: "Universe is empty" });
  // The nightly kind reads the spec: the page's run on each name, its top 10 by composite.
  const hits = await ADAPTERS["setups-screener"](out.spec as never);
  assert.ok(hits.length > 0 && hits.every((h) => names.includes(h.subject) && h.key.endsWith("|top10")));
  assert.deepEqual(writes, [], "a read");
  const src = fs.readFileSync("client/src/pages/SetupsScreener.tsx", "utf8");
  for (const s of ["defaultName={setupsScreenName(consensusMode, algo, selectedHorizon, cf.active.length)}", "getSpec={() => setupsScreenSpec({ asOf, universeTickers, consensusMode, consensusPresets, algo, exclusion, selectedHorizon, setupsBars, enabledFeatures, nNeighbors, dtwWindow, kernelH, regimeK, active: cf.active.length, filters: cf.filters })}"]) assert.ok(src.includes(s), s);
  assert.match(fs.readFileSync("server/alerts/pageRuns.ts", "utf8"), /const \{ enabled, algo, bars, horizon, consensus, presets, exclusion, algoParams \} = await setupsAsked\(spec\);/, "the table's run reads its settings the same way");
});

test("research-screen-analogs: the page's \"Alert me\" on today's readings (the page's bars, its extra readings, readToday), a pair, the refusals, and the nightly kind reads it", async () => {
  const S = (await import("../server/alerts/pageScreenSpecs")).SCREEN_SPECS["research-screen-analogs"] as typeof run;
  const [C, E] = await Promise.all([import("@/lib/analogsRun"), import("@/lib/analogEngine")]);
  const { analogsAsked } = await import("../server/alerts/pageRuns");
  const { ADAPTERS } = await import("../server/alerts/adapters");
  writes.length = 0;
  const conds = [{ measure: "rsi", params: { period: 10 }, mode: "percentile", width: 15 }, { measure: "madist", direction: "rising" }];
  const out = await S({ ticker: "up1", freq: "weekly", conditions: conds });
  // The page's own: its bars, its readings, its builder, on the same conditions.
  const { conditions } = await analogsAsked({ ticker: "UP1", freq: "weekly", conditions: conds });
  const cfg = { ticker: "UP1", pairB: "", freq: "weekly" as const, asOf: "", bench: "", conditions };
  const series = await C.loadAnalogBars(cfg);
  const readings = E.readToday(series.bars, conditions, await C.loadAnalogExtra(conditions, "UP1", series.bars.map((b) => String(b.time))));
  const page = C.analogsScreenSpec(cfg, "", readings);
  assert.ok("spec" in page);
  assert.deepEqual([out.spec, out.summary, out.name], [page.spec, page.summary, "Analogs · UP1 · 2 conditions"], "the page's builder on its readings");
  assert.equal(out.spec.freq, "weekly");
  assert.deepEqual(out.spec.bands.map((b: any) => [b.measure, b.kind, b.direction]), [["rsi", "percentile", "any"], ["madist", "value", "rising"]]);
  const noId = (x: unknown) => JSON.parse(JSON.stringify(x, (k, v) => (k === "id" ? undefined : v)));
  assert.deepEqual(noId(out.config), noId({ ticker: "UP1", freq: "weekly", asOf: "", bench: "", conditions }), "the page's restore keys: the name, the bars, the conditions");
  assert.deepEqual(out.asked.conditions.map((c: any) => [c.measure, c.band]), readings.map((r, i) => [conditions[i].measure, [r.lo, r.hi]]), "each band as today's reading set it");
  assert.equal(out.names, 1);
  // A pair: the ratio, and a workbook metric is refused as the page refuses it.
  const pair = await S({ ticker: "UP1", pairB: "DN1" });
  assert.deepEqual([pair.spec.pairB, pair.spec.tickers, pair.name, "freq" in pair.spec], ["DN1", ["UP1"], "Analogs · UP1/DN1 · 2 conditions", false]);
  assert.deepEqual(await S({ ticker: "UP1", pairB: "DN1", conditions: [{ measure: "metric", params: { metric: "P/FFO FY2" } }] }), { refused: "Workbook-metric conditions don't apply to a pair. Remove them first." });
  // The run's refusals are the screen's.
  await assert.rejects(S({ ticker: "UP1", conditions: [{ measure: "nope" }] }), /no measure "nope"/);
  await assert.rejects(S({ ticker: "NOPE" }), /No prices for NOPE\./);
  await assert.rejects(S({}), /give a ticker/);
  // The nightly kind reads the spec: today is inside every band it set, so a fresh screen fires.
  const hits = await ADAPTERS.analogs(out.spec as never);
  assert.ok(hits.every((h) => h.subject === "UP1"));
  assert.deepEqual(writes, [], "a read");
  const src = fs.readFileSync("client/src/pages/Analogs.tsx", "utf8");
  for (const s of ["defaultName={analogsScreenName(cfg, pairB)}", "getSpec={() => analogsScreenSpec(cfg, pairB, readings)}"]) assert.ok(src.includes(s), s);
  assert.doesNotMatch(src, /bandsFrom\(/, "moved out of the page");
  assert.match(fs.readFileSync("server/alerts/pageRuns.ts", "utf8"), /const \{ ticker, pairB, freq, conditions \} = await analogsAsked\(spec\);/, "the page's run reads its subject and conditions the same way");
  assert.ok(fs.readFileSync("client/src/components/harsi/HarsiDecilesView.tsx", "utf8").includes("const alertCfg = harsiCellAlertCfg("), "the HARSI grid's cell alert is the module's");
});

test("research-screen-pair-rank: the page's \"Alert me\" on its run's settings (all pairs, within groups, a preset), the refusals, and the nightly kind reads it", async () => {
  const SS = (await import("../server/alerts/pageScreenSpecs")).SCREEN_SPECS["research-screen-pair-rank"] as typeof run;
  const { resolvePipeSpecs } = await import("@/lib/pairRankPipe");
  const { ADAPTERS } = await import("../server/alerts/adapters");
  writes.length = 0;
  const names = ["UP1", "UP2", "MID", "DN1", "DN2", "FLAT"];
  const out = await SS({ tickers: names.map((t) => t.toLowerCase()), cfg: {} });
  // The page's builder on the page's pieces: its defaults, all pairs, the default preset's judges for a price basis.
  const page = pairRankScreenSpec({
    cfg: PAIR_RANK_DEFAULTS, within: false, canRun: true, levelLabel: "", scope: { legs: names, partition: null },
    specs: resolvePipeSpecs(JUDGE_PRESETS[0].specs, "close", "ratio"), presetLabel: JUDGE_PRESETS[0].label, pairing: { mode: "all" } as never,
  });
  assert.ok("spec" in page);
  assert.deepEqual([out.spec, out.summary, out.name], [page.spec, page.summary, `Pair Rank · ${JUDGE_PRESETS[0].label} · 6 names`]);
  assert.deepEqual([out.spec.edge, out.spec.cfg, out.spec.legs], [2, runCfgOf(PAIR_RANK_DEFAULTS, false), names], "a third of the names, at most 5; the run's settings");
  assert.deepEqual(out.config, { cfg: PAIR_RANK_DEFAULTS }, "the page's apply takes its settings; its names stay its own");
  assert.deepEqual([out.asked.judged_by, out.asked.judges.map((j: any) => j.id), out.names], [JUDGE_PRESETS[0].label, JUDGE_PRESETS[0].specs.map((s) => s.id), 6]);
  // The nightly kind reads it: the strongest trend leads, the weakest trails.
  const hits = await ADAPTERS["pair-rank"](out.spec as never);
  assert.deepEqual(hits.map((h) => h.key).sort(), ["DN1|bottom", "DN2|bottom", "UP1|top", "UP2|top"].sort());
  // Within groups: the groups resolved now, an edge of 5 (the kind takes a third of a small group), what was left out.
  const within = await SS({ tickers: [...names, "NOPE"], cfg: { within: { level: "subsector" } } });
  assert.deepEqual(within.spec.groups.map((g: any) => [g.label, g.legs]), [["Office", ["DN1", "MID", "UP1"]], ["Retail", ["DN2", "UP2"]]]);
  assert.deepEqual([within.spec.edge, within.spec.pairing, within.left_out], [5, { mode: "within", level: "subsector", minGroup: 2 }, ["FLAT", "NOPE"]]);
  assert.match(within.summary, /within their 2 .+ groups/);
  assert.deepEqual(within.config.cfg.pairing, { mode: "within", level: "subsector", minGroup: 2 });
  const grouped = await ADAPTERS["pair-rank"](within.spec as never);
  assert.deepEqual(grouped.map((h) => h.key).sort(), ["DN1|bottom|Office", "DN2|bottom|Retail", "UP1|top|Office", "UP2|top|Retail"].sort());
  // A preset, as the page's picker sets it.
  const rev = await SS({ tickers: names, cfg: { presetId: "reversion" } });
  assert.equal(rev.spec.presetLabel, JUDGE_PRESETS.find((p) => p.id === "reversion")!.label);
  assert.equal(rev.config.cfg.presetId, "reversion");
  // The run's refusals are the screen's.
  await assert.rejects(SS({ tickers: ["UP1", "UP2"], cfg: {} }), /Pair Rank needs at least 3 names/);
  await assert.rejects(SS({ tickers: names, cfg: { presetId: "nope" } }), /no preset "nope"/);
  assert.deepEqual(writes, [], "a read");
  assert.match(fs.readFileSync("server/alerts/pageRuns.ts", "utf8"), /export async function pairRankSetup\(/, "the run's setup, shared");
});

test("research-screen-corr-dislocation: the tab's \"Alert me\" on its fields, a group run, the refusals, and the nightly kind reads it", async () => {
  const SS = (await import("../server/alerts/pageScreenSpecs")).SCREEN_SPECS["research-screen-corr-dislocation"] as typeof run;
  const [C, G] = await Promise.all([import("@/lib/correlationRuns"), import("@/lib/dislocGroupScan")]);
  const { ADAPTERS } = await import("../server/alerts/adapters");
  writes.length = 0;
  const names = ["UP1", "UP2", "MID", "DN1", "DN2", "FLAT"].map((t) => ({ ticker: t, inWorkbook: true, subindustry: SUBSECTOR[t] }));
  const out = await SS({ names, mode: "breakdown", window: 40, base: "weekly" });
  const f = { mode: "breakdown" as const, window: "40", zTh: "1.5", anchorTh: "0.75", minBase: "0.3", base: "weekly" as const };
  const page = C.dislocScreenSpec(names, f, G.groupHistoryLabel);
  assert.ok("spec" in page);
  assert.deepEqual([out.spec, out.summary, out.name], [page.spec, page.summary, "Dislocations · breakdown · universe (6)"]);
  assert.deepEqual(Object.keys(out.spec), ["tickers", "tickerMeta", "window", "zThreshold", "anchorThreshold", "minBaselineCorr", "mode", "top", "baseTf"], "the saved spec's keys in their old order");
  assert.deepEqual([out.spec.window, out.spec.baseTf, out.spec.top], [40, "weekly", 50]);
  assert.deepEqual(out.config, {
    mode: "breakdown", scope: "universe", basketId: "", window_: "40", zTh: "1.5", anchorTh: "0.75", minBase: "0.3", baseTf: "weekly",
    clsFilters: {}, nations: [], exchanges: [], source: "workbook", manual: ["UP1", "UP2", "MID", "DN1", "DN2", "FLAT"], limit: null,
  }, "pages/Correlation.tsx currentConfig's keys");
  assert.equal(out.asked.group_run, false);
  const hits = await ADAPTERS["corr-dislocation"](out.spec as never);
  assert.ok(Array.isArray(hits) && hits.length <= 50);
  // A name off the workbook makes it the page's group run; crossTF keeps a daily base.
  const group = await SS({ names: [...names, { ticker: "OFFBOOK", inWorkbook: false }] });
  assert.deepEqual([("names" in group.spec), ("tickers" in group.spec), group.spec.mode, "baseTf" in group.spec, group.asked.group_run], [true, false, "crossTF", false, true]);
  assert.match(group.summary, new RegExp(`Daily closes over the ${G.groupHistoryLabel}`));
  assert.deepEqual(await SS({ names: names.slice(0, 1) }), { refused: "Need at least 2 tickers in scope." });
  await assert.rejects(SS({ names, mode: "nope" }), /no mode "nope"/);
  assert.deepEqual(writes, [], "a read");
  const src = fs.readFileSync("client/src/pages/Correlation.tsx", "utf8");
  for (const s of ["defaultName={dislocScreenName(mode, scope, scopeTickers.length)}", "getSpec={() => dislocScreenSpec(scopeMeta, { mode, window: window_, zTh, anchorTh, minBase, base: dislocBase }, groupHistoryLabel)}"]) assert.ok(src.includes(s), s);
  const ps = fs.readFileSync("client/src/components/screener/PairsCointegrationScreener.tsx", "utf8");
  assert.ok(ps.includes("getSpec={() => pairScreenerScreenSpec(tickerList, asOf, {"), "the Pair Screener's Alert me is lib/pairScreenerAlert's");
  assert.ok(ps.includes("useState<\"ols\" | \"ratio\">(PSD.model)") && ps.includes("useState(PSD.btRollingWindow)"), "and its state starts from the module's defaults");
});

test("research-screen-macro-regime-flip: Regimes' \"Alert me\" on the regime asked, crossed, on a metric, and the nightly kind reads it", async () => {
  const SS = (await import("../server/alerts/pageScreenSpecs")).SCREEN_SPECS["research-screen-macro-regime-flip"] as typeof run;
  const [R, MV, mr] = await Promise.all([import("@/lib/regimeAlert"), import("@/lib/metricView"), import("@shared/macroRegimes")]);
  const { ADAPTERS } = await import("../server/alerts/adapters");
  writes.length = 0;
  const [p0, p1] = mr.REGIME_PRESETS;
  const s0 = mr.normalizeSpec(p0.spec), s1 = mr.normalizeSpec(p1.spec);
  const out = await SS({ spec: p0.spec, spec2: null, preset: p0.key, basis: "rel", metric: "close" });
  const price = MV.withBar(MV.metricView("close"), "daily");
  const page = R.regimeScreenSpec(s0, null, "rel", price, "daily");
  assert.deepEqual([out.spec, out.summary, out.name], [page.spec, page.summary, R.regimeScreenName(s0, null, price)]);
  assert.deepEqual(Object.keys(out.spec), ["spec", "spec2", "basis"], "price on daily bars: the spec saved before metrics and bars");
  assert.deepEqual(out.config, { regimes: { ...R.REGIME_CFG_DEFAULTS, spec: s0, preset: p0.key } }, "the view's defaults but the regime");
  const hits = await ADAPTERS["macro-regime-flip"](out.spec as never);
  assert.deepEqual(hits.map((h) => [h.subject, h.date]), [["Falling", axis[axis.length - 30]]]);
  assert.match(String(hits[0].detail), /UP1 1\.5, DN1 -2\.0 · weakest: DN1, UP1/, "ranked against the sub-industry (rel)");
  // Crossed, on a metric, weekly, alone: each of the page's options.
  const m = await SS({ spec: p0.spec, spec2: p1.spec, preset: "nope", basis: "abs", metric: "P/FFO FY2", change: "pct", bar: "weekly" });
  const mv = MV.withBar(MV.metricView("P/FFO FY2", "pct"), "weekly");
  assert.deepEqual(m.spec, { spec: s0, spec2: s1, basis: "abs", metric: "P/FFO FY2", change: "pct", bar: "weekly" });
  assert.deepEqual(m.config, { regimes: { ...R.REGIME_CFG_DEFAULTS, spec: s0, spec2: s1, preset: null, basis: "abs" }, metric: "P/FFO FY2", changeMode: "pct", barMode: "weekly" });
  assert.equal(m.name, `Regime flip · ${mr.specLabel(s0)} × ${mr.specLabel(s1)} (P/FFO FY2)`);
  assert.ok(m.summary!.endsWith(` on ${mv.label}.`), m.summary);
  assert.deepEqual(m.asked, { regime: mr.specLabel(s0), cross: mr.specLabel(s1), basis: "abs", outcome: "P/FFO FY2", change: "pct", bars: "weekly" });
  assert.deepEqual(writes, [], "a read");
  const src = fs.readFileSync("client/src/pages/eventlab/RegimesSection.tsx", "utf8");
  for (const s of ["defaultName={regimeScreenName(spec, spec2, mv)}", "getSpec={() => regimeScreenSpec(spec, spec2, cfg.basis, mv, bar)}", "getConfig={() => regimeScreenConfig(cfg, mv, bar)}"]) assert.ok(src.includes(s), s);
  assert.match(fs.readFileSync("client/src/pages/eventlab/PerfFamily.tsx", "utf8"), /import \{ REGIME_CFG_DEFAULTS, REGIME_ALERT_KEY, hydrateRegimeCfg, type RegimeCfg \} from "@\/lib\/regimeAlert";/);
});

test("research-screen-seasonal-upcoming: the Upcoming panel's \"Alert me\" on the page's scan, names outside the workbook, monthly bars, and the nightly kind reads it", async () => {
  const SS = (await import("../server/alerts/pageScreenSpecs")).SCREEN_SPECS["research-screen-seasonal-upcoming"] as typeof run;
  const [SA, SU, SE, SW, MV] = await Promise.all([import("@/lib/seasonalUpcomingAlert"), import("@/lib/seasonalUpcomingDefaults"), import("@/lib/seasonalSettings"), import("@/lib/seasonalWindows"), import("@/lib/metricView")]);
  const { ADAPTERS } = await import("../server/alerts/adapters");
  writes.length = 0; seasonalAsks.length = 0;
  const settings = { ...SE.SEASONAL_SETTINGS_DEFAULTS, showN: 1 };
  const out = await SS({ tickers: ["UP1", "DN1", "OFF1", "NOPE"], settings, lookaheadDays: 30, dirFilter: "all", metric: "close" });
  const price = MV.withBar(MV.metricView("close"), "daily");
  const scan = SE.seasonalScanOf(settings);
  const view = { showN: 1, rankBy: settings.rankBy, minAbsT: settings.minAbsT, bullFilters: {}, bearFilters: {} };
  const rows = SW.visibleSeasonalRows([SEASONAL_ROWS[0], SEASONAL_ROWS[1], SEASONAL_OFF[0]] as never[], view);
  const page = SA.seasonalUpcomingScreenSpec(rows, scan, view, 30, "all", price);
  assert.ok("spec" in page);
  assert.deepEqual([out.spec, out.summary, out.name], [page.spec, page.summary, SA.seasonalUpcomingScreenName(price, "all", 30)]);
  assert.deepEqual(Object.keys(out.spec), ["tickers", "minYears", "minDays", "maxDays", "steps", "grid", "top", "distinct", "view", "lookaheadDays", "dirFilter"], "price on daily bars: the keys saved before metrics and bars");
  assert.deepEqual(out.spec.tickers, ["UP1", "DN1", "OFF1"], "the workbook's names from the scan, the one outside it scanned on its own");
  assert.deepEqual((out.spec.view as { showN: number }).showN, 1);
  assert.deepEqual([out.names, out.left_out], [3, ["NOPE"]]);
  assert.deepEqual(out.config, { ...SU.UPCOMING_DEFAULTS, colFilters: {} }, "the panel's serialize, at its opening state but what was asked");
  assert.deepEqual(seasonalAsks.at(-1), { minYears: "5", minDays: "30", maxDays: "180", steps: "3", grid: "semimonth", top: String(SE.SEASONAL_POOL), distinct: "1" }, "the page's scan");
  const hits = await ADAPTERS["seasonal-upcoming"](out.spec as never);
  assert.deepEqual(hits.map((h) => [h.subject, h.direction]).sort(), [["DN1", -1], ["OFF1", 1], ["UP1", 1]], "each name's top window a side, live or within 30 days");
  // One side, a metric, monthly bars: the page's month grid and whole months.
  const m = await SS({ tickers: ["UP1", "UP2"], settings: { ...settings, minDays: 45, maxDays: 100 }, lookaheadDays: 90, dirFilter: "bullish", metric: "P/FFO FY2", change: "pct", bar: "monthly" });
  const mv = MV.withBar(MV.metricView("P/FFO FY2", "pct"), "monthly");
  assert.deepEqual(seasonalAsks.at(-1), { metric: "P/FFO FY2", change: "pct", bar: "monthly", minYears: "5", minDays: "31", maxDays: "93", steps: "3", grid: "month", top: String(SE.SEASONAL_POOL), distinct: "1" });
  assert.deepEqual(SE.seasonalScanOnBars(SE.seasonalScanOf({ ...settings, minDays: 45, maxDays: 100 }), "monthly"), { ...SE.seasonalScanOf({ ...settings, minDays: 45, maxDays: 100 }), grid: "month", minDays: 31, maxDays: 93, steps: 3 });
  assert.deepEqual([m.spec.metric, m.spec.change, m.spec.bar, m.spec.dirFilter, m.spec.lookaheadDays], ["P/FFO FY2", "pct", "monthly", "bullish", 90]);
  assert.deepEqual(m.config, { ...SU.UPCOMING_DEFAULTS, lookaheadDays: 90, dirFilter: "bullish", colFilters: {}, metric: "P/FFO FY2", changeMode: "pct", barMode: "monthly" });
  assert.equal(m.name, SA.seasonalUpcomingScreenName(mv, "bullish", 90));
  assert.deepEqual(await SS({ tickers: ["NOPE"] }), { refused: "No seasonal pattern rows in scope." });
  assert.ok((await SS({})).names! >= 3, "no names: the whole workbook");
  assert.deepEqual(writes, [], "a read");
  const src = fs.readFileSync("client/src/pages/eventlab/PerfFamily.tsx", "utf8");
  for (const s of ["defaultName={seasonalUpcomingScreenName(mv, dirFilter, lookaheadDays)}", "getSpec={() => seasonalUpcomingScreenSpec(data, scan, view, lookaheadDays, dirFilter, mv)}",
    "getConfig={() => seasonalUpcomingScreenConfig(serializeUpcoming(), mv)}", "useMemo<SeasonalScanOpts>(() => seasonalScanOf(seasonal),", "useMemo<SeasonalScanOpts>(() => seasonalScanOnBars(seasonalScanRaw, barMode),",
    "useState(UPCOMING_DEFAULTS.lookaheadDays)", "useState<UpcomingDir>(UPCOMING_DEFAULTS.dirFilter)", "useState<UpcomingSortKey>(UPCOMING_DEFAULTS.sortKey)", "presetKey={SEASONAL_ALERT_KEY}"]) assert.ok(src.includes(s), s);
  assert.ok(!/const LOOKAHEAD_OPTIONS = \[|"page:seasonal-upcoming"/.test(src), "one copy: lib/seasonalUpcomingDefaults");
  const sec = fs.readFileSync("client/src/pages/eventlab/SeasonalSections.tsx", "utf8");
  assert.ok(sec.includes('import { RANK_OPTIONS, SEASONAL_SETTINGS_DEFAULTS, type SeasonalSettings } from "@/lib/seasonalSettings";') && !sec.includes("export const RANK_OPTIONS"));
});

test("research-screen-mtf-setups: the scan's \"Alert me\" on each of the page's scopes as names or pairs are given", async () => {
  const SS = (await import("../server/alerts/pageScreenSpecs")).SCREEN_SPECS["research-screen-mtf-setups"] as typeof run;
  const [M, G] = await Promise.all([import("@/lib/mtfDefaults"), import("@/lib/scanScopeDefaults")]);
  writes.length = 0;
  const st = { ...M.DEFAULT_MTF_SETTINGS, baseTf: "W" as const, ...M.defaultsForBase("W"), targetPct: 4 };
  const one = await SS({ tickers: ["up1"], settings: st });
  const t1 = [{ kind: "ticker" as const, ticker: "UP1" }];
  const page = M.mtfScreenSpec(t1, st, "");
  assert.ok("spec" in page);
  assert.deepEqual([one.spec, one.summary, one.name, one.names], [page.spec, page.summary, "MTF Setups · Single · UP1", 1]);
  assert.deepEqual(Object.keys(one.spec), ["targets", "settings"]);
  const base = { customLegs: ["", "", ""], customDir: "long", onlyActive: false, gridOpen: false, groupScope: G.wholeWorkbookScope(), colFilters: {}, universePin: null };
  assert.deepEqual(one.config, { ticker: "UP1", settings: st, ...base, scope: "single", listTickers: [], pairA: "", pairB: "", combo: { legs: [], pairs: [] } }, "the page's serialize keys");
  assert.deepEqual(Object.keys(one.config!), ["ticker", "settings", "customLegs", "customDir", "onlyActive", "gridOpen", "scope", "listTickers", "pairA", "pairB", "groupScope", "combo", "colFilters", "universePin"]);
  const list = await SS({ tickers: ["UP1", "DN1", "OFFX"], settings: st });
  assert.deepEqual([list.name, list.config!.scope, list.config!.listTickers, list.names], ["MTF Setups · Ticker list", "list", ["UP1", "DN1", "OFFX"], 3], "typed names, as the page's list scope takes them");
  const pr = await SS({ pairs: [["up1", "dn1"]], settings: st });
  assert.deepEqual([pr.name, pr.spec.targets, pr.config!.scope, pr.config!.pairA, pr.config!.pairB], ["MTF Setups · Pair · UP1/DN1", [{ kind: "pair", a: "UP1", b: "DN1" }], "pair", "UP1", "DN1"]);
  const cb = await SS({ pairs: [["UP1", "DN1"], ["UP2", "DN2"]], settings: st });
  assert.deepEqual([cb.name, cb.config!.scope, cb.config!.combo], ["MTF Setups · Pair combos", "combos", { legs: [], pairs: [
    { tickerA: "UP1", tickerB: "DN1", a: "UP1", b: "DN1", label: "UP1/DN1", id: "UP1/DN1", kind: "pair" }, { tickerA: "UP2", tickerB: "DN2", a: "UP2", b: "DN2", label: "UP2/DN2", id: "UP2/DN2", kind: "pair" },
  ] }], "explicit pairs, which the combo picker restores ahead of its legs");
  const all = await SS({ settings: {} });
  const { fetchWorkbookTickers } = await import("@/lib/fetchWorkbookTickers");
  assert.deepEqual([all.name, all.config!.scope, all.spec.targets.map((t: { ticker: string }) => t.ticker)], ["MTF Setups · Universe", "universe", (await fetchWorkbookTickers()).map((t) => t.ticker.toUpperCase())], "no names: the whole workbook");
  assert.deepEqual(all.spec.settings, M.mtfSettingsOf({}), "the page's defaults");
  assert.deepEqual(writes, [], "a read");
  const src = fs.readFileSync("client/src/pages/MTFSetups.tsx", "utf8");
  for (const s of ["presetKey={MTF_ALERT_KEY}", "defaultName={mtfScreenName(scope, scanTargets)}", "getSpec={() => mtfScreenSpec(scanTargets, settings, asOf)}", "getConfig={serialize}",
    "if (isPairScope(s) !== isPairScope(prev)) setSettings((st) => targetOnScope(st, prev, s));", "setSettings(mtfSettingsOf(s.settings))"]) assert.ok(src.includes(s), s);
  assert.ok(!/const SCOPE_LABEL|PAIR_DEFAULT_TARGET = /.test(src), "one copy: lib/mtfDefaults");
  assert.match(fs.readFileSync("client/src/lib/mtfEngine.ts", "utf8"), /export \* from "@\/lib\/mtfDefaults";/);
});

test("research-mtf-setups: MTF Setups' Run scan by its own code (lib/mtfRun), the scope from what was asked, the table as it opens and the Net bias", async () => {
  const PR = (await import("../server/alerts/pageRuns")).PAGE_RUNS["research-mtf-setups"] as typeof run;
  const [M, R, TS] = await Promise.all([import("@/lib/mtfDefaults"), import("@/lib/mtfRun"), import("@/lib/tableSortRows")]);
  writes.length = 0;
  const st = { ...M.DEFAULT_MTF_SETTINGS, baseTf: "W" as const, ...M.defaultsForBase("W"), deepScan: false, hitRateThreshold: 0.4, minOccurrences: 3, freqFloorPerYear: 0 };
  const out = await PR({ tickers: ["up1", "dn1"], settings: st, asOf: "", onlyActive: false, limit: 5 });
  // The page's run on the same scope, as its Run button calls it.
  const targets = [{ kind: "ticker" as const, ticker: "UP1" }, { kind: "ticker" as const, ticker: "DN1" }];
  const page = await R.runMtfTargets(targets, { settings: st, scope: "list", bundle: null, asOf: "", metricSel: null, cancelRef: { current: false } });
  assert.ok(page.scan.qualified.length > 5, "the fixture's walks qualify setups");
  const order = TS.sortRowsBy(page.scan.qualified, (r) => r.hitRate, "hitRate", "desc");
  assert.deepEqual([out.scope, out.names, out.qualified, out.combos_evaluated, out.base_bars, out.note, out.listed], ["Ticker list", 2, page.scan.qualified.length, page.scan.combosEvaluated, page.scan.baseBars, page.note, order.length]);
  assert.deepEqual(out.rows.map((r: any) => [r.symbol, r.setup, r.direction, r.occurrences, r.last_fired, r.active_now]), order.slice(0, 5).map((r) => [r.symbol, r.legs.map((l) => l.label).join(" + "), r.direction, r.occurrences, r.lastFiredLabel, r.activeNow]));
  assert.deepEqual(out.net_bias, R.mtfNetBias(page.scan.qualified));
  assert.ok(out.rows.every((r: any, i: number) => i === 0 || r.hit_rate_pct <= out.rows[i - 1].hit_rate_pct), "hit rate, highest first");
  // Only active, and one name: the page's Single scope keeps every row.
  const active = await PR({ tickers: ["UP1"], settings: st, onlyActive: true, limit: 1000 });
  const one = await R.runMtfTargets([targets[0]], { settings: st, scope: "single", bundle: null, asOf: "", metricSel: null, cancelRef: { current: false } });
  assert.deepEqual([active.scope, active.qualified, active.listed, active.note], ["Single", one.scan.qualified.length, one.scan.qualified.filter((r) => r.activeNow).length, null]);
  assert.ok(active.rows.every((r: any) => r.active_now));
  // As of: the bars up to that day.
  const asOf = await PR({ tickers: ["UP1"], settings: st, asOf: "2022-06-30", limit: 1 });
  assert.ok(asOf.base_bars < active.base_bars, "fewer bars as of an earlier day");
  // A pair, its ratio.
  const pr = await PR({ pairs: [["up1", "dn1"]], settings: st, limit: 3 });
  assert.equal(pr.scope, "Pair");
  assert.ok(pr.rows.every((r: any) => r.symbol === "UP1/DN1"));
  assert.deepEqual(writes, [], "a read");
  const src = fs.readFileSync("client/src/pages/MTFSetups.tsx", "utf8");
  for (const x of ["const r = await runMtfTargets(scanTargets, { settings, scope, bundle, asOf, metricSel, cancelRef, setProgressLabel, setProgress });",
    "setScan(r.scan);", "setSkipped(r.skipped);", "setScanNote(r.note);", "const bias = useMemo(() => mtfNetBias(scan?.qualified), [scan]);"]) assert.ok(src.includes(x), x);
  assert.ok(!/const perSymbolKeep|await runMtfScan\(|RUN_LANES/.test(src), "one copy: lib/mtfRun");
});

test("research-screen-earnings-reaction: the Screen view's \"Alert me\" on names or a pair set, the refusals, and the nightly kind reads it", async () => {
  const SS = (await import("../server/alerts/pageScreenSpecs")).SCREEN_SPECS["research-screen-earnings-reaction"] as typeof run;
  const [E, CF, G] = await Promise.all([import("@/lib/earningsReactionDefaults"), import("@/lib/classFilterCore"), import("@/lib/scanScopeDefaults")]);
  const { ADAPTERS } = await import("../server/alerts/adapters");
  writes.length = 0;
  const names = ["UP1", "UP2", "DN1"];
  const out = await SS({ tickers: [...names, "NOPE"], settings: { band: 3, primaryH: 20, pool: "subsector" } });
  const settings = { ...E.EARNINGS_DEFAULTS, band: 3, primaryH: 20, pool: "subsector" as const };
  const rows = names.map((t) => ({ ticker: t, name: t, sector: "REIT", subsector: SUBSECTOR[t] }));
  const page = E.earningsReactionScreenSpec(rows, false, settings, true);
  assert.ok("spec" in page);
  assert.deepEqual([out.spec, out.summary, out.name], [page.spec, page.summary, "Earnings reaction · 3 names · 20d"]);
  assert.deepEqual(Object.keys(out.spec), ["tickers", "pairs", "groups", "band", "years", "primaryH", "minN", "pool", "lastDays", "surprise", "surpriseMin", "surpriseCfg", "runUp"], "the saved spec's keys in their old order");
  assert.deepEqual(out.spec.groups, Object.fromEntries(names.map((t) => [t, SUBSECTOR[t]])), "each name's own row: its sub-sector");
  assert.deepEqual([out.names, out.left_out], [3, ["NOPE"]]);
  assert.deepEqual(out.config, {
    settings, pairSet: { legs: [], explicit: [], flipped: [], excluded: [] }, classFilters: CF.serializeClassFilters(CF.emptyClassFilters()), search: "",
    manualTickers: names, basketId: "", groupScope: G.wholeWorkbookScope(),
  }, "EarningsFamily's presetConfig keys");
  assert.ok(Array.isArray(await ADAPTERS["earnings-reaction"](out.spec as never)));
  // A pair set read either way round; pooling is off for pairs, as on the page.
  const pr = await SS({ pairs: ["UP1/DN1"], settings: { pairPrints: "either", pool: "sector" } });
  assert.deepEqual([pr.spec.tickers, pr.spec.pairs, pr.spec.pool, pr.spec.groups, pr.name], [["UP1/DN1", "DN1/UP1"], true, "off", { "UP1/DN1": "Pair", "DN1/UP1": "Pair" }, "Earnings reaction · 2 pairs · 14d"]);
  assert.deepEqual(pr.config.pairSet, { legs: [], explicit: ["UP1/DN1"], flipped: [], excluded: [] });
  assert.ok((await SS({})).names > names.length, "no names: the whole workbook");
  assert.deepEqual(await SS({ settings: { asOf: "2024-01-02" } }), { refused: "Clear the as-of date first — a nightly alert runs on each night's data." });
  assert.deepEqual(await SS({ tickers: ["NOPE"] }), { refused: "Nothing in scope — pick a universe or basket first." });
  assert.deepEqual(writes, [], "a read");
  const src = fs.readFileSync("client/src/pages/eventlab/EarningsFamily.tsx", "utf8");
  for (const s of ["defaultName={earningsReactionScreenName(subjects.length, pairMode, settings.primaryH)}", "getSpec={() => earningsReactionScreenSpec(subjects, pairMode, settings, mView.isPrice)}",
    "return pairSubjects(earnPairs, pairSet.legs, settings.pairPrints)", "setSettings((s) => withSurpriseBasis(s, b))", "{POOLS.map((o) =>", "{YEARS_CHOICES.map((y) =>", "{SURPRISE_BASES.map((o) =>", "{SURPRISES.map((o) =>"]) assert.ok(src.includes(s), s);
  assert.ok(fs.readFileSync("client/src/lib/earningsReaction.ts", "utf8").includes('export * from "@/lib/earningsReactionDefaults";'));
});

test("research-ranking: Validate on the tab's own run, its fitted weights, the tab's settings, and its refusals", async () => {
  const R = (await import("../server/alerts/pageRuns")).PAGE_RUNS["research-ranking"] as typeof run;
  const [V, VD] = await Promise.all([import("@/lib/rankingValidateRun"), import("@/lib/rankingValidateDefaults")]);
  writes.length = 0;
  const ask = { metrics: ["P/FFO FY2", "Dividend Yield"], lowerIsBetter: ["P/FFO FY2"], weights: { "Dividend Yield": 0.5 } };
  const out = await R({ ...ask, validate: true });
  const v = out.validate;
  assert.ok(!v.not_run, v.not_run);
  // The tab's own run on the same names and settings.
  const names = Object.keys(series);
  const own = (await V.runRankingValidate({
    tickers: names, metrics: ask.metrics, weightsArr: V.validateWeights(ask.metrics, ask.weights), dirsArr: V.validateDirs(ask.metrics, { "P/FFO FY2": -1 }),
    c: VD.DEFAULT_VAL_CFG, scopeLevel: undefined, groupOf: () => undefined,
  }, { progress: () => {}, isCancelled: () => false }))!;
  assert.equal(v.names, own.meta.n);
  assert.equal(v.dropped_without_a_year_of_closes, 1, "SHORT has 60 bars");
  assert.equal(v.scope, "universe");
  assert.equal(v.rebalances, own.result.rows.length);
  assert.equal(v.every, "monthly");
  assert.deepEqual(v.horizons.map((h: any) => h.rank_correlation), own.result.summaries.map((s) => (s.icMean == null ? null : +s.icMean.toPrecision(6))));
  assert.deepEqual(v.horizons.map((h: any) => h.best_minus_worst_pct), own.result.summaries.map((s) => (s.lsMean == null ? null : +(s.lsMean * 100).toFixed(1))));
  assert.deepEqual(v.members.map((m: any) => m.metric), ask.metrics);
  const f = own.result.fit!;
  const fitted = V.fittedWeights(f, own.meta);
  assert.equal(v.fitted_weights.beats_noise, V.fitBeatsNoise(f));
  assert.deepEqual(v.fitted_weights.proposed.map((p: any) => p.weight), ask.metrics.map((m) => fitted.w[m]), "what Apply to Weights would set");
  assert.deepEqual(v.fitted_weights.proposed.map((p: any) => p.weight_now), [1, 0.5]);
  if (!v.fitted_weights.beats_noise) assert.match(v.fitted_weights.caution, /does not beat noise/);
  assert.equal(v.latest.best[0].ticker, own.result.latest!.scores[0].ticker);
  assert.deepEqual(writes, [], "a read");
  // The tab's settings by name, within groups.
  const small = await R({ ...ask, tickers: ["UP1", "UP2", "MID", "DN1", "DN2", "FLAT"], validate: { within: "subsector" } });
  assert.match(small.validate.not_run, /^No rebalance date had enough scoreable names/, "groups of 3, 2 and 1 names: none has the tab's 5");
  const q = await R({ ...ask, tickers: ["UP1", "UP2", "MID", "DN1", "DN2", "FLAT"], validate: { every: "quarterly", within: "sector", buckets: 3, years: 3 } });
  assert.equal(q.validate.every, "quarterly");
  assert.equal(q.validate.buckets, 3);
  assert.equal(q.validate.scope, "within Sector (1 group)");
  assert.equal(q.validate.years, 3);
  assert.ok(q.validate.buckets_by_horizon.every((h: any) => h.buckets.length <= 3));
  const w = await R({ metrics: ["Dividend Yield"], validate: { every: "weekly" } });
  assert.equal(w.validate.every, "weekly");
  assert.equal(w.validate.fitted_weights, undefined, "no fit for one metric, as on the tab");
  // The tab's refusals.
  assert.equal((await R({ ...ask, tickers: ["UP1", "UP2", "MID", "DN1"], validate: true })).validate.not_run, "Need at least 5 names in scope.");
  assert.match((await R({ ...ask, tickers: ["UP1", "UP2", "MID", "DN1", "SHORT"], validate: true })).validate.not_run, /^Only 4 name\(s\) have a year of closes/);
  await assert.rejects(R({ ...ask, validate: { years: 20 } }), /validate.years is a whole number from 1 to 15 \(the tab's range\)/);
  await assert.rejects(R({ ...ask, validate: { every: "daily" } }), /validate.every is one of weekly, monthly, quarterly, semi-annual, annual/);
  await assert.rejects(R({ ...ask, validate: { within: "country" } }), /validate.within is one of/);
});

// ── Re-rate and Residence ──
const VRR_BASE = { basis: "trailing", lookbackDays: 1260, pctMove: 20, levelMode: "percent", indMaType: "EMA", indMaPeriod: 200, indBasis: "price" };
const vrrPage = async (keys: string[], over: Record<string, unknown> = {}, sort = "rich", dir: "asc" | "desc" = "desc", horizon = 63) => {
  const [T, { fetchWorkbookTickers }] = await Promise.all([import("@/lib/vrrTable"), import("@/lib/fetchWorkbookTickers")]);
  const names = (await fetchWorkbookTickers()).map((t) => ({ ticker: t.ticker, name: t.name, economy: t.economy, sector: t.sector, subsector: t.subsector, industryGroup: t.industryGroup, industry: t.industry, subindustry: t.subindustry })) as any[];
  const st = { ...VRR_BASE, ...over } as any;
  const rows = await T.vrrSingleRows(names, keys, st);
  const { metrics, pairRatioMetric } = T.vrrMetricsOf(keys, "price");
  const shown = T.vrrShown(metrics, pairRatioMetric, keys, false, null);
  const ctx = { ...shown, tailsByKey: new Map(), horizon, indicatorMode: st.levelMode === "indicator", criticalMode: st.levelMode === "critical" };
  return { T, names, rows, ctx, shown, sorted: T.vrrSortRows(rows, sort as any, dir, shown.effSortMetric, ctx) };
};
test("research-val-rerate: the page's table on its own code, its defaults, and the page reads the same module", async () => {
  const R = (await import("../server/alerts/pageRuns")).PAGE_RUNS["research-val-rerate"] as typeof run;
  const [D, VC] = await Promise.all([import("@/lib/vrrDefaults"), import("@/lib/vrrColumns")]);
  writes.length = 0;
  const out = await R({});
  assert.equal(out.mode, "names");
  assert.deepEqual(out.settings, { anchor: "percent", move_pct: D.VRR_DEFAULTS.pctMove, lookback: "5Y", basis: "trailing", horizon: "3M", families: ["rerate", "time"] }, "the page's defaults");
  assert.deepEqual(out.metrics.map((m: { metric: string }) => m.metric), D.VRR_DEFAULTS.metricKeys);
  const { T, names, rows, ctx, sorted } = await vrrPage(D.VRR_DEFAULTS.metricKeys);
  assert.equal(out.names, names.length);
  assert.ok(rows.length >= 5 && rows.length < names.length, "SHORT has too little history");
  assert.deepEqual(out.no_reading, names.filter((t) => !rows.some((r) => r.meta.ticker === t.ticker)).map((t) => t.ticker));
  assert.deepEqual(out.rows.map((r: { ticker: string }) => r.ticker), sorted.map((r) => r.meta.ticker), "the page's order: richest first");
  const mk = D.VRR_DEFAULTS.metricKeys[0];
  const cols = VC.vrrColumns(T.vrrColCtx({ horizon: 63, pctMove: 20, indLabel: "EMA200", indBasis: "price", indicatorMode: false, criticalMode: false, basis: "trailing", lookbackDays: 1260 }), { level: false, tails: false, rerate: true, time: true }).filter((c) => c.col);
  assert.deepEqual(Object.keys(out.columns), cols.map((c) => c.col), "the page's columns for these families");
  assert.ok(out.columns.fwdRich.startsWith("Fwd 3M when rich: "), "the page's own words");
  for (const [i, r] of sorted.entries()) for (const c of cols) {
    const v = T.vrrCellValue(r, c.col!, mk, ctx);
    assert.equal(out.rows[i].readings[mk][c.col!], v == null ? null : +v.toPrecision(6), `${r.meta.ticker} ${c.col}`);
  }
  const first = out.rows[0].readings[mk], cell = sorted[0].byMetric[mk];
  assert.equal(Object.values(first.bands_pct_of_time).reduce((a: number, b: any) => a + b, 0) > 99, true, "the bands cover the history");
  assert.deepEqual(first.tail_days, { rich: cell.res!.fwd[63].rich.n, cheap: cell.res!.fwd[63].cheap.n, all: cell.res!.fwd[63].base.n, thin_below: 60 });
  const z = T.vrrZSummary(rows, mk, ctx.effMetrics[0])!;
  assert.deepEqual(out.cheap_fair_rich, { on: mk, cheap: z.cheap, fair: z.fair, rich: z.rich, median_z: +z.medianZ.toPrecision(6), names: z.n, rule: "z beyond ±1 on its own history, by the metric's orientation" });
  assert.deepEqual(out.sort, { by: "rich", metric: mk, dir: "desc" });
  assert.deepEqual(writes, [], "a read");
  // The page reads these modules.
  const page = fs.readFileSync("client/src/pages/ValuationRerateResidence.tsx", "utf8");
  for (const f of ["vrrSingleRows(", "vrrPairRows(", "vrrCustomPairRows(", "vrrSortRows(", "vrrCellValue(", "vrrTails(", "vrrZSummary(", "vrrColCtx(", "vrrMetricsOf(", "vrrShown(", "retBarsOf(", "VRR_DEFAULTS.pctMove", "VRR_DEFAULTS.lookbackDays", "PAIR_CONFIRM_ABOVE"]) assert.ok(page.includes(f), f);
});

test("research-val-rerate: two metrics, the other anchors, the level and tails families, a sort, a group, pinned pairs, a list", async () => {
  const R = (await import("../server/alerts/pageRuns")).PAGE_RUNS["research-val-rerate"] as typeof run;
  const keys = ["P/FFO FY2", "Dividend Yield"];
  const two = await R({ metrics: keys, families: ["level", "tails"], tailBars: "weekly", sort: "z", sortMetric: "Dividend Yield", dir: "asc" });
  assert.deepEqual(two.metrics.map((m: { metric: string; low_is_cheap: boolean }) => [m.metric, m.low_is_cheap]), [["P/FFO FY2", true], ["Dividend Yield", false]], "a yield reads the other way");
  const { T, rows, ctx } = await vrrPage(keys, {}, "z", "asc");
  const tails = T.vrrTails(rows, 5, 52);
  const ctx2 = { ...ctx, tailsByKey: tails };
  const sorted = T.vrrSortRows(rows, "z", "asc", "Dividend Yield", ctx2);
  assert.deepEqual(two.rows.map((r: { ticker: string }) => r.ticker), sorted.map((r) => r.meta.ticker), "sorted on the second metric's z");
  assert.ok("mean" in two.columns && "annVol" in two.columns && !("fwdRich" in two.columns));
  const r0 = sorted[0];
  assert.equal(two.rows[0].readings["Dividend Yield"].annVol, +T.vrrCellValue(r0, "annVol", "Dividend Yield", ctx2)!.toPrecision(6), "the tails on weekly bars");
  assert.equal(two.rows[0].readings["Dividend Yield"].m0, +r0.byMetric["Dividend Yield"].rr!.m0.toPrecision(6));
  assert.ok(two.rows[0].readings["Dividend Yield"].m0 > 1, "a yield in the page's units (percent)");
  assert.equal(two.cheap_fair_rich.on, "Dividend Yield");
  // Critical levels, and a moving average of the metric.
  const crit = await R({ anchor: "critical" });
  assert.ok(crit.rows.some((r: any) => r.readings["P/FFO FY2"].levels?.support || r.readings["P/FFO FY2"].levels?.resistance), "levels found on the metric's own history");
  assert.ok(crit.columns.proForma.startsWith("To support"));
  const ma = await R({ anchor: "indicator", maType: "SMA", maPeriod: 50, maOn: "metric", horizon: "1M", lookback: "2Y", basis: "expanding" });
  assert.deepEqual(ma.settings, { anchor: "indicator", ma: "SMA50", ma_on: "metric", lookback: "2Y", basis: "expanding", horizon: "1M", families: ["rerate", "time"] });
  const m = await vrrPage(["P/FFO FY2"], { levelMode: "indicator", indMaType: "SMA", indMaPeriod: 50, indBasis: "metric", lookbackDays: 500, basis: "expanding" }, "rich", "desc", 21);
  assert.deepEqual(ma.rows.map((r: { ticker: string }) => r.ticker), m.sorted.map((r) => r.meta.ticker));
  const a0 = m.sorted[0].byMetric["P/FFO FY2"].indAnchor!;
  assert.deepEqual(ma.rows[0].readings["P/FFO FY2"].ma, { label: a0.label, level: +a0.level.toPrecision(6), move_pct: +a0.move.toPrecision(6) });
  assert.ok("fwdRich" in ma.columns && ma.columns.fwdRich.startsWith("Fwd 1M"));
  // A group, names, a list, and pinned pairs (rows of the names table, its order).
  const grp = await R({ group: { level: "subsector", name: "retail" } });
  assert.deepEqual(grp.rows.map((r: { ticker: string }) => r.ticker).sort(), ["DN2", "UP2"]);
  const pin = await R({ tickers: ["UP1", "DN1", "NOPE"], pinned: ["up1/dn2"], sort: "ticker", dir: "asc" });
  assert.deepEqual(pin.rows.map((r: { ticker: string }) => r.ticker), ["DN1", "UP1", "UP1/DN2"], "a pinned pair stays in whatever the names");
  assert.deepEqual(pin.rows[2].legs, ["UP1", "DN2"]);
  assert.equal(pin.rows[2].pinned, true);
  assert.deepEqual(pin.not_in_workbook, ["NOPE"]);
  assert.deepEqual(pin.pinned, { asked: 1, with_reading: 1 });
  const fwd = await R({ sort: "fwdCheap" });
  assert.match(fwd.sort.note, /tail days first/);
});

test("research-val-rerate: pairs as ratios, on the price or a metric, and the page's refusals", async () => {
  const R = (await import("../server/alerts/pageRuns")).PAGE_RUNS["research-val-rerate"] as typeof run;
  const T = await import("@/lib/vrrTable");
  const legs = ["UP1", "UP2", "MID", "DN1"];
  const out = await R({ pairs: true, tickers: legs, top: 3 });
  assert.equal(out.mode, "pairs");
  assert.equal(out.pairs, 6);
  assert.deepEqual(out.metrics, [{ metric: "A/B Price Ratio" }]);
  const { fetchWorkbookTickers } = await import("@/lib/fetchWorkbookTickers");
  const names = (await fetchWorkbookTickers()).filter((t) => legs.includes(t.ticker)).sort((a, b) => a.ticker.localeCompare(b.ticker)) as any[];
  const rows = await T.vrrPairRows(names, "price", "P/FFO FY2", VRR_BASE as any, { aborted: false });
  const { metrics, pairRatioMetric } = T.vrrMetricsOf(["P/FFO FY2"], "price");
  const shown = T.vrrShown(metrics, pairRatioMetric, ["P/FFO FY2"], true, null);
  const sorted = T.vrrSortRows(rows, "rich", "desc", shown.effSortMetric, { ...shown, tailsByKey: new Map(), horizon: 63, indicatorMode: false, criticalMode: false });
  assert.deepEqual(out.rows.map((r: { ticker: string }) => r.ticker), sorted.slice(0, 3).map((r) => r.meta.ticker), "every pair of the names, A before B by ticker, in the page's order");
  assert.equal(out.more, sorted.length - 3);
  assert.ok(out.rows[0].readings.ratio && "rich" in out.rows[0].readings.ratio);
  assert.equal(out.cheap_fair_rich.on, "ratio");
  const mul = await R({ pairs: true, tickers: legs, pairBasis: "multiple", metrics: ["P/FFO FY2", "Dividend Yield"] });
  assert.deepEqual(mul.metrics, [{ metric: "A/B P/FFO FY2 Ratio", of: "P/FFO FY2", note: "pairs read the first metric only (the page's rule)" }]);
  const refused = async (spec: object, re: RegExp) => assert.rejects(R(spec), re);
  await refused({ anchor: "levels" }, /anchor is percent, critical, indicator/);
  await refused({ lookback: 5 }, /lookback is 1Y, .* or a number of days from 20/);
  await refused({ horizon: "2M" }, /horizon is 1M, 3M, 6M/);
  await refused({ maType: "XMA" }, /ma_type is SMA/);
  await refused({ families: ["rerate", "bogus"] }, /families are .*: not bogus/);
  await refused({ sort: "mean" }, /sort is ticker or a column shown/);
  await refused({ sortMetric: "P/AFFO FY2" }, /sort_metric is one of the metrics/);
  await refused({ pairs: true, pinned: ["UP1/DN1"] }, /leave pairs off to pin them/);
  await refused({ pinned: ["UP1"] }, /written A\/B/);
  await refused({ pairs: true, tickers: ["UP1"] }, /two names or more/);
  await refused({ group: { level: "sector", name: "Nope" } }, /no workbook name has sector "Nope"/);
  await refused({ tickers: ["NOPE"] }, /none of the names asked is a workbook name/);
  await refused({ move: -100 }, /move is a % above/);
});

// ── Bull / Bear (the Valuation Workbench's lens) ──
const bbAll = async () => (await (await import("@/lib/fetchWorkbookTickers")).fetchWorkbookTickers()).map((t) => ({
  ticker: t.ticker, name: t.name, subindustry: t.subindustry, industry: t.industry, industryGroup: t.industryGroup, sector: t.sector,
}));
const six6 = (v: number) => (Number.isFinite(v) ? +v.toPrecision(6) : null);
/** The One name view as the lens computes it: the subject first, then its peer pool, one context, one row. */
const bbOneName = async (subject: string, ui: import("@/lib/bullBearDefaults").BBUiSettings) => {
  const [D, M, U] = await Promise.all([import("@/lib/bullBearData"), import("@/lib/bullBearMultiple"), import("@/lib/bullBearUi")]);
  const all = await bbAll();
  const [me, rates] = await Promise.all([D.loadBullBearInput(subject, ui.period), D.loadTenYear()]);
  assert.ok(me, `${subject} has an input`);
  const pool = U.peerPool([subject], all, ui.peerLevel).filter((t) => t !== subject);
  const { inputs: peers } = await D.loadBullBearInputs(pool, ui.period);
  return M.bullBearAt(M.buildContext([me!, ...peers], all, rates, U.settingsFrom(ui), [subject]), subject)!;
};
const sameBbRow = (got: any, r: import("@/lib/bullBearMultiple").BBRow, what: string) => {
  for (const k of ["close", "est", "m0", "pct", "bear", "mid", "bull", "down", "toMid", "up", "bearPrice", "bullPrice"] as const) assert.equal(got[k], six6(r[k]), `${what} ${k}`);
  assert.equal(got.anchors_used, r.nOk, `${what} anchors used`);
  assert.equal(got.anchors_disagree, r.disagree, `${what} disagree`);
  assert.deepEqual(got.peers, { n: r.peers.length, level: r.peerLevel }, `${what} peers`);
};

test("research-bull-bear: the All names table on the page's own run, its defaults, your multiple, and the page reads the same modules", async () => {
  const R = (await import("../server/alerts/pageRuns")).PAGE_RUNS["research-bull-bear"] as typeof run;
  const [BD, BT, BR, BU] = await Promise.all([import("@/lib/bullBearDefaults"), import("@/lib/bullBearTable"), import("@/components/valuation/bullBearUniverse"), import("@/lib/bullBearUi")]);
  writes.length = 0;
  const out = await R({});
  assert.equal(out.view, "all names");
  assert.deepEqual(out.settings, { period: "P/FFO FY1", band: "20/80", horizon: "12M", lookback: "10Y", peers: "subindustry", rate_move: "Hist", widen_bear: "×1.5" }, "the page's defaults");
  const all = await bbAll();
  const res = (await BR.runBullBearUniverse({ subjects: all.map((t) => t.ticker), all, ui: BD.DEFAULT_UI }))!;
  assert.ok(res.rows.length >= 5, "the walks have bull and bear rows");
  assert.equal(out.names, all.length);
  assert.equal(out.rows_with_reading, res.rows.length);
  const sorted = BT.bbSortRows(BT.bbAllRows(res.rows, new Map(all.map((t) => [t.ticker, t])), { "UP1|FY1": 15 }, "FY1"), BT.columns("FY1"), { key: "rr", dir: -1 });
  assert.deepEqual(out.rows.map((r: { ticker: string }) => r.ticker), sorted.map((x) => x.t), "the page's order: best R/R first");
  for (const [i, x] of sorted.entries()) {
    sameBbRow(out.rows[i], x.r, x.t);
    assert.equal(out.rows[i].midPrice, six6(x.midPrice), `${x.t} mid price`);
    assert.equal(out.rows[i].rr, Number.isFinite(x.r.down) && x.r.down >= 0 ? "all ↑" : six6(x.r.skew), `${x.t} R/R`);
    // The lens's rule: shown when widening moved a bear there is.
    assert.equal(out.rows[i].bear_before_widening, Number.isFinite(x.r.bearRaw) && x.r.bearRaw !== x.r.bear ? six6(x.r.bearRaw) : undefined, `${x.t} the bear before widening`);
    assert.equal(out.rows[i].anchors, undefined, "anchors only when asked");
  }
  const c = BT.bbCounts(res.rows);
  assert.deepEqual(out.summary, { rr_at_least_1_5: c.up, rr_at_most_0_67: c.down, anchors_disagree: c.dis, median_rr: six6(c.med) });
  const up1 = out.rows.find((r: { ticker: string }) => r.ticker === "UP1"), r1 = res.rows.find((r) => r.ticker === "UP1")!;
  assert.deepEqual(up1.yours, { multiple: 15, price: six6(15 * r1.est), move_pct: six6(BU.move(r1.m0, 15)),
    where: 15 < r1.bear ? "below the bear case" : 15 > r1.bull ? "above the bull case" : "inside the blended range" }, "your multiple, from the page's pref");
  assert.equal(out.your_multiples, 1);
  assert.ok(out.columns.rr.startsWith("R/R (up ÷ down). ") && out.columns.rr.includes("Did not predict 12-month returns"), "the page's own words, its warning too");
  assert.ok(out.columns.bearPrice.startsWith("Implied price ($): Bear. "));
  assert.deepEqual(out.sort, { by: "rr", dir: "desc" });
  assert.deepEqual(writes, [], "a read: no pref posted back");
  // The page reads these modules.
  const allNames = fs.readFileSync("client/src/components/valuation/BullBearAllNames.tsx", "utf8");
  for (const f of ["bbAllRows(", "bbSortRows(", "bbCounts(", "columns(period)", '"@/lib/bullBearTable"']) assert.ok(allNames.includes(f), `All names reads ${f}`);
  const controls = fs.readFileSync("client/src/components/valuation/bullBearControls.tsx", "utf8");
  for (const f of ['from "@/lib/bullBearDefaults"', 'from "@/lib/bullBearUi"']) assert.ok(controls.includes(f), `the controls re-export ${f}`);
  assert.ok(!/export (const|function) (DEFAULT_UI|settingsFrom|peerPool|readUiSettings)\b/.test(controls), "no second copy in the controls");
  assert.ok(fs.readFileSync("client/src/lib/bullBearData.ts", "utf8").includes('from "./bullBearDefaults"'), "the periods are the defaults module's");
});

test("research-bull-bear: one name is the One name view (its four anchors), on the page's defaults and on other settings", async () => {
  const R = (await import("../server/alerts/pageRuns")).PAGE_RUNS["research-bull-bear"] as typeof run;
  const [BD, BM, BU] = await Promise.all([import("@/lib/bullBearDefaults"), import("@/lib/bullBearMultiple"), import("@/lib/bullBearUi")]);
  const out = await R({ ticker: "up1" });
  assert.equal(out.view, "one name");
  assert.equal(out.rows.length, 1);
  const row = await bbOneName("UP1", BD.DEFAULT_UI);
  sameBbRow(out.rows[0], row, "UP1");
  assert.deepEqual(out.rows[0].anchors.map((a: { anchor: string }) => a.anchor), BM.ANCHOR_KEYS.map((k) => BM.ANCHOR_LABELS[k]));
  for (const [i, k] of BM.ANCHOR_KEYS.entries()) {
    const a = row.anchors[k], got = out.rows[0].anchors[i];
    assert.deepEqual(got, { anchor: BM.ANCHOR_LABELS[k], used: a.ok, bear: six6(a.bear), mid: six6(a.mid), bull: six6(a.bull), bear_price: six6(a.bear * row.est), bull_price: six6(a.bull * row.est),
      down_pct: six6(BU.move(row.m0, a.bear)), up_pct: six6(BU.move(row.m0, a.bull)), your_percentile: six6(BU.quantileOf(a.samples, 15)), n: a.n || null, note: a.note }, `UP1 ${k}`);
  }
  assert.ok(row.anchors.own.ok && row.anchors.rates.ok, "own history and rates read on four years");
  // Other settings: FY2, the 10/90 band, 6M, 5Y, sector peers, a 50bp rate move, no widening.
  const ui = { period: "FY2" as const, band: 10, horizon: 126, lookback: 1260, peerLevel: "sector" as const, shock: 50, bearWiden: 1 };
  const o2 = await R({ ticker: "DN1", period: "FY2", band: "10/90", horizon: "6M", lookback: "5Y", peers: "sector", rateMove: 50, widenBear: 1 });
  assert.deepEqual(o2.settings, { period: "P/FFO FY2", band: "10/90", horizon: "6M", lookback: "5Y", peers: "sector", rate_move: "±50bp", widen_bear: "Off" });
  const r2 = await bbOneName("DN1", ui);
  sameBbRow(o2.rows[0], r2, "DN1 FY2");
  assert.equal(r2.bear, r2.bearRaw, "no widening");
  assert.equal(o2.rows[0].bear_before_widening, undefined);
  assert.equal(o2.rows[0].yours, undefined, "no multiple of yours on DN1");
  assert.notEqual(o2.rows[0].bear, out.rows[0].bear);
});

test("research-bull-bear: names, a list, a group, a sort, anchors on many names, and the page's refusals", async () => {
  const R = (await import("../server/alerts/pageRuns")).PAGE_RUNS["research-bull-bear"] as typeof run;
  const byTicker = await R({ sort: "ticker", top: 2 });
  assert.deepEqual(byTicker.sort, { by: "ticker", dir: "asc" }, "a text column sorts A to Z first, as the page's does");
  assert.equal(byTicker.rows.length, 2);
  assert.equal(byTicker.more, byTicker.rows_with_reading - 2);
  assert.ok(byTicker.rows[0].ticker < byTicker.rows[1].ticker);
  const asked = await R({ tickers: ["UP1", "DN1", "NOPE"], sort: "m0", dir: "asc", anchors: true });
  assert.equal(asked.names, 2);
  assert.deepEqual(asked.not_in_workbook, ["NOPE"]);
  assert.ok(asked.rows[0].m0 <= asked.rows[1].m0);
  assert.equal(asked.rows[0].anchors.length, 4);
  const list = await R({ list: { name: "Scratch", tickers: ["UP1", "MID", "DN1"] } });
  assert.equal(list.names, 3);
  const group = await R({ group: { level: "subsector", name: "retail" } });
  assert.deepEqual(group.rows.map((r: { ticker: string }) => r.ticker).sort(), ["DN2", "UP2"]);
  const ltm = await R({ period: "LTM" });
  assert.equal(ltm.rows_with_reading, 0);
  assert.equal(ltm.no_positive_pffo.length, ltm.names, "no P/FFO LTM in the fake");
  const refused = (spec: Record<string, unknown>, re: RegExp) => assert.rejects(R(spec), re);
  await refused({ ticker: "UP1", period: "LTM" }, /UP1 has no positive P\/FFO LTM history/);
  await refused({ ticker: "UP1", tickers: ["DN1"] }, /not both/);
  await refused({ ticker: "UP1/DN1" }, /works on single names/);
  await refused({ ticker: "NOPE" }, /NOPE is not a workbook name/);
  await refused({ band: "30/70" }, /band is 10\/90, 20\/80, 25\/75/);
  await refused({ horizon: "2Y" }, /horizon is 3M, 6M, 12M/);
  await refused({ rateMove: 75 }, /rate_move is Hist/);
  await refused({ sort: "range" }, /sort is one of ticker/);
  await refused({ dir: "up" }, /dir is asc or desc/);
  await refused({ group: { level: "nope", name: "x" } }, /group.level is/);
  await refused({ tickers: ["NOPE"] }, /none of the names asked is a workbook name/);
});

// ── Price Attribution (the Valuation Workbench's Attribution lens) ──
/** The Single view as the page computes it: its loader, the view on a frequency, the multiple's context, the takeaway. */
const attrSingle = async (symbol: string, mode: string, period: string, windowDays: number, freq: "daily" | "weekly" | "monthly", rolling: number) => {
  const [A, AV, AC] = await Promise.all([import("@/lib/attribution"), import("@/lib/attributionView"), import("@/lib/attributionContext")]);
  const res = (await A.loadBasisAlignedAny(symbol, mode as any, period as any, undefined, () => undefined))!;
  const v = AV.deriveAttributionView(res.aligned, freq, windowDays, rolling);
  const ctx = AC.multipleContext(v.alignedView, v.start, freq, AC.multipleName(A.getBasisDef(res.basis, period as any).label, period as any));
  return { res, v, ctx, takeaway: AV.attributionTakeaway(symbol, AV.windowPhrase(windowDays), v.cumPath, v.summary!, ctx) };
};

test("research-attribution: the Table on the page's own run, order and aggregate, its defaults, and the page reads the same modules", async () => {
  const R = (await import("../server/alerts/pageRuns")).PAGE_RUNS["research-attribution"] as typeof run;
  const [A, AT] = await Promise.all([import("@/lib/attribution"), import("@/lib/attributionTable")]);
  writes.length = 0;
  const out = await R({});
  assert.equal(out.view, "table");
  assert.equal(out.basis, "auto (FFO, then EPRA, then EPS) FY2");
  assert.equal(out.window, "1Y");
  assert.equal(out.roll_adjust, true);
  assert.equal(A.getRollAdjust(), true, "the page's switch, on");
  const all = (await (await import("@/lib/fetchWorkbookTickers")).fetchWorkbookTickers()).map((t) => t.ticker);
  const rows = await AT.attributionRows(all, "auto", "FY2", 252);
  assert.ok(rows.length >= 5, "the walks have a split");
  const sorted = AT.sortAttributionRows(rows, "multipleShare", "desc");
  assert.deepEqual(out.rows.map((r: { ticker: string }) => r.ticker), sorted.map((r) => r.ticker), "the page's order: most from the multiple first");
  for (const [i, r] of sorted.entries()) {
    assert.deepEqual(out.rows[i], { ticker: r.ticker, name: r.ticker, basis: r.basis, price_move_pct: six6(r.totalPct), rerating_log_pct: six6(r.multiplePct),
      revisions_log_pct: six6(r.estimatePct), share_from_rerating: six6(r.multipleShare * 100), drivers: r.sameDirection ? "aligned" : "offsetting" }, r.ticker);
  }
  const agg = AT.attributionAggregate(rows)!;
  assert.deepEqual(out.equal_weight, { n: agg.n, rerating_log_pct: six6(agg.mult), revisions_log_pct: six6(agg.est), price_move_pct: six6(agg.total),
    share_from_rerating: six6(agg.multShare * 100), share_from_revisions: six6(agg.estShare * 100) });
  assert.ok(out.columns.rerating_log_pct.startsWith("Re-rating (log %). Change in the valuation multiple over the 1Y window"), "the page's own words");
  assert.deepEqual(out.sort, { by: "multipleShare", dir: "desc" });
  assert.deepEqual(writes, [], "a read");
  // The page and the lens read these modules.
  const page = fs.readFileSync("client/src/pages/ValuationWorkbench.tsx", "utf8");
  for (const f of ["attributionRows(", "attributionAggregate(", "sortAttributionRows(", '"@/lib/attributionTable"']) assert.ok(page.includes(f), `the Workbench reads ${f}`);
  const lens = fs.readFileSync("client/src/components/valuation/AttributionLens.tsx", "utf8");
  assert.ok(lens.includes('from "@/lib/attributionView"') && !/^export function (deriveAttributionView|attributionTakeaway)/m.test(lens), "the lens's view is the lib's");
  assert.ok(fs.readFileSync("client/src/components/AttributionValuation.tsx", "utf8").includes('from "@/lib/attributionContext"'));
  assert.ok(fs.readFileSync("client/src/lib/attribution.ts", "utf8").includes('from "./attributionDefaults"'));
});

test("research-attribution: one symbol is the Single view (its split, takeaway, multiple's context and paths), a ticker and a pair", async () => {
  const R = (await import("../server/alerts/pageRuns")).PAGE_RUNS["research-attribution"] as typeof run;
  const out = await R({ symbol: "up1" });
  assert.equal(out.view, "single");
  const { res, v, ctx, takeaway } = await attrSingle("UP1", "auto", "FY2", 252, "daily", 21);
  const s = v.summary!;
  assert.equal(out.basis, `${res.basis} FY2`);
  assert.deepEqual([out.start, out.end], [s.startDate, s.endDate]);
  assert.deepEqual([out.price_move_pct, out.price_move_log_pct, out.rerating_log_pct, out.revisions_log_pct, out.share_from_rerating, out.residual_log_pct],
    [six6(s.totalSimple), six6(s.total), six6(s.mult), six6(s.est), six6(s.multShare * 100), six6(s.total - s.mult - s.est)]);
  assert.equal(out.takeaway, takeaway, "the page's own sentence");
  assert.match(out.takeaway, /^UP1 (rose|fell) .* over 1 year: /);
  assert.ok(ctx, "five years' multiple");
  assert.deepEqual(out.multiple, { name: ctx!.name, now: six6(ctx!.now), at_start: six6(ctx!.atStart), average: six6(ctx!.mean), sd: six6(ctx!.sd), z: six6(ctx!.z),
    percentile: six6(ctx!.pct), min: six6(ctx!.min), max: six6(ctx!.max), since: ctx!.since, years: six6(ctx!.years),
    reads: (await import("@/lib/attributionContext")).richCheap(ctx!.z).label, lookback: (await import("@/lib/attributionContext")).lookbackLabel(ctx!) });
  const last = v.cumPath.at(-1)!;
  assert.deepEqual(out.cumulative_month_ends.at(-1), { date: last.date, total: six6(last.total), multiple: six6(last.mult), estimate: six6(last.est) });
  assert.ok(out.cumulative_month_ends.length >= 12 && out.cumulative_month_ends.length <= 14, "one a month over the year");
  assert.equal(out.rolling.bars, 21);
  // A pair on weekly bars, another basis and window, the roll switch off.
  const p = await R({ symbol: "up1/dn1", basis: "FFO", period: "FY1", window: "6M", frequency: "weekly", rolling: 13, rollAdjust: false });
  const A = await import("@/lib/attribution");
  assert.equal(A.getRollAdjust(), false);
  const pr = await attrSingle("UP1/DN1", "FFO", "FY1", 126, "weekly", 13);
  assert.equal(p.symbol, "UP1/DN1");
  assert.equal(p.window, "6M");
  assert.equal(p.rerating_log_pct, six6(pr.v.summary!.mult));
  assert.equal(p.takeaway, pr.takeaway);
  assert.equal(p.rolling.month_ends.at(-1).total, six6(pr.v.rollingPath.at(-1)!.total));
  A.setRollAdjust(true);
});

test("research-attribution: names, a list, a group, a sort, the YTD window, and the page's refusals", async () => {
  const R = (await import("../server/alerts/pageRuns")).PAGE_RUNS["research-attribution"] as typeof run;
  const asked = await R({ tickers: ["UP1", "DN1", "NOPE"], sort: "ticker", dir: "asc" });
  assert.equal(asked.names, 2);
  assert.deepEqual(asked.not_in_workbook, ["NOPE"]);
  assert.deepEqual(asked.rows.map((r: { ticker: string }) => r.ticker), ["DN1", "UP1"]);
  const list = await R({ list: { name: "Scratch", tickers: ["UP1", "MID", "DN1"] }, top: 2 });
  assert.equal(list.names, 3);
  assert.equal(list.rows.length, 2);
  assert.equal(list.more, list.rows_with_reading - 2);
  const group = await R({ group: { level: "subsector", name: "retail" }, window: "YTD" });
  assert.equal(group.window, "YTD");
  assert.deepEqual(group.rows.map((r: { ticker: string }) => r.ticker).sort(), ["DN2", "UP2"]);
  const days = await R({ window: 40, tickers: ["UP1"] });
  assert.equal(days.window, "40d");
  const ltm = await R({ period: "LTM" });
  assert.equal(ltm.rows_with_reading, 0);
  assert.equal(ltm.no_basis.length, ltm.names, "no LTM estimate in the fake");
  const refused = (spec: Record<string, unknown>, re: RegExp) => assert.rejects(R(spec), re);
  await refused({ symbol: "UP1", tickers: ["DN1"] }, /not both/);
  await refused({ symbol: "BASKET:b-scratch" }, /a basket: give its names as tickers/);
  await refused({ symbol: "A/B/C" }, /a pair is written A\/B/);
  await refused({ symbol: "NOPE" }, /NOPE: no price, multiple and estimate on any basis for FY2/);
  await refused({ frequency: "weekly" }, /the Single view's: give a symbol/);
  await refused({ window: "2W" }, /window is 1M, 3M, 6M, YTD, 1Y, 2Y, 3Y, 5Y or a number/);
  await refused({ window: 1 }, /window is/);
  await refused({ period: "FY3" }, /period is FY0, FY1, FY2, LTM, ACT/);
  await refused({ basis: "XYZ" }, /basis is auto, FFO, AFFO, EPS, EPRA, Default/);
  await refused({ sort: "nope" }, /sort is one of ticker/);
  await refused({ symbol: "UP1", rolling: 1 }, /rolling is a whole number of bars/);
  await refused({ group: { level: "sector", name: "Nope" } }, /no workbook name has sector "Nope"/);
});

// ── The Premium / Discount lens's verdict and its track record ──
/** What the lens computes for a state: its loaders, today's verdict, the track record (lib/pdLoad, lib/pdVerdictCore). */
const pdDirect = async (st: Record<string, any>, band = 0.2, valMetric = "P/FFO FY2", growthMetric = "FY2 FFO Growth") => {
  const [DS, PL, PV] = await Promise.all([import("@/lib/dataService"), import("@/lib/pdLoad"), import("@/lib/pdVerdictCore")]);
  const tickers = await DS.getTickers();
  const agg = st.basketAggregation ?? "capWeighted";
  const base = { compareMode: "peer", target: "", peerTicker: "", basketSelected: null, groupAKind: "classification", groupBKind: "classification",
    basketGroupA: null, basketGroupB: null, groupADim: "subindustry", groupAValue: "", groupBDim: "subindustry", groupBValue: "__ALL__", ...st } as any;
  const ser = await PL.loadPdSeries({ ...base, dimension: st.dimension ?? "subindustry", peerLabel: st.peerLabel ?? "", valMetric, growthMetric, peerOpts: undefined,
    fetchBasketMetric: (b: any, m: string) => PL.pdFetchBasketMetric(b, m, agg) });
  const cl = await PL.loadPdCloses({ ...base, peerTickers: st.peerLabel ? DS.filterTickersByDimension(tickers, st.dimension, st.peerLabel) : [], tickers, basketAggregation: agg });
  const last = PV.pdLastValues(ser.premiumSeries, ser.growthSeries);
  return { ser, cl, last, v: PV.pdVerdictAnalysis(ser.premiumSeries, ser.growthSeries, last, band, valMetric), bt: PV.pdTrackRecord(ser.premiumSeries, ser.growthSeries, cl.closesA, cl.closesB, band, valMetric) };
};
const pdHeld = (out: any, want: Awaited<ReturnType<typeof pdDirect>>) => {
  const { ser, last, v, bt } = want;
  assert.equal(out.premium_pct, six6(last.lastP));
  assert.equal(out.growth_gap, six6(last.lastG));
  assert.equal(out.as_of, ser.premiumSeries.at(-1).time);
  assert.deepEqual([out.verdict, out.rationale, out.score], [v.label, v.rationale, v.score]);
  assert.deepEqual(out.premium_given_growth && [out.premium_given_growth.n, out.premium_given_growth.median_premium_pct, out.premium_given_growth.today_percentile],
    v.premGivenGrowth && [v.premGivenGrowth.n, six6(v.premGivenGrowth.median), six6(v.premGivenGrowth.todayPctile)]);
  assert.deepEqual(out.growth_given_premium?.when_premium_pct_between, v.growthGivenPrem ? [six6(v.growthGivenPrem.bandLo), six6(v.growthGivenPrem.bandHi)] : undefined);
  assert.equal(out.implied_premium_pct, six6(v.impliedPrem));
  for (const k of ["attractive", "neutral", "expensive"] as const) {
    const s = bt?.[k];
    assert.deepEqual(out.track_record?.[k] && [out.track_record[k].samples, out.track_record[k].median_relative_return_pp, out.track_record[k].called_right_pct],
      s ? [s.n, six6(s.median), six6(s.hitRate)] : (bt ? null : undefined), k);
  }
};

test("research-pd-verdict: peers, another name, a list and two groups on the lens's own loaders, verdict and track record", async () => {
  const R = (await import("../server/alerts/pageRuns")).PAGE_RUNS["research-pd-verdict"] as typeof run;
  writes.length = 0;
  // Retail (DN2 against UP2): Office holds SHORT, whose 60 bars the lens's peer median needs on every day.
  const peer = await R({ ticker: "dn2", level: "subsector" });
  assert.equal(peer.compare, "peer");
  assert.equal(peer.comparison, "peer median · Retail");
  assert.deepEqual([peer.val_metric, peer.growth_metric, peer.band], ["P/FFO FY2", "FY2 FFO Growth", 0.2]);
  const pw = await pdDirect({ compareMode: "peer", target: "DN2", dimension: "subsector", peerLabel: "Retail" });
  pdHeld(peer, pw);
  assert.equal(peer.names_in_comparison, pw.ser.peerCount);
  assert.ok(pw.bt && pw.v.label !== "—", "four years of the fake's bars give a verdict and a track record");
  assert.equal(peer.track_record.horizon_days, 252);
  assert.match(peer.track_record.reads, /read Attractive's share against the Neutral row/);
  // Another name, a band and another valuation metric.
  const vs = await R({ compare: "ticker", ticker: "UP1", vs: "dn2", band: 0.35, valMetric: "P/AFFO FY2" });
  assert.equal(vs.comparison, "vs DN2");
  pdHeld(vs, await pdDirect({ compareMode: "ticker", target: "UP1", peerTicker: "DN2" }, 0.35, "P/AFFO FY2"));
  // A saved list, cap-weighted and by its median.
  for (const weighting of ["capWeighted", "median"] as const) {
    const b = await R({ compare: "basket", ticker: "UP1", list: { name: "Scratch", tickers: ["MID", "DN1", "UP2"] }, weighting });
    assert.equal(b.comparison, "basket Scratch");
    assert.ok(Number.isFinite(b.premium_pct) && b.verdict, `a list's ${weighting} gives a premium and a verdict`);
    pdHeld(b, await pdDirect({ compareMode: "basket", target: "UP1", basketAggregation: weighting, basketSelected: { id: "list:Scratch", name: "Scratch", tickers: ["MID", "DN1", "UP2"] } }));
  }
  // Two groups: Office vs Retail, then Office vs a list; group A defaults to the ticker's own value at its level.
  const g = await R({ compare: "group", groupA: { level: "subsector", name: "Office" }, groupB: { level: "subsector", name: "Retail" } });
  assert.equal(g.subject, "Office");
  assert.equal(g.comparison, "Office vs Retail");
  const gw = await pdDirect({ compareMode: "group", groupADim: "subsector", groupAValue: "Office", groupBDim: "subsector", groupBValue: "Retail" });
  pdHeld(g, gw);
  assert.deepEqual(g.names_in_comparison, { group_a: gw.ser.peerCountA, group_b: gw.ser.peerCountB });
  const gl = await R({ compare: "group", ticker: "DN2", groupA: { level: "subsector" }, groupB: { list: { name: "Scratch", tickers: ["UP1", "MID", "DN1"] } }, weighting: "median" });
  assert.equal(gl.comparison, "Retail vs Scratch");
  assert.ok(Number.isFinite(gl.premium_pct), "a group against a list's median");
  pdHeld(gl, await pdDirect({ compareMode: "group", basketAggregation: "median", groupADim: "subsector", groupAValue: "Retail", groupBKind: "basket",
    basketGroupB: { id: "list:Scratch", name: "Scratch", tickers: ["UP1", "MID", "DN1"] } }));
  assert.deepEqual(writes, [], "a read");
  // The lens reads these modules.
  const lens = fs.readFileSync("client/src/components/valuation/PremiumDiscountLens.tsx", "utf8");
  for (const f of ["pdVerdictAnalysis(", "pdTrackRecord(", "loadPdSeries(", "loadPdCloses(", "pdFetchBasketMetric(", "pdLastValues(", "pdComparisonLabel(", "PD_BANDS.map("])
    assert.ok(lens.includes(f), `the lens reads ${f}`);
  assert.ok(!/const rvBacktest = useMemo\(\(\) => \{/.test(lens) && !/const medianFromSeries/.test(lens), "the lens's own copies are gone");
});

test("research-pd-verdict: too little history says so, and the lens's refusals", async () => {
  const R = (await import("../server/alerts/pageRuns")).PAGE_RUNS["research-pd-verdict"] as typeof run;
  // SHORT's 60 bars are the verdict's least (60 paired days), short of a track record's 120.
  const short = await R({ compare: "ticker", ticker: "SHORT", vs: "UP1" });
  pdHeld(short, await pdDirect({ compareMode: "ticker", target: "SHORT", peerTicker: "UP1" }));
  assert.equal(short.track_record, null);
  assert.match(short.track_record_note, /needs ~120 paired premium\/growth points and 300 aligned closes/);
  const refused = (spec: Record<string, unknown>, re: RegExp) => assert.rejects(R(spec), re);
  await refused({}, /ticker: the name the peers/);
  await refused({ ticker: "NOPE" }, /ticker NOPE is not a workbook name/);
  await refused({ ticker: "UP1" }, /UP1 has no subindustry/);
  await refused({ ticker: "FLAT", level: "subsector" }, /no other workbook name has subsector "Alone"/);
  await refused({ compare: "ticker", ticker: "UP1", vs: "up1" }, /vs: another name than the ticker/);
  await refused({ compare: "ticker", ticker: "UP1" }, /vs \(none\) is not a workbook name/);
  await refused({ compare: "basket", ticker: "UP1", list: { name: "One", tickers: ["DN1"] } }, /list: a list of at least 2 names/);
  await refused({ ticker: "UP1", level: "subsector", vs: "DN1" }, /vs is the other name's \(compare: ticker\)/);
  await refused({ ticker: "UP1", level: "subsector", list: { name: "Scratch", tickers: ["MID", "DN1"] } }, /list is the comparison's/);
  await refused({ compare: "group", groupA: { level: "subsector", name: "Office" }, groupB: { level: "subsector", name: "Office" } }, /the same group/);
  await refused({ compare: "group", groupA: { level: "subsector", name: "Nope" } }, /group_a: no workbook name has subsector "Nope"/);
  await refused({ compare: "group" }, /group_a: a group \(level and name\) or a list/);
  await refused({ ticker: "UP1", level: "subsector", band: 0.3 }, /band is 0.05, 0.1, 0.2, 0.35, 0.5/);
  await refused({ compare: "pairs" }, /compare is peer, ticker, group, basket/);
  await refused({ ticker: "UP1", level: "subsector", weighting: "mean" }, /weighting is capWeighted, median/);
  // A list's median is the lens's dated series, as its cap-weighted one is (it was by date index: every premium empty).
  const PL = await import("@/lib/pdLoad");
  const [DS] = await Promise.all([import("@/lib/dataService")]);
  const med = await DS.getGroupMedianSeries(["MID", "DN1"], "P/FFO FY2");
  assert.ok(med.groupSeries.length > 0 && med.groupSeries.every((p: any) => typeof p.time === "string" && Number.isFinite(p.value)));
  assert.equal(med.peerCount.length, med.groupSeries.length);
  const both = await PL.loadPdSeries({ compareMode: "group", target: "UP1", dimension: "subsector", peerLabel: "", valMetric: "P/FFO FY2", growthMetric: "FY2 FFO Growth",
    peerOpts: undefined, peerTicker: "", basketSelected: null, groupAKind: "basket", groupBKind: "basket", basketGroupA: { id: "a", name: "A", tickers: ["UP1", "UP2"] },
    basketGroupB: { id: "b", name: "B", tickers: ["MID", "DN1"] }, groupADim: "subsector", groupAValue: "", groupBDim: "subsector", groupBValue: "", fetchBasketMetric: (bk: any, m: string) => PL.pdFetchBasketMetric(bk, m, "median") });
  assert.ok(both.premiumSeries.length > 0 && both.premiumSeries.every((p: any) => p && typeof p.time === "string"), "two lists' medians pair by date");
  const ll = await R({ compare: "group", groupA: { list: { name: "A", tickers: ["UP1", "UP2"] } }, groupB: { list: { name: "B", tickers: ["MID", "DN1"] } }, weighting: "median" });
  assert.equal(ll.comparison, "A vs B");
  assert.ok(Number.isFinite(ll.premium_pct) && ll.verdict);
  await refused({ ticker: "UP1", level: "subsector", groupB: { name: "Retail" } }, /group_a and group_b are compare: group's/);
});

// ── Correlation's Regression (research-regression): the panel's own code ──

/** The fit as the panel makes it from these settings and names (lib/regressionRun over the loader and the fit). */
async function regDirect(over: Record<string, unknown>, members: { ticker: string; label: string; inWorkbook: boolean }[]) {
  const [RD, RV, L, MR] = await Promise.all([import("@/lib/regressionDefaults"), import("@/lib/regressionRun"), import("@/lib/metricRegressionLoad"), import("@/lib/metricRegression")]);
  const cfg = { ...RD.DEFAULT_REGRESSION, ...over } as import("@/lib/regressionDefaults").RegressionCfg;
  const load = await L.loadRegression(RV.regressionSpec(cfg), members);
  const r = MR.runRegression(load.data, RV.regressionFitCfg(cfg, new Date().getUTCFullYear()));
  return { load, r, ...RV.regressionPredictions(r, load.data.x, load.data.y, cfg.move), step: MR.stepOf(load.data.x).step };
}
const wbMember = (t: string) => ({ ticker: t, label: t, inWorkbook: true });

test("research-regression: the Regression tab by its own code, pooled, on a level's group, one name, and X a macro series or a ticker", async () => {
  const R = (await import("../server/alerts/pageRuns")).PAGE_RUNS["research-regression"];
  const all = ["UP1", "UP2", "MID", "DN1", "DN2", "FLAT", "SHORT"];
  const cases: [Record<string, unknown>, Record<string, unknown>, string[]][] = [
    [{}, {}, all],
    [{ names: "one", focus: "UP1" }, { names: "one", focus: "UP1" }, ["UP1"]],
    [{ group: { level: "subsector", value: "Office" }, focus: "MID", window: 3, lag: 1, trim: 0, side: "up" }, { focus: "MID", window: 3, lag: 1, trim: 0, side: "up" }, ["UP1", "DN1", "MID", "SHORT"]],
    [{ group: { tickers: ["dn2", "up2"] }, xKind: "macro", xMacro: "DGS10", yMetric: "close", move: 0.25 }, { xKind: "macro", xMacro: "DGS10", yMetric: "close", move: 0.25 }, ["DN2", "UP2"]],
    [{ xKind: "ticker", xTicker: "SPY", xTickerMetric: "close", yMetric: "close", window: 6, fromYear: 5, peers: false }, { xKind: "ticker", xTicker: "SPY", xTickerMetric: "close", yMetric: "close", window: 6, fromYear: 5, peers: false }, all],
  ];
  for (const [sp, cfg, names] of cases) {
    const out = await R(sp);
    const d = await regDirect(cfg, names.map(wbMember));
    const label = JSON.stringify(sp);
    assert.equal(out.names_fitted, d.r.names.length, label);
    assert.deepEqual(out.answer, d.pred ? { y_moves: six6(d.pred.mid), lo: six6(d.pred.lo), hi: six6(d.pred.hi) } : null, label);
    assert.equal(out.verdict, (await import("@/lib/metricRegression")).regVerdict(d.r), label);
    assert.equal(out.cuts[0].fit?.per_step ?? null, d.r.total ? six6(d.r.total.b * d.step) : null, label);
    assert.equal(out.sample?.observations ?? null, d.r.total?.n ?? null);
    assert.deepEqual(out.left_out, d.load.skipped);
    assert.deepEqual(out.names.map((n: any) => n.id), [...d.r.names].sort((a, b) => b.shrunk - a.shrunk).map((n) => n.id).slice(0, 50), "by pulled slope, the page's order");
    assert.match(out.caution, /not whether one causes the other/);
  }
  const office = await R({ group: { level: "subsector", value: "Office" }, focus: "MID" });
  assert.equal(office.focus.id, "MID");
  assert.ok(Number.isFinite(office.focus.pulled) && Number.isFinite(office.focus.own_history));
  // A highlighted name off the group joins it, as on the page.
  const joined = await R({ group: { level: "subsector", value: "Office" }, focus: "UP2" });
  const dj = await regDirect({ focus: "UP2" }, ["UP1", "DN1", "MID", "SHORT", "UP2"].map(wbMember));
  assert.equal(joined.sample.names, dj.r.total!.names);
  assert.ok(joined.sample.names > office.sample.names, "UP2 is in the fit");
  assert.equal(joined.focus.id, "UP2");
});

test("research-regression: the panel's refusals, and settings it doesn't offer", async () => {
  const R = (await import("../server/alerts/pageRuns")).PAGE_RUNS["research-regression"];
  const refused = async (sp: Record<string, unknown>, re: RegExp) => assert.rejects(() => R(sp), re, JSON.stringify(sp));
  await refused({ names: "one" }, /focus: the name/);
  await refused({ names: "one", focus: "UP1", group: { level: "subsector", value: "Office" } }, /names: group's/);
  await refused({ group: { level: "subsector", value: "Nowhere" } }, /no workbook name has subsector "Nowhere"/);
  await refused({ group: { level: "subsector" } }, /a level and its value/);
  await refused({ xMetric: "P/FFO FY2" }, /X and Y are the same metric/);
  await refused({ window: 2 }, /window is 1, 3, 6, 12/);
  await refused({ lag: 4 }, /lag is -3, -2, -1, 0, 1, 2, 3/);
  await refused({ trim: 0.03 }, /trim is 0, 0.01, 0.02, 0.05, 0.1/);
  await refused({ side: "both" }, /side is all, up, down/);
  await refused({ fromYear: 7 }, /history is all, 15, 10, 5/);
  await refused({ xKind: "basket" }, /x_kind is metric, macro, ticker/);
  await refused({ xChange: "log" }, /x_change is pct, level/);
  await refused({ move: "big" }, /move is a number/);
});

// ── Correlation's Drivers (research-driver-scan): the page's scan by its own code ──

test("research-driver-scan: the Drivers tab's scan, on a name, on a list's close, and with the lists as factors", async () => {
  const R = (await import("../server/alerts/pageRuns")).PAGE_RUNS["research-driver-scan"];
  const [DR, UB, AB] = await Promise.all([import("@/lib/driverScanRun"), import("@/lib/useBaskets"), import("@/lib/autoBaskets")]);
  const direct = async (o: Partial<import("@/lib/driverScanRun").DriverScanFor>) => DR.driverScanFor({
    ticker: "", isBasketTarget: false, targetBasket: null, targetMode: "1d", includeMacro: true, includeBaskets: false, baskets: [], minObs: 60,
    signal: new AbortController().signal, onProgress: () => {}, ...o,
  });
  const same = (out: any, d: Awaited<ReturnType<typeof direct>>, label: string) => {
    assert.equal(out.factors, d.totalFactors, label);
    assert.equal(out.with_a_reading, d.rows.length, label);
    assert.deepEqual(out.rows.map((r: any) => [r.rank, r.spec, r.best_window_bars, r.best_lag_bars, r.observations]), d.rows.slice(0, 30).map((r) => [r.rank, r.spec, r.bestWindow, r.bestLag, r.nObs]), label);
    assert.deepEqual(out.rows.map((r: any) => r.best_corr), d.rows.slice(0, 30).map((r) => +r.bestCorr.toFixed(4)), label);
  };
  // A name, against the macro series.
  for (const mode of ["price", "1d", "21d"]) {
    const out = await R({ ticker: "up1", targetMode: mode });
    same(out, await direct({ ticker: "UP1", targetMode: mode }), mode);
    assert.deepEqual(out.target, { ticker: "UP1" });
    assert.equal(out.rows[0].factor, "10-Year Treasury");
    assert.equal(out.rows[0].category, "Macro / Rates");
  }
  // The lists as factors: the saved ones, then the auto baskets, as the page's useBaskets() lists them.
  const saved = await UB.loadSavedBaskets();
  await AB.refreshAutoBaskets();
  const all = [...saved, ...AB.getAutoBaskets()];
  assert.ok(all.some((b) => b.id.startsWith("auto:")), "auto baskets built in this thread");
  const withLists = await R({ ticker: "MID", includeBaskets: true, includeMacro: false });
  same(withLists, await direct({ ticker: "MID", includeBaskets: true, includeMacro: false, baskets: all }), "lists");
  assert.ok(withLists.rows.every((r: any) => r.category === "Basket" && r.spec.startsWith(DR.BASKET_SPEC_PREFIX)));
  assert.equal(withLists.lists_scanned, all.filter((b) => b.tickers.length > 0).length);
  // A list's aggregate close as the target (itself left out of the factors).
  const scratch = saved.find((b) => b.id === "b-scratch")!;
  const onList = await R({ basket: "Scratch", includeBaskets: true, targetMode: "5d" });
  same(onList, await direct({ isBasketTarget: true, targetBasket: scratch, includeBaskets: true, baskets: all, targetMode: "5d" }), "list target");
  assert.deepEqual(onList.target, { list: "Scratch", names: 3 });
  assert.ok(!onList.rows.some((r: any) => r.spec === `${DR.BASKET_SPEC_PREFIX}b-scratch`));
  assert.equal(onList.lists_scanned, withLists.lists_scanned - 1);
  // An auto basket as the target (one without SHORT, whose 60 days the fake's list close can't average in).
  const auto = all.find((b) => b.id.startsWith("auto:") && !b.id.startsWith("auto:futures:") && b.tickers.length > 1 && !b.tickers.includes("SHORT"))!;
  const onAuto = await R({ basket: auto.id });
  same(onAuto, await direct({ isBasketTarget: true, targetBasket: auto, baskets: all }), "auto target");
  // top, and the page's refusals.
  assert.equal((await R({ ticker: "UP1", includeBaskets: true, top: 2 })).rows.length, 2);
  const refused = async (sp: Record<string, unknown>, re: RegExp) => assert.rejects(() => R(sp), re, JSON.stringify(sp));
  await refused({}, /ticker, or a list as the target/);
  await refused({ ticker: "UP1", basket: "b-scratch" }, /a ticker or a list, one of the two/);
  await refused({ ticker: "UP1", targetMode: "2d" }, /target is price, 1d, 5d, 21d, 63d/);
  await refused({ ticker: "UP1", minObs: 5 }, /min_obs is a whole number, 10 or more/);
  await refused({ basket: "nope" }, /no list "nope"/);
  await refused({ ticker: "SHORT" }, /Insufficient data for SHORT with minObs=60/);
  await refused({ ticker: "NOPE" }, /No price data found for NOPE/);
});

// ── Pairs › Compare (research-pair-detail, research-pair-signals): the page's own code on one pair ──

test("research-pair-detail: the stats strip, rolling beta and R², the OLS residual, % residence and the return distribution, by the page's code", async () => {
  const R = (await import("../server/alerts/pageRuns")).PAGE_RUNS["research-pair-detail"];
  const [PD, DS, UB, AB] = await Promise.all([import("@/lib/pairsDetail"), import("@/lib/dataService"), import("@/lib/useBaskets"), import("@/lib/autoBaskets")]);
  const s6 = (v: number | null | undefined) => (typeof v === "number" && Number.isFinite(v) ? +v.toPrecision(6) : null);
  const direct = async (A: string, B: string, mA: string, mB: string, freq: "daily" | "weekly" | "monthly", w = [60, 52, 8, 52], baskets: any[] = []) => {
    const cfg = { baskets, tickerA: A, tickerB: B, effMetricA: mA, effMetricB: mB, zWindow: w[0], betaLookback: w[1], spreadZWindow: w[2], olsResidWindow: w[3] };
    const daily = await PD.fetchPairsFor(cfg, "daily"), pd = freq === "daily" ? daily : await PD.fetchPairsFor(cfg, freq);
    return { daily, pd, ends: PD.pairDataEndsOf(pd, mA, mB, await DS.getDates()) };
  };
  const out = await R({ a: "up1", b: "dn1" });
  const d = await direct("UP1", "DN1", "close", "close", "daily");
  const st = PD.pairStatsOf(d.pd, d.ends)!;
  assert.equal(out.pair, "UP1/DN1");
  assert.equal(out.metric, "close");
  assert.deepEqual(out.windows_bars, { z: 60, beta: 52, spread_z: 8, ols_resid: 52 }, "the page's windows");
  assert.equal(out.data_ends, null);
  assert.deepEqual(out.now, {
    ratio: s6(st.lastRatio), log_ratio: s6(st.lastLogRatio), z: s6(st.lastZScore), spread_z: s6(st.lastSpreadZ), ols_resid_z: s6(st.lastOlsResidZ),
    correlation: s6(st.lastCorr), rolling_beta: s6(st.lastBeta), rolling_r2: s6(st.lastR2), percentile: s6(st.lastPctRank),
    beta_adj_spread_rolling: s6(PD.rollingBetaAdjSpreadOf(d.pd, 52).at(-1)!.value), beta_adj_spread_in_sample: s6(d.pd.betaAdjSpread.at(-1)!.value),
  });
  assert.deepEqual(out.ratio_stats, { mean: s6(st.ratioMean), sd: s6(st.ratioStd), low: s6(st.ratioMin), high: s6(st.ratioMax), points: st.dataPoints });
  assert.equal(out.cointegration.hedge_ratio, s6(st.cointStats!.hedgeRatio));
  const rz = PD.pairResidence("zscore", d.pd.zScore, d.pd.percentileRank)!;
  assert.deepEqual(out.residence.zscore.bands.map((b: any) => b.bars), rz.counts);
  assert.equal(out.residence.zscore.now_band, rz.bands[rz.currentIdx].label);
  assert.equal(out.residence.percentile.bars, PD.pairResidence("percentile", d.pd.zScore, d.pd.percentileRank)!.n);
  const ols = PD.olsReturnFit(d.pd.priceA, d.pd.priceB)!;
  assert.deepEqual(out.returns_fit, { alpha: s6(ols.alpha), beta: s6(ols.beta), r2: s6(ols.r2), returns: ols.n, note: "A's log returns on B's, each bar both priced." });
  const dist = PD.pairReturnDist(d.daily.ratio, "all", 30, "daily", "UP1", "DN1")!;
  assert.deepEqual([out.return_dist.returns, out.return_dist.sd, out.return_dist.histogram.counts], [dist.n, s6(dist.stdev), dist.hist]);
  assert.equal(out.history, undefined, "no history unless asked");
  // Weekly statistics, the tile on monthly bars over 3 years, and the history a month a value over the last year.
  const wk = await R({ a: "UP1", b: "DN1", statsFreq: "weekly", zWindow: 20, betaLookback: 26, spreadZWindow: 4, olsResidWindow: 13, distWindow: "3y", distBins: 12, distBars: "monthly", every: "month", years: 1 });
  const dw = await direct("UP1", "DN1", "close", "close", "weekly", [20, 26, 4, 13]);
  assert.equal(wk.now.z, s6(dw.pd.zScore.at(-1)!.value));
  assert.equal(wk.ratio_stats.points, dw.pd.ratio.length);
  const dm = PD.pairReturnDist(dw.daily.ratio, "3y", 12, "monthly", "UP1", "DN1")!;
  assert.deepEqual([wk.return_dist.returns, wk.return_dist.bins, wk.return_dist.histogram.counts.length], [dm.n, 12, 12]);
  assert.ok(wk.history.dates.length >= 12 && wk.history.dates.length <= 14, "a value a month over a year");
  assert.equal(wk.history.dates.at(-1), dw.pd.ratio.at(-1)!.time, "the newest bar closes the history");
  assert.equal(wk.history.z.at(-1), wk.now.z);
  // A list's leg (by name) and a leg off the workbook (close only).
  const saved = await UB.loadSavedBaskets(); await AB.refreshAutoBaskets();
  const lst = await R({ a: "UP1", listB: "Scratch", metricA: "P/FFO FY2" });
  const dl = await direct("UP1", "BASKET:b-scratch", "P/FFO FY2", "P/FFO FY2", "daily", undefined, [...saved, ...AB.getAutoBaskets()]);
  assert.deepEqual([lst.pair, lst.b, lst.metric, lst.now.ratio], ["UP1/Scratch", { list: "Scratch", names: 3 }, "P/FFO FY2", s6(dl.pd.ratio.at(-1)!.value)]);
  const off = await R({ a: "UP1", b: "OFF1", metricA: "P/FFO FY2" });
  assert.deepEqual([off.metric, off.price_only_legs], ["close", ["OFF1"]], "a leg off the workbook compares close");
  // One name on two series.
  const two = await R({ a: "UP1", b: "UP1", metricA: "close", metricB: "P/FFO FY2" });
  assert.deepEqual([two.metric_a, two.metric_b], ["close", "P/FFO FY2"]);
  // The page's refusals, and settings it doesn't offer.
  const refused = async (sp: Record<string, unknown>, re: RegExp) => assert.rejects(() => R(sp), re, JSON.stringify(sp));
  await refused({ a: "UP1", b: "UP1" }, /a pair needs two different names, or one name on two series/);
  await refused({ a: "UP1", b: "DN1", listB: "Scratch" }, /b: a ticker or a list, one of the two/);
  await refused({ a: "UP1", listB: "Nowhere" }, /b: no list "Nowhere"/);
  await refused({ a: "UP1", b: "DN1", zWindow: 1 }, /z_window is a whole number from 2 to 1000/);
  await refused({ a: "UP1", b: "DN1", betaLookback: 4 }, /beta_lookback is a whole number from 5/);
  await refused({ a: "UP1", b: "DN1", statsFreq: "hourly" }, /stats_on is daily, weekly, monthly/);
  await refused({ a: "UP1", b: "DN1", distWindow: "2y" }, /dist_window is 1y, 3y, 5y, all/);
  await refused({ a: "UP1", b: "DN1", distBins: 5 }, /dist_bins is a whole number from 10 to 80/);
  await refused({ a: "UP1", b: "DN1", every: "day" }, /every is none, week, month/);
  await refused({ a: "UP1", b: "NOPE" }, /UP1\/NOPE: no day both carry "close" above zero|NOPE/);
});

test("research-pair-signals: the Signal Analyzer, Ratio Attribution and Premium vs Growth, by the page's code", async () => {
  const R = (await import("../server/alerts/pageRuns")).PAGE_RUNS["research-pair-signals"];
  const [PD, SA] = await Promise.all([import("@/lib/pairsDetail"), import("@/lib/pairSignalAnalyzer")]);
  const s6 = (v: number | null | undefined) => (typeof v === "number" && Number.isFinite(v) ? +v.toPrecision(6) : null);
  const daily = await PD.fetchPairsFor({ baskets: [], tickerA: "UP1", tickerB: "DN1", effMetricA: "close", effMetricB: "close", zWindow: 60, betaLookback: 52, spreadZWindow: 8, olsResidWindow: 52 }, "daily");
  const an = PD.pairSignalAnalysis(daily.priceA, daily.priceB, "UP1", "DN1") as any;
  for (const signal of ["raw_z", "ols_z", "spread_z", "pct"]) {
    const out = await R({ a: "UP1", b: "DN1", signal });
    assert.equal(out.signals.signal, signal);
    assert.deepEqual(out.signals.now.map((s: any) => [s.signal, s.label, s.value]), an.currentSignals.map((s: any) => [s.signal, SA.signalLabel(s.signal), s6(s.value)]));
    assert.deepEqual(out.signals.buckets.map((b: any) => [b.label, b.n]), an.buckets[signal].map((b: any) => [b.label, b.n]));
    const cur = an.currentSignals.find((s: any) => s.signal === signal)?.value;
    assert.deepEqual(out.signals.buckets.map((b: any) => b.now), an.buckets[signal].map((b: any) => cur != null && cur >= b.low && cur < b.high), "the page's active bucket");
    assert.equal(out.signals.best_now?.signal ?? null, an.bestNow?.signal ?? null);
    assert.equal(out.signals.analogs.matches, an.analogs[signal].matches.length);
  }
  const mo = await R({ a: "UP1", b: "DN1", signal: "ols_z", analogBars: "monthly", every: "month", years: 1 });
  assert.deepEqual(mo.signals.analogs.horizons, an.analogsMonthly.ols_z.horizonBars);
  const attr = (await PD.pairAttribution("UP1", "DN1", []))!;
  assert.deepEqual([mo.attribution.basis, mo.attribution.multiple_part.now, mo.attribution.estimates_part.now], [attr.basis, s6(attr.mult.at(-1)!.value), s6(attr.est.at(-1)!.value)]);
  assert.ok(mo.attribution.multiple_part.history.dates.length >= 12);
  const pg = (await PD.pairPremiumGrowth("UP1", "DN1", [], "P/FFO FY2", "FY2 FFO Growth"))!;
  assert.deepEqual([mo.premium_growth.valuation_metric, mo.premium_growth.premium_pct.now, mo.premium_growth.growth_gap_pp.now], ["P/FFO FY2", s6(pg.premium.at(-1)!.value), s6(pg.growth.at(-1)!.value)]);
  assert.match(mo.caution, /not a forecast/);
  // A leg off the workbook has no valuation; a pair under 200 days has no signal analysis.
  const off = await R({ a: "UP1", b: "OFF1" });
  assert.deepEqual([off.attribution, off.premium_growth], [{ note: "A leg off the workbook has no valuation." }, null]);
  const short = await R({ a: "SHORT", b: "UP1" });
  assert.deepEqual(short.signals, { note: "Need at least 200 overlapping trading days to run signal analysis." });
  await assert.rejects(() => R({ a: "UP1", b: "DN1", signal: "rsi" }), /signal is raw_z, ols_z, spread_z, pct/);
  await assert.rejects(() => R({ a: "UP1", b: "DN1", analogBars: "weekly" }), /analog_bars is daily, monthly/);
});

// ── The Long/Short Book's Matrix (research-book-matrix): the saved Book, its scope, the page's run and numbers ──

test("research-book-matrix: the saved Book against its scope, each long against each short, most hedged first, the legs", async () => {
  const R = (await import("../server/alerts/pageRuns")).PAGE_RUNS["research-book-matrix"];
  const [BR, BM, DS, GS, BC, BB] = await Promise.all([import("@/lib/bookRun"), import("@/lib/bookMatrix"), import("@/lib/dataService"), import("@/lib/groupScope"), import("@/lib/bookCorr"), import("@shared/bookBaskets")]);
  const s6 = (v: number | null | undefined) => (typeof v === "number" && Number.isFinite(v) ? +v.toPrecision(6) : null);
  const pos = (t: string, w: number | null, at = "2026-06-01") => ({ t, w, note: "", at });
  const wbRows = await DS.getTickers();
  /** The page's run on the same Book, straight through lib/bookRun. */
  const direct = async (longs: any[], shorts: any[], members: any[], windowDays: number, freq: "daily" | "weekly") => {
    const syms = [...longs, ...shorts].map((p) => p.t);
    return (await BR.bookCorrRun({ focus: BR.bookFocus(syms, ""), candidates: BR.bookCandidates(members, syms), bars: BR.bookWindowBars(windowDays, freq), freq, k: BR.bookKernelK(5, syms.length), earliest: BR.bookEarliestAt(longs, shorts), asOf: "", find: false },
      { workbookSet: new Set(wbRows.map((t) => t.ticker.toUpperCase())), cache: new Map() }))!.result;
  };
  /** Each leg's shares under your sizes (shared/bookBaskets, the rule the Book's baskets read). */
  const sizesOf = (ls: any[], ss: any[]) => ({ long: BB.bookLegWeights(ls).weights, short: BB.bookLegWeights(ss).weights });
  const longs = [pos("UP1", 10), pos("UP2", 5)], shorts = [pos("DN1", 8), pos("MID", 6)];
  BOOK = { v: 1, longs, shorts, window: 252, freq: "daily", topK: 5, hideBook: false, scope: null };
  const out = await R({});
  const r = await direct(longs, shorts, wbRows, 252, "daily");
  const M = BM.bookMatrixOf(r, longs, shorts, sizesOf(longs, shorts), "book");
  assert.deepEqual([out.longs, out.shorts, out.freq, out.window_days, out.window_bars, out.returns, out.from, out.to], [2, 2, "daily", 252, 252, r.observations, r.dateRange.from, r.dateRange.to], "the Book's own window and bars");
  assert.deepEqual(out.scope, { source: "workbook", names: wbRows.length }, "no saved scope: the whole workbook, as the page starts");
  assert.equal(out.weighting, "your sizes", "no saved choice: the Book's baskets' default");
  assert.deepEqual(out.weights_now, { long: { UP1: s6(10 / 15), UP2: s6(5 / 15) }, short: { DN1: s6(8 / 14), MID: s6(6 / 14) } }, "each name's share of its leg");
  assert.deepEqual(out.weighting_rule, { long: "by your sizes, held at those weights every day", short: "by your sizes, held at those weights every day" });
  assert.deepEqual(out.matrix.map((x: any) => x.long), M.rowsL);
  assert.deepEqual(out.matrix[0].rho, { DN1: s6(M.rho("UP1", "DN1").rho), MID: s6(M.rho("UP1", "MID").rho) });
  assert.deepEqual(out.matrix.map((x: any) => x.avg_vs_shorts), M.rowsL.map((l) => s6(M.avgOf(l, M.S))));
  assert.deepEqual(out.shorts_avg_vs_longs, Object.fromEntries(M.colsS.map((c) => [c, s6(M.avgOf(c, M.L))])));
  assert.equal(out.matrix[0].best_short.ticker, BM.bestAgainst(M.rho, "UP1", M.S).best);
  assert.equal(out.overall_long_vs_short, s6(M.overall));
  const pairs = BM.bookPairsOf(r, longs, shorts), avg = BM.avgRhoOf(pairs);
  assert.deepEqual(out.hedged, { avg_hedge_rho: s6(avg.hedge), hedge_pairs: 4, avg_same_side_rho: s6(avg.same), same_side_pairs: 2 }, "the Hedged tile");
  assert.deepEqual([out.legs.rho, out.legs.beta_longs_on_shorts, out.legs.returns, out.legs.rolling_window_bars], [s6(M.legs!.rho), s6(M.legs!.beta), M.legs!.n, 63]);
  assert.equal(out.legs.rolling, undefined, "no line unless asked");
  assert.match(out.note, /not what comes next/);
  // Equal weights and most hedged first: the rows by their average to the shorts, highest first.
  const eq = await R({ weighting: "equal", order: "hedged" });
  const Me = BM.bookMatrixOf(r, longs, shorts, { long: { UP1: 0.5, UP2: 0.5 }, short: { DN1: 0.5, MID: 0.5 } }, "hedged");
  assert.deepEqual([eq.weighting, eq.order, eq.matrix.map((x: any) => x.long), Object.keys(eq.shorts_avg_vs_longs)], ["equal", "most hedged first", Me.rowsL, Me.colsS]);
  assert.equal(eq.overall_long_vs_short, s6(avg.hedge), "equal weights: the overall is the Hedged tile");
  // Your sizes when every position has one are the old "by size": each name by its |size|.
  const bySize = BM.bookMatrixOf(r, longs, shorts, { long: { UP1: 10, UP2: 5 }, short: { DN1: 8, MID: 6 } }, "book");
  assert.deepEqual([s6(M.overall), s6(M.legs!.rho), M.rowsL.map((l) => s6(M.avgOf(l, M.S)))], [s6(bySize.overall), s6(bySize.legs!.rho), bySize.rowsL.map((l) => s6(bySize.avgOf(l, bySize.S)))]);
  // The Book's own choice is read each run; market cap's weights are the index's today (its weight schedule).
  BOOK_BASKETS = { weighting: "market_cap", rebalance: "daily", volLookback: 60 };
  const cap = await R({});
  const capW = { long: { UP1: 6 / 8, UP2: 2 / 8 }, short: { DN1: 1 / 4, MID: 3 / 4 } };
  const Mc = BM.bookMatrixOf(r, longs, shorts, capW, "book");
  assert.deepEqual([cap.weighting, cap.weights_now.long.UP1, cap.overall_long_vs_short, cap.legs.rho], ["market cap", s6(0.75), s6(Mc.overall), s6(Mc.legs!.rho)]);
  assert.equal(cap.weighting_rule.long, "by market cap, reset to the caps every day");
  assert.equal((await R({ weighting: "sizes" })).weighting, "your sizes", "a scheme asked for wins over the Book's");
  await assert.rejects(() => R({ weighting: "inverse_vol" }), /the legs' inverse volatility weights couldn't be read from the basket index/, "no weights from the index: an error, never made up");
  BOOK_BASKETS = null;
  // The whole book on weekly bars over two years, with the rolling line a month a value.
  const wk = await R({ shape: "all", freq: "weekly", window: 504, every: "month" });
  const rw = await direct(longs, shorts, wbRows, 504, "weekly"), Mw = BM.bookMatrixOf(rw, longs, shorts, sizesOf(longs, shorts), "book");
  assert.deepEqual([wk.window_bars, wk.returns, wk.legs.rolling_window_bars], [101, rw.observations, 13]);
  assert.deepEqual(wk.whole_book.map((x: any) => [x.ticker, x.side]), [["UP1", "long"], ["UP2", "long"], ["DN1", "short"], ["MID", "short"]]);
  assert.deepEqual(wk.whole_book[0], { ticker: "UP1", side: "long", avg_vs_other_side: s6(Mw.avgOf("UP1", Mw.S)), avg_vs_same_side: s6(Mw.avgOf("UP1", Mw.L)), rho: { UP2: s6(Mw.rho("UP1", "UP2").rho), DN1: s6(Mw.rho("UP1", "DN1").rho), MID: s6(Mw.rho("UP1", "MID").rho) } });
  assert.equal(wk.matrix, undefined);
  // The rolling line runs to the page's own last point: a weekly bar is dated by its Friday (lib/bookCorr
  // toWeeklySeries), so from Monday to Thursday that is after the last price (the range's end).
  const lastRoll = Mw.legs!.rolling.filter((p) => Number.isFinite(p.rho)).at(-1)!;
  assert.ok(wk.legs.rolling.dates.length >= 18 && wk.legs.rolling.dates.at(-1) === BC.dayToIso(lastRoll.day));
  assert.equal(lastRoll.day, BC.weekEndingDay(BC.isoToDay(rw.dateRange.to)), "the week of the last price");
  // A saved scope moves the pool: one subsector and a typed name off the workbook; and an unsized position takes its
  // side's average size.
  const scope = { source: "workbook", filters: { subsector: ["Office"] }, nations: [], exchanges: [], manual: ["OFF1"], limit: null, start: "all" };
  BOOK = { ...BOOK, longs: [pos("UP1", 10), pos("UP2", null)], scope };
  const sc = await R({});
  const st = { ...GS.initialScopeState(), ...GS.savedScopeFields(scope) };
  const members = GS.applyScope(GS.mergeScopePool("workbook", wbRows as any, []), { filters: st.filters as any, nations: st.nations, exchanges: st.exchanges, manual: st.manual, limit: st.limit, start: st.start });
  assert.equal(sc.scope.names, members.length);
  const rs = await direct([pos("UP1", 10), pos("UP2", null)], shorts, members, 252, "daily");
  assert.deepEqual([sc.pool, sc.weighting, sc.weights_now.long], [rs.candidateCount, "your sizes", { UP1: 0.5, UP2: 0.5 }]);
  assert.match(sc.weighting_rule.long, /1 of 2 with no size take the side's average/);
  const Ms = BM.bookMatrixOf(rs, [pos("UP1", 10), pos("UP2", null)], shorts, sizesOf([pos("UP1", 10), pos("UP2", null)], shorts), "book");
  assert.equal(sc.matrix[0].rho.DN1, s6(Ms.rho("UP1", "DN1").rho));
  assert.equal(sc.overall_long_vs_short, s6(Ms.overall));
  // The Book is read again each run, and a name without enough history is named.
  BOOK = { ...BOOK, longs: [pos("UP1", 1), pos("SHORT", 1)], shorts: [pos("DN1", 1)], scope: null };
  const th = await R({});
  assert.deepEqual([th.longs, th.too_little_history], [2, ["SHORT"]]);
  // The page's refusals.
  const refused = async (sp: Record<string, unknown>, re: RegExp) => assert.rejects(() => R(sp), re, JSON.stringify(sp));
  await refused({ window: 90 }, /window is 60, 120, 252, 504 days/);
  await refused({ freq: "monthly" }, /freq is daily, weekly/);
  await refused({ weighting: "cap" }, /weighting is sizes, equal, market_cap, inverse_vol/);
  await refused({ order: "alpha" }, /order is book, hedged/);
  await refused({ shape: "grid" }, /shape is ls, all/);
  await refused({ every: "day" }, /every is none, week, month/);
  BOOK = { ...BOOK, longs: [pos("UP1", 1), pos("UP2", 1)], shorts: [] };
  await refused({}, /needs at least one long and one short/);
  assert.equal((await R({ shape: "all" })).whole_book.length, 2, "the whole book needs no short");
  BOOK = { ...BOOK, longs: [], shorts: [] };
  await refused({ shape: "all" }, /the Book is empty/);
  BOOK = null;
});

// ── Basket Performance (research-basket-performance): the page's baskets, load, table, sort, presets, member table ──

test("research-basket-performance: the page's table under each set, its sort, a preset, a basket's members", async () => {
  const R = (await import("../server/alerts/pageRuns")).PAGE_RUNS["research-basket-performance"];
  const [BD, BP, BPf, DS, UB, AB] = await Promise.all([import("@/lib/basketPerfDefaults"), import("@/lib/basketPerfRun"), import("@/lib/basketPerf"), import("@/lib/dataService"), import("@/lib/useBaskets"), import("@/lib/autoBaskets")]);
  const pc = (v: number | undefined) => (v == null || !Number.isFinite(v) ? null : +(v * 100).toFixed(2));
  const saved = await UB.loadSavedBaskets();
  const allTickers = await DS.getTickers();
  await (await import("@/lib/tickerTags")).hydrateTags(true);
  await AB.refreshAutoBaskets();
  const baskets = [...saved, ...AB.getAutoBaskets()];
  /** The page's own load and table for these settings, straight through lib/basketPerfRun. */
  const direct = async (st: typeof BD.BASKET_PERF_DEFAULTS) => {
    const shown = BP.shownBasketsOf(BP.basketSetsOf(baskets), st.sets, st.splits, st.search), benchBasket = BP.benchBasketOf(st.bench, allTickers, baskets), memberSyms = BP.memberSymsOf(shown, benchBasket, st.bench);
    const seriesCache = new Map(), indexes = new Map();
    await BP.loadBasketPerf({ memberSyms, shown, benchBasket, customStart: st.customStart, workbookSet: new Set(allTickers.map((t) => t.ticker.toUpperCase())) }, { seriesCache, indexCache: new Map(), indexes });
    return BP.basketPerfTable({ shown, memberSyms, seriesCache, indexes, customStart: st.customStart, sortPeriod: st.sortPeriod, weighting: st.weighting, bench: st.bench, benchBasket });
  };
  // As the page opens: sectors, subindustries, tags and your lists, on 3M, by each basket's own index, vs the universe.
  const out = await R({});
  const T = await direct(BD.BASKET_PERF_DEFAULTS);
  assert.deepEqual([out.as_of, out.period, out.sorted_by, out.baskets], [BPf.dayToIso(T.asOfDay), "3M", "return descending", T.rows.length]);
  assert.deepEqual(out.sets.map((x: any) => x.set), BP.bySetOf(T.rows).map(([k]) => BD.SET_SHORT[k] ?? k));
  const scratch = T.rows.find((r) => r.b.id === "b-scratch")!;
  const row = out.sets.find((x: any) => x.set === "My baskets").rows[0];
  assert.deepEqual(row.returns_pct, Object.fromEntries(T.periods.map((p) => [p, pc(scratch.rets[p])])), "its own index's returns");
  assert.deepEqual([row.members, row.priced, row.breadth_pct, row.spread_pct, row.move_z], [3, scratch.summary.priced, Math.round(scratch.summary.breadth * 100), pc(scratch.summary.spread), +scratch.moveZ.toFixed(2)]);
  assert.deepEqual(row.best, scratch.summary.top.map((m) => ({ ticker: m.t, return_pct: pc(m.ret) })));
  assert.ok(Number.isFinite(scratch.rets["3M"]) && Number.isFinite(scratch.moveZ), "the fake's index is a real one");
  assert.match(out.note, /not what comes next/);
  // Equal weights, against a list, sorted by breadth ascending, with a custom start: the page's own numbers and order.
  const st2 = { ...BD.BASKET_PERF_DEFAULTS, sets: ["Auto Sect", "mine"], weighting: "equal" as const, bench: "b-scratch", customStart: "2026-06-01", sortPeriod: "custom" as const, sortCol: "breadth", sortDir: "asc" as const };
  const eq = await R({ sets: ["Sector", "My baskets"], weighting: "equal", bench: "Scratch", custom_start: "2026-06-01", period: "custom", sort_by: "breadth", dir: "asc" });
  const T2 = await direct(st2);
  assert.deepEqual([eq.period, eq.custom_start, eq.bench.name, eq.sorted_by], ["custom", "2026-06-01", "Scratch", "breadth ascending"]);
  assert.deepEqual(eq.bench.returns_pct, Object.fromEntries(T2.periods.map((p) => [p, pc(T2.benchRets[p])])), "the list as the benchmark");
  for (const [k, list] of BP.bySetOf(T2.rows)) {
    const got = eq.sets.find((x: any) => x.set === (BD.SET_SHORT[k] ?? k));
    assert.deepEqual(got.rows.map((r: any) => r.id), BP.sortBasketRows(list, "breadth", "asc", T2.activeSort).map((r) => r.b.id));
    assert.deepEqual(got.rows.map((r: any) => r.vs_bench_pct), BP.sortBasketRows(list, "breadth", "asc", T2.activeSort).map((r) => pc(r.vsBench)));
  }
  assert.ok(eq.sets[0].rows[0].returns_pct.custom != null, "a Since column");
  // A basket's member table: as it opens (the period's return, highest first), with its valuation against its peers.
  const mem = await R({ sets: ["My baskets"], basket: "scratch", metric: "P/AFFO FY2", period: "6M" });
  const T3 = await direct({ ...BD.BASKET_PERF_DEFAULTS, sets: ["mine"], sortPeriod: "6M" });
  const r3 = T3.rows[0], tickers = ["UP1", "MID", "DN1"];
  const val = await BP.memberValuation(tickers, "P/AFFO FY2", BPf.dayToIso(T3.asOfDay)), vz = BP.memberValZ(val, tickers);
  const order = BP.sortMemberRows(tickers, "6M", "desc", { memberRet: T3.memberRet, summary: r3.summary, activeSort: "6M", basketRets: r3.rets, val, valZ: vz });
  assert.deepEqual(mem.members.rows.map((m: any) => m.ticker), order);
  const up1 = mem.members.rows.find((m: any) => m.ticker === "UP1");
  assert.deepEqual([up1.value, up1.value_z_vs_peers, up1.own_5y_percentile, up1.z_in_basket], [+val.v.get("UP1")!.toPrecision(6), +vz.get("UP1")!.toFixed(2), Math.round(val.pct.get("UP1")! * 100), +r3.summary.z.get("UP1")!.toFixed(2)]);
  assert.equal(up1.vs_basket_pct, pc(T3.memberRet("UP1", "6M") - r3.rets["6M"]));
  // A search narrows the baskets; limit caps a set and says how many more.
  const one = await R({ sets: ["My baskets", "Sector"], search: "UP1", limit: 1 });
  assert.ok(one.sets.every((x: any) => x.rows.length <= 1));
  assert.equal(one.search, "UP1");
  // A ready-made preset sets what it sets (sets, period, sort); the settings given go on top.
  const pre = await R({ preset: "year to date", sets: ["My baskets"] });
  assert.deepEqual([pre.preset, pre.period, pre.sets.map((x: any) => x.set)], [{ name: "Year to date", kind: "ready-made" }, "YTD", ["My baskets"]]);
  // A preset saved on the page: its settings, the search cleared, the benchmark a list; another data mode's says so.
  const mine = await R({ preset: "Mine weekly" });
  assert.deepEqual([mine.preset.kind, mine.period, mine.sorted_by, mine.weighting.startsWith("equal"), mine.bench.name, mine.search], ["saved on the page", "1W", "breadth ascending", true, "Scratch", undefined]);
  assert.equal((await R({ preset: "Old FactSet" })).preset.saved_in, "FactSet data");
  // The page's refusals, and a preset's start that isn't a date.
  const refused = async (sp: Record<string, unknown>, re: RegExp) => assert.rejects(() => R(sp), re, JSON.stringify(sp));
  await refused({ preset: "nope" }, /no preset "nope" \(presets: Sector leaders/);
  await refused({ preset: "Bad start" }, /custom start "soon" is not a date/);
  await refused({ sets: ["Planets"] }, /no basket set "Planets" \(sets: .*Subindustry/);
  await refused({ sets: [] }, /sets is a list/);
  await refused({ period: "2Y" }, /period is 1D, 1W/);
  await refused({ period: "custom" }, /needs custom_start/);
  await refused({ custom_start: "26-1-1" }, /custom_start is a date/);
  await refused({ weighting: "cap" }, /weighting is basket, equal/);
  await refused({ bench: "nowhere" }, /no list "nowhere"/);
  await refused({ sort_by: "alpha" }, /sort_by is return/);
  await refused({ dir: "up" }, /dir is asc, desc/);
  await refused({ limit: 0 }, /limit is a whole number/);
  await refused({ sets: ["Sector"], basket: "Scratch" }, /not among the baskets shown/);
});

test("research-rates-forward: the page's curve, the cuts it prices, the 10-year's parts and the convexity score, on each of its points", async () => {
  const R = (await import("../server/alerts/pageRuns")).PAGE_RUNS["research-rates-forward"];
  const RF = await import("@/lib/ratesForward");
  const d = await RF.loadRatesForward();
  const one = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(1));
  const pct = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(3));
  // As the page opens: weekly points, held to the page's own readings.
  const out = await R({});
  const r = RF.ratesForwardReadings(d, "weekly");
  assert.equal(out.as_of, axis.at(-1));
  assert.equal(out.as_of, r.latestDate);
  assert.deepEqual(out.spot_curve.map((t: any) => t.tenor), ["1M", "3M", "6M", "1Y", "2Y", "3Y", "5Y", "7Y", "10Y"]);
  assert.equal(out.spot_curve.at(-1).pct, pct(3 + Math.sin((axis.length - 1) / 90)), "the 10-year is DGS10's last");
  assert.deepEqual(out.forward_curve.horizons_years, [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5, 7, 10]);
  assert.deepEqual(out.forward_curve.today.forward_pct, r.forwardScenarios!.today.curve.map((p) => pct(p.forward)));
  assert.deepEqual(out.forward_curve["90_days_ago"].zero_pct, r.forwardScenarios!.d90.curve.map((p) => pct(p.spot)));
  assert.equal(out.forward_curve["30_days_ago"].date, RF.subtractDays(r.latestDate!, 30));
  assert.ok(out.cuts_priced.by_24_months > 0, "an inverted curve prices cuts");
  assert.equal(out.cuts_priced.by_24_months, +r.cutImplied!.cuts24.toFixed(2));
  assert.equal(out.cuts_priced.drop_12_months_bp, one(r.cutImplied!.drop12bp));
  assert.equal(out.two_year.change_30d_bp, Math.round(r.twoYearInfo!.d30! * 100));
  assert.equal(out.ten_year.term_premium_pct, pct(r.tenDecompInfo.tp!.value));
  assert.equal(out.ten_year.expectations_change_30d_bp, Math.round(r.tenDecompInfo.exp30! * 100));
  assert.equal(out.two_ten.pct, pct(r.twoTenInfo!.latest));
  assert.equal(out.convexity.score, one(r.convexityScore.score));
  assert.equal(out.convexity.regime, r.convexityScore.regime);
  assert.deepEqual(out.convexity.parts.map((c: any) => c.part), ["Forward Path", "2Y Direction", "Term Premium", "2s10s Slope"]);
  assert.deepEqual(out.convexity.parts.map((c: any) => c.reading), r.convexityScore.components.map((c) => c.reason));
  assert.match(out.convexity.parts[0].reading, /cuts priced by 24m/);
  assert.equal(out.score_history.points, "weekly");
  assert.equal(out.score_history.count, r.scoreHistory.length);
  assert.equal(out.score_history.percentile, one(r.scoreStats!.percentile));
  assert.equal(out.score_history.median, one(r.scoreStats!.p50));
  assert.equal(out.score_line, undefined, "the line only when asked");
  // Each of the page's points, with the line: a day, the last day of each week, of each month.
  const daily = await R({ score_freq: "daily", history: true });
  const monthly = await R({ score_freq: "monthly", history: true });
  const rd = RF.ratesForwardReadings(d, "daily"), rm = RF.ratesForwardReadings(d, "monthly");
  assert.deepEqual(daily.score_line.score, rd.scoreHistory.map((p) => p.value));
  assert.deepEqual(monthly.score_line.dates, rm.scoreHistory.map((p) => p.time));
  assert.ok(daily.score_history.count > out.score_history.count && out.score_history.count > monthly.score_history.count);
  assert.equal(daily.score_line.dates.at(-1), axis.at(-1));
  assert.equal(daily.convexity.score, out.convexity.score, "the score now doesn't depend on the points");
  // Without the term premium the page has no score history, and that part reads nothing.
  RF_OFF.add("THREEFYTP10");
  try {
    const noTp = await R({});
    assert.equal(noTp.score_history, null);
    assert.equal(noTp.ten_year.term_premium_pct, null);
    assert.deepEqual(noTp.convexity.parts[2], { part: "Term Premium", score: 0, reading: "—" });
  } finally { RF_OFF.delete("THREEFYTP10"); }
  // No tenor at all: refused, as the page shows nothing.
  for (const id of [...Object.keys(RF_TENOR), "DGS10"]) RF_OFF.add(id);
  try { await assert.rejects(() => R({}), /no Treasury yields/); } finally { RF_OFF.clear(); }
  await assert.rejects(() => R({ score_freq: "hourly" }), /score_freq is daily, weekly, monthly/);
  // The page calls the module its code moved into.
  const page = fs.readFileSync("client/src/pages/RatesForward.tsx", "utf8");
  for (const call of [/from "@\/lib\/ratesForward"/, /await loadRatesForward\(\)/, /scoreHistoryOf\(allSeries, expSeries, tpSeries, twoTenSpread, scoreFreq\)/, /convexityNowOf\(forwardScenarios, spot3m/]) assert.match(page, call);
  for (const gone of [/function bootstrapForwardCurve\(/, /function computeConvexityScore\(/, /fetchFredSeries\(/]) assert.ok(!gone.test(page), `moved out of the page: ${gone}`);
});

test("research-macro-regime: the page's regimes, what would change them, and each name's figures in each, on its scopes", async () => {
  const R = (await import("../server/alerts/pageRuns")).PAGE_RUNS["research-macro-regime"];
  const [MR, MV, WB] = await Promise.all([import("@/lib/macroRegime"), import("@/lib/metricView"), import("@/lib/fetchWorkbookTickers")]);
  const n2 = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(2));
  /** The page's own load, stats, averages and sort for these settings, straight through lib/macroRegime. */
  const direct = async (confirm: number, tickers: string[], yahooTickers: string[], mv = MV.metricView("close"), sort = "GOLDILOCKS:annReturn", dir: "asc" | "desc" = "desc") => {
    const { result, latestMacro } = await MR.loadMacroRegime(confirm);
    const stats = (await MR.loadRegimeStats({ tickers, yahooTickers, classifications: result.classifications, mv }, { isCancelled: () => false, isStopped: () => false, onGroupLoad() {}, onMetricSkips() {} }))!;
    return { result, latestMacro, stats, agg: MR.aggregateByRegime(stats), rows: MR.sortRegimeRows(MR.regimeRowsOf(stats), sort, dir) };
  };
  const visible = (await WB.fetchWorkbookTickers()).map((t) => String(t.ticker));
  // As the page opens: every workbook name, 3 months' confirmation, by Goldilocks' return.
  const out = await R({});
  const p = await direct(3, visible, []);
  const last = p.result.classifications.at(-1)!;
  assert.equal(out.as_of, last.month);
  assert.equal(out.regime.now, MR.COARSE_META[last.smoothedRegime].label);
  assert.equal(out.regime.tier, MR.GRANULAR_META[last.smoothedGranular].label);
  assert.equal(out.regime.since, p.result.episodes.at(-1)!.start);
  assert.equal(out.growth.change_6m_pp, n2(last.growthDelta));
  assert.equal(out.inflation.cpi_yoy_pct, n2(last.inflationYoY));
  assert.equal(out.strong_from_pp, n2(p.result.intensityCutoff));
  assert.equal(out.gdp.last_print, QUARTERS.at(-1));
  assert.equal(out.gdp.nowcast.date, axis.at(-1), "GDPNow after the last print");
  assert.equal(out.latest.ten_year.date, axis.at(-1));
  assert.deepEqual(out.latest.cpi_yoy, p.latestMacro.cpiYoY ? { pct: n2(p.latestMacro.cpiYoY.value), date: p.latestMacro.cpiYoY.date } : null);
  assert.equal(out.to_change.length, 3, "the three other regimes");
  assert.deepEqual(out.to_change.map((t: any) => t.to), MR.transitionsOf(last).map((t) => MR.COARSE_META[t.to].label));
  assert.ok(p.result.episodes.length >= 3, "the fake's cycles move the regime");
  assert.equal(out.history.episodes, p.result.episodes.length);
  assert.equal(out.history.months, p.result.classifications.length);
  assert.equal(Object.values(out.history.share_pct as Record<string, number>).reduce((a, b) => a + b, 0).toFixed(0), "100");
  assert.equal(out.trajectory.length, Math.min(24, p.result.classifications.length));
  assert.deepEqual(out.by_regime.map((r: any) => r.names), MR.COARSE_ORDER.map((k) => p.agg[k].nTickers));
  assert.deepEqual(out.by_regime.map((r: any) => r.avg_ann_return_pct), MR.COARSE_ORDER.map((k) => n2(p.agg[k].avgAnnReturn)));
  assert.equal(out.names.scope, "every workbook name");
  assert.equal(out.names.read, p.rows.length);
  assert.deepEqual(out.names.rows.map((r: any) => r.ticker), p.rows.slice(0, 25).map((r) => r.ticker));
  const r0 = p.rows[0].byR.GOLDILOCKS!;
  assert.deepEqual(out.names.rows[0].Goldilocks, { months: r0.monthsObserved, ann_return_pct: n2(r0.annualizedReturn), up_months_pct: n2(r0.hitRate), sharpe: n2(r0.sharpe) });
  assert.ok(!out.names.rows.some((r: any) => hiddenWb.includes(r.ticker)), "hidden names out, as the page's universe");
  // Another confirmation, a list (its names off the workbook from their closes), sorted by name.
  const one = await R({ confirm_months: 1, list: "Scratch", sort_by: "name" });
  const p1 = await direct(1, visible.filter((t) => ["UP1", "MID", "DN1"].includes(t)), [], MV.metricView("close"), "ticker", "asc");
  assert.equal(one.regime.unconfirmed_reading, MR.GRANULAR_META[p1.result.classifications.at(-1)!.rawGranular].label);
  assert.equal(one.history.episodes, p1.result.episodes.length);
  assert.ok(one.history.episodes >= out.history.episodes, "a shorter confirmation keeps at least as many episodes");
  assert.equal(one.names.scope, "the list Scratch");
  assert.deepEqual(one.names.rows.map((r: any) => r.ticker), ["DN1", "MID", "UP1"]);
  assert.equal(one.names.sorted_by, "name asc");
  // Typed names: one off the workbook (its closes), one nowhere, by Stagflation's up months, ascending, 2 rows.
  const typed = await R({ tickers: ["UP1", "dn2", "OFF1", "NOPE"], sort_by: "stagflation", stat: "up_months", dir: "asc", limit: 2 });
  const pt = await direct(3, ["UP1", "DN2"].filter((t) => visible.includes(t)), ["OFF1", "NOPE"], MV.metricView("close"), "STAGFLATION:hitRate", "asc");
  assert.deepEqual(typed.names.rows.map((r: any) => r.ticker), pt.rows.slice(0, 2).map((r) => r.ticker));
  assert.equal(typed.names.read, 3, "UP1, DN2 and OFF1");
  assert.equal(typed.names.more, 1);
  assert.deepEqual(typed.names.no_prices, ["NOPE"]);
  assert.match(typed.names.sorted_by, /^Stagflation % up months asc$/);
  // A metric's change: names off the workbook can't be read.
  const met = await R({ tickers: ["UP1", "MID", "OFF1"], metric: "P/FFO FY2", change: "level" });
  const pm = await direct(3, ["UP1", "MID"], ["OFF1"], MV.metricView("P/FFO FY2", "level"));
  assert.equal(met.reads, MV.metricView("P/FFO FY2", "level").label);
  assert.deepEqual(met.names.not_read.no_series, ["OFF1"]);
  assert.deepEqual(met.names.rows.map((r: any) => r.ticker), pm.rows.map((r) => r.ticker));
  assert.ok(!("sharpe" in (met.names.rows[0].Goldilocks ?? met.names.rows[0].Reflation ?? {})), "a level change has no Sharpe");
  assert.ok("avg_monthly_change" in met.names.rows.flatMap((r: any) => Object.values(r).filter((v) => v && typeof v === "object"))[0]);
  // Refusals.
  const refused = async (sp: Record<string, unknown>, re: RegExp) => assert.rejects(() => R(sp), re, JSON.stringify(sp));
  await refused({ confirm_months: 2 }, /confirm_months is 1, 3, 6/);
  await refused({ list: "Nope" }, /no list "Nope"/);
  await refused({ list: "Scratch", tickers: ["UP1"] }, /a list or tickers, one of the two/);
  await refused({ change: "pct" }, /change is for a metric/);
  await refused({ sort_by: "boom" }, /sort_by is name, goldilocks/);
  await refused({ metric: "P/FFO FY2", change: "level", stat: "sharpe" }, /a level change has no Sharpe/);
  // No GDP: no regimes.
  RF_OFF.add("GDPC1");
  try { await refused({}, /no regimes/); } finally { RF_OFF.delete("GDPC1"); }
  // A name hidden on the workbook is out, as from the page's universe, and the answer says so.
  hiddenWb = ["UP1"];
  try {
    const h = await R({ tickers: ["UP1", "MID"] });
    assert.deepEqual(h.names.rows.map((r: any) => r.ticker), ["MID"]);
    assert.deepEqual(h.names.hidden_on_the_workbook, ["UP1"]);
    assert.ok(!(await R({})).names.rows.some((r: any) => r.ticker === "UP1"));
  } finally { hiddenWb = []; }
  // The page calls the module its code moved into.
  const page = fs.readFileSync("client/src/pages/MacroRegime.tsx", "utf8");
  for (const call of [/from "@\/lib\/macroRegime"/, /await loadMacroRegime\(confirmMonths\)/, /await loadRegimeStats\(\{ tickers, yahooTickers, classifications, mv \}/, /transitionsOf\(lastClassification\)/, /regimeRowsOf\(tickerStats\)/, /sortRegimeRows\(tickerFilteredRows, sortColumn, sortDir\)/]) assert.match(page, call);
  for (const gone of [/function computeRegimes\(/, /function computeTransitions\(/, /function aggregateByRegime\(/, /fetchMacroSeriesBatch\(/]) assert.ok(!gone.test(page), `moved out of the page: ${gone}`);
});

// ── Universal Hit-Rate › Live Signal Rank: the panel's scan, list and Validate (lib/signalRankScan) ──

test("research-signal-rank: the panel's own scan, list and Validate on the screener's signals; names, settings, refusals", async () => {
  const R = (await import("../server/alerts/pageRuns")).PAGE_RUNS["research-signal-rank"] as typeof run;
  const [SS, SR, SP, CAT, SRR] = await Promise.all([
    import("@/lib/signalRankScan"), import("@/lib/signalRank"), import("@/lib/sweepPool"), import("@/lib/universalSignalCatalog"), import("@/lib/signalRankRun"),
  ]);
  const ids = SS.srIdsOf(CAT.defaultEnabledSignalIds());
  const direct = async (tickers: string[], cfg: import("@/lib/signalRank").SRCfg, use = ids) => {
    const pool = SP.createSweepPool(() => { throw new Error("no worker"); }, 1);
    try { return await SS.scanSignalRank({ tickers, cfg, ids: use, minYears: 2 }, { pool, isCancelled: () => false, onProgress: () => {} }); } finally { pool.terminate(); }
  };
  const byTicker = (rows: import("@/lib/signalRank").SRTicker[]) => [...rows].sort((a, b) => a.ticker.localeCompare(b.ticker));
  // As the panel opens, on every workbook name (hidden names out): held to the module's own scan, list and verdict.
  hiddenWb = ["FLAT"];
  let open: any;
  try { open = await R({}); } finally { hiddenWb = []; }
  const names = Object.keys(series).filter((t) => t !== "FLAT");
  const d = await direct(names, SR.SR_DEFAULTS);
  const ranked = SS.rankSignalRows(byTicker(d.out), "expected", 6);
  assert.deepEqual([open.names.scope, open.names.asked, open.names.scanned], ["every workbook name", names.length, d.out.length]);
  assert.deepEqual([...open.names.without_enough_history].sort(), [...d.missing].sort(), "a name too short is listed");
  assert.ok(open.names.without_enough_history.includes("SHORT"));
  assert.equal(open.names.with_a_live_pick, ranked.length);
  assert.deepEqual(open.rows.map((x: any) => [x.ticker, x.signal, x.rank]), ranked.slice(0, 25).map((x, i) => [x.r.ticker, x.r.now.pick!.label, x.s == null ? null : i + 1]));
  for (const row of open.rows) {
    const x = ranked.find((y) => y.r.ticker === row.ticker)!, p = x.r.now.pick!, w = x.r.now.rec;
    assert.deepEqual([row.side, row.last_fired, row.training.trades, row.past_picks.n], [p.dir > 0 ? "long" : "short", x.r.now.lastSignalDate, p.n, w.n]);
    assert.equal(row.recent_picks, undefined, "picks only when asked");
  }
  const val = SR.validateSignalRank(d.out, { by: "expected", minRec: 6, years: 5, h: 21 });
  assert.deepEqual([open.validate.verdict, open.validate.decisions, open.validate.month_ends], [SS.signalRankVerdict(val), val.decisions, val.months.length]);
  assert.deepEqual(open.signals, { read: ids.length, of: SRR.srSignalIds(true).length, ids });
  assert.deepEqual(open.settings.horizon, { bars: 21, as: "1 month" });
  assert.ok(open.rows.length > 0, "the fake's walks have a live pick somewhere");
  // A saved list, weekly, a short horizon, by WF t with one past pick enough, each row's recent picks.
  const wk = await R({ list: "Scratch", bars: "weekly", horizon: 5, rank_by: "t", min_picks: 1, picks: true, years: 2 });
  const dw = await direct(["UP1", "MID", "DN1"], { ...SR.SR_DEFAULTS, h: 5, bars: "weekly" });
  const rw = SS.rankSignalRows(byTicker(dw.out), "t", 1);
  assert.deepEqual([wk.names.scope, wk.settings.bars, wk.settings.rank_by], ["the list Scratch", "weekly", "WF t"]);
  assert.deepEqual(wk.rows.map((x: any) => x.ticker), rw.map((x) => x.r.ticker));
  for (const row of wk.rows) assert.deepEqual(row.recent_picks.map((q: any) => q.date), rw.find((y) => y.r.ticker === row.ticker)!.r.now.recent.map((q) => q.date));
  assert.equal(wk.validate.verdict, SS.signalRankVerdict(SR.validateSignalRank(dw.out, { by: "t", minRec: 1, years: 2, h: 5 })));
  // Typed names, one off the workbook (its closes) and one nowhere; a few signals given; two rows.
  const few = ids.slice(0, 4);
  const ty = await R({ tickers: ["up1", "OFF1", "NOPE"], signals: few, limit: 2 });
  assert.deepEqual([ty.names.scope, ty.names.asked, ty.signals.read], ["the names given", 3, 4]);
  assert.ok(ty.names.without_enough_history.includes("NOPE"));
  assert.ok(!ty.names.without_enough_history.includes("OFF1"), "a name off the workbook reads its closes");
  assert.ok(ty.rows.length <= 2);
  // Refusals.
  for (const [spec, re] of [
    [{ bars: "monthly" }, /bars is daily or weekly/], [{ horizon: 7 }, /horizon is 5, 10, 21, 42, 63/], [{ live_bars: 0 }, /live_bars/],
    [{ min_trades: 101 }, /min_trades/], [{ max_per_year: 1 }, /max_per_year/], [{ min_t: 5.5 }, /min_t/], [{ rank_by: "luck" }, /rank_by is expected/],
    [{ min_picks: 0 }, /min_picks/], [{ years: 1 }, /years/], [{ limit: 0 }, /limit/], [{ list: "Scratch", tickers: ["UP1"] }, /a list or tickers/],
    [{ list: "nope" }, /no list "nope"/], [{ signals: ["nope-signal"] }, /not a signal the rank reads: nope-signal; it reads /],
  ] as Array<[any, RegExp]>) await assert.rejects(R(spec), re);
  // The panel calls the module its code moved into, with its choices from the pure module.
  const panel = fs.readFileSync("client/src/components/SignalRankPanel.tsx", "utf8");
  for (const s of ["scanSignalRank(", "rankSignalRows(", "signalRankVerdict(", "srIdsOf(", "SR_PANEL_DEFAULTS.by", "SR_HORIZONS.map(", "SR_LIMITS.liveBars"]) assert.ok(panel.includes(s), s);
  assert.ok(!panel.includes("computeTicker("), "the per-stock loop is the module's");
});

// ── Pair Rank › Ratios: the tab's load, screen and table (lib/pairRatiosRun) ──

test("research-pair-ratios: the tab's own load, screen, filters and sort; legs, settings, refusals", async () => {
  const R = (await import("../server/alerts/pageRuns")).PAGE_RUNS["research-pair-ratios"] as typeof run;
  const [PR, PRR, GD, UB] = await Promise.all([import("@/lib/pairRatios"), import("@/lib/pairRatiosRun"), import("@/lib/fetchGlobalDates"), import("@/lib/useBaskets")]);
  type Basket = import("@/lib/useBaskets").Basket;
  const tabRows = async (names: string[], o: { metric?: string; lookback?: string; legBaskets?: Basket[]; basketPairsOnly?: boolean } = {}) => {
    const tl = PRR.ratioTickers(names), lb = o.legBaskets ?? [];
    const keys = PRR.basketLegKeys(lb), label = PRR.basketLegLabels(lb);
    const data = await PRR.loadRatioData(tl, o.metric ?? "close", lb, () => {});
    const { legs, screen } = PRR.ratioScreenOf(data, await GD.fetchGlobalDates(), tl, keys, o.metric ?? "close", o.lookback ?? "252", !!o.basketPairsOnly);
    return PRR.ratioRowsOf(PR.screenRatios(screen), legs, keys, label);
  };
  const vf0 = { min: "", max: "" };
  const table = (rows: import("@/lib/pairRatiosRun").RatioPair[], f: Record<string, unknown> = {}) => PRR.filterRatioPairs(rows, {
    filterMode: "all", sortBy: "zscore", zThreshold: 2, vfZScore: vf0, vfRatio: vf0, vfChg30: vf0, vfChg90: vf0, vfMean: vf0, vfStd: vf0, ...f,
  });
  // As the tab opens, on every workbook name (hidden names out): price, a year, |z| first.
  hiddenWb = ["FLAT"];
  let open: any;
  try { open = await R({}); } finally { hiddenWb = []; }
  const names = Object.keys(series).filter((t) => t !== "FLAT");
  const rows = await tabRows(names);
  const t = table(rows);
  assert.deepEqual([open.legs.scope, open.legs.names, open.metric, open.lookback, open.sorted_by, open.pairs, open.shown], ["every workbook name", names.length, "close", "1Y", "|Z-Score| (extreme first)", rows.length, t.length]);
  assert.ok(rows.length > 10);
  assert.deepEqual(open.rows.map((r: any) => r.pair), t.slice(0, 25).map(PRR.pairLabel));
  assert.deepEqual([open.rows[0].z, open.rows[0].ratio], [+t[0].zScore.toFixed(2), +t[0].currentRatio.toFixed(4)]);
  assert.equal(open.extreme, rows.filter((p) => Math.abs(p.zScore) >= 2).length);
  assert.equal(open.more, t.length > 25 ? t.length - 25 : undefined);
  // A metric, all history, by name, beyond 1σ only, a value range, a search, two rows.
  const four = ["UP1", "UP2", "MID", "DN1"];
  const m = await R({ tickers: four, metric: "P/FFO FY2", lookback: "all", sort_by: "name", extreme_only: true, z: 1, filters: { change_30d: { min: -50, max: 50 } }, search: "UP1", limit: 2 });
  const mt = PRR.searchRatioPairs(table(await tabRows(four, { metric: "P/FFO FY2", lookback: "all" }), { filterMode: "extreme", sortBy: "name", zThreshold: 1, vfChg30: { min: "-50", max: "50" } }), "UP1");
  assert.deepEqual([m.metric, m.lookback, m.only_extreme, m.shown], ["P/FFO FY2", "All", true, mt.length]);
  assert.deepEqual(m.rows.map((r: any) => r.pair), mt.slice(0, 2).map(PRR.pairLabel));
  // A list's names with a list as a leg of its own, only the pairs with it.
  await UB.loadSavedBaskets();
  const scratch = UB.findBasketSync("Scratch")!;
  const bl = await R({ list: "Scratch", basket_legs: ["Scratch"], basket_pairs_only: true });
  const br = table(await tabRows(scratch.tickers, { legBaskets: [scratch], basketPairsOnly: true }));
  assert.deepEqual([bl.legs.scope, bl.legs.basket_legs], ["the list Scratch", ["Scratch"]]);
  assert.deepEqual(bl.rows.map((r: any) => r.pair), br.slice(0, 25).map(PRR.pairLabel));
  assert.ok(bl.rows.length > 0 && bl.rows.every((r: any) => r.a === "Scratch" || r.b === "Scratch"), "every pair has the basket leg");
  // A name nowhere has no values.
  const nope = await R({ tickers: ["UP1", "MID", "NOPE"] });
  assert.deepEqual([nope.legs.without_values, nope.pairs], [["NOPE"], 1]);
  // Refusals.
  for (const [spec, re] of [
    [{ lookback: "30" }, /lookback is 60, 120, 252, 504, all/], [{ z: 4 }, /z is 1, 1.5, 2, 2.5, 3/], [{ sort_by: "luck" }, /sort_by is zscore/],
    [{ limit: 0 }, /limit/], [{ filters: { pe: { min: 1 } } }, /filters are z, ratio/], [{ list: "Scratch", tickers: ["UP1", "MID"] }, /a list or tickers/],
    [{ list: "nope" }, /no list "nope"/], [{ basket_legs: ["nope"] }, /no list "nope" to use as a leg/],
    [{ basket_pairs_only: true }, /basket_pairs_only is for basket legs/], [{ tickers: ["UP1"] }, /two legs or more/],
  ] as Array<[any, RegExp]>) await assert.rejects(R(spec), re);
  // The tab calls the module its code moved into, with its choices from the pure module.
  const tab = fs.readFileSync("client/src/components/pairRank/PairRatiosTab.tsx", "utf8");
  for (const s of ["loadRatioData(", "ratioScreenOf(", "ratioRowsOf(", "filterRatioPairs(", "searchRatioPairs(", "ratioTickers(", "PAIR_RATIOS_DEFAULTS.metric", "RATIO_SORTS.map("]) assert.ok(tab.includes(s), s);
  assert.ok(!tab.includes("batchGetMetricSeries([metric])"), "the load is the module's");
});

// ── Event Lab › Guidance walk: the page's own code (lib/guidanceWalkRun) ──

test("research-guidance-walk: one company's guidance print by print and each year's table, by the page's own code", async () => {
  const [GW, GD, MC, FP, { PAGE_RUNS }] = await Promise.all([
    import("@/lib/guidanceWalkRun"), import("@/lib/guidanceDefaults"), import("@/lib/metricCatalog"), import("@/lib/fundamentalPeriods"), import("../server/alerts/pageRuns"),
  ]);
  const walkRun = PAGE_RUNS["research-guidance-walk"] as (s: any) => Promise<any>;
  g.__guidance = true; MC.clearMetricCatalog(); FP.clearFundamentalPeriodCache();
  try {
    // As the page opens: the first covered company A→Z, its first guided family, and every company covered.
    const open = await walkRun({});
    assert.deepEqual(open.companies, [{ ticker: "MID", name: "MID", families: ["EPS"] }, { ticker: "UP1", name: "UP1", families: ["FFO/share"] }]);
    assert.deepEqual([open.company.ticker, open.family, open.street], ["MID", "EPS", "EPS FY1"]);
    assert.equal(open.guidance_prints, 4);
    assert.deepEqual(open.years.map((y: any) => [y.fy, y.initial.mid, y.latest?.mid ?? null, y.raises, y.cuts, y.actual, y.pending ?? false, y.street_at_issuance]),
      [["FY26", 1.2, null, 0, 0, null, true, null], ["FY25", 1.1, 1.12, 1, 1, null, true, null]], "a midpoint alone; no actuals, no Street series");
    assert.equal(open.years[1].initial.low, null);
    assert.equal(open.years[1].initial.first_on_file, true, "MID's sheet starts in 2025: the FY25 initial is only the first print on file");

    // UP1 on FFO / share, held to the page's own load and table.
    const r = await walkRun({ ticker: "up1" });
    assert.equal(r.companies, undefined, "the list only when no ticker is given");
    assert.deepEqual([r.company.ticker, r.family, r.label, r.street, r.series, r.fye_month], ["UP1", "FFO/share", "FFO / share", "FFO FY1", "UP1 · Core FFO per share (FY)", 12]);
    const loaded = (await GW.loadWalk("UP1", GD.FAMILIES[0]))!;
    const counts = GW.walkCounts(loaded), years = GW.walkYears(loaded);
    assert.deepEqual([r.guidance_prints, r.years_with_actual], [counts.prints, counts.yearsWithActual]);
    assert.deepEqual([r.guidance_prints, r.years_with_actual], [14, 3]);
    const six = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? null : +v.toPrecision(6));
    const pct = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? null : +(v * 100).toFixed(2));
    assert.deepEqual(r.years.map((y: any) => [y.fy, y.initial.mid, y.initial.at, y.latest?.mid ?? null, y.latest?.at ?? null, y.raises, y.cuts, y.mid_vs_initial_pct, y.street_at_issuance, y.actual, y.actual_vs_initial_pct, y.actual_vs_latest_pct, y.actual_vs_street_pct]),
      years.map(({ w, fy, street, initialAt, latestAt, actualVsStreet }) => [fy, six(w.initial.mid), initialAt, w.prints.length > 1 ? six(w.latest.mid) : null, w.prints.length > 1 ? latestAt : null, w.raises, w.cuts, pct(w.midVsInitial), six(street), w.actual ? six(w.actual.value) : null, pct(w.actualVsInitial), pct(w.actualVsLatest), pct(actualVsStreet)]));
    assert.deepEqual(r.prints.map((x: any) => [x.date, x.quarter, x.low, x.high, x.mid, x.street, x.actual]),
      loaded.rows.map((x) => [x.date, x.label, six(x.low), six(x.high), six(x.mid), six(x.street), six(x.actual)]));
    // By hand: newest year first; FY23 starts mid-year (the first print on file), FY24's initial came with 4Q23.
    assert.deepEqual(r.years.map((y: any) => y.fy), ["FY26", "FY25", "FY24", "FY23"]);
    const [fy26, fy25, fy24, fy23] = r.years;
    assert.deepEqual([fy23.initial, fy23.latest.mid, fy23.raises, fy23.mid_vs_initial_pct, fy23.actual, fy23.actual_vs_initial_pct, fy23.actual_vs_latest_pct],
      [{ low: 1.9, high: 2, mid: 1.95, at: "2Q23", first_on_file: true }, 2, 1, 2.56, 2.02, 3.59, 1]);
    assert.deepEqual([fy24.initial.at, fy24.initial.first_on_file, fy24.initial.mid, fy24.latest.at, fy24.raises, fy24.cuts, fy24.mid_vs_initial_pct, fy24.actual, fy24.actual_vs_initial_pct],
      ["4Q23", undefined, 2.05, "3Q24", 1, 1, 0, 2.08, 1.46]);
    assert.deepEqual([fy25.initial.mid, fy25.latest.mid, fy25.raises, fy25.actual, fy25.actual_vs_latest_pct], [2.15, 2.25, 2, 2.31, 2.67]);
    assert.deepEqual([fy26.actual, fy26.pending, fy26.actual_vs_initial_pct], [null, true, null], "FY26 isn't reported yet");
    // The Street at issuance: the workbook's FFO FY1 about 30 calendar days after the initial guide's print.
    const ffo1 = FFO("UP1").ffo1, at = (d: string) => { let v: number | null = null; axis.forEach((x, i) => { if (x <= d) v = ffo1[i]; }); return v; };
    const initialPrint = r.prints.find((x: any) => x.quarter === "4Q23").date;
    assert.equal(fy24.street_at_issuance, six(at(new Date(Date.parse(initialPrint) + 30 * 86_400_000).toISOString().slice(0, 10))));
    assert.equal(fy24.actual_vs_street_pct, pct(2.08 / Math.abs(at(new Date(Date.parse(initialPrint) + 30 * 86_400_000).toISOString().slice(0, 10))!) - 1));
    // A year's actual sits on its Q4 print, with what it is for.
    assert.deepEqual(r.prints.filter((x: any) => x.actual != null).map((x: any) => [x.quarter, x.actual, x.actual_for]), [["4Q23", 2.02, "FY23"], ["4Q24", 2.08, "FY24"], ["4Q25", 2.31, "FY25"]]);
    assert.equal((await walkRun({ ticker: "UP1", family: "FFO/share", prints: false })).prints, undefined, "prints: false leaves the chart's prints out");

    // Refusals.
    await assert.rejects(walkRun({ ticker: "UP1", family: "Nope" }), /family is FFO\/share, AFFO\/share, EPS, Revenue, EBITDA/);
    await assert.rejects(walkRun({ ticker: "UP1", family: "EPS" }), /UP1 is guided on FFO\/share, not EPS/);
    await assert.rejects(walkRun({ ticker: "DN1" }), /DN1's fundamentals map no guidance rows: 2 names' do/);
    await assert.rejects(walkRun({ ticker: "NOPE" }), /NOPE's fundamentals map no guidance rows/);
  } finally {
    g.__guidance = false; MC.clearMetricCatalog(); FP.clearFundamentalPeriodCache();
  }
  // No guidance anywhere: what the page says.
  assert.match((await walkRun({})).note, /No uploaded fundamentals carry guidance rows yet/);
  MC.clearMetricCatalog();

  // The page calls the module its code moved into.
  const page = fs.readFileSync("client/src/pages/eventlab/GuidanceFamily.tsx", "utf8");
  assert.match(page, /from "@\/lib\/guidanceWalkRun"/);
  for (const call of [/guidedCompanies\(catalog, /, /guidedFamilies\(ticker\)/, /loadWalk\(ticker, family\)/, /walkYears\(loaded\)/, /walkCounts\(loaded\)/]) assert.match(page, call);
  for (const gone of [/async function loadWalk/, /const FAMILIES/, /buildGuidanceWalk/, /guidancePrintsFrom/, /Math\.abs\(street\)/, /const shiftDays/]) assert.doesNotMatch(page, gone);
});

// ── Event Lab › Fundamental drivers: the page's own code (lib/driversRun; the kernel lib/fundamentalDrivers) ──

test("research-fundamental-drivers: which reported KPIs moved a stock at its prints, by the page's own code", async () => {
  const [FD, DC, DR, TS, MV, DS, MC, FP, { PAGE_RUNS }] = await Promise.all([
    import("@/lib/fundamentalDrivers"), import("@/lib/driverChoices"), import("@/lib/driversRun"), import("@/lib/useTableSort"), import("@/lib/metricView"),
    import("@/lib/dataService"), import("@/lib/metricCatalog"), import("@/lib/fundamentalPeriods"), import("../server/alerts/pageRuns"),
  ]);
  const drv = PAGE_RUNS["research-fundamental-drivers"] as (s: any) => Promise<any>;
  const reset = () => { DS.clearAllCaches(); MC.clearMetricCatalog(); FP.clearFundamentalPeriodCache(); };
  g.__drivers = true; reset();
  try {
    const six = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? null : +v.toPrecision(6));
    /** The page's own path for these settings: the loader, the kernel and the table's sort. */
    const page = async (targets: string[], s: { measure?: any; horizon?: any; excess?: boolean; control?: boolean; minN?: number; view?: "ticker" | "group"; metric?: string; benchmark?: string; sortBy?: string; dir?: "asc" | "desc" }) => {
      const yView = MV.metricView(s.metric ?? "close", undefined), yIsM = !yView.isPrice;
      const { cfg } = DR.driversCfgOf({ measure: s.measure ?? "yoy", horizon: s.horizon ?? "react", excess: !!s.excess, control: s.control ?? true, minN: s.minN ?? 6, view: s.view ?? "ticker", yIsM });
      const inputs = await FD.loadDriverInputs(targets, { benchmark: s.benchmark ?? "SPY", ...(yIsM ? { measure: { metric: yView.metric, mode: yView.mode } } : {}) });
      const res = FD.computeDrivers(inputs, cfg);
      return { inputs, res, rows: TS.sortRowsBy(res.rows, DR.driverSortValue, s.sortBy ?? "abst", s.dir ?? "desc") };
    };
    const asRows = (rows: any[]) => rows.map((r) => [r.ticker ?? null, r.label, r.measure, r.n, six(r.slope), six(r.t), six(r.r2), r.latest ? six(r.latest.x) : null]);
    const ofRun = (rows: any[]) => rows.map((r) => [r.ticker ?? null, r.kpi, Object.entries(DC.DRIVER_MEASURE_LABELS).find(([, l]) => l === r.measure)![0], r.n, r.slope, r.t, r.r2, r.latest?.x ?? null]);

    // As the page opens: one company, the first covered in the workbook's order, YoY, the reaction day.
    const open = await drv({ limit: 500 });
    assert.equal(open.scope, "UP1");
    assert.deepEqual(open.names.analysed, ["UP1"]);
    assert.deepEqual([open.reaction, open.measure, open.horizon, open.excess, open.control, open.min_n], ["Reaction day", "YoY change", "Reaction day", false, true, 6]);
    const p1 = await page(["UP1"], {});
    assert.ok(p1.rows.length >= 2, "rows to compare");
    assert.deepEqual(ofRun(open.rows), asRows(p1.rows));
    assert.deepEqual([open.prints, open.first_print, open.last_print, open.rows_total], [p1.res.prints, p1.res.firstPrint, p1.res.lastPrint, p1.rows.length]);
    assert.equal(open.expected_false, six(p1.res.expectedFalse));
    assert.deepEqual(open.rows.map((r: any) => r.t == null ? null : Math.abs(r.t)), [...open.rows.map((r: any) => r.t == null ? null : Math.abs(r.t))].sort((a, b) => (a == null ? 1 : b == null ? -1 : b - a)), "|t|, largest first");
    // By hand: occupancy's level on its newest print is the row's last value, as a percent.
    const occ = (await drv({ ticker: "UP1", measure: "level", limit: 500 })).rows.find((r: any) => r.kpi === "Occupancy");
    assert.equal(occ.latest.x, six(KPI_ROWS.occupancy.at(REPORTS.length - 1, "UP1") * 100));
    assert.equal(occ.latest.report_date, REPORTS.at(-1));
    assert.ok(occ.n >= 6 && occ.n <= REPORTS.length, "a print each report, at most");

    // Every measure, a later horizon, net of a benchmark, without the control, a higher floor, sorted another way.
    const sx = { ticker: "MID", measure: "best", horizon: "d20", excess: true, benchmark: "SPY", control: false, min_n: 8, sort_by: "n", sort_dir: "asc", limit: 500 };
    const r2 = await drv(sx);
    const p2 = await page(["MID"], { measure: "best", horizon: "d20", excess: true, benchmark: "SPY", control: false, minN: 8, sortBy: "n", dir: "asc" });
    assert.deepEqual(ofRun(r2.rows), asRows(p2.rows));
    assert.deepEqual([r2.reaction, r2.horizon, r2.excess, r2.benchmark, r2.control, r2.min_n], ["+20d excess vs SPY", "+20d", true, "SPY", false, 8]);
    assert.ok(r2.rows.every((r: any) => r.partial_r === null), "no control, no partial r");

    // A group, pooled after a within-name z: every covered name; a list; names given, one without fundamentals.
    const grp = await drv({ view: "group", limit: 500 });
    assert.deepEqual([grp.scope, grp.names.analysed], ["every name with uploaded fundamentals", ["DN1", "MID", "UP1"]]);
    const p3 = await page(["UP1", "MID", "DN1"], { view: "group" });
    assert.deepEqual(ofRun(grp.rows), asRows(p3.rows));
    assert.ok(grp.rows.every((r: any) => r.ticker === undefined && r.names >= 1), "pooled rows carry how many names, not one");
    const given = await drv({ view: "group", tickers: ["up1", "dn1", "flat"], limit: 2 });
    assert.deepEqual([given.names.analysed, given.names.no_fundamentals, given.rows.length, given.more], [["DN1", "UP1"], ["FLAT"], 2, given.rows_total - 2]);
    const list = await drv({ view: "group", list: "Scratch" });
    assert.deepEqual([list.scope, list.names.analysed], ["the list Scratch", ["DN1", "MID", "UP1"]]);

    // On a metric: its change across the print; the open gap and the excess don't apply.
    const m = await drv({ ticker: "UP1", metric: "P/FFO (FY1)", horizon: "gap", excess: true, limit: 500 });
    const p4 = await page(["UP1"], { metric: "P/FFO (FY1)", horizon: "gap", excess: true });
    assert.deepEqual(ofRun(m.rows), asRows(p4.rows));
    assert.deepEqual([m.metric, m.horizon, m.excess, m.benchmark, m.reaction.startsWith("P/FFO (FY1) change to Reaction day")], ["P/FFO (FY1)", "Reaction day", false, undefined, true]);

    // Refusals, before anything loads.
    for (const [bad, why] of [
      [{ view: "both" }, /view is ticker or group/], [{ measure: "luck" }, /measure is best, yoy/], [{ horizon: "d1" }, /horizon is react/],
      [{ benchmark: "QQQ" }, /benchmark is SPY, XLRE, RSP, IWM/], [{ min_n: 2 }, /min_n is a whole number from 3 to 40/], [{ sort_by: "x" }, /sort_by is label/],
      [{ change: "log" }, /change is pct or level/], [{ ticker: "FLAT" }, /FLAT has no uploaded fundamentals: 3 names do/],
      [{ tickers: ["UP1"] }, /a list or tickers is for the group view/], [{ view: "group", ticker: "UP1" }, /not ticker/],
      [{ view: "group", tickers: ["FLAT"] }, /No covered company in the scope/],
    ] as const) await assert.rejects(drv(bad), why as RegExp);
  } finally {
    g.__drivers = false; reset();
  }
  await assert.rejects(drv({}), /No uploaded fundamentals yet/);
  reset();

  // The page calls the module its code moved into, and the kernel's choices are the pure module's.
  const pg = fs.readFileSync("client/src/pages/eventlab/DriversFamily.tsx", "utf8");
  assert.match(pg, /from "@\/lib\/driversRun"/);
  for (const call of [/driversCfgOf\(\{ measure, horizon, excess, control, minN, view, yIsM \}\)/, /driversYLabel\(runM, effHorizon, effExcess, /, /DRIVER_COLUMNS\.map\(/, /sort\.apply\(cf\.apply\(rows\), driverSortValue\)/]) assert.match(pg, call);
  for (const gone of [/const BENCHMARKS/, /yIsM && horizon === "gap"/, /get: \(r\) => r\.partialR/, /excess vs \$\{inputs\?\.benchmark/]) assert.doesNotMatch(pg, gone);
  assert.equal(FD.DRIVER_MEASURES, DC.DRIVER_MEASURES, "the kernel re-exports the pure module's choices");
  assert.match(fs.readFileSync("client/src/lib/useTableSort.tsx", "utf8"), /sortRowsBy\(rows, accessor, sortKey, sortDir\)/, "the table's hook sorts with the function the run uses");
});

// ── Charts › Similar Setups panel: the panel's own code (lib/chartSimilarSetups) ──

test("research-chart-similar-setups: a name's past bars most like today, and what followed, by the panel's own code", async () => {
  const [CD, CS, DS, TS, { holidayCalendarFor }, { PAGE_RUNS }] = await Promise.all([
    import("@/lib/chartSimilarDefaults"), import("@/lib/chartSimilarSetups"), import("@/lib/dataService"), import("@/lib/useTableSort"),
    import("@shared/usMarketCalendar"), import("../server/alerts/pageRuns"),
  ]);
  const run = PAGE_RUNS["research-chart-similar-setups"] as (s: any) => Promise<any>;
  const fin = (v: number) => (Number.isFinite(v) ? +v.toPrecision(6) : null);
  const ohlc = (await DS.getOhlcData("UP1", { slim: true })).map((b) => ({ time: b.time, close: b.close }));
  /** The panel's own path for these settings. */
  const panel = (o: { bars?: "daily" | "weekly" | "monthly"; topN?: number; excludeLast?: number; signals?: string[] }, t = "UP1", bars = ohlc) => CS.computeSimilarSetups({
    ticker: t, ohlc: bars, topN: o.topN ?? 20, excludeLast: o.excludeLast ?? 252, enabledSignals: new Set((o.signals ?? CD.SIGNAL_KEYS) as any), simBars: o.bars ?? "daily",
  });
  const asMatches = (ms: any[]) => ms.map((m) => [m.date, fin(m.distance), ...m.zVec.map(fin), fin(m.fwd1M), fin(m.fwd3M), fin(m.fwd6M), fin(m.fwd1Y)]);
  const ofRun = (r: any) => r.matches.map((m: any) => [m.date, m.distance, ...Object.values(m.z), m.fwd_1m_pct, m.fwd_3m_pct, m.fwd_6m_pct, m.fwd_1y_pct]);

  // As the panel opens: daily bars, N 20, nothing from the last year, every signal.
  const open = await run({ ticker: "up1" });
  const p1 = panel({})!;
  assert.ok(p1 && p1.matches.length === 20);
  assert.deepEqual([open.ticker, open.bars, open.top_n, open.exclude_last, open.candidates, open.as_of], ["UP1", "daily", 20, "1Y", p1.total, ohlc.at(-1)!.time]);
  assert.deepEqual(ofRun(open), asMatches(p1.matches));
  assert.deepEqual(open.today.map((x: any) => [x.signal, x.z]), p1.enabledList.map((k, i) => [k, fin(p1.todayZ[i])]));
  assert.deepEqual(open.forward["3M"], { bars: 63, median: fin(p1.h3M!.median), mean: fin(p1.h3M!.mean), p25: fin(p1.h3M!.p25), p75: fin(p1.h3M!.p75), n: p1.h3M!.n,
    up_pct: fin(p1.h3M!.hitRateLong), down_pct: fin(p1.h3M!.hitRateShort), base_up_pct: fin(p1.h3M!.baseLong), base_down_pct: fin(p1.h3M!.baseShort), base_n: p1.h3M!.baseN });
  assert.ok(open.matches.every((m: any, i: number, a: any[]) => i === 0 || a[i - 1].distance <= m.distance), "nearest first");
  // By hand: a match's 1M forward is the close 21 bars on, and no match is from the last 252 bars.
  const at = new Map(ohlc.map((b, i) => [b.time, i]));
  const m0 = open.matches.find((m: any) => m.fwd_1m_pct != null)!;
  const i0 = at.get(m0.date)!;
  assert.equal(m0.fwd_1m_pct, fin((ohlc[i0 + 21].close / ohlc[i0].close - 1) * 100));
  assert.ok(open.matches.every((m: any) => at.get(m.date)! <= ohlc.length - 1 - 252));

  // Weekly bars, two signals, N 10, three months excluded, sorted by the 3M forward.
  const w = await run({ ticker: "UP1", bars: "weekly", signals: ["rsi14", "ret63", "rsi14"], top_n: 10, exclude_last: "3M", sort_by: "fwd3M", sort_dir: "asc" });
  const p2 = panel({ bars: "weekly", topN: 10, excludeLast: 63, signals: ["rsi14", "ret63"] })!;
  const sorted = TS.sortRowsBy(p2.matches, (m, k) => CS.similarMatchValue(p2, m, k), "fwd3M", "asc");
  assert.deepEqual(ofRun(w), asMatches(sorted));
  assert.deepEqual([w.today.map((x: any) => x.signal), w.forward["1M"].bars, w.as_of], [["ret63", "rsi14"], 4, CS.periodBars(ohlc, "weekly", holidayCalendarFor("UP1")).at(-1)!.time]);
  const wz = await run({ ticker: "UP1", bars: "weekly", sort_by: "z:rsi14" });
  const p3 = panel({ bars: "weekly" })!;
  assert.deepEqual(ofRun(wz), asMatches(TS.sortRowsBy(p3.matches, (m, k) => CS.similarMatchValue(p3, m, k), "z:rsi14", "desc")));

  // Monthly: the panel's floor is 48 completed months, which four years of bars sit at; the run says what the panel does.
  const pm = panel({ bars: "monthly" });
  if (pm) assert.deepEqual(ofRun(await run({ ticker: "UP1", bars: "monthly" })), asMatches(pm.matches));
  else await assert.rejects(run({ ticker: "UP1", bars: "monthly" }), /needs at least 48 completed monthly bars/);

  // Refusals: too few bars (the panel's "Need at least 252 bars"), and settings the panel doesn't offer.
  await assert.rejects(run({ ticker: "SHORT" }), /SHORT: no match\. It needs at least 252 daily bars \(it has 60\)/);
  for (const [bad, why] of [
    [{}, /ticker/], [{ ticker: "UP1", bars: "hourly" }, /bars is daily, weekly or monthly/], [{ ticker: "UP1", top_n: 25 }, /top_n is 10, 20, 30, 50, 100/],
    [{ ticker: "UP1", exclude_last: "5Y" }, /exclude_last is 3M, 6M, 1Y, 2Y/], [{ ticker: "UP1", signals: ["luck"] }, /not luck/], [{ ticker: "UP1", signals: [] }, /at least one/],
    [{ ticker: "UP1", sort_by: "x" }, /sort_by is date/], [{ ticker: "UP1", sort_dir: "up" }, /sort_dir/], [{ ticker: "NOPE" }, /NOPE: no bars/],
  ] as const) await assert.rejects(run(bad), why as RegExp);

  // The panel calls the module its code moved into.
  const pg = fs.readFileSync("client/src/components/ChartsSimilarSetupsPanel.tsx", "utf8");
  assert.match(pg, /from "@\/lib\/chartSimilarSetups"/);
  assert.match(pg, /computeSimilarSetups\(\{ ticker, ohlc, topN, excludeLast, enabledSignals, simBars \}\)/);
  assert.match(pg, /sort\.apply\(filteredMatches, \(match, key\) => similarMatchValue\(result, match, key\)\)/);
  for (const gone of [/function zScore/, /const SIM_PARAMS/, /function forwardStats/, /useState\(20\)/, /<option value=\{63\}>/]) assert.doesNotMatch(pg, gone);
});

// ── Charts › Patterns panel: the pane's own code (lib/chartPatternsRun; the panel's choices lib/patternChoices) ──

test("research-chart-patterns: the chart patterns a daily chart finds, and the most relevant, by the pane's own code", async () => {
  const [PC, PR, CO, KT, { PAGE_RUNS }] = await Promise.all([
    import("@/lib/patternChoices"), import("@/lib/chartPatternsRun"), import("@/lib/chartOhlc"), import("@/lib/keyTechnicals"), import("../server/alerts/pageRuns"),
  ]);
  const run = PAGE_RUNS["research-chart-patterns"] as (s: any) => Promise<any>;
  const six = (v: number) => +v.toPrecision(6);
  const D = PC.defaultPatternSettings();
  /** The pane's own path for these settings. */
  const pane = async (t: string, o: Partial<typeof D> = {}, keyLinesOnly = true, keyLb = KT.KEY_DEFAULTS.lookbackBars) =>
    PR.detectPanePatterns(PR.patternBarsOf(await CO.chartOhlc(t), []), { ...D, enabled: true, ...o }, { keyLinesOnly, keyLb });
  const ofPane = (r: Awaited<ReturnType<typeof pane>>) => r.patterns.map((p) => [p.key, six(p.confidence), r.bars[p.startIdx].time, r.bars[p.endIdx].time]);
  const ofRun = (x: any) => x.drawn.map((p: any) => [p.pattern, p.confidence, p.start, p.end]);

  // As the panel opens, on a name Charts draws on its own whole history.
  const open = await run({ ticker: "up2" });
  const p1 = await pane("UP2");
  assert.equal(p1.bars.length, CHART_BARS.UP2.dates.length, "Charts' own bars, not the workbook axis");
  assert.ok(p1.detected >= 3, `patterns to compare (${p1.detected})`);
  assert.deepEqual([open.ticker, open.timeframe, open.bars, open.as_of, open.detected], ["UP2", "daily", p1.bars.length, CHART_BARS.UP2.dates.at(-1), p1.detected]);
  assert.deepEqual(open.settings, { sensitivity: 60, max_patterns: 12, lookback_bars: 0, main_lines_only: true, key_lookback: KT.KEY_DEFAULTS.lookbackBars });
  assert.deepEqual(ofRun(open), ofPane(p1));
  assert.ok(open.drawn.length <= 2, "Main lines only draws the two key patterns");
  assert.deepEqual(open.most_relevant.map((x: any) => [x.label, x.relevance]), p1.relevant.map((x: any) => [x.label, six(x.relevance)]));
  const catalog = JSON.parse(fs.readFileSync("shared/indicatorCatalog.json", "utf8")).entries.find((e: { id: string }) => e.id === "patterns");
  assert.ok(open.note.includes(catalog.looksAhead), "it says what in it reads later bars, from the catalog");

  // Every pattern found, a looser and shorter search, a set of patterns, weekly bars, and Both (daily, as Charts does).
  const all = await run({ ticker: "UP2", main_lines_only: false });
  const p2 = await pane("UP2", {}, false);
  assert.deepEqual([ofRun(all), all.drawn.length], [ofPane(p2), p2.detected]);
  // By hand: the patterns whose side is fixed (tops, head and shoulders, flags, cups) read that way; triangles, wedges and
  // rectangles take theirs from the breakout's side.
  const BEAR = ["double_top", "triple_top", "head_shoulders", "inv_cup_handle", "bear_flag", "bear_pennant"];
  const BULL = ["double_bottom", "triple_bottom", "inv_head_shoulders", "cup_handle", "bull_flag", "bull_pennant"];
  const keyOf = (label: string) => PC.PATTERN_LIST.find((x) => x.label === label)?.key ?? "";
  const sided = [...all.drawn.map((d: any) => [d.pattern, d.direction]), ...open.most_relevant.map((d: any) => [keyOf(d.label), d.direction])];
  assert.ok(sided.some(([k]: string[]) => BEAR.includes(k) || BULL.includes(k)), "a pattern with a fixed side to check");
  for (const [k, dir] of sided) if (BEAR.includes(k) || BULL.includes(k)) assert.equal(dir, BEAR.includes(k) ? "bearish" : "bullish", k);
  const loose = await run({ ticker: "UP2", sensitivity: 100, max_patterns: 3, lookback_bars: 400, main_lines_only: false, most_relevant: false });
  assert.deepEqual(ofRun(loose), ofPane(await pane("UP2", { sensitivity: 100, maxPatterns: 3, lookbackBars: 400 }, false)));
  assert.ok(loose.drawn.length <= 3 && !("most_relevant" in loose));
  const some = await run({ ticker: "UP2", patterns: ["double_top", "double_bottom", "double_top"], main_lines_only: false, sensitivity: 100 });
  assert.deepEqual(ofRun(some), ofPane(await pane("UP2", { sensitivity: 100, perPattern: Object.fromEntries(PC.PATTERN_LIST.map((x) => [x.key, x.key === "double_top" || x.key === "double_bottom"])) }, false)));
  assert.ok(some.drawn.every((p: any) => p.pattern === "double_top" || p.pattern === "double_bottom"));
  const wk = await run({ ticker: "UP2", timeframe: "weekly", key_lookback: 8 });
  const p3 = await pane("UP2", { timeframe: "weekly" }, true, 8);
  assert.deepEqual([ofRun(wk), wk.bars, wk.settings.key_lookback], [ofPane(p3), p3.bars.length, 8]);
  assert.ok(p3.bars.length < p1.bars.length / 4.5);
  const both = await run({ ticker: "UP2", timeframe: "both" });
  assert.deepEqual([ofRun(both), both.bars], [ofRun(open), open.bars]);
  assert.match(both.note, /Both detects on daily bars, as Charts does/);

  // A name Charts holds on the workbook's prices: the workbook axis's bars. Too few weeks: nothing found, and why.
  const held = await run({ ticker: "UP1" });
  assert.equal(held.bars, axis.length);
  const short = await run({ ticker: "SHORT", timeframe: "weekly" });
  assert.deepEqual([short.detected, short.drawn, short.too_few], [0, [], `the detector needs 40 weeks; there are ${short.bars}`]);

  // Refusals: settings the panel doesn't offer.
  for (const [bad, why] of [
    [{}, /ticker/], [{ ticker: "UP2", timeframe: "hourly" }, /timeframe is daily, weekly, monthly, both/], [{ ticker: "UP2", sensitivity: 101 }, /sensitivity is a whole number from 0 to 100/],
    [{ ticker: "UP2", lookback_bars: 15 }, /lookback_bars is a whole number from 0 to 1000 in steps of 10/], [{ ticker: "UP2", max_patterns: 51 }, /max_patterns/],
    [{ ticker: "UP2", patterns: ["luck"] }, /not luck/], [{ ticker: "UP2", patterns: [] }, /at least one/], [{ ticker: "UP2", key_lookback: 0 }, /key_lookback/],
  ] as const) await assert.rejects(run(bad), why as RegExp);

  // The pane, the panel and Charts call the modules their code moved into.
  const cp = fs.readFileSync("client/src/components/ChartPane.tsx", "utf8");
  assert.match(cp, /useMemo\(\(\) => patternBarsOf\(ohlcData, paneSeries\), \[ohlcData, paneSeries\]\)/);
  assert.match(cp, /detectPanePatterns\(patternBars, getPatternSettings\(patternsKey\), \{ keyLinesOnly, keyLb \}\)/);
  assert.doesNotMatch(cp, /rankRelevance\(patterns, detectionBars/);
  const pp = fs.readFileSync("client/src/components/PatternsPanel.tsx", "utf8");
  assert.match(pp, /from "@\/lib\/patternChoices"/);
  assert.doesNotMatch(pp, /const PATTERN_LIST|const TIMEFRAMES|max=\{1000\}/);
  const db = fs.readFileSync("client/src/pages/Dashboard.tsx", "utf8");
  assert.match(db, /import \{ chartOhlc \} from "@\/lib\/chartOhlc"/);
  assert.doesNotMatch(db, /const chartOhlc = /);
});

// ── Ratings › Backtest: the modal's own code (lib/ratingsBacktestLoad, lib/ratingsBacktest) ──

test("research-ratings-verdict: one name's Buy% states and what followed each, by the Ratings backtest's own code", async () => {
  const [RB, RL, FS, DS, { PAGE_RUNS }] = await Promise.all([
    import("@/lib/ratingsBacktest"), import("@/lib/ratingsBacktestLoad"), import("@/lib/forwardStatsColumns"), import("@/lib/dataService"), import("../server/alerts/pageRuns"),
  ]);
  const run = PAGE_RUNS["research-ratings-verdict"] as (s: any) => Promise<any>;
  const six = (v: number | null) => (v == null ? null : +v.toPrecision(6));
  // The names' records with their analyst counts: an earlier test's records (loaded without them) are dropped first.
  g.__ratings = true; DS.clearTickerDataCache();
  try {
    // As the modal opens: daily bars and its preset.
    const open = await run({ ticker: "up1" });
    const data = await RL.loadRatingsBacktestData("UP1");
    const own = RB.ratingsBacktest(data, RB.DEFAULT_RATINGS_BT, "daily")!;
    assert.ok(own, "a result to compare");
    assert.deepEqual(open.settings, { bars: "daily", pctile_window: "504d", hi_pctile: 70, lo_pctile: 30, trend: "63d", deadband_pp: 2, step: "5d", horizons: ["21d", "63d", "126d"], horizon: "63d", min_samples: 8 });
    assert.equal(open.ticker, "UP1");
    // By hand: Buy% is Buy ÷ (Buy + Hold + Sell), on the days all three have a count.
    const c = RATINGS_OF("UP1", series.UP1.length);
    const days = axis.slice(-series.UP1.length);
    const hand = days.flatMap((time, i) => { const h = c["Hold Ratings"][i]; const tot = c["Buy Ratings"][i] + (h ?? NaN) + c["Sell Ratings"][i]; return h == null || !(tot > 0) ? [] : [{ time, value: (c["Buy Ratings"][i] / tot) * 100 }]; });
    assert.deepEqual(data.buyPct, hand);
    assert.equal(open.buy_pct_dates, hand.length);
    assert.ok(hand.length < days.length, "a day without a Hold count has no Buy%");
    // The run is the modal's numbers.
    assert.equal(open.sampled, own.sampled);
    assert.deepEqual(open.states.map((x: any) => [x.state, x.dates_in_state]), ["high-rising", "high-falling", "low-rising", "low-falling", "mid"].map((st) => [RB.RATINGS_STATE_LABELS[st as "mid"].label, own.counts[st as "mid"]]));
    assert.deepEqual(open.states.map((x: any) => x.state), ["Loved & rising", "Loved & fading", "Unloved & improving", "Unloved & falling", "Mid / flat"]);
    assert.ok(open.states.filter((x: any) => x.dates_in_state > 0).length >= 4, "the history visits most states");
    const hi = open.states[0], s0 = own.states["high-rising"][63], b0 = own.baseline[63];
    if (s0 && b0) assert.deepEqual(hi.fwd["63d"], { median_pct: six(s0.median), vs_all_pp: six(s0.median - b0.median), pct_up: six(s0.hitRate), t: six(s0.tStat) });
    assert.deepEqual(open.all_dates["21d"], own.baseline[21] ? { median_pct: six(own.baseline[21].median), pct_up: six(own.baseline[21].hitRate) } : null);
    assert.deepEqual(open.analyst_follow["126d"], own.deltaFollowCorr[126] ? { r: six(own.deltaFollowCorr[126].r), n: own.deltaFollowCorr[126].n } : null);
    assert.deepEqual(open.verdict.side, own.verdict.side === "NONE" ? "NO EDGE" : own.verdict.side);
    if (own.verdict.stats) assert.equal(open.verdict.n, own.verdict.stats.n);
    assert.deepEqual(open.today, own.today && { state: RB.RATINGS_STATE_LABELS[own.today.state].label, thesis: RB.RATINGS_STATE_LABELS[own.today.state].thesis, buy_pct: six(own.today.si), pctile: six(own.today.pctile), trend_pp: six(own.today.trend) });
    assert.equal(open.states.filter((x: any) => x.today).length, own.today ? 1 : 0);
    assert.equal(open.samples, undefined, "no samples unless asked");

    // The boxes it lets you change, the samples (the modal's CSV), and monthly bars with their own preset.
    const set = { hi_pctile: 80, lo_pctile: 20, trend: 21, deadband: 0.5, step: 10, horizon: 21 };
    const edited = await run({ ticker: "UP1", ...set, samples: 5 });
    const ownEdited = RB.ratingsBacktest(data, { ...RB.DEFAULT_RATINGS_BT, hiPctile: 80, loPctile: 20, trendLookback: 21, deadband: 0.5, stepDays: 10, primaryHorizon: 21 }, "daily")!;
    assert.deepEqual([edited.sampled, edited.verdict.horizon, edited.settings.trend, edited.settings.step], [ownEdited.sampled, "21d", "21d", "10d"]);
    assert.deepEqual(edited.states.map((x: any) => x.dates_in_state), ["high-rising", "high-falling", "low-rising", "low-falling", "mid"].map((st) => ownEdited.counts[st as "mid"]));
    assert.deepEqual(edited.samples.map((x: any) => [x.date, x.buy_pct, x.fwd["21d"]]), ownEdited.samples.slice(-5).map((x) => [x.date, six(x.si), six(x.fwd[21])]));
    assert.equal(edited.earlier_samples, ownEdited.samples.length - 5);
    const monthly = await run({ ticker: "UP1", bars: "monthly" });
    const ownMonthly = RB.ratingsBacktest(data, RB.MONTHLY_RATINGS_BT, "monthly");
    assert.deepEqual(monthly.settings.horizons, RB.MONTHLY_RATINGS_BT.horizons.map((h) => FS.barHorizon(h, "monthly")));
    assert.deepEqual(monthly.settings.horizons, ["1mo", "3mo", "6mo"]);
    if (ownMonthly) assert.equal(monthly.sampled, ownMonthly.sampled);
    else assert.equal(monthly.result, null);

    // Too short a history, and a name with no analyst counts: the modal's "Not enough" note.
    for (const t of ["SHORT", "FLAT"]) {
      const r = await run({ ticker: t });
      assert.deepEqual([r.result, r.note], [null, "Not enough shared ratings/price history for these parameters."], t);
    }
    // Refusals: not a workbook name, settings the modal doesn't take.
    await assert.rejects(run({}), /ticker: the workbook name/);
    await assert.rejects(run({ ticker: "ZZZ" }), /ZZZ is not a workbook name/);
    await assert.rejects(run({ ticker: "UP1", bars: "weekly" }), /bars is daily or monthly/);
    await assert.rejects(run({ ticker: "UP1", hi_pctile: 40 }), /hi_pctile is a number of at least 50/);
    await assert.rejects(run({ ticker: "UP1", trend: 2.5 }), /trend is a whole number of at least 1/);
    await assert.rejects(run({ ticker: "UP1", horizon: 50 }), /horizon is one of 21, 63, 126 \(daily bars\)/);
    await assert.rejects(run({ ticker: "UP1", bars: "monthly", horizon: 63 }), /horizon is one of 1, 3, 6 \(monthly bars\)/);
  } finally {
    g.__ratings = false; DS.clearTickerDataCache();
  }

  // The modal calls the modules its code moved into, and no longer writes it.
  const modal = fs.readFileSync("client/src/components/RatingsBacktestModal.tsx", "utf8");
  assert.match(modal, /from "@\/lib\/ratingsBacktest"/);
  assert.match(modal, /loadRatingsBacktestData\(ticker\)/);
  assert.match(modal, /return ratingsBacktest\(data, params, barMode\);/);
  assert.doesNotMatch(modal, /const RATINGS_STATE_LABELS|const DEFAULT_RATINGS_BT|const MONTHLY_RATINGS_BT|runSIVerdictBacktest|getMetricSeries/);
});

// ── Yield Correlation › Spread TA: the tab's own indicators (lib/spreadTechnicals) ──

test("research-spread-technicals: the curve spread's averages, Bollinger, MACD and RSI, by the tab's own code", async () => {
  const [SC, ST, { PAGE_RUNS }] = await Promise.all([import("@/lib/spreadTaChoices"), import("@/lib/spreadTechnicals"), import("../server/alerts/pageRuns")]);
  const run = PAGE_RUNS["research-spread-technicals"] as (s: any) => Promise<any>;
  const bp = (v: number | undefined) => (v == null ? null : +(v * 100).toPrecision(6));
  const pts = ((await (await fetch("/api/yc/spread-ta?spread=10y2y")).json()) as { data: { time: string; value: number }[] }).data;
  const own = ST.spreadIndicators(pts);
  const at = (line: { time: string; value: number }[], t: string) => line.find((x) => x.time === t)?.value;
  const t = pts.at(-1)!.time;

  // As the tab opens: 10y-2y, the newest reading of every line, no rows.
  const open = await run({});
  assert.deepEqual(open.settings, { spread: "10y2y", label: "10Y – 2Y (2s10s)", mas: ["sma_50"], bars: 0 });
  assert.deepEqual([open.points, open.from, open.to], [600, pts[0].time, t]);
  assert.deepEqual(open.newest, {
    date: t, spread_bps: bp(pts.at(-1)!.value), change_bps: +((pts.at(-1)!.value - pts.at(-2)!.value) * 100).toPrecision(6), rsi: +at(own.rsi, t)!.toPrecision(6),
    macd_bps: { line: bp(at(own.macd.macdLine, t)), signal: bp(at(own.macd.signalLine, t)), histogram: bp(at(own.macd.histogram, t)) },
    bollinger_bps: { upper: bp(at(own.bb.upper, t)), mid: bp(at(own.bb.basis, t)), lower: bp(at(own.bb.lower, t)) },
    mas_bps: Object.fromEntries(SC.SPREAD_MAS.map((d) => [d.key, bp(at(own.ma[d.key], t))])),
  });
  assert.equal(Object.keys(open.newest.mas_bps).length, 19, "every average the tab offers");
  assert.equal(open.rows, undefined);
  // The engine's numbers, not made up: a 10-day simple average is the mean of the last ten, and RSI is on 0-100.
  const sma10 = pts.slice(-10).reduce((x, p) => x + p.value, 0) / 10;
  assert.ok(Math.abs(open.newest.mas_bps.sma_10 - sma10 * 100) < 1e-6, `sma_10 ${open.newest.mas_bps.sma_10} vs ${sma10 * 100}`);
  assert.ok(open.newest.rsi > 0 && open.newest.rsi < 100);
  assert.ok(open.newest.bollinger_bps.upper > open.newest.bollinger_bps.mid && open.newest.bollinger_bps.mid > open.newest.bollinger_bps.lower);

  // Rows: the newest points, each with every pane's line and the averages asked; a line's warm-up is null.
  const r = await run({ spread: "10y5y", mas: ["ema_200", "tema_20", "ema_200"], bars: 650 });
  const p2 = ((await (await fetch("/api/yc/spread-ta?spread=10y5y")).json()) as { data: { time: string; value: number }[] }).data;
  const own2 = ST.spreadIndicators(p2);
  assert.deepEqual(r.settings, { spread: "10y5y", label: "10Y – 5Y (5s10s)", mas: ["ema_200", "tema_20"], bars: 650 });
  assert.equal(r.rows.length, 600, "no more than the spread has");
  assert.equal(r.earlier_points, undefined);
  const row = (i: number) => {
    const x = p2[i];
    return {
      date: x.time, spread_bps: bp(x.value), rsi: at(own2.rsi, x.time) == null ? null : +at(own2.rsi, x.time)!.toPrecision(6),
      macd_bps: bp(at(own2.macd.macdLine, x.time)), signal_bps: bp(at(own2.macd.signalLine, x.time)), histogram_bps: bp(at(own2.macd.histogram, x.time)),
      bb_upper_bps: bp(at(own2.bb.upper, x.time)), bb_mid_bps: bp(at(own2.bb.basis, x.time)), bb_lower_bps: bp(at(own2.bb.lower, x.time)),
      ema_200_bps: bp(at(own2.ma.ema_200, x.time)), tema_20_bps: bp(at(own2.ma.tema_20, x.time)),
    };
  };
  for (const i of [0, 13, 14, 33, 198, 199, 250, 599]) assert.deepEqual(r.rows[i], row(i), `row ${i}`);
  assert.deepEqual([r.rows[0].rsi, r.rows[0].ema_200_bps, r.rows[0].bb_mid_bps], [null, null, null], "the first point is every line's warm-up");
  assert.notEqual(r.rows[599].ema_200_bps, null);
  const few = await run({ bars: 5 });
  assert.deepEqual([few.rows.length, few.earlier_points, few.rows.at(-1).date, Object.keys(few.rows[0]).at(-1)], [5, 595, t, "sma_50_bps"]);

  // No spread yet, and the refusals.
  const none = await run({ spread: "5y2y" });
  assert.deepEqual([none.points, none.newest, /No spread yet/.test(none.note)], [0, undefined, true]);
  await assert.rejects(run({ spread: "30y10y" }), /spread is one of 10y2y, 5y2y, 10y5y/);
  await assert.rejects(run({ mas: ["sma_30"] }), /not sma_30/);
  await assert.rejects(run({ mas: "sma_50" }), /mas is a list/);
  await assert.rejects(run({ bars: 2.5 }), /bars is a whole number/);

  // The tab reads the same modules.
  const tab = fs.readFileSync("client/src/pages/yieldcorr/SpreadTA.tsx", "utf8");
  assert.match(tab, /from "@\/lib\/spreadTaChoices"/);
  assert.match(tab, /const ind = useMemo\(\(\) => spreadIndicators\(pts\), \[pts\]\);/);
  assert.match(tab, /useState\(SPREAD_TA_DEFAULTS\.spread\)/);
  assert.doesNotMatch(tab, /const SPREADS = |const LONG_PERIODS|const MA_FN|computeBollingerBands|@\/lib\/engine\/charts/);
});

// ── Short Interest › Backtest: the modal's own code (lib/siVerdictLoad, lib/siVerdict) ──

test("research-si-verdict: one name's short-interest states and what followed each, by the Short Interest backtest's own code", async () => {
  const [SV, SL, SB, FS, DS, { PAGE_RUNS }] = await Promise.all([
    import("@/lib/siVerdict"), import("@/lib/siVerdictLoad"), import("@/lib/siBacktest"), import("@/lib/forwardStatsColumns"), import("@/lib/dataService"), import("../server/alerts/pageRuns"),
  ]);
  const run = PAGE_RUNS["research-si-verdict"] as (s: any) => Promise<any>;
  const six = (v: number | null) => (v == null ? null : +v.toPrecision(6));
  const STATES = ["high-rising", "high-falling", "low-rising", "low-falling", "mid"] as const;
  // The names' records with their short interest: an earlier test's records (loaded without it) are dropped first.
  g.__si = true; DS.clearTickerDataCache();
  try {
    // As the modal opens: the workbook's short interest, daily bars and its preset.
    const open = await run({ ticker: "up1" });
    const data = await SL.loadSiVerdictData("UP1", "Short Interest%");
    const own = SV.siVerdictBacktest(data, SB.DEFAULT_SI_BT, "daily")!;
    assert.ok(own, "a result to compare");
    assert.deepEqual(open.settings, { source: "workbook", series: "Short Interest%", bars: "daily", pctile_window: "756d", hi_pctile: 70, lo_pctile: 30, trend: "21d", deadband_pp: 0.1, step: "5d", horizons: ["21d", "63d", "126d"], horizon: "63d", min_samples: 8 });
    assert.equal(open.ticker, "UP1");
    // The series as stored, without the days it has no value.
    const raw = SI_OF("UP1", series.UP1.length)["Short Interest%"], days = axis.slice(-series.UP1.length);
    assert.deepEqual(data.si.map((p) => [p.time, p.value]), days.flatMap((d, i) => (raw[i] == null ? [] : [[d, raw[i]]])));
    assert.equal(open.si_dates, data.si.length);
    // The run is the modal's numbers.
    assert.equal(open.sampled, own.sampled);
    assert.deepEqual(open.states.map((x: any) => [x.state, x.dates_in_state]), STATES.map((st) => [SB.SI_STATE_LABELS[st].label, own.counts[st]]));
    assert.deepEqual(open.states.map((x: any) => x.state), ["High & rising", "High & falling", "Low & rising", "Low & falling", "Mid / flat"]);
    assert.ok(open.states.filter((x: any) => x.dates_in_state > 0).length >= 4, "the history visits most states");
    for (const [i, st] of STATES.entries()) for (const h of SB.DEFAULT_SI_BT.horizons) {
      const x = own.states[st][h], b = own.baseline[h];
      assert.deepEqual(open.states[i].fwd[`${h}d`], x ? { median_pct: six(x.median), ...(b ? { vs_all_pp: six(x.median - b.median) } : {}), pct_up: six(x.hitRate), t: six(x.tStat) } : null, `${st} ${h}d`);
    }
    assert.deepEqual(open.all_dates["21d"], own.baseline[21] ? { median_pct: six(own.baseline[21].median), pct_up: six(own.baseline[21].hitRate) } : null);
    assert.deepEqual(open.si_follow["126d"], own.deltaFollowCorr[126] ? { r: six(own.deltaFollowCorr[126].r), n: own.deltaFollowCorr[126].n } : null);
    assert.deepEqual(open.verdict.side, own.verdict.side === "NONE" ? "NO EDGE" : own.verdict.side);
    if (own.verdict.stats) assert.equal(open.verdict.n, own.verdict.stats.n);
    assert.deepEqual(open.today, own.today && { state: SB.SI_STATE_LABELS[own.today.state].label, thesis: SB.SI_STATE_LABELS[own.today.state].thesis, si_pct: six(own.today.si), pctile: six(own.today.pctile), trend_pp: six(own.today.trend) });
    assert.equal(open.states.filter((x: any) => x.today).length, own.today ? 1 : 0);
    assert.equal(open.samples, undefined, "no samples unless asked");

    // FINRA's short interest (the page's source switch), the boxes it lets you change and the samples (the modal's CSV).
    const finra = await run({ ticker: "UP1", source: "finra", hi_pctile: 80, lo_pctile: 20, trend: 42, deadband: 0.3, step: 10, horizon: 21, samples: 5 });
    const fData = await SL.loadSiVerdictData("UP1", "Short Interest% (FINRA)");
    const ownF = SV.siVerdictBacktest(fData, { ...SB.DEFAULT_SI_BT, hiPctile: 80, loPctile: 20, trendLookback: 42, deadband: 0.3, stepDays: 10, primaryHorizon: 21 }, "daily");
    assert.deepEqual([finra.settings.source, finra.settings.series, finra.si_dates], ["finra", "Short Interest% (FINRA)", fData.si.length]);
    assert.deepEqual([fData.si.length, fData.si[0].time], [series.UP1.length - 30, days[30]], "FINRA's series, from its first report");
    assert.ok(ownF, "FINRA's history has a result");
    if (ownF) {
      assert.deepEqual([finra.sampled, finra.verdict.horizon, finra.settings.trend, finra.settings.step], [ownF.sampled, "21d", "42d", "10d"]);
      assert.deepEqual(finra.states.map((x: any) => x.dates_in_state), STATES.map((st) => ownF.counts[st]));
      assert.deepEqual(finra.samples.map((x: any) => [x.date, x.si_pct, x.fwd["21d"]]), ownF.samples.slice(-5).map((x) => [x.date, six(x.si), six(x.fwd[21])]));
      assert.equal(finra.earlier_samples, ownF.samples.length - 5);
    } else assert.equal(finra.result, null);
    // Monthly bars with their own preset.
    const monthly = await run({ ticker: "UP1", bars: "monthly" });
    const ownMonthly = SV.siVerdictBacktest(data, SV.MONTHLY_SI_BT, "monthly");
    assert.deepEqual(monthly.settings.horizons, ["1mo", "3mo", "6mo"]);
    assert.deepEqual(monthly.settings.horizons, SV.MONTHLY_SI_BT.horizons.map((h) => FS.barHorizon(h, "monthly")));
    assert.ok(ownMonthly, "the monthly bars have a result");
    if (ownMonthly) assert.deepEqual([monthly.sampled, monthly.states.map((x: any) => x.dates_in_state)], [ownMonthly.sampled, STATES.map((st) => ownMonthly.counts[st])]);
    else assert.equal(monthly.result, null);

    // Too short a history, and a name with no short interest: the modal's "Not enough" note.
    for (const t of ["SHORT", "FLAT"]) {
      const r = await run({ ticker: t });
      assert.deepEqual([r.result, r.note], [null, "Not enough shared SI/price history for these parameters."], t);
    }
    // Refusals: not a workbook name, settings the modal doesn't take.
    await assert.rejects(run({}), /ticker: the workbook name/);
    await assert.rejects(run({ ticker: "ZZZ" }), /ZZZ is not a workbook name/);
    await assert.rejects(run({ ticker: "UP1", source: "ortex" }), /source is workbook or finra/);
    await assert.rejects(run({ ticker: "UP1", bars: "weekly" }), /bars is daily or monthly/);
    await assert.rejects(run({ ticker: "UP1", lo_pctile: 0 }), /lo_pctile is a number of at least 1/);
    await assert.rejects(run({ ticker: "UP1", step: 0 }), /step is a whole number of at least 1/);
    await assert.rejects(run({ ticker: "UP1", horizon: 50 }), /horizon is one of 21, 63, 126 \(daily bars\)/);
    await assert.rejects(run({ ticker: "UP1", bars: "monthly", horizon: 63 }), /horizon is one of 1, 3, 6 \(monthly bars\)/);
  } finally {
    g.__si = false; DS.clearTickerDataCache();
  }

  // The modal calls the modules its code moved into, and no longer writes it.
  const modal = fs.readFileSync("client/src/components/SIBacktestModal.tsx", "utf8");
  assert.match(modal, /from "@\/lib\/siVerdict"/);
  assert.match(modal, /loadSiVerdictData\(ticker, metric\)/);
  assert.match(modal, /return siVerdictBacktest\(data, params, barMode\);/);
  assert.doesNotMatch(modal, /const MONTHLY_SI_BT|runSIVerdictBacktest|getMetricSeries|downsampleSeries/);
});

test("research-wall-tiles: a wall's names as the Walls page reads them (lib/walls useWallTickers' pieces), and what its group can be", async () => {
  const run = async (spec: unknown) => (await import("../server/alerts/research")).RESEARCH["research-wall-tiles"](spec as any) as Promise<any>;
  const [W, WD, DS, CO, GU] = await Promise.all([import("@/lib/walls"), import("@/lib/wallDefs"), import("@/lib/dataService"), import("@/lib/classOverrideApply"), import("@/lib/globalUniverse")]);
  const scope = (source: "global" | "workbook", filters: Record<string, string[]>, more: Record<string, unknown> = {}) => ({ source, filters, nations: [], exchanges: [], limit: null, ...more });
  const wallOf = (sc: unknown) => WD.wallFromTickers("G", [], { metric: "close", source: { kind: "class", scope: sc as never } }, 0, "w1");
  hiddenWb = ["FLAT"];
  try {
    const g = wallOf(scope("global", { sector: ["REIT"] }));
    const r = await run({ wall: g, levels: ["sector", "subsector", "subindustry"], geo: true });
    // The hook's pieces as it holds them: the workbook with the reclassifications, the Global rows still listed, the
    // names hidden on the workbook and the Global Universe.
    const raw = (await DS.getTickersRaw()) as any[];
    const recs = (await GU.loadGlobalRecords()).filter((x) => !GU.isDelistedGlobal(x));
    const page = W.resolveWallTickers(g, [], CO.applyClassOverrides(raw, {}) as any, new Set(["FLAT"]), CO.effectiveGlobalRows(recs as any[], raw, {}) as any);
    assert.deepEqual(r.tickers, page);
    assert.deepEqual(r.tickers, ["OFF1", "OFF3", "UP1", "UP2", "MID", "DN1", "DN2", "SHORT"], "the Global rows first, then the workbook's; OFF2 no longer listed, FLAT hidden");
    assert.deepEqual(r.priceOnly, ["OFF1", "OFF3"], "off the workbook: prices only");
    assert.deepEqual(r.levels.map((l: { key: string }) => l.key), ["economy", "sector", "subsector", "industryGroup", "industry", "subindustry"]);
    assert.deepEqual(r.values, { sector: ["REIT"], subsector: ["Alone", "Office", "Retail"], subindustry: ["Office"] }, "what the pool holds at each level asked");
    assert.deepEqual([r.nations, r.exchanges], [[], []]);
    // A workbook group reads the workbook alone, and asked no geography it answers none.
    const w = await run({ wall: wallOf(scope("workbook", { subsector: ["Office"] })), levels: ["subsector"] });
    assert.deepEqual([w.tickers, w.priceOnly, "nations" in w], [["UP1", "MID", "DN1", "SHORT"], [], false]);
    assert.deepEqual((await run({ wall: wallOf(scope("workbook", { subsector: ["Alone"] })) })).tickers, [], "a hidden name stays off");
    assert.deepEqual((await run({ wall: wallOf(scope("global", {}, { manual: ["OFF1", "ZZZ"] })) })).tickers, ["OFF1", "ZZZ"], "typed names alone are the group");
    assert.deepEqual((await run({ wall: wallOf(scope("global", {})) })).tickers, [], "a blank group has no names");
    const list = await run({ wall: WD.wallFromTickers("L", ["up1", "DN1"], {}, 0, "w2") });
    assert.deepEqual([list.tickers, "levels" in list], [["UP1", "DN1"], false], "a list wall's names as listed");
    // A group pairs wall, as its group editor reads it (pages/Walls WallGroupEditor): useGroupScope's pool on the page's
    // getTickers and the Global rows still listed (no names hidden: the editor has none), from blank, then the legs.
    const GS = await import("@/lib/groupScope"), CF = await import("@/lib/classFilterCore"), SR = await import("@/lib/scopeResolve");
    const pairsOf = (sc: unknown) => WD.wallFromTickers("P", [], { metric: "close", source: { kind: "pairs", legs: [], scope: sc as never } }, 0, "w3");
    const sc = scope("global", { sector: ["REIT"] });
    const p = await run({ wall: pairsOf(sc), levels: ["sector"], geo: true });
    const pool = GS.mergeScopePool("global", (await DS.getTickers()) as any[], recs as any[]);
    const members = GS.applyScope(pool, { filters: CF.deserializeClassFilters(sc.filters) as any, nations: new Set(), exchanges: new Set(), manual: new Set(), limit: null, start: "blank" });
    const byHand = [...members].sort((a, b) => (Number(b.marketCapMM) || 0) - (Number(a.marketCapMM) || 0)).map((r) => (SR.scopeSymbolOf(r) ?? "").toUpperCase());
    assert.deepEqual(p.legs, byHand, "the editor's legs");
    assert.deepEqual([p.legs, p.total, p.priceOnly], [["OFF1", "OFF3", "UP1", "UP2", "MID", "DN1", "DN2", "FLAT", "SHORT"], 9, ["OFF1", "OFF3"]],
      "FLAT, hidden on the workbook, is a leg: the group editor reads no hidden names");
    assert.deepEqual([p.tickers.length, p.tickers.slice(0, 2), p.values], [36, ["OFF1/OFF3", "OFF1/UP1"], { sector: ["REIT"] }], "every unordered A/B pair of the legs");
    const wp = await run({ wall: pairsOf(scope("workbook", { subsector: ["Office"] }, { nations: ["United States"] })), levels: ["subsector"], geo: true });
    assert.deepEqual([wp.legs, wp.nations], [[], []], "a workbook group's countries come from the Global rows joined to it (none here)");
  } finally { hiddenWb = []; }
});

test("research-wall-order: a wall's tiles in the Walls page's order (lib/walls useWallTickers), which its Arrange grid lays on pages", async () => {
  const run = async (spec: unknown) => (await import("../server/alerts/research")).RESEARCH["research-wall-order"](spec as any) as Promise<any>;
  const [W, WD, WC, DS, CO] = await Promise.all([import("@/lib/walls"), import("@/lib/wallDefs"), import("@/lib/wallCardEdits"), import("@/lib/dataService"), import("@/lib/classOverrideApply")]);
  const wallOf = (source: unknown, sort?: string) => {
    const w = WD.wallFromTickers("A", [], { metric: "P/FFO FY2", source: source as never }, 0, "w1");
    return sort ? WC.wallSorted(w, sort) : w;
  };
  hiddenWb = ["FLAT"];
  try {
    const raw = (await DS.getTickersRaw()) as any[];
    const metas = CO.applyClassOverrides(raw, {}) as any;
    const saved = [{ id: "b-scratch", name: "Scratch", tickers: ["UP1", "MID", "DN1"] }] as any;
    const latest = new Map<string, number | null>([["UP1", 1], ["MID", 3], ["DN1", null], ["UP2", 2]]);
    // The hook's steps by hand: resolve with the page's baskets and hidden names, then order (a metric sort on the
    // latest values).
    const byHand = (w: any, map?: Map<string, number | null>) => W.orderedWallTickers(w, W.resolveWallTickers(w, saved, metas, new Set(["FLAT"]), []), saved, map);
    const list = wallOf({ kind: "list", tickers: ["mid", "UP1", "DN1", "UP2"] }, "ticker");
    assert.deepEqual((await run({ wall: list })).tickers, byHand(list));
    assert.deepEqual((await run({ wall: list })).tickers, ["DN1", "MID", "UP1", "UP2"]);
    const asListed = wallOf({ kind: "list", tickers: ["mid", "UP1", "DN1", "UP2"] });
    assert.deepEqual((await run({ wall: asListed })).tickers, ["MID", "UP1", "DN1", "UP2"], "the source's own order");
    // A basket's wall, sorted by the metric: the highest first, a name without a value last.
    const basket = wallOf({ kind: "basket", id: "b-scratch" }, "metric:desc");
    assert.deepEqual((await run({ wall: basket })).tickers, byHand(basket, latest));
    assert.deepEqual((await run({ wall: basket })).tickers, ["MID", "UP1", "DN1"]);
    // A basket's pairs, sorted by the metric: a pair's from its legs'.
    const pairs = wallOf({ kind: "pairs", legs: [], basketId: "b-scratch" }, "metric:asc");
    const pr = (await run({ wall: pairs })).tickers;
    assert.deepEqual(pr, byHand(pairs, latest));
    assert.deepEqual([...pr].sort(), ["MID/DN1", "UP1/DN1", "UP1/MID"].sort());
    // Hand-picked pairs sorted by the metric: each pair by A's value ÷ B's (1/3, 1/2, 3/2), the highest first.
    const picked = wallOf({ kind: "pairs", legs: ["UP1", "MID", "UP2"] }, "metric:desc");
    assert.deepEqual((await run({ wall: picked })).tickers, byHand(picked, latest));
    assert.deepEqual((await run({ wall: picked })).tickers, ["MID/UP2", "UP1/UP2", "UP1/MID"]);
    // The workbook's names on a universe wall: those that hold the series, the hidden one left out.
    const uni = wallOf({ kind: "universe" });
    const u = (await run({ wall: uni })).tickers;
    assert.deepEqual(u, byHand(uni));
    assert.equal(u.includes("FLAT"), false);
    // The grid's pages from the order (WallCard): wallPageCount and wallPageTickers on the same tiles.
    assert.deepEqual(WC.wallPageCount({ ...list, layout: "2x1" } as any, ["DN1", "MID", "UP1", "UP2"]), 2);
  } finally { hiddenWb = []; }
});

test("research-wall-scan: a wall's scan panel by its own code (the page's names, each series, the tiles' detectors, the list), and its nightly screen", async () => {
  const PR = (await import("../server/alerts/pageRuns")).PAGE_RUNS["research-wall-scan"] as typeof run;
  const SS = (await import("../server/alerts/pageScreenSpecs")).SCREEN_SPECS["research-screen-wall-scan"] as typeof run;
  const [WD, WS, WC, WR, R, WDa] = await Promise.all([import("@/lib/wallDefs"), import("@/lib/wallScan"), import("@/lib/wallScanChoices"), import("@/lib/wallScanRun"), import("../server/alerts/research"), import("@/lib/wallData")]);
  writes.length = 0;
  const wall = WD.wallFromTickers("A", [], { metric: "P/FFO FY2", source: { kind: "list", tickers: ["UP1", "DN1", "MID", "UP2", "DN2"] } as never }, 0, "w1");
  const opts = { ...WS.DEFAULT_WALL_SCAN, recentBars: 120, historyBars: 0 };
  const out = await PR({ wall, opts: { recentBars: 120, historyBars: 0 }, seriesMode: "close", kinds: null, dir: "all" });
  const { tickers } = await R.wallTickersFor(wall as never);
  // The panel's steps by hand: each name's close, the detectors, strongest first.
  const hand: import("@/lib/wallScan").WallScanHit[] = [];
  for (const t of tickers) for (const h of WS.scanSeries(t, await WDa.loadWallSeries(t, "close"), opts)) hand.push({ ...h, metric: "close" });
  WR.sortWallScanHits(hand);
  assert.deepEqual([out.names, out.series_read, out.found, out.opts], [tickers.length, tickers.length, hand.length, opts]);
  assert.ok(hand.length > 0, "the fixture's walks have setups to list");
  const shown = WC.wallScanShown(hand, WC.WALL_SCAN_KINDS_ON, "all");
  assert.deepEqual(out.hits.map((h: any) => [h.ticker, h.label, h.date, h.score, h.on]), shown.map((h) => [h.ticker, h.label, h.date, h.score, "close"]));
  assert.deepEqual(out.hits.map((h: any) => h.kind), shown.map((h) => WC.WALL_SCAN_KIND_LABEL[h.kind]));
  // The kinds ticked and one side: the panel's own filter.
  const kinds = Object.fromEntries(Object.keys(WC.WALL_SCAN_KINDS_ON).map((k) => [k, k.endsWith("intact")])) as Record<import("@/lib/wallScan").WallScanKind, boolean>;
  const bear = await PR({ wall, opts: { recentBars: 120, historyBars: 0 }, seriesMode: "close", kinds, dir: "bear" });
  assert.deepEqual(bear.hits.map((h: any) => [h.ticker, h.label]), WC.wallScanShown(hand, kinds, "bear").map((h) => [h.ticker, h.label]));
  assert.ok(bear.hits.every((h: any) => h.side === "bearish"));
  await assert.rejects(PR({ wall, opts: { patterns: false, trendlines: false }, seriesMode: "close", kinds: null, dir: "all" }), /turn on patterns or trendlines/);
  // The nightly screen: the panel's opening options under those asked, its spec, name and the wall's address.
  const s = await SS({ wallId: "w 1", wallName: "Office", opts: { recentBars: 30 }, seriesMode: "tile", kinds: null, dir: "bear" });
  const page = WC.wallScanScreenSpec("w 1", { ...WS.DEFAULT_WALL_SCAN, recentBars: 30 }, "tile", WC.WALL_SCAN_KINDS_ON, "bear");
  assert.ok("spec" in page);
  assert.deepEqual([s.spec, s.summary, s.name, s.route, s.config], [page.spec, page.summary, "Office · wall scan", "/wall/w%201/1", null]);
  assert.deepEqual(Object.keys(s.spec), ["wallId", "opts", "seriesMode", "kinds", "dir"], "the panel's spec keys");
  assert.deepEqual(await SS({ wallId: "w1", wallName: "A", opts: { patterns: false, trendlines: false, levels: false }, seriesMode: "tile", kinds: null, dir: "all" }), { refused: "Turn on patterns, trendlines or S/R levels first." });
  assert.deepEqual(writes, [], "a read");
  const src = fs.readFileSync("client/src/components/wall/WallScanPanel.tsx", "utf8");
  for (const x of ["getSpec={() => wallScanScreenSpec(p.wall.id, opts, seriesMode, kinds, dir)}", "route={wallScanRoute(p.wall.id)}", "defaultName={wallScanScreenName(p.wall.name)}",
    "const { items, metricOf } = await wallScanItems(p.wall, batch, seriesMode, pairOpt);", "p.onHits(sortWallScanHits(out));", "useMemo(() => wallScanShown(p.hits, kinds, dir), [p.hits, kinds, dir])",
    "useState<Record<WallScanKind, boolean>>(WALL_SCAN_KINDS_ON)", "{WALL_SCAN_HISTORY.map((h) =>", 'num("recentBars", e.target.value, ...WALL_SCAN_BOUNDS.recentBars)']) assert.ok(src.includes(x), x);
  assert.ok(!/const KIND_LABEL|<option value=\{252\}>/.test(src), "one copy: lib/wallScanChoices");
});

test("research-daily-group: a Daily Ranks group's members by the nightly job's own resolver (lib/dailyGroup), and what a built group can be", async () => {
  const run = async (spec: unknown) => (await import("../server/alerts/research")).RESEARCH["research-daily-group"](spec as any) as Promise<any>;
  const DG = await import("@/lib/dailyGroup");
  const built = (source: "global" | "workbook", filters: Record<string, string[]>, more: Record<string, unknown> = {}) => ({ kind: "filter", source, filters, nations: [], exchanges: [], manual: [], limit: null, ...more });
  hiddenWb = ["FLAT"];
  try {
    const g = built("global", { sector: ["REIT"] });
    const r = await run({ group: g, levels: ["sector", "subsector", "subindustry"], geo: true });
    assert.deepEqual(r.members, await DG.resolveDailyGroup(g as never, true), "the nightly job's own members");
    assert.deepEqual(r.members.map((m: any) => [m.t, m.inWorkbook]), [["OFF1", false], ["OFF3", false], ["UP1", true], ["UP2", true], ["MID", true], ["DN1", true], ["DN2", true], ["SHORT", true]],
      "the Global rows first, then the workbook's; OFF2 no longer listed, FLAT hidden");
    assert.deepEqual(r.levels.map((l: { key: string }) => l.key), ["economy", "sector", "subsector", "industryGroup", "industry", "subindustry"]);
    assert.deepEqual(r.values, { sector: ["REIT"], subsector: ["Office", "Retail"], subindustry: ["Office"] }, "what the pool holds at each level asked (the hidden name's level is not in it)");
    assert.deepEqual([r.nations, r.exchanges], [[], []]);
    const w = await run({ group: { kind: "workbook" } });
    assert.deepEqual([w.members.map((m: { t: string }) => m.t), "levels" in w], [["UP1", "UP2", "MID", "DN1", "DN2", "SHORT"], false], "the whole workbook, less the hidden name; no pool for a group that isn't built");
    const ws = await run({ group: built("workbook", { subsector: ["Office"] }), levels: ["subsector"] });
    assert.deepEqual([ws.members.map((m: { t: string }) => m.t), "nations" in ws, ws.values], [["UP1", "MID", "DN1", "SHORT"], false, { subsector: ["Office", "Retail"] }], "a workbook group reads the workbook alone");
    assert.deepEqual((await run({ group: built("global", {}, { manual: ["OFF1", "ZZZ"] }) })).members.map((m: any) => [m.t, m.inWorkbook]), [["OFF1", false], ["ZZZ", false]], "typed names alone are the group");
    assert.deepEqual((await run({ group: built("workbook", { sector: ["REIT"] }, { limit: 2 }) })).members.map((m: { t: string }) => m.t), ["UP1", "UP2"], "Top N");
  } finally { hiddenWb = []; }
});

test("global_universe: Universe › Global's rows with their report columns, its filters, sort and group headers, by the page's own code", async () => {
  const run = (spec: unknown) => pageRun("research-global-universe", spec);
  const [MC, FP] = await Promise.all([import("@/lib/metricCatalog"), import("@/lib/fundamentalPeriods")]);
  try {
    // As the page opens: the alert database's listings (OFF2 dropped there), the largest first (no sizes: as listed).
    const all = await run({});
    assert.deepEqual([all.listed, all.hidden, all.matched, all.rows.map((r: any) => r.ticker)], [2, 0, 2, ["OFF1 GR", "OFF3"]]);
    assert.deepEqual(all.settings.sort, { key: "marketCapMM", dir: "desc" });
    const [o1, o3] = all.rows;
    assert.deepEqual([o1.next_earnings, o1.earn_days, o1.earn_time, o1.earn_status], [dayFrom(9), 9, "bmo", "Confirmed"], "by the internal ticker FMP's symbol was matched to");
    assert.deepEqual([o3.next_earnings, o3.earn_days, o3.earn_status], [null, null, null], "a calendar date already past is no next report");
    assert.deepEqual([o3.reported_date, o1.reported_date, o1.reported], [dayFrom(-3), null, null]);
    assert.ok(all.levels.includes("subindustry") && all.levels.includes("sector"));
    assert.equal(all.reported_in_window, undefined, "the Reported filter is off");

    // The level filters (any value within a level, every level), the search, the pasted tickers added back.
    assert.deepEqual((await run({ filters: { subindustry: ["Office"] } })).rows.map((r: any) => r.ticker), ["OFF1 GR", "OFF3"]);
    assert.deepEqual((await run({ filters: { industry: ["Office REITs"] } })).rows.map((r: any) => r.ticker), ["OFF1 GR"]);
    assert.deepEqual((await run({ filters: { industry: ["Office REITs"], sector: ["Retail"] } })).matched, 0);
    assert.deepEqual((await run({ search: "off3" })).rows.map((r: any) => r.ticker), ["OFF3"]);
    assert.deepEqual((await run({ filters: { industry: ["Office REITs"] }, tickers: ["off3"] })).rows.map((r: any) => r.ticker), ["OFF1 GR", "OFF3"]);
    // "Reported in the last": OFF3 three days ago; 0 = any report on record.
    for (const d of [7, 0]) {
      const r = await run({ reportedWithinDays: d });
      assert.deepEqual([r.matched, r.reported_in_window, r.rows.map((x: any) => x.ticker)], [1, 1, ["OFF3"]], String(d));
    }
    // The sort: a column picked starts A→Z; Reported by its day, blanks last either way.
    assert.deepEqual((await run({ sort: "ticker" })).rows.map((r: any) => r.ticker), ["OFF1 GR", "OFF3"]);
    assert.deepEqual((await run({ sort: "ticker", dir: "desc" })).rows.map((r: any) => r.ticker), ["OFF3", "OFF1 GR"]);
    for (const dir of ["asc", "desc"]) assert.deepEqual((await run({ sort: "reported", dir })).rows.map((r: any) => r.ticker), ["OFF3", "OFF1 GR"], dir);
    // Group by: one level's headers, blanks ("—") last; nested from the top level down.
    const flat = await run({ groupBy: "industry", nested: false });
    assert.deepEqual(flat.groups.map((x: any) => [x.depth, x.values, x.count]), [[0, ["Office REITs"], 1], [0, ["—"], 1]]);
    assert.deepEqual(flat.groups[0].marketCapMM, { total: 0, known: 0 });
    const deep = await run({ groupBy: "subindustry" });
    assert.ok(deep.groups.length >= 2 && deep.groups.every((x: any) => x.count >= 1));
    assert.equal(deep.groups.filter((x: any) => x.depth === 0).reduce((n: number, x: any) => n + x.count, 0), 2);
    // limit
    const one = await run({ limit: 1 });
    assert.deepEqual([one.rows.length, one.more_rows], [1, 1]);
    // Refusals.
    await assert.rejects(run({ filters: { nation: ["DE"] } }), /filters' levels are economy, sector/);
    await assert.rejects(run({ filters: { sector: "REIT" } }), /filters.sector is a list of values/);
    await assert.rejects(run({ sort: "nope" }), /sort is one of economy/);
    await assert.rejects(run({ sort: "ticker", dir: "up" }), /dir is asc or desc/);
    await assert.rejects(run({ reportedWithinDays: 5 }), /reported_within_days is one of 7, 14, 30, 90, 0/);
    await assert.rejects(run({ groupBy: "nation" }), /group_by is none or one of economy/);
    await assert.rejects(run({ limit: -1 }), /limit is a whole number/);
  } finally {
    MC.clearMetricCatalog(); FP.clearFundamentalPeriodCache();
  }

  // The page calls the modules its code moved into, and no longer writes it.
  const pageSrc = fs.readFileSync("client/src/pages/GlobalUniverseExplorer.tsx", "utf8");
  assert.match(pageSrc, /from "@\/lib\/globalUniverseRows"/);
  assert.match(pageSrc, /withReportCols\(records as any\[\], earnings\.statusFor, fundPeriods, lastRep, wbIndex\)/);
  assert.match(pageSrc, /sortGlobalRows\(filteredRows, sort\)/);
  assert.doesNotMatch(pageSrc, /function compareValues|DateTimeFormat|computeClassTaxonomy|\[7, 14, 30, 90, 0\]/);
  assert.match(fs.readFileSync("client/src/lib/earningsNow.tsx", "utf8"), /useMemo\(\(\) => earningsIndex\(rows\), \[rows\]\)/);
  assert.match(fs.readFileSync("client/src/lib/useClassGroupBy.ts", "utf8"), /classGroupLevels\(groupBy, groupNested, tax\)/);
});
