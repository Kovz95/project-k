-- Add timestamp-leading indexes on alert_audits.
--
-- The only pre-existing index was idx_alert_audits_ticker_ts (ticker, timestamp),
-- which cannot serve the dashboard/audit analytics queries that filter on
-- timestamp (and often alert_triggered) without a ticker prefix — those were
-- sequential scans over an ever-growing, high-write table, degrading the
-- homepage dashboard continuously as data accumulates.
--
-- idx_alert_audits_ts serves the time-window scans (GROUP BY day, COUNT over a
-- window). idx_alert_audits_triggered_ts is a partial index for the
-- trigger-count-by-day path (WHERE alert_triggered = true).
--
-- Idempotent (IF NOT EXISTS). Built non-CONCURRENTLY because the migration
-- runner wraps each file in a transaction; this runs at service startup before
-- the process begins serving, so the brief write lock does not affect live
-- traffic.

CREATE INDEX IF NOT EXISTS idx_alert_audits_ts
    ON alert_audits (timestamp DESC);

CREATE INDEX IF NOT EXISTS idx_alert_audits_triggered_ts
    ON alert_audits (timestamp DESC)
    WHERE alert_triggered;
