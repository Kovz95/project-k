-- Futures (reit-viz/docs/futures-plan.md), 2026-12-26.
--
-- The 40 futures FMP publishes as commodity symbols become listings on the
-- exchange FUTURES (calendar/futures.go), so the jobs, alerts and the scanner
-- take them like any other listing. Each is one continuous front-month series.
-- asset_type is 'Future': viz's Global Universe, and what filters on stocks or
-- ETFs, leaves them out. currency USX is US cents.
--
-- A few may already have bars, kept because someone charted them
-- (kept_series), judged on a calendar that isn't theirs: it stored FMP's holiday
-- copies of the next session. For a symbol listed here for the first time those
-- bars go, and the worker downloads its whole history again within minutes of
-- starting (apps/scheduler/internal/price/kept.go, SeedFutures).
--
-- Safe to re-run: a symbol already on FUTURES matches nothing.

CREATE TEMP TABLE new_futures ON COMMIT DROP AS
SELECT v.symbol, v.name, v.currency
FROM (VALUES
    ('ESUSD', 'E-Mini S&P 500', 'USD'),
    ('NQUSD', 'E-Mini Nasdaq 100', 'USD'),
    ('YMUSD', 'E-Mini Dow Jones', 'USD'),
    ('RTYUSD', 'E-Mini Russell 2000', 'USD'),
    ('ZTUSD', '2-Year Treasury Note', 'USD'),
    ('ZFUSD', '5-Year Treasury Note', 'USD'),
    ('ZNUSD', '10-Year Treasury Note', 'USD'),
    ('ZBUSD', '30-Year Treasury Bond', 'USD'),
    ('ZQUSD', '30-Day Fed Funds', 'USD'),
    ('DXUSD', 'US Dollar Index', 'USD'),
    ('CLUSD', 'Crude Oil WTI', 'USD'),
    ('BZUSD', 'Brent Crude Oil', 'USD'),
    ('NGUSD', 'Natural Gas', 'USD'),
    ('RBUSD', 'RBOB Gasoline', 'USD'),
    ('HOUSD', 'Heating Oil', 'USD'),
    ('GCUSD', 'Gold', 'USD'),
    ('MGCUSD', 'Micro Gold', 'USD'),
    ('SIUSD', 'Silver', 'USD'),
    ('SILUSD', 'Micro Silver', 'USD'),
    ('HGUSD', 'Copper', 'USD'),
    ('PLUSD', 'Platinum', 'USD'),
    ('PAUSD', 'Palladium', 'USD'),
    ('ALIUSD', 'Aluminum', 'USD'),
    ('ZCUSX', 'Corn', 'USX'),
    ('KEUSX', 'KC Wheat', 'USX'),
    ('ZSUSX', 'Soybeans', 'USX'),
    ('ZMUSD', 'Soybean Meal', 'USD'),
    ('ZLUSX', 'Soybean Oil', 'USX'),
    ('ZOUSX', 'Oats', 'USX'),
    ('ZRUSD', 'Rough Rice', 'USD'),
    ('LEUSX', 'Live Cattle', 'USX'),
    ('GFUSX', 'Feeder Cattle', 'USX'),
    ('HEUSX', 'Lean Hogs', 'USX'),
    ('DCUSD', 'Class III Milk', 'USD'),
    ('KCUSX', 'Coffee', 'USX'),
    ('CCUSD', 'Cocoa', 'USD'),
    ('SBUSX', 'Sugar', 'USX'),
    ('CTUSX', 'Cotton', 'USX'),
    ('OJUSX', 'Orange Juice', 'USX'),
    ('LBUSD', 'Lumber', 'USD')
) AS v (symbol, name, currency)
WHERE NOT EXISTS (SELECT 1 FROM stock_metadata s WHERE s.symbol = v.symbol AND s.exchange = 'FUTURES');

INSERT INTO stock_metadata (symbol, name, exchange, country, asset_type, currency, data_source, last_updated)
SELECT symbol, name, 'FUTURES', 'UNITED STATES', 'Future', currency, 'manual', NOW()
FROM new_futures
ON CONFLICT (symbol) DO UPDATE
SET name = EXCLUDED.name, exchange = EXCLUDED.exchange, country = EXCLUDED.country,
    asset_type = EXCLUDED.asset_type, currency = EXCLUDED.currency, last_updated = NOW();

DELETE FROM kept_series    t USING new_futures f WHERE t.symbol = f.symbol;
DELETE FROM hourly_fills   t USING new_futures f WHERE t.ticker = f.symbol;
DELETE FROM hourly_prices  t USING new_futures f WHERE t.ticker = f.symbol;
DELETE FROM daily_prices   t USING new_futures f WHERE t.ticker = f.symbol;
DELETE FROM weekly_prices  t USING new_futures f WHERE t.ticker = f.symbol;
DELETE FROM monthly_prices t USING new_futures f WHERE t.ticker = f.symbol;
