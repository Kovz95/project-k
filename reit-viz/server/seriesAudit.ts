// Series health audit — docs/series-availability-plan.md, Phase 4, server side.
// Computed from the ticker files and cached on the data signature (routes.ts
// GET /api/series-audit), so it re-runs automatically after every upload that
// changes data. The previous result is kept in data/audit/series-audit.json so the
// report can say what became stale with THIS upload.
import fs from "fs";
import path from "path";
import { derivedSeriesSources, DERIVED_SERIES_NAMES, maxStaleLag } from "@shared/derivedMetrics";
import { classifyPriceSeries, looksPriceBasedButUnclassified } from "@shared/valuationRules";
import { yieldToLoop } from "./dataWriteLock";
import macroEvents from "./macro-events.json";

/** Mirror of dataService SI_DELTA_DEFS / GUIDANCE_ISSUE_DEFS / FY1 ratio sources. */
const CLIENT_DERIVED: Record<string, string[]> = {
  "SI Δ Last Report": ["Short Interest%"], "SI Δ 1W": ["Short Interest%"], "SI Δ 1M": ["Short Interest%"],
  "SI Δ 3M": ["Short Interest%"], "SI Δ 6M": ["Short Interest%"],
  ...Object.fromEntries(["FFO", "AFFO", "EPS"].map((f) => [
    `${f} Guidance @Issue vs Cons%`, [`${f} (guidance FY1)`, `Guidance vs consensus - ${f}`],
  ])),
  // Sales / EBITDA: FY1 guidance ÷ FY1 consensus (the stored vs-consensus rows are next-quarter)
  "EBITDA Guidance @Issue vs Cons%": ["EBITDA (guidance FY1)", "EBITDA FY1"],
  "Sales Guidance @Issue vs Cons%": ["Sales (guidance FY1)", "Sales FY1"],
};

export interface SeriesAudit {
  generatedAt: string;
  lastDate: string;
  tickers: number;
  staleTickers: { ticker: string; lastDate: string }[];
  /** metric → tickers whose series stopped well before their own last close */
  staleSeries: Record<string, { ticker: string; lastDate: string }[]>;
  /** EV series while prices run past the workbook: held at its last day on purpose, so a name
   *  whose EV reaches that day isn't stale. Null when prices end with the workbook. */
  heldEv: { asOf: string; metrics: string[] } | null;
  /** derived picker metrics no loaded ticker can compute */
  derivedMissing: { metric: string; sources: string[] }[];
  /** Stored names that look price-based but match no rule in shared/valuationRules.ts:
   *  the price extension carries them flat (docs/live-valuation-plan.md §4.1). */
  unclassifiedPriceLike: { metric: string; tickers: number }[];
  /** Macro event calendar (server/macro-events.json, hand-maintained from
   *  official schedules): last scheduled date per type; needsUpdate when the
   *  schedule runs out within 30 days — extend scripts/generate-macro-events.py. */
  macroCalendar: { type: string; lastScheduled: string; needsUpdate: boolean }[];
  /** vs the previous audit (previous data version) */
  newSinceLast: {
    staleTickers: string[];
    staleSeries: { ticker: string; metric: string; lastDate: string }[];
  } | null;
  previousGeneratedAt: string | null;
}

function lastIndex(encoded: (number | string | null)[]): number {
  let idx = 0, last = -1;
  for (const item of encoded) {
    if (typeof item === "string" && item.startsWith("~")) idx += parseInt(item.slice(1));
    else { if (typeof item === "number" && Number.isFinite(item)) last = idx; idx++; }
  }
  return last;
}

