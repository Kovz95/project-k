package main

import (
	"context"
	"testing"

	pricev1 "stockalert/gen/go/price/v1"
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
	g, err := s.breadthGroups(context.Background(), p, "rbics_subindustry", nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(g) != 2 || len(g["Apartment Equity REITs"]) != 2 || len(g["NNN Equity REITs"]) != 1 {
		t.Errorf("sub-industries: %v (an unclassified name is in no group)", g)
	}
	g, _ = s.breadthGroups(context.Background(), p, "country", nil)
	if len(g["CANADA"]) != 2 || len(g["UNITED STATES"]) != 3 {
		t.Errorf("countries: %v", g)
	}
}
