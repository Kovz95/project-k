package main

import (
	"encoding/json"
	"math"
	"os"
	"strings"
	"testing"

	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	pricev1 "stockalert/gen/go/price/v1"
)

// barDigestFixture is testdata/bar_digest.json: rows and their digest, which
// reit-viz/scripts/bars-mirror.test.ts checks its own digest against, so the
// two sides write the same bytes. A null value is NaN (JSON has none).
type barDigestFixture struct {
	Note  string `json:"note"`
	Cases []struct {
		Name   string       `json:"name"`
		Days   []int32      `json:"days"`
		Cols   [][]*float64 `json:"cols"`
		Sha256 string       `json:"sha256"`
	} `json:"cases"`
}

func fixtureCols(cols [][]*float64) [][]float64 {
	out := make([][]float64, len(cols))
	for i, c := range cols {
		out[i] = make([]float64, len(c))
		for j, v := range c {
			if v == nil {
				out[i][j] = math.NaN()
			} else {
				out[i][j] = *v
			}
		}
	}
	return out
}

// TestBarDigestFixture: barDigest gives the fixture's digests. With
// BAR_DIGEST_WRITE=1 it writes them (only when the encoding is meant to change,
// and then viz's digest.ts changes with it).
func TestBarDigestFixture(t *testing.T) {
	const file = "testdata/bar_digest.json"
	if os.Getenv("BAR_DIGEST_WRITE") == "1" {
		f := func(x float64) *float64 { return &x }
		negZero := math.Copysign(0, -1)
		fx := barDigestFixture{Note: "Rows and their digest (apps/grpc/price_service/bars_mirror.go barDigest; reit-viz/server/bars/digest.ts). null = NaN. Written by BAR_DIGEST_WRITE=1 go test -run TestBarDigestFixture."}
		add := func(name string, days []int32, cols ...[]*float64) {
			fx.Cases = append(fx.Cases, struct {
				Name   string       `json:"name"`
				Days   []int32      `json:"days"`
				Cols   [][]*float64 `json:"cols"`
				Sha256 string       `json:"sha256"`
			}{name, days, cols, barDigest(days, fixtureCols(cols)...)})
		}
		add("daily bars, a NULL open and volume", []int32{12053, 12054, 20439},
			[]*float64{f(101.25), nil, f(0.0001234)},
			[]*float64{f(102.5), f(1e6), f(0.00013)},
			[]*float64{f(100.75), f(999999.99), f(0.00012)},
			[]*float64{f(101.0), f(1000000.5), f(0.000125)},
			[]*float64{f(1234567), nil, f(9007199254740991)})
		add("signed zero, a negative day", []int32{-1, 0},
			[]*float64{f(negZero), f(0)}, []*float64{f(1.5), f(2.5)}, []*float64{f(1), f(2)},
			[]*float64{f(1.25), f(2.25)}, []*float64{f(0), f(0)})
		add("dividends", []int32{19000, 19091, 19182},
			[]*float64{f(0.255), f(0.2575), f(0.26)}, []*float64{f(0.51), nil, f(0.26)})
		add("no rows", nil)
		b, err := json.MarshalIndent(fx, "", "  ")
		if err != nil {
			t.Fatal(err)
		}
		if err := os.MkdirAll("testdata", 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(file, append(b, '\n'), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	b, err := os.ReadFile(file)
	if err != nil {
		t.Fatal(err)
	}
	var fx barDigestFixture
	if err := json.Unmarshal(b, &fx); err != nil {
		t.Fatal(err)
	}
	if len(fx.Cases) < 4 {
		t.Fatalf("%d cases", len(fx.Cases))
	}
	for _, c := range fx.Cases {
		if got := barDigest(c.Days, fixtureCols(c.Cols)...); got != c.Sha256 {
			t.Errorf("%s: %s, fixture %s", c.Name, got, c.Sha256)
		}
	}
}

// TestBarDigestReadsEveryValue: any change to a day or a value (a NaN's bits,
// a zero's sign) changes the digest, and NaNs of any payload are one.
func TestBarDigestReadsEveryValue(t *testing.T) {
	days := []int32{100, 101}
	cols := [][]float64{{1, 2}, {3, math.NaN()}}
	base := barDigest(days, cols...)
	if base == "" || barDigest(nil) != "" {
		t.Fatal("empty digest")
	}
	otherNaN := math.Float64frombits(0x7FF8000000000123)
	if got := barDigest(days, []float64{1, 2}, []float64{3, otherNaN}); got != base {
		t.Error("a NaN's payload changed the digest")
	}
	for name, d := range map[string]string{
		"day":   barDigest([]int32{100, 102}, cols...),
		"value": barDigest(days, []float64{1, 2.0000000001}, cols[1]),
		"NaN":   barDigest(days, cols[0], []float64{3, 0}),
		"-0":    barDigest(days, []float64{1, 2}, []float64{math.Copysign(0, -1), math.NaN()}),
		"+0":    barDigest(days, []float64{1, 2}, []float64{0, math.NaN()}),
		"order": barDigest(days, cols[1], cols[0]),
	} {
		if d == base {
			t.Errorf("%s: same digest", name)
		}
	}
}

func TestBarRequest(t *testing.T) {
	if _, _, err := barRequest(nil, nil); status.Code(err) != codes.InvalidArgument {
		t.Errorf("no tickers: %v", err)
	}
	many := strings.Split(strings.Repeat("A,", barsMaxTickers+1), ",")[:barsMaxTickers+1]
	if _, _, err := barRequest(many, nil); status.Code(err) != codes.InvalidArgument {
		t.Errorf("too many: %v", err)
	}
	if _, _, err := barRequest([]string{"A"}, []pricev1.BarKind{pricev1.BarKind_BAR_KIND_UNSPECIFIED}); status.Code(err) != codes.InvalidArgument {
		t.Errorf("unspecified kind: %v", err)
	}
	_, ks, err := barRequest([]string{"A"}, nil)
	if err != nil || len(ks) != 4 {
		t.Errorf("default kinds: %v %v", ks, err)
	}
	_, ks, _ = barRequest([]string{"A"}, []pricev1.BarKind{pricev1.BarKind_BAR_KIND_WEEKLY, pricev1.BarKind_BAR_KIND_WEEKLY})
	if len(ks) != 1 {
		t.Errorf("repeated kind: %v", ks)
	}
}

// TestAllBarTickersSQLReadsEveryTable: the full ticker list skip-scans all four tables.
func TestAllBarTickersSQLReadsEveryTable(t *testing.T) {
	for _, k := range allBarKinds {
		if !strings.Contains(allBarTickersSQL, "FROM "+barKindReads[k].table+" p") {
			t.Errorf("%v: %s not read", k, barKindReads[k].table)
		}
	}
}
