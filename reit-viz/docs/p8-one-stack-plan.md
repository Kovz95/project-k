# P8: one stack and cut-over — detailed plan

Status: **planned 2026-12-04**. Step 0 and Step 1 are being prepared.
Parent plan: [stock-alerts-merge-plan.md](stock-alerts-merge-plan.md) (P0–P7
are built and deployed). This file replaces that plan's short P8 section and
reorders it after an inventory of the prod box.

## End state (unchanged)

- One site, one login: stockalertappkovich.com serves viz, and the old
  Next.js routes redirect into viz's Stock Alerts section.
- viz runs as a Docker container on the same box and network as the alert
  services and dials `envoy:8081`. pm2 is gone.
- One deploy workflow for the whole stack.
- Nothing but nginx (80/443) and SSH (22) is reachable from the internet.
- The Next UI (`stockalert/apps/ui/web`), its generated TS (`stockalert/gen/ts`)
  and the pnpm workspace are deleted. `Kovz95/Stock-market-alert-app` is
  archived.

## What the inventory found (2026-12-04)

1. **Five internal ports are open to the internet.** A plain TCP connect from
   outside succeeds on 8081 (Envoy: the whole alert API, no auth), 5433
   (Postgres), 6378 (Redis, which the compose file starts with no password),
   8501 (the old Next UI, bypassing nginx) and 8090 (viz under pm2, bypassing
   nginx). Docker-published ports skip the host firewall, and viz listens on
   `0.0.0.0`. An unauthenticated Redis on the internet is the most urgent item:
   anyone can read or flush the job queue, and it is a common way into a box.
2. **Neither site has a login,** and viz's `/api/sa` bridge exposes every
   alert action, deletes included, to anyone who finds the sslip.io address.
3. **viz keeps all its scheduled work in the server process:** the nightly
   ADV and RS jobs, screen alerts, Vs models, market caps, yield correlations,
   macro, earnings, FINRA, and stored-data migrations, all on timers. Two
   copies running at once would double every job and write the same files. So
   pm2 and a container must never run together against the same data.
4. **viz reads everything relative to its working directory** (`/opt/reit-viz`
   under pm2): `data/`, `uploads/`, `backups/`, `scripts/`, `.env`, and
   `data.db` with its WAL. It reaches the alert services through
   `STOCKALERT_GRPC_ENDPOINT` (default `127.0.0.1:8081`).
5. **The workbook parsers need more than viz's Dockerfile installs:** numpy,
   and two C libraries loaded through ctypes (`scripts/biff12_fast.so` and
   `biff12_parse.so`, sources next to them). On prod they were compiled by
   hand. The image has to build them.
6. **Two deploys.** `deploy-full.yml` (viz: build in CI, ship `dist`, backup
   first, `pm2 restart`, roll back if it fails) and `stockalert-deploy.yml`
   (tests, ship `stockalert/`, `docker-compose build`, `up -d
   --remove-orphans`). The stockalert deploy also runs `docker system prune
   -af`, so every deploy rebuilds every image from scratch.
7. **Server changes go through workflows.** SSH is password-only, but the
   stored `VULTR_SSH_PASSWORD` secret lets a workflow run commands as root. The
   existing pattern is `inspect | apply | rollback`
   (`server-nginx-http2.yml`).

Still unknown, so Step 0 inspects them: what nginx proxies each site to
(127.0.0.1, `localhost`, or the public IP), the host's timezone, Python and
docker-compose versions, what is in `/opt/reit-viz/scripts`, the `.env` key
names, host cron jobs, and which data files the nightly jobs touch.

## The steps

Each step is one branch, then your "go", then a push to main, then a check on
prod. The site stays up through every step, and every step can be rolled back.

| Step | What | Deploys | Rollback |
|---|---|---|---|
| 0 | Read-only server inspection workflow | nothing (a workflow-only push) | n/a |
| 1 | Close the exposed ports | stockalert + viz | revert the commit |
| 2 | Login for viz | viz | unset the password |
| 3 | viz into Docker, one deploy workflow | both, as one | stop the container, `pm2 start` |
| 4 | stockalertappkovich.com serves viz, with redirects | nginx via workflow | restore the nginx backup |
| 5 | Delete the Next UI, `gen/ts`, pnpm; update docs | stack | revert the commit |
| 6 | Remove pm2 and the old viz workflows, after a nightly cycle | nothing | none needed (it has been off since Step 3) |
| 7 | Archive the old repo | nothing | unarchive |

