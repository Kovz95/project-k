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
    timeframe, exchange, economy, isin, conditions, system, screen, dedup_key
) VALUES (
    $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14
)
RETURNING id;

-- name: GetInboxNotificationByDedupKey :one
-- The notification stored under @dedup_key. Read it after LockInboxWrites: no
-- other writer can store the same key in between.
SELECT id FROM inbox_notifications WHERE dedup_key = @dedup_key::text;

-- name: InsertInboxDeliveries :exec
INSERT INTO inbox_deliveries (channel_id, notification_id)
SELECT unnest(@channel_ids::text[])::uuid, unnest(@notification_ids::bigint[])
ON CONFLICT DO NOTHING;

-- name: NotifyInboxNew :exec
-- Fires on commit; listeners read the new rows from the table.
SELECT pg_notify('inbox_new', @payload::text);

-- name: DeleteOldInboxNotifications :execrows
-- Retention: one batch of notifications older than @before (deliveries
-- cascade). Starred ones are kept.
DELETE FROM inbox_notifications
WHERE id IN (
    SELECT id FROM inbox_notifications
    WHERE created_at < @before::timestamptz AND starred_at IS NULL
    ORDER BY id
    LIMIT @row_limit::int
);

-- ---------------------------------------------------------------------------
-- InboxService (apps/grpc/discord_service/inbox_*.go)
-- ---------------------------------------------------------------------------

-- name: ListInboxChannels :many
SELECT c.id::text AS id, c.name, c.description, c.category, c.color, c.position,
       c.enabled, c.muted, c.created_at, c.updated_at,
       (SELECT count(*) FROM inbox_deliveries d
         WHERE d.channel_id = c.id AND d.notification_id > COALESCE(rs.last_read_id, 0))::int AS unread_count,
       (SELECT count(*) FROM inbox_channel_rules r WHERE r.channel_id = c.id)::int AS rule_count,
       (SELECT count(*) FROM inbox_routes rt WHERE rt.channel_id = c.id)::int AS route_count
FROM inbox_channels c
LEFT JOIN inbox_read_state rs ON rs.scope = c.id::text
ORDER BY c.category, c.position, lower(c.name);

-- name: InboxAllUnreadCount :one
-- "All alerts" leaves out worker status events (source 'system').
SELECT count(*)::int
FROM inbox_notifications
WHERE source <> 'system'
  AND id > COALESCE((SELECT last_read_id FROM inbox_read_state WHERE scope = 'all'), 0);

-- name: InboxStarredCount :one
SELECT count(*)::int FROM inbox_notifications WHERE starred_at IS NOT NULL;

-- name: CreateInboxChannel :one
INSERT INTO inbox_channels (name, description, category, color, enabled, position)
VALUES (
    @name, @description, @category, @color, @enabled,
    COALESCE((SELECT max(position) + 1 FROM inbox_channels WHERE category = @category), 0)
)
RETURNING id::text;

-- name: UpdateInboxChannel :execrows
UPDATE inbox_channels SET
    name        = COALESCE(sqlc.narg('name'), name),
    description = COALESCE(sqlc.narg('description'), description),
    category    = COALESCE(sqlc.narg('category'), category),
    color       = COALESCE(sqlc.narg('color'), color),
    enabled     = COALESCE(sqlc.narg('enabled'), enabled),
    muted       = COALESCE(sqlc.narg('muted'), muted),
    updated_at  = NOW()
WHERE id = @id::uuid;

-- name: DeleteInboxChannel :execrows
DELETE FROM inbox_channels WHERE id = @id::uuid;

-- name: DeleteInboxReadState :exec
DELETE FROM inbox_read_state WHERE scope = @scope;

-- name: SetInboxChannelPlacement :execrows
UPDATE inbox_channels
SET category = @category, position = @position, updated_at = NOW()
WHERE id = @id::uuid;

-- name: ListInboxRoutes :many
SELECT route_key, timeframe, channel_id::text AS channel_id
FROM inbox_routes
ORDER BY route_key, timeframe;

-- name: UpsertInboxRoute :exec
INSERT INTO inbox_routes (route_key, timeframe, channel_id)
VALUES (@route_key, @timeframe, @channel_id::uuid)
ON CONFLICT (route_key, timeframe) DO UPDATE SET channel_id = EXCLUDED.channel_id;

-- name: InsertInboxRouteIfAbsent :execrows
INSERT INTO inbox_routes (route_key, timeframe, channel_id)
VALUES (@route_key, @timeframe, @channel_id::uuid)
ON CONFLICT (route_key, timeframe) DO NOTHING;

-- name: DeleteInboxRoute :exec
DELETE FROM inbox_routes WHERE route_key = @route_key AND timeframe = @timeframe;

-- name: DeleteInboxRoutesForTimeframe :exec
DELETE FROM inbox_routes WHERE timeframe = @timeframe;

