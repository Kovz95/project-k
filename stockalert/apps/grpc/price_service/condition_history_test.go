package main

import (
	"context"
	"math"
	"testing"
	"time"

	alertpkg "stockalert/alert"
	pricev1 "stockalert/gen/go/price/v1"
	"stockalert/indicator"
)

// weekdays returns n consecutive Monday-to-Friday dates from start.
func weekdays(start string, n int) []string {
	d, _ := time.Parse("2006-01-02", start)
	var out []string
	for len(out) < n {
		if wd := d.Weekday(); wd != time.Saturday && wd != time.Sunday {
			out = append(out, d.Format("2006-01-02"))
		}
		d = d.AddDate(0, 0, 1)
	}
	return out
}

func series(dates []string, closes []float64) *indicator.OHLCV { return datedSeries(dates, closes).data }

func near(a, b float64) bool { return math.Abs(a-b) < 1e-9 }

func dailyTest(closes []float64, conditions ...string) *conditionTest {
	d := series(weekdays("2022-01-03", len(closes)), closes)
	return &conditionTest{ticker: "T", anchor: "daily", logic: "AND", conditions: conditions, series: map[string]*indicator.OHLCV{"daily": d}}
}

func TestConditionHistoryCountsTurnsNotDays(t *testing.T) {
	// 100 throughout, above 105 on bars 100-102 and again on bars 150-159.
	closes := repeatedSeries(100, 300)
	for i := 100; i <= 102; i++ {
		closes[i] = 110
	}
	for i := 150; i < 160; i++ {
		closes[i] = 120
	}
	ct := dailyTest(closes, "Close[-1] > 105")
	h, problem := ct.run(context.Background())
	if problem != "" {
		t.Fatal(problem)
	}
	dates := ct.series["daily"].Dates
	if len(h.Fires) != 2 || h.Fires[0].Bar != dates[100] || h.Fires[1].Bar != dates[150] {
		t.Fatalf("fires = %v, want the first bar of each stretch", h.Fires)
	}
	if h.BarsTrue != 13 || h.TrueNow || h.BarsTested != int32(300-scanMinBars+1) || h.From != dates[scanMinBars-1] || h.To != dates[299] {
		t.Fatalf("true %d, now %v, tested %d, %s to %s", h.BarsTrue, h.TrueNow, h.BarsTested, h.From, h.To)
	}
	// 110 -> 100 and 120 -> 120 five days on, then 100 ten days on.
	if got := h.Fires[0].Returns[0]; !near(got, (100.0/110-1)*100) {
		t.Errorf("first fire, 5 days: %v", got)
	}
	if got := h.Fires[1].Returns; !near(got[0], 0) || !near(got[1], (100.0/120-1)*100) {
		t.Errorf("second fire: %v", got)
	}
	five := h.Horizons[0]
	if five.Days != 5 || five.N != 2 || !near(five.Mean, (100.0/110-1)*100/2) || five.Up != 0 {
		t.Errorf("5 days: %v", five)
	}
	// Every day from the first bar tested that has a close five days on.
	if five.AllN != int32(300-(scanMinBars-1)-5) {
		t.Errorf("ordinary days = %d", five.AllN)
	}
}

func TestConditionHistoryHasNoReturnYet(t *testing.T) {
	closes := repeatedSeries(100, 200)
	for i := 193; i < 200; i++ {
		closes[i] = 110
	}
	h, problem := dailyTest(closes, "Close[-1] > 105").run(context.Background())
	if problem != "" || len(h.Fires) != 1 || !h.TrueNow {
		t.Fatalf("%q %v", problem, h)
	}
	r := h.Fires[0].Returns
	if math.IsNaN(r[0]) || !math.IsNaN(r[1]) || !math.IsNaN(r[3]) {
		t.Fatalf("returns = %v: 5 days have passed, 10 haven't", r)
	}
	if h.Horizons[1].N != 0 || !math.IsNaN(h.Horizons[1].Mean) {
		t.Fatalf("10 days: %v", h.Horizons[1])
	}
}

// A 120-day average has no value for the first 119 bars. The bar it gets one
// isn't a signal, however far above it the price already is.
func TestConditionHistoryIgnoresTheBarAnAverageStarts(t *testing.T) {
	closes := make([]float64, 250)
	for i := range closes {
		closes[i] = 100 + float64(i)
	}
	h, problem := dailyTest(closes, "Close[-1] > sma(120)[-1]").run(context.Background())
	if problem != "" || len(h.Fires) != 0 || !h.TrueNow {
		t.Fatalf("%q, %d fires, true now %v", problem, len(h.Fires), h.TrueNow)
	}
}

