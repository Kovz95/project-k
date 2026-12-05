# Stock alert app → viz: full merger plan

**Date:** 2026-12-03 · **Status:** P0 deployed (`e6bde339`); P1 deployed (`43f41afb`); P2 deployed (`f5496e51`); P3 deployed (`ae8c2c17`); P4 deployed (`7b242564`); P5 deployed (`a8c29132`); P6 deployed (`af0ff8dc`); P7 deployed (`e4a4bf16`); P8 done 2026-12-04, step by step in [p8-one-stack-plan.md](p8-one-stack-plan.md): viz in Docker, one deploy, login, stockalertappkovich.com → viz, Next UI deleted, pm2 gone, old repo archived. **The merger is complete.**

## The ask

> "do you think it's possible to combine this app into (roll it into) the stock
> viz app? as it's own set of tabs" → "write the plan for merging into viz" →
> "go with the recommendations, start P0" → "I want a full merger of the two apps"

Follow-up answers (2026-12-03):

- **One repo, one deploy.** viz's repository is the home.
- **The backend moves into viz unchanged.** The Go code, the migrations and the
  Docker setup come over as they are; nothing is rewritten in TypeScript.
- **Defaults accepted:**
  - name "Stock Alerts", with viz's own page relabelled "Screen Alerts"
  - inbox pings on every viz page
  - a single-password login before the domain switch
  - stockalertappkovich.com → viz
  - price data stays separate for now