### Step 0: inspect the server (read-only)

A manual workflow, `server-p8-inspect.yml`, prints:
- the nginx `server_name`, `listen`, `location` and `proxy_pass` lines of every
  enabled site;
- listening sockets and ufw status;
- `docker ps` and `docker network ls`, and the docker and docker-compose
  versions;
- `pm2 list`;
- OS, timezone, CPU, memory, disk;
- `/opt/reit-viz`: folder sizes, the non-Python files in `scripts/` with
  `file` output, the host's Python and parser packages, and data files changed
  in the last two days (the nightly-cycle checklist for Step 6);
- host crontab and timers;
- `.env` key **names** only for both apps. Values are never printed, even
  though the repo is private.

It changes nothing on the box. A push that touches only `.github/` deploys
nothing.

### Step 1: close the exposed ports

- `stockalert/docker-compose.yml`: publish Postgres, Redis, Envoy and the Next
  UI on `127.0.0.1` only (`127.0.0.1:5433:5432` and so on). Local development
  is unaffected because local tools already use `localhost`.
- viz listens on `LISTEN_HOST` (default `0.0.0.0`, as now). `deploy-full.yml`
  exports `LISTEN_HOST=127.0.0.1` before `pm2 restart`, so 8090 stays
  reachable from nginx but not from outside.
- Before merging, Step 0 must confirm that both nginx sites proxy to
  `127.0.0.1` or `localhost`, and that viz's `.env` doesn't point
  `STOCKALERT_GRPC_ENDPOINT` at the public IP.
- Check `GetSchedulerStatus` is idle first. Postgres and Redis containers are
  recreated, which takes seconds; the queue lives in Redis's append-only
  volume.
- Verify: from outside, 8081, 5433, 6378, 8501 and 8090 refuse connections
  while 22, 80 and 443 answer; both sites return 200; the checker passes.
- Side effect: grpcurl reads of prod from outside stop working. Prod reads go
  through viz's bridge instead (`POST /api/sa/<module>/<fn>` on the sslip.io
  site; after Step 2, with a login cookie).

### Step 2: login for viz

- One password, kept in `/opt/reit-viz/.env` as a scrypt hash
  (`VIZ_LOGIN_HASH`), plus a random `VIZ_SESSION_SECRET`.
- `POST /login` sets an HMAC-signed cookie: HttpOnly, Secure, SameSite=Lax,
  valid 30 days. Login attempts are rate-limited per IP, and `/logout` clears
  the cookie.
- Every request needs the cookie (pages, assets, `/api/*`, the inbox stream)
  except `/login` and `/healthz`. Pages redirect to `/login`, the API answers
  401, and the client reloads to the login page on a 401.
- No hash configured means no login, so local development is unchanged.
  Production logs a warning.
- Go-live: you set the password with `gh secret set VIZ_LOGIN_PASSWORD` (typed
  by you, never seen by me). The deploy hashes it into the server's `.env`.
- The checker scripts read the password from a local environment variable and
  log in first.
- The old Next UI has no login either until Step 4 replaces it, so Step 4
  shouldn't wait long after this.

### Step 3: viz into Docker, one deploy workflow

- A runtime image, `reit-viz/Dockerfile.runtime`:
  - `node:22-bookworm` with `pip` (numpy, python-calamine, pyxlsb, openpyxl);
  - the two `biff12_*.so` libraries compiled with gcc;
  - `npm ci --omit=dev`;
  - the `dist/` that CI built.
  The prod box never runs the Vite build.
- A `viz` service in `stockalert/docker-compose.yml`:
  - mounts `/opt/reit-viz` at `/state`;
  - the image links `/app/data`, `/app/uploads`, `/app/backups` and `/app/.env`
    into `/state`, and sets `DB_PATH=/state/data.db`;
  - so the data stays exactly where pm2 has it: no file moves, and rollback is
    `pm2 start`.
  - It listens on `0.0.0.0:8090` inside the container, published as
    `127.0.0.1:8090`, so nginx's upstream doesn't change.
  - It sets `STOCKALERT_GRPC_ENDPOINT=envoy:8081` and the host's timezone.
- Locally, the service sits behind a compose profile, so `docker compose up`
  doesn't start it unless asked.
