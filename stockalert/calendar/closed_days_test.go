package calendar

import (
	"testing"
	"time"
)

func TestClosedDayBar(t *testing.T) {
	day := func(s string) time.Time {
		d, err := time.Parse("2006-01-02", s)
		if err != nil {
			t.Fatal(err)
		}
		return d
	}
	if !ClosedDayBar(ExchangeASX, day("2025-04-25")) {
		t.Error("ASX 2025-04-25 (Anzac Day) is a closed day FMP holds a bar for")
	}
	for _, c := range []struct{ exchange, date string }{
		{ExchangeASX, "2025-04-24"}, // the session before it
		{ExchangeASX, "2025-04-28"}, // the session after it
		{ExchangeASX, "2024-04-25"}, // Anzac Day 2024: the report found no bar for it
		{"NYSE", "2025-04-25"},      // a session everywhere else
		{"", "2025-04-25"},
	} {
		if ClosedDayBar(c.exchange, day(c.date)) {
			t.Errorf("ClosedDayBar(%q, %s) = true, want false", c.exchange, c.date)
		}
	}
}
