-- Price depth, step 1 (reit-viz/docs/one-price-source-plan.md), 2026-12-17.
--
-- 1. price_ticker_changes: per ticker, when its stored daily, weekly or monthly
--    bars or its dividends last changed. Statement triggers keep it, so every
--    writer is covered (the worker, price_service's manual update, alert_service,
--    migrations) without any of them knowing. A copy of the prices (viz's mirror,
--    step 4) reads the tickers changed since its last sync and then their rows
--    with a newer updated_at. A delete also moves deleted_at and history_version:
--    a copy can't see a deleted row, so it fetches that ticker again whole.
--    changed_at is the writing transaction's start (now()), so a reader must
--    re-read a margin before its cursor: a transaction that started earlier may
--    commit later.
-- 2. dividends: FMP's dividend history, one row per ticker and ex-dividend date.
--
-- Safe to re-run: IF NOT EXISTS, CREATE OR REPLACE.

CREATE TABLE IF NOT EXISTS price_ticker_changes (
    ticker          TEXT        PRIMARY KEY,
    changed_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_at      TIMESTAMPTZ,
    history_version BIGINT      NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_price_ticker_changes_changed
    ON price_ticker_changes (changed_at);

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

-- Rows inserted or updated by one statement: their tickers changed.
CREATE OR REPLACE FUNCTION note_price_writes() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO price_ticker_changes AS c (ticker, changed_at)
    SELECT DISTINCT n.ticker, now() FROM new_rows n ORDER BY 1 -- one lock order for every statement
    ON CONFLICT (ticker) DO UPDATE SET changed_at = EXCLUDED.changed_at;
    RETURN NULL;
END
$$;

-- Rows deleted by one statement: their tickers lost history.
CREATE OR REPLACE FUNCTION note_price_deletes() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO price_ticker_changes AS c (ticker, changed_at, deleted_at, history_version)
    SELECT DISTINCT o.ticker, now(), now(), 1 FROM old_rows o ORDER BY 1
    ON CONFLICT (ticker) DO UPDATE SET
        changed_at      = EXCLUDED.changed_at,
        deleted_at      = EXCLUDED.deleted_at,
        history_version = c.history_version + 1;
    RETURN NULL;
END
$$;

-- One trigger per table and event: a trigger with transition tables takes one
-- event. INSERT ... ON CONFLICT DO UPDATE fires both the insert and the update
-- trigger, each with its own rows.
CREATE OR REPLACE TRIGGER daily_prices_noted_ins AFTER INSERT ON daily_prices
    REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION note_price_writes();
CREATE OR REPLACE TRIGGER daily_prices_noted_upd AFTER UPDATE ON daily_prices
    REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION note_price_writes();
CREATE OR REPLACE TRIGGER daily_prices_noted_del AFTER DELETE ON daily_prices
    REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION note_price_deletes();

CREATE OR REPLACE TRIGGER weekly_prices_noted_ins AFTER INSERT ON weekly_prices
    REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION note_price_writes();
CREATE OR REPLACE TRIGGER weekly_prices_noted_upd AFTER UPDATE ON weekly_prices
    REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION note_price_writes();
CREATE OR REPLACE TRIGGER weekly_prices_noted_del AFTER DELETE ON weekly_prices
    REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION note_price_deletes();

CREATE OR REPLACE TRIGGER monthly_prices_noted_ins AFTER INSERT ON monthly_prices
    REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION note_price_writes();
CREATE OR REPLACE TRIGGER monthly_prices_noted_upd AFTER UPDATE ON monthly_prices
    REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION note_price_writes();
CREATE OR REPLACE TRIGGER monthly_prices_noted_del AFTER DELETE ON monthly_prices
    REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION note_price_deletes();

-- A dividend deleted (rare: FMP dropped one) is a lost row like a bar: the
-- ticker is fetched again whole.
CREATE OR REPLACE TRIGGER dividends_noted_ins AFTER INSERT ON dividends
    REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION note_price_writes();
CREATE OR REPLACE TRIGGER dividends_noted_upd AFTER UPDATE ON dividends
    REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION note_price_writes();
CREATE OR REPLACE TRIGGER dividends_noted_del AFTER DELETE ON dividends
    REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION note_price_deletes();