- One workflow, `deploy-stack.yml`, replaces both deploys:
  1. tests: every Go module, plus viz type-check and build;
  2. package `stockalert/` and the viz release;
  3. back up viz's data, as `deploy-full.yml` does today;
  4. `docker-compose build`, then `up -d`;
  5. health checks on Envoy and viz `/healthz`.
  If viz fails its health check, the workflow stops the container and starts
  pm2 again.
- It also replaces `docker system prune -af` with a prune that keeps the build
  cache, so unchanged images rebuild in seconds.
- Cut-over is once, in that deploy: `pm2 stop reit-viz`, then start the
  container. pm2 stays installed and saved, just stopped.
- Verify: the checker, viz's own crawl, a fundamentals workbook upload (it
  exercises Python and the .so libraries), and the scheduled jobs' first runs
  in the container log.

### Step 4: stockalertappkovich.com serves viz

- A workflow in the same `inspect | apply | rollback` pattern:
  - back up that site's nginx file outside `sites-enabled`;
  - point it at `127.0.0.1:8090` with the sslip.io site's settings (inbox
    stream unbuffered, upload size, timeouts);
  - `nginx -t`, reload, self-test. On failure it restores the backup.
- Old links: viz's server answers the old Next paths on that host with a 302
  into the section. The server never sees the part after `#`, so it moves the
  query in front of it: `/inbox?channel=x` goes to
  `/?channel=x#/stock-alerts/inbox`. The route map comes from
  `shell/pages.ts`.
- On that host, a bare `/` opens the Stock Alerts dashboard (`#/stock-alerts`)
  on the client, so viz's own `#/…` links keep working.
- The login cookie is per host, so a first visit to each domain asks once.

### Step 5: delete the old UI

- Remove the `web` service. `up -d --remove-orphans` removes its container, and
  8501 goes away.
- Delete `stockalert/apps/ui/web`, `stockalert/gen/ts`, `stockalert/package.json`,
  `pnpm-*` and `buf.gen.yaml`'s TS plugin. viz keeps its own generated TS under
  `reit-viz/server/stockAlerts/gen`, generated from the same protos.
- The workflow's test job drops the pnpm steps.
- Update the docs: root `CLAUDE.md`, `stockalert/Claude.md` (architecture,
  ports, front-end section), `apps/scheduler/CLAUDE.md` where it mentions the
  UI, and this plan's as-built notes.

### Step 6: remove pm2

- After the container has run through a nightly cycle, check that the files
  Step 0 listed have fresh dates (ADV cache, RS ratings, yield correlations,
  screen alerts, setups log, Vs models, abs direction, market caps).
- Then a workflow runs `pm2 delete reit-viz && pm2 save`, and
  `deploy-full.yml` and `deploy.yml` are deleted.

### Step 7: archive the old repo

`gh repo archive Kovz95/Stock-market-alert-app` keeps its history and the
478 MB database dump, read-only. Its deploy was disabled in P0.

## What I need from you

| When | What |
|---|---|
| Step 0 | "go" to push the inspection workflow and run it (read-only) |
| Step 1 | "go" to deploy, after we look at the inspection output |
| Step 2 | the password, set by you as a GitHub secret (`gh secret set VIZ_LOGIN_PASSWORD`) |
| Step 3 | "go" for the cut-over deploy (best on a weekday morning UTC, between scheduled runs) |
| Step 4 | "go" for the nginx change |
| Step 7 | "go" to archive the old repo |

## Risks

| Risk | Mitigation |
|---|---|
| nginx proxies a site to the public IP, so Step 1 cuts it off | Step 0 checks first; if so, Step 1 changes nginx to 127.0.0.1 first |
| Recreating Postgres/Redis interrupts a running job | deploy while the scheduler is idle; asynq retries; the queue is on disk |
| pm2 and the container both run (double nightly jobs, same files) | the cut-over stops pm2 before starting the container, and rollback stops the container before starting pm2; the health check runs only on the container |
| The container's Python or .so libraries differ from the host's | compiled in the image from the repo's C sources; a workbook upload is part of Step 3's check |
| A nightly job behaves differently in the container (timezone, paths) | host timezone passed in, same data folder mounted; Step 6 waits for a full nightly cycle |
| Login locks out a tool that calls viz's API | Step 0 and a log check list callers; `/healthz` stays open; scripts log in |
| Losing grpcurl access to prod after Step 1 | prod reads go through viz's bridge |
| The prod box builds slowly | Vite builds in CI; the box only installs prod deps; build cache kept |
