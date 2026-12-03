# Database snapshot

`stockalert_full.dump` is a full PostgreSQL snapshot of the app database
(`stockalertapp`), captured 2026-06-16, after the FactSet Global Universe swap
(10,673 stock_metadata rows) and the symbol/junk cleanup.

- Format: `pg_dump -Fc` (custom, compressed). ~455 MB.
- **Not in this repo.** When the alert app moved into this repo (2026-12-03,
  `reit-viz/docs/stock-alerts-merge-plan.md`) the dump stayed behind, because it
  would have taken most of the free Git LFS storage. It is in Git LFS in the
  original repo, `Kovz95/Stock-market-alert-app` (to be archived; still
  clonable):
  ```bash
  git clone https://github.com/Kovz95/Stock-market-alert-app.git
  cd Stock-market-alert-app && git lfs pull --include db_snapshot/stockalert_full.dump
  ```
- Contents: everything — stock_metadata, daily_prices, weekly_prices,
  hourly_prices, alerts, app_documents, etc.

> Price tables regenerate from FMP via the scheduler, so this snapshot is mainly
> useful for restoring the universe, alerts, and config.

## Restore

```bash
docker cp db_snapshot/stockalert_full.dump stockalert-postgres:/tmp/restore.dump
docker exec -i stockalert-postgres \
  pg_restore -U stockalertapp -d stockalertapp --clean --if-exists /tmp/restore.dump
```

## Refresh the snapshot

```bash
docker exec stockalert-postgres \
  pg_dump -U stockalertapp -d stockalertapp -Fc -f /tmp/stockalert_full.dump
docker cp stockalert-postgres:/tmp/stockalert_full.dump db_snapshot/stockalert_full.dump
```

Don't commit the file (~455 MB); keep it outside git.
