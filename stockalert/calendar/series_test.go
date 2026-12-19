package calendar

import (
	"testing"
	"time"
)

func utc(t *testing.T, s string) time.Time {
	t.Helper()
	v, err := time.Parse("2006-01-02 15:04", s)
	if err != nil {
		t.Fatal(err)
	}
	return v
}

// FX's daily bar ends at 17:00 New York and is final 40 minutes later, on
// every weekday, holidays included; its week and month close with it.
func TestFXBarsFinal(t *testing.T) {
	cases := []struct {
		name, day, now string
		want           bool
	}{
		{"during the day", "2026-12-18", "2026-12-18 16:00", false},
		{"at the 17:00 close", "2026-12-18", "2026-12-18 17:00", false},
		{"close + 40", "2026-12-18", "2026-12-18 17:40", true},
		{"summer time", "2026-07-03", "2026-07-03 17:40", true},
	}
	for _, c := range cases {
		if got := DailyBarFinal(ExchangeFX, civil(t, c.day), et(t, c.now)); got != c.want {
			t.Errorf("%s: DailyBarFinal(FX, %s, %s ET) = %v, want %v", c.name, c.day, c.now, got, c.want)
		}
	}
	for _, c := range []struct{ now, want string }{
		{"2026-12-19 12:00", "2026-12-18"}, // Saturday: Friday's
		{"2026-12-21 12:00", "2026-12-18"}, // Monday morning: still Friday's
		{"2026-12-25 18:00", "2026-12-25"}, // Christmas is a session: NYSE's holidays aren't FX's
		{"2026-12-28 09:00", "2026-12-25"},
	} {
		got, ok := LastFinalSession(ExchangeFX, et(t, c.now))
		if !ok || got.Format("2006-01-02") != c.want {
			t.Errorf("LastFinalSession(FX, %s ET) = %s %v, want %s", c.now, got.Format("2006-01-02"), ok, c.want)
		}
	}
	if WeekClosed(ExchangeFX, civil(t, "2026-12-18"), et(t, "2026-12-18 17:39")) {
		t.Error("FX's week closed before Friday's bar is final")
	}
	if !WeekClosed(ExchangeFX, civil(t, "2026-12-18"), et(t, "2026-12-18 17:40")) {
		t.Error("FX's week not closed once Friday's bar is final")
	}
}

// Crypto's day is a UTC day, every day of the week; its week ends on Sunday and
// its month on the month's last day, weekend or not.
func TestCryptoBarsFinal(t *testing.T) {
	if DailyBarFinal(ExchangeCrypto, civil(t, "2026-12-19"), utc(t, "2026-12-20 00:39")) {
		t.Error("Saturday's bar final before 00:40 UTC Sunday")
	}
	if !DailyBarFinal(ExchangeCrypto, civil(t, "2026-12-19"), utc(t, "2026-12-20 00:40")) {
		t.Error("Saturday's bar not final at 00:40 UTC Sunday")
	}
	for _, c := range []struct{ now, want string }{
		{"2026-12-20 01:00", "2026-12-19"}, // a Saturday is a session
		{"2026-12-20 00:30", "2026-12-18"},
		{"2026-12-21 00:40", "2026-12-20"}, // and a Sunday
	} {
		got, ok := LastFinalSession(ExchangeCrypto, utc(t, c.now))
		if !ok || got.Format("2006-01-02") != c.want {
			t.Errorf("LastFinalSession(CRYPTO, %s UTC) = %s %v, want %s", c.now, got.Format("2006-01-02"), ok, c.want)
		}
	}
	weeks := []struct {
		now  string
		want bool
	}{
		{"2026-12-19 01:00", false}, // Friday's bar is final, the weekend isn't
		{"2026-12-21 00:39", false},
		{"2026-12-21 00:40", true}, // Sunday's is
	}
	for _, c := range weeks {
		if got := WeekClosed(ExchangeCrypto, civil(t, "2026-12-18"), utc(t, c.now)); got != c.want {
			t.Errorf("WeekClosed(CRYPTO, week of 2026-12-18, %s UTC) = %v, want %v", c.now, got, c.want)
		}
	}
	// October 2026 ends on a Saturday.
	if BarPeriodClosed(ExchangeCrypto, civil(t, "2026-10-31"), utc(t, "2026-10-31 23:00")) {
		t.Error("crypto's October closed before its last day's bar is final")
	}
	if !BarPeriodClosed(ExchangeCrypto, civil(t, "2026-10-31"), utc(t, "2026-11-01 00:40")) {
		t.Error("crypto's October not closed once its last day's bar is final")
	}
}

// WeekClosed is BarPeriodClosed on the Friday stamp for every exchange that
// doesn't trade at weekends.
func TestWeekClosedIsBarPeriodClosedForExchanges(t *testing.T) {
	for _, now := range []string{"2026-12-04 11:00", "2026-12-04 16:40", "2026-12-24 16:40", "2026-12-05 09:00"} {
		for _, ex := range []string{ExchangeNYSE, "LONDON", "NSE INDIA", ExchangeFX} {
			for _, end := range []string{"2026-12-04", "2026-12-25"} {
				a := WeekClosed(ex, civil(t, end), et(t, now))
				b := BarPeriodClosed(ex, civil(t, end), et(t, now))
				if a != b {
					t.Errorf("WeekClosed(%s, %s, %s ET) = %v, BarPeriodClosed %v", ex, end, now, a, b)
				}
			}
		}
	}
}

// FX's Sunday-evening bar goes when Monday's is there; crypto's weekend bars
// are sessions.
func TestSeriesWeekendBars(t *testing.T) {
	dates := []time.Time{civil(t, "2026-12-11"), civil(t, "2026-12-13"), civil(t, "2026-12-14")}
	fx := WeekendDuplicates(ExchangeFX, dates)
	if fx[0] || !fx[1] || fx[2] {
		t.Errorf("FX: WeekendDuplicates = %v, want only the Sunday", fx)
	}
	for i, dup := range WeekendDuplicates(ExchangeCrypto, dates) {
		if dup {
			t.Errorf("CRYPTO: %s marked a duplicate", dates[i].Format("2006-01-02"))
		}
	}
}

// No job is scheduled for a series.
func TestSeriesAreNotScheduled(t *testing.T) {
	for _, ex := range []string{ExchangeFX, ExchangeCrypto} {
		if _, ok := ExchangeSchedules[ex]; ok {
			t.Errorf("%s is in ExchangeSchedules: the scheduler would queue jobs for it", ex)
		}
		if _, ok := RegularSessionClose[ex]; ok {
			t.Errorf("%s is in the generated RegularSessionClose", ex)
		}
	}
}
