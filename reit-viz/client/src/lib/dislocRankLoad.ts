// Daily closes for Disloc › Reversion rank, loaded like the dislocation scan:
// workbook names through resolveSeriesDataStatic(`T:close`) (what
// runDislocationScan reads), anything else from the Yahoo bar cache.
import { resolveSeriesDataStatic } from "@/lib/macroStatic";
import { loadBars } from "@/lib/yahooBars";
import type { TickerSeries } from "@/lib/dislocRank";

export async function loadDislocSeries(
  names: Array<{ ticker: string; inWorkbook?: boolean }>,
  onProgress?: (done: number, total: number) => void,
  isCancelled?: () => boolean,
): Promise<{ series: TickerSeries[]; missing: string[] }> {
  const out: TickerSeries[] = []; const missing: string[] = [];
  const wb = names.filter((n) => n.inWorkbook !== false), yh = names.filter((n) => n.inWorkbook === false);
  let done = 0, next = 0; const total = names.length;
  await Promise.all(Array.from({ length: Math.min(6, wb.length) }, async () => {
    while (next < wb.length && !isCancelled?.()) {
      const n = wb[next++];
      try {
        const pts = (await resolveSeriesDataStatic(`${n.ticker}:close`)) ?? [];
        const ok = pts.filter((p) => Number.isFinite(p.value) && p.value > 0);
        if (ok.length > 300) out.push({ ticker: n.ticker, dates: ok.map((p) => String(p.time).slice(0, 10)), closes: Float64Array.from(ok, (p) => p.value) });
        else missing.push(n.ticker);
      } catch { missing.push(n.ticker); }
      onProgress?.(++done, total);
    }
  }));
  if (yh.length && !isCancelled?.()) {
    const got = new Set<string>();
    await loadBars(yh.map((n) => n.ticker), {
      fields: ["adjCloses"], isCancelled,
      onChunk: (rows) => {
        for (const [sym, r] of Object.entries(rows)) {
          const n = yh.find((x) => x.ticker.toUpperCase() === sym.toUpperCase()); if (!n || !r.adjCloses) continue;
          const keep = r.dates.map((d, i) => [d, r.adjCloses![i]] as [string, number]).filter(([, v]) => Number.isFinite(v) && v > 0);
          if (keep.length > 300) { out.push({ ticker: n.ticker, dates: keep.map(([d]) => d), closes: Float64Array.from(keep, ([, v]) => v) }); got.add(n.ticker.toUpperCase()); }
          onProgress?.(++done, total);
        }
      },
    });
    for (const n of yh) if (!got.has(n.ticker.toUpperCase())) missing.push(n.ticker);
  }
  return { series: out, missing };
}
