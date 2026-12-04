-- Data change requested 2026-12-04, after a review of every listed ticker
-- whose daily bars had stopped (checked against FMP's profile and history the
-- same day). Two parts, both keeping the stored price history.
--
-- 1. Six Korean stocks moved from KOSDAQ to KOSPI, so their .KQ symbols stopped
--    updating (some in 2023) while FMP carries them, history included, under
--    .KS. Each gets a .KS listing with the .KQ row's classification and figures
--    (same company, same ISIN), and alerts and portfolio entries follow it, as
--    in migration 012 (prod had none on 2026-12-04). The .KQ listing goes; its
--    bars stay. The .KS history is downloaded by the next price update: a
--    ticker with no stored bars gets the full fetch.
--
-- 2. 178 listings FMP reports as no longer trading (matured bond ETFs,
--    finished SPACs, takeovers, delistings), each stale for more than a week.
--    As in migration 017, only the stock_metadata row goes, so the daily runs
--    stop asking FMP for them and Breadth, the scanner and the filters stop
--    listing them. By exchange:
--   NASDAQ 60, NYSE 47, TOKYO 19, TORONTO 14, LONDON 10, HONG KONG 5, ASX 3,
--   KOREA 3, NYSE ARCA 3, XETRA 3, MILAN 2, TAIWAN 2, CBOE BZX 1, EURONEXT
--   AMSTERDAM 1, EURONEXT BRUSSELS 1, MALAYSIA 1, OMX NORDIC STOCKHOLM 1, SAO
--   PAULO 1, SIX SWISS 1
--    NWE and ET also stopped trading but are left listed: they're in a portfolio,
--    pending a decision on what replaces them.
--
-- Each symbol carries the date of its last stored daily bar at review time. A
-- symbol is left alone if it has a daily bar after that date (it came back), or,
-- for part 2, if an alert or a portfolio entry still uses it. Never fails and
-- is safe to re-run: once the rows are gone nothing matches, and on a fresh
-- database there are none. The runner applies the file in one transaction,
-- which the ON COMMIT DROP temp tables rely on.

-- 1. KOSDAQ → KOSPI moves.
CREATE TEMP TABLE kosdaq_to_kospi ON COMMIT DROP AS
SELECT v.old_symbol, v.new_symbol
FROM (VALUES
    ('022100.KQ', '022100.KS', DATE '2024-01-25'),
    ('030190.KQ', '030190.KS', DATE '2023-09-01'),
    ('034230.KQ', '034230.KS', DATE '2025-03-14'),
    ('066970.KQ', '066970.KS', DATE '2026-05-27'),
    ('090460.KQ', '090460.KS', DATE '2023-06-19'),
    ('108320.KQ', '108320.KS', DATE '2025-03-14')
) AS v (old_symbol, new_symbol, last_bar)
JOIN stock_metadata s ON s.symbol = v.old_symbol AND s.exchange = 'KOREA'
WHERE NOT EXISTS (SELECT 1 FROM daily_prices d WHERE d.ticker = v.old_symbol AND d.date > v.last_bar);

INSERT INTO stock_metadata (
    symbol, isin, name, exchange, country, asset_type,
    rbics_economy, rbics_sector, rbics_subsector,
    rbics_industry_group, rbics_industry, rbics_subindustry,
    closing_price, market_value, sales, avg_daily_volume, raw_payload,
    data_source, last_updated
)
SELECT f.new_symbol, s.isin, s.name, s.exchange, s.country, s.asset_type,
       s.rbics_economy, s.rbics_sector, s.rbics_subsector,
       s.rbics_industry_group, s.rbics_industry, s.rbics_subindustry,
       s.closing_price, s.market_value, s.sales, s.avg_daily_volume, s.raw_payload,
       'manual', NOW()
FROM kosdaq_to_kospi f
JOIN stock_metadata s ON s.symbol = f.old_symbol
ON CONFLICT (symbol) DO NOTHING;

