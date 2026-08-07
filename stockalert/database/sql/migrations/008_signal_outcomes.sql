-- Realized forward-return outcomes for triggered alerts (signal performance).
-- One row per (triggered alert_audit, horizon): the close on the trigger day vs
-- N trading days later, and the resulting return. Populated incrementally by
-- AlertService.GetSignalPerformance.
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
