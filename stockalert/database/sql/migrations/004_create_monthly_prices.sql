-- Monthly OHLCV bars, aggregated from daily_prices (last trading day of each
-- calendar month). Mirrors weekly_prices. Idempotent so the migration runner can
-- safely replay it against databases that predate the auto-migrator.

CREATE TABLE IF NOT EXISTS monthly_prices (
    ticker          TEXT        NOT NULL,
    month_ending    DATE        NOT NULL,
    open            DOUBLE PRECISION,
    high            DOUBLE PRECISION,
    low             DOUBLE PRECISION,
    close           DOUBLE PRECISION NOT NULL,
    volume          BIGINT,
    updated_at      TIMESTAMPTZ DEFAULT NOW(),
    PRIMARY KEY (ticker, month_ending)
);

CREATE INDEX IF NOT EXISTS idx_monthly_prices_ticker_month
    ON monthly_prices (ticker, month_ending DESC);
