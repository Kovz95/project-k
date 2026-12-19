package price

import (
	"encoding/json"
	"os"
	"testing"
)

// The one period rule (calendar.WeeklyBars / MonthlyBars) through this writer's wrappers: the weekly and monthly bars
// it stores from each case's days are the ones in calendar/testdata/period_bars.json, which viz's copy of the rule
// is held to as well (reit-viz/scripts/period-bars.test.ts).
func TestPeriodRuleIsTheFixture(t *testing.T) {
	raw, err := os.ReadFile("../../../../calendar/testdata/period_bars.json")
	if err != nil {
		t.Fatal(err)
	}
	type bar struct {
		Date                   string
		Open, High, Low, Close float64
		Volume                 int64
	}
	var f struct {
		Cases []struct {
			Name            string
			Days            []bar
			Weekly, Monthly []bar
		}
	}
	if err := json.Unmarshal(raw, &f); err != nil {
		t.Fatal(err)
	}
	if len(f.Cases) < 8 {
		t.Fatalf("%d cases in the fixture", len(f.Cases))
	}
	for _, c := range f.Cases {
		rows := make([]DailyRow, len(c.Days))
		for i, d := range c.Days {
			rows[i] = DailyRow{Date: d.Date, Open: d.Open, High: d.High, Low: d.Low, Close: d.Close, Volume: d.Volume}
		}
		weeks, months := resampleDailyToWeekly(rows), resampleDailyToMonthly(rows)
		if len(weeks) != len(c.Weekly) || len(months) != len(c.Monthly) {
			t.Fatalf("%s: %d weeks and %d months, want %d and %d", c.Name, len(weeks), len(months), len(c.Weekly), len(c.Monthly))
		}
		for i, w := range weeks {
			got := bar{w.WeekEnding.Format("2006-01-02"), w.Open, w.High, w.Low, w.Close, w.Volume}
			if got != c.Weekly[i] {
				t.Errorf("%s: week %d = %+v, want %+v", c.Name, i, got, c.Weekly[i])
			}
		}
		for i, m := range months {
			got := bar{m.MonthEnding.Format("2006-01-02"), m.Open, m.High, m.Low, m.Close, m.Volume}
			if got != c.Monthly[i] {
				t.Errorf("%s: month %d = %+v, want %+v", c.Name, i, got, c.Monthly[i])
			}
		}
	}
}
