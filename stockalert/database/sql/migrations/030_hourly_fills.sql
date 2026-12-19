-- One price source, step 7 part 3a (reit-viz/docs/one-price-source-plan.md), 2026-12-19.
--
-- hourly_fills: which names price_service's GetHourlyBars has filled from FMP on
-- demand (apps/grpc/price_service/hourly_bars.go). A name's first ask fills five
-- years of hourly candles and replaces what hourly_prices held for it from the
-- first candle found; later asks fetch the tail. The alert worker keeps the names
-- hourly alerts read fresh as before, with or without a row here.
--
-- filled_at: when the five years were filled (NULL: not yet); filled_from: the
-- oldest candle FMP had then; tail_at: the newest fetch from FMP; miss_at: when
-- FMP last had no hourly history for it (asked again a week later).
--
-- Safe to re-run: IF NOT EXISTS.

CREATE TABLE IF NOT EXISTS hourly_fills (
    ticker      TEXT PRIMARY KEY,
    exchange    TEXT        NOT NULL,
    filled_at   TIMESTAMPTZ,
    filled_from TIMESTAMPTZ,
    tail_at     TIMESTAMPTZ,
    miss_at     TIMESTAMPTZ
);
