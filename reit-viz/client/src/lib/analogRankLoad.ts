// Prices for Analogs › Rank the group, loaded the way the single-stock study
// loads them (pages/Analogs.tsx): workbook names through fetchTickerOHLCV (OHLC
// + adjusted closes), anything else from the Yahoo bar cache. So a rank row is
// exactly the study on that name. Main thread (fetchTickerOHLCV reaches
// dataService, which a worker can't load); the worker gets the bars.
import { fetchTickerOHLCV } from "@/lib/fetchTickerOHLCV";
import { loadBars } from "@/lib/yahooBars";
import { downsampleOhlc, downsampleSeries } from "@/lib/chartFrequency";
import type { OhlcBar } from "@/lib/indicators";
import type { RankName } from "@/lib/analogRank";

type Freq = "daily" | "weekly" | "monthly";

function build(id: string, label: string, dates: string[], o: number[], h: number[], l: number[], c: number[], adj: number[], freq: Freq, asOf: string): RankName | null {
  const keep = asOf ? dates.filter((d) => d <= asOf).length : dates.length;
  const daily: OhlcBar[] = [];
  const adjPts: { time: string; value: number }[] = [];
  for (let i = 0; i < keep; i++) {
    if (!(c[i] > 0) || !(adj[i] > 0)) continue;
    daily.push({ time: dates[i], open: o[i] || c[i], high: h[i] || c[i], low: l[i] || c[i], close: c[i] });
    adjPts.push({ time: dates[i], value: adj[i] });
  }
  if (daily.length < 30) return null;
  const bars = freq === "daily" ? daily : downsampleOhlc(daily, freq);
  const on = freq === "daily" ? adjPts : downsampleSeries(adjPts, freq);
  return { id, label, bars, prices: bars.map((b, i) => on[i]?.value ?? b.close) };
}

export async function loadRankNames(
  ids: Array<{ id: string; label: string; inWorkbook: boolean }>, freq: Freq, asOf: string,
  onProgress?: (done: number, total: number) => void, isCancelled?: () => boolean,
): Promise<{ names: RankName[]; missing: string[] }> {
  const names: RankName[] = []; const missing: string[] = [];
  const wb = ids.filter((x) => x.inWorkbook), yh = ids.filter((x) => !x.inWorkbook);
  let done = 0; const total = ids.length;
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(8, wb.length) }, async () => {
    while (next < wb.length && !isCancelled?.()) {
      const x = wb[next++];
      try {
        const r = await fetchTickerOHLCV(x.id);
        const n = r.dates.length ? build(x.id, x.label, r.dates, r.opens, r.highs, r.lows, r.closes, r.adjCloses, freq, asOf) : null;
        if (n) names.push(n); else missing.push(x.label);
      } catch { missing.push(x.label); }
      onProgress?.(++done, total);
    }
  }));
  if (yh.length && !isCancelled?.()) {
    const got = new Set<string>();
    const report = await loadBars(yh.map((x) => x.id), {
      fields: ["opens", "highs", "lows", "closes", "adjCloses"], isCancelled,
      onChunk: (rows) => {
        for (const [sym, r] of Object.entries(rows)) {
          const x = yh.find((y) => y.id.toUpperCase() === sym.toUpperCase()); if (!x) continue;
          const n = build(x.id, x.label, r.dates, r.opens ?? [], r.highs ?? [], r.lows ?? [], r.closes ?? [], r.adjCloses ?? r.closes ?? [], freq, asOf);
          if (n) { names.push(n); got.add(x.id.toUpperCase()); }
          onProgress?.(++done, total);
        }
      },
    });
    for (const x of yh) if (!got.has(x.id.toUpperCase())) missing.push(x.label);
    void report;
  }
  // Keep the scope's order.
  const order = new Map(ids.map((x, i) => [x.label, i]));
  names.sort((a, b) => (order.get(a.label) ?? 0) - (order.get(b.label) ?? 0));
  return { names, missing };
}
