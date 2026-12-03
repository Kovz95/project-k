package schedule

import (
	"testing"
	"time"

	"stockalert/calendar"
)

func TestArithmeticHourlyRunTime(t *testing.T) {
	ny, err := time.LoadLocation("America/New_York")
	if err != nil {
		t.Fatal(err)
	}
	at := func(s string) time.Time {
		v, err := time.ParseInLocation("2006-01-02 15:04", s, ny)
		if err != nil {
			t.Fatal(err)
		}
		return v
	}
	cases := []struct{ now, want string }{
		{"2026-12-03 09:32", "2026-12-03 10:40"}, // first candle, 9:30–10:30
		{"2026-12-03 14:45", "2026-12-03 15:40"},
		{"2026-12-03 15:47", "2026-12-03 16:10"}, // last candle closes at 16:00
	}
	for _, c := range cases {
		if got := arithmeticHourlyRunTime(at(c.now), calendar.ExchangeNYSE); !got.Equal(at(c.want)) {
			t.Errorf("at %s ET: run at %s ET, want %s", c.now, got.In(ny).Format("15:04"), c.want)
		}
	}
}
