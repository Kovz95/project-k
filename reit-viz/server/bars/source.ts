// The alert price database as a BarSource: PriceService's GetBarTickers, StreamBars and GetBarDigests
// (stockalert/apps/grpc/price_service/bars_mirror.go), through Envoy.
import type { BarKind } from "./format";
import type { BarSource, SourceBlock, SourceDigest } from "./sync";

/** A StreamBars call of `batch` whole histories takes seconds; Envoy's route allows 600 s. */
const STREAM_MS = 5 * 60_000;
const CALL_MS = 2 * 60_000;

export async function priceServiceSource(): Promise<BarSource> {
  const { priceClient } = await import("../stockAlerts/channel");
  const { BarKind: K } = await import("../stockAlerts/gen/price/v1/price");
  const toKind = new Map<number, BarKind>([[K.BAR_KIND_DAILY, "daily"], [K.BAR_KIND_WEEKLY, "weekly"], [K.BAR_KIND_MONTHLY, "monthly"], [K.BAR_KIND_DIVIDENDS, "dividends"]]);
  const kindOf = (k: number): BarKind => {
    const kind = toKind.get(k);
    if (!kind) throw new Error(`StreamBars sent kind ${k}`);
    return kind;
  };
  return {
    async tickers(since) {
      const res = await priceClient.getBarTickers({ since }, { signal: AbortSignal.timeout(CALL_MS) });
      if (!res.asOf) throw new Error("GetBarTickers sent no clock");
      return { asOf: res.asOf, tickers: res.tickers.map((t) => ({ ticker: t.ticker, version: Number(t.historyVersion) })) };
    },
    async stream(tickers, updatedSince, onBlock) {
      const blocks = priceClient.streamBars({ tickers, kinds: [], updatedSince }, { signal: AbortSignal.timeout(STREAM_MS) });
      for await (const b of blocks) {
        const kind = kindOf(b.kind);
        const block: SourceBlock = {
          ticker: b.ticker, kind, version: Number(b.historyVersion), days: b.days,
          cols: kind === "dividends" ? [b.amount, b.dividend] : [b.open, b.high, b.low, b.close, b.volume],
        };
        onBlock(block);
      }
    },
    async digests(tickers) {
      const res = await priceClient.getBarDigests({ tickers, kinds: [] }, { signal: AbortSignal.timeout(CALL_MS) });
      return res.digests.map((d): SourceDigest => ({
        ticker: d.ticker, kind: kindOf(d.kind), version: Number(d.historyVersion),
        rows: d.rows, firstDay: d.firstDay, lastDay: d.lastDay, sha256: d.sha256,
      }));
    },
  };
}
