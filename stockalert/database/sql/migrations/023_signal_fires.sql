-- Which signal fired, kept for good
-- (reit-viz/docs/signal-performance-and-direction-ranks-plan.md, Step 1).
-- One row per trigger and signal: "RSI under 30 or over 70" writes the side that
-- was met. No foreign key to alerts: a signal's record outlives the alert, the
-- trigger log ("Clear audit data") and the Inbox (90 days).
-- A migration that renames a ticker has to rename it here too.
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
