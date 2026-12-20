package indicator

import (
	"math"
	"strings"
	"testing"
	"time"
)

// decileBars is a seeded walk on weekdays from 2012-01-02, with each bar's date as Dates and as Days.
func decileBars(n int, seed uint64) *OHLCV {
	d := &OHLCV{Open: make([]float64, n), High: make([]float64, n), Low: make([]float64, n), Close: make([]float64, n),
		Volume: make([]float64, n), Dates: make([]string, n), Days: make([]float64, n)}
	next := func() float64 {
		seed = seed*6364136223846793005 + 1442695040888963407
		return float64(seed>>11)/float64(uint64(1)<<53) - 0.5
	}
	day, price := time.Date(2012, 1, 2, 0, 0, 0, 0, time.UTC), 50.0
	for i := 0; i < n; i++ {
		for day.Weekday() == time.Saturday || day.Weekday() == time.Sunday {
			day = day.AddDate(0, 0, 1)
		}
		d.Dates[i], d.Days[i] = day.Format("2006-01-02"), float64(day.Unix()/86400)
		day = day.AddDate(0, 0, 1)
		open := price * (1 + 0.01*next())
		price = open * (1 + 0.03*next())
		d.Open[i], d.Close[i] = open, price
		d.High[i] = math.Max(open, price) * (1 + 0.01*math.Abs(next()))
		d.Low[i] = math.Min(open, price) * (1 - 0.01*math.Abs(next()))
	}
	return d
}

func sameReadings(a, b []float64) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if math.IsNaN(a[i]) != math.IsNaN(b[i]) || (!math.IsNaN(a[i]) && a[i] != b[i]) {
			return false
		}
	}
	return true
}

// The rank is harsiDeciles.ts's: v[i] among the values seen so far, ties counted half, missing values left out.
func TestOwnHistoryDecilesCountTiesHalf(t *testing.T) {
	v := make([]float64, 600)
	seed := uint64(7)
	for i := range v {
		seed = seed*6364136223846793005 + 1442695040888963407
		v[i] = math.Round(float64(seed>>40) / float64(1<<24) * 20) // 21 values: many ties
		if i%37 == 5 {
			v[i] = math.NaN()
		}
	}
	got := ownHistoryDeciles(v, 30)
	var seen []float64
	for i, x := range v {
		if math.IsNaN(x) {
			if !math.IsNaN(got[i]) {
				t.Fatalf("bar %d has no value but reads %v", i, got[i])
			}
			continue
		}
		seen = append(seen, x)
		want := math.NaN()
		if len(seen) >= 30 {
			below, at := 0, 0
			for _, y := range seen {
				if y < x {
					below++
				} else if y == x {
					at++
				}
			}
			pct := (float64(below) + float64(at)/2) / float64(len(seen))
			want = math.Max(0, math.Min(9, math.Floor(pct*10))) + 1
		}
		if !sameReadings([]float64{got[i]}, []float64{want}) {
			t.Fatalf("bar %d: decile %v, counting gives %v", i, got[i], want)
		}
	}
}

// An alert reads the last bar of the bars it loads, every stored bar (start.go's whole rule): each bar's decile must be
// what the bars up to it give, mid-week too (the week in progress is never read).
func TestHARSIDecileReadsEachBarOnTheBarsUpToIt(t *testing.T) {
	data := decileBars(1500, 11)
	for _, fn := range []struct {
		name string
		f    IndicatorFunc
	}{{"harsi_decile", HARSIDecile}, {"harsi_week_decile", HARSIWeekDecile}} {
		params := map[string]interface{}{"min_history": 60.0}
		full, err := fn.f(data, params)
		if err != nil {
			t.Fatal(err)
		}
		finite := 0
		for _, x := range full {
			if !math.IsNaN(x) {
				finite++
			}
		}
		if finite < 1000 {
			t.Fatalf("%s: %d readings on 1500 bars", fn.name, finite)
		}
		for _, cut := range []int{400, 401, 402, 403, 404, 777, 1001, 1499} {
			part, err := fn.f(data.Slice(cut+1), params)
			if err != nil {
				t.Fatal(err)
			}
			if !sameReadings([]float64{part[cut]}, []float64{full[cut]}) {
				t.Errorf("%s at bar %d: %v on the bars up to it, %v on the whole series", fn.name, cut, part[cut], full[cut])
			}
		}
	}
}

