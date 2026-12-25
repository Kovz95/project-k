-- One list (reit-viz/docs/valuation-alerts-and-lists-plan.md, L2), 2026-12-24.
--
-- viz's saved lists and its Book are copied into the portfolio tables, which
-- the worker's Discord fan-out, the Inbox's portfolio rules, Breadth and
-- Direction Ranks already read. AlertService.ReplaceLists writes the copy
-- (apps/grpc/alert_service/lists_handler.go).
--
-- portfolios and portfolio_stocks were only ever in schema.sql: no migration
-- made them. They are made here if missing, as schema.sql has them.
--
-- portfolios.source: 'alert' for the alert app's own portfolios (every row
-- today), 'viz' for the copy. ReplaceLists writes and deletes only 'viz' rows.
-- portfolios.kind: 'list', or 'book' for the Book's three lists.
-- portfolios.digest: viz's digest of what it last sent, so viz can tell which
-- lists differ without reading them back.
--
-- list_webhooks_kept: the webhook of a copied list viz deleted, kept under its
-- id for 30 days. A list created again with that id within them gets it back.
--
-- app_documents portfolio_writes: {"refused": false}. When true, the eight old
-- portfolio writes (Create, Update, Delete, AddStocks, RemoveStocks, AddPair,
-- RemovePair, ImportPortfolioCsv) are refused: the import (plan L3) turns it
-- on. Off here.
--
-- Safe to re-run: IF NOT EXISTS, ON CONFLICT DO NOTHING.

CREATE TABLE IF NOT EXISTS portfolios (
    id               TEXT PRIMARY KEY,
    name             TEXT NOT NULL,
    discord_webhook  TEXT,
    enabled          BOOLEAN DEFAULT TRUE,
    created_date     TIMESTAMPTZ,
    last_updated     TIMESTAMPTZ,
    raw_payload      JSONB
);

CREATE TABLE IF NOT EXISTS portfolio_stocks (
    portfolio_id TEXT REFERENCES portfolios(id) ON DELETE CASCADE,
    ticker       TEXT NOT NULL,
    PRIMARY KEY (portfolio_id, ticker)
);

CREATE INDEX IF NOT EXISTS idx_portfolio_stocks_symbol
    ON portfolio_stocks (ticker);

ALTER TABLE portfolios ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'alert';
ALTER TABLE portfolios ADD COLUMN IF NOT EXISTS kind   TEXT NOT NULL DEFAULT 'list';
ALTER TABLE portfolios ADD COLUMN IF NOT EXISTS digest TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS list_webhooks_kept (
    id              TEXT PRIMARY KEY,
    discord_webhook TEXT        NOT NULL,
    removed_at      TIMESTAMPTZ NOT NULL
);

-- As schema.sql has it (no migration made it either).
CREATE TABLE IF NOT EXISTS app_documents (
    document_key   TEXT PRIMARY KEY,
    payload        JSONB NOT NULL,
    source_path    TEXT,
    updated_at     TIMESTAMPTZ DEFAULT NOW()
);

INSERT INTO app_documents (document_key, payload, updated_at)
VALUES ('portfolio_writes', '{"refused": false}'::jsonb, NOW())
ON CONFLICT (document_key) DO NOTHING;
