# P8: one stack and cut-over — detailed plan

Status: **built** (all steps done 2026-12-04; the first nightly cycle in the container is checked below). Step 0 done (inspection run 2026-12-04, see "What
Step 0 found"). Step 1 deployed 2026-12-04 (merge 27c683bf) and verified from
outside. Step 2 (viz login) live 2026-12-04: merge 0b41a484 deployed, then
`server-p8-login.yml` apply at 16:39 UTC; verify-prod.yml `login` 14/14 and
`checker` 126/126. Step 4 (the domain) is live, moved ahead of Step 3, which
it doesn't need (viz stays on 127.0.0.1:3000 either way):
- merge facd8bd4 deployed 2026-12-04;
- `server-p8-domain.yml` apply at 17:58 UTC;
- verify-prod.yml `login` 22/22, `checker` (old site `none`) 108/108.

The first checker run failed one check: a workspace's saved time moved,
from a save outside the run. Its browser's writes were all blocked. The
re-run passed.

Step 7 (archive the old repo) done 2026-12-04. Step 3 (viz in Docker) live
2026-12-04: merge 818ce5a6, deploy-stack.yml run 47398952447. It cut over at
18:40 UTC (pm2 stopped, the container answered within seconds, the pm2 entry
deleted), with the alert services and worker left running. Then
verify-prod.yml `login` 22/22 and `checker` 108/108 against the container,
and `server-p8-viz.yml` inspect: healthy, no restarts, 95 MB.

Step 5 (delete the old UI) is live, 2026-12-04; see "Step 5 as built".
- The first push (merge 58003872) failed its Go gate, so nothing deployed.
  `TestAlertSortKeysMatchUI` read the sort keys from the deleted Next file.
- The fix (merge d38c3097) deployed in run 47402701440, at 19:04 UTC. The
  `stockalert-web` container and image were removed, and 8501 is gone.
- The Go services and the worker weren't recreated: comment-only changes
  build the same images. Only viz restarted.
- Checked afterwards with verify-prod.yml: `login` 22/22, `checker` 108/108.

Step 6 (viz off pm2) done 2026-12-04, at the user's go, ahead of the first
nightly cycle; see "Step 6 as built". Merge 68e10e4b; its deploy (run
47413333857) recreated nothing, and verify-prod.yml `login` passed 22/22.

**First nightly cycle in the container: all jobs ran** (checked 23:46 UTC
2026-12-04 with `server-p8-viz.yml` inspect; no error lines):
- setups log, 22:35: nothing due (next month-end 2026-12-31), as expected;
- abs direction, 22:40: 72 workbook + 8,651 global names in 604 s, file 22:50;
- screen alerts, 22:45: ran, with no saved alerts to evaluate;
- Vs models, 23:15: both baskets OK (57 and 72 names, 8 models), 21 min;
- yield correlations, 23:30: both modes rebuilt through 2026-12-04;
- macro refresh: 25 series, 0 failed;
- ADV ran as a boot catch-up (8,979 of 9,400). The morning jobs, ADV 07:20
  and RS 09:00, run in the container for the first time on 2026-12-05.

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

1. **Internal ports are open to the internet.** A plain TCP connect from
   outside succeeds on 8081 (Envoy: the whole alert API, no auth), 5433
   (Postgres), 6378 (Redis, which the compose file starts with no password) and
   8501 (the old Next UI, bypassing nginx). viz under pm2 listens on
   `0.0.0.0:3000`, and ufw allows 3000. Docker-published ports skip the host
   firewall. An unauthenticated Redis on the internet is the most urgent item:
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

### What Step 0 found (inspection run 2026-12-04)

- **Host:** Debian 12 (bookworm), 4 CPUs, 8 GB RAM, 62 GB free disk, UTC.
  Docker 20.10, `docker-compose` v2.20 (profiles work). Python 3.11 with
  numpy, pyxlsb and openpyxl. That's the same OS and Python as viz's
  `node:22-bookworm` base, so the hand-compiled `.so` files are compatible.
  viz runs on Node 20 under pm2.
- **nginx sites:**

  | Site file | Serves | Proxies to |
  |---|---|---|
  | `reit-viz-https` | 45-63-20-126.sslip.io (443) | `127.0.0.1:3000` |
  | `reit-viz` | any host on plain-HTTP port 8090 (ufw allows it) | `127.0.0.1:3000` |
  | `streamlit` | stockalertappkovich.com (80, 443) | upstream `127.0.0.1:8501` |
  | `stock-alert-app` | the bare IP on port 80 | `localhost:8501` |
  | `cut-plan`, `cut-plan-https` | another app: `tracker.…sslip.io`, port 8092 | `127.0.0.1:8192` |

- **pm2:** `reit-viz` (PORT 3000, no `STOCKALERT_GRPC_ENDPOINT`, so the
  default `127.0.0.1:8081`) and `cut-plan-app`. `ecosystem.config.cjs`'s 8090
  is stale.
- **viz data:** `data/` 3.4 GB, `backups/` 5.2 GB, `data.db` 266 MB with a
  1.7 GB WAL. `.env` holds `FMP_API_KEY` and `ANTHROPIC_API_KEY`.
  Nightly outputs to check in Step 6: `data/adv-cache.json`,
  `data/modes/<mode>/rs-ratings.json` and `abs-direction.json`,
  `data/earnings-last.json`, and `data/macro/*`.
- **Not ours, but on the same box:**
  - a native PostgreSQL listening publicly on 5432 (ufw allows it);
  - an earnings-transcript cron job;
  - netdata, bound to localhost;
  - `stockviz-sync.timer`, a OneDrive sync that fails every 5 minutes because
    its folder (`/root/Stock visualizer app`) is gone.
  ufw also allows 8000, 8080, 8091 and 8093–8094, with nothing listening on
  them.

## The steps

Each step is one branch, then your "go", then a push to main, then a check on
prod. The site stays up through every step, and every step can be rolled back.

| Step | What | Deploys | Rollback |
|---|---|---|---|
| 0 | Read-only server inspection workflow | nothing (a workflow-only push) | n/a |
| 1 | Close the exposed ports | stockalert + viz | revert the commit |
| 2 | Login for viz | viz, then `server-p8-login.yml` apply | `server-p8-login.yml` rollback (login off, nginx restored) |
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
  exports `LISTEN_HOST=127.0.0.1` before `pm2 restart`, so 3000 stays
  reachable from nginx but not from outside. The deploy log prints the address
  it listens on.
- Step 0 confirmed it's safe:
  - stockalertappkovich.com's upstream is `127.0.0.1:8501`;
  - both viz sites proxy to `127.0.0.1:3000`;
  - viz uses the default `127.0.0.1:8081`.
  The bare-IP site (`stock-alert-app`) proxies to `localhost:8501`. nginx tries
  `::1` first, is refused, and falls back to 127.0.0.1, so it keeps working
  with an error-log line now and then. Step 4 rewrites that site.
- Check `GetSchedulerStatus` is idle first. Postgres and Redis containers are
  recreated, which takes seconds; the queue lives in Redis's append-only
  volume.
- Verify: from outside, 8081, 5433, 6378, 8501 and 3000 refuse connections
  while 22, 80 and 443 answer; both sites return 200; the checker passes.
- Still open afterwards, handled in Step 2: nginx's plain-HTTP viz site on 8090.
- Side effect: grpcurl reads of prod from outside stop working. Prod reads go
  through viz's bridge instead (`POST /api/sa/<module>/<fn>` on the sslip.io
  site; after Step 2, with a login cookie).

