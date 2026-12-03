# In-App Alert Channels — Plan

**Status:** decisions settled (§13). P1 (recording) merged and deployed
2026-12-03 (`e9776d4`). P2 (API) merged and deployed 2026-12-03 (`950c93a`);
see "As built (P2)" in §7. P3 (management UI) merged and deployed 2026-12-03
(`1f8d39e`); see "As built (P3)" in §9. P4 (the `/inbox` feed) merged and
deployed 2026-12-03 (`8b04495`); see "As built (P4)" in §9. P5 (live
delivery) merged and deployed 2026-12-03 (`7ba93e8`); see "As built (P5)" in
§8. P6 (System channels, starring, keyboard shortcuts) merged and deployed
2026-12-03 (`fb1a582` in the original repo); see "As built (P6)" in §10.
**Goal:** receive triggered alerts **live inside the app**, in channels you
create, rename and route yourself, with the same control the Discord pages
give you. **Discord keeps running unchanged**: in-app delivery is a second
destination alongside it, not a replacement.

---

## 1. What we're building

1. **An Inbox page** (`/inbox`) that works like Discord: a channel list on the
   left with unread counts, and a feed of alert cards on the right that updates
   the moment a job finishes. No refresh needed.
2. **A channel management page** (`/inbox/channels`) where you create, rename,
   describe, color, reorder, group, mute, disable and delete channels, and
   choose what goes into each one using the same four routing rules Discord
   has: economy routing, condition channels, ticker/pair channels and
   portfolios.
3. **Live notifications anywhere in the app:** a toast and an unread badge in
   the sidebar, plus optional desktop notifications and sound.
4. **"Import my Discord setup"**, a one-click way to start with in-app channels
   that mirror your current Discord channels.

**Not in scope:** removing or changing Discord delivery, user accounts or
per-user inboxes (the app is single-user with no auth), mobile push.

---

## 2. How Discord delivery works today (what we're copying)

When an alert triggers, it goes to **one routed channel plus any number of
extra channels**:

| Routing kind | Where it's configured | How it matches | Stored in |
|---|---|---|---|
| **Economy routing** (exclusive) | `/discord` (Hourly/Daily/Weekly/Monthly tabs) | Ratio alert → `Pairs`; ETF → `ETFs`; else the ticker's RBICS economy; else the default (`General`). One webhook per key per timeframe. | `app_documents.discord_channels_config` |
| **Portfolio** (extra) | `/portfolios` | Ticker is in an enabled portfolio that has a webhook | `portfolios.discord_webhook` |
| **Custom condition** (extra) | `/discord/custom` | Condition string matches exactly (after normalization), or a category keyword: `price_level`, `multi_timeframe` | `app_documents.custom_discord_channels` |
| **Ticker / pair** (extra) | `/discord/tickers` | Ticker in the list (or ratio pair, order-insensitive), filtered by timeframe | `app_documents.ticker_discord_channels` |

Code paths that send alerts:

- **Worker** (`apps/scheduler/internal/handler/common.go`): `dispatchTriggered`
  builds one embed and fans it out to all four kinds (deduped by URL) through
  `discord.Accumulator`. `Execute` calls `Accum.FlushAll()` at the end of the
  job.
- **Manual evaluate** (`apps/grpc/alert_service/evaluate_handler.go`):
  `EvaluateExchange` sends **only** to the economy-routed webhook, with no
  portfolio, custom or ticker fan-out. Today's Discord already has this gap,
  and the in-app path fixes it for in-app delivery (§6).

Two limits of the Discord model that the in-app version removes:
- Custom and ticker channels are **keyed by name**, so they can't be renamed
  without deleting and re-creating them. In-app channels get a stable UUID, so
  renaming is just an edit.
- Each economy channel has to be set up separately for each timeframe. In-app,
  one channel can cover several timeframes.

---

## 3. Design overview

```
 Worker job / EvaluateExchange
   │  onTriggered(alert, result)
   ├──► discord.Accumulator ──────────────► Discord webhooks   (unchanged)
   └──► inbox.Accumulator  ── Flush() ──►  Postgres
                               one tx:      inbox_notifications
                               advisory     inbox_deliveries  (notification × channel)
                               lock +       pg_notify('inbox_new', max_id)
                               NOTIFY            │
                                                 ▼  LISTEN
                              InboxService (in discord_service)
                                 broker ── StreamNotifications (gRPC server-stream)
                                                 │  via Envoy (no route timeout)
                                                 ▼
                              Next.js route handler  /api/inbox/stream   (SSE)
                                                 │  text/event-stream
                                                 ▼
                              Browser EventSource (one per tab, global provider)
                                 → TanStack Query cache update, toast, badge, desktop notification
```

Key choices:
- **Postgres is the source of truth.** Every triggered alert is stored once
  (`inbox_notifications`), and each channel it lands in gets a row in
  `inbox_deliveries`. The "All alerts" view shows every stored alert, even
  when no channel matched, so nothing is lost.
- **Real time uses Postgres `LISTEN/NOTIFY`, a gRPC server stream and SSE.**
  No new infrastructure. Redis stays the job queue only. The browser still
  never talks gRPC: the SSE endpoint is a Next.js server route, which keeps
  the "gRPC is server-only" rule.
- **In-app delivery is written before Discord is sent.** Writing to the DB
  takes milliseconds, while Discord sends are rate-limited to one every 2 s per
  webhook. So the app usually shows an alert *before* Discord does. A failure
  on the in-app side is logged and never blocks or fails Discord, or the
  reverse.

---

## 4. Data model (migration `015_inbox.sql` + `schema.sql`)

All DDL is idempotent (`IF NOT EXISTS`), as `database/migrate.go` requires.
These are new tables only, so the migration is instant on the prod VPS.

