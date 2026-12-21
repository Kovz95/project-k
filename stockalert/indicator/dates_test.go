package indicator

import (
	"testing"
	"time"

	periodrule "stockalert/calendar/periods"
)

// The day helpers are the time package's answers on every day from 1600 to 2400, and parseDay refuses what time.Parse
// refuses.
func TestDayHelpersAreTheTimePackages(t *testing.T) {
	from := time.Date(1600, 1, 1, 0, 0, 0, 0, time.UTC).Unix() / 86400
	to := time.Date(2400, 12, 31, 0, 0, 0, 0, time.UTC).Unix() / 86400
	for z := from; z <= to; z++ {
		tm := time.Unix(z*86400, 0).UTC()
		want := tm.Format("2006-01-02")
		s, ok := dayString(z)
		if !ok || s != want {
			t.Fatalf("day %d: %q, the time package %q", z, s, want)
		}
		if d, ok := parseDay(want); !ok || d != z {
			t.Fatalf("%s: day %d, want %d", want, d, z)
		}
		if w := periodrule.WeekEndingFriday(tm).Unix() / 86400; weekEndingFridayDay(z) != w {
			t.Fatalf("%s: week ending %d, the calendar's %d", want, weekEndingFridayDay(z), w)
		}
	}
	for _, bad := range []string{"", "2024-02-30", "2023-02-29", "2024-13-01", "2024-00-10", "2024-01-00", "2024/01/02", "2024-1-02", "20240102xx", "2024-01-0a", "2024-01-02T"} {
		_, err := time.Parse("2006-01-02", bad)
		if _, ok := parseDay(bad); ok || err == nil {
			t.Fatalf("%q: parseDay %v, time.Parse %v", bad, ok, err)
		}
	}
	if _, ok := dayString(-719529); ok {
		t.Fatal("a day before year 0 was written")
	}
}
