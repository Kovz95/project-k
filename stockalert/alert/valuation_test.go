package alert

import (
	"context"
	"errors"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgtype"

	db "stockalert/database/generated"
	"stockalert/indicator"
)

// sentFor is what viz would send for bars dated as given: a multiple of mult on every day (k = close ÷ mult).
func sentFor(t *testing.T, dates []string, closes []float64, key string, mult float64) *indicator.ValuationSent {
	t.Helper()
	s := &indicator.ValuationSent{EstimatesAsOf: "2023-12-31", Series: map[string]indicator.ValuationSeries{}}
	k := make([]float64, len(dates))
	for i, d := range dates {
		day, err := time.Parse("2006-01-02", d[:10])
		if err != nil {
			t.Fatal(err)
		}
		s.Days = append(s.Days, int32(day.Unix()/86400))
		k[i] = closes[i] / mult
	}
	s.Series[key] = indicator.ValuationSeries{Kind: indicator.ValuationPerClose, K: k}
	return s
}

func TestAlertValuationKeys(t *testing.T) {
	plain := singleAlert("1d", `["valuation(key='p_ffo_fy1')[-1] < 12", "rsi(14)[-1] < 30"]`, false)
	if got := AlertValuationKeys(plain); !reflect.DeepEqual(got, []string{"p_ffo_fy1"}) {
		t.Errorf("plain: %v", got)
	}
	mixed := singleAlert("1d", `[]`, false)
	mixed.MixedTimeframeParams = []byte(`{"timeframe_groups":[{"timeframe":"1wk","conditions":["zscore(input=valuation(key='div_yield'), lookback=156)[-1] > 2"]},{"timeframe":"1d","conditions":["rsi(14)[-1] < 30"]}],"inter_group_logic":"AND"}`)
	if got := AlertValuationKeys(mixed); !reflect.DeepEqual(got, []string{"div_yield"}) {
		t.Errorf("mixed: %v", got)
	}
	ratio := plain
	ratio.IsRatio = pgtype.Bool{Bool: true, Valid: true}
	if got := AlertValuationKeys(ratio); !reflect.DeepEqual(got, []string{"p_ffo_fy1"}) {
		t.Errorf("ratio: %v (each leg's is read: plan step V4)", got)
	}
	if got := AlertValuationKeys(singleAlert("1d", `["rsi(14)[-1] < 30"]`, false)); got != nil {
		t.Errorf("none: %v", got)
	}
}

func TestValuationsFromRows(t *testing.T) {
	date := func(s string) pgtype.Date {
		d, _ := time.Parse("2006-01-02", s)
		return pgtype.Date{Time: d, Valid: true}
	}
	rows := []db.GetValuationInputsBatchRow{
		{Ticker: "O", Days: []int32{1, 2}, EstimatesAsOf: date("2026-09-30"), SentThrough: date("2026-12-23"),
			Key: pgtype.Text{String: "p_ffo_fy1", Valid: true}, Kind: pgtype.Text{String: "per_close", Valid: true}, K: []float64{1, 2}},
		{Ticker: "O", Days: []int32{1, 2}, EstimatesAsOf: date("2026-09-30"), SentThrough: date("2026-12-23"),
			Key: pgtype.Text{String: "div_yield", Valid: true}, Kind: pgtype.Text{String: "over_close", Valid: true}, K: []float64{3, 4}},
		{Ticker: "NNN", Days: []int32{1}}, // sent, none of the keys asked for
	}
	got := ValuationsFromRows(rows)
	if len(got) != 2 || len(got["O"].Series) != 2 || got["O"].Series["div_yield"].Kind != "over_close" ||
		got["O"].EstimatesAsOf != "2026-09-30" || got["O"].SentThrough != "2026-12-23" || len(got["NNN"].Series) != 0 {
		t.Errorf("%+v", got)
	}
}

func TestValuationNoData(t *testing.T) {
	diags := []string{
		`condition 1 ("valuation(key='p_affo_fy1')[-1] < 12"): no p_affo_fy1 for this name`,
		`condition 2 ("rsi(14)[-1] < 30"): unknown indicator`,
		`condition 3 ("valuation(key='p_nav')[-1] < 1"): valuations not sent since 2026-12-01`,
	}
	if got := ValuationNoData(diags); got != "no p_affo_fy1 for this name; valuations not sent since 2026-12-01" {
		t.Errorf("%q", got)
	}
	if got := ValuationNoData(diags[1:2]); got != "" {
		t.Errorf("a broken condition isn't no data: %q", got)
	}
	if got := ValuationNoData([]string{`condition 1 ("valuation()[-1] < 3"): valuation needs a series key: valuation(key='p_ffo_fy1')`}); got != "" {
		t.Errorf("a valuation without a key is a broken condition, not no data: %q", got)
	}
	// A ratio's leg names itself.
	legs := []string{
		`condition 1 ("valuation(key='p_ffo_fy1')[-1] < 1"): second leg: no valuations: not a workbook name`,
		`condition 2 ("valuation(key='p_nav')[-1] < 1"): first leg: valuations not sent since 2026-12-01`,
	}
	if got := ValuationNoData(legs); got != "first leg: valuations not sent since 2026-12-01; second leg: no valuations: not a workbook name" {
		t.Errorf("legs: %q", got)
	}
}

