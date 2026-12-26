package alert

import (
	"context"
	"testing"

	"github.com/jackc/pgx/v5/pgtype"

	"stockalert/indicator"
)

func checkTST(t *testing.T, a *Checker, alertTF, runTF string, series map[string]*indicator.OHLCV, conds string, mixed []byte) CheckResult {
	t.Helper()
	for tf, d := range series {
		a.cache.Set("TST", tf, d)
	}
	al := singleAlert(alertTF, conds, false)
	al.MixedTimeframeParams = mixed
	al.Ticker = pgtype.Text{String: "TST", Valid: true}
	res := a.checkSingleAlert(context.Background(), &al, runTF)
	if res.Error != nil {
		t.Fatalf("unexpected error %v", res.Error)
	}
	return res
}

// A weekly→daily alert's readings carry the cross-timeframe operand's value as
// the daily bar saw it, in condition order, with literal sides flagged.
func TestCheckSingleAlert_ReadingsCrossTimeframe(t *testing.T) {
	ch := NewChecker(nil, indicator.NewDefaultRegistry())
	res := checkTST(t, ch, "1d", "daily", map[string]*indicator.OHLCV{
		"daily":  ohlcvWithDates([]string{thu2, fri2}, []float64{190, 185}),
		"weekly": ohlcvWithDates([]string{fri1, fri2}, []float64{150, 160}),
	}, `["Close[-1] > Close_weekly[-1]", "Close[-1] < 200"]`, nil)

	if !res.Triggered {
		t.Fatal("expected the alert to trigger")
	}
	if len(res.Readings) != 2 {
		t.Fatalf("readings = %+v, want 2", res.Readings)
	}
	r0, r1 := res.Readings[0], res.Readings[1]
	if r0.Condition != "Close[-1] > Close_weekly[-1]" || r0.Timeframe != "" || !r0.Met ||
		len(r0.Values) != 1 || r0.Values[0].Left != 185 || r0.Values[0].Right != 160 {
		t.Errorf("reading 0 = %+v, want 185 vs the fri2 week's 160", r0)
	}
	if !r1.Met || len(r1.Values) != 1 || r1.Values[0].Left != 185 || !r1.Values[0].RightLiteral {
		t.Errorf("reading 1 = %+v, want 185 against the literal 200", r1)
	}
}

// Mixed-timeframe groups: readings come in group order, labelled with the
// group's timeframe, each evaluated on its own group's bars.
func TestCheckSingleAlert_ReadingsMixedGroups(t *testing.T) {
	ch := NewChecker(nil, indicator.NewDefaultRegistry())
	mixed := []byte(`{"timeframe_groups":[` +
		`{"timeframe":"1d","combination_logic":"AND","conditions":["Close[-1] > 100"]},` +
		`{"timeframe":"1wk","combination_logic":"AND","conditions":["Close[-1] > 50"]}` +
		`],"inter_group_logic":"AND"}`)
	res := checkTST(t, ch, "1d", "daily", map[string]*indicator.OHLCV{
		"daily":  ohlcvWithDates([]string{thu2, fri2}, []float64{90, 105}),
		"weekly": ohlcvWithDates([]string{fri1}, []float64{60}),
	}, `[]`, mixed)

	if !res.Triggered || len(res.Readings) != 2 {
		t.Fatalf("triggered=%v readings=%+v, want 2 readings", res.Triggered, res.Readings)
	}
	if r := res.Readings[0]; r.Timeframe != "1d" || r.Values[0].Left != 105 {
		t.Errorf("daily reading = %+v, want 105 on 1d", r)
	}
	if r := res.Readings[1]; r.Timeframe != "1wk" || r.Values[0].Left != 60 {
		t.Errorf("weekly reading = %+v, want 60 on 1wk", r)
	}
}

// An OR alert fires with one condition unmet; the reading says so.
func TestCheckSingleAlert_ReadingsUnmetUnderOr(t *testing.T) {
	ch := NewChecker(nil, indicator.NewDefaultRegistry())
	ch.cache.Set("TST", "daily", ohlcvWithDates([]string{thu2, fri2}, []float64{90, 105}))
	al := singleAlert("1d", `["Close[-1] > 100", "Close[-1] < 50"]`, false)
	al.CombinationLogic = pgtype.Text{String: "OR", Valid: true}
	al.Ticker = pgtype.Text{String: "TST", Valid: true}
	res := ch.checkSingleAlert(context.Background(), &al, "daily")
	if !res.Triggered || len(res.Readings) != 2 {
		t.Fatalf("triggered=%v readings=%+v", res.Triggered, res.Readings)
	}
	if !res.Readings[0].Met || res.Readings[1].Met {
		t.Errorf("met = %v, %v; want true, false", res.Readings[0].Met, res.Readings[1].Met)
	}
}

func TestCheckSingleAlert_NoReadingsWhenNotTriggered(t *testing.T) {
	ch := NewChecker(nil, indicator.NewDefaultRegistry())
	res := checkTST(t, ch, "1d", "daily", map[string]*indicator.OHLCV{
		"daily": ohlcvWithDates([]string{thu2, fri2}, []float64{90, 95}),
	}, `["Close[-1] > 100"]`, nil)
	if res.Triggered || res.Readings != nil {
		t.Errorf("triggered=%v readings=%+v, want no readings", res.Triggered, res.Readings)
	}
}
