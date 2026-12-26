package price

import (
	"testing"
	"time"
)

func rec(newest string, closes map[string]float64) *recentDB {
	return &recentDB{closes: closes, newest: newest}
}

func TestTailMatches(t *testing.T) {
	stored := rec("2026-10-12", map[string]float64{
		"2026-10-07": 100, "2026-10-08": 101, "2026-10-09": 102, "2026-10-12": 103,
	})
	tail := []DailyRow{
		{Date: "2026-10-13", Close: 104},
		{Date: "2026-10-12", Close: 103.5}, // newest stored bar: skipped even if it moved
		{Date: "2026-10-09", Close: 102},
		{Date: "2026-10-08", Close: 101.00001},
		{Date: "2026-10-07", Close: 100},
	}
	if !tailMatches(tail, stored) {
		t.Fatal("matching overlap rejected")
	}

	split := []DailyRow{
		{Date: "2026-10-13", Close: 52},
		{Date: "2026-10-09", Close: 51}, // 2:1 split back-adjusted history
		{Date: "2026-10-08", Close: 50.5},
	}
	if tailMatches(split, stored) {
		t.Fatal("back-adjusted history accepted")
	}

	oneBar := []DailyRow{{Date: "2026-10-13", Close: 104}, {Date: "2026-10-09", Close: 102}}
	if tailMatches(oneBar, stored) {
		t.Fatal("accepted with fewer than dailyMinOverlapBars compared")
	}

	gap := []DailyRow{{Date: "2026-11-20", Close: 110}, {Date: "2026-11-19", Close: 109}}
	if tailMatches(gap, stored) {
		t.Fatal("accepted a tail with no overlap")
	}

	if tailMatches(tail, nil) || tailMatches(nil, stored) {
		t.Fatal("accepted with nothing to compare")
	}
}

func TestResampleStarts(t *testing.T) {
	fri := time.Date(2026, 10, 16, 21, 0, 0, 0, time.UTC) // Friday
	if got := weekResampleStart(fri).Format("2006-01-02 Mon"); got != "2026-09-14 Mon" {
		t.Errorf("weekResampleStart(Fri) = %s", got)
	}
	sun := time.Date(2026, 10, 18, 1, 0, 0, 0, time.UTC) // Sunday belongs to the Mon 10-12 week
	if got := weekResampleStart(sun).Format("2006-01-02 Mon"); got != "2026-09-14 Mon" {
		t.Errorf("weekResampleStart(Sun) = %s", got)
	}
	if got := monthResampleStart(time.Date(2026, 10, 30, 0, 0, 0, 0, time.UTC)).Format("2006-01-02"); got != "2026-08-01" {
		t.Errorf("monthResampleStart = %s", got)
	}
	if got := monthResampleStart(time.Date(2026, 1, 30, 0, 0, 0, 0, time.UTC)).Format("2006-01-02"); got != "2025-11-01" {
		t.Errorf("monthResampleStart(Jan) = %s", got)
	}
}

// The last five weekly bars rebuilt from stored dailies since weekResampleStart
// must equal the same weeks resampled from a full history.
func TestWeeklyWindowMatchesFullResample(t *testing.T) {
	var all []DailyRow
	d := time.Date(2026, 6, 1, 0, 0, 0, 0, time.UTC)
	for i := 0; d.Before(time.Date(2026, 10, 17, 0, 0, 0, 0, time.UTC)); d = d.AddDate(0, 0, 1) {
		if d.Weekday() == time.Saturday || d.Weekday() == time.Sunday {
			continue
		}
		i++
		c := 100 + float64(i%13) - float64(i%7)
		all = append(all, DailyRow{Date: d.Format("2006-01-02"), Open: c - 1, High: c + 2, Low: c - 2, Close: c, Volume: int64(1000 + i)})
	}
	start := weekResampleStart(time.Date(2026, 10, 16, 21, 0, 0, 0, time.UTC))
	var window []DailyRow
	for _, r := range all {
		if r.Date >= start.Format("2006-01-02") {
			window = append(window, r)
		}
	}
	full := map[string]weeklyBar{}
	for _, w := range resampleDailyToWeekly(all) {
		full[w.WeekEnding.Format("2006-01-02")] = w
	}
	got := resampleDailyToWeekly(window)
	if len(got) != 5 {
		t.Fatalf("window weeks = %d, want 5", len(got))
	}
	for _, w := range got {
		if f := full[w.WeekEnding.Format("2006-01-02")]; f != w {
			t.Errorf("week %s: window %+v != full %+v", w.WeekEnding.Format("2006-01-02"), w, f)
		}
	}
}