"The alert app" is `C:\Users\NickK\Projects\Stock-market-alert-app` (GitHub
`Kovz95/Stock-market-alert-app`, live at https://stockalertappkovich.com).
"viz" is `C:\Users\NickK\Projects\project-k`, named Stock-market-viz-app until 2026-12-05 (GitHub
`Kovz95/project-k`, named reit-viz-backup until 2026-12-05, live at https://45-63-20-126.sslip.io).

## End state

One repository, `project-k`:

```
project-k/
├── reit-viz/          viz (Vite/React client + Express server), now with a
│                      Stock Alerts section (all 18 alert pages + Dashboard)
├── stockalert/        the alert app's backend, moved in with its git history:
│                      Go services, worker, libs (alert, expr, indicator,
│                      calendar, discord, inbox), database/, proto/, gen/,
│                      docker-compose.yml, envoy.yaml
└── .github/workflows/ one deploy for everything
```

- One site and one login: the Stock Alerts section lives inside viz.
- stockalertappkovich.com serves viz, and old links redirect into the section.
- One Docker stack on the Vultr box: viz runs as a service next to the alert
  services and reaches Envoy in-cluster. Envoy, Postgres and Redis are no
  longer published to the internet.
- The old Next.js UI (`stockalert/apps/ui/web`) is deleted.
- `Kovz95/Stock-market-alert-app` is archived (read-only). It keeps the full
  history and the 478 MB database dump.

The engine is not rewritten. The calendars generated from `exchange_calendars`,
the bar-finality and half-day rules, the closed-candle hourly runs, and the
inbox routing that tests hold identical to Discord routing all keep running as
they are.

## What exists (inventory, 2026-12-03)

| | Alert app | viz |
|---|---|---|
| UI | Next.js 16 App Router, React 19, Tailwind v4 shadcn, sonner; 25 routes, ~45k lines (Add Alert 14.3k, Scanner 3.0k, Inbox 2.4k + 0.9k, Audit 2.3k, Price DB 1.9k, Portfolios 1.9k, Discord 1.3k, Scheduler 1.1k) | Vite 7, React 18, Tailwind v3 shadcn, `use-toast`; wouter 3.9 with **hash routing** (`/#/page`); 70 pages, ~300k lines |
| Server boundary | 17 `actions/*.ts` files (114 Server Actions) + one SSE route | Express 5: `server/routes.ts` + feature modules |
| Backend | Go 1.24 workspace: 4 gRPC services, Asynq worker, Postgres 16, Redis 7, Envoy | Express + better-sqlite3 + per-ticker data files |
| Hosting | Docker Compose in `/opt/stockalert` | pm2 in `/opt/reit-viz` (:8090) |
| Deploy | `deploy.yml` on push to main; secrets SERVER_HOST, SSH_USER, SSH_PASSWORD, DEPLOY_PATH, DISCORD_WEBHOOK_URL | `deploy-full.yml` on push to main (backup, pm2 restart, rollback); secret VULTR_SSH_PASSWORD, host/user/dir default to 45.63.20.126 / root / /opt/reit-viz |
| Git | 348 commits; reachable history is small (largest file 1.7 MB) apart from `db_snapshot/stockalert_full.dump` (478 MB in Git LFS) | 1,570 commits, 39 MiB |
| Login | none | none |

Notes:

- **All three apps run on one box** (45.63.20.126): the alert stack in Docker,
  viz under pm2, and a third app ("Recomposition tracker") that owns the bare
  IP and its sign-in page.
- Envoy (:8081), Postgres (:5433) and Redis (:6378) are published on
  `0.0.0.0`.
- Every streaming Server Action (`SearchAlertsStream` ×2, `UpdatePrices`) reads
  its stream to the end and returns one value. Only the inbox SSE route stays
  open.
- Five returned fields are real `Date` objects (in `audit-actions`,
  `discord-custom-actions` and `discord-ticker-actions`).
- Viz's own `/alerts` page is *screen alerts* (`docs/screen-alerts-plan.md`), a
  different feature. Viz also already uses `/scanner`.
- Viz's query client uses `staleTime: Infinity` and a URL-based default
  `queryFn`. The alert pages expect a 30-second `staleTime`.

## 1. The repo merge (P0)

- The alert repo's `main` is rewritten in a scratch clone so every path sits
  under `stockalert/` (`git filter-branch --index-filter`, with
  `--prune-empty`).
- `db_snapshot/stockalert_full.dump` is dropped on the way. It would take most
  of the 1 GB of free GitHub LFS storage, and the only thing that reads it is
  the one-off `sync-db-to-vultr` workflow. It stays in the archived repo.
- That history is merged into viz on a branch with
  `--allow-unrelated-histories`. `git log` and `git blame` under `stockalert/`
  keep working; the commit hashes differ, but the archived repo still has the
  originals.
- Nothing inside `stockalert/` changes paths, because `go.work`, compose,
  `buf.gen.yaml` and the pnpm workspace are all relative.
- **Workflows.** GitHub only reads the root `.github/`, so the alert workflows
  move up and are adapted:
  - `stockalert-deploy.yml` is the old `deploy.yml`:
    - It triggers on push to main for `stockalert/**`, plus a manual run.
    - It works in `stockalert/`.
    - The host, user and directory come from viz's variables with the same
      defaults (45.63.20.126, root, `/opt/stockalert`).
    - The password is `SSH_PASSWORD`, falling back to viz's
      `VULTR_SSH_PASSWORD`, since both workflows SSH as root to the same box.
      If the passwords differed, the copy step fails before the server is
      touched.
    - The Discord failure ping stays optional.
  - `stockalert-ci.yml` is the old PR check, limited to `stockalert/**`.
  - `stockalert-verify-discord.yml` is the manual diagnostic.
  - The one-off `sync-db-to-vultr`, `sync-tickers-to-vultr` and `diag-fmp-usage`
    workflows are not carried over; they stay in the archived repo.
  - Viz's `deploy-full.yml` ignores `stockalert/**`, so a backend change doesn't
    restart viz.
- A root `CLAUDE.md` maps the repo (`reit-viz/` and `stockalert/`), and
  `stockalert/Claude.md` explains where it lives now.
- **Cut-over order (on the push):**
  1. Push viz `main`. `stockalert-deploy` redeploys `/opt/stockalert` with the
     same code.
  2. Confirm it went through: containers healthy, site 200.
  3. Only then disable the alert repo's deploy workflow (`gh workflow disable`),
     so nothing deploys from two places.
  4. Archive the alert repo at the end (P8).
- **Local:**
  - Compose names volumes after its folder. To keep the local database, the
    local `stockalert/.env` sets
    `COMPOSE_PROJECT_NAME=stock-market-alert-app`. The prod folder stays
    `/opt/stockalert`, so prod's project name doesn't change.
  - Your uncommitted files in the old folder (the xlsx/csv backups,
    `research/`, `new indicator.txt`, `indicator/td_verify_test.go`, and the
    edit to `docs/ALERTS_TABLE_SORT_PLAN.md`) stay in the old folder. Move any
    you want to keep.
- **Claude's memory** is stored per folder. Future sessions should open the
  viz repo, so the alert project's notes are copied into viz's memory at the
  cut-over.

## 2. Target architecture (P1–P7, before the one-stack step)

```
Browser ─► nginx ─► viz Express (:8090)
                      ├─ existing viz routes
                      ├─ POST /api/sa/:module/:fn   → reit-viz/server/stockAlerts/actions/*
                      └─ GET  /api/sa/inbox/stream  (SSE)
                               │ nice-grpc
                               ▼
                         Envoy 127.0.0.1:8081 ─► Go services · worker · Postgres · Redis
```

After P8, viz runs in the compose stack and dials `envoy:8081`.

## 3. Layout and navigation

- **Top nav:** a new **Stock Alerts** entry, with a badge showing the inbox
  unread count (unmuted channels). Viz's bell stays for screen alerts, and its
  page is relabelled **Screen Alerts** in the nav and the command palette.
- **Inside the section:** the alert app's left sidebar (Alerts / Inbox /
  Discord / Data, 18 entries), with the Dashboard as the home page.
  - Until a page is ported, its entry links to the same page on the current
    site, marked as such.
  - Viz's top nav stays visible.
- Section pages are **lazy-loaded**, one chunk per page.
- The **inbox live provider is mounted app-wide** (pings, badge, unread count
  in the tab title).
- The section's pages are listed in viz's command palette.
- The section has **its own TanStack `QueryClient`** with the alert app's
  defaults (30 s `staleTime`, no refetch on focus). It wraps the section and
  the app-wide live provider. That keeps the alert query keys out of viz's
  cache and away from its `staleTime: Infinity`.

## 4. How the UI port works

### 4.1 Server

- **Generated code.** `stockalert/buf.gen.yaml` gets a second TypeScript output
  into `reit-viz/server/stockAlerts/gen/`, so one `buf generate` updates both
  copies and viz builds on its own.
  - Those files import `@bufbuild/protobuf/wire` and `nice-grpc-common`, which
    resolve from viz's `node_modules`.
  - `stockalert/gen/ts` goes away with the Next UI in P8.
- **`server/stockAlerts/channel.ts`**: the same as the Next app's
  `lib/grpc/channel.ts` (16 MiB message limits). The endpoint is
  `STOCKALERT_GRPC_ENDPOINT`, default `127.0.0.1:8081`, which reaches the
  published Envoy from the host today.
- **`server/stockAlerts/actions/*.ts`**: the Next action files with
  `"use server"` removed and their imports rewritten by
  `scripts/stock-alerts-port.mjs`, which every phase reuses. The converters
  don't change.
- **`server/stockAlerts/routes.ts`**: `POST /api/sa/:module/:fn`.
  - Only exported functions of the listed modules are callable; anything else
    gets 404. That's the same surface Server Actions expose today.
  - The arguments travel as a JSON array through a small codec
    (`shared/stockAlertsWire.ts`) that keeps `Date` values and `undefined`
    arguments, so the action code needs no edits.
  - A thrown error comes back as `{ error }` with status 500, and the client
    throws it with the real message (Next hid it in production).
- **SSE** (`GET /api/sa/inbox/stream`, P3) is a port of `route.ts`: the same
  headers, `id:` on every event, pings every 15 s, and the gRPC call aborted
  when the response closes. Viz's global `compression()` would buffer the
  stream, so the route sends `Cache-Control: no-transform` (compression skips
  it) and `X-Accel-Buffering: no` for nginx. Test with `curl -N` through nginx.
- **Long calls:** `updatePrices` can run for minutes, and nginx drops an
  upstream that sends nothing for 60 s. Once a call has run for 20 s, the
  bridge starts the response (200) and sends a space every 15 s until the JSON
  follows; leading whitespace is valid JSON, and `compression()` is flushed
  each time. An error after that point is `{ error }` with status 200, which
  the client already checks. No nginx change is needed (P2).

### 4.2 Client

- Everything lives in **`reit-viz/client/src/stock-alerts/`** and mirrors
  `apps/ui/web` (`app/`, `components/`, `lib/`, `hooks/`).
- **Action stubs** are generated:
  ```ts
  import type * as M from "../../../../server/stockAlerts/actions/inbox-actions";
  export type * from "../../../../server/stockAlerts/actions/inbox-actions";
  export const { listInboxNotifications /* … */ } = remote<typeof M>("inbox-actions");
  ```
  The import is type-only, so the `*Data` types keep one source and the hooks
  don't change.
- **Navigation.** `next/link` and `next/navigation` (`useRouter`, `usePathname`,
  `useSearchParams`, `useParams`, `redirect`) are replaced by
  `stock-alerts/lib/nav.tsx` on wouter.
  - The section mounts with `<Route path="/stock-alerts" nest>`, so ported code
    keeps its own paths.
  - Wouter's hash `navigate` puts `?query` in the real query string and
    **doesn't clear an old one**, so the shim always sets or clears it.
- **Imports.** `@/components/ui/*` resolves to viz's primitives when viz has
  them; otherwise the alert copy goes into `stock-alerts/components/ui/`.
  `@/lib/utils` is viz's `cn`. Every other `@/…` maps to `@/stock-alerts/…`.
- **Libraries:**
  - Add `jotai`, `sonner`, `@dnd-kit/*`, `@tanstack/react-table`, and on the
    server `nice-grpc` and `@bufbuild/protobuf`.
  - `jotai-tanstack-query` goes: its 3 files become plain `useQuery`.
  - zod is v3 in viz and v4 in the alert app; check each use.
  - React 19 → 18: none of the 19-only hooks are used.
- **Tailwind v4 → v3:**
  - `outline-hidden` → `outline-none`, `shadow-xs` → `shadow-sm`
  - `@container` needs `@tailwindcss/container-queries`
  - rewrite the `not-data-*` / `in-data-*` variants
  - The token names match, so the pages take viz's dark/light theme.
- **Toasts:** sonner, mounted once, used by the section.
- **Keyboard:** viz's global handler (`?` for help, `1`–`9` to jump pages)
  returns early on `event.defaultPrevented`, so the inbox's `?` doesn't open
  both dialogs.
- Per-browser settings (inbox desktop notifications and sound) are switched on
  again once after the move.

## 5. Phases

Each phase is one viz branch → merge → push. **A push to viz `main` deploys:**
viz for `reit-viz/**`, the backend for `stockalert/**`, and after P8 the one
stack.

The old site keeps working against the same backend until P8. Read state,
stars and alerts are stored server-side, so either UI can be used at any time.

| Phase | Scope | Notes |
|---|---|---|
| **P0 Repo merge** | alert history under `stockalert/` (without the dump), adapted root workflows, viz deploy ignores `stockalert/**`, root `CLAUDE.md`, local `.env` with `COMPOSE_PROJECT_NAME` | push → `stockalert-deploy` redeploys the same code; then disable the alert repo's deploy |
| **P1 Foundation + Dashboard** | deps, buf output into viz, `channel.ts`, `/api/sa` dispatcher + wire codec, `remote()`, nav shim, port script, section shell (sidebar, nav entry, own QueryClient, sonner), viz `defaultPrevented` fix, **Dashboard** | the Dashboard exercises 5 action files (alert, audit, dashboard, signal-performance, stock-database) |
| **P2 Data tabs** | Scheduler Status, Exchange Hours, Stock, Indicator Library, Price Database (the long update call) | the timeout question |
| **P3 Inbox** | Inbox, In-App Channels, SSE route, app-wide live provider, nav badge | the compression/nginx check |
| **P4 Alerts** | Alerts list, Edit, Delete, Alert Monitoring, History, Health, Signal Performance, Portfolios | |
| **P5 Add Alert + Scanner** | the condition builder (14.3k lines) and the Scanner | riskiest: the conditions must match byte for byte |
| **P6 Discord** | Discord Channels (4 timeframes), Custom, Ticker | their test buttons post to real Discord |
| **P7 Cross-links** | "Create alert" from viz Charts and screener hits; "Open in Charts" from alerts, inbox cards and scanner results; FMP ↔ viz symbol map | |
| **P8 One stack + cut-over** | viz becomes a compose service (prod data mounted from `/opt/reit-viz`), one deploy workflow for the stack, login, nginx: stockalertappkovich.com → viz with redirects, Envoy/Postgres/Redis no longer published, Next UI and `gen/ts` deleted, docs, alert repo archived | backup first; viz under pm2 stays restorable until it's proven |

**P5: keeping conditions identical.**

- The builder's logic files (`types.ts`, `conditionCatalog.ts`,
  `pullbackPreset.ts`, `setupRules.ts`, `lib/indicator-library.ts`…) are copied
  byte for byte.
