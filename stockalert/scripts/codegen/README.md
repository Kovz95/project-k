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
  bash -c "pip install --quiet --no-input exchange_calendars==4.13.4 && python scripts/codegen/gen_calendar.py"
gofmt -w calendar/sessions_generated.go calendar/holidays_generated.go
cd calendar && go test ./...   # completeness + HolidayDataThrough staleness guards
```

The command pins the library version used for the committed data (4.13.4,
2026-12-03); bump it deliberately and review the diff.

**Regenerate at least yearly:** `exchange_calendars` only publishes ~1 year of future
sessions (today + 1 year when generated), so the holiday window is clamped to each
calendar's bound: `HolidayDataThrough` (2027-12-03 for the 2026-12-03 run).
`TestHolidayDataCurrent` fails once today passes that date, which also fails the
deploy workflow's test job.

A few calendars end sooner because they are built from the holiday list the
exchange has published: India (XBOM, for NSE and BSE) and Singapore (XSES) end at
2026-12-31. They're listed in `HolidayDataShortThrough` instead of pulling
`HolidayDataThrough` down, fall back to weekday-only scheduling after that date, and
the test only logs them. Regenerate once a library release carries their next year.

## Notes

- **Overrides** (in `gen_calendar.py`) replace only the session hours. São Paulo,
  Santiago and Colombia shadow the NYSE close and shift their local wall-clock
  seasonally, so they are anchored to `America/New_York` 16:00 instead of a fixed
  local time. São Paulo and Santiago still take their **holidays** from
  `exchange_calendars` (BVMF, XSGO), but not its early closes, which are local
  wall-clock times and would be read in New York time. SIX is an alias of SIX SWISS
  and takes XSWX's holidays and early closes.
- Bucharest, Bulgaria, Colombia, Ljubljana, Spotlight and Zagreb are not in
  `exchange_calendars`: they use researched session hours and get **no holiday data**
  (weekday-only scheduling).
- **Do not hand-edit** the generated files. Change the generator and regenerate.
