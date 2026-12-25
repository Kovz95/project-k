package indicator

import (
	"errors"
	"fmt"
	"math"
	"sort"
	"strings"
)

// Valuations (reit-viz/docs/valuation-alerts-and-lists-plan.md step V1): a workbook name's valuation, computed on the
// alert's own bars.
//
// For each workbook name viz sends the alert database, per series, the figure the close is divided by on each day it
// has: k = close ÷ multiple for a multiple (kind per_close), k = yield × close for a yield (kind over_close), from its
// own series and the store's closes (PriceService.PutValuationInputs; tables valuation_days and valuation_inputs). The
// engine's valuation(key='p_ffo_fy1') is close ÷ k (k ÷ close for a yield) on each bar, so it is viz's series on every
// day viz sent, and moves with the alert's own close after it. It is the first per-name series in the alert path that
// isn't a price: no other function reads one.
//
// Which k a bar takes (AlignValuations):
//   - a bar dated on or before the last day sent takes the k of the latest day sent in its period up to its own day:
//     its own day on daily bars, the Monday-to-Sunday week on weekly bars (stamped Friday), the calendar month on
//     monthly bars. A day inside the sent range without k (NaN, or not sent) gives no reading: holes are never filled
//     from another day;
//   - a bar dated after it keeps the last k sent for ValuationHoldDays calendar days (viz sends at 22:15 and 06:30 UTC,
//     and a weekend or a holiday can sit between), after that it has no reading, and an alert read there is refused
//     ("valuations not sent since …");
//   - hourly bars are refused: valuations are daily.
//
// A frozen price (E1, frozen.go) leaves it alone: close ÷ the workbook's figure is a level, which a frozen close really
// is at, and viz shows the same number. A statistic over it (zscore(input=valuation(…))) has no reading there, as on
// any frozen input.
//
// A ratio (plan step V4): valuation() on a ratio's bars (RatioOHLCV) is leg A's valuation ÷ leg B's, each on its own
// close and its own k, on the days both legs have: viz's pair ratio of the two series (reit-viz
// client/src/lib/pairValuation.ts ratioSeries: no reading where B's is 0 or missing, or A's missing; a negative is a
// reading). Each leg is aligned on its own bars first (weekly and monthly by the period rule), then joined, and keeps
// its own hold: a leg that can't be read refuses the ratio with its reason, naming the leg ("second leg: no
// valuations: not a workbook name"). A ratio whose legs carry no valuations (nothing loaded them) is refused as
// ErrValuationRatio.

const (
	// ValuationPerClose is a multiple's kind: the value is close ÷ k.
	ValuationPerClose = "per_close"
	// ValuationOverClose is a yield's kind: the value is k ÷ close.
	ValuationOverClose = "over_close"
	// ValuationHoldDays is how many calendar days after the last day sent a bar keeps the last k.
	ValuationHoldDays = 7
)

// The reasons an alert can't read a valuation. Each is an error of the function, which the alert checker records as no
// data, never as a condition that didn't hold.
var (
	// ErrNotWorkbookName: the bars carry no valuations (viz sends the workbook's names only).
	ErrNotWorkbookName = errors.New("no valuations: not a workbook name")
	// ErrValuationRatio: a ratio whose legs carry no valuations (the caller loaded none: Signal Performance's replay,
	// the signal backfill). A ratio whose legs carry them reads each leg's (plan step V4).
	ErrValuationRatio = errors.New("a ratio has no valuation")
	// ErrValuationHourly: valuations are a value a day.
	ErrValuationHourly = errors.New("valuations are daily: use a daily, weekly or monthly alert")
)

// ValuationSeries is one series viz sent for a name: its kind and its k on each of the name's days.
type ValuationSeries struct {
	Kind string
	K    []float64 // aligned to ValuationSent.Days; NaN where none
}

// ValuationSent is what viz sent for one name (a row of valuation_days and its rows of valuation_inputs).
type ValuationSent struct {
	Days          []int32 // days since 1970-01-01, ascending
	EstimatesAsOf string  // the workbook's day, YYYY-MM-DD ("" when unknown)
	SentThrough   string  // the last day viz had, YYYY-MM-DD ("" reads the last of Days)
	Series        map[string]ValuationSeries
}

// ValuationInput is one series' k on each bar of an OHLCV.
type ValuationInput struct {
	Kind string
	K    []float64 // one per bar; NaN where the bar has no k
}