UPDATE alerts a SET ticker = f.new_symbol
FROM kosdaq_to_kospi f WHERE a.ticker = f.old_symbol;
UPDATE alerts a SET ticker1 = f.new_symbol
FROM kosdaq_to_kospi f WHERE a.ticker1 = f.old_symbol;
UPDATE alerts a SET ticker2 = f.new_symbol
FROM kosdaq_to_kospi f WHERE a.ticker2 = f.old_symbol;

UPDATE portfolio_stocks p SET ticker = f.new_symbol
FROM kosdaq_to_kospi f
WHERE p.ticker = f.old_symbol
  AND NOT EXISTS (SELECT 1 FROM portfolio_stocks q
                  WHERE q.portfolio_id = p.portfolio_id AND q.ticker = f.new_symbol);
UPDATE portfolio_pairs p SET ticker1 = f.new_symbol
FROM kosdaq_to_kospi f
WHERE p.ticker1 = f.old_symbol AND p.ticker2 <> f.new_symbol
  AND NOT EXISTS (SELECT 1 FROM portfolio_pairs q
                  WHERE q.portfolio_id = p.portfolio_id AND q.ticker1 = f.new_symbol AND q.ticker2 = p.ticker2);
UPDATE portfolio_pairs p SET ticker2 = f.new_symbol
FROM kosdaq_to_kospi f
WHERE p.ticker2 = f.old_symbol AND p.ticker1 <> f.new_symbol
  AND NOT EXISTS (SELECT 1 FROM portfolio_pairs q
                  WHERE q.portfolio_id = p.portfolio_id AND q.ticker1 = p.ticker1 AND q.ticker2 = f.new_symbol);
DELETE FROM portfolio_stocks p USING kosdaq_to_kospi f WHERE p.ticker = f.old_symbol;
DELETE FROM portfolio_pairs  p USING kosdaq_to_kospi f WHERE p.ticker1 = f.old_symbol OR p.ticker2 = f.old_symbol;

DELETE FROM stock_metadata s USING kosdaq_to_kospi f WHERE s.symbol = f.old_symbol;