-- name: CopyInboxRoutes :execrows
INSERT INTO inbox_routes (route_key, timeframe, channel_id)
SELECT route_key, @to_timeframe::text, channel_id
FROM inbox_routes
WHERE timeframe = @from_timeframe::text;

-- name: ListDistinctEconomies :many
SELECT DISTINCT rbics_economy::text AS economy
FROM stock_metadata
WHERE rbics_economy IS NOT NULL AND rbics_economy <> ''
ORDER BY 1;

-- name: ListInboxRules :many
-- Every channel's rules when @channel_id is '', else one channel's.
SELECT channel_id::text AS channel_id, kind, value, timeframes
FROM inbox_channel_rules
WHERE @channel_id::text = '' OR channel_id::text = @channel_id::text
ORDER BY channel_id, id;

-- name: DeleteInboxRules :exec
-- A channel's rules of the given kinds (all kinds when @kinds is empty).
DELETE FROM inbox_channel_rules
WHERE channel_id = @channel_id::uuid
  AND (cardinality(@kinds::text[]) = 0 OR kind = ANY(@kinds::text[]));

-- name: InsertInboxRule :exec
INSERT INTO inbox_channel_rules (channel_id, kind, value, timeframes)
VALUES (@channel_id::uuid, @kind, @value, @timeframes::text[]);

-- name: ListInboxNotifications :many
-- The "All alerts" feed, newest first, without worker status events.
-- @before_id = 0 starts at the newest; @ticker_pattern is an ILIKE pattern
-- ('' = no filter), also matched against the names a nightly screen found.
SELECT n.id, n.created_at, n.source, n.alert_id, n.alert_name, n.ticker, n.pair,
       n.stock_name, n.timeframe, n.exchange, n.economy, n.isin, n.conditions,
       (n.starred_at IS NOT NULL)::boolean AS starred, n.system, n.screen,
       COALESCE((SELECT array_agg(d.channel_id::text ORDER BY d.channel_id)
                 FROM inbox_deliveries d WHERE d.notification_id = n.id), '{}')::text[] AS channel_ids
FROM inbox_notifications n
WHERE n.source <> 'system'
  AND (@before_id::bigint = 0 OR n.id < @before_id::bigint)
  AND (cardinality(@timeframes::text[]) = 0 OR n.timeframe = ANY(@timeframes::text[]))
  AND (@ticker_pattern::text = '' OR n.ticker ILIKE @ticker_pattern::text
       OR COALESCE(n.pair, '') ILIKE @ticker_pattern::text
       OR COALESCE(n.screen ->> 'subjects', '') ILIKE @ticker_pattern::text)
ORDER BY n.id DESC
LIMIT @row_limit::int;

-- name: ListInboxStarredNotifications :many
-- Starred notifications from every channel (system ones too), newest first.
SELECT n.id, n.created_at, n.source, n.alert_id, n.alert_name, n.ticker, n.pair,
       n.stock_name, n.timeframe, n.exchange, n.economy, n.isin, n.conditions,
       (n.starred_at IS NOT NULL)::boolean AS starred, n.system, n.screen,
       COALESCE((SELECT array_agg(d.channel_id::text ORDER BY d.channel_id)
                 FROM inbox_deliveries d WHERE d.notification_id = n.id), '{}')::text[] AS channel_ids
FROM inbox_notifications n
WHERE n.starred_at IS NOT NULL
  AND (@before_id::bigint = 0 OR n.id < @before_id::bigint)
  AND (cardinality(@timeframes::text[]) = 0 OR n.timeframe = ANY(@timeframes::text[]))
  AND (@ticker_pattern::text = '' OR n.ticker ILIKE @ticker_pattern::text
       OR COALESCE(n.pair, '') ILIKE @ticker_pattern::text
       OR COALESCE(n.screen ->> 'subjects', '') ILIKE @ticker_pattern::text)
ORDER BY n.id DESC
LIMIT @row_limit::int;

-- name: SetInboxNotificationStarred :execrows
-- Stars (keeping the first star time) or unstars one notification.
UPDATE inbox_notifications
SET starred_at = CASE WHEN @starred::boolean THEN COALESCE(starred_at, NOW()) ELSE NULL END
WHERE id = @id::bigint;

-- name: ListInboxNotificationsAfter :many
-- Notifications newer than @after_id, oldest first: what the live stream sends
-- after a NOTIFY, and a reconnecting client's backfill.
SELECT n.id, n.created_at, n.source, n.alert_id, n.alert_name, n.ticker, n.pair,
       n.stock_name, n.timeframe, n.exchange, n.economy, n.isin, n.conditions,
       (n.starred_at IS NOT NULL)::boolean AS starred, n.system, n.screen,
       COALESCE((SELECT array_agg(d.channel_id::text ORDER BY d.channel_id)
                 FROM inbox_deliveries d WHERE d.notification_id = n.id), '{}')::text[] AS channel_ids
