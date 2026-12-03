-- Saved scanner presets, moved from browser localStorage to server-side storage
-- so they sync across devices. Name is the natural key; payload is the UI's
-- opaque SavedPreset JSON blob.
CREATE TABLE IF NOT EXISTS scanner_presets (
    name        TEXT PRIMARY KEY,
    payload     JSONB NOT NULL,
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
