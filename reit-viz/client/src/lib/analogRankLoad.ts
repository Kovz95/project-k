// Prices for Analogs › Rank the group (and Across peers on a pair), loaded the
// way the study loads them (pages/Analogs.tsx): workbook names through
// fetchTickerOHLCV (OHLC + adjusted closes), anything else from the Yahoo bar
// cache. So a rank row is exactly the study on that name, and a pair row is the
// study on that ratio. Main thread (fetchTickerOHLCV reaches dataService, which
// a worker can't load); the worker gets the prices. Pair ratios are built in the
// worker, one at a time (lib/analogRankBuild).
import { fetchTickerOHLCV } from "@/lib/fetchTickerOHLCV";
import { loadBars } from "@/lib/yahooBars";
import { buildRankName, type RankFreq, type RawPx } from "@/lib/analogRankBuild";
import type { RankName } from "@/lib/analogRank";

type Id = { id: string; label: string; inWorkbook: boolean };

/** Raw daily prices by label (workbook names first, the rest from Yahoo). */
export async function loadRankLegs(
  ids: Id[], onProgress?: (done: number, total: number) => void, isCancelled?: () => boolean,
): Promise<{ raw: Record<string, RawPx>; missing: string[] }> {
  const raw: Record<string, RawPx> = {}; const missing: string[] = [];
  const wb = ids.filter((x) => x.inWorkbook), yh = ids.filter((x) => !x.inWorkbook);
  let done = 0; const total = ids.length;
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(8, wb.length) }, async () => {
    while (next < wb.length && !isCancelled?.()) {
      const x = wb[next++];
      try {
        const r = await fetchTickerOHLCV(x.id);
        if (r.dates.length) raw[x.label] = { dates: r.dates, opens: r.opens, highs: r.highs, lows: r.lows, closes: r.closes, adjCloses: r.adjCloses };
        else missing.push(x.label);
      } catch { missing.push(x.label); }
      onProgress?.(++done, total);
    }
  }));
  if (yh.length && !isCancelled?.()) {
    await loadBars(yh.map((x) => x.id), {
      fields: ["opens", "highs", "lows", "closes", "adjCloses"], isCancelled,
      onChunk: (rows) => {
        for (const [sym, r] of Object.entries(rows)) {
          const x = yh.find((y) => y.id.toUpperCase() === sym.toUpperCase()); if (!x) continue;
          if (r.dates.length) raw[x.label] = { dates: r.dates, opens: r.opens ?? [], highs: r.highs ?? [], lows: r.lows ?? [], closes: r.closes ?? [], adjCloses: r.adjCloses ?? r.closes ?? [] };
          onProgress?.(++done, total);
        }
      },
    });
    for (const x of yh) if (!raw[x.label]) missing.push(x.label);
  }
  return { raw, missing };
}

export async function loadRankNames(
  ids: Id[], freq: RankFreq, asOf: string,
  onProgress?: (done: number, total: number) => void, isCancelled?: () => boolean,
): Promise<{ names: RankName[]; missing: string[] }> {
  const { raw, missing } = await loadRankLegs(ids, onProgress, isCancelled);
  const names: RankName[] = [];
  // Keep the scope's order.
  for (const x of ids) {
    const r = raw[x.label];
    if (!r) continue;
    const n = buildRankName(x.id, x.label, r, freq, asOf);
    if (n) names.push(n); else missing.push(x.label);
  }
  return { names, missing };
}