### Step 2: login for viz

Live since 2026-12-04 16:39 UTC (merge 0b41a484, then `server-p8-login.yml`
apply). The apply run found X-Real-IP already set on the HTTPS site, removed
the :8090 site and deleted its exact ufw rule; ufw still allows 8091–8094 as
separate rules, a cleanup for later. Signed in from CI: `login` 14/14,
`checker` 126/126.

- **The login** (`server/auth.ts`): one password, kept in `/opt/reit-viz/.env`
  as a scrypt hash (`VIZ_LOGIN_HASH`), plus a random `VIZ_SESSION_SECRET`.
  `POST /login` sets an HMAC-signed cookie (HttpOnly, SameSite=Lax, Secure in
  production, 30 days). The signing key also depends on the hash, so changing
  the password signs everyone out. Failed logins are limited to 20 per 15
  minutes per address (X-Real-IP from nginx). `/logout` clears the cookie, and
  the nav bar has a sign-out button while the login is on.
- **What it covers:** every request (pages, assets, `/api/*`, the bridge, the
  inbox stream) except `/login`, `/logout`, `/healthz` and `/api/auth/status`.
  Pages redirect to `/login?next=…`, and the login page keeps the `#/route`, so a
  bookmark comes back to the same view. The API answers 401 with
  `X-Login-Required: 1`, and the client sends the page to the login on that
  (`client/src/lib/loginRedirect.ts`, one wrapper around `fetch`).
