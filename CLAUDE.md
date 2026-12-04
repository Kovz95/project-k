# Stock-market-viz-app — repo map

Two apps in one repo since 2026-12-03 (plan:
`reit-viz/docs/stock-alerts-merge-plan.md`, which tracks the merger phase by
phase; its last phase, P8 (one stack, login, domain switch), is planned step by
step in `reit-viz/docs/p8-one-stack-plan.md`).

| Folder | What | Runs as | Live |
|---|---|---|---|
| `reit-viz/` | viz: Vite/React client + Express server (better-sqlite3, per-ticker data files). Plans in `reit-viz/docs/*-plan.md`. | the `viz` container (`stockalert-viz`, image `reit-viz/Dockerfile.runtime`) in the alert stack's compose, state in `/opt/reit-viz` (pm2 until P8 Step 3) | https://stockalertappkovich.com and https://45-63-20-126.sslip.io (one login) |
| `stockalert/` | the stock alert app: Go gRPC services, Asynq worker, Postgres, Redis, Envoy, and (until P8 Step 5 deletes it) its old Next.js UI in `stockalert/apps/ui/web`, no longer public. Read `stockalert/Claude.md` first; deeper ones in `stockalert/apps/scheduler/`, `stockalert/expr/`, `stockalert/apps/ui/web/`. | Docker Compose in `/opt/stockalert` | served through viz's Stock Alerts section |

Both run on the same Vultr box (45.63.20.126).

## Deploys

A push to `main` deploys production. Since P8 Step 3 one workflow deploys
both apps: `.github/workflows/deploy-stack.yml`. Docs-only (`*.md`,
`reit-viz/docs/`) and workflow-only pushes don't deploy.
- It runs Go tests, the old UI's build, and viz's type-check, tests and build.
- It ships `stockalert/` and the viz release, backs up viz's data, then runs
  `docker-compose build` and `up -d` with the `viz` profile.
- A viz that fails its health check is replaced by the previous image.
- `server-p8-viz.yml` inspects or restarts the viz container, or rolls back
  to pm2.
- `deploy-full.yml` (pm2) is retired: manual only, and it refuses to run while
  the container serves.

Don't merge or push to `main` unless you mean to deploy. PRs touching
`stockalert/` get `stockalert-ci.yml` checks.

## The Stock Alerts section in viz

The alert app's UI is being rebuilt inside viz as `#/stock-alerts/...`, page by
page (plan phases P1–P7). How it fits together:

- `reit-viz/server/stockAlerts/`: the gRPC client (`channel.ts`, endpoint
  `STOCKALERT_GRPC_ENDPOINT`, default `127.0.0.1:8081` = the published Envoy),
  the buf output `gen/` (a second TS target in `stockalert/buf.gen.yaml`, so
  `buf generate` updates it), `POST /api/sa/:module/:fn` (`routes.ts`),
  which calls the ported Server Actions in `actions/`, and the inbox's live
  stream `GET /api/sa/inbox/stream` (`inboxStream.ts`, Server-Sent Events).
