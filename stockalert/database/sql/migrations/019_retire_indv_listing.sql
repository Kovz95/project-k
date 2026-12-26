-- Data change requested 2026-12-05: retire INDV, keeping its price history.
--
--   INDV  Indivior: combined with Supernus Pharmaceuticals under the Supernus
--         name and ticker (deal announced 2026-08-28). FMP marks INDV as no
--         longer trading (its quote stops at 2026-11-02, its history now comes
--         back empty) and serves the company's history as SUPN's. The stored
--         INDV and SUPN dailies match on every day from 2026-07-15 to INDV's
--         last bar (2026-11-30) except 2026-10-05, so with both listed every
--         group holding them counted the company twice, as with EQR and VMRK
--         (migration 017). SUPN stays listed.
--
-- As in migrations 017 and 018, only the stock_metadata row goes: daily,
-- weekly, monthly and hourly bars, move stats and audit rows stay, so the
-- history remains readable (Price Database, charts) while the daily runs stop
-- asking FMP for the symbol and Breadth, the scanner and the filters stop
-- listing it. Prod had no alert or portfolio entry on INDV on 2026-12-05; one
-- added since leaves it listed, as does a daily bar after 2026-11-30 (it came
-- back).
--
-- Never fails and is safe to re-run: once the row is gone nothing matches, and
-- on a fresh database there is none.

DELETE FROM stock_metadata s
WHERE s.symbol = 'INDV'
  AND NOT EXISTS (SELECT 1 FROM daily_prices d WHERE d.ticker = s.symbol AND d.date > DATE '2026-11-30')
  AND NOT EXISTS (SELECT 1 FROM alerts a
                  WHERE a.ticker = s.symbol OR a.ticker1 = s.symbol OR a.ticker2 = s.symbol)
  AND NOT EXISTS (SELECT 1 FROM portfolio_stocks p WHERE p.ticker = s.symbol)
  AND NOT EXISTS (SELECT 1 FROM portfolio_pairs p WHERE p.ticker1 = s.symbol OR p.ticker2 = s.symbol);
