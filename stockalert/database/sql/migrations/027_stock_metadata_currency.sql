-- One price source, step 5 part 3 (reit-viz/docs/one-price-source-plan.md), 2026-12-19.
--
-- stock_metadata.currency: the currency a listing's prices are quoted in, as FMP's
-- company profile writes it ("USD", "JPY", and the minor units "GBp" for London's
-- pence, "ZAc" for Johannesburg's cents, "ILA" for Tel Aviv's agorot). The worker
-- fills it from FMP's profiles once a week (apps/scheduler/internal/price/
-- reference.go); viz reads it to convert a listing's turnover to dollars (ADV),
-- through the FX rates the same file keeps. NULL until then, and for a listing
-- FMP has no profile for.
--
-- Safe to re-run: IF NOT EXISTS.

ALTER TABLE stock_metadata ADD COLUMN IF NOT EXISTS currency TEXT;