// Each bar is judged only on bars up to it: adding later ones changes nothing before them.
func TestConditionHistoryNeverLooksAhead(t *testing.T) {
	closes := make([]float64, 400)
	for i := range closes {
		closes[i] = 100 + 12*math.Sin(float64(i)/9) + 5*math.Sin(float64(i)/2.3)
	}
	short, p1 := dailyTest(closes[:300], "rsi(14)[-1] < 35", "Close[-1] < sma(50)[-1]").run(context.Background())
	long, p2 := dailyTest(closes, "rsi(14)[-1] < 35", "Close[-1] < sma(50)[-1]").run(context.Background())
	if p1 != "" || p2 != "" || len(short.Fires) < 3 || len(long.Fires) < len(short.Fires) {
		t.Fatalf("%q %q: %d and %d fires", p1, p2, len(short.Fires), len(long.Fires))
	}
	for i, f := range short.Fires {
		if long.Fires[i].Bar != f.Bar {
			t.Fatalf("fire %d: %s with 300 bars, %s with 400", i, f.Bar, long.Fires[i].Bar)
		}
	}
}

func TestConditionHistorySaysWhyThereIsNone(t *testing.T) {
	if _, p := dailyTest(repeatedSeries(100, 30), "Close[-1] > 1").run(context.Background()); p == "" {
		t.Error("30 bars: want a reason")
	}
	if _, p := dailyTest(repeatedSeries(100, 200), "no_such_indicator(5)[-1] > 1").run(context.Background()); p == "" {
		t.Error("an unknown indicator: want a reason, not an empty record")
	}
}

// A daily group and a weekly one: the weekly bar counts from the Friday it ends.
func TestConditionHistoryMixedTimeframes(t *testing.T) {
	dates := weekdays("2021-01-04", 500)
	closes := repeatedSeries(100, 500)
	for i := 400; i < 500; i++ {
		closes[i] = 110
	}
	var wd []string
	var wc []float64
	for i := 4; i < 500; i += 5 {
		wd, wc = append(wd, dates[i]), append(wc, closes[i])
	}
	ct := &conditionTest{
		ticker: "T", anchor: "daily",
		mixed: &alertpkg.MixedTimeframeParams{InterGroupLogic: "AND", TimeframeGroups: []alertpkg.TimeframeGroup{
			{Timeframe: "1d", Conditions: []string{"Close[-1] > 105"}},
			{Timeframe: "1wk", Conditions: []string{"Close[-1] > 105"}},
		}},
		series: map[string]*indicator.OHLCV{"daily": series(dates, closes), "weekly": series(wd, wc)},
	}
	h, problem := ct.run(context.Background())
	if problem != "" || len(h.Fires) != 1 || h.Fires[0].Bar != dates[404] {
		t.Fatalf("%q %v, want one fire on %s", problem, h.GetFires(), dates[404])
	}
}

func TestEntryCloses(t *testing.T) {
	daily := []string{"2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10"}
	// A week stamped on a Friday with no session starts from its last one.
	if got := entryCloses("weekly", []string{"2026-12-04", "2026-12-11"}, daily); got[0] != -1 || got[1] != 3 {
		t.Errorf("weekly: %v", got)
	}
	// An hourly bar starts from the close of its own session; one without a close yet has none.
	if got := entryCloses("hourly", []string{"2026-12-08T15:30:00Z", "2026-12-11T15:30:00Z"}, daily); got[0] != 1 || got[1] != -1 {
		t.Errorf("hourly: %v", got)
	}
}

func TestScanTally(t *testing.T) {
	var tally scanTally
	tally.add("A", scanStatus{lastBar: "2026-12-10"}, true)
	tally.add("B", scanStatus{lastBar: "2026-12-09"}, false)
	tally.add("C", seriesStatus(nil), false)
	tally.add("D", seriesStatus(series(weekdays("2026-01-05", 12), repeatedSeries(1, 12))), false)
	tally.add("E", scanStatus{lastBar: "2026-12-10", problem: "condition 2: unknown"}, true)
	if tally.checked != 3 || tally.latestBar != "2026-12-10" || len(tally.unchecked) != 2 {
		t.Fatalf("%+v", tally)
	}
	want := []*pricev1.ScanUnchecked{{Ticker: "C", Reason: "no price data"}, {Ticker: "D", Reason: "only 12 bars"}}
	for i, u := range tally.unchecked {
		if u.Ticker != want[i].Ticker || u.Reason != want[i].Reason {
			t.Errorf("unchecked[%d] = %v", i, u)
		}
	}
}
