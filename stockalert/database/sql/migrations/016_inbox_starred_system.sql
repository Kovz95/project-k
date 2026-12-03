-- In-app alert channels, P6 (docs/IN_APP_ALERT_CHANNELS_PLAN.md).
-- Starred notifications (kept past retention) and worker status events for
-- "System" channels. New nullable columns and a widened CHECK, so it's
-- instant. Idempotent, so it is safe to replay.

ALTER TABLE inbox_notifications ADD COLUMN IF NOT EXISTS starred_at TIMESTAMPTZ;
-- Payload of a source = 'system' row: {"kind","level","title","lines"}.
ALTER TABLE inbox_notifications ADD COLUMN IF NOT EXISTS system JSONB;
CREATE INDEX IF NOT EXISTS idx_inbox_notifications_starred
    ON inbox_notifications (id DESC) WHERE starred_at IS NOT NULL;

-- 'system' rules route worker status events; value = the lowest level shown
-- (info | warning | error).
ALTER TABLE inbox_channel_rules DROP CONSTRAINT IF EXISTS inbox_channel_rules_kind_check;
ALTER TABLE inbox_channel_rules ADD CONSTRAINT inbox_channel_rules_kind_check
    CHECK (kind IN ('condition', 'ticker', 'pair', 'portfolio', 'all', 'system'));
