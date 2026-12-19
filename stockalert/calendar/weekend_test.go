package calendar

import (
	"testing"
	"time"
)

func TestWeekendDuplicates(t *testing.T) {
	day := func(s string) time.Time {
		v, err := time.Parse("2006-01-02", s)
		if err != nil {
			t.Fatal(err)
		}
		return v
	}
	// ASX 2026-11-01 (Sunday) copies Monday 2026-11-02, as FMP stores it.
	dates := []time.Time{
		day("2026-10-30"), // Friday
		day("2026-10-31"), // Saturday next to Friday
		day("2026-11-01"), // Sunday next to Monday
		day("2026-11-02"), // Monday
		day("2026-11-08"), // Sunday whose Monday isn't in the fetch: still no session
	}
	cases := []struct {
		exchange string
		want     []bool
	}{
		{ExchangeASX, []bool{false, true, true, false, true}},
		{"HONG KONG", []bool{false, true, true, false, true}},
		{ExchangeFX, []bool{false, true, true, false, true}},
		// Crypto trades every day.
		{ExchangeCrypto, []bool{false, false, false, false, false}},
		// Real weekend sessions (Muhurat, special and Budget-day sessions).
		{ExchangeNSEIndia, []bool{false, false, false, false, false}},
		{"BSE INDIA", []bool{false, false, false, false, false}},
		// No session data: nothing to judge by.
		{"NOWHERE", []bool{false, false, false, false, false}},
	}
	for _, c := range cases {
		got := WeekendDuplicates(c.exchange, dates)
		for i := range got {
			if got[i] != c.want[i] {
				t.Errorf("%s: got %v, want %v", c.exchange, got, c.want)
				break
			}
		}
	}
	if got := WeekendDuplicates(ExchangeASX, nil); len(got) != 0 {
		t.Errorf("nil dates: got %v", got)
	}
}

func TestWeekEndingFriday(t *testing.T) {
	// The week of Monday 2026-11-02 ends Friday 2026-11-06, and its weekend
	// belongs to it.
	cases := map[string]string{
		"2026-11-02": "2026-11-06", // Monday
		"2026-11-03": "2026-11-06",
		"2026-11-04": "2026-11-06",
		"2026-11-05": "2026-11-06",
		"2026-11-06": "2026-11-06", // Friday
		"2026-11-07": "2026-11-06", // Saturday
		"2026-11-08": "2026-11-06", // Sunday
		"2026-02-01": "2026-01-30", // NSE Budget-day Sunday session
	}
	for in, want := range cases {
		d, _ := time.Parse("2006-01-02", in)
		if got := WeekEndingFriday(d).Format("2006-01-02"); got != want {
			t.Errorf("WeekEndingFriday(%s) = %s, want %s", in, got, want)
		}
	}
}
