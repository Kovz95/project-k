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

// TestHolidayDataCurrent warns (fails) when the generated holiday window no longer
// covers the current date — a prompt to regenerate via scripts/codegen.
func TestHolidayDataCurrent(t *testing.T) {
	through, err := time.Parse(dateLayout, HolidayDataThrough)
	if err != nil {
		t.Fatalf("bad HolidayDataThrough %q: %v", HolidayDataThrough, err)
	}
	if time.Now().After(through) {
		t.Errorf("holiday data is stale (covers through %s); regenerate via scripts/codegen", HolidayDataThrough)
	}
}