- A parity script diffs them against `stockalert/apps/ui/web` until P8.
- A round trip on the local stack, with no evaluation runs:
  1. Enter the same inputs in the old and the new Add Alert.
  2. Read both alerts back with `GetAlert`.
  3. Compare, then delete both.
- The Go tests that pin the preset strings keep guarding the copies.

**P7: cross-links.**

- Add Alert takes `?ticker=` (plus a condition where a viz signal has a
  matching alert condition).
- "Open in Charts" uses `lib/chartIndicatorHandoff.ts`.
- FMP symbols (`MOL.BD`, `GOLD.AX`) map to viz symbols by ticker, then ISIN. A
  name viz doesn't hold shows "not in viz".
- Indicators with the same name can differ (HARSI), so hand-offs say which
  definition they carry.

**P8: one stack.**

> Superseded by the detailed plan in [p8-one-stack-plan.md](p8-one-stack-plan.md)
> (2026-12-04): it closes the exposed ports first and adds the login before
> the Docker move.

- viz's Dockerfile already builds it (the local `reit-viz` container).
- Prod mounts `/opt/reit-viz/{data,uploads,.env,data.db}` into the container.
  The nginx upstream for the sslip.io site moves from pm2 :8090 to the
  container, and pm2 is stopped but kept installed until the container has run
  through a nightly cycle (screen alerts, setups log, VS models, abs direction).
- The two deploy workflows become one:
  1. tests: Go modules, viz type-check and build
  2. package
  3. `docker-compose build`
  4. `up -d`
  5. health check
- Login (single password, signed cookie) goes live in the same deploy as the
  domain switch.
- The server never sees the part after `#`, so `/inbox?channel=x` redirects to
  `/?channel=x#/stock-alerts/inbox`.

## 6. Verification (every phase)

- `go build ./... && go test ./...` for every `stockalert/go.work` module when
  the backend changes; `npx tsc --noEmit -p tsconfig.json` and `npm run build`
  in `reit-viz`.
- **Locally:** viz's dev server against the local Docker stack (Envoy on
  `127.0.0.1:8081`).
  - The local worker posts to **real Discord**.
  - So locally there's no Run/Evaluate, no scheduler Start, no Discord test
    messages, and no restarting the local worker.
- **`verify-stock-alerts-<phase>.mjs`**: a CDP crawl of every ported page (no
  console errors, main interactions), plus a side-by-side check that old and
  new pages show the same data.
