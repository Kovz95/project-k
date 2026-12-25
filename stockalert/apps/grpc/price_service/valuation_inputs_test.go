package main

import (
	"context"
	"math"
	"strings"
	"testing"
	"time"

	alertpkg "stockalert/alert"
	pricev1 "stockalert/gen/go/price/v1"
	"stockalert/indicator"
)

func vday(s string) int32 { t, _ := time.Parse("2006-01-02", s); return int32(t.Unix() / 86400) }

func validName() *pricev1.ValuationName {
	return &pricev1.ValuationName{
		Ticker:        "O",
		Days:          []int32{vday("2026-12-21"), vday("2026-12-22"), vday("2026-12-23")},
		EstimatesAsOf: "2026-09-30",
		SentThrough:   "2026-12-23",
		Digest:        "abc",
		Series: []*pricev1.ValuationSeries{
			{Key: "p_ffo_fy1", Kind: "per_close", K: []float64{4, math.NaN(), 4.2}},
			{Key: "div_yield", Kind: "over_close", K: []float64{300, 301, 302}},
		},
	}
}

func TestValidateValuationName(t *testing.T) {
	if w, err := validateValuationName(validName()); err != nil || w.ticker != "O" || len(w.series) != 2 || !w.sentThrough.Valid {
		t.Fatalf("a valid name: %+v %v", w, err)
	}
	n := validName()
	n.SentThrough = ""
	if w, err := validateValuationName(n); err != nil || w.sentThrough.Valid {
		t.Errorf("sent_through empty: %+v %v", w, err)
	}
	for _, c := range []struct {
		name string
		edit func(n *pricev1.ValuationName)
		want string
	}{
		{"no ticker", func(n *pricev1.ValuationName) { n.Ticker = " " }, "no ticker"},
		{"no days", func(n *pricev1.ValuationName) { n.Days = nil; n.Series = nil }, "no days"},
		{"days out of order", func(n *pricev1.ValuationName) { n.Days[1], n.Days[2] = n.Days[2], n.Days[1] }, "days aren't ascending: 2026-12-22 after 2026-12-23"},
		{"a day twice", func(n *pricev1.ValuationName) { n.Days[2] = n.Days[1] }, "aren't ascending"},
		{"a key in capitals", func(n *pricev1.ValuationName) { n.Series[0].Key = "P_FFO" }, `series key "P_FFO"`},
		{"a key with a space", func(n *pricev1.ValuationName) { n.Series[0].Key = "p ffo" }, `series key "p ffo"`},
		{"a key twice", func(n *pricev1.ValuationName) { n.Series[1].Key = "p_ffo_fy1" }, "series p_ffo_fy1 sent twice"},
		{"an unknown kind", func(n *pricev1.ValuationName) { n.Series[1].Kind = "ratio" }, `kind "ratio"`},
		{"k shorter than days", func(n *pricev1.ValuationName) { n.Series[0].K = n.Series[0].K[:2] }, "series p_ffo_fy1: 2 values for 3 days"},
		{"an infinite k", func(n *pricev1.ValuationName) { n.Series[1].K[0] = math.Inf(1) }, "an infinite value on 2026-12-21"},
		{"a bad date", func(n *pricev1.ValuationName) { n.EstimatesAsOf = "30/09/2026" }, "estimates_as_of"},
		{"sent_through before the last day", func(n *pricev1.ValuationName) { n.SentThrough = "2026-12-22" }, "before the last day sent, 2026-12-23"},
	} {
		n := validName()
		c.edit(n)
		if _, err := validateValuationName(n); err == nil || !strings.Contains(err.Error(), c.want) {
			t.Errorf("%s: %v, want %q", c.name, err, c.want)
		}
	}
}