- **viz's calls to itself** (the screen-alert, setups-log and Vs-model worker
  threads, scan prewarm) carry a per-process random token (`X-Viz-Internal`)
  instead of a cookie. It never leaves the process.
- **Off without a hash:** no `VIZ_LOGIN_HASH` means no login, so local development
  is unchanged and the code deploys inert. Production logs a warning while it's off.
- **Turning it on in prod** takes two moves. First the code deploys (login still
  off, site unchanged). Then `.github/workflows/server-p8-login.yml` runs
  `apply`:
  - the runner hashes the `VIZ_LOGIN_PASSWORD` secret; only the hash reaches
    the box;
  - it writes `.env`, adds X-Real-IP to the HTTPS nginx site, and removes the
    plain-HTTP :8090 site, which would send the password unencrypted. An exact
    `8090/tcp` ufw rule goes too; a range rule is left alone;
  - it restarts viz and waits for the login to be on.

  Backups go to `/root/p8-login-backup`. `rollback` turns the login off and
  restores nginx. Running `apply` again with a new secret changes the password.
- **Checking prod with the login on:** `.github/workflows/verify-prod.yml`
  holds the password as a secret. It has three modes:
  - `login`: an end-to-end test of the login;
  - `read`: one get/list/search bridge read, through `scripts/prod-read.mjs`;
  - `checker`: the full `verify-stock-alerts.mjs` in headless Chrome.

  Locally, both scripts take `VIZ_PASSWORD`.
- **Tests:** `npx tsx scripts/auth.test.ts` (12). A production build was run
  from an empty scratch folder with the login on, and checked in Chrome: a
  bookmark redirects and comes back, a wrong password shows an error, the cookie
  flags are right, the sign-out button works, and an expired session sends the
  page to the login and back. The checker signed in and passed 124/126; the two
  failures were Charts with no price data in the scratch folder.
- The old Next UI has no login until Step 4 replaces it, so Step 4 shouldn't
  wait long after this.

### Step 3: viz into Docker, one deploy workflow

#### Step 3 as built

- **`reit-viz/Dockerfile.runtime`:**
  - `node:22-bookworm`;
  - the host's Python package versions (numpy 1.26.4, pyxlsb 1.0.10,
    openpyxl 3.1.5, plus python-calamine);
  - `npm ci --omit=dev`;
  - both `biff12_*.so` compiled with gcc;
  - CI's `dist/`.

  `data`, `uploads`, `backups` and `.env` are links into `/state`, with
  `DB_PATH=/state/data.db`. The start command creates the three folders, so
  the links never dangle.
- **The `viz` service** (`stockalert/docker-compose.yml`, profile `viz`):
  - image `stockalert-viz:latest`, built from `./viz` (the shipped release,
    gitignored);
  - `/opt/reit-viz` mounted at `/state` (`VIZ_STATE_DIR` overrides it);
  - published on `127.0.0.1:3000`;
  - `init: true`, so SIGTERM stops it in a second;
  - a `/healthz` healthcheck and log rotation (50 MB × 5).

  Prod's `.env` is not touched. Every alert service reads it as `env_file`,
  so adding `COMPOSE_PROFILES` there would recreate them all. Without the
  profile, compose leaves the viz container alone (tested: not removed as an
  orphan).
- **`deploy-stack.yml`** replaced `stockalert-deploy.yml` (deleted) and
  `deploy-full.yml` (now manual only, and it refuses to run while the
  container serves). `deploy.yml`, the pm2 client-only deploy, is deleted.
  - Gates, in parallel: Go, the old UI's build, and viz (type-check,
    `auth` / `old-site-redirects` / cross-links tests, build).
  - Deploy: unpack both, back up viz's data as `deploy-full.yml` did, prune
    without dropping the build cache, tag the running image
    `stockalert-viz:prev`, build, `up -d --remove-orphans` with the profile.
  - viz must answer `/healthz` within 3 minutes.
  - Checks: the auth status, viz → `envoy:8081`, and the workbook parsers'
    imports, `.so` files included.
