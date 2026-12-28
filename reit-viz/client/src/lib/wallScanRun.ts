// The Walls page's scan panel's run (components/wall/WallScanPanel.tsx), moved as it stood: each name's series as its
// tile plots it (or the close), the tiles' own detectors (lib/wallScan scanSeries), the hits strongest first. The panel
// runs the detectors on its worker pool; the screens' worker (server/alerts/pageRuns.ts) calls them in its own thread.
import { loadWallSeries } from "@/lib/wallData";
import { effectiveTileTemplate, type Wall, type wallPairOpt } from "@/lib/walls";

type WallPairOpt = ReturnType<typeof wallPairOpt>;
import { scanSeries, type WallScanHit, type WallScanOptions } from "@/lib/wallScan";
import type { WallScanSeriesMode } from "@/lib/wallScanChoices";

/** A batch of names' series as the scan reads them, and the metric each was read on. */
export async function wallScanItems(wall: Wall, batch: string[], seriesMode: WallScanSeriesMode, pairOpt: WallPairOpt) {
  const metricOf = new Map<string, string>();
  const items = (await Promise.all(batch.map(async (tk) => {
    const metric = seriesMode === "close" ? "close" : effectiveTileTemplate(wall, tk).metrics[0];
    metricOf.set(tk, metric);
    try { return { ticker: tk, pts: await loadWallSeries(tk, metric, pairOpt) }; } catch { return null; }
  }))).filter((x): x is { ticker: string; pts: { time: string; value: number }[] } => !!x);
  return { items, metricOf };
}

/** Strongest first, as the panel lists them. */
export const sortWallScanHits = (out: WallScanHit[]): WallScanHit[] => out.sort((a, b) => b.score - a.score);

/** The panel's whole run on one thread: every name, its hits with the metric read, strongest first. */
export async function scanWallNames(wall: Wall, tickers: string[], opts: WallScanOptions, seriesMode: WallScanSeriesMode, pairOpt: WallPairOpt, batchSize = 6): Promise<{ hits: WallScanHit[]; read: number }> {
  const out: WallScanHit[] = [];
  let read = 0;
  for (let i = 0; i < tickers.length; i += batchSize) {
    const { items, metricOf } = await wallScanItems(wall, tickers.slice(i, i + batchSize), seriesMode, pairOpt);
    read += items.length;
    for (const it of items) for (const h of scanSeries(it.ticker, it.pts, opts)) out.push({ ...h, metric: metricOf.get(h.ticker) });
  }
  return { hits: sortWallScanHits(out), read };
}