func TestPlanValuationPut(t *testing.T) {
	bad := validName()
	bad.Ticker = "BAD"
	bad.Series[0].Kind = "x"
	twice := validName()
	both := validName()
	both.Ticker = "NNN"
	writes, remove, refused := planValuationPut(&pricev1.PutValuationInputsRequest{
		Names:         []*pricev1.ValuationName{validName(), bad, twice, both},
		RemoveTickers: []string{"NNN", " ADC ", "", "ADC"},
	})
	if len(writes) != 1 || writes[0].ticker != "O" {
		t.Errorf("writes: %+v", writes)
	}
	if len(remove) != 1 || remove[0] != "ADC" {
		t.Errorf("remove: %v (NNN is sent too, so neither written nor removed)", remove)
	}
	reasons := map[string]string{}
	for _, r := range refused {
		reasons[r.Ticker] += r.Reason + ";"
	}
	if !strings.Contains(reasons["BAD"], "kind") || !strings.Contains(reasons["O"], "sent twice") || !strings.Contains(reasons["NNN"], "remove_tickers") || len(refused) != 3 {
		t.Errorf("refused: %v", reasons)
	}
}

// The response GetValuationSeries gives: the engine's valuation on the bars, viz's series; past the hold, what it
// read up to it, with the reason.
func TestValuationSeriesOn(t *testing.T) {
	dates := []string{"2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18"}
	closes := []float64{20, 21, 22, 23, 24}
	bars := &indicator.OHLCV{Open: closes, High: closes, Low: closes, Close: closes, Volume: make([]float64, 5), Dates: dates}
	sent := &indicator.ValuationSent{EstimatesAsOf: "2026-09-30", SentThrough: "2026-12-18", Series: map[string]indicator.ValuationSeries{}}
	k := make([]float64, 5)
	for i, d := range dates {
		sent.Days = append(sent.Days, vday(d))
		k[i] = closes[i] / (10 + float64(i))
	}
	sent.Series["p_ffo_fy1"] = indicator.ValuationSeries{Kind: indicator.ValuationPerClose, K: k}
	resp := valuationSeriesOn(alertpkg.WithValuations(bars, sent, "daily", nil, nil), "O", "p_ffo_fy1")
	if resp.ErrorMessage != "" || len(resp.Values) != 5 || resp.Kind != "per_close" || resp.EstimatesAsOf != "2026-09-30" || resp.Dates[4] != "2026-12-18" {
		t.Fatalf("%+v", resp)
	}
	for i, v := range resp.Values {
		if math.Abs(v-(10+float64(i))) > 1e-12 {
			t.Errorf("bar %d: %v", i, v)
		}
	}
	if resp := valuationSeriesOn(alertpkg.WithValuations(bars, nil, "daily", nil, nil), "X", "p_ffo_fy1"); resp.ErrorMessage != "no valuations: not a workbook name" || resp.Values != nil {
		t.Errorf("not sent: %+v", resp)
	}
	// Sent through 12-10: 12-14…12-17 are held (within 7 days), 12-18 is past it.
	sent.SentThrough = "2026-12-10"
	sent.Days = []int32{vday("2026-12-10")}
	sent.Series["p_ffo_fy1"] = indicator.ValuationSeries{Kind: indicator.ValuationPerClose, K: []float64{2}}
	resp = valuationSeriesOn(alertpkg.WithValuations(bars, sent, "daily", nil, nil), "O", "p_ffo_fy1")
	if resp.ErrorMessage != "valuations not sent since 2026-12-10" || len(resp.Values) != 5 || resp.Values[3] != 11.5 || !math.IsNaN(resp.Values[4]) {
		t.Errorf("stale: %+v", resp)
	}
}

// A call whose conditions read no valuation loads nothing and attaches nothing.
func TestScanValuationsOnlyWhenRead(t *testing.T) {
	ctx := context.Background()
	if got := withScanValuations(ctx, nil, []string{"O"}, nil); got != ctx {
		t.Error("no keys: the context changed")
	}
	bars := &indicator.OHLCV{Close: []float64{1}, Dates: []string{"2026-12-18"}}
	if got := withLoadedValuations(ctx, "O", "daily", bars); got != bars {
		t.Error("nothing loaded: the bars changed")
	}
	loaded := context.WithValue(ctx, scanValuationsKey{}, &scanValuations{keys: []string{"p_b"}, sent: map[string]*indicator.ValuationSent{}})
	if got := withLoadedValuations(loaded, "O", "daily", bars); got == bars || got.Valuations == nil || got.Valuations.Sent {
		t.Errorf("loaded, the name not sent: %+v", got)
	}
	if got := withLoadedValuations(loaded, "O", "hourly", bars); got.Valuations.Refused != indicator.ErrValuationHourly.Error() {
		t.Errorf("hourly: %+v", got.Valuations)
	}
}