// Valuations are a name's valuation inputs aligned to one set of bars (OHLCV.Valuations). nil means none were loaded.
type Valuations struct {
	// Sent: viz sent this name (a workbook name). Inputs then holds the keys asked for that it has.
	Sent   bool
	Inputs map[string]ValuationInput
	// EstimatesAsOf is the workbook's day, which a reading names ("estimates as of …").
	EstimatesAsOf string
	// SentThrough is the last day viz sent.
	SentThrough string
	// StaleFrom is the first bar past the hold (the bars' count when none is): those have no reading.
	StaleFrom int
	// Refused says why these bars can have no valuation at all (a ratio whose legs carry none, hourly bars); "" when
	// they can.
	Refused string
	// Legs are set on a ratio's bars (RatioOHLCV): leg A's and leg B's valuations and closes on the ratio's bars, which
	// valuation() reads as A's ÷ B's. Inputs is then empty, StaleFrom is the earlier leg's, SentThrough the earlier
	// leg's and EstimatesAsOf both legs' days when they differ.
	Legs []ValuationLeg
}

// ValuationLeg is one leg of a ratio: its valuations and its closes, aligned to the ratio's bars.
type ValuationLeg struct {
	Valuations *Valuations // nil: none were loaded for the leg
	Close      []float64
}

// legNames name a ratio's legs in its reasons.
var legNames = [2]string{"first leg", "second leg"}

// ratioValuations is a ratio's whose legs carry no valuations (RatioOHLCV): refused.
var ratioValuations = &Valuations{Refused: ErrValuationRatio.Error()}

// ratioValuationsOn is a ratio's valuations: each leg's aligned to the ratio's bars, ia and ib being each ratio bar's
// index in leg A's and leg B's bars. Legs that carry none (nil both) leave the ratio refused; hourly legs refuse it as
// hourly bars do.
func ratioValuationsOn(a, b *OHLCV, ia, ib []int) *Valuations {
	va, vb := a.Valuations, b.Valuations
	n := len(ia)
	if va == nil && vb == nil {
		return ratioValuations
	}
	for _, v := range []*Valuations{va, vb} {
		if v != nil && v.Refused == ErrValuationHourly.Error() {
			return &Valuations{Refused: v.Refused, StaleFrom: n}
		}
	}
	legA, legB := legOnRatio(va, a.Close, ia), legOnRatio(vb, b.Close, ib)
	out := &Valuations{Legs: []ValuationLeg{legA, legB}, StaleFrom: n}
	var through []string
	for _, l := range out.Legs {
		if l.Valuations != nil {
			out.StaleFrom = min(out.StaleFrom, l.Valuations.StaleFrom)
			if l.Valuations.SentThrough != "" {
				through = append(through, l.Valuations.SentThrough)
			}
		}
	}
	if len(through) > 0 {
		sort.Strings(through)
		out.SentThrough = through[0]
	}
	out.EstimatesAsOf = ratioEstimatesAsOf(legA.Valuations, legB.Valuations)
	return out
}

// legOnRatio is one leg's valuations and closes on the ratio's bars (idx: each ratio bar's index in the leg's bars).
func legOnRatio(v *Valuations, closes []float64, idx []int) ValuationLeg {
	leg := ValuationLeg{Close: make([]float64, len(idx))}
	for i, j := range idx {
		leg.Close[i] = closes[j]
	}
	if v == nil {
		return leg
	}
	c := *v
	c.Legs = nil
	c.StaleFrom = len(idx)
	for i, j := range idx {
		if j >= v.StaleFrom {
			c.StaleFrom = i
			break
		}
	}
	if len(v.Inputs) > 0 {
		c.Inputs = make(map[string]ValuationInput, len(v.Inputs))
		for key, in := range v.Inputs {
			k := []float64(nil) // not aligned to the leg's bars: Valuation says so
			if len(in.K) == len(closes) {
				k = make([]float64, len(idx))
				for i, j := range idx {
					k[i] = in.K[j]
				}
			}
			c.Inputs[key] = ValuationInput{Kind: in.Kind, K: k}
		}
	}
	leg.Valuations = &c
	return leg
}

// ratioEstimatesAsOf is the day a ratio's reading names: both legs' when they differ ("2026-09-30 (first leg),
// 2026-06-30 (second leg)").
func ratioEstimatesAsOf(a, b *Valuations) string {
	var days [2]string
	for i, v := range []*Valuations{a, b} {
		if v != nil {
			days[i] = v.EstimatesAsOf
		}
	}
	switch {
	case days[0] == days[1]:
		return days[0]
	case days[1] == "":
		return days[0] + " (" + legNames[0] + ")"
	case days[0] == "":
		return days[1] + " (" + legNames[1] + ")"
	}
	return days[0] + " (" + legNames[0] + "), " + days[1] + " (" + legNames[1] + ")"
}

