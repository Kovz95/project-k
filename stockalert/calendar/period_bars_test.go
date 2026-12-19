package calendar

import (
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"testing"
	"time"
)

// testdata/period_bars.json holds the weekly and monthly bars the rule builds from each case's days. viz's copy of
// the rule (reit-viz/shared/periodBars.ts) is tested against the same file (reit-viz/scripts/period-bars.test.ts),
// and so are the three writers' wrappers. After changing the rule on purpose, write it again:
//
//	UPDATE_PERIOD_BARS=1 go test ./calendar -run TestPeriodBarsFixture
const periodFixture = "testdata/period_bars.json"

type fixtureBar struct {
	Date   string  `json:"date"`
	Open   float64 `json:"open"`
	High   float64 `json:"high"`
	Low    float64 `json:"low"`
	Close  float64 `json:"close"`
	Volume int64   `json:"volume"`
}

type fixtureCase struct {
	Name    string       `json:"name"`
	Days    []fixtureBar `json:"days"`
	Weekly  []fixtureBar `json:"weekly"`
	Monthly []fixtureBar `json:"monthly"`
}

type periodFixtureFile struct {
	Note  string        `json:"note"`
	Cases []fixtureCase `json:"cases"`
}

func day(date string, o, h, l, c float64, v int64) DayBar {
	return DayBar{Date: date, Open: o, High: h, Low: l, Close: c, Volume: v}
}

// weekdays from `from` (inclusive), skipping Saturdays and Sundays, with prices that move.
func weekdays(from string, n int, base float64) []DayBar {
	d, _ := time.Parse("2006-01-02", from)
	var out []DayBar
	for i := 0; len(out) < n; i++ {
		t := d.AddDate(0, 0, i)
		if t.Weekday() == time.Saturday || t.Weekday() == time.Sunday {
			continue
		}
		k := float64(len(out))
		c := base + k*0.25 - float64(len(out)%3)*0.4
		out = append(out, day(t.Format("2006-01-02"), c-0.1, c+0.6+float64(len(out)%4)*0.1, c-0.7, c, int64(1000+len(out)*37)))
	}
	return out
}

// seeded is a long history with gaps, weekend sessions and the odd 0 low, from a fixed seed.
func seeded() []DayBar {
	seed := uint32(20261219)
	rnd := func() float64 {
		seed = seed*1664525 + 1013904223
		return float64(seed>>8) / float64(1<<24)
	}
	d, _ := time.Parse("2006-01-02", "2024-12-20")
	var out []DayBar
	price := 40.0
	for i := 0; i < 420; i++ {
		t := d.AddDate(0, 0, i)
		weekend := t.Weekday() == time.Saturday || t.Weekday() == time.Sunday
		if (weekend && rnd() > 0.06) || (!weekend && rnd() < 0.04) {
			continue // most weekends and a few weekdays have no session
		}
		price *= 1 + (rnd()-0.5)*0.04
		o := price * (1 + (rnd()-0.5)*0.01)
		h := max(o, price) * (1 + rnd()*0.01)
		l := min(o, price) * (1 - rnd()*0.01)
		if rnd() < 0.03 {
			l = 0
		}
		out = append(out, day(t.Format("2006-01-02"), round4(o), round4(h), round4(l), round4(price), int64(rnd()*1e6)))
	}
	return out
}

func round4(x float64) float64 { return float64(int64(x*1e4+0.5)) / 1e4 }

