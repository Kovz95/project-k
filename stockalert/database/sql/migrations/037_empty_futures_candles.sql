-- Futures' hourly candles in which nothing traded (reit-viz/docs/futures-plan.md),
-- 2026-12-27: FMP writes a few, one price and no volume, for grains on days they
-- are closed. The hourly writers drop them now (calendar.EmptyFuturesCandle);
-- this removes the ones stored before. Safe to re-run.

DELETE FROM hourly_prices h USING stock_metadata m
WHERE m.symbol = h.ticker AND m.exchange = 'FUTURES'
  AND COALESCE(h.volume, 0) = 0
  AND h.open = h.close AND h.high = h.close AND h.low = h.close;
