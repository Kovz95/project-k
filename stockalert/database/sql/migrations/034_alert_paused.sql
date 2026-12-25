-- A pause for one alert (reit-viz/docs/mcp-tools-sweep-plan.md §4). A paused
-- alert keeps its definition, its history and its place in the lists, and the
-- checker doesn't load it: no evaluation, no audit row, no Discord message,
-- no Inbox card, no signal fire. Default false leaves every existing alert
-- running. Hourly prices are still kept for a paused alert's ticker, so a
-- resumed alert reads whole bars at once.
-- Idempotent so it is safe to replay against existing databases.

ALTER TABLE alerts ADD COLUMN IF NOT EXISTS paused BOOLEAN NOT NULL DEFAULT FALSE;
