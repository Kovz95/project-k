-- PostgreSQL schema for Stock Alert App
-- -------------------------------------
-- This file mirrors the SQLite structures currently used by the app and
-- introduces the indexes/constraints we rely on for performance.

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

CREATE TABLE IF NOT EXISTS daily_prices (
    ticker          TEXT        NOT NULL,
    date            DATE        NOT NULL,
    open            DOUBLE PRECISION,
    high            DOUBLE PRECISION,
    low             DOUBLE PRECISION,
    close           DOUBLE PRECISION NOT NULL,
    volume          BIGINT,
    updated_at      TIMESTAMPTZ DEFAULT NOW(),
    PRIMARY KEY (ticker, date)
);

CREATE INDEX IF NOT EXISTS idx_daily_prices_date
    ON daily_prices (date DESC);


CREATE TABLE IF NOT EXISTS hourly_prices (
    ticker          TEXT        NOT NULL,
    datetime        TIMESTAMPTZ NOT NULL,
    open            DOUBLE PRECISION,
    high            DOUBLE PRECISION,
    low             DOUBLE PRECISION,
    close           DOUBLE PRECISION NOT NULL,
    volume          BIGINT,
    updated_at      TIMESTAMPTZ DEFAULT NOW(),
    PRIMARY KEY (ticker, datetime)
);


-- Names GetHourlyBars filled from FMP on demand (migration 030): when their
-- five years were filled, the newest tail fetch, and when FMP last had none.
CREATE TABLE IF NOT EXISTS hourly_fills (
    ticker      TEXT PRIMARY KEY,
    exchange    TEXT        NOT NULL,
    filled_at   TIMESTAMPTZ,
    filled_from TIMESTAMPTZ,
    tail_at     TIMESTAMPTZ,
    miss_at     TIMESTAMPTZ
);

