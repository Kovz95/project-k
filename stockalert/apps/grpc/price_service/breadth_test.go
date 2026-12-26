package main

import (
	"context"
	"fmt"
	"math"
	"strings"
	"testing"

	"stockalert/expr"
	pricev1 "stockalert/gen/go/price/v1"
	"stockalert/indicator"
	"stockalert/indicator/breadth"
)

func TestBreadthFilterPasses(t *testing.T) {
	reit := breadthMeta{symbol: "EQR", country: "UNITED STATES", exchange: "NYSE", assetType: "Stock",
		rbics: [6]string{"Finance", "Real Estate", "REITs", "Equity REITs", "Equity REITs", "Apartment Equity REITs"}}
	etf := breadthMeta{symbol: "VNQ", country: "UNITED STATES", exchange: "NYSE ARCA", assetType: "ETF", etf: [4]string{"Vanguard", "Equity", "Real Estate", "Broad"}}
	cases := []struct {
		name  string
		f     *pricev1.BreadthFilter
		m     breadthMeta
		known bool
		want  bool
	}{
		{"no filter", nil, reit, true, true},
		{"no filter leaves ETFs out", nil, etf, true, false},
		{"All includes ETFs", &pricev1.BreadthFilter{AssetType: "All"}, etf, true, true},
		{"ETFs only", &pricev1.BreadthFilter{AssetType: "ETFs"}, etf, true, true},
		{"ETFs only leaves stocks out", &pricev1.BreadthFilter{AssetType: "ETFs"}, reit, true, false},
		{"ETF issuer", &pricev1.BreadthFilter{AssetType: "ETFs", EtfIssuers: []string{"iShares"}}, etf, true, false},
		{"country matches", &pricev1.BreadthFilter{Countries: []string{"UNITED STATES"}}, reit, true, true},
		{"country doesn't", &pricev1.BreadthFilter{Countries: []string{"CANADA"}}, reit, true, false},
		{"sub-industry and exchange", &pricev1.BreadthFilter{Subindustries: []string{"Apartment Equity REITs"}, Exchanges: []string{"NYSE", "NASDAQ"}}, reit, true, true},
		{"industry group doesn't", &pricev1.BreadthFilter{IndustryGroups: []string{"Mortgage REITs"}}, reit, true, false},
		{"unknown ticker, empty filter", &pricev1.BreadthFilter{}, breadthMeta{}, false, true},
		{"unknown ticker, a country filter", &pricev1.BreadthFilter{Countries: []string{"UNITED STATES"}}, breadthMeta{}, false, false},
	}
	for _, c := range cases {
		if got := breadthFilterPasses(c.f, c.m, c.known); got != c.want {
			t.Errorf("%s: got %v, want %v", c.name, got, c.want)
		}
	}
}

