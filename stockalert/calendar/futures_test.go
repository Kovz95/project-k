package calendar

import (
	"encoding/json"
	"os"
	"testing"
	"time"
)

func ny(t *testing.T, s string) time.Time {
	t.Helper()
	at, err := time.ParseInLocation("2006-01-02 15:04", s, LocationFor(ExchangeFutures))
	if err != nil {
		t.Fatal(err)
	}
	return at
}

func dateOf(t *testing.T, s string) time.Time {
	t.Helper()
	d, err := time.Parse(dateLayout, s)
	if err != nil {
		t.Fatal(err)
	}
	return d
}

// The holidays worked out by rule are the generated NYSE list, day for day,
// and reach back to years the list doesn't have.
func TestFuturesHolidaysAreNYSE(t *testing.T) {
	end := dateOf(t, HolidayDataThrough)
	for d := dateOf(t, "2026-01-01"); !d.After(end); d = d.AddDate(0, 0, 1) {
		if wd := d.Weekday(); wd == time.Saturday || wd == time.Sunday {
			continue
		}
		s := d.Format(dateLayout)
		if got, want := isHoliday(ExchangeFutures, s), ExchangeHolidays[ExchangeNYSE][s]; got != want {
			t.Errorf("%s: futures holiday = %v, NYSE = %v", s, got, want)
		}
	}
	for s, want := range map[string]bool{
		"2019-04-19": true,  // Good Friday
		"2011-04-22": true,  // Good Friday
		"2021-06-18": false, // before Juneteenth was one
		"2021-12-31": false, // New Year's Day 2022 was a Saturday: not observed
		"2020-07-03": true,
		"2018-12-05": false, // a day of mourning: futures traded
	} {
		if got := isHoliday(ExchangeFutures, s); got != want {
			t.Errorf("%s: holiday = %v, want %v", s, got, want)
		}
	}
}

func TestFuturesSession(t *testing.T) {
	for _, c := range []struct {
		at      string
		open    bool
		barDay  string
		nextRun string // the next session open after it, New York
	}{
		{"2026-12-20 17:59", false, "2026-12-21", "2026-12-20 18:00"}, // Sunday, before the open
		{"2026-12-20 18:00", true, "2026-12-21", "2026-12-21 18:00"},  // Sunday evening is Monday's
		{"2026-12-21 16:59", true, "2026-12-21", "2026-12-21 18:00"},
		{"2026-12-21 17:30", false, "2026-12-21", "2026-12-21 18:00"}, // the daily break
		{"2026-12-21 23:00", true, "2026-12-22", "2026-12-22 18:00"},
		{"2026-12-24 19:00", false, "2026-12-28", "2026-12-27 18:00"}, // Christmas Eve's evening
		{"2026-11-26 10:00", false, "2026-11-27", "2026-11-26 18:00"}, // Thanksgiving's morning is Friday's
		{"2026-11-26 18:00", true, "2026-11-27", "2026-11-29 18:00"},
		{"2026-04-03 08:00", false, "2026-04-03", "2026-04-05 18:00"}, // Good Friday keeps its own bar
	} {
		at := ny(t, c.at)
		if got := IsExchangeOpen(ExchangeFutures, at); got != c.open {
			t.Errorf("%s: open = %v, want %v", c.at, got, c.open)
		}
		if got := HourlyBarDay(ExchangeFutures, at); got != c.barDay {
			t.Errorf("%s: bar day = %s, want %s", c.at, got, c.barDay)
		}
		if got := GetNextOpen(ExchangeFutures, at); !got.Equal(ny(t, c.nextRun)) {
			t.Errorf("%s: next open = %s, want %s", c.at, got.In(LocationFor(ExchangeFutures)), c.nextRun)
		}
	}
}

