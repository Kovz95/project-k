-- Alert-once trigger mode (docs/MTF_PULLBACK_PLAN.md, P1). When true, the
-- checker fires an alert only on the bar its conditions become true: they must
-- have been false as of the previous bar of the run's timeframe. Default false
-- keeps every existing alert on the old level-triggered behaviour.
-- Idempotent so it is safe to replay against existing databases.

ALTER TABLE alerts ADD COLUMN IF NOT EXISTS trigger_on_change BOOLEAN NOT NULL DEFAULT FALSE;
