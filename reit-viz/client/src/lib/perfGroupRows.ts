// Performance rows for names outside the workbook, from POST /api/performance/group.
// Same server math as the workbook scans, in chunks so a large group never sits in
// one request. Cold names come back `pending` and are asked for again.
import { basketSymbolOf } from "@/lib/basketMembers";
import type { ScopeRow } from "@/lib/groupScope";
import { askInChunks } from "@/lib/perfGroupAsk";

export type PerfGroupView = "periods" | "monthly" | "seasonal";


export interface PerfGroupResult {
  rows: any[];
  missing: string[];
  /** Cancelled part way, so `rows` is partial. */
  stopped?: boolean;
  /** Metric runs (docs/metric-expansion-plan.md M1): names with price only — no such metric. */
  noMetric?: string[];
}

export async function loadPerfGroupRows(
  view: PerfGroupView,
  members: ScopeRow[],
  /** `metric` / `change` (absent = price): the server answers names without the metric in `noMetric`. */
  params: { start?: string; end?: string; touch?: number; minDays?: number; maxDays?: number; minYears?: number; steps?: number; grid?: string; top?: number; distinct?: boolean; metric?: string; change?: string; bar?: string },
  onProgress?: (done: number, total: number) => void,
  /** Aborting keeps the rows so far and sets `stopped`. */
  signal?: AbortSignal,
): Promise<PerfGroupResult> {
  const bySymbol = new Map<string, ScopeRow>();
  for (const m of members) {
    const s = basketSymbolOf(m);
    if (s) bySymbol.set(s.toUpperCase(), m);
  }
  const ids = [...bySymbol.keys()];
  const rows: any[] = [];
  const missing: string[] = [];
  const noMetric: string[] = [];
  const ask = async (chunk: string[]): Promise<string[]> => {
    const res = await fetch("/api/performance/group", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ view, tickers: chunk, ...params }),
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(60_000)]) : AbortSignal.timeout(60_000),
    });
    if (!res.ok) throw new Error(`performance group ${res.status}`);
    const body = await res.json();
    for (const r of body.rows ?? []) {
      const m = bySymbol.get(r.ticker);
      rows.push({
        ...r,
        name: m?.name ?? "",
        economy: m?.economy ?? "", sector: m?.sector ?? "", subsector: m?.subsector ?? "",
        industryGroup: m?.industryGroup ?? "", industry: m?.industry ?? "", subindustry: m?.subindustry ?? "",
        priceOnly: true,
      });
    }
    missing.push(...(body.missing ?? []));
    const pending: string[] = body.pending ?? [];
    if (Array.isArray(body.noMetric)) noMetric.push(...body.noMetric);
    onProgress?.(rows.length + missing.length, ids.length);
    return pending;
  };
  const pending = await askInChunks(ids, ask, signal);
  const nm = noMetric.length ? { noMetric } : {};
  if (signal?.aborted) return { rows, missing, stopped: true, ...nm };
  missing.push(...pending);
  return { rows, missing, ...nm };
}
