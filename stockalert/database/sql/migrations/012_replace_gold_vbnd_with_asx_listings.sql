-- Data change requested 2026-12-03: GOLD and VBND are stored as ASX ETFs, but
-- on FMP those bare symbols are US securities (GOLD = Gold.com, Inc. on NYSE;
-- VBND = Vident U.S. Bond Strategy ETF on NYSE American). Their price history
-- was the wrong security, and a session behind every ASX run. The ASX listings
-- the metadata describes are GOLD.AX (Global X Physical Gold) and VBND.AX
-- (Vanguard Global Aggregate Bond Index (Hedged) ETF).
--
-- Each new symbol keeps the old row's classification (exchange, country, asset
-- type, all six RBICS levels) with its own name and ISIN from FMP's profile.
-- Figures that described the US security (closing price, market value, sales,
-- volume, raw payload) are not copied. Alerts and portfolio entries move to the
-- new symbol (there were none on 2026-12-03). The old symbol's prices, move
-- stats, signal outcomes and audit rows are the US security's and are deleted,
-- as PriceService.DeleteTicker would. The ASX history is downloaded by the next
-- price update: a ticker with no stored bars gets the full fetch.
--
-- Only symbols whose row is labelled ASX are touched, so a database where GOLD
-- or VBND is the US listing is left alone. Never fails and is safe to re-run:
-- once the old row is gone nothing matches. The runner applies the file in one
-- transaction, which the ON COMMIT DROP temp table relies on.

CREATE TEMP TABLE asx_symbol_fix ON COMMIT DROP AS
SELECT v.old_symbol, v.new_symbol, v.new_name, v.new_isin
FROM (VALUES
    ('GOLD', 'GOLD.AX', 'Global X Physical Gold Structured', 'AU00000GOLD7'),
    ('VBND', 'VBND.AX', 'Vanguard Global Aggregate Bond Index (Hedged) ETF', 'AU00000VBND9')
) AS v (old_symbol, new_symbol, new_name, new_isin)
JOIN stock_metadata s ON s.symbol = v.old_symbol AND s.exchange = 'ASX';

INSERT INTO stock_metadata (
    symbol, isin, name, exchange, country, asset_type,
    rbics_economy, rbics_sector, rbics_subsector,
    rbics_industry_group, rbics_industry, rbics_subindustry,
    data_source, last_updated
)
SELECT f.new_symbol, f.new_isin, f.new_name, s.exchange, s.country, s.asset_type,
       s.rbics_economy, s.rbics_sector, s.rbics_subsector,
       s.rbics_industry_group, s.rbics_industry, s.rbics_subindustry,
       'manual', NOW()
FROM asx_symbol_fix f
JOIN stock_metadata s ON s.symbol = f.old_symbol
ON CONFLICT (symbol) DO NOTHING;

-- Alerts follow the listing.
UPDATE alerts a SET ticker = f.new_symbol, stock_name = f.new_name
FROM asx_symbol_fix f WHERE a.ticker = f.old_symbol;
UPDATE alerts a SET ticker1 = f.new_symbol
FROM asx_symbol_fix f WHERE a.ticker1 = f.old_symbol;
UPDATE alerts a SET ticker2 = f.new_symbol
FROM asx_symbol_fix f WHERE a.ticker2 = f.old_symbol;

-- Portfolio entries follow too, unless the portfolio already holds the new
-- symbol (or the pair would become the new symbol against itself); those
-- leftovers are dropped below.
UPDATE portfolio_stocks p SET ticker = f.new_symbol
FROM asx_symbol_fix f
WHERE p.ticker = f.old_symbol
  AND NOT EXISTS (SELECT 1 FROM portfolio_stocks q
                  WHERE q.portfolio_id = p.portfolio_id AND q.ticker = f.new_symbol);
UPDATE portfolio_pairs p SET ticker1 = f.new_symbol
FROM asx_symbol_fix f
WHERE p.ticker1 = f.old_symbol AND p.ticker2 <> f.new_symbol
  AND NOT EXISTS (SELECT 1 FROM portfolio_pairs q
                  WHERE q.portfolio_id = p.portfolio_id AND q.ticker1 = f.new_symbol AND q.ticker2 = p.ticker2);
UPDATE portfolio_pairs p SET ticker2 = f.new_symbol
FROM asx_symbol_fix f
WHERE p.ticker2 = f.old_symbol AND p.ticker1 <> f.new_symbol
  AND NOT EXISTS (SELECT 1 FROM portfolio_pairs q
                  WHERE q.portfolio_id = p.portfolio_id AND q.ticker1 = p.ticker1 AND q.ticker2 = f.new_symbol);
DELETE FROM portfolio_stocks p USING asx_symbol_fix f WHERE p.ticker = f.old_symbol;
DELETE FROM portfolio_pairs  p USING asx_symbol_fix f WHERE p.ticker1 = f.old_symbol OR p.ticker2 = f.old_symbol;

-- Everything recorded under the old symbol is the US security's.
DELETE FROM alert_audits      t USING asx_symbol_fix f WHERE t.ticker = f.old_symbol;
DELETE FROM signal_outcomes   t USING asx_symbol_fix f WHERE t.ticker = f.old_symbol;
DELETE FROM daily_move_stats  t USING asx_symbol_fix f WHERE t.ticker = f.old_symbol;
DELETE FROM daily_prices      t USING asx_symbol_fix f WHERE t.ticker = f.old_symbol;
DELETE FROM hourly_prices     t USING asx_symbol_fix f WHERE t.ticker = f.old_symbol;
DELETE FROM weekly_prices     t USING asx_symbol_fix f WHERE t.ticker = f.old_symbol;
DELETE FROM monthly_prices    t USING asx_symbol_fix f WHERE t.ticker = f.old_symbol;
DELETE FROM continuous_prices t USING asx_symbol_fix f WHERE t.symbol = f.old_symbol;
DELETE FROM futures_metadata  t USING asx_symbol_fix f WHERE t.symbol = f.old_symbol;
DELETE FROM ticker_metadata   t USING asx_symbol_fix f WHERE t.ticker = f.old_symbol;
DELETE FROM stock_metadata    t USING asx_symbol_fix f WHERE t.symbol = f.old_symbol;
