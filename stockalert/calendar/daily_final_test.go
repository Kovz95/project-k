package calendar

import (
	"testing"
	"time"
)

func civil(t *testing.T, s string) time.Time {
	t.Helper()
	d, err := time.Parse("2006-01-02", s)
	if err != nil {
		t.Fatal(err)
	}
	return d
}

func TestHalfDayRunsAtRegularClose(t *testing.T) {
	// 2026-12-24 is a NYSE half-day (13:00 close) and, with Christmas on the
	// Friday, the week's last trading day: daily and weekly both run then, at
	// the regular close + 40.
	want := et(t, "2026-12-24 16:40")
	if got := GetNextDailyRunTime(ExchangeNYSE, et(t, "2026-12-24 12:00")); !got.Equal(want) {
		t.Errorf("daily: got %s ET, want 2026-12-24 16:40", got.In(want.Location()).Format("2006-01-02 15:04"))
	}
	if got := GetNextWeeklyRunTime(ExchangeNYSE, et(t, "2026-12-21 09:00")); !got.Equal(want) {
		t.Errorf("weekly: got %s ET, want 2026-12-24 16:40", got.In(want.Location()).Format("2006-01-02 15:04"))
	}
	// Between the early close and the run, the run is still ahead.
	if got := GetNextDailyRunTime(ExchangeNYSE, et(t, "2026-12-24 13:45")); !got.Equal(want) {
		t.Errorf("daily after the early close: got %s ET, want 2026-12-24 16:40", got.In(want.Location()).Format("2006-01-02 15:04"))
	}
}

func TestDailyBarFinal(t *testing.T) {
	cases := []struct {
		date, now string
		want      bool
	}{
		{"2026-12-03", "2026-12-03 11:00", false}, // mid-session
		{"2026-12-03", "2026-12-03 16:20", false}, // closed, not settled
		{"2026-12-03", "2026-12-03 16:40", true},  // the daily run
		{"2026-12-02", "2026-12-03 11:00", true},  // yesterday
		{"2026-11-27", "2026-11-27 13:40", false}, // half-day: early close + 40 is not final
		{"2026-11-27", "2026-11-27 16:40", true},
	}
	for _, c := range cases {
		if got := DailyBarFinal(ExchangeNYSE, civil(t, c.date), et(t, c.now)); got != c.want {
			t.Errorf("DailyBarFinal(NYSE, %s, %s ET) = %v, want %v", c.date, c.now, got, c.want)
		}
	}
	if !DailyBarFinal("NOWHERE", civil(t, "2026-12-03"), et(t, "2026-12-03 09:00")) {
		t.Error("an exchange without session data keeps every bar")
	}
	// Tokyo: the date is the exchange's own (15:30 JST close, final 16:10 JST).
	jst, _ := time.LoadLocation("Asia/Tokyo")
	if DailyBarFinal(ExchangeTokyo, civil(t, "2026-12-03"), time.Date(2026, 12, 3, 16, 0, 0, 0, jst)) {
		t.Error("Tokyo 16:00 JST: the bar isn't final until 16:10")
	}
	if !DailyBarFinal(ExchangeTokyo, civil(t, "2026-12-03"), time.Date(2026, 12, 3, 16, 10, 0, 0, jst)) {
		t.Error("Tokyo 16:10 JST: the bar is final")
	}
}

func TestLastFinalSession(t *testing.T) {
	cases := []struct {
		now, want string
	}{
		{"2026-12-03 16:40", "2026-12-03"}, // the daily run sees today
		{"2026-12-03 11:00", "2026-12-02"}, // mid-session: yesterday
		{"2026-12-07 11:00", "2026-12-04"}, // Monday mid-session: Friday
		{"2026-12-05 12:00", "2026-12-04"}, // Saturday
		{"2026-11-26 18:00", "2026-11-25"}, // Thanksgiving
		{"2026-11-27 14:00", "2026-11-25"}, // half-day before the 16:40 run
		{"2026-11-27 16:40", "2026-11-27"},
	}
	for _, c := range cases {
		got, ok := LastFinalSession(ExchangeNYSE, et(t, c.now))
		if !ok || !got.Equal(civil(t, c.want)) {
			t.Errorf("LastFinalSession(NYSE, %s ET) = %s (ok %v), want %s", c.now, got.Format("2006-01-02"), ok, c.want)
		}
	}
	if _, ok := LastFinalSession("NOWHERE", time.Now()); ok {
		t.Error("unknown exchange should report ok=false")
	}
}

func TestPreviousSession(t *testing.T) {
	cases := []struct{ day, want string }{
		{"2026-12-03", "2026-12-02"},
		{"2026-12-07", "2026-12-04"}, // Monday -> Friday
		{"2026-11-27", "2026-11-25"}, // skips Thanksgiving
	}
	for _, c := range cases {
		if got := PreviousSession(ExchangeNYSE, civil(t, c.day)); !got.Equal(civil(t, c.want)) {
			t.Errorf("PreviousSession(NYSE, %s) = %s, want %s", c.day, got.Format("2006-01-02"), c.want)
		}
	}
}

