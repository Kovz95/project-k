// Per-leg builder judges: each name's final indicator line, as a closes-style
// map the Pair Rank run treats like any other judge series (mode "spread" →
// the pair series is f(A) − f(B)). Shared by the page and the nightly alert
// runner so both score the same numbers. Steps run on the name's own bars —
// real OHLC when asked (price only), else the source line as o=h=l=c bars.
import type { TimeValue } from "@/lib/dataService";
import { fetchTickerOHLCV } from "@/lib/fetchTickerOHLCV";
import { legPipeLine, normalizePipe, type IndicatorPipe } from "@/lib/pairRankPipe";
import { lineToBars, type OhlcBar } from "@/lib/indicatorCompute";

export interface LegPipeLoadOpts {
  /** The run's basis — the source when the pipe's metric is null. */
  basis: string;
  /** Load a plain series per leg (any finite value) for a metric. */
  loadSeries: (syms: string[], metric: string) => Promise<Map<string, TimeValue[]>>;
  onProgress?: (done: number) => void;
  isCancelled?: () => boolean;
}

/** True when the pipe reads real OHLC bars (price source + the OHLC toggle). */
export function legPipeUsesOhlc(pipe: IndicatorPipe, basis: string): boolean {
  const m = pipe.source.metric ?? basis;
  return !!pipe.source.ohlc && m === "close";
}

async function ohlcBars(sym: string): Promise<OhlcBar[]> {
  const r = await fetchTickerOHLCV(sym);
  const out: OhlcBar[] = [];
  for (let i = 0; i < r.dates.length; i++) {
    const o = r.opens[i], h = r.highs[i], l = r.lows[i], c = r.closes[i];
    if ([o, h, l, c].every((v) => Number.isFinite(v) && v > 0)) out.push({ time: r.dates[i], open: o, high: h, low: l, close: c });
  }
  return out;
}

const yieldMain = () => new Promise<void>((res) => setTimeout(res, 0));

/** Each leg's final pipe line ({time, value}), ready for extraPanelsFor as a spread series. */
export async function loadLegPipeCloses(syms: string[], pipe: IndicatorPipe, opts: LegPipeLoadOpts): Promise<Map<string, TimeValue[]>> {
  const np = normalizePipe(pipe);
  const out = new Map<string, TimeValue[]>();
  const useOhlc = legPipeUsesOhlc(np, opts.basis);
  const src = useOhlc ? null : await opts.loadSeries(syms, np.source.metric ?? opts.basis);
  let done = 0;
  for (const sym of syms) {
    if (opts.isCancelled?.()) break;
    try {
      const bars = useOhlc ? await ohlcBars(sym) : lineToBars((src!.get(sym) ?? []) as { time: string; value: number }[]);
      if (bars.length) out.set(sym, legPipeLine(bars, np).filter((p) => Number.isFinite(p.value)));
    } catch { /* skip leg */ }
    done++; opts.onProgress?.(done);
    if (done % 4 === 0) await yieldMain();
  }
  return out;
}
