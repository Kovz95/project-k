-- Price depth, step 1 part B (reit-viz/docs/one-price-source-plan.md), 2026-12-17.
--
-- hourly_prices, weekly_prices and monthly_prices each had an index on
-- (ticker, x DESC) beside their primary key on (ticker, x): the same columns,
-- which a btree reads either way, so every query the second one served the
-- primary key serves as well. They held 932 MB on prod (hourly 774, weekly 140,
-- monthly 18) and were written on every bar. daily_prices' (date DESC) index is
-- a different column and stays.
--
-- Safe to re-run: IF EXISTS.

DROP INDEX IF EXISTS idx_hourly_prices_ticker_datetime;
DROP INDEX IF EXISTS idx_weekly_prices_ticker_week;
DROP INDEX IF EXISTS idx_monthly_prices_ticker_month;
