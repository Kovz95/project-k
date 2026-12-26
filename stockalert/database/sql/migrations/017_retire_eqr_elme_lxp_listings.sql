-- Data change requested 2026-12-04: retire three listings that stopped trading,
-- keeping their price history.
--
--   EQR   Equity Residential: merged with AvalonBay into Vivmark Residential
--         (VMRK, migration 011), closed 2026-08-17. FMP serves EQR's history
--         as VMRK's, so the stored VMRK bars repeat EQR's from 2023-12-06 to
--         EQR's last bar (2026-09-04): with both listed, every group holding
--         them (Breadth's Apartment Equity REITs) counted the company twice.
--   ELME  Elme Communities: liquidated; NYSE suspended 2026-10-23, dissolved
--         2026-11-06 (last bar 2026-11-05).
--   LXP   LXP Industrial Trust: bought for cash by Brookfield and CPP
--         Investments; last bar 2026-11-03.
--
-- Unlike migration 011 (and PriceService.DeleteTicker), only the stock_metadata
-- row goes: daily, weekly, monthly and hourly bars, move stats and audit rows
-- stay, so the history remains readable (Price Database, charts) while the
-- daily runs stop asking FMP for the symbol and Breadth, the scanner and the
-- filters stop listing it. Their one alert each was dealt with first (EQR's
-- moved to VMRK, LXP's deleted, through AlertService on 2026-12-04); a symbol
-- that still has an alert is left listed, so no alert loses its listing.
--
-- Never fails and is safe to re-run: once the rows are gone nothing matches,
-- and on a fresh database there are none.

DELETE FROM stock_metadata s
WHERE s.symbol IN ('EQR', 'ELME', 'LXP')
  AND NOT EXISTS (
      SELECT 1 FROM alerts a
      WHERE a.ticker = s.symbol OR a.ticker1 = s.symbol OR a.ticker2 = s.symbol
  );
