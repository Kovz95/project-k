-- In-app alert channels (docs/IN_APP_ALERT_CHANNELS_PLAN.md, P1).
-- Triggered alerts are stored here alongside the Discord send, so the app can
-- show them in user-managed channels. New tables only, so the migration is
-- instant. Idempotent so it is safe to replay against existing databases.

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

-- Economy routing (exclusive): one channel per (route key, timeframe), the
-- in-app version of discord_channels_config's channel_mappings_{tf}.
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
    kind       TEXT NOT NULL CHECK (kind IN ('condition', 'ticker', 'pair', 'portfolio', 'all')),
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
    conditions JSONB NOT NULL DEFAULT '[]'::jsonb
);
CREATE INDEX IF NOT EXISTS idx_inbox_notifications_created ON inbox_notifications (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_inbox_notifications_ticker ON inbox_notifications (ticker, id DESC);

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
