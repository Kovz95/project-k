-- One price source, step 8 part 2 (reit-viz/docs/one-price-source-plan.md), 2026-12-20.
--
-- kept_series: names viz asked for that FMP has and no listing holds (an ETF, a
-- foreign index, a cross rate), kept in the price tables beside the listings and
-- the reference series. price_service's KeepDailyBars records one when FMP's
-- quote knows it (apps/grpc/price_service/keep_daily.go); the alert worker fills
-- its whole history and refreshes it every session after
-- (apps/scheduler/internal/price/kept.go). Not stock_metadata, which viz's Global
-- Universe follows: a kept name is in no list and no alert.
--
-- symbol: FMP's spelling. exchange: the calendar its bars are judged on
-- (calendar.KeptSeriesExchange). fmp_exchange: the exchange FMP's quote gave.
-- status: pending (until the worker's first fill), kept, or none (FMP quoted it
-- but had no bars: asked again a week after miss_at). asked_at: the last time viz
-- asked for it; one not asked for in 180 days is no longer refreshed.
--
-- Safe to re-run: IF NOT EXISTS.

CREATE TABLE IF NOT EXISTS kept_series (
    symbol       TEXT PRIMARY KEY,
    exchange     TEXT        NOT NULL,
    fmp_exchange TEXT        NOT NULL DEFAULT '',
    status       TEXT        NOT NULL DEFAULT 'pending',
    added_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    asked_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    filled_at    TIMESTAMPTZ,
    miss_at      TIMESTAMPTZ
);