- **After each deploy:** the crawl runs against https://45-63-20-126.sslip.io
  (viz's standing rule), read-only unless you OK a write.

## 7. Risks

| Risk | Mitigation |
|---|---|
| The repo merge redeploys prod | it's the same code; the deploy builds first, so a failed build leaves the old containers serving; the alert repo's deploy stays live until the new one has succeeded |
| The new deploy's password differs | it fails at the copy step, before the server is touched; then add `SSH_PASSWORD` to viz's secrets |
| Local data orphaned by a new compose project name | `COMPOSE_PROJECT_NAME` in the local `.env` |
| Condition strings drift during the port | byte-for-byte copies, the parity script, the round trip |
| SSE buffered by `compression()` or nginx | skip compression on that route + header, then `curl -N` |
| Price update cut off at 60 s | the bridge's whitespace heartbeat (P2) |
| Wouter keeps a stale `?query` | the shim always sets or clears it |
| viz's prod move into Docker (P8) | backup first, pm2 kept restorable, a nightly cycle checked before removing it |
| No login until P8 | P8 adds it before the domain switch; viz's sslip.io address is just as open today |

## 8. Size

About 11–13 focused sessions:

| Phase | Sessions |
|---|---|
| P0 | 1 |
| P1 | 1–2 |
| P2 | 1 |
| P3 | 1 |
| P4 | 1–2 |
| P5 | 2 |
| P6 | 1 |
| P7 | 1–2 |
| P8 | 2 |

## 9. As built

### P0 (2026-12-03, merged `e6bde339`, deployed)

- **History.** Merge commit `ef867e31` brings the alert app's 348 commits
  (main at `fb1a582`), rewritten so every path is under `stockalert/`. The
  branch has 1,919 commits.
  - The rewrite ran `git filter-branch` with `core.protectNTFS=false`, because
    the first commit holds a file named `nul`, a name Windows reserves; the
    file is gone from the current tree.
  - `db_snapshot/stockalert_full.dump` is absent from every commit.
  - The `stockalert/` tree matches `fb1a582` file for file, except the dump.
  - `git log -- stockalert/…` works, for example the P6 commit for
    `stockalert/inbox/system.go`.
- **Workflows:**
  - `.github/workflows/stockalert-deploy.yml` (the old `deploy.yml`, run in
    `stockalert/`) and `stockalert-ci.yml`.
  - `deploy-full.yml` ignores `stockalert/**`.
  - `stockalert/.github/` is removed. `verify-discord-vultr` wasn't carried
    over because its script (`scripts/maintenance/verify_discord_vultr.sh`) no
    longer exists.
  - The deploy needs no new secret if the alert box's root password is viz's
    `VULTR_SSH_PASSWORD`. Otherwise its copy step fails before touching the
    server.
- **Other files:** a root `CLAUDE.md` (repo map); `stockalert/Claude.md`
  (location, deploy section, version 2.1.0); the snapshot README (where the
  dump is now); the LFS rule dropped from `stockalert/.gitattributes`; the
  inbox plan's P6 status line.
- **Local:** `stockalert/.env` is copied from the old folder (gitignored) and
  adds `COMPOSE_PROJECT_NAME=stock-market-alert-app`. `docker compose config`
  in `stockalert/` resolves to that project and the same volumes.
- **Checked:**
  - All 13 `go.work` modules build and pass `go test` from `stockalert/`.
  - The workflows parse as YAML. actionlint wasn't allowed to run here, so
    GitHub's run is the first full check.
- **Pushed and deployed** 2026-12-03:
  - `stockalert-deploy` run 47197918443: tests 3 min, deploy 7 min. It used
    viz's `VULTR_SSH_PASSWORD`; no new secret was needed. The alert services
    are healthy, Postgres and Redis were not restarted, stockalertappkovich.com
    answers 200, and the scheduler responds.
  - viz `deploy-full` run 47197918471: OK.
  - The old repo's "Deploy to Vultr" workflow is disabled; its other workflows
    run only by hand or on PRs until the repo is archived in P8.
  - Claude's notes from the alert project were copied into viz's memory.

### P1 (2026-12-03, merged `43f41afb`, deployed)

- **Server** (`reit-viz/server/stockAlerts/`):
  - `gen/`: the second buf TS output (same plugin and options as `gen/ts`;
    generated, then diffed: identical).
  - `channel.ts`: the five clients; `STOCKALERT_GRPC_ENDPOINT`, default
    `127.0.0.1:8081`.
  - `routes.ts`: `POST /api/sa/:module/:fn` over the modules in
    `actions/index.ts` (own exported functions only; anything else 404) and
    `GET /api/sa/health`. Registered from `server/routes.ts` inside a
    try/catch, so a broken bridge can't stop viz starting.
  - `shared/stockAlertsWire.ts`: the codec (Date, undefined, NaN/Infinity,
    bigint).
- **Port script** `reit-viz/scripts/stock-alerts-port.mjs` + `stock-alerts-port.json`
  (entries: `app/page.tsx`). It follows the imports and writes the Server
  Actions to `server/stockAlerts/actions/` (with client stubs and the module
  registry) and everything else to `client/src/stock-alerts/`. Rewrites:
  - imports: next/link + next/navigation → `lib/nav`, `@/…` → `@/stock-alerts/…`,
    `@/components/ui/*` → the adapters, `lib/utils` and `hooks/use-mobile` →
    viz's, gen → `server/stockAlerts/gen`;
  - Tailwind v4 → v3: **stacked variants reversed** (v4 applies them left to
    right, v3 right to left: `*:data-[slot=card]:x` → `data-[slot=card]:*:x`;
    without it the KPI cards lost their gradient), important suffix → prefix,
    `**:data-[…]` → `[&_[data-…]]`, `has-data-[…]` → `has-[[data-…]]`,
    `bg-(--x)` → `bg-[var(--x)]`, renamed utilities (`shadow-xs`,
    `outline-hidden`, `ring-3`…);
  - viz theme tokens are bare HSL triplets, so a colour `var(--primary)` →
    `hsl(var(--primary))`;
  - warnings for React 19-only hooks, zod, unsupported v4 variants, and
    missing adapters. `--check` lists stale copies.
- **Client** (`reit-viz/client/src/stock-alerts/`): `lib/remote.ts`,
  `lib/nav.tsx` (Link with real hrefs, useRouter, usePathname,
  useSearchParams, useParams; always sets or clears the query string),
  `components/ui/` (button, badge, chart, skeleton re-export viz's; select
  adds `size` and data-slot; toggle-group adds data-slot; card is the alert
  card in Tailwind v3 with viz's border), `shell/` (section with sidebar,
  `NotMovedYet` for unported paths, sonner `Toaster`, scroll-to-top; the
  page list; the section QueryClient).
- **viz:** top-nav **Stock Alerts** (after Setups); palette gets "Screen
  Alerts" + "Stock Alerts › Dashboard"; the bell, the Alerts page heading and
  the AlertMe link say Screen Alerts; the global key handler skips events a
  page already handled (`defaultPrevented`); `@tailwindcss/container-queries`.
- **Dependencies:** `nice-grpc`, `nice-grpc-common`, `@bufbuild/protobuf`,
  `sonner` (dependencies: prod runs `npm ci --omit=dev`, and the server bundle
  keeps them external), `@tailwindcss/container-queries` (dev). jotai,
  dnd-kit and react-table come with the phases that need them. Locally,
  `npm install` can't run (it rebuilds better-sqlite3 to the lockfile's
  11.10.0 with no compiler), so the lockfile was updated with
  `--package-lock-only` and the packages copied in.
- **Verify:** `vite.verify.config.mts` answers `/api/sa/` from source;
  `scripts/verify-stock-alerts.mjs` (18 checks: data equal to the old site's
  page minus chart axes, nav, sidebar links, query clearing, the gradient and
  4-column container-query grid, palette, console/requests, no store writes;
  every non-GET in viz refused except the listed read actions).
