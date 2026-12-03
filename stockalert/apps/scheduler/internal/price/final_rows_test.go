package price

import (
	"testing"
	"time"

	"stockalert/calendar"
)

func TestFinalDailyRows(t *testing.T) {
	ny, err := time.LoadLocation("America/New_York")
	if err != nil {
		t.Fatal(err)
	}
	rows := []DailyRow{{Date: "2026-12-03"}, {Date: "2026-12-02"}, {Date: "garbage"}}
	dates := func(rs []DailyRow) (out []string) {
		for _, r := range rs {
			out = append(out, r.Date)
		}
		return out
	}
	cases := []struct {
		now  time.Time
		want []string
	}{
		// Mid-session and before close + 40: today's bar is an intraday snapshot.
		{time.Date(2026, 12, 3, 11, 0, 0, 0, ny), []string{"2026-12-02", "garbage"}},
		{time.Date(2026, 12, 3, 16, 39, 0, 0, ny), []string{"2026-12-02", "garbage"}},
		// The daily run at close + 40 keeps it.
		{time.Date(2026, 12, 3, 16, 40, 0, 0, ny), []string{"2026-12-03", "2026-12-02", "garbage"}},
	}
	for _, c := range cases {
		got := dates(finalDailyRows(calendar.ExchangeNYSE, rows, c.now))
		if len(got) != len(c.want) {
			t.Errorf("at %s: got %v, want %v", c.now.Format("15:04"), got, c.want)
			continue
		}
		for i := range got {
			if got[i] != c.want[i] {
				t.Errorf("at %s: got %v, want %v", c.now.Format("15:04"), got, c.want)
				break
			}
		}
	}
	// Half-day 2026-11-27: not final at the early close + 40.
	half := []DailyRow{{Date: "2026-11-27"}}
	if got := finalDailyRows(calendar.ExchangeNYSE, half, time.Date(2026, 11, 27, 13, 40, 0, 0, ny)); len(got) != 0 {
		t.Errorf("half-day 13:40: kept %v, want it dropped until 16:40", dates(got))
	}
}