// viz's engine sends days (Days), the server dates (Dates): the same weeks. A bar without either is refused, as are
// intraday bars, whose dates repeat.
func TestHARSIWeekDecileReadsDaysAsDates(t *testing.T) {
	data := decileBars(900, 3)
	params := map[string]interface{}{"timeperiod": 5.0, "min_history": 40.0}
	byDates, err := HARSIWeekDecile(&OHLCV{Open: data.Open, High: data.High, Low: data.Low, Close: data.Close, Volume: data.Volume, Dates: data.Dates}, params)
	if err != nil {
		t.Fatal(err)
	}
	byDays, err := HARSIWeekDecile(&OHLCV{Open: data.Open, High: data.High, Low: data.Low, Close: data.Close, Volume: data.Volume, Days: data.Days}, params)
	if err != nil {
		t.Fatal(err)
	}
	if !sameReadings(byDates, byDays) {
		t.Fatal("the days and the dates give different weeks")
	}
	// A week's RSI is each bar's of the next week: it changes only on a week's first bar. (The decile may move mid-week:
	// each of those bars adds the value to the history again, as Charts ranks it.)
	rsi, err := completedWeeksRsi(data, 5)
	if err != nil {
		t.Fatal(err)
	}
	changed := 0
	for i := 1; i < len(rsi); i++ {
		monday := time.Unix(int64(data.Days[i])*86400, 0).UTC().Weekday() == time.Monday
		if !sameReadings(rsi[i:i+1], rsi[i-1:i]) {
			if !monday {
				t.Fatalf("bar %d (%s): the week's RSI changed mid-week", i, data.Dates[i])
			}
			changed++
		}
	}
	if changed < 150 {
		t.Fatalf("the week's RSI changed on %d Mondays of 180", changed)
	}
	_, err = HARSIWeekDecile(&OHLCV{Open: data.Open, High: data.High, Low: data.Low, Close: data.Close, Volume: data.Volume}, params)
	if err == nil || !strings.Contains(err.Error(), "needs the bars' dates") {
		t.Fatalf("no dates: %v", err)
	}
	hours := make([]string, len(data.Dates))
	for i := range hours {
		hours[i] = data.Dates[i/7] + "T14:30:00Z"
	}
	if _, err = HARSIWeekDecile(&OHLCV{Open: data.Open, High: data.High, Low: data.Low, Close: data.Close, Volume: data.Volume, Dates: hours}, params); err == nil {
		t.Fatal("intraday bars weren't refused")
	}
	// The daily decile reads no dates.
	if _, err = HARSIDecile(&OHLCV{Open: data.Open, High: data.High, Low: data.Low, Close: data.Close, Volume: data.Volume}, params); err != nil {
		t.Fatal(err)
	}
}

// On bars that are already weeks, the weekly decile is the daily one: each bar is a complete week when it prints.
func TestHARSIWeekDecileOnWeeksIsTheDecile(t *testing.T) {
	data := decileBars(1500, 5)
	weeks := &OHLCV{}
	for i := 0; i < data.Len(); i += 5 {
		weeks.Open, weeks.High, weeks.Low = append(weeks.Open, data.Open[i]), append(weeks.High, data.High[i]), append(weeks.Low, data.Low[i])
		weeks.Close, weeks.Volume = append(weeks.Close, data.Close[i]), append(weeks.Volume, 0)
		weeks.Days = append(weeks.Days, data.Days[i])
	}
	params := map[string]interface{}{"min_history": 40.0}
	w, err := HARSIWeekDecile(weeks, params)
	if err != nil {
		t.Fatal(err)
	}
	d, err := HARSIDecile(weeks, params)
	if err != nil {
		t.Fatal(err)
	}
	if !sameReadings(w, d) {
		t.Fatal("on weekly bars the weekly decile isn't the decile")
	}
}