// Jobs run at 18:30 New York on the session's own day, and the hourly one ten
// minutes after each hour's close, 17:00's included.
func TestFuturesRuns(t *testing.T) {
	if got, want := GetNextDailyRunTime(ExchangeFutures, ny(t, "2026-12-20 19:00")), ny(t, "2026-12-21 18:30"); !got.Equal(want) {
		t.Errorf("daily run = %s, want %s", got, want)
	}
	if got, want := GetNextDailyRunTime(ExchangeFutures, ny(t, "2026-12-24 19:00")), ny(t, "2026-12-28 18:30"); !got.Equal(want) {
		t.Errorf("daily run over Christmas = %s, want %s", got, want)
	}
	if got, ok := LastFinalSession(ExchangeFutures, ny(t, "2026-11-27 09:00")); !ok || got.Format(dateLayout) != "2026-11-25" {
		t.Errorf("last final session on the Friday morning after Thanksgiving = %v %v, want 2026-11-25", got, ok)
	}
	if got, want := NextHourlyCandleClose(ExchangeFutures, ny(t, "2026-12-21 16:20")), ny(t, "2026-12-21 17:00"); !got.Equal(want) {
		t.Errorf("next candle close = %s, want %s", got, want)
	}
	if got, want := NextHourlyCandleClose(ExchangeFutures, ny(t, "2026-12-20 18:05")), ny(t, "2026-12-20 19:00"); !got.Equal(want) {
		t.Errorf("Sunday's first candle close = %s, want %s", got, want)
	}
	if !ClosedWithin(ExchangeFutures, ny(t, "2026-12-21 17:10"), 30*time.Minute) {
		t.Error("the 17:10 run (the 16:00 candle) should be let through")
	}
}

// FMP's copies of the next session on a holiday go; Good Friday's real bar stays.
func TestFuturesClosedDayBars(t *testing.T) {
	for s, drop := range map[string]bool{
		"2026-05-25": true, "2026-06-19": true, "2026-07-03": true, "2026-11-26": true,
		"2026-04-03": false, "2026-11-27": false,
	} {
		if got := ClosedDayBar(ExchangeFutures, dateOf(t, s)); got != drop {
			t.Errorf("%s: dropped = %v, want %v", s, got, drop)
		}
	}
	if ClosedDayBar(ExchangeNYSE, dateOf(t, "2026-11-26")) {
		t.Error("the rule is futures' only")
	}
}

// The rolls seen in FMP's own series (reit-viz/docs/futures-plan.md §3).
func TestFuturesRollsSeen(t *testing.T) {
	for _, c := range []struct{ symbol, day string }{
		{"NGUSD", "2026-10-28"}, // 2.697 → 3.071 overnight
		{"NGUSD", "2025-12-29"},
		{"NGUSD", "2026-12-24"}, // three sessions early: 3.543 → 3.181
		{"CLUSD", "2026-01-21"},
		{"BZUSD", "2026-10-29"},
		{"BZUSD", "2026-12-23"}, // early: -2.6% overnight, crude unchanged
		{"HOUSD", "2026-12-22"}, // early: +1.5% overnight
		{"RBUSD", "2026-12-22"}, // early: +1.5%
		{"ESUSD", "2026-06-15"}, // over the S&P 500: 3.5 → 72 points
		{"ESUSD", "2026-12-15"}, // 7 → 66 points
		{"ZCUSX", "2026-11-30"}, // 445.75 → 462 over the weekend
		{"HEUSX", "2024-03-19"}, // +18.3% overnight
		{"LEUSX", "2024-03-19"},
		{"LEUSX", "2025-07-21"},
	} {
		d := dateOf(t, c.day)
		if got := FuturesRollDays(c.symbol, d.AddDate(0, 0, -8), d.AddDate(0, 0, 8)); len(got) != 1 || !got[0].Equal(d) {
			t.Errorf("%s: rolls around %s = %v", c.symbol, c.day, got)
		}
	}
	if got := FuturesRollDays("KCUSX", dateOf(t, "2023-01-01"), dateOf(t, "2026-12-31")); got != nil {
		t.Errorf("coffee's roll day isn't known: %v", got)
	}
	if got := FuturesRollDays("ESUSD", dateOf(t, "2015-01-01"), dateOf(t, "2022-12-31")); got != nil {
		t.Errorf("rolls before 2023: %v", got)
	}
	if got := FuturesRollDays("AAPL", dateOf(t, "2026-01-01"), dateOf(t, "2026-12-31")); got != nil {
		t.Errorf("a stock has rolls: %v", got)
	}
}