FROM inbox_notifications n
WHERE n.id > @after_id::bigint
ORDER BY n.id
LIMIT @row_limit::int;

-- name: GetInboxMaxNotificationID :one
-- The newest notification id (0 when there are none): where the live stream starts.
SELECT COALESCE(MAX(id), 0)::bigint FROM inbox_notifications;

-- name: ListInboxChannelNotifications :many
-- One channel's feed, driven by the deliveries PK (channel_id, notification_id).
SELECT n.id, n.created_at, n.source, n.alert_id, n.alert_name, n.ticker, n.pair,
       n.stock_name, n.timeframe, n.exchange, n.economy, n.isin, n.conditions,
       (n.starred_at IS NOT NULL)::boolean AS starred, n.system, n.screen,
       COALESCE((SELECT array_agg(d.channel_id::text ORDER BY d.channel_id)
                 FROM inbox_deliveries d WHERE d.notification_id = n.id), '{}')::text[] AS channel_ids
FROM inbox_deliveries dd
JOIN inbox_notifications n ON n.id = dd.notification_id
WHERE dd.channel_id = @channel_id::uuid
  AND (@before_id::bigint = 0 OR dd.notification_id < @before_id::bigint)
  AND (cardinality(@timeframes::text[]) = 0 OR n.timeframe = ANY(@timeframes::text[]))
  AND (@ticker_pattern::text = '' OR n.ticker ILIKE @ticker_pattern::text
       OR COALESCE(n.pair, '') ILIKE @ticker_pattern::text
       OR COALESCE(n.screen ->> 'subjects', '') ILIKE @ticker_pattern::text)
ORDER BY dd.notification_id DESC
LIMIT @row_limit::int;

-- name: CountInboxNotificationsByTimeframe :many
-- "All alerts" (no worker status events) newer than @after_id, by timeframe.
SELECT timeframe, count(*)::int AS total, max(id)::bigint AS newest
FROM inbox_notifications
WHERE source <> 'system' AND id > @after_id::bigint
GROUP BY timeframe;

-- name: CountInboxChannelNotificationsByTimeframe :many
-- One channel's notifications newer than @after_id, by timeframe.
SELECT n.timeframe, count(*)::int AS total, max(n.id)::bigint AS newest
FROM inbox_deliveries d
JOIN inbox_notifications n ON n.id = d.notification_id
WHERE d.channel_id = @channel_id::uuid AND d.notification_id > @after_id::bigint
GROUP BY n.timeframe;

-- name: ListInboxUnreadCounts :many
SELECT c.id::text AS channel_id,
       (SELECT count(*) FROM inbox_deliveries d
         WHERE d.channel_id = c.id AND d.notification_id > COALESCE(rs.last_read_id, 0))::int AS unread
FROM inbox_channels c
LEFT JOIN inbox_read_state rs ON rs.scope = c.id::text;

-- name: ListInboxSystemRules :many
-- 'system' rules of enabled channels: where worker status events go.
SELECT r.channel_id::text AS channel_id, r.value, r.timeframes
FROM inbox_channel_rules r
JOIN inbox_channels c ON c.id = r.channel_id
WHERE r.kind = 'system' AND c.enabled
ORDER BY c.category, c.position, lower(c.name);

-- name: ListInboxScreenRules :many
-- 'screen' rules of enabled channels: where viz's nightly screens go.
SELECT r.channel_id::text AS channel_id, r.value
FROM inbox_channel_rules r
JOIN inbox_channels c ON c.id = r.channel_id
WHERE r.kind = 'screen' AND c.enabled
ORDER BY c.category, c.position, lower(c.name);

-- name: GetInboxLastReadID :one
-- A view's read position ('all' or a channel id); 0 when never read.
SELECT COALESCE((SELECT last_read_id FROM inbox_read_state WHERE scope = @scope::text), 0)::bigint;

-- name: MarkInboxRead :exec
-- Moves a view's read position forward (never back).
INSERT INTO inbox_read_state (scope, last_read_id, updated_at)
VALUES (@scope, @last_read_id, NOW())
ON CONFLICT (scope) DO UPDATE SET
    last_read_id = GREATEST(inbox_read_state.last_read_id, EXCLUDED.last_read_id),
    updated_at   = NOW();

-- name: MaxInboxNotificationID :one
SELECT COALESCE(max(id), 0)::bigint FROM inbox_notifications;

-- name: MaxInboxChannelNotificationID :one
SELECT COALESCE(max(notification_id), 0)::bigint
FROM inbox_deliveries
WHERE channel_id = @channel_id::uuid;

-- name: ListPortfolioIDNames :many
SELECT id, name FROM portfolios ORDER BY name;