-- Names viz asked for that FMP has and no listing holds, kept beside the
-- listings (migration 031; price_service keep_daily.go, the worker's kept.go).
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


-- What viz sends for each workbook name, which the engine's valuation() reads on
-- its own bars (migration 032; price_service valuation_inputs.go, indicator/valuation.go).
CREATE TABLE IF NOT EXISTS valuation_days (
    ticker          TEXT PRIMARY KEY,
    days            INTEGER[]   NOT NULL,
    estimates_as_of DATE,
    sent_through    DATE,
    digest          TEXT        NOT NULL DEFAULT '',
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS valuation_inputs (
    ticker TEXT             NOT NULL REFERENCES valuation_days (ticker) ON DELETE CASCADE,
    key    TEXT             NOT NULL,
    kind   TEXT             NOT NULL CHECK (kind IN ('per_close', 'over_close')),
    k      DOUBLE PRECISION[] NOT NULL,
    PRIMARY KEY (ticker, key)
);


CREATE TABLE IF NOT EXISTS weekly_prices (
    ticker          TEXT        NOT NULL,
    week_ending     DATE        NOT NULL,
    open            DOUBLE PRECISION,
    high            DOUBLE PRECISION,
    low             DOUBLE PRECISION,
    close           DOUBLE PRECISION NOT NULL,
    volume          BIGINT,
    updated_at      TIMESTAMPTZ DEFAULT NOW(),
    PRIMARY KEY (ticker, week_ending)
);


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

-- Per ticker, when its stored daily, weekly or monthly bars or its dividends last
-- changed (migration 025). Written only by the statement triggers in migration
-- 025, never by code. A copy of the prices (viz's mirror) reads the tickers
-- changed since its last sync, then their rows with a newer updated_at; a ticker
-- whose history_version moved lost rows, and is fetched again whole.
CREATE TABLE IF NOT EXISTS price_ticker_changes (
    ticker          TEXT        PRIMARY KEY,
    changed_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_at      TIMESTAMPTZ,
    history_version BIGINT      NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_price_ticker_changes_changed
    ON price_ticker_changes (changed_at);

-- FMP's dividend history (migration 025): one row per ticker and ex-dividend
-- date. amount is FMP's adjDividend, split-adjusted like its bars; dividend is
-- the amount as declared. Adjusted closes are worked out from these on read,
-- never stored (FMP re-adjusts every past adjClose at each dividend).
CREATE TABLE IF NOT EXISTS dividends (
    ticker           TEXT             NOT NULL,
    ex_date          DATE             NOT NULL,
    amount           DOUBLE PRECISION NOT NULL,
    dividend         DOUBLE PRECISION,
    record_date      DATE,
    payment_date     DATE,
    declaration_date DATE,
    updated_at       TIMESTAMPTZ      DEFAULT NOW(),
    PRIMARY KEY (ticker, ex_date)
);


CREATE TABLE IF NOT EXISTS ticker_metadata (
    ticker          TEXT PRIMARY KEY,
    first_date      DATE,
    last_date       DATE,
    total_records   INTEGER,
    last_update     TIMESTAMPTZ,
    exchange        TEXT,
    asset_type      TEXT
);


CREATE TABLE IF NOT EXISTS daily_move_stats (
    ticker          TEXT        NOT NULL,
    date            DATE        NOT NULL,
    pct_change      DOUBLE PRECISION,
    mean_change     DOUBLE PRECISION,
    std_change      DOUBLE PRECISION,
    zscore          DOUBLE PRECISION,
    sigma_level     INTEGER,
    direction       TEXT,
    magnitude       TEXT,
    updated_at      TIMESTAMPTZ DEFAULT NOW(),
    PRIMARY KEY (ticker, date)
);


CREATE TABLE IF NOT EXISTS alert_audits (
    id                      BIGSERIAL PRIMARY KEY,
    timestamp               TIMESTAMPTZ NOT NULL,
    alert_id                TEXT NOT NULL,
    ticker                  TEXT NOT NULL,
    stock_name              TEXT,
    exchange                TEXT,
    timeframe               TEXT,
    action                  TEXT,
    evaluation_type         TEXT NOT NULL,
    price_data_pulled       BOOLEAN,
    price_data_source       TEXT,
    conditions_evaluated    BOOLEAN,
    alert_triggered         BOOLEAN,
    trigger_reason          TEXT,
    execution_time_ms       INTEGER,
    cache_hit               BOOLEAN,
    error_message           TEXT,
    additional_data         JSONB,
    is_mixed_timeframe      BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE INDEX IF NOT EXISTS idx_alert_audits_ticker_ts
    ON alert_audits (ticker, timestamp DESC);

-- Dashboard/audit analytics filter alert_audits on timestamp (and often
-- alert_triggered) WITHOUT a ticker prefix, which the ticker-leading index above
-- cannot serve — so those queries seq-scan an ever-growing table. A plain
-- timestamp index serves the time-window scans; a partial index accelerates the
-- trigger-count-by-day path specifically.
CREATE INDEX IF NOT EXISTS idx_alert_audits_ts
    ON alert_audits (timestamp DESC);

CREATE INDEX IF NOT EXISTS idx_alert_audits_triggered_ts
    ON alert_audits (timestamp DESC)
    WHERE alert_triggered;

-- Realized forward-return outcomes for triggered alerts (signal performance).
CREATE TABLE IF NOT EXISTS signal_outcomes (
    id             BIGSERIAL PRIMARY KEY,
    alert_audit_id BIGINT NOT NULL,
    alert_id       TEXT,
    ticker         TEXT NOT NULL,
    stock_name     TEXT,
    trigger_time   TIMESTAMPTZ NOT NULL,
    horizon_days   INTEGER NOT NULL,
    entry_date     DATE,
    entry_close    DOUBLE PRECISION,
    exit_date      DATE,
    exit_close     DOUBLE PRECISION,
    return_pct     DOUBLE PRECISION,
    computed_at    TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE (alert_audit_id, horizon_days)
);

CREATE INDEX IF NOT EXISTS idx_signal_outcomes_horizon_time
    ON signal_outcomes (horizon_days, trigger_time);

-- Which signal fired, kept for good (migration 023): one row per trigger and
-- signal. A migration that renames a ticker has to rename it here too.
CREATE TABLE IF NOT EXISTS signal_fires (
    id         BIGSERIAL PRIMARY KEY,
    -- The alert_audits timestamp of the same trigger.
    fired_at   TIMESTAMPTZ NOT NULL,
    alert_id   TEXT NOT NULL,
    ticker     TEXT NOT NULL,
    -- The second leg of a pair, '' for a stock.
    ticker2    TEXT NOT NULL DEFAULT '',
    -- hourly | daily | weekly | monthly
    timeframe  TEXT NOT NULL,
    -- The one-sided condition that was met (alert.AlertSignals).
    condition  TEXT NOT NULL,
    -- What the condition measured, such as an RSI of 28.2. NULL when it isn't one number.
    reading    DOUBLE PRECISION,
    -- It was already true on the bar before: the same event again, not a new one.
    held       BOOLEAN NOT NULL DEFAULT FALSE,
    -- live: written when it fired. stored: worked out later from stored prices.
    -- archive: an alert since deleted, named by the June 2026 snapshot.
    source     TEXT NOT NULL DEFAULT 'live',
    UNIQUE (alert_id, fired_at, condition)
);

CREATE INDEX IF NOT EXISTS idx_signal_fires_fired_at ON signal_fires (fired_at DESC);


CREATE TABLE IF NOT EXISTS continuous_prices (
    symbol              TEXT        NOT NULL,
    date                DATE        NOT NULL,
    open                DOUBLE PRECISION,
    high                DOUBLE PRECISION,
    low                 DOUBLE PRECISION,
    close               DOUBLE PRECISION,
    volume              BIGINT,
    adjustment_method   TEXT DEFAULT 'panama',
    front_month         TEXT,
    roll_date           DATE,
    created_at          TIMESTAMPTZ DEFAULT NOW(),
    PRIMARY KEY (symbol, date)
);

CREATE INDEX IF NOT EXISTS idx_continuous_prices_symbol_date
    ON continuous_prices (symbol, date DESC);


CREATE TABLE IF NOT EXISTS futures_metadata (
    symbol                  TEXT PRIMARY KEY,
    name                    TEXT,
    exchange                TEXT,
    category                TEXT,
    multiplier              DOUBLE PRECISION,
    min_tick                DOUBLE PRECISION,
    currency                TEXT,
    contract_id             INTEGER,
    last_update             TIMESTAMPTZ,
    front_month             TEXT,
    next_roll_date          DATE,
    data_quality_score      DOUBLE PRECISION DEFAULT 1.0
);

-- ---------------------------------------------------------------------------
-- Equity metadata previously sourced from JSON
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS stock_metadata (
    symbol                TEXT PRIMARY KEY,
    isin                  TEXT,
    name                  TEXT,
    exchange              TEXT,
    country               TEXT,
    rbics_economy         TEXT,
    rbics_sector          TEXT,
    rbics_subsector       TEXT,
    rbics_industry_group  TEXT,
    rbics_industry        TEXT,
    rbics_subindustry     TEXT,
    closing_price         DOUBLE PRECISION,
    market_value          DOUBLE PRECISION,
    sales                 DOUBLE PRECISION,
    avg_daily_volume      DOUBLE PRECISION,
    data_source           TEXT,
    last_updated          TIMESTAMPTZ,
    asset_type            TEXT,
    raw_payload           JSONB,
    currency              TEXT   -- FMP profile's quote currency ("GBp" = pence); migration 027
);

CREATE INDEX IF NOT EXISTS idx_stock_metadata_exchange
    ON stock_metadata (exchange);

CREATE INDEX IF NOT EXISTS idx_stock_metadata_country
    ON stock_metadata (country);

-- Serves the case-insensitive, suffix-tolerant alerts.ticker -> symbol lookup
-- used by market-data filtering. See migrations/003.
CREATE INDEX IF NOT EXISTS idx_stock_metadata_symbol_upper
    ON stock_metadata (upper(symbol));

-- ---------------------------------------------------------------------------
-- Alerts previously stored in alerts.json
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS alerts (
    alert_id           UUID PRIMARY KEY,
    name               TEXT NOT NULL,
    stock_name         TEXT,
    ticker             TEXT,
    ticker1            TEXT,
    ticker2            TEXT,
    conditions         JSONB,
    combination_logic  TEXT,
    last_triggered     TIMESTAMPTZ,
    action             TEXT,
    timeframe          TEXT,
    exchange           TEXT,
    country            TEXT,
    ratio              TEXT,
    is_ratio           BOOLEAN DEFAULT FALSE,
    multi_timeframe_params JSONB,
    mixed_timeframe_params JSONB,
    raw_payload        JSONB,
    created_at         TIMESTAMPTZ DEFAULT NOW(),
    updated_at         TIMESTAMPTZ DEFAULT NOW(),
    -- Fire only when the conditions become true (false as of the previous bar
    -- of the run timeframe) instead of on every run they hold. Kept last so
    -- fresh and migrated databases share column order (RETURNING * is
    -- positional). Migration 010.
    trigger_on_change  BOOLEAN NOT NULL DEFAULT FALSE,
    -- Paused: the checker doesn't load it (migration 034). Last, like
    -- trigger_on_change, so RETURNING * reads the same order everywhere.
    paused             BOOLEAN NOT NULL DEFAULT FALSE,
    -- An hourly alert may fire again the same day (migration 035): once a bar,
    -- not once a day. Last, for the same reason.
    repeat_within_day  BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE INDEX IF NOT EXISTS idx_alerts_ticker
    ON alerts (ticker);

CREATE INDEX IF NOT EXISTS idx_alerts_exchange
    ON alerts (exchange);

CREATE INDEX IF NOT EXISTS idx_alerts_ratio
    ON alerts (is_ratio, ratio);

-- ---------------------------------------------------------------------------
-- Portfolios previously stored in portfolios.json
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS portfolios (
    id               TEXT PRIMARY KEY,
    name             TEXT NOT NULL,
    discord_webhook  TEXT,
    enabled          BOOLEAN DEFAULT TRUE,
    created_date     TIMESTAMPTZ,
    last_updated     TIMESTAMPTZ,
    raw_payload      JSONB,
    -- Migration 033 (one list, reit-viz/docs/valuation-alerts-and-lists-plan.md L2):
    -- 'alert' = the alert app's own portfolio, 'viz' = viz's copy of one of its
    -- lists (AlertService.ReplaceLists writes only those); kind 'list' or 'book';
    -- digest = viz's digest of what it last sent.
    source           TEXT NOT NULL DEFAULT 'alert',
    kind             TEXT NOT NULL DEFAULT 'list',
    digest           TEXT NOT NULL DEFAULT ''
);

-- A deleted copied list's webhook, kept under its id for 30 days (migration 033).
CREATE TABLE IF NOT EXISTS list_webhooks_kept (
    id              TEXT PRIMARY KEY,
    discord_webhook TEXT        NOT NULL,
    removed_at      TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS portfolio_stocks (
    portfolio_id TEXT REFERENCES portfolios(id) ON DELETE CASCADE,
    ticker       TEXT NOT NULL,
    PRIMARY KEY (portfolio_id, ticker)
);

CREATE INDEX IF NOT EXISTS idx_portfolio_stocks_symbol
    ON portfolio_stocks (ticker);

CREATE TABLE IF NOT EXISTS portfolio_pairs (
    portfolio_id  TEXT REFERENCES portfolios(id) ON DELETE CASCADE,
    ticker1       TEXT NOT NULL,
    ticker2       TEXT NOT NULL,
    created_date  TIMESTAMPTZ DEFAULT NOW(),
    PRIMARY KEY (portfolio_id, ticker1, ticker2),
    CONSTRAINT portfolio_pairs_distinct_tickers CHECK (ticker1 <> ticker2)
);

CREATE INDEX IF NOT EXISTS idx_portfolio_pairs_ticker1
    ON portfolio_pairs (ticker1);

CREATE INDEX IF NOT EXISTS idx_portfolio_pairs_ticker2
    ON portfolio_pairs (ticker2);

-- ---------------------------------------------------------------------------
-- Generic JSON document storage (replacement for legacy JSON files)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS app_documents (
    document_key   TEXT PRIMARY KEY,
    payload        JSONB NOT NULL,
    source_path    TEXT,
    updated_at     TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_app_documents_updated_at
    ON app_documents (updated_at DESC);

-- Saved scanner configurations (name is the natural key; payload is the UI's
-- opaque SavedPreset JSON). Previously stored only in browser localStorage.
CREATE TABLE IF NOT EXISTS scanner_presets (
    name        TEXT PRIMARY KEY,
    payload     JSONB NOT NULL,
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ---------------------------------------------------------------------------
-- In-app alert channels (docs/IN_APP_ALERT_CHANNELS_PLAN.md; migration 015)
-- ---------------------------------------------------------------------------

-- A channel. The UUID is stable, so renaming is a plain UPDATE.
CREATE TABLE IF NOT EXISTS inbox_channels (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name        TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    category    TEXT NOT NULL DEFAULT '',
    color       TEXT NOT NULL DEFAULT '',
    position    INT  NOT NULL DEFAULT 0,
    enabled     BOOLEAN NOT NULL DEFAULT TRUE,
    muted       BOOLEAN NOT NULL DEFAULT FALSE,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_inbox_channels_name ON inbox_channels (lower(name));

-- Economy routing (exclusive): one channel per (route key, timeframe).
-- route_key is an RBICS economy, or 'ETFs' | 'Pairs' | 'General' (fallback).
CREATE TABLE IF NOT EXISTS inbox_routes (
    route_key  TEXT NOT NULL,
    timeframe  TEXT NOT NULL,
    channel_id UUID NOT NULL REFERENCES inbox_channels(id) ON DELETE CASCADE,
    PRIMARY KEY (route_key, timeframe)
);

-- Additive fan-out rules. A channel can mix kinds. Empty timeframes = all.
CREATE TABLE IF NOT EXISTS inbox_channel_rules (
    id         BIGSERIAL PRIMARY KEY,
    channel_id UUID NOT NULL REFERENCES inbox_channels(id) ON DELETE CASCADE,
    -- 'system' routes worker status events; its value is the lowest level
    -- shown: info | warning | error (migration 016). 'screen' routes viz's
    -- nightly screens; its value is one screen's id, '' = all (migration 022).
    kind       TEXT NOT NULL CHECK (kind IN ('condition', 'ticker', 'pair', 'portfolio', 'all', 'system', 'screen')),
    value      TEXT NOT NULL DEFAULT '',
    timeframes TEXT[] NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_inbox_rules_channel ON inbox_channel_rules (channel_id);

-- One row per triggered alert, stored whether or not any channel matched.
CREATE TABLE IF NOT EXISTS inbox_notifications (
    id         BIGSERIAL PRIMARY KEY,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    source     TEXT NOT NULL,
    alert_id   TEXT,
    alert_name TEXT NOT NULL DEFAULT '',
    ticker     TEXT NOT NULL,
    pair       TEXT,
    stock_name TEXT NOT NULL DEFAULT '',
    timeframe  TEXT NOT NULL,
    exchange   TEXT NOT NULL DEFAULT '',
    economy    TEXT NOT NULL DEFAULT '',
    isin       TEXT NOT NULL DEFAULT '',
    conditions JSONB NOT NULL DEFAULT '[]'::jsonb,
    -- P6 (migration 016): starred rows are kept past retention; source
    -- 'system' rows (worker status events) carry their payload in system.
    starred_at TIMESTAMPTZ,
    system     JSONB,
    -- Migration 022: source 'screen' rows (viz's nightly screens) carry their
    -- result in screen; dedup_key names it, so a retry can't store it twice.
    screen     JSONB,
    dedup_key  TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_inbox_notifications_dedup_key ON inbox_notifications (dedup_key) WHERE dedup_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_inbox_notifications_created ON inbox_notifications (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_inbox_notifications_ticker ON inbox_notifications (ticker, id DESC);
CREATE INDEX IF NOT EXISTS idx_inbox_notifications_starred ON inbox_notifications (id DESC) WHERE starred_at IS NOT NULL;

-- Which channels each notification landed in.
CREATE TABLE IF NOT EXISTS inbox_deliveries (
    channel_id      UUID   NOT NULL REFERENCES inbox_channels(id) ON DELETE CASCADE,
    notification_id BIGINT NOT NULL REFERENCES inbox_notifications(id) ON DELETE CASCADE,
    PRIMARY KEY (channel_id, notification_id)
);
CREATE INDEX IF NOT EXISTS idx_inbox_deliveries_notification ON inbox_deliveries (notification_id);

-- Read position per view: scope is a channel UUID, or 'all'.
CREATE TABLE IF NOT EXISTS inbox_read_state (
    scope        TEXT PRIMARY KEY,
    last_read_id BIGINT NOT NULL DEFAULT 0,
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