```sql
-- A channel. The UUID is stable, so renaming is a plain UPDATE.
CREATE TABLE IF NOT EXISTS inbox_channels (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name        TEXT NOT NULL,                 -- display name, renamable
    description TEXT NOT NULL DEFAULT '',
    category    TEXT NOT NULL DEFAULT '',      -- sidebar group (like Discord categories), user-defined
    color       TEXT NOT NULL DEFAULT '',      -- accent dot in the sidebar
    position    INT  NOT NULL DEFAULT 0,       -- order within its category
    enabled     BOOLEAN NOT NULL DEFAULT TRUE, -- disabled: rules ignored, nothing delivered
    muted       BOOLEAN NOT NULL DEFAULT FALSE,-- delivered + counted, but no toast/sound/desktop ping
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_inbox_channels_name ON inbox_channels (lower(name));

-- Economy routing (exclusive): the in-app version of channel_mappings_{tf}.
-- One channel per (route key, timeframe), enforced by the PK.
-- route_key: an RBICS economy, or 'ETFs' | 'Pairs' | 'General' (fallback).
CREATE TABLE IF NOT EXISTS inbox_routes (
    route_key  TEXT NOT NULL,
    timeframe  TEXT NOT NULL,   -- hourly | daily | weekly | monthly
    channel_id UUID NOT NULL REFERENCES inbox_channels(id) ON DELETE CASCADE,
    PRIMARY KEY (route_key, timeframe)
);

-- Extra fan-out rules (additive). A channel can mix kinds.
CREATE TABLE IF NOT EXISTS inbox_channel_rules (
    id         BIGSERIAL PRIMARY KEY,
    channel_id UUID NOT NULL REFERENCES inbox_channels(id) ON DELETE CASCADE,
    kind       TEXT NOT NULL CHECK (kind IN ('condition','ticker','pair','portfolio','all')),
    value      TEXT NOT NULL DEFAULT '',     -- condition string or price_level/multi_timeframe;
                                             -- TICKER; "T1/T2"; portfolio id; '' for 'all'
    timeframes TEXT[] NOT NULL DEFAULT '{}'  -- empty = every timeframe
);
CREATE INDEX IF NOT EXISTS idx_inbox_rules_channel ON inbox_channel_rules (channel_id);

-- One row per triggered alert, stored whether or not any channel matched.
CREATE TABLE IF NOT EXISTS inbox_notifications (
    id         BIGSERIAL PRIMARY KEY,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    source     TEXT NOT NULL,          -- scheduler | manual_eval | test
    alert_id   TEXT,                   -- NULL for test messages
    alert_name TEXT NOT NULL DEFAULT '',
    ticker     TEXT NOT NULL,
    pair       TEXT,                   -- "T1/T2" for ratio alerts
    stock_name TEXT NOT NULL DEFAULT '',
    timeframe  TEXT NOT NULL,          -- normalized hourly/daily/weekly/monthly
    exchange   TEXT NOT NULL DEFAULT '',
    economy    TEXT NOT NULL DEFAULT '',
    isin       TEXT NOT NULL DEFAULT '',
    conditions JSONB NOT NULL          -- [{text, timeframe, met, values_text, readings:[{op,left,right,left_literal,right_literal}]}]
);
CREATE INDEX IF NOT EXISTS idx_inbox_notifications_created ON inbox_notifications (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_inbox_notifications_ticker  ON inbox_notifications (ticker, id DESC);

-- Which channels each notification landed in.
CREATE TABLE IF NOT EXISTS inbox_deliveries (
    channel_id      UUID   NOT NULL REFERENCES inbox_channels(id) ON DELETE CASCADE,
    notification_id BIGINT NOT NULL REFERENCES inbox_notifications(id) ON DELETE CASCADE,
    PRIMARY KEY (channel_id, notification_id)  -- serves the per-channel feed and the unread count
);
CREATE INDEX IF NOT EXISTS idx_inbox_deliveries_notification ON inbox_deliveries (notification_id);

-- Read position per view: scope = channel UUID, or 'all'.
CREATE TABLE IF NOT EXISTS inbox_read_state (
    scope        TEXT PRIMARY KEY,
    last_read_id BIGINT NOT NULL DEFAULT 0,
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

Notes:
- **Unread count** for a channel = deliveries with
  `notification_id > last_read_id`, an index range scan on the PK.
- **Deleting a channel** removes its deliveries. The alerts themselves stay in
  "All alerts".
- **Retention:** a daily cleanup deletes notifications older than
  `INBOX_RETENTION_DAYS` (default 90), and deliveries go with them through the
  cascade. `alert_audits` still keeps the long-term evaluation history.
- **Conditions are stored structured *and* pre-rendered.** `values_text` comes
  from the same Go code that renders the Discord embed (`discord/values.go`,
  exported as a small helper), so in-app and Discord show identical values
  (`→ **75.10** vs **73.19** (+2.6%)`). The structured readings are there for
  later features such as sorting and charts.

---

## 5. Routing rules (same behaviour as Discord)

For each triggered alert (timeframe normalized to hourly/daily/weekly/monthly):

1. **Economy routing (exclusive, at most one channel).** Check these keys in
   order: `Pairs` (if it's a ratio alert) → `ETFs` (if asset type is ETF) →
   the ticker's economy → `General`. The first key with an `inbox_routes` row
   for this timeframe wins. This is the same order as
   `discord.Router.ResolveWebhookURL`, and a **parity test** runs both over the
   same cases so they can't drift apart.
2. **Extra rules (additive).** Every enabled channel with a matching rule is
   added:
   - `condition`: reuses the custom-channel matcher in `discord/custom.go`
     (normalized exact match, plus the `price_level` and `multi_timeframe`
     keywords). That logic gets factored into a pure function that both the
     Discord and in-app resolvers call.
   - `ticker` / `pair`: same normalization as `discord/tickers.go`
     (uppercase; pairs order-insensitive), filtered by the rule's timeframes.
   - `portfolio`: the ticker is in that portfolio (`portfolio_stocks`).
   - `all`: every alert, optionally filtered by timeframe. Use this for
     catch-all channels like "Everything hourly".
3. **One delivery per channel.** If several rules point to the same channel,
   the alert appears there once. Disabled channels are skipped.

The resolver needs each ticker's economy and asset type. The worker already
has these in `discord.Router`'s metadata cache, so `GetAssetType(ticker)` is
added to the `WebhookRouter` interface rather than loading metadata twice.

---

## 6. Write path (Go)

### New shared module `inbox/` (added to `go.work`)

| File | Purpose |
|---|---|
| `notification.go` | `Notification` + `Condition` types (what gets stored and streamed), `Enabled()`, and `FromAlertInfo(info, meta)`. It builds the notification from the **same `discord.AlertInfo`** each dispatch path already assembles for the embed, so in-app and Discord can't disagree. (Built this way instead of the `FromTrigger` originally planned, which would have meant moving `embedConditions`: smaller change, same guarantee.) |
| `resolve.go` | Routing per §5 (`NewRouting`, `Resolve`) |
| `store.go` | `Accumulator.Add(n)` and `Flush(ctx)`; `Store.Write`: loads routes and rules (a few cheap queries once per flush), then in **one transaction** takes `pg_advisory_xact_lock(7321015)`, inserts notifications and deliveries, then `pg_notify('inbox_new', '{"max_id":N,"count":K}')`. The lock makes IDs commit in order, so "everything after ID X" never misses a row. NOTIFY only fires on commit. |
| `broker.go` | (P5) Used by InboxService (§8): a single `LISTEN` connection fanning out to subscribers |

### Wiring

- **Worker:** `Common` gets an `Inbox *inbox.Accumulator`. `dispatchTriggered`
  builds the notification once with `inbox.FromTrigger`, renders the Discord
  embed from it as it does now, and calls `Inbox.Add`. `Execute` flushes the
  inbox **before** `Accum.FlushAll()` on both the success and the error path.
  It uses its own short timeout, and errors are only logged.
- **alert_service `EvaluateExchange`:** same calls (`source = manual_eval`),
  flushed inside its existing `evalMu` section. In-app gets the full fan-out
  even though this path's Discord delivery is economy-only.
- **Kill switch:** `INBOX_ENABLED` (default `true`). Setting it to `false`
  turns the accumulator into a no-op. This is separate from
  `DISCORD_SEND_ENABLED`, so you can test in-app locally with Discord off.
- **Retries:** an asynq retry doesn't re-fire an alert, because the checker
  already skips alerts it triggered for this bar (`shouldSkipAlreadyTriggered`).
  The inbox inherits the same protection Discord relies on.
- **Docker gotcha:** the worker, alert_service and discord_service Dockerfiles
  copy only the modules each one needs and build with `replace` directives
  (no `go.work`). Each needs `COPY inbox ./inbox` and a `replace stockalert/inbox
  => ../../inbox` line, or the build fails on deploy. P1 did the worker and
  alert_service; P2 did discord_service.

---

## 7. API: `proto/inbox/v1/inbox.proto` (`stockalert.inbox.v1.InboxService`)

**Host it inside the existing `discord_service` binary** (register a second
gRPC service on the same server). It already owns delivery config and has a
DB pool and healthcheck, so this means no new container, compose service or
Envoy cluster.

| Group | RPCs |
|---|---|
| Channels | `ListInboxChannels` (with unread counts), `CreateInboxChannel`, `UpdateInboxChannel` (name, description, category, color, enabled, muted), `DeleteInboxChannel`, `ReorderInboxChannels` (category + position list) |
| Routing | `GetRouteMatrix` (route keys × timeframes → channel; keys = economies in `stock_metadata` + ETFs/Pairs/General), `SetRoute` (an empty `channel_id` clears the cell), `CopyRoutes(from, to)` (like Discord's "Copy Base → Hourly") |
| Rules | `ListChannelRules`, `SetChannelRules` (replaces one channel's rules wholesale, like `tickers_set` on the ticker channels; `replace_kinds` limits it to some kinds so one tab can save alone) |
| Feed | `ListNotifications` (scope = channel or all; keyset `before_id`, `limit`; filters: timeframe, ticker search), `GetUnreadCounts`, `MarkRead(scope, up_to_id)` |
| Tools | `PreviewRouting(ticker, timeframe, conditions?)` → which channels it would reach and why (the in-app version of "Resolve channel for ticker"); `SendTestNotification(channel_id)`; `ImportFromDiscord(split_by_timeframe, dry_run)` |
| Live | `StreamNotifications(after_id)` → `stream InboxEvent { oneof { Notification notification; Heartbeat heartbeat } }` |

**Envoy (`envoy.yaml`):** add
`/stockalert.inbox.v1.InboxService/StreamNotifications` with `timeout: 0s`
(no route timeout, so the stream can stay open), placed **before** a
`/stockalert.inbox.v1.InboxService/` prefix route with `timeout: 30s`, both
pointing to the `discord_service` cluster. The global `stream_idle_timeout:
620s` stays, and the server sends a heartbeat every 20 s.

**Import from Discord** (idempotent; a dry run shows what it would create
first):
- Economy/special channels: one in-app channel per key that has a configured
  webhook in any timeframe, with `inbox_routes` rows for each timeframe where
  Discord resolves that key (after Discord's base-mapping inheritance). With
  `split_by_timeframe`, it creates one channel per key × timeframe instead,
  named after the Discord channel (e.g. `tech-daily-alerts`).
- Custom channels → a channel with a `condition` rule. Ticker channels → a
  channel with `ticker`/`pair` rules and the same timeframes. Portfolios with
  a webhook → a channel with a `portfolio` rule. The enabled flag is copied.
- It skips any channel whose name already exists, so re-running is safe.
- Categories are set to `Routed`, `Conditions`, `Tickers` and `Portfolios`;
  you can rename them afterwards.

### As built (P2)

- Code: `apps/grpc/discord_service/inbox_*.go`, registered next to
  DiscordConfigService in `main.go` (both report on the health service). New
  queries in `database/sql/queries/inbox_queries.sql`. Envoy routes
  `/stockalert.inbox.v1.InboxService/` to `discord_service` (30 s); the
  `StreamNotifications` route with `timeout: 0s` comes with P5. The UI's
  server-side `inboxClient` is in `lib/grpc/channel.ts`, so far unused.
- Errors: `INVALID_ARGUMENT` for bad input, `NOT_FOUND` for an unknown
  channel, `ALREADY_EXISTS` for a duplicate name (names are unique ignoring
  case). Rule values are validated like the Discord pages: conditions with
  `expr.ParseCondition` (or the `price_level` / `multi_timeframe` keywords),
  pairs normalised to `T1/T2`, portfolios must exist.
- `MarkRead` never moves a read position backwards or past the newest
  notification, so "read up to what I saw" can't swallow one arriving meanwhile.
- `PreviewRouting` reads the live config (enabled channels only) and lists
  every reason per channel (`route: Technology (daily)`, `ticker: AAPL`,
  `portfolio: <name>`, …). Rules are evaluated in a fixed order (tickers,
  pairs, portfolios, conditions, all), independent of database row order. It
  looks tickers up like the worker's Router: the economy of the symbol, else of
  `symbol-US`, and ETF status from the exact symbol. A ratio alert's ticker is
  its first leg.
- Import: the route keys come from `discord.RouteTargets`, a pure reading of
  `discord_channels_config` that `TestRouteTargetsMatchRouter` pins to
  `ResolveWebhookURL` across ~1.2M configurations. Status-only keys (`Futures`,
  `Failed_Price_Updates`) aren't routes. A split import names channels
  `<key> (<timeframe>)`. A channel is imported enabled when Discord would send
  to it (enabled and a real webhook). Route cells that are already assigned are
  never overwritten, and a routed channel whose cells are all taken is skipped.
  The whole import is one transaction. Against the local dev config it plans
  22 channels and 60 cells (67 channels when split).
- Retention: `inbox.RunRetention` in discord_service deletes notifications
  older than `INBOX_RETENTION_DAYS` (default 90; `0` turns it off) a minute
  after start, then daily, in batches of 5,000.
- P4 added `last_read_id` to `ListNotificationsResponse`: the view's read
  position, so the client can draw "new since you last looked" whatever
  filters are on (query `GetInboxLastReadID`).
- Tests: unit tests in `inbox_server_test.go`. `inbox_integration_test.go`
  drives every RPC against Postgres when `INBOX_TEST_DATABASE_URL` is set. It
  refuses to run where inbox routes already exist and removes what it creates.

---

## 8. Live delivery

**Go side (`inbox/broker.go` + `StreamNotifications`):**
- One goroutine holds a dedicated pgx connection running `LISTEN inbox_new`.
  On each notify (and on a 30 s safety poll), it loads `id > lastSent` along
  with the channel IDs for each row, and sends to every subscriber through a
  buffered channel. A slow subscriber is dropped and simply reconnects.
- If the connection drops, it reconnects with backoff and catches up from
  `lastSent`.
- Each stream subscribes first, then sends the backlog `id > after_id`
  (capped at 200), then live events, skipping IDs it already sent so there
  are no gaps or duplicates.

**Next.js side (`app/api/inbox/stream/route.ts`, the first route handler in
the app):**
- `runtime = "nodejs"` and `dynamic = "force-dynamic"`. It returns a
  `ReadableStream` that opens `inboxClient.streamNotifications({ afterId },
  { signal })` and writes `id: <id>\nevent: notification\ndata: <json>\n\n`.
  It also writes a `: ping` comment every 15 s and aborts the gRPC stream
  when `request.signal` fires (tab closed).
- `afterId` comes from `?after=` on the first connect, or from the
  `Last-Event-ID` header that `EventSource` sends automatically on reconnect.
  So a dropped connection backfills what it missed.
- Headers: `Content-Type: text/event-stream`, `Cache-Control: no-cache,
  no-transform` (stops Next's gzip from buffering the stream),
  `X-Accel-Buffering: no` (in case nginx sits in front of prod),
  `Connection: keep-alive`.
- It converts proto types to plain JSON (Timestamp → ISO, int64 → Number),
  as Server Actions already do.

**Browser side (`components/inbox-live-provider.tsx`, mounted once in
`lib/providers.tsx`):**
- One `EventSource` per tab. On each `notification` event it adds the item to
  the cached feed for "All" and for each channel it landed in, bumps the
  unread counts, and sets a `connectionStatus` Jotai atom (Live / Reconnecting)
  shown in the Inbox header.
- **Toast** (sonner, already installed) unless the channel is muted or you're
  already looking at it. **Desktop notification** (Notification API) when the
  tab is hidden and you've turned it on. **Sound** if turned on. A `(3)`
  prefix on the tab title. Preferences are stored per browser with
  `atomWithStorage`.
- **Fallback:** after repeated EventSource errors, unread counts poll every
  30 s through TanStack Query until the stream recovers.

### As built (P5)

- **Proto:** `StreamNotifications(StreamNotificationsRequest{after_id})`
  returns `stream StreamNotificationsResponse { oneof event { InboxNotification
  notification; InboxHeartbeat heartbeat } }` (named for buf's STANDARD lint,
  not `InboxEvent`). `InboxHeartbeat{latest_id, resync}`: the first one marks
  the end of the backfill, then one every 20 s. A client more than 200
  behind gets no backfill, only `resync = true`, and refetches.
- **Broker** (`inbox/broker.go`): generic over the row type, so the `inbox`
  library has no proto dependency. It starts after `GetInboxMaxNotificationID`
  and reads with `ListInboxNotificationsAfter` (oldest first, 200 at a time)
  on each NOTIFY and every 30 s. The LISTEN connection is taken out of the
  pool for good (`Hijack`) and reconnects with backoff from 1 s to 30 s. A
  subscriber more than 256 rows behind is dropped, which closes its stream;
  the client reconnects and backfills. discord_service stops the broker before
  `GracefulStop`, which would otherwise wait on the open streams, and logs
  each stream's close (`inbox stream: closed after 31s (0 open)`).
- **Stream handler** (`apps/grpc/discord_service/inbox_stream.go`): it
  subscribes first, sends the backfill, then live rows, skipping any id it
  has already sent.
- **Envoy:** a `path` match for `StreamNotifications` with `timeout: 0s`,
  placed before the InboxService prefix route.
- **SSE route** (`app/api/inbox/stream/route.ts`): `retry: 3000`, a `: ping`
  every 15 s, and an `id:` on every event, heartbeats included, so
  `Last-Event-ID` is always the stream's position. `?after=` is for a new
  `EventSource` opened after the browser gave up. A client disconnect aborts
  the gRPC call. The standalone production server doesn't gzip it, even when
  the browser asks (`no-transform`).
- **Provider** (`components/inbox/inbox-live-provider.tsx`, in
  `lib/providers.tsx`):
  - Puts each alert at the top of every cached feed whose filters would show
    it. The filters mirror `ListNotifications`.
  - Refreshes the channel list (unread counts) 400 ms after the last event.
  - A fresh connection refetches feeds and counts at its first heartbeat,
    which covers anything stored since the page loaded. A resumed connection
    relies on its backfill, unless the heartbeat says `resync`.
  - Pings are batched over 1.2 s, so a scheduler run gives one "6 new alerts"
    toast. There's no ping when all of an alert's channels are muted, or when
    the inbox view showing it is on screen.
  - Desktop notifications only fire while the tab is hidden and only with
    permission granted. The chime is synthesized with Web Audio (no asset),
    and audio is unlocked on the first click or key press.
  - The tab title gets the sidebar badge's count, e.g. "(3) Kovich Stock
    Alerts", re-applied when Next rewrites `<head>`. (The root layout's
    title was still "Create Next App".)
  - Status is Connecting → Live at the first heartbeat, and Reconnecting
    after 2 errors in a row. While Reconnecting, it refetches counts and
    feeds every 30 s. The P4 hooks no longer poll at all.
- **Notifications menu** in the Inbox header
  (`components/inbox/inbox-notify-settings.tsx`): pop-up in the app (on by
  default), desktop notifications (asks permission), and sound (plays a
  sample), saved with `atomWithStorage` (`lib/store/inbox-live.ts`).
- **Limit:** over plain HTTP/1.1, each tab's stream uses one of the
  browser's ~6 connections to the host, so many open tabs can stall page
  loads. A TLS proxy in front of prod normally speaks HTTP/2, where this
  doesn't apply; check it after deploy.
- **Verified locally:**
  - Unit tests for the broker and handler: ordering, batches, a slow
    subscriber, the safety poll, listener retry, a write landing mid-backfill,
    resync, heartbeats and shutdown.
  - An integration test on Postgres: NOTIFY reaches the stream in about
    25 ms, and a reconnect backfills.
  - Headless Chrome:
    - A test alert reached the open inbox in 161 ms, with no toast.
    - On another page: a toast, the title count, and its View link.
    - Desktop notification and chime while hidden; not marked read until
      visible.
    - A batch gave one toast; a muted channel stayed quiet.
    - Stopping discord_service showed Reconnecting; on restart the alerts
      written meanwhile were backfilled.
  - curl: the stream held for 70 s through Envoy (4 heartbeats, 4 pings); a
    disconnect closed the server stream within a second.

---

## 9. UI

### `/inbox`: the receiving page

```
┌ Inbox ───────────────────────────────────────────────────────── ● Live ┐
│ All alerts      34 │ # technology · 12 new    [1h][1d][1wk][1mo]  🔍 ticker │
│ ROUTED             │─────────────────────────────────────────────────────│
│  # technology   12 │ ▌ Apple Inc. — AAPL                       4:41 PM ET │
│  # financials    3 │ ▌ Pullback in trend                                 │
│  # etfs            │ ▌ Weekly  close > sma(50)   → 231.10 vs 224.80 (+2.8%)│
│ CONDITIONS         │ ▌ Daily   rsi(14) < 35       → 32.40                 │
│  # rsi-oversold  5 │ ▌ 1d · NASDAQ · Technology · US0378331005            │
│ TICKERS            │ ▌ [Open stock] [Edit alert] [Copy]                   │
│  # watchlist     2 │─────────────────────────────────────────────────────│
│ PORTFOLIOS         │   …                                                 │
│  # core-reits  🔕 1│                       [Load older]                  │
│ ⚙ Manage channels  │                                                     │
└────────────────────┴─────────────────────────────────────────────────────┘
```

- **Channel list:** grouped by category, with unread badges and a mute icon,
  plus "All alerts" at the top. `?channel=<id>` in the URL so a channel view
  can be bookmarked.
- **Feed:** newest first, keyset "Load older" (or infinite scroll), timeframe
  chips, ticker search. A "new since you last looked" divider. Opening a
  channel marks it read up to the newest item shown.
- **Alert card** (`components/inbox/alert-card.tsx`): carries the same content
  as the Discord embed. Title is "Company — TICKER"; then the alert name when
  it adds something; conditions grouped by timeframe with live values (bold
  only, not full markdown); chips for timeframe, exchange, economy and ISIN;
  time in ET with a relative time on hover. Actions: open in
  `/database/stock`, open the alert in `/alerts`, copy. It can reuse
  `formatCondition` from the audit page for readable condition labels.

### `/inbox/channels`: management (the Discord pages, in one place)

Tabs:
1. **Channels:** create, inline rename, description, category, color,
   enabled/muted toggles, delete (with confirm), drag-to-reorder (`@dnd-kit`
   is already a dependency).
2. **Routing:** the economy matrix. Rows are economies plus ETFs, Pairs and
   General; columns are Hourly, Daily, Weekly and Monthly; each cell is a
   channel dropdown, the in-app version of the four timeframe tabs on
   `/discord`. A "Copy Daily column → Hourly" button stands in for "Copy Daily
   Webhooks → Hourly".
3. **Conditions:** condition rules per channel. Reuses
   `CustomChannelConditionInput`.
4. **Tickers & Pairs:** reuses `TickerMultiSelect`, `PairMultiSelect` and
   `TimeframeCheckboxes`.
5. **Portfolios:** a channel dropdown per portfolio.
6. **Test & Preview:** send a test notification to a channel, or type a
   ticker, timeframe and condition to see which channels it would reach and
   why.
7. **Import:** "Import my Discord setup" with a dry-run preview and a
   "split by timeframe" option.

The shared rule inputs move from `app/discord/{custom,tickers}/_components/`
to `components/channel-rules/` so both the Discord pages and the in-app pages
use them.

### As built (P3)

- One page, `app/inbox/channels/`, with the seven tabs above; sidebar group
  "Inbox" → "In-App Channels". Data goes through `actions/inbox-actions.ts`
  and `lib/hooks/useInbox.ts` (plain TanStack Query hooks; nothing here needs
  Jotai state). Mutations return `{ok, data}` or `{ok: false, error}` with the
  gRPC status message, because Next.js hides a thrown Server Action's message
  in production. Every mutation invalidates the whole `["inbox"]` key, since a
  rule change moves the counts on the Channels tab.
- **Channels:** create (name, category with suggestions, color, description),
  an edit dialog for rename/category/color/description, enabled checkbox, mute
  bell, delete with confirm. Drag-to-reorder works within a category and saves
  the whole category's order with `ReorderInboxChannels`; the new order shows
  at once and drops out when the refetch lands. A channel with no route and no
  rule says "receives nothing yet".
- **Routing:** the matrix from `GetRouteMatrix`, a channel select per cell
  ("—" clears it), saved per cell; keys only a leftover route still uses are
  flagged "unused". "Copy column" takes any from/to pair.
- **Rules tabs:** `SetChannelRules` replaces a channel's rules of the given
  kinds, so adding or removing one sends that channel's full list for the tab's
  kinds (Conditions: condition + all; Tickers & Pairs: ticker + pair;
  Portfolios: portfolio). The catch-all ("every alert") rule lives on the
  Conditions tab. Portfolios lists every portfolio with its channels and an
  "Add channel…" select, and flags rules whose portfolio was deleted.
- `ConditionRuleInput` (was `CustomChannelConditionInput`) now takes its radio
  group name from `useId`, so two on a page don't share one group.
- Verified with a headless Chrome run against the local stack: every tab's
  create/edit/delete path, routing set/clear/copy, rule add/remove, preview
  reasons, test send, import dry run, and drag order surviving a reload; no
  console errors.

### As built (P4)

- `app/inbox/` (page in a Suspense boundary, since it reads `?channel=`):
  `InboxChannelList` (All alerts, channels by category with unread badges,
  muted bell, disabled struck through, "Manage channels"), `InboxContainer`
  (header with unread count and "Mark all read", timeframe chips, debounced
  ticker search), `InboxFeed` (one per view, keyed by channel).
- Feed: `useInboxFeed` is a TanStack infinite query (50 per page, keyset on
  `before_id`) polled every 20 s (`INBOX_POLL_MS`; paused in a hidden tab).
  A poll refetches the loaded pages from the newest, so new alerts appear on
  top without gaps. The channel list polls at the same rate.
- Read state: the divider uses the `last_read_id` from the first page fetched
  after the view opens and stays put while it's open, so alerts arriving
  meanwhile also land above it. An unfiltered view that's on screen marks
  itself read up to the newest alert shown, including ones that arrive later;
  a filtered view doesn't mark anything (it's a search). "Mark all read"
  calls `MarkRead` with `up_to_id` 0.
- Card (`components/inbox/alert-card.tsx`): title "Company — TICKER" (a
  ratio alert shows the pair, e.g. "XLK/SPY", where Discord shows the first
  leg's company), the alert name only when `displayAlertName` keeps it,
  conditions grouped by timeframe with the values in bold, unmet ones dimmed,
  then timeframe/exchange/economy/ISIN chips and, in All alerts, the channels
  it went to. Time in ET (date added before today), relative time and full
  timestamp on hover. Actions: edit the alert (`/alerts/<id>/edit`), trigger
  history (`/alerts/history?ticker=`), copy as text. `/database/stock` takes
  no ticker parameter, so there's no "open stock" link.
  `lib/inbox-format.ts` ports `parseTimeframe`, `groupByTimeframe`,
  `formatConditions` labels and `displayAlertName` from `discord/`; change
  them together.
- Sidebar: "Inbox" with a badge counting unread in unmuted channels (All
  alerts' count until any channel exists); `NavMain` items take an optional
  `badge`. Channel colours and grouping moved to `components/inbox/`.
- The container renders a placeholder until hydration ends: the Suspense
  boundary hydrates after the sidebar, whose badge may already have filled
  the shared channel query, which otherwise caused a hydration mismatch.
- Verified against the local stack with 54 seeded alerts written through
  `inbox.Store` (real routing) and the Discord import: paging, divider
  position, mark-read on open, badge count, grouping/titles, filters,
  bookmarkable and unknown `?channel=`, copy, and a test alert arriving by
  poll; no console errors.

### Sidebar

A new **Inbox** group with *Inbox* (total unread badge, muted channels left
out) and *In-App Channels*. The existing Discord group stays as it is.

### Front-end plumbing (follows the existing pattern)

`lib/grpc/channel.ts` (adds `inboxClient`) → `actions/inbox-actions.ts`
(Server Actions returning plain `*Data` objects) → `lib/hooks/useInbox.ts`
(TanStack Query) + `lib/store/inbox.ts` (Jotai: preferences, connection
status). The SSE route is the one exception to "everything goes through
Server Actions", because Server Actions can't hold a stream open. This gets
documented in `CLAUDE.md`.

---

## 10. Phases (each one merged and deployed on its own; merging to `main` deploys)

| Phase | What ships | Visible? | Size |
|---|---|---|---|
| **P1: Record** | Migration 015, sqlc queries, `inbox` module (build, resolve, store), wiring into the worker and `EvaluateExchange`, `INBOX_ENABLED`, Dockerfile/go.mod/go.work updates, parity and resolver tests | No. Alerts start accumulating in "All" so there's history when the UI lands | M |
| **P2: API** | `inbox.proto` + `buf generate`, InboxService in discord_service (channels, routes, rules, feed, unread, mark read, preview, test, import), Envoy routes, retention cleanup goroutine | Through grpcurl only | M |
| **P3: Manage** | `/inbox/channels` (all tabs) and the sidebar entries | Yes: create channels or import from Discord | M–L |
| **P4: Inbox** | `/inbox` feed, channel list, alert card, unread and mark-read, using a 20 s poll for now | Yes: alerts visible in the app | M |
| **P5: Live** | Broker + `StreamNotifications`, SSE route handler, live provider, toasts, desktop notifications, sound, tab-title count. Polling becomes the fallback | Yes: real time | M |
| **P6: Polish** | Starred/pinned alerts, keyboard navigation (j/k, mark read), optional "System" channel for worker start/complete/error pings, `CLAUDE.md` + `apps/scheduler/CLAUDE.md` updates | Yes | S–M |

P1 and P2 change nothing you can see and don't touch Discord, so they're safe
to deploy any time. P4 could be merged into P5 if you'd rather wait and get
real time straight away.

### As built (P6)

- Migration 016: `inbox_notifications.starred_at` (partial index on starred
  rows) and `.system` (JSONB), and `system` added to the
  `inbox_channel_rules.kind` check. Idempotent; new nullable columns, so it's
  instant.
- **System channels.** `inbox/system.go`: `SystemEvent` (`kind`, `level`,
  `title`, `lines`; timeframe and exchange go in the row's columns) with
  builders for each status message (`JobStarted`, `JobComplete`,
  `JobSkipped`, `JobFailed`, `WorkerLifecycle`), `SystemChannels` (a rule
  takes events at or above its level, on its timeframes; an event without a
  timeframe, the worker's lifecycle, matches any timeframes), and
  `Store.WriteSystem`, which stores nothing when no channel takes the event.
  The worker records next to each `StatusNotifier` call in
  `handler/common.go`, independent of the Discord status webhooks, through
  `inbox.SystemRecorder` (10 s timeout detached from the job, errors only
  logged). Worker online/stopped is one event per change, where Discord gets
  one per cadence webhook, so a deploy adds two cards, not eight.
- System rows are `source = 'system'`, `ticker = ''`, and are excluded from
  `ListInboxNotifications` and `InboxAllUnreadCount` (All alerts). Channel
  feeds, unread counts and live delivery treat them like any row. Routing
  for alerts ignores `system` rules (unknown kinds are skipped).
- Proto: `RULE_KIND_SYSTEM`, `InboxSystemEvent` on `InboxNotification.system`,
  `InboxNotification.starred`, `ListNotificationsRequest.starred`,
  `ListInboxChannelsResponse.starred_count`, `StarNotification`.
- **Starring.** `StarNotification` sets or clears `starred_at` (NOT_FOUND
  for an unknown id). `starred` lists starred rows from every channel, system
  ones included, with no read position. Retention skips starred rows.
- UI: a System tab on `/inbox/channels` (channel, level, timeframes, and a
  quick start that creates a "System" channel taking everything); a system
  card (icon by kind, level badge, amber/red accent for warning/error); a star
  button on every card with optimistic updates across cached feeds (the
  Starred view refetches the next time it opens, so a card unstarred there
  stays and can be starred again); a Starred row with its count;
  `/inbox?view=starred`. Failed and skipped jobs arriving live use
  error/warning toasts.
- Keyboard (`lib/inbox-keys.ts`, `?` dialog): j/k select (j at the bottom
  loads older), s star, c copy, e edit, h history, Esc clear, `[` `]` previous
  and next view (All, Starred, channels in list order), `/` ticker search
  (Esc leaves it), r mark the view read. Ignored while typing, with
  Ctrl/Cmd/Alt, or while a dialog, menu or list box is open.
- Verified: Go unit tests (routing by level/timeframe, event text, levels),
  a Postgres integration test (system routing, exclusion from All and its
  count, starring, retention keeping starred rows, unstar), and a headless
  Chrome run against the local stack (System tab quick start; four events in
  the System channel only; a failed job arriving live as an error toast with
  All unchanged; j/k/s; `]` to Starred and unstar there; `/` and Esc; `?`
  dialog pausing shortcuts; r on a filtered view; j loading older), no
  console errors. The worker itself wasn't restarted locally (local `.env`
  sends to real Discord), so its wiring is covered by the build and the
  recorder's own tests.

---

## 11. Testing and verification

**Go unit tests**
- Resolver: ratio → Pairs, ETF → ETFs, economy match, a missing timeframe
  falls through to General, no General route means no routed delivery, extra
  rules (condition exact, `price_level`, `multi_timeframe`, ticker,
  order-insensitive pair, portfolio, `all`), timeframe filters, a disabled
  channel, dedup when several rules point to one channel.
- **Parity:** a table of cases run through `discord.Router.ResolveWebhookURL`
  and the in-app resolver with equivalent config must give the same channel.
- Store: one transaction, NOTIFY after commit, a failed flush doesn't touch
  Discord (fake `AccumFlusher`, as in `common_fanout_test.go`).
- Broker: backlog plus live with no duplicates or gaps; catch-up after
  reconnect; a slow subscriber gets dropped.
- `go test ./...` across the workspace. The deploy `test` job iterates every
  `go.work` module, so `inbox` gets picked up automatically.

**Codegen:** run buf with `go run github.com/bufbuild/buf/cmd/buf@v1.47.2
generate` and sqlc pinned at v1.30.0, then restore unrelated `gen/` churn, as
on earlier proto changes.

**Local end-to-end** (set `DISCORD_SEND_ENABLED=false` first, because the
local docker stack posts to the **real** Discord):
1. `docker compose up --build -d`, open `/inbox/channels`, and run Import
   (dry run, then for real).
2. "Send test notification" → a toast plus a new card within about a second,
   on another tab too.
3. Run an exchange from `/scheduler` (`EvaluateExchange`) → cards land in the
   expected channels; Preview agrees with where they landed.
4. Kill `discord_service` mid-stream → the UI shows "Reconnecting". Restart it
   → anything missed gets backfilled through `Last-Event-ID`.
5. `pnpm lint && pnpm build` (`corepack pnpm` locally).

**Prod** (you test on the live site): after P5 deploys, check that SSE isn't
buffered by whatever terminates TLS for stockalertappkovich.com (a test
notification should arrive within about a second), then watch the next real
daily run (close + 40) arrive in-app before Discord.

---

## 12. Risks and gotchas

- **Unknown proxy in front of prod.** TLS for the live domain is handled
  outside this repo. SSE comment heartbeats every 15 s and `X-Accel-Buffering:
  no` cover nginx and Cloudflare (100 s idle limit). Verify after P5. If the
  stream does get buffered, the polling fallback still delivers within 30 s.
- **Two dispatch paths drift.** The worker and alert_service already carry
  copies of `embedConditions` that have to be kept in step. `inbox.FromTrigger`
  becomes the single builder both use.
- **Gaps in "everything after ID X"** under concurrent job flushes (the worker
  runs 2 jobs at once) are prevented by the advisory lock in `Flush` (§6).
- **NOTIFY payload limit** (8000 bytes) isn't an issue, because the payload
  only carries `max_id`. Rows are read from the DB.
- **Long-lived streams through nice-grpc and Envoy:** abort on client
  disconnect or streams leak. Covered by passing `request.signal` and by a
  test that opens and closes tabs.
- **Security:** the UI has no auth, so the Inbox is as public as every other
  page. InboxService is also reachable on prod's public Envoy :8081, like the
  Discord config RPCs today. The planned `127.0.0.1` bind for 8081 covers it
  too.
- **Growth:** 90-day retention plus indexes on `created_at` and the
  delivery PK keeps the tables small. Triggers are a small fraction of the
  audit volume.

---

## 13. Decisions (settled 2026-12-03: all recommendations accepted)

1. **Channel layout on import:** one channel per economy covering all
   timeframes, with timeframe chips in the feed (about 15 channels).
   `split_by_timeframe` stays available as an import option.
2. **Retention:** 90 days (`INBOX_RETENTION_DAYS`, default 90).
3. **Desktop notifications and sound:** off by default; turned on per browser.
4. **Worker status pings** in a "System" channel: later (P6).
5. **Read tracking:** per channel ("read up to here" when you open it).

---

## 14. Files touched (summary)

- **DB:** `database/sql/schema.sql`, `database/sql/migrations/015_inbox.sql`,
  `database/sql/queries/inbox_queries.sql`, `database/generated/*` (sqlc)
- **Go libs:** new `inbox/` module; `discord/routing.go` (`GetAssetType`);
  `discord/custom.go`, `discord/tickers.go` (pure matchers factored out);
  `discord/values.go` (export the values-text helper); `go.work`
- **Worker:** `apps/scheduler/internal/handler/common.go`,
  `apps/scheduler/cmd/worker/main.go`, `apps/scheduler/Dockerfile`, `go.mod`
- **alert_service:** `evaluate_handler.go`, `main.go`, `Dockerfile`, `go.mod`
- **discord_service:** new `inbox_*.go` handlers, `main.go` (register service
  + broker + retention), `Dockerfile`, `go.mod`
- **API:** `proto/inbox/v1/inbox.proto`, `gen/go/inbox/v1/*`,
  `gen/ts/inbox/v1/*`, `envoy.yaml`
- **UI:** `lib/grpc/channel.ts`, `actions/inbox-actions.ts`,
  `lib/hooks/useInbox.ts`, `lib/store/inbox.ts`, `app/api/inbox/stream/route.ts`,
  `app/inbox/**`, `app/inbox/channels/**`, `components/inbox/*`,
  `components/inbox-live-provider.tsx`, `components/channel-rules/*` (moved),
  `components/app-sidebar.tsx`, `lib/providers.tsx`
- **Docs:** `CLAUDE.md` (architecture, SSE exception, env vars),
  `apps/scheduler/CLAUDE.md`
