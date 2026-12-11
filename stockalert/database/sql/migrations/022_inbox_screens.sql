-- viz's nightly screens in the Inbox
-- (reit-viz/docs/alerts-research-setups-overlap-plan.md, Step 2).
-- New nullable columns, a widened CHECK and one channel, so it's instant.
-- Idempotent, so it is safe to replay.

-- Payload of a source = 'screen' row (inbox/screen.go ScreenResult).
ALTER TABLE inbox_notifications ADD COLUMN IF NOT EXISTS screen JSONB;
-- Names a notification, so posting it again after an unclear failure can't
-- store it twice. NULL for everything the worker writes.
ALTER TABLE inbox_notifications ADD COLUMN IF NOT EXISTS dedup_key TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS uq_inbox_notifications_dedup_key
    ON inbox_notifications (dedup_key) WHERE dedup_key IS NOT NULL;

-- 'screen' rules route nightly screens; value = one screen's id, '' = all.
ALTER TABLE inbox_channel_rules DROP CONSTRAINT IF EXISTS inbox_channel_rules_kind_check;
ALTER TABLE inbox_channel_rules ADD CONSTRAINT inbox_channel_rules_kind_check
    CHECK (kind IN ('condition', 'ticker', 'pair', 'portfolio', 'all', 'system', 'screen'));

-- The channel they arrive in. Made here and not when the first result comes, so
-- that renaming or deleting it sticks. An existing channel of that name is used.
INSERT INTO inbox_channels (name, description, color, position)
SELECT 'Screens', 'What your nightly screens newly found, one card per screen.', 'violet',
       COALESCE((SELECT max(position) + 1 FROM inbox_channels WHERE category = ''), 0)
WHERE NOT EXISTS (SELECT 1 FROM inbox_channel_rules WHERE kind = 'screen')
  AND NOT EXISTS (SELECT 1 FROM inbox_channels WHERE lower(name) = 'screens');

INSERT INTO inbox_channel_rules (channel_id, kind, value)
SELECT id, 'screen', ''
FROM inbox_channels
WHERE lower(name) = 'screens'
  AND NOT EXISTS (SELECT 1 FROM inbox_channel_rules WHERE kind = 'screen');
