package main

import (
	"time"

	_ "time/tzdata" // zone names work in the bare container

	"github.com/jackc/pgx/v5/pgtype"
)

// Day counts ("triggered today", activity per day, the "Today" filter) use the
// reader's calendar days. The boundaries are worked out here and sent to
// Postgres as plain moments, so its own zone never matters.

// dayZone is the zone a request counts days in; UTC when it names none or an unknown one.
func dayZone(name string) *time.Location {
	if name == "" || name == "Local" {
		return time.UTC
	}
	loc, err := time.LoadLocation(name)
	if err != nil {
		return time.UTC
	}
	return loc
}

// startOfDay is midnight of t's date in loc, `offset` days later (negative = earlier).
// Built from the date, not by adding 24 hours: a day is 23 or 25 hours long when clocks change.
func startOfDay(t time.Time, loc *time.Location, offset int) time.Time {
	y, m, d := t.In(loc).Date()
	return time.Date(y, m, d+offset, 0, 0, 0, 0, loc)
}

// dayStarts is the start of each of the last `days` days in loc, oldest first, ending with today.
func dayStarts(now time.Time, loc *time.Location, days int) []time.Time {
	out := make([]time.Time, days)
	for i := range out {
		out[i] = startOfDay(now, loc, i-days+1)
	}
	return out
}

// triggeredSince is the earliest last_triggered a "today" / "this_week" / … filter
// keeps. Not valid for "", "never" and unknown filters, which have no start.
func triggeredSince(filter string, now time.Time, loc *time.Location) pgtype.Timestamptz {
	y, m, _ := now.In(loc).Date()
	var since time.Time
	switch filter {
	case "today":
		since = startOfDay(now, loc, 0)
	case "this_week": // the last seven days and today
		since = startOfDay(now, loc, -7)
	case "this_month":
		since = time.Date(y, m, 1, 0, 0, 0, 0, loc)
	case "this_year":
		since = time.Date(y, time.January, 1, 0, 0, 0, 0, loc)
	default:
		return pgtype.Timestamptz{}
	}
	return pgtype.Timestamptz{Time: since, Valid: true}
}