func periodCases() []fixtureCase {
	shuffled := weekdays("2026-06-01", 12, 20)
	for i, j := 0, len(shuffled)-1; i < j; i, j = i+2, j-2 {
		shuffled[i], shuffled[j] = shuffled[j], shuffled[i]
	}
	cases := []struct {
		name string
		days []DayBar
	}{
		{"three plain weeks across a month end", weekdays("2026-11-16", 15, 100)},
		{"Good Friday: a Monday-to-Thursday week is stamped with its Friday", func() []DayBar {
			d := weekdays("2026-03-23", 13, 50)
			var out []DayBar
			for _, b := range d {
				if b.Date != "2026-04-03" {
					out = append(out, b)
				}
			}
			return out
		}()},
		{"India: Budget Saturday 2025-02-01 and Muhurat Sunday 2026-11-08 join the weeks they end", append(append(
			weekdays("2025-01-27", 5, 30), day("2025-02-01", 31, 32, 30.5, 31.5, 400)),
			append(weekdays("2025-02-03", 5, 31), append(weekdays("2026-11-02", 5, 40), day("2026-11-08", 41, 41.5, 40.8, 41.2, 90))...)...)},
		{"crypto: every day, Monday-to-Sunday weeks", func() []DayBar {
			d, _ := time.Parse("2006-01-02", "2026-11-23")
			var out []DayBar
			for i := 0; i < 16; i++ {
				c := 90000 + float64(i*350)
				out = append(out, day(d.AddDate(0, 0, i).Format("2006-01-02"), c-100, c+800, c-900, c, int64(5e6+i)))
			}
			return out
		}()},
		{"a 0 low is a missing low, first, inside or last", []DayBar{
			day("2026-12-07", 10, 11, 0, 10.5, 1), day("2026-12-08", 10.5, 11, 9.5, 10, 1), day("2026-12-09", 10, 10.4, 9.8, 10.2, 1),
			day("2026-12-14", 10, 11, 9.6, 10.5, 1), day("2026-12-15", 10.5, 11, 0, 10, 1), day("2026-12-16", 10, 10.4, 9.9, 10.2, 1),
			day("2026-12-21", 10, 11, 9.7, 10.5, 1), day("2026-12-22", 10.5, 11, 9.4, 10, 1), day("2026-12-23", 10, 10.4, 0, 10.2, 1),
			day("2026-12-28", 10, 11, 0, 10.5, 1), day("2026-12-29", 10.5, 11, 0, 10, 1),
		}},
		{"days in any order; a date that doesn't parse is left out", append(shuffled, day("2026-06-3x", 1, 1, 1, 1, 1))},
		{"one day alone", []DayBar{day("2026-07-15", 5, 6, 4, 5.5, 77)}},
		{"a day without an open, high or low (0, as a NULL reads) at a period's start, inside and alone", []DayBar{
			day("2026-08-03", 0, 0, 0, 10, 5), day("2026-08-04", 10.2, 10.8, 9.9, 10.5, 6), day("2026-08-05", 10.5, 11, 10.1, 10.7, 7),
			day("2026-08-10", 10.7, 11.2, 10.4, 11, 8), day("2026-08-11", 0, 0, 0, 11.1, 0), day("2026-08-12", 11.1, 11.5, 10.9, 11.4, 9),
			day("2026-08-17", 0, 0, 0, 11.6, 0),
		}},
		{"a seeded history: gaps, weekend sessions, 0 lows", seeded()},
	}
	out := make([]fixtureCase, 0, len(cases))
	for _, c := range cases {
		fc := fixtureCase{Name: c.name}
		for _, b := range c.days {
			fc.Days = append(fc.Days, fixtureBar{b.Date, b.Open, b.High, b.Low, b.Close, b.Volume})
		}
		fc.Weekly = toFixture(WeeklyBars(c.days))
		fc.Monthly = toFixture(MonthlyBars(c.days))
		out = append(out, fc)
	}
	return out
}

func toFixture(ps []PeriodBar) []fixtureBar {
	out := make([]fixtureBar, 0, len(ps))
	for _, p := range ps {
		out = append(out, fixtureBar{p.End.Format("2006-01-02"), p.Open, p.High, p.Low, p.Close, p.Volume})
	}
	return out
}

