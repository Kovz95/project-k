# Stock-market-viz-app — repo map

Two apps in one repo since 2026-12-03 (plan:
`reit-viz/docs/stock-alerts-merge-plan.md`, which tracks the merger phase by
phase).

| Folder | What | Runs as | Live |
|---|---|---|---|
| `reit-viz/` | viz: Vite/React client + Express server (better-sqlite3, per-ticker data files). Plans in `reit-viz/docs/*-plan.md`. | pm2 in `/opt/reit-viz` (:8090) | https://45-63-20-126.sslip.io |
| `stockalert/` | the stock alert app: Go gRPC services, Asynq worker, Postgres, Redis, Envoy, and (until the merger moves it into viz) its Next.js UI in `stockalert/apps/ui/web`. Read `stockalert/Claude.md` first; deeper ones in `stockalert/apps/scheduler/`, `stockalert/expr/`, `stockalert/apps/ui/web/`. | Docker Compose in `/opt/stockalert` | https://stockalertappkovich.com |

Both run on the same Vultr box (45.63.20.126).

## Deploys

A push to `main` deploys production:

- `.github/workflows/deploy-full.yml`: viz (ignores `stockalert/**`).
- `.github/workflows/stockalert-deploy.yml`: the alert stack (only for
  `stockalert/**`).

Don't merge or push to `main` unless you mean to deploy. PRs touching
`stockalert/` get `stockalert-ci.yml` checks.

## Local

- `stockalert/.env` (gitignored) sets `COMPOSE_PROJECT_NAME=stock-market-alert-app`,
  so `docker compose` run in `stockalert/` reuses the existing local containers
  and volumes.
- The local alert worker posts to **real Discord**. Don't trigger evaluations,
  scheduler starts or Discord test sends locally.