- **Checked:** tsc clean; `npm run build` OK (section chunk 39 kB, Dashboard
  page 28 kB); the built `dist/index.cjs` served `/api/sa` against the local
  stack; 18/18 locally against the 8501 Next UI.
- **On the push:** `stockalert/buf.gen.yaml` and `stockalert/Claude.md`
  changed, so `stockalert-deploy` runs too (same code, containers restart
  briefly).
- **Pushed and deployed** 2026-12-03: viz `deploy-full` run 47204819405 and
  `stockalert-deploy` run 47204819665 both OK; the alert containers came back
  healthy. The checker passed 18/18 on https://45-63-20-126.sslip.io against
  stockalertappkovich.com, with viz's stores unchanged (36 kv entries, 1
  workspace).

### P2 (2026-12-03, merged `f5496e51`, deployed)

- **Pages:** Scheduler Status, Exchange Hours, Stock, Indicator Library and
  Price Database, at `#/stock-alerts/<path>` (the alert app's paths). The
  manifest gains their five entries; the script follows them into 80 files
  and 8 action modules (new: scheduler, price-database, portfolio). The
  section's routes come from `shell/pages.ts` (`ported: true`) plus a
  path → lazy page map in `StockAlertsSection.tsx`, so each page is its own
  chunk.
- **UI primitives:** table, input, label, tooltip, tabs, popover, textarea,
  dropdown-menu and alert-dialog re-export viz's (same API). The button
  adapter adds the newer sizes (`xs`, `icon-xs`, `icon-sm`, `icon-lg`). The
  Base UI combobox, `grouped-multi-select` and `input-group` have no viz
  equivalent, so the manifest's new `uiCopy` list ports them like any other
  file.
- **React 19 → 18 refs:** those copies are React 19 components that take
  `ref` as a plain prop; React 18 drops it, so Base UI's `render` lost its
  element (React warned, and the combobox popup had no anchor: 27 px wide,
  off the input). The port script now renames each exported
  `function X({ ...props })` in a `components/ui/` copy to `X__impl` and adds
  `const X = forwardRef19(X__impl)` (`lib/react18.ts`), which puts the ref
  back into the props the component spreads. After it, the popup sits on the
  input at the old site's width (245 vs 244 px) and picking a ticker works.
- **Scheduler tie-break (original):** the daily/weekly default sort had no
  tie-break, and the scheduler service returns exchanges in a different order
  on every call (Go map order), so exchanges that close together swapped
  places on every 60 s refresh, on the old site too. Ties now sort by name in
  `stockalert/apps/ui/web/.../ExchangeScheduleTable.tsx`; the port carries it.
  This touches `stockalert/**`, so the push also runs `stockalert-deploy`
  (the Next UI rebuilds with it).
- **Port script, Tailwind v4 → v3:** variants are now mapped one by one before
  the stack is reversed: boolean `data-open` / `aria-x` → `data-[open]` /
  `aria-[x=true]` (also `group-`/`peer-` and `/name`), `has-data-…` →
  `has-[[data-…]]` (also `group-has-…/name`), `in-data-[…]` → `[[data-…]_&]`,
  `not-data-[…]` → `[&:not([data-…])]`, `**` → `[&_*]`, and v4's
  `--spacing(n)` inside arbitrary values → `n × 0.25rem`. A sample compiled
  with viz's config gives the intended selectors. The Dashboard's one
  regenerated class is equivalent to the P1 form.
- **Bridge:** the whitespace heartbeat for long calls (§4.1), tested by
  `scripts/stock-alerts-bridge.test.ts` (fake actions through express +
  `compression()`: wire codec, 500 and late errors, heartbeats arriving before
  the result through gzip, unknown and prototype names → 404). Not yet seen
  through prod nginx: only a real price update runs that long, and that's a
  write.
- **Dependencies:** `jotai` 2.18.0 (plain atoms + one `atomWithStorage`; no
  `jotai-tanstack-query` in these pages), `@base-ui/react` 1.2.0 (pinned, as in
  the alert app's lockfile), `@tanstack/react-table` ^8.21.3. Installed the
  P1 way (lockfile only, packages copied in).
- **Checker:** the old and new pages open side by side, and their text is
  compared at the same moment, before and after each page's steps (retried;
  texts that differ only in clock times at most 90 s apart count as equal,
  for the scheduler's ticking clock and its "pending" times; steps run in one
  tab at a time with that tab in front, since a background tab renders no
  frames and Puppeteer's clicks wait for one): the scheduler's Hourly/Weekly toggles and
  exchange search, the Stock and Indicator searches, and on Price Database
  AAPL picked in the ticker combobox, Load Data, and the Analysis tab. Also
  the combobox popup's paint and anchoring, sidebar links (6 in viz, 12 to
  the old site), a sidebar jump to a P2 page, and the palette. New read
  actions on its allow-list: scheduler status/schedule/hours/queue, price
  metadata/stats/load, full stock metadata, list portfolios.
- **Checked:** tsc clean; `npm run build` OK (each P2 page its own chunk,
  10–150 kB); the built server's bridge answered the 8 modules against the
  local stack; bridge test 6/6; `--check` 0 stale; the changed Next file
  lints clean. The checker passed 39/39 locally against the 8501 Next UI,
  rebuilt from this branch for the tie-break (`docker compose build web`,
  `up -d --no-deps web`: no other container restarted).
- **Pushed and deployed** 2026-12-03: viz `deploy-full` run 47215028918 and
  `stockalert-deploy` run 47215028932 both OK; the alert services came back
  healthy (Postgres and Redis untouched). On prod the checker passed every
  check against stockalertappkovich.com, with viz's stores unchanged (36 kv
  entries, 1 workspace). Price Database needed a longer wait: its stats call
  (`GetDatabaseStats`, four sequential full scans with `COUNT(DISTINCT
  ticker)` over ~27 M rows) takes ~112 s on prod, on the old site too, so the
  checker gives that page 5 minutes (`loadMs`) and can rerun single pages
  (`VERIFY_PAGES=PriceDatabase`). That same call proved the heartbeat: 112 s
  through prod nginx, 200, seven spaces and then the full JSON.

### P3 (2026-12-03, merged `ae8c2c17`, deployed)

- **Pages:** Inbox and In-App Channels (`#/stock-alerts/inbox`,
  `/inbox/channels`). The manifest gains four entries (the two pages, the live
  provider and the nav badge); the script follows them into 122 files and 10
  action modules (new: inbox, alert-history). 8 of the 18 sidebar pages are
  now in viz.