- **Cut-over:** on the first deploy, pm2 still lists `reit-viz`. The deploy
  stops it, starts the container, and once the container is healthy runs
  `pm2 delete reit-viz && pm2 save`. Deleting the entry, rather than only
  stopping it, is a change from this plan: with a saved stopped entry, a reboot
  could start pm2's copy next to the container on the same data. If the
  container fails, pm2 starts again. On later deploys, a failed health check
  puts `stockalert-viz:prev` back. All three paths were run in a simulation
  with stand-in docker/pm2/curl.
- **`server-p8-viz.yml`:**
  - `inspect` (state, the log, and the Step 6 file dates);
  - `restart`;
  - `rollback-pm2`, which re-creates the pm2 entry with the old settings.

  `server-p8-login.yml` restarts the container when it serves.
- **Tested locally:**
  - the image built through compose, and the service started on its own on
    scratch state, attached to the local stack's network;
  - `/healthz` answered in 2 s, the login was on, Envoy reachable, the
    Python libraries and both `.so` files loaded;
  - the catch-up jobs reached the internet;
  - the checker (`none`) passed 106 of 108. Both failures were Charts
    opening AWC.BK, and the scratch state has no ticker files.
- **Timing:** viz's own jobs start at 22:35 (setups log), 22:40 (abs
  direction), 22:45 (screen alerts), 23:15 (Vs models) and 23:30 (yield corr)
  UTC, plus catch-ups 2 to 8 minutes after every start. The alert services'
  images come from the build cache, so they aren't recreated.

#### The original plan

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
  - It listens on `0.0.0.0:3000` inside the container, published as
    `127.0.0.1:3000`, so nginx's upstream doesn't change. The old UI's
    container also uses 3000 internally, but it's published on 8501, so the two
    don't clash.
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

Built (branch `feat/p8-step4-domain`), ahead of Step 3. As built:

- `server-p8-domain.yml` (`inspect | apply | rollback`). Its inspection
  (2026-12-04) found:
  - `streamlit` sends stockalertappkovich.com and www to the old UI, with
    the domain's own certificate (certbot, renews on the timer);
  - `stock-alert-app` (`listen 80; server_name _`) never matched anything,
    because the IP's default server on 80 and 443 is the cut-plan site.

  `apply` writes `stockalertappkovich`:
  - port 80 redirects to https;
  - 443 proxies to viz with the sslip.io site's settings;
  - it removes both old sites (backups in `/root/p8-domain-backup`).
- `server/oldSiteRedirects.ts`, after the login, on every host: the 24 Next
  page paths (`shared/stockAlertsOldSite.ts`) answer with a 302 into the
  section. `client/src/stock-alerts/shell/alertSiteHome.ts` sends a bare `/`
  on the domain to `#/stock-alerts`; only a bare `/`, with no query or hash.
- The checker takes `none` as its old site and then checks viz alone.
  verify-prod.yml passes `none`, and its `login` mode also checks the domain:
  login, old links, http→https, and that the old UI no longer answers.
- Tests: `npx tsx scripts/old-site-redirects.test.ts` (4: the mapping, every
  Next page covered, every target a section route, the 302 behind the login).
  The production build, run locally with the domain mapped onto it, passed 6
  of 7 browser checks. The seventh was a wrong expectation in the test: a
  `?popout=inbox` window sets its own `#/stock-alerts/inbox` on any host.
  Signed out, an old link goes to the login and comes back to it.

The original plan:

- A workflow in the same `inspect | apply | rollback` pattern:
  - back up both nginx files outside `sites-enabled`;
  - point `streamlit` (stockalertappkovich.com) and `stock-alert-app` (the
    bare IP) at `127.0.0.1:3000`, with the sslip.io site's settings (inbox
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

#### Step 5 as built

- **Removed:** the `web` service, `stockalert/apps/ui/web` (303 files),
  `stockalert/gen/ts`, `stockalert/package.json`, `pnpm-lock.yaml`,
  `pnpm-workspace.yaml`, and `buf.gen.yaml`'s `gen/ts` target. On the next
  deploy, `up -d --remove-orphans` removes the `stockalert-web` container, and
  deploy-stack.yml then removes its image.
- **Codegen:** `protoc-gen-ts_proto` now comes from viz: ts-proto 2.11.2 (the
  version gen/ts used) is a pinned devDependency in `reit-viz/package.json`.
  `buf generate` with it reproduces `reit-viz/server/stockAlerts/gen`
  byte for byte.
