-- Alerts are signals, not trade directions. The Buy/Sell "action" label is no
-- longer shown anywhere in the app and is never written by the alert service
-- (CreateAlert/UpdateAlert force it empty). Clear any historical values so the
-- alerts table can never surface a Buy/Sell label.
--
-- Idempotent: once cleared, a re-run matches no rows.
UPDATE alerts
SET action = ''
WHERE action IS NOT NULL AND action <> '';
