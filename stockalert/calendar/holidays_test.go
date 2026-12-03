package calendar

import (
	"testing"
	"time"
)

// Uses real NYSE 2026 data from holidays_generated.go:
//   holidays:     2026-11-26 (Thanksgiving), 2026-12-25 (Christmas, a Friday)
//   early closes: 2026-11-27 1:00 PM, 2026-12-24 1:00 PM

func TestIsExchangeOpenHoliday(t *testing.T) {
	// Thanksgiving (Thursday) at noon ET — a weekday, but the market is closed.
	thanksgiving := time.Date(2026, 11, 26, 12, 0, 0, 0, eastern)
	if IsExchangeOpen(ExchangeNYSE, thanksgiving) {
		t.Error("NYSE should be CLOSED on Thanksgiving 2026-11-26")
	}
	// A normal trading Wednesday at noon ET — open.
	normal := time.Date(2026, 11, 25, 12, 0, 0, 0, eastern)
	if !IsExchangeOpen(ExchangeNYSE, normal) {
		t.Error("NYSE should be OPEN on a normal Wednesday 2026-11-25 at noon")
	}
}

func TestIsExchangeOpenEarlyClose(t *testing.T) {
	// 2026-11-27 is a half day closing 1:00 PM ET.
	before := time.Date(2026, 11, 27, 12, 0, 0, 0, eastern) // 12:00, before early close
	after := time.Date(2026, 11, 27, 14, 0, 0, 0, eastern)  // 14:00, after early close
	if !IsExchangeOpen(ExchangeNYSE, before) {
		t.Error("NYSE should be OPEN at 12:00 on half-day 2026-11-27")
	}
	if IsExchangeOpen(ExchangeNYSE, after) {
		t.Error("NYSE should be CLOSED at 14:00 on half-day 2026-11-27 (closes 13:00)")
	}
}

func TestGetNextDailyRunTimeSkipsHoliday(t *testing.T) {
	// On Thanksgiving (holiday), the next daily run skips to Friday 2026-11-27.
	// That is a half day closing 1:00 PM, but the run stays at the regular close
	// + 40 (4:40 PM ET): FMP's bar wasn't final at 1:40 PM (daily_final.go).
	ref := time.Date(2026, 11, 26, 12, 0, 0, 0, eastern)
	run := GetNextDailyRunTime(ExchangeNYSE, ref).In(eastern)
	if run.Month() != time.November || run.Day() != 27 || run.Hour() != 16 || run.Minute() != 40 {
		t.Errorf("next run = %s, want 2026-11-27 4:40 PM ET (regular close 16:00 + 40, half-day included)",
			run.Format("2006-01-02 3:04 PM"))
	}
}

func TestIsLastTradingDayOfWeek(t *testing.T) {
	// Christmas 2026-12-25 is a Friday holiday, so Thursday 2026-12-24 is the
	// week's last trading day.
	thu := time.Date(2026, 12, 24, 12, 0, 0, 0, eastern)
	fri := time.Date(2026, 12, 25, 12, 0, 0, 0, eastern)
	if !IsLastTradingDayOfWeek(ExchangeNYSE, thu) {
		t.Error("Thu 2026-12-24 should be the last trading day (Fri is Christmas)")
	}
	if IsLastTradingDayOfWeek(ExchangeNYSE, fri) {
		t.Error("Fri 2026-12-25 is a holiday; not a trading day at all")
	}
	// A normal week (2026-06-19 is Juneteenth, so use the prior week): Friday is the
	// last trading day, Thursday is not.
	normalFri := time.Date(2026, 6, 12, 12, 0, 0, 0, eastern)
	normalThu := time.Date(2026, 6, 11, 12, 0, 0, 0, eastern)
	if !IsLastTradingDayOfWeek(ExchangeNYSE, normalFri) {
		t.Error("normal Friday 2026-06-12 should be the last trading day")
	}
	if IsLastTradingDayOfWeek(ExchangeNYSE, normalThu) {
		t.Error("normal Thursday 2026-06-11 should NOT be the last trading day")
	}
}

// TestHolidayDataCurrent fails when the generated holiday window no longer
// covers the current date — a prompt to regenerate via scripts/codegen. The
// exchanges in HolidayDataShortThrough are bounded by the holiday list their
// exchange has published (India, Singapore), which the library can't extend;
// their running out is logged, not failed, so it doesn't block every deploy.
func TestHolidayDataCurrent(t *testing.T) {
	through, err := time.Parse(dateLayout, HolidayDataThrough)
	if err != nil {
		t.Fatalf("bad HolidayDataThrough %q: %v", HolidayDataThrough, err)
	}
	if time.Now().After(through) {
		t.Errorf("holiday data is stale (covers through %s); regenerate via scripts/codegen", HolidayDataThrough)
	}
	for ex, d := range HolidayDataShortThrough {
		short, err := time.Parse(dateLayout, d)
		if err != nil {
			t.Fatalf("bad HolidayDataShortThrough[%q] %q: %v", ex, d, err)
		}
		if _, ok := ExchangeSchedules[ex]; !ok {
			t.Errorf("HolidayDataShortThrough names unknown exchange %q", ex)
		}
		if time.Now().After(short) {
			t.Logf("%s has no holiday data after %s (weekday-only until exchange_calendars publishes more; then regenerate)", ex, d)
		}
	}
}

// São Paulo and Santiago keep NYSE-anchored session hours (OVERRIDES in the
// generator) but take their holidays from exchange_calendars (BVMF, XSGO); SIX
// takes SIX SWISS's. Christmas 2026: B3 is closed Thu 12-24 and Fri 12-25, so
// its week ends Wednesday; Santiago is closed Friday only; SIX is closed both.
func TestOverrideExchangesHaveHolidays(t *testing.T) {
	cases := []struct {
		exchange string
		lastDay  string // last trading day of the week of 2026-12-21
	}{
		{ExchangeSaoPaulo, "2026-12-23"},
		{ExchangeSantiago, "2026-12-24"},
		{ExchangeSIX, "2026-12-23"},
	}
	for _, c := range cases {
		run := GetNextWeeklyRunTime(c.exchange, time.Date(2026, 12, 21, 12, 0, 0, 0, time.UTC))
		loc, _, _, _ := closeLocation(c.exchange)
		if got := run.In(loc).Format(dateLayout); got != c.lastDay {
			t.Errorf("%s: weekly run on %s, want %s", c.exchange, got, c.lastDay)
		}
		day, _ := time.ParseInLocation(dateLayout, c.lastDay, loc)
		if !IsLastTradingDayOfWeek(c.exchange, day.Add(12*time.Hour)) {
			t.Errorf("%s: %s should be the last trading day of the week", c.exchange, c.lastDay)
		}
		if !isHoliday(c.exchange, "2026-12-25") {
			t.Errorf("%s: Christmas 2026-12-25 should be a holiday", c.exchange)
		}
	}
	// The NYSE-anchored overrides read early closes in New York time, so they
	// take none from their local-time calendars.
	for _, ex := range []string{ExchangeSaoPaulo, ExchangeSantiago} {
		if _, ok := ExchangeEarlyCloses[ex]; ok {
			t.Errorf("%s should have no generated early closes", ex)
		}
	}
}