- **The port pipeline is retired.** `scripts/stock-alerts-port.mjs` and its
  manifest are deleted. The 246 files it had generated are viz's own source:
  - 225 ported files keep a one-line "Ported from stockalert/apps/ui/web/…
    (the Next UI, deleted in P8 Step 5)" header;
  - the 17 client stubs, `actions/index.ts`, `routes.ts` and the two
    `vizActions` modules lost their "generated, don't edit" lines;
  - the comments about the script's rewrites (`VIZ_OWN`, `uiCopy`, the React 18
    wrapper, `sectionPathname`) now describe the code as it stands.
- **The checker** defaults to old site `none`. The redirect test's "every Next
  page has a redirect" check is gone with the pages; the old-path list is fixed.
- **CI:** deploy-stack.yml's `test-ui` job and stockalert-ci.yml's `web` job
  are removed.
- **A Go test reads viz:** `TestAlertSortKeysMatchUI` (alert_service) checks
  the handler's sort keys against `ALERT_SORT_KEYS` in
  `reit-viz/client/src/stock-alerts/lib/alert-sort.ts`. It needs the whole
  repo checked out, which both CI workflows do.
- **Docs:** root `CLAUDE.md` (the section is edited directly now),
  `stockalert/Claude.md` (architecture, stack, tree, front-end, codegen,
  local dev, ports, conventions, commands), `stockalert/README.md` (a banner,
  plus its UI, codegen, setup and ports parts). Four Go comments that pointed
  at Next files now point at viz's copies.
- `apps/scheduler/CLAUDE.md`: its one UI mention (a stale "Streamlit UI") now names the Scheduler page.

#### The original plan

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

#### Step 6 as built

- Done at the user's go before the first nightly cycle, on this evidence: the
  container's boot catch-ups had written to `/state` (the ADV refresh, 8,979
  of 9,400 symbols, at 19:10; earnings at 19:06), and its log showed no
  errors. Removing pm2 only deletes files, which a revert brings back.
- **Deleted:** `deploy-full.yml`, `reit-viz/ecosystem.config.cjs`, and
  `server-p8-viz.yml`'s `rollback-pm2` mode (`inspect | restart` remain).
- **deploy-stack.yml:** the one-time cut-over code is gone. In its place a
  guard: if pm2 ever lists `reit-viz` again, the deploy stops before starting
  the container, because two copies would run the nightly jobs on the same
  data. It reads only `pm2 jlist`'s JSON line, so a `[PM2][WARN] …` line
  can't hide the entry; tested against five `jlist` outputs.
- **Other workflows:** `server-p8-login.yml` restarts the container only, and
  `server-diag.yml` reads the container's log instead of pm2's log files.
  `server-p8-inspect.yml` (Step 0) and `server-yc-remove.yml` stay as they
  were.
- **`server-p8-viz.yml` inspect** also prints the container's log lines from
  the nightly jobs, any error lines, and the yield-correlation file's date.
- **`prod-read.mjs`** also allows `price-database-actions.loadPriceData`, by
  exact name, so stored bars can be read on prod.
- **Undoing a bad viz release** that passed its health check: revert it on
  `main`. A release that fails the health check is replaced by
  `stockalert-viz:prev` automatically.

#### The original plan

- After the container has run through a nightly cycle, check that the files
  Step 0 listed have fresh dates (ADV cache, RS ratings, yield correlations,
  screen alerts, setups log, Vs models, abs direction, market caps).
- Then a workflow runs `pm2 delete reit-viz && pm2 save`, and
  `deploy-full.yml` and `deploy.yml` are deleted.
- As built in Step 3: the cut-over already deleted the pm2 entry, and
  `deploy.yml` is gone. What's left is deleting `deploy-full.yml` (and the
  `rollback-pm2` mode of `server-p8-viz.yml`) once the nightly outputs are
  fresh.

### Step 7: archive the old repo

`gh repo archive Kovz95/Stock-market-alert-app` keeps its history and the
478 MB database dump, read-only. Its deploy was disabled in P0.

## What I need from you

| When | What |
|---|---|
| Step 0 | "go" to push the inspection workflow and run it (read-only) |
| Step 1 | "go" to deploy, after we look at the inspection output |
| Step 2 | the password, set by you as a GitHub secret (`gh secret set VIZ_LOGIN_PASSWORD`), then "go" to deploy the code and run `server-p8-login.yml` apply |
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
