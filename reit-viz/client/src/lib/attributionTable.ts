// The Valuation Workbench's attribution table (pages/ValuationWorkbench.tsx): each name's price move over the window
// split into its multiple and its estimate (lib/attribution's computeAttributionRow, eight names at a time), the
// equal-weight aggregate the basket strip shows, and the table's order. Moved out of the page as they stood, so the
// connector's run (server/alerts/pageRuns.ts) reads the page's own table.
import { loadBasisAligned, computeAttributionRow, type AttributionRow, type BasisMode, type BasisPeriod } from "@/lib/attribution";

/** Every name's row, eight loads at a time; a name without the basis is left out. `token.cancelled` stops it. */
export async function attributionRows(list: string[], basisMode: BasisMode, basisPeriod: BasisPeriod, windowDays: number,
  token: { cancelled: boolean } = { cancelled: false }, onProgress?: (done: number, total: number) => void): Promise<AttributionRow[]> {
    const results: AttributionRow[] = [];
    const CONCURRENCY = 8;
    let idx = 0, done = 0;
    async function worker() {
      for (;;) {
        if (token.cancelled) return;
        const i = idx++;
        if (i >= list.length) return;
        const ticker = list[i];
        try {
          const res = await loadBasisAligned(ticker, basisMode, basisPeriod);
          if (!res) { done++; onProgress?.(done, list.length); continue; }
          const row = computeAttributionRow(ticker, `${res.basis} ${basisPeriod}`, res.aligned, windowDays);
          if (row) results.push(row);
        } catch { /* skip */ }
        done++;
        if (!token.cancelled) onProgress?.(done, list.length);
      }
    }
    await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
    return results;
}

export function attributionAggregate(rows: AttributionRow[]) {
    if (!rows.length) return null;
    const mean = (f: (r: AttributionRow) => number) => rows.reduce((s, r) => s + f(r), 0) / rows.length;
    const mult = mean(r => r.multiplePct), est = mean(r => r.estimatePct);
    const sumAbs = Math.abs(mult) + Math.abs(est);
    return {
      n: rows.length,
      total: mean(r => r.totalPct),
      mult, est,
      multShare: sumAbs > 0 ? Math.abs(mult) / sumAbs : 0,
      estShare: sumAbs > 0 ? Math.abs(est) / sumAbs : 0,
    };
}

export function sortAttributionRows(rows: AttributionRow[], sortKey: string, sortDir: "asc" | "desc"): AttributionRow[] {
    const arr = [...rows];
    arr.sort((a, b) => {
      let va: number | string, vb: number | string;
      switch (sortKey) {
        case "ticker": va = a.ticker; vb = b.ticker; break;
        case "basis": va = a.basis; vb = b.basis; break;
        case "direction": va = a.sameDirection ? 1 : 0; vb = b.sameDirection ? 1 : 0; break;
        case "totalPct": va = a.totalPct; vb = b.totalPct; break;
        case "multiplePct": va = a.multiplePct; vb = b.multiplePct; break;
        case "estimatePct": va = a.estimatePct; vb = b.estimatePct; break;
        default: va = a.multipleShare; vb = b.multipleShare; break;
      }
      if (typeof va === "string" && typeof vb === "string") return sortDir === "asc" ? va.localeCompare(vb) : vb.localeCompare(va);
      return sortDir === "asc" ? (va as number) - (vb as number) : (vb as number) - (va as number);
    });
    return arr;
}
