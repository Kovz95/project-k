-- An alert fires at most once a day on its exchange's calendar: after it fires
-- the checker skips it until the next day. For an hourly alert that is one
-- ping a session. repeat_within_day lifts that cap for an hourly alert: it is
-- then held to once a bar instead, so it can fire on every hourly candle its
-- conditions hold on (with trigger_on_change: on each candle they become
-- true). Default false keeps every existing alert on the once-a-day cap.
-- Idempotent so it is safe to replay against existing databases.

ALTER TABLE alerts ADD COLUMN IF NOT EXISTS repeat_within_day BOOLEAN NOT NULL DEFAULT FALSE;