- **Live stream:** `GET /api/sa/inbox/stream` (`server/stockAlerts/inboxStream.ts`),
  a port of the Next route: one `StreamNotifications` call per tab, `id:` on
  every event (resumes from `Last-Event-ID` or `?after=`), `retry: 3000`, a
  `: ping` every 15 s, and the gRPC call cancelled when the response closes
  (not the request: a GET's request can close as soon as it's read).
  `Cache-Control: no-cache, no-transform` makes `compression()` skip it and
  `X-Accel-Buffering: no` does the same for nginx. The port script rewrites
  the provider's `"/api/inbox/stream"` to it (`URL_REWRITES`).
- **App-wide:** App.tsx lazily mounts `shell/StockAlertsLive` (the inbox live
  provider and the sonner Toaster, moved up from the section, 40 px clear of
  the status bar) and `shell/StockAlertsNavBadge` on the top-nav "Stock
  Alerts" entry; the sidebar's Inbox entry has the same badge. Both share the
  section's query client. The live provider stays off in kiosk mode (no
  toasts, sounds or title count on a wall). Viz had no `<title>`, so the count
  showed as a bare "(3)"; `client/index.html` now sets "REIT Viz", giving
  "(3) REIT Viz".
- **Keys:** the inbox listens on `document` and calls `preventDefault`, and
  viz's handler is on `window` and skips prevented events, so the inbox's `?`
  opens only its own shortcuts.
