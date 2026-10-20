/**
 * Period labels for plotted fundamentals (docs/fundamentals-parser-plan.md,
 * Phase 4): a print of "<row> (Q)" sits on its report date; the Charts readout
 * wants "2Q25 · ends 2025-06-30 · reported 2025-07-30" next to the value.
 *
 * The companion series "__fiscal_period_end (Q|FY)" (one slim request) gives
 * the calendar period end at each print's date; the period table
 * (GET /api/fundamentals/:ticker) gives the fiscal label and report date for
 * that end. Both are cached per ticker.
 */
import { API_BASE } from "@/lib/queryClient";
import { getDates, getTickerSlim } from "@/lib/dataService";
import { getMetricCatalogSync, loadMetricCatalog } from "@/lib/metricCatalog";
import { companionSeriesName, type Cadence } from "@shared/fundamentalTransforms";

type PeriodText = Map<string, string>; // time (YYYY-MM-DD) → label text
const cache = new Map<string, Promise<Record<Cadence, PeriodText>>>();

// Tickers with a period table in this mode (GET /api/fundamentals/status
// → fiscalYearEnds keys), so pages never request a table that cannot exist
// (an empty catalog means no table at all: no request).
let tickersWithTables: Promise<Set<string>> | null = null;
export function fundamentalTickers(): Promise<Set<string>> {
  if (!tickersWithTables) {
    tickersWithTables = (async () => {
      const cat = getMetricCatalogSync() ?? (await loadMetricCatalog().catch(() => null));
      if (!cat || !Object.keys(cat.metrics).length) return new Set<string>();
      try {
        const r = await fetch(`${API_BASE || ""}/api/fundamentals/status`);
        const text = r.ok ? await r.text() : "";
        const j = text && !/^\s*</.test(text) ? JSON.parse(text) : null;
        return new Set<string>(Object.keys(j?.fiscalYearEnds ?? {}));
      } catch { return new Set<string>(); }
    })();
    tickersWithTables.catch(() => { tickersWithTables = null; });
  }
  return tickersWithTables;
}
export async function hasFundamentals(ticker: string): Promise<boolean> {
  return (await fundamentalTickers()).has(ticker.toUpperCase());
}

async function fetchTable(ticker: string): Promise<Record<Cadence, Map<string, { label: string; reported: string | null }>> | null> {
  if (!(await hasFundamentals(ticker))) return null;
  try {
    const r = await fetch(`${API_BASE || ""}/api/fundamentals/${encodeURIComponent(ticker)}`);
    if (!r.ok) return null;
    const text = await r.text();
    if (/^\s*</.test(text)) return null;
    const j = JSON.parse(text);
    const out = { Q: new Map(), FY: new Map() } as Record<Cadence, Map<string, { label: string; reported: string | null }>>;
    for (const cad of ["Q", "FY"] as Cadence[]) {
      for (const p of j?.periods?.[cad] ?? []) out[cad].set(p.end, { label: p.label, reported: p.reported ?? null });
    }
    return out;
  } catch { return null; }
}

const isoOf = (yyyymmdd: number): string => {
  const s = String(yyyymmdd);
  return s.length === 8 ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}` : s;
};

/** time → "2Q25 · ends 2025-06-30 · reported 2025-07-30" for each print of the ticker's fundamentals. */
export function fundamentalPeriodTexts(ticker: string): Promise<Record<Cadence, PeriodText>> {
  const key = ticker.toUpperCase();
  let p = cache.get(key);
  if (!p) {
    p = (async () => {
      const out: Record<Cadence, PeriodText> = { Q: new Map(), FY: new Map() };
      if (!key || key.includes("/") || key.includes("BASKET:")) return out;
      const [dates, raw, table] = await Promise.all([
        getDates(),
        getTickerSlim(key, [companionSeriesName("Q"), companionSeriesName("FY")]).catch(() => ({} as Record<string, [number, number][]>)),
        fetchTable(key),
      ]);
      for (const cad of ["Q", "FY"] as Cadence[]) {
        const pairs = raw[companionSeriesName(cad)];
        if (!pairs) continue;
        for (const [idx, end] of pairs) {
          const time = dates[idx];
          if (!time) continue;
          const endIso = isoOf(end);
          const info = table?.[cad].get(endIso);
          const parts = [info?.label ?? (cad === "FY" ? `FY ending ${endIso}` : `Q ending ${endIso}`)];
          if (info?.label) parts.push(`ends ${endIso}`);
          if (info?.reported) parts.push(`reported ${info.reported}`);
          out[cad].set(time, parts.join(" · "));
        }
      }
      return out;
    })();
    cache.set(key, p);
    p.catch(() => cache.delete(key));
  }
  return p;
}

export function clearFundamentalPeriodCache(): void {
  cache.clear();
  tickersWithTables = null;
}
