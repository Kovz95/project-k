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

func TestSliceSeriesAtOrBefore(t *testing.T) {
	series := &scanSeries{
		data: &indicator.OHLCV{
			Open:   []float64{1, 2, 3},
			High:   []float64{1, 2, 3},
			Low:    []float64{1, 2, 3},
			Close:  []float64{1, 2, 3},
			Volume: []float64{1, 1, 1},
			Dates:  []string{"2024-01-01", "2024-01-02", "2024-01-03"},
		},
		times: []time.Time{
			mustDate("2024-01-01"),
			mustDate("2024-01-02"),
			mustDate("2024-01-03"),
		},
	}

	sliced, ok := sliceSeriesAtOrBefore(series, mustDate("2024-01-02"))
	if !ok {
		t.Fatal("expected slice")
	}
	if got := sliced.Len(); got != 2 {
		t.Fatalf("slice len=%d, want 2", got)
	}

	if _, ok := sliceSeriesAtOrBefore(series, mustDate("2023-12-31")); ok {
		t.Fatal("expected no slice before first timestamp")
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

	matches := scanOneTickerMixedSeries(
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

	if len(matches) != 1 {
		t.Fatalf("matches len=%d, want 1", len(matches))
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