// cutBars is c for the bars [from, to), or nil when c doesn't cover them.
func cutBars(c []float64, from, to int) []float64 {
	if len(c) >= to && from <= to {
		return c[from:to]
	}
	return nil
}

// between is v for the bars [from, to) of the bars it was aligned to.
func (v *Valuations) between(from, to int) *Valuations {
	if v != nil && len(v.Legs) > 0 {
		out := *v
		out.Legs = make([]ValuationLeg, len(v.Legs))
		for i, l := range v.Legs {
			out.Legs[i] = ValuationLeg{Valuations: l.Valuations.between(from, to), Close: cutBars(l.Close, from, to)}
		}
		out.StaleFrom = min(max(v.StaleFrom-from, 0), max(to-from, 0))
		return &out
	}
	if v == nil || len(v.Inputs) == 0 {
		return v
	}
	out := *v
	out.Inputs = make(map[string]ValuationInput, len(v.Inputs))
	for key, in := range v.Inputs {
		in.K = cutBars(in.K, from, to) // nil: not aligned to these bars, which Valuation says
		out.Inputs[key] = in
	}
	out.StaleFrom = min(max(v.StaleFrom-from, 0), max(to-from, 0))
	return &out
}

// Between is v cut to the bars [from, to) of the bars it was aligned to, for a caller that builds a window of the bars
// itself (OHLCV.Slice and From cut it already).
func (v *Valuations) Between(from, to int) *Valuations { return v.between(from, to) }

// input is key's input on n bars, or why there is none.
func (v *Valuations) input(key string, n int) (ValuationInput, error) {
	switch {
	case v != nil && v.Refused != "":
		return ValuationInput{}, errors.New(v.Refused)
	case v == nil || !v.Sent:
		return ValuationInput{}, ErrNotWorkbookName
	}
	in, ok := v.Inputs[key]
	if !ok {
		return ValuationInput{}, fmt.Errorf("no %s for this name", key)
	}
	if len(in.K) != n {
		return ValuationInput{}, fmt.Errorf("%s isn't aligned to these bars", key)
	}
	if n > 0 && v.StaleFrom < n {
		return ValuationInput{}, fmt.Errorf("valuations not sent since %s", v.SentThrough)
	}
	return in, nil
}

// Valuation is valuation(key='p_ffo_fy1'): a workbook series on the bars, close ÷ k for a multiple (per_close) and
// k ÷ close for a yield (over_close). A negative k is a reading (a loss-making name's P/E, a PEG on falling growth,
// a negative yield), as viz shows it, and so is a yield's k of 0 (a name that pays nothing yields 0). No reading where
// k is missing or not finite, a multiple's k is 0 (close ÷ 0), or the close isn't above 0. The bars carry
// the inputs (OHLCV.Valuations, loaded by the alert checker, the Scanner and condition history); without them, or
// without the key, or past the hold, it is an error saying which. On a ratio's bars it is leg A's ÷ leg B's
// (ratioValuation).
func Valuation(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	key := strings.ToLower(strings.TrimSpace(paramString(params, "key", "")))
	if key == "" {
		return nil, errors.New("valuation needs a series key: valuation(key='p_ffo_fy1')")
	}
	n := data.Len()
	if v := data.Valuations; v != nil && v.Refused == "" && len(v.Legs) == 2 {
		return ratioValuation(v.Legs, key, n)
	}
	in, err := data.Valuations.input(key, n)
	if err != nil {
		return nil, err
	}
	return valuationOn(in, data.Close), nil
}

// valuationOn is the input's value on each close: close ÷ k (per_close) or k ÷ close (over_close), NaN where there is
// none.
func valuationOn(in ValuationInput, closes []float64) []float64 {
	out := make([]float64, len(closes))
	for i, c := range closes {
		k := in.K[i]
		if math.IsNaN(k) || math.IsInf(k, 0) || (k == 0 && in.Kind != ValuationOverClose) || !(c > 0) || math.IsInf(c, 0) {
			out[i] = math.NaN()
			continue
		}
		if in.Kind == ValuationOverClose {
			out[i] = k / c
		} else {
			out[i] = c / k
		}
	}
	return out
}

// ratioValuation is a ratio's valuation on its n bars: leg A's on its own closes ÷ leg B's on its own, as viz's
// ratioSeries divides them: no reading where A's is missing, or B's is missing or 0; a negative is a reading. A leg
// that can't be read refuses it, with the leg named.
func ratioValuation(legs []ValuationLeg, key string, n int) ([]float64, error) {
	var vals [2][]float64
	for i, leg := range legs[:2] {
		in, err := leg.Valuations.input(key, n)
		if err == nil && len(leg.Close) != n {
			err = fmt.Errorf("%s isn't aligned to these bars", key)
		}
		if err != nil {
			return nil, fmt.Errorf("%s: %w", legNames[i], err)
		}
		vals[i] = valuationOn(in, leg.Close)
	}
	out := make([]float64, n)
	for i := range out {
		a, b := vals[0][i], vals[1][i]
		if math.IsNaN(a) || math.IsInf(a, 0) || math.IsNaN(b) || math.IsInf(b, 0) || b == 0 {
			out[i] = math.NaN()
			continue
		}
		out[i] = a / b
	}
	return out, nil
}