func TestPeriodBarsFixture(t *testing.T) {
	got := periodFixtureFile{
		Note:  "Written by stockalert/calendar TestPeriodBarsFixture (UPDATE_PERIOD_BARS=1) from calendar.WeeklyBars / MonthlyBars; read by reit-viz/scripts/period-bars.test.ts. Bar dates: a week's Friday, a month's last daily bar.",
		Cases: periodCases(),
	}
	if os.Getenv("UPDATE_PERIOD_BARS") == "1" {
		b, err := json.MarshalIndent(got, "", " ")
		if err != nil {
			t.Fatal(err)
		}
		if err := os.MkdirAll(filepath.Dir(periodFixture), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(periodFixture, append(b, '\n'), 0o644); err != nil {
			t.Fatal(err)
		}
		return
	}
	raw, err := os.ReadFile(periodFixture)
	if err != nil {
		t.Fatalf("%v (write it with UPDATE_PERIOD_BARS=1)", err)
	}
	var want periodFixtureFile
	if err := json.Unmarshal(raw, &want); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(got.Cases, want.Cases) {
		for i := range got.Cases {
			if i >= len(want.Cases) || !reflect.DeepEqual(got.Cases[i], want.Cases[i]) {
				t.Errorf("case %d (%s) differs from %s: the rule changed (UPDATE_PERIOD_BARS=1 if on purpose)", i, got.Cases[i].Name, periodFixture)
			}
		}
		if len(got.Cases) != len(want.Cases) {
			t.Errorf("%d cases, the fixture has %d", len(got.Cases), len(want.Cases))
		}
	}
}

func TestPeriodBarsRule(t *testing.T) {
	// Good Friday: Monday to Thursday, stamped with the Friday.
	w := WeeklyBars([]DayBar{day("2026-03-30", 1, 2, 0.5, 1.5, 1), day("2026-04-02", 1.5, 3, 1, 2, 2)})
	if len(w) != 1 || w[0].End.Format("2006-01-02") != "2026-04-03" || w[0].High != 3 || w[0].Low != 0.5 || w[0].Volume != 3 {
		t.Fatalf("Good Friday week: %+v", w)
	}
	// A Sunday session ends the week before it: Muhurat 2026-11-08 joins the week of Friday 2026-11-06.
	w = WeeklyBars([]DayBar{day("2026-11-06", 1, 1, 1, 1, 1), day("2026-11-08", 2, 2, 2, 2, 1), day("2026-11-09", 3, 3, 3, 3, 1)})
	if len(w) != 2 || w[0].Close != 2 || w[1].Open != 3 {
		t.Fatalf("Sunday session: %+v", w)
	}
	// The lowest low above 0, wherever the 0 is; 0 when there is no other.
	for _, lows := range [][]float64{{0, 5, 4}, {5, 0, 4}, {5, 4, 0}} {
		var d []DayBar
		for i, l := range lows {
			d = append(d, day("2026-12-0"+string(rune('7'+i)), 6, 7, l, 6, 1))
		}
		if p := WeeklyBars(d); p[0].Low != 4 {
			t.Errorf("lows %v: week low %v, want 4", lows, p[0].Low)
		}
	}
	if p := MonthlyBars([]DayBar{day("2026-12-07", 6, 7, 0, 6, 1)}); p[0].Low != 0 {
		t.Errorf("a lone 0 low: %v", p[0].Low)
	}
	// The first open above 0: a period whose first day lacks one opens at the next day's.
	if p := WeeklyBars([]DayBar{day("2026-12-07", 0, 7, 5, 6, 1), day("2026-12-08", 6.5, 7, 5, 6, 1)}); p[0].Open != 6.5 {
		t.Errorf("a missing first open: %v", p[0].Open)
	}
	if p := WeeklyBars([]DayBar{day("2026-12-07", 0, 7, 5, 6, 1)}); p[0].Open != 0 {
		t.Errorf("no open at all: %v", p[0].Open)
	}
	// Months are stamped with their last daily bar, oldest first.
	m := MonthlyBars([]DayBar{day("2026-02-02", 1, 1, 1, 1, 1), day("2026-01-30", 1, 1, 1, 1, 1), day("2026-01-05", 1, 1, 1, 1, 1)})
	if len(m) != 2 || m[0].End.Format("2006-01-02") != "2026-01-30" || m[1].End.Format("2006-01-02") != "2026-02-02" {
		t.Fatalf("months: %+v", m)
	}
}
