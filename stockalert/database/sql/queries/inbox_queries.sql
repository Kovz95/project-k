-- In-app alert channels (docs/IN_APP_ALERT_CHANNELS_PLAN.md).
-- Channel IDs travel as text so callers don't juggle pgtype.UUID.

-- name: ListInboxRoutesForRouting :many
-- Economy-routing rows of enabled channels.
SELECT r.route_key, r.timeframe, r.channel_id::text AS channel_id
FROM inbox_routes r
JOIN inbox_channels c ON c.id = r.channel_id
WHERE c.enabled;

-- name: ListInboxRulesForRouting :many
-- Additive rules of enabled channels.
SELECT ru.channel_id::text AS channel_id, ru.kind, ru.value, ru.timeframes
FROM inbox_channel_rules ru
JOIN inbox_channels c ON c.id = ru.channel_id
WHERE c.enabled;

-- name: LockInboxWrites :exec
-- Serialises inbox writers for the rest of the transaction, so notification
-- ids commit in order and "every id after X" never skips a row.
SELECT pg_advisory_xact_lock(7321015);

-- name: InsertInboxNotification :one
INSERT INTO inbox_notifications (
    source, alert_id, alert_name, ticker, pair, stock_name,
    timeframe, exchange, economy, isin, conditions
) VALUES (
    $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11
)
RETURNING id;

-- name: InsertInboxDeliveries :exec
INSERT INTO inbox_deliveries (channel_id, notification_id)
SELECT unnest(@channel_ids::text[])::uuid, unnest(@notification_ids::bigint[])
ON CONFLICT DO NOTHING;

-- name: NotifyInboxNew :exec
-- Fires on commit; listeners read the new rows from the table.
SELECT pg_notify('inbox_new', @payload::text);