// An alert on a workbook name's valuation fires on viz's series, with the estimates' day in its reading; one that
// can't read it is no data, never a silent false.
func TestCheckerValuationAlert(t *testing.T) {
	dates := []string{"2024-01-10 00:00:00", thu2, fri2}
	closes := []float64{28, 26, 24}
	sent := sentFor(t, dates, closes, "p_ffo_fy1", 12) // P/FFO 12 on every day
	bars := ohlcvWithDates(dates, closes)

	check := func(t *testing.T, al db.Alert, data *indicator.OHLCV) (CheckResult, CheckStats) {
		t.Helper()
		ch := NewChecker(nil, indicator.NewDefaultRegistry())
		ch.cache.Set("TST", "daily", data)
		ch.cache.Set("OTHER", "daily", bars)
		al.Ticker = pgtype.Text{String: "TST", Valid: true}
		res := ch.checkSingleAlert(context.Background(), &al, "daily")
		var stats CheckStats
		ch.aggregateResult(&stats, res)
		return res, stats
	}

	res, _ := check(t, singleAlert("1d", `["valuation(key='p_ffo_fy1')[-1] < 13"]`, false), WithValuations(bars, sent, "daily", nil, nil))
	if !res.Triggered || res.Error != nil {
		t.Fatalf("P/FFO 12 < 13: triggered=%v err=%v", res.Triggered, res.Error)
	}
	if len(res.Readings) != 1 || len(res.Readings[0].Values) != 1 || res.Readings[0].Values[0].Note != "estimates as of 2023-12-31" {
		t.Errorf("readings: %+v", res.Readings)
	}
	if res, _ := check(t, singleAlert("1d", `["valuation(key='p_ffo_fy1')[-1] < 11"]`, false), WithValuations(bars, sent, "daily", nil, nil)); res.Triggered || res.Error != nil {
		t.Errorf("P/FFO 12 < 11: triggered=%v err=%v", res.Triggered, res.Error)
	}

	for _, c := range []struct {
		name  string
		al    db.Alert
		data  *indicator.OHLCV
		ratio bool
		want  string
	}{
		{"not a workbook name", singleAlert("1d", `["valuation(key='p_ffo_fy1')[-1] < 13"]`, false), WithValuations(bars, nil, "daily", nil, nil), false, "not a workbook name"},
		{"a key viz doesn't send", singleAlert("1d", `["valuation(key='p_affo_fy1')[-1] < 13"]`, false), WithValuations(bars, sent, "daily", nil, nil), false, "no p_affo_fy1 for this name"},
		{"never loaded", singleAlert("1d", `["valuation(key='p_ffo_fy1')[-1] < 13"]`, false), bars, false, "not a workbook name"},
		{"the inputs couldn't be read", singleAlert("1d", `["valuation(key='p_ffo_fy1')[-1] < 13"]`, false), WithValuations(bars, sent, "daily", nil, errors.New("timeout")), false, "valuations couldn't be read: timeout"},
		{"under AND", singleAlert("1d", `["Close[-1] > 1", "valuation(key='p_affo_fy1')[-1] < 13"]`, false), WithValuations(bars, sent, "daily", nil, nil), false, "no p_affo_fy1 for this name"},
		{"a ratio whose second leg isn't a workbook name", singleAlert("1d", `["valuation(key='p_ffo_fy1')[-1] < 13"]`, false), WithValuations(bars, sent, "daily", nil, nil), true, "for TST/OTHER: second leg: no valuations: not a workbook name"},
	} {
		al := c.al
		if c.ratio {
			al.IsRatio = pgtype.Bool{Bool: true, Valid: true}
			al.Ticker1 = pgtype.Text{String: "TST", Valid: true}
			al.Ticker2 = pgtype.Text{String: "OTHER", Valid: true}
		}
		res, stats := check(t, al, c.data)
		if res.Triggered || !errors.Is(res.Error, ErrNoValuationData) || !strings.Contains(res.Error.Error(), c.want) || stats.NoData != 1 {
			t.Errorf("%s: triggered=%v err=%v stats=%+v, want no data saying %q", c.name, res.Triggered, res.Error, stats, c.want)
		}
	}

	// A ratio alert reads leg A's valuation ÷ leg B's (plan step V4): P/FFO 12 ÷ 8 = 1.5 on every day.
	ratioCheck := func(t *testing.T, cond string, b *indicator.OHLCV) CheckResult {
		t.Helper()
		ch := NewChecker(nil, indicator.NewDefaultRegistry())
		ch.cache.Set("TST", "daily", WithValuations(bars, sent, "daily", nil, nil))
		ch.cache.Set("OTHER", "daily", b)
		al := singleAlert("1d", cond, false)
		al.IsRatio = pgtype.Bool{Bool: true, Valid: true}
		al.Ticker1 = pgtype.Text{String: "TST", Valid: true}
		al.Ticker2 = pgtype.Text{String: "OTHER", Valid: true}
		return ch.checkSingleAlert(context.Background(), &al, "daily")
	}
	otherSent := sentFor(t, dates, []float64{40, 40, 40}, "p_ffo_fy1", 8)
	otherBars := WithValuations(ohlcvWithDates(dates, []float64{40, 40, 40}), otherSent, "daily", nil, nil)
	if res := ratioCheck(t, `["valuation(key='p_ffo_fy1')[-1] < 1.6"]`, otherBars); !res.Triggered || res.Error != nil {
		t.Fatalf("ratio 1.5 < 1.6: triggered=%v err=%v", res.Triggered, res.Error)
	} else if len(res.Readings) != 1 || len(res.Readings[0].Values) != 1 || res.Readings[0].Values[0].Note != "estimates as of 2023-12-31" ||
		res.Readings[0].Values[0].Left < 1.4999 || res.Readings[0].Values[0].Left > 1.5001 {
		t.Errorf("ratio readings: %+v", res.Readings)
	}
	if res := ratioCheck(t, `["valuation(key='p_ffo_fy1')[-1] < 1.4"]`, otherBars); res.Triggered || res.Error != nil {
		t.Errorf("ratio 1.5 < 1.4: triggered=%v err=%v", res.Triggered, res.Error)
	}
	if res := ratioCheck(t, `["valuation(key='p_affo_fy1')[-1] < 1.6"]`, otherBars); res.Triggered || !errors.Is(res.Error, ErrNoValuationData) || !strings.Contains(res.Error.Error(), "first leg: no p_affo_fy1 for this name") {
		t.Errorf("a key neither leg has: triggered=%v err=%v", res.Triggered, res.Error)
	}

	// Under OR another condition that held fires the alert; the valuation's reason is in the audit.
	or := singleAlert("1d", `["Close[-1] > 1", "valuation(key='p_affo_fy1')[-1] < 13"]`, false)
	or.CombinationLogic = pgtype.Text{String: "OR", Valid: true}
	if res, _ := check(t, or, WithValuations(bars, sent, "daily", nil, nil)); !res.Triggered || res.Error != nil {
		t.Errorf("OR with a condition that held: triggered=%v err=%v", res.Triggered, res.Error)
	}
	// A broken valuation condition (no key) stays a diagnostic, as any broken condition does.
	if res, _ := check(t, singleAlert("1d", `["valuation()[-1] < 13"]`, false), WithValuations(bars, sent, "daily", nil, nil)); res.Error != nil {
		t.Errorf("no key: %v", res.Error)
	}
}