- `reit-viz/client/src/stock-alerts/`: the pages, mirroring
  `stockalert/apps/ui/web`. `shell/` (section layout, sidebar, page list,
  query client; `StockAlertsLive` and `StockAlertsNavBadge`, which App.tsx
  mounts app-wide: the inbox live provider with its toasts, and the unread
  badge on the top-nav entry, on every viz page; the live provider stays off in
  kiosk mode), `lib/nav.tsx` (next/link + next/navigation on wouter),
  `lib/remote.ts`, and `components/ui/` (adapters onto viz's primitives) are
  written by hand, except the `components/ui/` files listed under `uiCopy` in
  the port manifest (Base UI combobox and friends, which viz lacks, and
  `table`, whose spacing differs from viz's). The dialog adapter drops viz's
  `data-fit-dialog`: viz's global CSS caps it with `!important`, which
  overrode every alert dialog's own width. The section puts its QueryClient
  into jotai's default store (`queryClientAtom`), which the Discord pages'
  `atomWithQuery` stores read; the alert app's `<QueryClientAtomProvider>`
  would make a new store, and reset the pages' state, on every mount.
- Everything else there, and `server/stockAlerts/actions/`, is **generated** by
  `node reit-viz/scripts/stock-alerts-port.mjs` from the entry pages in
  `reit-viz/scripts/stock-alerts-port.json`. Never edit those copies: change
  the Next original, then re-run the script (`--check` lists stale copies).
- A new page: add its entry to the manifest, run the script, add it to
  `shell/pages.ts` (`ported: true`) and `PAGE_COMPONENTS` in
  `shell/StockAlertsSection.tsx`, and to `PAGES` (+ any new read actions) in
  the checker. A route that isn't a sidebar entry (`/alerts/:id/edit`, or one
  of the Next app's server-side redirects, rewritten in `shell/redirects.tsx`)
  goes in `OTHER_ROUTES` instead.
- Cross-links (P7) live in `client/src/stock-alerts/viz/`, written by hand.
  "Open in Charts" on the alert pages is `<ChartLink>`: the Next original
  `lib/chart-link.tsx` renders nothing (the old site has no Charts), and the
  port script's `VIZ_OWN` map points its imports at `viz/chart-link.tsx`.
  "Create alert" on viz's Charts and screeners is `CreateAlertButton`
  (`viz/create-alert.tsx`): it opens Add Alert with `?ticker=`, `?ticker2=`,
  `?timeframe=`, `?conditions=` (JSON `ConditionEntry`s without ids), `?once=1`
  and `?from=`, which the Next original's `AddAlertPrefill` reads and clears;
  that works on the old site too. Symbol spellings (`.BU` ↔ `.RO`, Iceland
  `.IS` ↔ `.IC`, `-UT.TO` ↔ `-UN.TO`, Santiago `X.A.SN` ↔ `X-A.SN`, BSE codes
  by ISIN) are in `viz/symbols.ts`; alert conditions → Charts indicators in
  `viz/condition-indicators.ts`; Universal Screener signals → alert conditions
  in `viz/universal-prefill.ts`. Tests: `npx tsx --test
  reit-viz/scripts/stock-alerts-crosslinks.test.ts`.
- The Inbox pop-out (`reit-viz/docs/inbox-popout-plan.md`): `?popout=inbox`
  or a window named `stock-alerts-inbox*` (`lib/popout.ts`) makes App.tsx
  render only `shell/InboxPopout.tsx`, with no AutoSaveManager (like kiosk).
  The generated Inbox code reaches viz through the alert app's
  `lib/inbox-window.ts` (no-op hooks; `VIZ_OWN` → `viz/inbox-window.tsx`):
  read only while a pop-out has focus, main windows quiet while one is open
  (BroadcastChannel `stock-alerts-inbox`), the Pop out / Keep on top buttons.
  In a pop-out, `lib/nav.tsx` sends any page but the Inbox to the viz window
  that opened it (`viz/main-window.ts`). Viz-only controls carry
  `data-viz-only`, which the checker leaves out of its text comparison.
- **Viz-only pages** (no Next original; P8 deletes the Next UI, so new UI is
  written in viz only): the page lives in `client/src/stock-alerts/viz/<name>/`,
  its server module in `server/stockAlerts/vizActions/` (listed in
  `vizActions/index.ts`, which `routes.ts` merges with the generated
  `ACTION_MODULES`; the port script never touches either folder), with a
  hand-written client stub beside the page. Register it in `shell/pages.ts`
  and `PAGE_COMPONENTS` like a ported page, and in the checker's
  `VIZ_ONLY_PAGES` (it has no old-site page to compare with) plus its own
  block. The first is **Breadth** (`viz/breadth/`, Data group;
  `reit-viz/docs/breadth-plan.md`): the share of each RBICS level / country /
  exchange / portfolio above one or two moving averages, from
  `PriceService.GetBreadth`. Not a page but the same pattern: **Discord on/off**
  (`viz/discord-delivery/`, `vizActions/discord-delivery-actions.ts`), two
  switches (alerts, job status) that the shell shows above every `/discord*`
  page, plus an "alerts off" note on the sidebar's Discord heading; the worker
  reads them before each send (`stockalert/discord/delivery.go`).
- Check with `node reit-viz/scripts/verify-stock-alerts.mjs [vizBase] [oldSite]`
  (read-only; compares each ported page with the old site's, before and after
  its steps; it presses Add Alert's save in both tabs, blocked in the browser,
  to compare what each would send; on the Discord pages the old tab lets only
  the checker's own reads out, so no save or test send can reach Discord) and `npx tsx reit-viz/scripts/stock-alerts-bridge.test.ts` (the
  `/api/sa` bridge, including the heartbeat that keeps long calls alive
  through nginx, and the inbox stream). The checker opens the Inbox only on
  its Starred view: any other view marks alerts read.
- **Site login** (`reit-viz/server/auth.ts`, P8 Step 2): with `VIZ_LOGIN_HASH`
  in viz's `.env`, every request needs the session cookie except `/login`,
  `/logout`, `/healthz` and `/api/auth/status`. viz's own calls to itself
  (worker threads, scan prewarm) must send `internalHeaders()`. A new
  server-to-self fetch that skips them gets 401. The checker and
  `reit-viz/scripts/prod-read.mjs` sign in with `VIZ_PASSWORD`. In CI,
  `.github/workflows/verify-prod.yml` does it with the `VIZ_LOGIN_PASSWORD`
  secret: `login`, `read` (get/list/search only) or `checker`. Tests:
  `npx tsx reit-viz/scripts/auth.test.ts`.
- **The old domain** (P8 Step 4, `server-p8-domain.yml`): stockalertappkovich.com
  serves viz too. The old Next page paths (`/inbox?channel=x`) get a 302 into
  the section (`server/oldSiteRedirects.ts`, list in
  `shared/stockAlertsOldSite.ts`), and a bare `/` on that host opens
  `#/stock-alerts` (`shell/alertSiteHome.ts`). With no old site left to compare
  against, the checker runs with `none` as its second argument (viz alone).
  Tests: `npx tsx reit-viz/scripts/old-site-redirects.test.ts`.

## Local

- `stockalert/.env` (gitignored) sets `COMPOSE_PROJECT_NAME=stock-market-alert-app`,
  so `docker compose` run in `stockalert/` reuses the existing local containers
  and volumes.
- The local alert worker posts to **real Discord**. Don't trigger evaluations,
  scheduler starts or Discord test sends locally.
- Viz's verify server (`npx vite --config vite.verify.config.mts` in
  `reit-viz/`, port 5210) serves the client from source and answers `/api/sa/`
  from source against the local alert stack's Envoy; the rest of `/api` goes
  to the local viz container on 5001.
- Don't start the built viz server (`node dist/index.cjs`) with `reit-viz/` as
  its working directory: on boot it moves the tracked `data/*.json` into
  `data/modes/<vendor>/` (`server/dataMode.ts`, data under `process.cwd()`).
  To smoke-test a build, run it from a scratch folder.