func TestBarPeriodClosed(t *testing.T) {
	cases := []struct {
		name, end, now string
		want           bool
	}{
		{"week, Wednesday", "2026-12-04", "2026-12-02 18:00", false},
		{"week, Friday mid-session", "2026-12-04", "2026-12-04 11:00", false},
		{"week, Friday run", "2026-12-04", "2026-12-04 16:40", true},
		// Christmas Friday: the week ends Thursday 12-24, a half-day final at 16:40.
		{"Christmas week, half-day early close + 40", "2026-12-25", "2026-12-24 13:40", false},
		{"Christmas week, regular close + 40", "2026-12-25", "2026-12-24 16:40", true},
		{"month, mid-month", "2026-12-31", "2026-12-15 18:00", false},
		{"month, last day run", "2026-11-30", "2026-11-30 16:40", true},
		{"month, ended on a weekend", "2026-10-31", "2026-11-02 09:00", true}, // last trading day Fri 10-30
	}
	for _, c := range cases {
		if got := BarPeriodClosed(ExchangeNYSE, civil(t, c.end), et(t, c.now)); got != c.want {
			t.Errorf("%s: BarPeriodClosed(NYSE, %s, %s ET) = %v, want %v", c.name, c.end, c.now, got, c.want)
		}
	}
}

func TestMonthEnd(t *testing.T) {
	for in, want := range map[string]string{"2026-02-10": "2026-02-28", "2026-12-31": "2026-12-31", "2028-02-01": "2028-02-29"} {
		if got := MonthEnd(civil(t, in)); !got.Equal(civil(t, want)) {
			t.Errorf("MonthEnd(%s) = %s, want %s", in, got.Format("2006-01-02"), want)
		}
	}
}

func TestLateDailyRunOffsets(t *testing.T) {
	// Thursday 2026-12-03, a trading day on all five.
	cases := []struct {
		exchange, tz string
		run          string // local
	}{
		{ExchangeBuenosAires, "America/Argentina/Buenos_Aires", "2026-12-03 19:30"}, // 17:00 + 150
		{ExchangeBudapest, "Europe/Budapest", "2026-12-03 18:30"},                   // 17:00 + 90
		{ExchangeIndonesia, "Asia/Jakarta", "2026-12-03 21:50"},                     // 15:50 + 360
		{ExchangeMexico, "America/Mexico_City", "2026-12-03 16:30"},                 // 15:00 + 90
		{ExchangeNYSE, "America/New_York", "2026-12-03 16:40"},                      // 16:00 + 40
	}
	for _, c := range cases {
		loc, err := time.LoadLocation(c.tz)
		if err != nil {
			t.Fatal(err)
		}
		want, err := time.ParseInLocation("2006-01-02 15:04", c.run, loc)
		if err != nil {
			t.Fatal(err)
		}
		morning := time.Date(2026, 12, 3, 9, 0, 0, 0, loc)
		if got := GetNextDailyRunTime(c.exchange, morning); !got.Equal(want) {
			t.Errorf("%s: daily run %s, want %s local", c.exchange, got.In(loc).Format("2006-01-02 15:04"), c.run)
		}
		if DailyBarFinal(c.exchange, civil(t, "2026-12-03"), want.Add(-time.Minute)) {
			t.Errorf("%s: bar final a minute before the run", c.exchange)
		}
		if !DailyBarFinal(c.exchange, civil(t, "2026-12-03"), want) {
			t.Errorf("%s: bar not final at the run", c.exchange)
		}
	}
}

func TestLateDailyRunOffsetsStayOnTheLocalDay(t *testing.T) {
	// The weekly and monthly jobs ask IsLastTradingDayOf{Week,Month} about the
	// run instant in the exchange's zone: a run past local midnight would ask
	// about the wrong day.
	for exchange := range lateDailyRunOffsets {
		loc, _, _, ok := closeLocation(exchange)
		if !ok {
			t.Fatalf("%s: no session data", exchange)
		}
		for d := civil(t, "2026-01-01"); d.Year() < 2028; d = d.AddDate(0, 0, 1) {
			if !isTradingDay(exchange, time.Date(d.Year(), d.Month(), d.Day(), 12, 0, 0, 0, loc)) {
				continue
			}
			run, _ := DailyBarFinalAt(exchange, d)
			if got := run.In(loc).Format("2006-01-02"); got != d.Format("2006-01-02") {
				t.Fatalf("%s: the run for %s falls on %s local", exchange, d.Format("2006-01-02"), got)
			}
		}
	}
}
