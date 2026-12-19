-- 028: the FX rates the reference loop stored on 2026-12-19 in the inverted
-- direction (apps/scheduler/internal/price/reference.go, migration 027's day).
-- It now keeps each currency's market-convention quote against the dollar
-- (EURUSD, GBPUSD, AUDUSD, NZDUSD; USDJPY, USDARS and so on for the rest):
-- FMP rounds the other direction to six decimal places (IDRUSD 0.000054, two
-- significant figures) and its ARSUSD was wrong in June 2024 (0.0007 while
-- USDARS was 905). These symbols are no listing's and nothing else wrote them;
-- price_ticker_changes notes the delete, so viz's copy drops them too.
-- Idempotent: a replay deletes nothing.
DELETE FROM daily_prices WHERE ticker IN (
  'ARSUSD','BRLUSD','CADUSD','CHFUSD','CLPUSD','CNYUSD','CZKUSD','DKKUSD','HKDUSD',
  'HUFUSD','IDRUSD','ILSUSD','INRUSD','ISKUSD','JPYUSD','KRWUSD','MXNUSD','MYRUSD',
  'NOKUSD','PLNUSD','SEKUSD','SGDUSD','THBUSD','TRYUSD','TWDUSD','ZARUSD');
DELETE FROM weekly_prices WHERE ticker IN (
  'ARSUSD','BRLUSD','CADUSD','CHFUSD','CLPUSD','CNYUSD','CZKUSD','DKKUSD','HKDUSD',
  'HUFUSD','IDRUSD','ILSUSD','INRUSD','ISKUSD','JPYUSD','KRWUSD','MXNUSD','MYRUSD',
  'NOKUSD','PLNUSD','SEKUSD','SGDUSD','THBUSD','TRYUSD','TWDUSD','ZARUSD');
DELETE FROM monthly_prices WHERE ticker IN (
  'ARSUSD','BRLUSD','CADUSD','CHFUSD','CLPUSD','CNYUSD','CZKUSD','DKKUSD','HKDUSD',
  'HUFUSD','IDRUSD','ILSUSD','INRUSD','ISKUSD','JPYUSD','KRWUSD','MXNUSD','MYRUSD',
  'NOKUSD','PLNUSD','SEKUSD','SGDUSD','THBUSD','TRYUSD','TWDUSD','ZARUSD');