func TestBreadthGroupsByLevel(t *testing.T) {
	p := &breadthPanel{meta: map[string]breadthMeta{
		"EQR": {symbol: "EQR", country: "UNITED STATES", assetType: "Stock", rbics: [6]string{"Finance", "Real Estate", "REITs", "Equity REITs", "Equity REITs", "Apartment Equity REITs"}},
		"AVB": {symbol: "AVB", country: "UNITED STATES", assetType: "Stock", rbics: [6]string{"Finance", "Real Estate", "REITs", "Equity REITs", "Equity REITs", "Apartment Equity REITs"}},
		"O":   {symbol: "O", country: "UNITED STATES", assetType: "Stock", rbics: [6]string{"Finance", "Real Estate", "REITs", "Equity REITs", "Equity REITs", "NNN Equity REITs"}},
		"XYZ": {symbol: "XYZ", country: "CANADA", assetType: "Stock"}, // unclassified
		"NAX": {symbol: "NAX", country: "CANADA", assetType: "Stock", rbics: [6]string{"@NA", "@NA", "@NA", "@NA", "@NA", "@NA"}},
	}}
	s := &Server{breadth: &breadthCache{}}
	g, err := s.breadthGroups(context.Background(), p, breadthScope{level: "rbics_subindustry"})
	if err != nil {
		t.Fatal(err)
	}
	if len(g) != 2 || len(g["Apartment Equity REITs"]) != 2 || len(g["NNN Equity REITs"]) != 1 {
		t.Errorf("sub-industries: %v (an unclassified name is in no group)", g)
	}
	g, _ = s.breadthGroups(context.Background(), p, breadthScope{level: "country"})
	if len(g["CANADA"]) != 2 || len(g["UNITED STATES"]) != 3 {
		t.Errorf("countries: %v", g)
	}
	// A universe (a viz basket) limits every level.
	uni := map[string]bool{"EQR": true, "O": true, "NOPE": true}
	g, _ = s.breadthGroups(context.Background(), p, breadthScope{level: "rbics_subindustry", universe: uni})
	if len(g["Apartment Equity REITs"]) != 1 || len(g["NNN Equity REITs"]) != 1 {
		t.Errorf("sub-industries within a universe: %v", g)
	}
	g, _ = s.breadthGroups(context.Background(), p, breadthScope{level: "all", universe: uni})
	if len(g) != 1 || len(g[breadthAllGroup]) != 2 {
		t.Errorf("all names within a universe: %v", g)
	}
	g, _ = s.breadthGroups(context.Background(), p, breadthScope{level: "all"})
	if len(g[breadthAllGroup]) != 5 {
		t.Errorf("all names: %v", g)
	}
}

func TestBreadthCustomGroupsAndUnmatched(t *testing.T) {
	p := &breadthPanel{
		meta: map[string]breadthMeta{
			"EQR": {symbol: "EQR", assetType: "Stock", country: "UNITED STATES"},
			"VNQ": {symbol: "VNQ", assetType: "ETF", country: "UNITED STATES", etf: [4]string{"Vanguard"}},
		},
		series: map[string]*panelSeries{"EQR": {days: []int32{1}, close: []float64{1}}, "PRICED": {days: []int32{1}, close: []float64{1}}},
	}
	s := &Server{breadth: &breadthCache{}}
	custom := []*pricev1.BreadthGroup{
		{Name: "Longs", Symbols: []string{"EQR", "VNQ", "EQR", "AVB"}},
		{Name: "Shorts", Symbols: []string{"PRICED"}},
		{Name: "Longs", Symbols: []string{"VNQ"}},
	}
	g, err := s.breadthGroups(context.Background(), p, breadthScope{level: "custom", custom: custom, filter: &pricev1.BreadthFilter{AssetType: "All"}})
	if err != nil {
		t.Fatal(err)
	}
	// Repeats count once, an unknown name is left out, a second "Longs" keeps its own row.
	if fmt.Sprint(g["Longs"]) != "[EQR VNQ]" || fmt.Sprint(g["Shorts"]) != "[PRICED]" || fmt.Sprint(g["Longs (2)"]) != "[VNQ]" {
		t.Errorf("custom groups: %v", g)
	}
	// The default asset type ("Stocks") leaves the ETF out, as on every other level.
	g, _ = s.breadthGroups(context.Background(), p, breadthScope{level: "custom", custom: custom})
	if fmt.Sprint(g["Longs"]) != "[EQR]" {
		t.Errorf("custom groups, stocks only: %v", g)
	}
	req := &pricev1.GetBreadthRequest{Symbols: []string{"EQR", "ZZZ"}, Groups: custom}
	if got := fmt.Sprint(unmatchedSymbols(p, req)); got != "[AVB ZZZ]" {
		t.Errorf("unmatched: %s", got)
	}
}

func TestSortPanelSeries(t *testing.T) {
	ps := &panelSeries{days: []int32{3, 1, 3, 2}, close: []float64{30, 10, 31, 20}, high: []float32{33, 11, 34, 22}, low: []float32{29, 9, 30, 19}, volume: []float32{3, 1, 4, 2}}
	sortPanelSeries(ps)
	if fmt.Sprint(ps.days) != "[1 2 3]" || fmt.Sprint(ps.close) != "[10 20 31]" || ps.high[2] != 34 || ps.low[0] != 9 || ps.volume[2] != 4 {
		t.Errorf("sorted panel series: %+v", ps)
	}
}

