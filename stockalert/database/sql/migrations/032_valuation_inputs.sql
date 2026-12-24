-- Valuation alerts, step V1 (reit-viz/docs/valuation-alerts-and-lists-plan.md), 2026-12-24.
--
-- What viz sends for each workbook name so the alert engine can read its
-- valuations on its own bars (stockalert/indicator/valuation.go): per series key,
-- the figure the close is divided by on each day viz has, k = close / multiple
-- (kind per_close) or yield * close (kind over_close). The engine's
-- valuation(key='p_ffo_fy1') is close / k (k / close for a yield). price_service's
-- PutValuationInputs writes both tables, a name at a time and whole
-- (apps/grpc/price_service/valuation_inputs.go); nothing else does.
--
-- valuation_days: one row per name (the alert symbol). days: its days, as days
-- since 1970-01-01, ascending; every series' k is aligned to them.
-- estimates_as_of: the workbook's day (a reading says "estimates as of" it).
-- sent_through: the last day viz had; a bar after it keeps the last k for 7 days.
-- digest: viz's digest of what it sent, so it sends a name again only when it moved.
--
-- valuation_inputs: one row per name and series key. k: NaN where the series has
-- no value on that day. Deleting a name's days row deletes its series.
--
-- Safe to re-run: IF NOT EXISTS.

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
