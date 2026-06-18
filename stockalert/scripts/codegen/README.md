# Calendar codegen

`gen_calendar.py` generates two Go files in the `calendar/` package from the
[`exchange_calendars`](https://github.com/gerrymanoim/exchange_calendars) library:

- **`sessions_generated.go`** — each exchange's real regular-session close (local
  time + IANA tz); the Go scheduler runs daily/weekly jobs at close + 40 min.
- **`holidays_generated.go`** — per-exchange holiday dates (full closures) and
  early-close (half-day) times, for a rolling window from the current year. The
  scheduler skips holidays and respects early closes via these tables.

## Regenerate

The library can't run on the Windows dev box (no uv/venv). Run it in Docker from the
repo root:

```bash
MSYS_NO_PATHCONV=1 docker run --rm -v "$PWD:/work" -w /work python:3.13-slim \
  bash -c "pip install --quiet --no-input exchange_calendars && python scripts/codegen/gen_calendar.py"
gofmt -w calendar/sessions_generated.go calendar/holidays_generated.go
cd calendar && go test ./...   # completeness + HolidayDataThrough staleness guards
```

Pin the library version to match `pyproject.toml` (`exchange-calendars>=4.12`) when
regenerating so generated data tracks the deployed Python dependency.

**Regenerate at least yearly:** `exchange_calendars` only publishes ~1 year of future
sessions, so the holiday window is clamped to each calendar's bound (currently through
`HolidayDataThrough`). `TestHolidayDataCurrent` fails once today passes that date.

## Notes

- **Overrides** (in `gen_calendar.py`): São Paulo, Santiago and Colombia shadow the
  NYSE close and shift their local wall-clock seasonally, so they are anchored to
  `America/New_York` 16:00 instead of a fixed local time. Bucharest and Colombia are
  not in `exchange_calendars`, so they use researched close times and get **no holiday
  data** (they fall back to weekday-only scheduling).
- **Do not hand-edit** the generated files. Change the generator and regenerate.