// addAlertCondition is the condition Add Alert writes for "close above its
// p-period MA" (reit-viz/.../alerts/add/_components/types.ts), and which side
// of the comparison holds the average.
func addAlertCondition(maType string, p int) (string, bool) {
	switch maType {
	case "kama":
		return fmt.Sprintf("KAMA(df, length=%d, fast_end=0.666, slow_end=0.0645)[-1] < Close[-1]", p), true
	case "frama":
		return fmt.Sprintf("FRAMA(df, length=%d, FC=1, SC=198)[-1] < Close[-1]", p), true
	}
	return fmt.Sprintf("price_above_ma: %d (%s)", p, strings.ToUpper(maType)), false
}

// TestMAsMatchTheEvaluator: every type's last value is the one an alert reads,
// so "62% above their 50-day KAMA" is the share an alert would find above.
func TestMAsMatchTheEvaluator(t *testing.T) {
	n := 700
	data := &indicator.OHLCV{}
	ser := breadth.Series{}
	px := 50.0
	for i := 0; i < n; i++ {
		px *= 1 + 0.012*math.Sin(float64(i)*0.21) + 0.003*math.Cos(float64(i)*2.3)
		hi, lo, vol := px*1.015, px*0.987, 2e6+float64(i%13)*1e5
		data.Open = append(data.Open, px)
		data.High = append(data.High, hi)
		data.Low = append(data.Low, lo)
		data.Close = append(data.Close, px)
		data.Volume = append(data.Volume, vol)
		ser.Days = append(ser.Days, int32(i))
		ser.Close = append(ser.Close, px)
		ser.High = append(ser.High, hi)
		ser.Low = append(ser.Low, lo)
		ser.Volume = append(ser.Volume, vol)
	}
	ev := expr.NewEvaluator(indicator.NewDefaultRegistry())
	for _, typ := range breadth.MATypes {
		for _, p := range []int{20, 50} {
			mas, err := breadth.MAs(ser, breadth.Spec{MAType: typ, Periods: []int{p}})
			if err != nil {
				t.Fatalf("%s(%d): %v", typ, p, err)
			}
			got := mas[0][n-1]
			cond, maLeft := addAlertCondition(typ, p)
			_, vals, err := ev.ExplainCondition(data, cond, map[string]interface{}{})
			if err != nil || len(vals) != 1 {
				t.Fatalf("%s: %v (%d values)", cond, err, len(vals))
			}
			want := vals[0].Right
			if maLeft {
				want = vals[0].Left
			}
			if math.IsNaN(got) || math.Abs(got-want) > 1e-9*math.Abs(want) {
				t.Errorf("%s(%d): breadth %v, the alert reads %v (%s)", typ, p, got, want, cond)
			}
		}
	}
}

func TestMergeChangedReplacesAndDropsOnlyTheChangedTickers(t *testing.T) {
	a, b, c := &panelSeries{days: []int32{1}}, &panelSeries{days: []int32{2}}, &panelSeries{days: []int32{3}}
	prev := map[string]*panelSeries{"A": a, "B": b, "C": c}
	a2, d := &panelSeries{days: []int32{1, 2}}, &panelSeries{days: []int32{4}}
	got := mergeChanged(prev, map[string]*panelSeries{"A": a2, "D": d}, []string{"A", "B", "D"})
	if len(got) != 3 || got["A"] != a2 || got["C"] != c || got["D"] != d || got["B"] != nil {
		t.Fatalf("merged %v", got)
	}
	if len(prev) != 3 || prev["A"] != a || prev["B"] != b {
		t.Fatal("the previous panel's map was modified: requests may be reading it")
	}
	if same := mergeChanged(prev, nil, nil); len(same) != 3 || same["A"] != a {
		t.Fatal("nothing changed: the same series")
	}
}
