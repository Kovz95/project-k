package calendar

import (
	"testing"
	"time"
)

func TestBeforeHistoryStart(t *testing.T) {
	if got := HistoryStart.Format("2006-01-02"); got != HistoryStartDay {
		t.Fatalf("HistoryStart = %s, HistoryStartDay = %s: they must name the same day", got, HistoryStartDay)
	}
	cases := []struct {
		day  string
		want bool
	}{
		{"1990-06-01", true},
		{"2002-12-31", true},
		{"2003-01-01", false},
		{"2003-01-02", false},
		{"2026-12-17", false},
	}
	for _, c := range cases {
		d, _ := time.Parse("2006-01-02", c.day)
		if got := BeforeHistoryStart(d); got != c.want {
			t.Errorf("BeforeHistoryStart(%s) = %v, want %v", c.day, got, c.want)
		}
	}
}
