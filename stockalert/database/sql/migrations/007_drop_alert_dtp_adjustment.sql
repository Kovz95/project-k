-- Remove the dead adjustment_method + dtp_params columns from the alerts table.
-- They were written and read-for-audit but never influenced evaluation (dead
-- fields). Idempotent so it is safe to replay against existing databases.
--
-- NOTE: this only drops the ALERTS-table columns. The identically-named
-- adjustment_method on the futures/continuous-prices table (DEFAULT 'panama')
-- is a real, in-use field and is intentionally left untouched.

ALTER TABLE alerts DROP COLUMN IF EXISTS adjustment_method;
ALTER TABLE alerts DROP COLUMN IF EXISTS dtp_params;
