-- Data change requested 2026-12-05: SUPN's listing name follows the company.
--
-- Supernus Pharmaceuticals and Indivior merged in November 2026 into Supernus,
-- Inc. (NASDAQ: SUPN), legally Indivior's company renamed (FMP's SUPN profile
-- carries Indivior's CIK and ISIN), which is why FMP serves Indivior's price
-- history as SUPN's (INDV was retired by migration 019). Only the name changes;
-- the row's other fields are as the FactSet universe refresh last wrote them.
--
-- Changes the name only while it is still the old one, so a later refresh's
-- name is never overwritten. Never fails and is safe to re-run.

UPDATE stock_metadata
SET name = 'Supernus, Inc.', last_updated = NOW()
WHERE symbol = 'SUPN'
  AND name = 'Supernus Pharmaceuticals, Inc.';
