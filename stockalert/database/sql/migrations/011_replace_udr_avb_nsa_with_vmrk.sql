-- Data change requested 2026-12-01: drop UDR, AVB and NSA and add one stock in
-- their place, VMRK (Vivmark Residential), classified like UDR (exchange,
-- country, asset type and all six RBICS levels).
--
-- The deletes match PriceService.DeleteTicker (the Stock Database page's
-- "Delete ticker"), plus portfolio pairs that use one of the three. Alerts on
-- the three tickers are deleted, not moved to VMRK.
--
-- Never fails and is safe to re-run: on a database without UDR (a fresh one)
-- the insert copies nothing and the deletes match no rows; an existing VMRK row
-- is left as it is. The runner applies the file in one transaction.

INSERT INTO stock_metadata (
    symbol, name, exchange, country, asset_type,
    rbics_economy, rbics_sector, rbics_subsector,
    rbics_industry_group, rbics_industry, rbics_subindustry,
    data_source, last_updated
)
SELECT 'VMRK', 'Vivmark Residential', exchange, country, asset_type,
       rbics_economy, rbics_sector, rbics_subsector,
       rbics_industry_group, rbics_industry, rbics_subindustry,
       'manual', NOW()
FROM stock_metadata
WHERE symbol = 'UDR'
ON CONFLICT (symbol) DO NOTHING;

DELETE FROM portfolio_stocks  WHERE ticker IN ('UDR', 'AVB', 'NSA');
DELETE FROM portfolio_pairs   WHERE ticker1 IN ('UDR', 'AVB', 'NSA') OR ticker2 IN ('UDR', 'AVB', 'NSA');
DELETE FROM alert_audits      WHERE ticker IN ('UDR', 'AVB', 'NSA');
DELETE FROM alerts            WHERE ticker IN ('UDR', 'AVB', 'NSA');
DELETE FROM alerts            WHERE ticker1 IN ('UDR', 'AVB', 'NSA') OR ticker2 IN ('UDR', 'AVB', 'NSA');
DELETE FROM daily_move_stats  WHERE ticker IN ('UDR', 'AVB', 'NSA');
DELETE FROM daily_prices      WHERE ticker IN ('UDR', 'AVB', 'NSA');
DELETE FROM hourly_prices     WHERE ticker IN ('UDR', 'AVB', 'NSA');
DELETE FROM weekly_prices     WHERE ticker IN ('UDR', 'AVB', 'NSA');
DELETE FROM monthly_prices    WHERE ticker IN ('UDR', 'AVB', 'NSA');
DELETE FROM continuous_prices WHERE symbol IN ('UDR', 'AVB', 'NSA');
DELETE FROM futures_metadata  WHERE symbol IN ('UDR', 'AVB', 'NSA');
DELETE FROM ticker_metadata   WHERE ticker IN ('UDR', 'AVB', 'NSA');
DELETE FROM stock_metadata    WHERE symbol IN ('UDR', 'AVB', 'NSA');