- **UI primitives:** checkbox, dialog and separator re-export viz's; `field`
  joins `uiCopy`; the tabs adapter adds the alert app's `w-fit` to TabsList
  (In-App Channels adds `flex`, which stretched viz's to full width); the
  sidebar adapter is only `SidebarMenuBadge`, as an inline pill. The port maps
  v4's `nth-3` / `nth-last-2` variants to `[&:nth-child(3)]` /
  `[&:nth-last-child(2)]`.
- **Dependencies:** `@dnd-kit/core` 6.3.1, `modifiers` 9.0.0, `sortable`
  10.0.0, `utilities` 3.2.2 (the alert app's lockfile versions; channel
  reordering), installed the P1 way.
- **Checker:** the Inbox on its Starred view only (any other view marks alerts
  read, on both sites; only `?view=` and `?channel=` live in the URL), with a
  ticker filter step; In-App Channels and each of its eight tabs (tabs only
  read until a button is pressed). Chrome checks: the badge on the top nav and
  sidebar equals the old site's and the API's count, the tab title carries
  it, the stream answers `text/event-stream`, `?` on the inbox opens only its
  shortcuts and elsewhere still viz's, and a kiosk window opens no stream.
  Screenshots are now taken one tab at a time with the tab in front (a
  background tab's screenshot hung). New read actions: list channels,
  notifications, route matrix, channel rules.
- **Checked:** tsc clean; build OK (main bundle +1.2 kB, the live provider and
  badge lazy); `--check` 0 stale; bridge test 12/12 (six new for the stream:
  not compressed, immediate retry + heartbeat with ids, an event delivered
  when it happens, pings, resume id, disconnect cancels the call); the local
  stream answered through `curl -N`. The checker passed 57/57 locally. Live
  path, locally: one test row inserted with its `pg_notify` (as
  `inbox.Store` does) reached a viz tab on the Charts page in 1.3 s as a
  toast, the badge went 3 → 4 and the title "(4) REIT Viz"; the row was
  deleted afterwards.
- **Pushed and deployed** 2026-12-03: viz `deploy-full` run 47228105954 OK
  (nothing under `stockalert/` changed, so no alert deploy). Through prod
  nginx the stream stayed open 75 s, past nginx's 60 s read timeout, with
  pings every 15 s and heartbeats every 20 s arriving as sent, and no
  compression although the request asked for gzip. The checker passed 57/57
  against stockalertappkovich.com (badge 3 on both sites and in the title,
  stream open, `?` and kiosk checks), with viz's stores unchanged (36 kv
  entries, 1 workspace).

### P4 (2026-12-04, merged `7b242564`, deployed)

- **Pages:** Alerts, Alert Monitoring, Signal Performance, Delete Alerts and
  Portfolios in the sidebar, plus Edit (`/alerts/:id/edit`, opened from the
  alerts table). The manifest gains six entries; the script follows them into
  173 files, with no new action module. 13 of the 18 sidebar pages are now in
  viz; Add Alert, Scanner and the three Discord pages remain (P5, P6).
- **Redirects:** `/alerts/history` and `/alerts/health` are server-side
  redirects in Next (into Alert Monitoring's By Ticker / Browse and Errors
  tabs), so the script can't copy them. `shell/redirects.tsx` rewrites them
  with the same targets, and the section routes them, with Edit, through an
  `OTHER_ROUTES` list (routes that aren't sidebar entries).
- **UI primitives:** sheet re-exports viz's; the alert-dialog adapter adds the
  alert app's `variant` / `size` on AlertDialogAction and AlertDialogCancel
  (the delete and clear-audit confirms are destructive).
- **Backend fix (original):** Alert Monitoring's overview failed with
  "cache stats: cannot scan NULL into *int64" whenever its window had no price
  pulls (`SUM` over no rows), on the old site too; locally, where the audit
  data is old, it always did. `GetPerformanceMetrics` now `COALESCE`s it
  (`stockalert/apps/grpc/alert_service/audit_handler.go`), with an integration
  test that fails without the fix (`audit_handler_test.go`, runs with
  `DATABASE_URL`). This touches `stockalert/**`, so the push also runs
  `stockalert-deploy`.
- **Checker:** each page against the old site: the alerts list and a ticker
  search, the first alert's Edit form (its id from the API; never saved),
  Alert Monitoring and its five tabs, Signal Performance, Delete Alerts and a
  search (nothing selected or deleted), and Portfolios with four of its tabs
  (no save, import or webhook test). Also both redirects, and the sidebar
  count (Edit isn't an entry: `sidebar: false`). A root can now sit `up` any
  number of levels above its h1, and `callRead` calls a read action from the
  allow-list. The "unported path" check moved to `/alerts/add`. The kiosk
  check runs in its own browser context with a 60 s load timeout: against the
  local dev server its load sometimes never reached DOMContentLoaded after the
  redirect checks (no history loop: each redirect makes one `replaceState`,
  as on the old site), and a timeout is now a failure, not a crash. New read
  actions: the alert list/get/search calls, audit summary/metrics/history/
  failed data, the symbol filter lookups, stock search and trigger history.
- **Checked:** tsc clean; build OK (main bundle +0.3 kB); `--check` 0 stale;
  bridge test 12/12; the Go fix tested before and after against local
  Postgres, `go vet` clean, the package's tests pass; the local alert_service
  rebuilt alone (`--no-deps`; the worker untouched) and the call answers.
  The checker passed 82/82 locally.
- **Pushed and deployed** 2026-12-04: viz `deploy-full` run 47234138150 and
  `stockalert-deploy` run 47234138199 (tests, then the alert services) both
  OK. The fixed `GetPerformanceMetrics` answers on prod (583 checks over 7
  days). The checker passed 82/82 against stockalertappkovich.com, the kiosk
  check included, with viz's stores unchanged (36 kv entries, 1 workspace).

### P5 (2026-12-04, merged `a8c29132`, deployed)

- **Pages:** Add Alert and the Scanner. The manifest gains two entries; the
  script follows them into 218 files and 14 action modules (scanner,
  scanner presets, scanner templates, MTF setups). 15 of the 18 sidebar pages
  are now in viz; the three Discord pages remain (P6). `lightweight-charts`
  (the scanner's result chart) is the same version in both apps (5.1.0).
- **Conditions identical:** the builder's logic files (`types.ts`,
  `conditionCatalog.ts`, `conditionGroups.ts`, `pullbackPreset.ts`,
  `setupRules.ts`, `constants.ts`, `lib/indicator-library.ts`,
  `lib/mtf-setup-types.ts`, `lib/scanner-template-types.ts`) match the
  originals line for line, apart from import paths made absolute (and
  `useFilteredAssetOptions.ts`'s dropped `"use client"`). The parity script is
  the port script's `--check`: it regenerates every copy from
  `stockalert/apps/ui/web` and lists any that differ (run before each push; not
  wired into CI).
- **Round trip (local, as planned):** the same alert built in both Add Alert
  pages (AAPL; Price Above 150; RSI Oversold; the Pullback in trend preset),
  saved, read back with `GetAlert` and from the stored row (`raw_payload`
  included), compared, then both deleted. Both reads matched (ids and times aside; the server set NASDAQ / UNITED STATES on both) and the stored rows matched; both were deleted within a minute and the count was back to where it started. AAPL's next local evaluation was 20 hours away, so neither alert could reach Discord.
- **Checker:** Add Alert builds that alert in both tabs and presses "Add
  alert": the save is blocked in both (refused by viz's guard; in the old tab,
  a CDP rule fails any POST carrying conditions that isn't a scan) and what
  each would have sent is compared, field for field. The Scanner runs a small
  scan (8 named symbols, Price Above 200) and compares the results table. The
  run also checks the alert count is unchanged, and that an alert dialog keeps
  its own width. New read actions: `runScan`, `getIndicatorSeries`,
  `getResponseAnalogs`, and the preset, template and setup lists (the Go scan
  and analog handlers write nothing). The "unported path" check moved to
  `/discord/custom`.
- **Fixes found on the way (all ported pages):**
  - Dialogs: viz's `DialogContent` sets `data-fit-dialog`, which viz's global
    CSS caps at `calc(100vw - 2rem) !important`, overriding every call site's
    width: the inbox channel editor, the inbox shortcuts, Create Portfolio and
    the scanner's chart opened nearly full-width (the chart at 1409 px instead
    of 1100). The dialog adapter now drops the attribute; the base classes
    still keep a dialog inside the window.
  - Tables: the adapter re-exported viz's table (`text-sm`, `p-4` cells that
    wrap); the alert app's is `text-xs`, `p-2`, `whitespace-nowrap`. `table`
    joins `uiCopy` (with the new `data-table`), so every ported table (Price
    Database, Alerts, Alert Monitoring…) now has the old site's density.
  - Tailwind v3 read the scanner's CSV-name regex (`/[-:T]/g`) as an
    arbitrary property and emitted an invalid rule (`-: T`, a build warning);
    `blocklist` in `tailwind.config.ts` drops it.
  - Left as on the old site: the scanner page overflows sideways at 1440 px
    once results show (its `lg:grid-cols-[280px_1fr]` column grows with the
    table).
- **Checked:** tsc clean; build OK (no CSS warning); `--check` 0 stale;
  bridge test passes; the result chart opens in both with the same panes and
  the same canvas size after the dialog fix. The checker passed 97/97 locally (one check fixed on the way: viz scales its root font with the window, so the dialog's `28rem` is 437 px at 1440 wide).
- **Pushed and deployed** 2026-12-04, during a GitHub Actions incident: the
  push didn't start a run for 13 minutes, so `deploy-full` was started by hand
  (run 47242077636, OK; live at 01:18 UTC). The delayed push run
  (47242177922) then redeployed the same commit, also OK. The checker passed
  97/97 against stockalertappkovich.com once that finished: the same alert
  from both Add Alert pages (save blocked in both), the same scan results,
  177 alerts before and after, viz's stores unchanged (36 kv entries, 1
  workspace).

### P6 (2026-12-04, merged `af0ff8dc`, deployed)

- **Pages:** Discord Channels (one page, a tab per timeframe), Custom Channels
  and Ticker Channels. The manifest gains three entries; the script follows
  them into 242 files and 17 action modules. All 18 sidebar pages are now in
  viz, and none links out to the old site. The old `/discord/<timeframe>`
  paths redirect to `/discord?tf=<timeframe>`.
- **New dependency:** `jotai-tanstack-query` (0.11.0, the alert app's
  version). The Discord pages keep their state in `atomWithQuery` stores,
  which read `queryClientAtom`; the section sets it on jotai's default store
  once, at module load. The alert app's `<QueryClientAtomProvider>` would make
  a new store on every mount. The main bundle is unchanged (it's in the
  section's chunk).
- **Go fix (discord_service):** the channel lists (each timeframe's, and the
  custom and ticker channels) followed Go's map order, which changes on
  every request, so the cards reshuffled on each load (on the old site too).
  They're now sorted by name: `buildConfigResponse` (which the hourly handler
  now uses instead of its own copy of the loop), `customChannelList` and
  `tickerChannelList`. Unit tests (`config_order_test.go`) check the order
  over repeated calls, and the counts. This changes `stockalert/**`, so the push also runs
  `stockalert-deploy`.
- **Inbox fix found on the way:** the live provider's "is this alert already on
  screen" test read `window.location.pathname`, which is always `/` in viz
  (pages live in the hash). Every alert therefore raised a toast and the chime
  even with its Inbox view open; the old site skips those. The port script
  now rewrites `window.location.pathname` in ported code to `sectionPathname()`
  (`lib/nav.tsx`: the section path from the hash, `""` outside the section).
- **Inbox stream fix (both apps):** a page Chrome keeps for Back (the
  back/forward cache) held its inbox stream open. Over HTTP/1.1, which the
  local servers speak, each held stream takes one of the six connections Chrome
  allows per host, so after six full page loads the seventh hung: the checker's
  run now does that many with the `/discord/weekly` check, and stalled. Prod is
  HTTP/2, which has no such limit, but each cached page still kept a stream
  and a server-side listener open. The live provider (Next original, re-ported)
  now closes the stream on `pagehide` and resumes it from the last id on
  `pageshow` when a page is restored. Tested: nine loads in a row with the
  cache on (the seventh hung before), and Back restores the page with its
  stream resumed (`?after=<id>`).
- **Checker:** the three pages and Discord Channels' tabs (Daily, Weekly,
  Monthly, Special Channels, Economy Channels) are compared with the old site,
  plus "Test Channel" for AAPL (it only resolves the route). Save, copy and
  "Send Test Message" are never pressed: viz's guard refuses them, and in the
  old tab a CDP rule lets out only the checker's own reads (no arguments,
  `["AAPL"]`, or a React Query context) and fails the run if anything else is
  attempted. It also checks the `/discord/weekly` redirect opens the Weekly
  tab, and that the sidebar has no external links. The unknown-path probe
  moved to `/no-such-page`.