-- 2. Listings that stopped trading.
CREATE TEMP TABLE retired_listings ON COMMIT DROP AS
SELECT v.symbol, v.last_bar
FROM (VALUES
    ('EUR.AX', DATE '2026-11-08'),
    ('MFG.AX', DATE '2026-10-30'),
    ('QUB.AX', DATE '2026-08-03'),
    ('CETH', DATE '2026-05-18'),
    ('INPST.AS', DATE '2026-10-22'),
    ('COFB.BR', DATE '2026-07-03'),
    ('0232.HK', DATE '2026-10-12'),
    ('0853.HK', DATE '2026-09-29'),
    ('2172.HK', DATE '2026-09-28'),
    ('2252.HK', DATE '2026-09-25'),
    ('2555.HK', DATE '2026-11-09'),
    ('012510.KS', DATE '2026-07-14'),
    ('057050.KS', DATE '2026-07-21'),
    ('082640.KS', DATE '2026-08-28'),
    ('ANCR.L', DATE '2026-07-30'),
    ('BEZ.L', DATE '2026-10-02'),
    ('GHH.L', DATE '2026-10-16'),
    ('IPF.L', DATE '2026-08-04'),
    ('JTC.L', DATE '2026-08-20'),
    ('PCTN.L', DATE '2026-09-10'),
    ('PINE.L', DATE '2026-10-09'),
    ('SDR.L', DATE '2026-10-02'),
    ('SNR.L', DATE '2026-10-08'),
    ('TET.L', DATE '2026-07-02'),
    ('6114.KL', DATE '2026-10-27'),
    ('DAL.MI', DATE '2026-09-10'),
    ('TNXT.MI', DATE '2026-09-15'),
    ('APGE', DATE '2026-09-02'),
    ('ASRT', DATE '2026-06-29'),
    ('ATAI', DATE '2026-09-11'),
    ('ATII', DATE '2026-11-16'),
    ('BBCQ', DATE '2026-09-04'),
    ('BCAR', DATE '2026-09-24'),
    ('BLFS', DATE '2026-10-07'),
    ('BREZU', DATE '2026-06-10'),
    ('BRR', DATE '2026-10-20'),
    ('BSCP', DATE '2025-12-17'),
    ('BSJP', DATE '2025-12-17'),
    ('BWMN', DATE '2026-11-09'),
    ('CCIX', DATE '2026-08-04'),
    ('CCRN', DATE '2026-07-28'),
    ('CECO', DATE '2026-11-16'),
    ('CEPT', DATE '2026-07-01'),
    ('CNTA', DATE '2026-06-29'),
    ('CPRX', DATE '2026-07-21'),
    ('CRNX', DATE '2026-09-02'),
    ('DOMO', DATE '2026-10-20'),
    ('DYNC', DATE '2026-11-06'),
    ('EA', DATE '2026-08-10'),
    ('ESPR', DATE '2026-07-14'),
    ('FBRX', DATE '2026-08-28'),
    ('FTLB', DATE '2023-10-04'),
    ('IBOC', DATE '2026-11-16'),
    ('IBTF', DATE '2025-12-16'),
    ('IPFX', DATE '2026-11-23'),
    ('ISSC', DATE '2026-09-14'),
    ('KALV', DATE '2026-06-12'),
    ('LBRDK', DATE '2026-08-21'),
    ('LOKV', DATE '2026-06-22'),
    ('LPRO', DATE '2026-08-07'),
    ('MASI', DATE '2026-06-12'),
    ('MGPI', DATE '2026-11-24'),
    ('NATH', DATE '2026-10-27'),
    ('NCSM', DATE '2026-09-02'),
    ('NFBK', DATE '2026-07-28'),
    ('NHIC', DATE '2026-10-20'),
    ('NUVL', DATE '2026-07-21'),
    ('OLPX', DATE '2026-07-13'),
    ('PCRX', DATE '2026-11-18'),
    ('PSKY', DATE '2026-10-22'),
    ('QRVO', DATE '2026-10-02'),
    ('RAAQ', DATE '2026-07-01'),
    ('ROKU', DATE '2026-11-09'),
    ('SCVL', DATE '2026-08-31'),
    ('SKYT', DATE '2026-08-07'),
    ('SLP', DATE '2026-10-07'),
    ('SSSS', DATE '2026-08-12'),
    ('STRS', DATE '2026-09-03'),
    ('SVAC', DATE '2026-07-10'),
    ('TALK', DATE '2026-08-18'),
    ('TBPH', DATE '2026-09-25'),
    ('TBRG', DATE '2026-07-13'),
    ('TCBI', DATE '2026-11-09'),
    ('TOI', DATE '2026-08-31'),
    ('WALD', DATE '2026-10-15'),
    ('WBD', DATE '2026-10-05'),
    ('XOMA', DATE '2026-07-21'),
    ('ACA', DATE '2026-10-22'),
    ('ACH', DATE '2026-11-23'),
    ('ACVA', DATE '2026-10-16'),
    ('ARI', DATE '2026-11-19'),
    ('ATKR', DATE '2026-10-16'),
    ('AVNS', DATE '2026-07-24'),
    ('BBBY', DATE '2026-08-17'),
    ('BIPC', DATE '2026-11-20'),
    ('BLD', DATE '2026-07-02'),
    ('BZH', DATE '2026-10-19'),
    ('CBZ', DATE '2026-10-30'),
    ('CCO', DATE '2026-10-15'),
    ('CWAN', DATE '2026-07-02'),
    ('DBRG', DATE '2026-09-29'),
    ('DDS', DATE '2026-11-10'),
    ('EEX', DATE '2026-07-14'),
    ('FDP', DATE '2026-07-23'),
    ('GBTG', DATE '2026-09-29'),
    ('GETY', DATE '2026-11-16'),
    ('GTLS', DATE '2026-07-16'),
    ('HLX', DATE '2026-09-28'),
    ('ITGR', DATE '2026-11-16'),
    ('JHG', DATE '2026-07-02'),
    ('KVUE', DATE '2026-10-30'),
    ('KW', DATE '2026-06-15'),
    ('LC', DATE '2026-07-14'),
    ('LEG', DATE '2026-08-27'),
    ('LXFR', DATE '2026-11-18'),
    ('MDV', DATE '2026-08-11'),
    ('MSGS', DATE '2026-11-24'),
    ('OBK', DATE '2026-11-10'),
    ('PRA', DATE '2026-07-02'),
    ('RAMP', DATE '2026-10-30'),
    ('RMAX', DATE '2026-08-24'),
    ('SEM', DATE '2026-06-30'),
    ('SILA', DATE '2026-06-30'),
    ('SKLZ', DATE '2026-07-10'),
    ('STEL', DATE '2026-06-30'),
    ('SUN', DATE '2026-11-06'),
    ('TMHC', DATE '2026-07-23'),
    ('TWO', DATE '2026-08-24'),
    ('USAC', DATE '2026-10-05'),
    ('UTZ', DATE '2026-11-19'),
    ('VACI', DATE '2026-10-01'),
    ('WBS', DATE '2026-08-20'),
    ('WEAV', DATE '2026-10-23'),
    ('WSR', DATE '2026-07-13'),
    ('IBDQ', DATE '2025-12-16'),
    ('SHNY', DATE '2026-11-18'),
    ('SPLG', DATE '2026-06-18'),
    ('CINT.ST', DATE '2026-08-13'),
    ('NEOE3.SA', DATE '2026-06-01'),
    ('COPN.SW', DATE '2026-09-08'),
    ('1623.TW', DATE '2026-07-24'),
    ('2867.TW', DATE '2026-09-11'),
    ('1909.T', DATE '2026-09-14'),
    ('1948.T', DATE '2026-09-30'),
    ('2540.T', DATE '2026-06-17'),
    ('3271.T', DATE '2026-07-28'),
    ('3294.T', DATE '2026-06-12'),
    ('3480.T', DATE '2026-09-01'),
    ('4449.T', DATE '2026-07-22'),
    ('4800.T', DATE '2026-09-30'),
    ('4974.T', DATE '2026-06-12'),
    ('5202.T', DATE '2026-09-30'),
    ('6197.T', DATE '2026-08-05'),
    ('6486.T', DATE '2026-09-30'),
    ('6670.T', DATE '2026-06-15'),
    ('7240.T', DATE '2026-09-30'),
    ('8141.T', DATE '2026-10-29'),
    ('8283.T', DATE '2026-08-10'),
    ('8289.T', DATE '2026-06-29'),
    ('9338.T', DATE '2026-06-15'),
    ('9508.T', DATE '2026-10-23'),
    ('AII.TO', DATE '2026-07-31'),
    ('ARX.TO', DATE '2026-09-09'),
    ('ASCU.TO', DATE '2026-06-29'),
    ('BLN.TO', DATE '2026-07-03'),
    ('BLX.TO', DATE '2026-08-17'),
    ('GTWO.TO', DATE '2026-08-04'),
    ('HQD.TO', DATE '2025-02-14'),
    ('ISC.TO', DATE '2026-07-07'),
    ('LB.TO', DATE '2026-11-09'),
    ('OLA.TO', DATE '2026-08-05'),
    ('RUP.TO', DATE '2026-06-18'),
    ('SES.TO', DATE '2026-09-04'),
    ('TXG.TO', DATE '2026-11-09'),
    ('URC.TO', DATE '2026-07-28'),
    ('ACT.DE', DATE '2026-10-13'),
    ('KCO.DE', DATE '2026-08-12'),
    ('PFSE.DE', DATE '2026-11-02')
) AS v (symbol, last_bar);

DELETE FROM stock_metadata s
USING retired_listings r
WHERE s.symbol = r.symbol
  AND NOT EXISTS (SELECT 1 FROM daily_prices d WHERE d.ticker = r.symbol AND d.date > r.last_bar)
  AND NOT EXISTS (SELECT 1 FROM alerts a
                  WHERE a.ticker = r.symbol OR a.ticker1 = r.symbol OR a.ticker2 = r.symbol)
  AND NOT EXISTS (SELECT 1 FROM portfolio_stocks p WHERE p.ticker = r.symbol)
  AND NOT EXISTS (SELECT 1 FROM portfolio_pairs p WHERE p.ticker1 = r.symbol OR p.ticker2 = r.symbol);
