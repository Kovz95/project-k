// Performance rows for names outside the workbook, from POST /api/performance/group.
// Same server math as the workbook scans, in chunks so a large group never sits in
// one request. Cold names come back `pending` and are asked for again.
import { basketSymbolOf } from "@/lib/basketMembers";
import type { ScopeRow } from "@/lib/groupScope";

export type PerfGroupView = "periods" | "monthly" | "seasonal";

const CHUNK = 100;
const LANES = 3;
const RETRY_ROUNDS = 4;
const RETRY_WAIT_MS = 4_000;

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
  let pending: string[] = [];
  const ask = async (chunk: string[]) => {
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
    pending.push(...(body.pending ?? []));
    if (Array.isArray(body.noMetric)) noMetric.push(...body.noMetric);
    onProgress?.(rows.length + missing.length, ids.length);
  };
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += CHUNK) chunks.push(ids.slice(i, i + CHUNK));
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(LANES, chunks.length) }, async () => {
    while (next < chunks.length && !signal?.aborted) {
      const c = chunks[next++];
      try { await ask(c); } catch { pending.push(...c); }
    }
  }));
  for (let round = 0; round < RETRY_ROUNDS && pending.length && !signal?.aborted; round++) {
    const todo = pending;
    pending = [];
    await new Promise((r) => setTimeout(r, RETRY_WAIT_MS));
    for (let i = 0; i < todo.length; i += CHUNK) {
      const part = todo.slice(i, i + CHUNK);
      try { await ask(part); } catch { pending.push(...part); }
    }
  }
  const nm = noMetric.length ? { noMetric } : {};
  if (signal?.aborted) return { rows, missing, stopped: true, ...nm };
  missing.push(...pending);
  return { rows, missing, ...nm };
}