export async function computeSeriesAudit(dataDir: string): Promise<SeriesAudit> {
  const read = (p: string) => JSON.parse(fs.readFileSync(p, "utf-8"));
  // A data mode with no upload yet: no tickers / dates (the macro calendar is still checked).
  const readOr = <T,>(p: string, empty: T): T => (fs.existsSync(p) ? read(p) : empty);
  const metas: { ticker: string; metrics?: string[] }[] = readOr(path.join(dataDir, "tickers.json"), []);
  const dates: string[] = readOr(path.join(dataDir, "dates.json"), []);
  const globalLast = dates.length - 1;

  // The daily price update adds no EV (server/priceExtension.ts): measure EV to the workbook's last day.
  const ext = readOr<{ state?: string; workbookLen?: number; workbookLastDate?: string }>(path.join(dataDir, "price-extension.json"), {});
  const wbEnd = ext.state === "extended" && ext.workbookLen ? ext.workbookLen - 1 : null;
  const heldEv = new Set<string>();

  const staleTickers: SeriesAudit["staleTickers"] = [];
  const staleSeries: SeriesAudit["staleSeries"] = {};
  for (const t of metas) {
    await yieldToLoop();
    const file = path.join(dataDir, "tickers", `${t.ticker}.json`);
    if (!fs.existsSync(file)) continue;
    let raw: Record<string, (number | string | null)[]>;
    try { raw = read(file); } catch { continue; }
    const closeIdx = raw.close ? lastIndex(raw.close) : -1;
    if (closeIdx < 0) continue;
    if (globalLast - closeIdx > 5) staleTickers.push({ ticker: t.ticker, lastDate: dates[closeIdx] ?? "?" });
    for (const [m, enc] of Object.entries(raw)) {
      if (!Array.isArray(enc) || m.startsWith("__")) continue; // "__…" = companion series, not a metric
      const li = lastIndex(enc);
      if (li < 0) continue;
      const held = wbEnd != null && classifyPriceSeries(m) === "held-ev";
      if (held) heldEv.add(m);
      if ((held ? Math.min(closeIdx, wbEnd!) : closeIdx) - li <= maxStaleLag(m)) continue;
      (staleSeries[m] ??= []).push({ ticker: t.ticker, lastDate: dates[li] ?? "?" });
    }
  }

  const sets = metas.map((t) => new Set(t.metrics ?? []));
  const derivedMissing: SeriesAudit["derivedMissing"] = [];
  for (const m of [...DERIVED_SERIES_NAMES, ...Object.keys(CLIENT_DERIVED)]) {
    const src = CLIENT_DERIVED[m] ?? derivedSeriesSources(m);
    if (!src || sets.some((s) => s.has(m))) continue;
    if (!sets.some((s) => src.every((x) => s.has(x)))) derivedMissing.push({ metric: m, sources: src });
  }

  const nameCount = new Map<string, number>();
  for (const t of metas) for (const m of t.metrics ?? []) nameCount.set(m, (nameCount.get(m) ?? 0) + 1);
  const unclassifiedPriceLike = [...nameCount].filter(([m]) => looksPriceBasedButUnclassified(m))
    .map(([metric, tickers]) => ({ metric, tickers })).sort((a, b) => a.metric.localeCompare(b.metric));

  // Diff vs the previous data version's audit. Stored in a SUBFOLDER: the
  // data signature (routes.ts tickerDataSignature) watches top-level files,
  // so writing it there would invalidate its own cache on every read.
  const storeDir = path.join(dataDir, "audit");
  const store = path.join(storeDir, "series-audit.json");
  try { fs.mkdirSync(storeDir, { recursive: true }); } catch { /* exists / read-only */ }
  let prev: SeriesAudit | null = null;
  try { prev = read(store); } catch { /* first run */ }
  const sameData = prev && prev.lastDate === dates[globalLast] && prev.tickers === metas.length
    && JSON.stringify(prev.staleTickers) === JSON.stringify(staleTickers)
    && JSON.stringify(prev.staleSeries) === JSON.stringify(staleSeries);
  const base = sameData ? null : prev; // unchanged data → keep the earlier diff
  let newSinceLast: SeriesAudit["newSinceLast"] = sameData ? prev!.newSinceLast : null;
  if (base) {
    const prevT = new Set(base.staleTickers.map((x) => x.ticker));
    const prevS = new Set(Object.entries(base.staleSeries).flatMap(([m, l]) => l.map((x) => `${x.ticker}|${m}`)));
    newSinceLast = {
      staleTickers: staleTickers.map((x) => x.ticker).filter((t) => !prevT.has(t)),
      staleSeries: Object.entries(staleSeries).flatMap(([m, l]) =>
        l.filter((x) => !prevS.has(`${x.ticker}|${m}`)).map((x) => ({ ticker: x.ticker, metric: m, lastDate: x.lastDate }))),
    };
  }

  const soon = new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10);
  const macroCalendar = Object.entries(macroEvents as Record<string, string[]>).map(([type, ds]) => {
    const lastScheduled = [...ds].sort().pop() ?? "";
    return { type, lastScheduled, needsUpdate: lastScheduled < soon };
  });

  const audit: SeriesAudit = {
    generatedAt: new Date().toISOString(),
    lastDate: dates[globalLast] ?? "",
    tickers: metas.length,
    staleTickers,
    staleSeries,
    heldEv: wbEnd != null && heldEv.size ? { asOf: ext.workbookLastDate ?? dates[wbEnd] ?? "", metrics: [...heldEv].sort() } : null,
    derivedMissing,
    unclassifiedPriceLike,
    macroCalendar,
    newSinceLast,
    previousGeneratedAt: sameData ? prev!.previousGeneratedAt : prev?.generatedAt ?? null,
  };
  try { fs.writeFileSync(store, JSON.stringify(audit)); } catch { /* read-only data dir */ }
  return audit;
}
