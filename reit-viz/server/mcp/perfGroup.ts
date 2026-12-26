// Names outside the workbook through POST /api/performance/group, asked as the Performance page's group table asks
// for them (lib/perfGroupAsk.ts: in chunks, three at once, the cold ones asked again). The route reads each on its own
// trading days from the price store: price return, as the workbook's closes are, and no peers (the peer set is the
// workbook's sub-industries).
import { askInChunks } from "@/lib/perfGroupAsk";
import type { Api } from "./tools";

export type GroupView = "periods" | "monthly" | "seasonal";

/** The group route's rows for `names`; `missing`: names it had no closes for, or that it never answered for. */
export async function groupRows(api: Api, view: GroupView, names: string[], params: Record<string, unknown>): Promise<{ rows: Record<string, any>[]; missing: string[] }> {
  const rows: Record<string, any>[] = [], missing: string[] = [];
  const ask = async (chunk: string[]): Promise<string[]> => {
    // The page's loader gives each request 60 seconds.
    const r = await api.post("/api/performance/group", { view, tickers: chunk, ...params }, 60_000);
    if (!r.ok) throw new Error(`performance group ${r.status}`);
    rows.push(...(r.body?.rows ?? []));
    missing.push(...(r.body?.missing ?? []));
    return r.body?.pending ?? [];
  };
  missing.push(...(await askInChunks([...new Set(names)], ask)));
  return { rows, missing };
}
