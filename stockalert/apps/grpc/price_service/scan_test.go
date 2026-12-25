package main

import (
	"testing"
	"time"

	alertpkg "stockalert/alert"
	pricev1 "stockalert/gen/go/price/v1"
	"stockalert/indicator"
)

func TestHasMixedTimeframeScan(t *testing.T) {
	t.Run("false for nil params", func(t *testing.T) {
		if hasMixedTimeframeScan(nil) {
			t.Fatal("expected false for nil request")
		}
	})

	t.Run("false for empty groups", func(t *testing.T) {
		req := &pricev1.RunScanRequest{
			MixedTimeframeParams: &pricev1.MixedTimeframeScanParams{},
		}
		if hasMixedTimeframeScan(req) {
			t.Fatal("expected false for empty group list")
		}
	})

	t.Run("true for populated groups", func(t *testing.T) {
		req := &pricev1.RunScanRequest{
			MixedTimeframeParams: &pricev1.MixedTimeframeScanParams{
				TimeframeGroups: []*pricev1.ScanTimeframeGroup{{Timeframe: "1d"}},
			},
		}
		if !hasMixedTimeframeScan(req) {
			t.Fatal("expected true for populated group list")
		}
	})
}

func datedSeries(dates []string, closes []float64) *scanSeries {
	n := len(closes)
	return &scanSeries{data: &indicator.OHLCV{
		Open:   append([]float64(nil), closes...),
		High:   append([]float64(nil), closes...),
		Low:    append([]float64(nil), closes...),
		Close:  append([]float64(nil), closes...),
		Volume: repeatedSeries(1, n),
		Dates:  append([]string(nil), dates...),
	}}
}

func TestSliceVisible(t *testing.T) {
	daily := datedSeries([]string{"2024-01-01", "2024-01-02", "2024-01-03"}, []float64{1, 2, 3})
	anchor := datedSeries([]string{"2023-12-31", "2024-01-02"}, []float64{0, 0})
	visible := secondaryVisibleCounts("anchor", anchor, map[string]*scanSeries{"anchor": anchor, "daily": daily})

	if _, ok := sliceVisible(daily, visible["daily"], 0); ok {
		t.Fatal("expected no slice before the first secondary bar")
	}
	sliced, ok := sliceVisible(daily, visible["daily"], 1)
	if !ok {
		t.Fatal("expected slice")
	}
	if got := sliced.Len(); got != 2 {
		t.Fatalf("slice len=%d, want 2", got)
	}
}

// An hourly anchor must not see the daily bar of its own session; a daily
// anchor sees that day's whole hourly session (docs/MTF_PULLBACK_PLAN.md P2).
func TestSliceVisibleIntradayVsDaily(t *testing.T) {
	daily := datedSeries([]string{"2024-01-02", "2024-01-03"}, []float64{1, 2})
	hourly := datedSeries(
		[]string{"2024-01-03T14:30:00Z", "2024-01-03T20:30:00Z", "2024-01-04T14:30:00Z"},
		[]float64{10, 11, 12},
	)

	byHour := secondaryVisibleCounts("hourly", hourly, map[string]*scanSeries{"daily": daily})
	for barIdx, want := range []int{1, 1, 2} {
		got, _ := sliceVisible(daily, byHour["daily"], barIdx)
		if got.Len() != want {
			t.Errorf("hourly bar %d sees %d daily bars, want %d", barIdx, got.Len(), want)
		}
	}

	byDay := secondaryVisibleCounts("daily", daily, map[string]*scanSeries{"hourly": hourly})
	if _, ok := sliceVisible(hourly, byDay["hourly"], 0); ok {
		t.Error("daily 2024-01-02 predates every hourly bar; want the bar skipped")
	}
	if got, _ := sliceVisible(hourly, byDay["hourly"], 1); got.Len() != 2 {
		t.Errorf("daily 2024-01-03 sees %d hourly bars, want 2 (its whole session)", got.Len())
	}
}

func TestScanOneTickerMixedSeriesAlignsSecondaryTimeframes(t *testing.T) {
	registry := indicator.NewDefaultRegistry()
	eval := alertpkg.NewEvaluator(registry)

	anchorSeries := &scanSeries{
		data: &indicator.OHLCV{
			Open:   repeatedSeries(12, 60),
			High:   repeatedSeries(12, 60),
			Low:    repeatedSeries(12, 60),
			Close:  repeatedSeries(12, 60),
			Volume: repeatedSeries(1, 60),
			Dates:  append(repeatedDates("2024-01-01", 58), "2024-01-03", "2024-01-06"),
		},
		times: append(repeatedTimes(mustDate("2024-01-01"), 58), mustDate("2024-01-03"), mustDate("2024-01-06")),
	}

	weeklyCloses := append(repeatedSeries(30, 58), 30, 5)
	weeklyDates := append(repeatedDates("2023-11-01", 58), "2024-01-02", "2024-01-05")
	weeklyTimes := append(repeatedTimes(mustDate("2023-11-01"), 58), mustDate("2024-01-02"), mustDate("2024-01-05"))
	weeklySeries := &scanSeries{
		data: &indicator.OHLCV{
			Open:   weeklyCloses,
			High:   weeklyCloses,
			Low:    weeklyCloses,
			Close:  weeklyCloses,
			Volume: repeatedSeries(1, 60),
			Dates:  weeklyDates,
		},
		times: weeklyTimes,
	}

	params := &alertpkg.MixedTimeframeParams{
		TimeframeGroups: []alertpkg.TimeframeGroup{
			{
				Timeframe:        "1d",
				CombinationLogic: "AND",
				Conditions:       []string{"Close[-1] > 10"},
			},
			{
				Timeframe:        "1wk",
				CombinationLogic: "AND",
				Conditions:       []string{"Close[-1] > 20"},
			},
		},
		InterGroupLogic: "AND",
	}

	matches, problem := scanOneTickerMixedSeries(
		eval,
		"AAPL",
		metaRow{name: "Apple"},
		"daily",
		anchorSeries,
		map[string]*scanSeries{
			"daily":  anchorSeries,
			"weekly": weeklySeries,
		},
		params,
		2,
	)

	if len(matches) != 1 || problem != "" {
		t.Fatalf("matches len=%d, want 1; problem %q", len(matches), problem)
	}
	if got := matches[0].MatchDate; got != "2024-01-03" {
		t.Fatalf("match date=%q, want 2024-01-03", got)
	}
}

func mustDate(raw string) time.Time {
	parsed, err := time.Parse("2006-01-02", raw)
	if err != nil {
		panic(err)
	}
	return parsed.UTC()
}

func repeatedSeries(value float64, count int) []float64 {
	out := make([]float64, count)
	for i := range out {
		out[i] = value
	}
	return out
}

func repeatedDates(value string, count int) []string {
	out := make([]string, count)
	for i := range out {
		out[i] = value
	}
	return out
}

func repeatedTimes(value time.Time, count int) []time.Time {
	out := make([]time.Time, count)
	for i := range out {
		out[i] = value
	}
	return out
}