// The run attaches inputs only to names whose alerts read a valuation; without a database every reading says so.
func TestAttachValuations(t *testing.T) {
	ch := NewChecker(nil, indicator.NewDefaultRegistry())
	bars := ohlcvWithDates([]string{thu2, fri2}, []float64{10, 11})
	plain := ohlcvWithDates([]string{thu2, fri2}, []float64{10, 11})
	ch.cache.Set("VAL", "daily", bars)
	ch.cache.Set("VAL", "weekly", bars)
	ch.cache.Set("RSI", "daily", plain)
	reads := singleAlert("1d", `["valuation(key='p_ffo_fy1')[-1] < 13"]`, false)
	reads.Ticker = pgtype.Text{String: "VAL", Valid: true}
	other := singleAlert("1d", `["rsi(14)[-1] < 30"]`, false)
	other.Ticker = pgtype.Text{String: "RSI", Valid: true}

	ch.attachValuations(context.Background(), []db.Alert{reads, other}, "daily", map[string]map[string]time.Time{"weekly": {"VAL": {}}})
	for _, tf := range []string{"daily", "weekly"} {
		d, _ := ch.cache.Get("VAL", tf)
		if d == bars || d.Valuations == nil || !strings.Contains(d.Valuations.Refused, "valuations couldn't be read") {
			t.Errorf("VAL %s: %+v", tf, d.Valuations)
		}
	}
	if bars.Valuations != nil {
		t.Error("the cached bars were changed in place")
	}
	if d, _ := ch.cache.Get("RSI", "daily"); d != plain || d.Valuations != nil {
		t.Error("a name whose alerts read no valuation was touched")
	}

	// A ratio alert loads both legs (plan step V4).
	ch = NewChecker(nil, indicator.NewDefaultRegistry())
	ch.cache.Set("A", "daily", bars)
	ch.cache.Set("B", "daily", plain)
	ratio := singleAlert("1d", `["valuation(key='p_ffo_fy1')[-1] < 1"]`, false)
	ratio.IsRatio = pgtype.Bool{Bool: true, Valid: true}
	ratio.Ticker1 = pgtype.Text{String: "A", Valid: true}
	ratio.Ticker2 = pgtype.Text{String: "B", Valid: true}
	ch.attachValuations(context.Background(), []db.Alert{ratio}, "daily", nil)
	for _, leg := range []string{"A", "B"} {
		if d, _ := ch.cache.Get(leg, "daily"); d.Valuations == nil || !strings.Contains(d.Valuations.Refused, "valuations couldn't be read") {
			t.Errorf("leg %s: %+v", leg, d.Valuations)
		}
	}
}