- **Same on both sites:** the same reads; Resolve AAPL gives "Economy:
  Technology", `#tech-daily-alerts`, not configured, on both. Both pages show
  webhook URLs in their inputs, as the old site does; viz has no login yet,
  like the old site (planned for P8).
- **Checked:** tsc clean; build OK (main bundle unchanged at 1,372 kB);
  `--check` 0 stale; bridge test passes; the Next original's edited file
  passes its eslint config; `go vet` and `go test` pass in discord_service.
  The checker passed 112/112 locally: no alerts created or deleted, viz's
  stores unchanged, and nothing but reads left the old tab's Discord pages.
- **Pushed and deployed** 2026-12-04: viz `deploy-full` run 47253101510 OK
  (02:42 UTC) and `stockalert-deploy` run 47253101442 OK (tests, then
  discord_service and the Next UI rebuilt; 02:47 UTC). Prod lists the custom
  channels sorted, the same on repeated calls. The checker passed 112/112
  against stockalertappkovich.com: the three Discord pages and every tab the
  same as the old site, nothing but reads left the old tab's Discord pages,
  177 alerts before and after, viz's stores unchanged (36 kv entries, 1
  workspace).

### P7 (2026-12-04, merged `e4a4bf16`, deployed)

- **"Open in Charts"** (a chart icon) on each alert row (`/alerts`), inbox
  card and scan result. Charts opens the symbol as a research view labelled
  "<ticker> · Stock Alerts <page>", with the alert's indicators drawn on its
  timeframe's bars (RSI, MACD, Bollinger Bands and moving averages, read from
  the condition strings) and a marker on the bar it last triggered (inbox: when
  it was stored; scanner: the match date). A ratio opens as viz's ratio
  series. "← Back" returns to the user's own layout, as for every research
  view.
- **Which definition:** an indicator viz would draw from its own, different
  formula (HARSI above all: 61 of prod's 177 alerts are `harsi_flip`), and
  anything it can't draw (trendline crosses, RSI of another series), isn't
  drawn; the label lists it ("not drawn: HARSI"), so the chart never shows
  viz's version as if it were the alert's.
- **Symbols:** the alert app's FMP symbols are Yahoo's for 79 of the 85
  exchanges sampled. `viz/symbols.ts` rewrites the rest: Bucharest `.BU` →
  `.RO`, Iceland `.IS` → `.IC` (Istanbul keeps `.IS`), Toronto `-UT.TO` →
  `-UN.TO`, Santiago `X.A.SN` → `X-A.SN`, and BSE India's numeric codes by
  ISIN (viz's `/api/yahoo-search`). Zagreb, Ljubljana and Bulgaria have no
  Yahoo data: the icon then shows "Can't open X on Charts" with the reason.
  The reverse rules turn a Charts symbol back into the alert app's.
- **"Create alert"** (a bell icon) on viz's Charts top bar (the symbol, or a
  research view's ratio; not for baskets), Universal Screener rows, and the
  Stock, Setups and Pattern Screeners' and Screen Alerts' rows. It opens Add
  Alert pre-filled; nothing is saved until "Add alert" is pressed there. Add
  Alert (the Next original, so the old site takes the same URL) reads
  `?ticker=`, `?ticker2=`, `?timeframe=`, `?conditions=`, `?once=` and
  `?from=`, fills the form once the symbol list has loaded, toasts "Pre-filled
  from …", and drops the query string. A symbol the alert database lacks is
  left blank with an error toast.
- **Universal Screener rows carry their signal** where the alert app has the
  same condition: RSI extreme and ratio RSI → RSI oversold / overbought (period
  and level), MACD cross 12/26/9 → MACD bullish / bearish crossover, Bollinger
  touch → price below the lower / above the upper band, a rising SMA cross →
  MA crossover. The timeframe follows the library's bars (daily, weekly,
  monthly). Screener signals fire on a cross while alert conditions test a
  state, so these switch on "Alert once per setup", which fires on the first
  bar the state holds: the cross's bar. Other signals (EMA crosses, Williams
  %R, whose long side is leaving oversold, and signals on a valuation metric)
  open with the symbol only, as do the other screeners.
- **How it's wired:** `lib/chart-link.tsx` in the Next app renders nothing;
  the port script's new `VIZ_OWN` map points its imports at viz's
  `stock-alerts/viz/chart-link.tsx`. The rest is in `stock-alerts/viz/`
  (`create-alert.tsx`, `universal-prefill.ts`, `symbols.ts`,
  `condition-indicators.ts`), written by hand. `navigateToSection`
  (`lib/nav.tsx`) opens a section page from outside the section.
- **Tests:** `scripts/stock-alerts-crosslinks.test.ts`: the symbol rules both
  ways, conditions → indicators (prod's RSI and HARSI alerts, the shorthand
  forms), and screener signals → the strings Add Alert would save (through
  its own `conditionEntryToExpression`).
- **Checker:** a pre-filled Add Alert (AAPL, weekly, RSI(14) below 30, once
  per setup) is compared with the old site, its blocked save too. Viz only:
  an alert row's chart icon lands on Charts with that ticker's research view,
  Charts' bell opens Add Alert with that symbol selected and the URL cleared,
  and a starred inbox card's chart icon lands on Charts (checked locally with a
  temporary starred row, deleted after).
- **Checked:** tsc clean; build OK (main bundle unchanged at 1,372 kB);
  `--check` 0 stale; the cross-link and bridge tests pass; the Next originals
  pass their eslint config, and the old site's `next build` (which
  type-checks) succeeds. The checker passed 118/118 locally: no alerts
  created or deleted, viz's stores unchanged.
- **Pushed and deployed** 2026-12-04: viz `deploy-full` run 47259005888 OK
  (03:29 UTC) and `stockalert-deploy` run 47259005879 OK (the Next UI rebuilt
  with the Add Alert pre-fill; 03:34 UTC). The checker passed 117/118 against
  stockalertappkovich.com, every P7 check included: the pre-filled Add Alert
  and its blocked save the same on both sites, an alert row (HR) opening on
  Charts, and Charts' bell opening Add Alert with HR. Prod has no starred
  inbox alert, so the card's link wasn't clicked there. 177 alerts before and
  after, 36 kv entries unchanged. The one failure: viz's `__autosave__`
  workspace was updated at 03:40:31 UTC, during the run, by a real browser.
  The checker's pages never autosave (automated browsers are skipped) and its
  guard refused no workspace write.
