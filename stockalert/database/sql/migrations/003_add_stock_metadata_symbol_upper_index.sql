-- Supports SQL-side market-data filtering of alerts (RBICS / asset type / ETF).
--
-- Alerts join to stock_metadata on a case-insensitive symbol that may carry a
-- country suffix, so the predicate is
--   upper(m.symbol) IN (upper(a.ticker), upper(base), upper(base) || '-US')
-- which the stock_metadata primary key on `symbol` cannot serve. Without this
-- index the planner nested-loops two sequential scans: measured at 19,949 ms
-- (42.4M rows discarded) on 29,424 alerts x 11,235 metadata rows, versus
-- 47.7 ms with it.
CREATE INDEX IF NOT EXISTS idx_stock_metadata_symbol_upper
    ON stock_metadata (upper(symbol));