func TestEmptyFuturesCandle(t *testing.T) {
	for _, c := range []struct {
		name          string
		ex            string
		o, h, l, c, v float64
		want          bool
	}{
		{"corn on Christmas Day", ExchangeFutures, 446, 446, 446, 446, 0, true},
		{"one trade", ExchangeFutures, 446, 446, 446, 446, 3, false},
		{"moved, with no volume from FMP", ExchangeFutures, 105.7, 105.8, 105.7, 105.75, 0, false},
		{"a stock's is left alone", ExchangeNYSE, 10, 10, 10, 10, 0, false},
	} {
		if got := EmptyFuturesCandle(c.ex, c.o, c.h, c.l, c.c, c.v); got != c.want {
			t.Errorf("%s: %v, want %v", c.name, got, c.want)
		}
	}
}

func TestRollNote(t *testing.T) {
	for _, c := range []struct {
		at   string
		want bool
	}{
		{"2026-10-27 12:00", false}, // the day before
		{"2026-10-27 19:00", true},  // the roll's session has begun
		{"2026-10-28 18:30", true},
		{"2026-10-30 16:00", true},  // two sessions after
		{"2026-11-02 12:00", false}, // three after
	} {
		if got := RollNote([]string{"AAPL", "NGUSD"}, ny(t, c.at)); (got != "") != c.want {
			t.Errorf("%s: note = %q, want one: %v", c.at, got, c.want)
		}
	}
	if got := RollNote([]string{"AAPL"}, ny(t, "2026-10-28 18:30")); got != "" {
		t.Errorf("a stock's note = %q", got)
	}
}

func TestFuturesTable(t *testing.T) {
	if len(Futures) != 40 || len(futureBySymbol) != 40 {
		t.Fatalf("%d futures, %d symbols, want 40", len(Futures), len(futureBySymbol))
	}
	for _, f := range Futures {
		ex, ok := SeriesExchange(f.Symbol)
		if !ok || ex != ExchangeFutures {
			t.Errorf("%s: SeriesExchange = %q", f.Symbol, ex)
		}
		cents := f.Symbol[len(f.Symbol)-3:] == "USX"
		if (f.Currency == "USX") != cents {
			t.Errorf("%s: currency %s", f.Symbol, f.Currency)
		}
		if f.Roll.Kind == rollNone {
			continue
		}
		rolls := FuturesRollDays(f.Symbol, dateOf(t, "2026-01-01"), dateOf(t, "2026-12-31"))
		if n := len(rolls) - len(f.Months); n < -1 || n > 1 {
			t.Errorf("%s: %d rolls in 2026 for %d contract months", f.Symbol, len(rolls), len(f.Months))
		}
	}
}

// testdata/futures.json: the table and three years of roll days, which viz's
// copy (reit-viz/shared/futures.ts) is held to by reit-viz/scripts/futures.test.ts.
// After changing the table on purpose: UPDATE_FUTURES=1 go test ./calendar.
func TestFuturesFixture(t *testing.T) {
	type entry struct {
		Future
		Rolls []string `json:"rolls"`
	}
	var out []entry
	for _, f := range Futures {
		e := entry{Future: f, Rolls: []string{}}
		for _, d := range FuturesRollDays(f.Symbol, dateOf(t, "2020-01-01"), dateOf(t, "2027-12-31")) {
			e.Rolls = append(e.Rolls, d.Format(dateLayout))
		}
		out = append(out, e)
	}
	want, err := json.MarshalIndent(out, "", " ")
	if err != nil {
		t.Fatal(err)
	}
	want = append(want, '\n')
	const path = "testdata/futures.json"
	if os.Getenv("UPDATE_FUTURES") != "" {
		if err := os.WriteFile(path, want, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	got, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if string(got) != string(want) {
		t.Error("testdata/futures.json isn't the table: UPDATE_FUTURES=1 go test ./calendar, then change reit-viz/shared/futures.ts")
	}
}