// ValuationKind is the kind of key's series on these bars (a ratio's: its first leg's), "" when they carry none.
func (v *Valuations) ValuationKind(key string) string {
	if v == nil {
		return ""
	}
	if len(v.Legs) > 0 {
		return v.Legs[0].Valuations.ValuationKind(key)
	}
	return v.Inputs[key].Kind
}

// isHourlyTimeframe: the timeframe names hourly bars ("hourly", "1h", "60m"…).
func isHourlyTimeframe(tf string) bool {
	switch strings.ToLower(strings.TrimSpace(tf)) {
	case "hourly", "hour", "1h", "1hr", "60m":
		return true
	}
	return false
}

// valuationPeriod is the period a bar of the timeframe dated day covers: [day, day] on daily bars, its Monday-to-Sunday
// week on weekly bars, its calendar month on monthly bars.
func valuationPeriod(tf string, day int64) (from, to int64) {
	switch strings.ToLower(strings.TrimSpace(tf)) {
	case "weekly", "week", "1wk", "1w":
		monday := weekEndingFridayDay(day) - 4
		return monday, monday + 6
	case "monthly", "month", "1mo", "1m":
		y, m, _ := civilFromDays(day)
		first := daysFromCivil(y, m, 1)
		return first, first + int64(monthDays(int(y), m)) - 1
	}
	return day, day
}

// AlignValuations lines what viz sent for a name up with bars of the timeframe ("daily", "weekly", "monthly";
// "hourly" is refused), for the keys asked for (nil: every key sent). sent nil: the name isn't a workbook name. The
// bars' dates are read from Dates (their first 10 characters) or Days; a bar without one has no k.
func AlignValuations(sent *ValuationSent, data *OHLCV, timeframe string, keys []string) *Valuations {
	n := data.Len()
	if isHourlyTimeframe(timeframe) {
		return &Valuations{Refused: ErrValuationHourly.Error(), StaleFrom: n}
	}
	if sent == nil {
		return &Valuations{StaleFrom: n}
	}
	v := &Valuations{Sent: true, Inputs: map[string]ValuationInput{}, EstimatesAsOf: sent.EstimatesAsOf, StaleFrom: n}
	if keys == nil {
		for key := range sent.Series {
			keys = append(keys, key)
		}
		sort.Strings(keys)
	}
	var wanted []string
	for _, key := range keys {
		if s, ok := sent.Series[key]; ok && len(s.K) == len(sent.Days) {
			wanted = append(wanted, key)
		}
	}
	days := sent.Days
	through, ok := parseDay(sent.SentThrough)
	if !ok && len(days) > 0 {
		through = int64(days[len(days)-1])
	}
	v.SentThrough = sent.SentThrough
	if v.SentThrough == "" && len(days) > 0 {
		v.SentThrough, _ = dayString(through)
	}
	// last is the index of the last day sent on or before `through`; -1 when none.
	last := sort.Search(len(days), func(j int) bool { return int64(days[j]) > through }) - 1

	// at[i] is the index into days whose k bar i takes, or -1.
	at := make([]int, n)
	dates := data.DateStrings()
	for i := range at {
		at[i] = -1
		if len(days) == 0 || dates == nil {
			continue
		}
		s := dates[i]
		if len(s) > 10 {
			s = s[:10]
		}
		day, ok := parseDay(s)
		if !ok {
			continue
		}
		if day > through {
			if day > through+ValuationHoldDays {
				if v.StaleFrom == n {
					v.StaleFrom = i
				}
				continue
			}
			at[i] = last // the last k sent, held
			continue
		}
		from, to := valuationPeriod(timeframe, day)
		to = min(to, through)
		j := sort.Search(len(days), func(j int) bool { return int64(days[j]) > to }) - 1
		if j >= 0 && int64(days[j]) >= from {
			at[i] = j
		}
	}
	for _, key := range wanted {
		s := sent.Series[key]
		k := make([]float64, n)
		for i, j := range at {
			if j < 0 {
				k[i] = math.NaN()
			} else {
				k[i] = s.K[j]
			}
		}
		v.Inputs[key] = ValuationInput{Kind: s.Kind, K: k}
	}
	return v
}
