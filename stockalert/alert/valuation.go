package alert

import (
	"context"
	"errors"
	"fmt"
	"regexp"
	"sort"
	"strings"
	"time"

	db "stockalert/database/generated"
	"stockalert/expr"
	"stockalert/indicator"
)

// A workbook name's valuations (indicator/valuation.go, reit-viz/docs/valuation-alerts-and-lists-plan.md step V1):
// loaded once per run, in one query, for the names whose alerts read them, and attached to each timeframe's bars.
// Alerts that read no valuation pay nothing.

// ErrNoValuationData: the alert reads a valuation it can't read on its newest bar, so it is recorded as no data
// (CheckStats.NoData), like a missing series, never as a condition that silently didn't hold.
var ErrNoValuationData = errors.New("no valuation data")

// ConditionsValuationKeys is the valuation keys the conditions read, the mixed groups' included (expr.ValuationKeys).
func ConditionsValuationKeys(conditions []string, mixed *MixedTimeframeParams) []string {
	all := append([]string(nil), conditions...)
	if mixed != nil {
		for _, g := range mixed.TimeframeGroups {
			all = append(all, g.Conditions...)
		}
	}
	return expr.ValuationKeys(all)
}

// AlertValuationKeys is the valuation keys an alert reads (a ratio alert's are read on both legs: plan step V4); nil
// for one that reads none.
func AlertValuationKeys(a db.Alert) []string {
	raw := string(a.Conditions) + string(a.MixedTimeframeParams)
	if !strings.Contains(strings.ToLower(raw), expr.ValuationFunction) {
		return nil
	}
	conds, err := ExtractConditions(a.Conditions)
	if err != nil {
		conds = nil
	}
	var mixed *MixedTimeframeParams
	if HasMixedTimeframeGroups(a.MixedTimeframeParams) {
		if p, err := ParseMixedTimeframeParams(a.MixedTimeframeParams); err == nil {
			mixed = p
		}
	}
	return ConditionsValuationKeys(conds, mixed)
}

// LoadValuations reads what viz sent for the tickers, only the keys given (every key when none): one query. A ticker
// viz never sent is absent from the map (indicator.AlignValuations then says "not a workbook name").
func LoadValuations(ctx context.Context, q *db.Queries, tickers, keys []string) (map[string]*indicator.ValuationSent, error) {
	if len(tickers) == 0 {
		return map[string]*indicator.ValuationSent{}, nil
	}
	if keys == nil {
		keys = []string{}
	}
	rows, err := q.GetValuationInputsBatch(ctx, db.GetValuationInputsBatchParams{Tickers: tickers, Keys: keys})
	if err != nil {
		return nil, fmt.Errorf("load valuation inputs: %w", err)
	}
	return ValuationsFromRows(rows), nil
}

// ValuationsFromRows turns GetValuationInputsBatch's rows (one per name and series) into each name's inputs.
func ValuationsFromRows(rows []db.GetValuationInputsBatchRow) map[string]*indicator.ValuationSent {
	out := make(map[string]*indicator.ValuationSent)
	for _, r := range rows {
		s := out[r.Ticker]
		if s == nil {
			s = &indicator.ValuationSent{
				Days:          r.Days,
				EstimatesAsOf: pgDateString(r.EstimatesAsOf.Time, r.EstimatesAsOf.Valid),
				SentThrough:   pgDateString(r.SentThrough.Time, r.SentThrough.Valid),
				Series:        map[string]indicator.ValuationSeries{},
			}
			out[r.Ticker] = s
		}
		if r.Key.Valid {
			s.Series[r.Key.String] = indicator.ValuationSeries{Kind: r.Kind.String, K: r.K}
		}
	}
	return out
}

func pgDateString(t time.Time, valid bool) string {
	if !valid {
		return ""
	}
	return t.Format("2006-01-02")
}

// WithValuations is the bars with the name's inputs aligned to them (a copy: the bars themselves, which a cache may
// share, are left alone). sent nil: not a workbook name. loadErr: the inputs couldn't be read, which every reading
// says.
func WithValuations(data *indicator.OHLCV, sent *indicator.ValuationSent, timeframe string, keys []string, loadErr error) *indicator.OHLCV {
	if data == nil {
		return nil
	}
	c := *data
	if loadErr != nil {
		c.Valuations = &indicator.Valuations{Refused: "valuations couldn't be read: " + loadErr.Error(), StaleFrom: c.Len()}
		return &c
	}
	c.Valuations = indicator.AlignValuations(sent, &c, timeframe, keys)
	return &c
}

// valuationReasons are what valuation() says when it can't read a name's valuation on these bars
// (indicator/valuation.go): no data, never a broken condition. A ratio's leg names itself first ("second leg: …").
var valuationReasons = func() []*regexp.Regexp {
	const leg = `(?:(?:first|second) leg: )?`
	var out []*regexp.Regexp
	for _, re := range []string{
		regexp.QuoteMeta(indicator.ErrNotWorkbookName.Error()),
		regexp.QuoteMeta(indicator.ErrValuationRatio.Error()),
		regexp.QuoteMeta(indicator.ErrValuationHourly.Error()),
		`no [a-z0-9_]+ for this name`,
		`valuations not sent since [0-9-]+`,
		`[a-z0-9_]+ isn't aligned to these bars`,
		`valuations couldn't be read: [^;]*`,
	} {
		out = append(out, regexp.MustCompile(leg+re))
	}
	return out
}()

// ValuationNoData is why a condition couldn't read a valuation, from an evaluation's diagnostics; "" when none says.
func ValuationNoData(diags []string) string {
	var found []string
	seen := map[string]bool{}
	for _, d := range diags {
		for _, re := range valuationReasons {
			if m := re.FindString(d); m != "" && !seen[m] {
				seen[m] = true
				found = append(found, m)
			}
		}
	}
	sort.Strings(found)
	return strings.Join(found, "; ")
}
