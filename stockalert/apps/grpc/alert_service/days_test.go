package main

import (
	"testing"
	"time"
)

func at(t *testing.T, s string) time.Time {
	t.Helper()
	v, err := time.Parse(time.RFC3339, s)
	if err != nil {
		t.Fatal(err)
	}
	return v
}

func TestDayZone(t *testing.T) {
	for name, want := range map[string]string{
		"": "UTC", "Nowhere/Land": "UTC", "Local": "UTC", "UTC": "UTC",
		"Europe/London": "Europe/London", "Asia/Tokyo": "Asia/Tokyo",
	} {
		if got := dayZone(name).String(); got != want {
			t.Errorf("dayZone(%q) = %s, want %s", name, got, want)
		}
	}
}

func TestTriggeredSince(t *testing.T) {
	cases := []struct{ filter, zone, now, want string }{
		{"today", "", "2026-12-10T21:45:00Z", "2026-12-10T00:00:00Z"},
		{"today", "Europe/London", "2026-12-10T21:45:00Z", "2026-12-10T00:00:00Z"},
		{"today", "America/New_York", "2026-12-10T21:45:00Z", "2026-12-10T05:00:00Z"},
		// Already the 11th in Tokyo, and still the 10th in New York after midnight UTC.
		{"today", "Asia/Tokyo", "2026-12-10T21:45:00Z", "2026-12-10T15:00:00Z"},
		{"today", "America/New_York", "2026-12-11T02:00:00Z", "2026-12-10T05:00:00Z"},
		// British Summer Time: London's day starts at 23:00 UTC the evening before.
		{"today", "Europe/London", "2027-07-01T12:00:00Z", "2027-06-30T23:00:00Z"},
		{"this_week", "Europe/London", "2026-12-10T21:45:00Z", "2026-12-03T00:00:00Z"},
		// The week back from 1 April 2027 crosses the clock change on 28 March.
		{"this_week", "Europe/London", "2027-04-01T12:00:00Z", "2027-03-25T00:00:00Z"},
		{"this_month", "Europe/London", "2027-07-31T23:30:00Z", "2027-07-31T23:00:00Z"}, // 1 August there
		{"this_month", "", "2027-07-31T23:30:00Z", "2027-07-01T00:00:00Z"},
		{"this_year", "America/New_York", "2027-01-01T03:00:00Z", "2026-01-01T05:00:00Z"},
	}
	for _, c := range cases {
		got := triggeredSince(c.filter, at(t, c.now), dayZone(c.zone))
		if !got.Valid || !got.Time.Equal(at(t, c.want)) {
			t.Errorf("triggeredSince(%s, %s, %q) = %v, want %s", c.filter, c.now, c.zone, got.Time.UTC(), c.want)
		}
	}
	for _, f := range []string{"", "never", "whenever"} {
		if triggeredSince(f, time.Now(), time.UTC).Valid {
			t.Errorf("triggeredSince(%q) should have no start", f)
		}
	}
}

func TestDayStarts(t *testing.T) {
	london := dayZone("Europe/London")
	days := dayStarts(at(t, "2027-03-30T12:00:00Z"), london, 7)
	if len(days) != 7 {
		t.Fatalf("got %d days, want 7", len(days))
	}
	for i, want := range []string{"2027-03-24", "2027-03-25", "2027-03-26", "2027-03-27", "2027-03-28", "2027-03-29", "2027-03-30"} {
		if got := days[i].Format("2006-01-02"); got != want {
			t.Errorf("day %d = %s, want %s", i, got, want)
		}
	}
	// Clocks go forward on the 28th, a 23-hour day.
	if h := days[5].Sub(days[4]).Hours(); h != 23 {
		t.Errorf("28 March is %v hours long in London, want 23", h)
	}
	if !days[5].Equal(at(t, "2027-03-28T23:00:00Z")) {
		t.Errorf("29 March starts at %v, want 23:00 UTC on the 28th", days[5].UTC())
	}
}
