-- Adds the mixed-timeframe audit marker.
--
-- This repository does not currently have numbered SQL migration files, so this
-- file starts the database/sql/migrations sequence at 001. The column is added
-- with NOT NULL DEFAULT FALSE in one statement; PostgreSQL backfills existing
-- alert_audits rows to false as part of the DDL.
--
-- Verification:
--   SELECT COUNT(*) FROM alert_audits WHERE is_mixed_timeframe IS NULL;
-- Expected result: 0

ALTER TABLE alert_audits
  ADD COLUMN is_mixed_timeframe BOOLEAN NOT NULL DEFAULT FALSE;
