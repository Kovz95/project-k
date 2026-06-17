# Calendar codegen

`gen_calendar.py` generates `calendar/sessions_generated.go` — each exchange's real
regular-session close (local time + IANA timezone), used by the Go scheduler to run
daily/weekly jobs at close + 40 min. Data comes from the
[`exchange_calendars`](https://github.com/gerrymanoim/exchange_calendars) library.

## Regenerate

The library can't run on the Windows dev box (no uv/venv). Run it in Docker from the
repo root:

```bash
MSYS_NO_PATHCONV=1 docker run --rm -v "$PWD:/work" -w /work python:3.13-slim \
  bash -c "pip install --quiet --no-input exchange_calendars && python scripts/codegen/gen_calendar.py"
gofmt -w calendar/sessions_generated.go
cd calendar && go test ./...   # TestRegularSessionCloseComplete guards coverage
```

Pin the library version to match `pyproject.toml` (`exchange-calendars>=4.12`) when
regenerating so generated data tracks the deployed Python dependency.

## Notes

- **Overrides** (in `gen_calendar.py`): São Paulo, Santiago and Colombia shadow the
  NYSE close and shift their local wall-clock seasonally, so they are anchored to
  `America/New_York` 16:00 instead of a fixed local time. Bucharest and Colombia are
  not in `exchange_calendars`, so they use researched close times.
- **Do not hand-edit** `calendar/sessions_generated.go`. Change the generator and
  regenerate.
- **Phase 2 (planned):** extend this generator to also emit per-exchange holiday and
  early-close tables so the scheduler stops running jobs on market holidays.
