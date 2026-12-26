package main

import (
	"context"
	"strings"
	"time"

	alertpkg "stockalert/alert"
	db "stockalert/database/generated"
	"stockalert/expr"
	pricev1 "stockalert/gen/go/price/v1"
	"stockalert/indicator"

	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/known/timestamppb"
)

// responseAnalogIndicators are the operands whose value is explained by
// GetResponseAnalogs (they all share one computation, see indicator/response_analog.go).
var responseAnalogIndicators = map[string]bool{
	"ind_response_pctile": true, "ind_response_ratio": true, "ind_leg_price_pct": true,
	"ind_leg_move": true, "ind_leg_bars": true, "ind_leg_dir": true, "ind_leg_analogs": true,
}

// GetResponseAnalogs returns, for one ticker and one condition containing an
// ind_response_* / ind_leg_* operand, the current indicator leg and every
// historical analog leg the latest bar's value was compared against.
func (s *Server) GetResponseAnalogs(ctx context.Context, req *pricev1.GetResponseAnalogsRequest) (resp *pricev1.GetResponseAnalogsResponse, err error) {
	defer func() {
		if r := recover(); r != nil {
			resp = &pricev1.GetResponseAnalogsResponse{ErrorMessage: "internal error computing response analogs"}
			err = nil
		}
	}()

	ticker := strings.TrimSpace(req.GetTicker())
	if ticker == "" {
		return &pricev1.GetResponseAnalogsResponse{ErrorMessage: "ticker is required"}, nil
	}
	cond := strings.TrimSpace(req.GetCondition())
	if cond == "" {
		return &pricev1.GetResponseAnalogsResponse{ErrorMessage: "condition is required"}, nil
	}

	// Find the ind_* operand in the condition.
	ops, perr := expr.ExtractIndicatorOperands([]string{cond})
	if perr != nil {
		return &pricev1.GetResponseAnalogsResponse{ErrorMessage: "could not parse condition: " + perr.Error()}, nil
	}
	var op *expr.Operand
	for _, o := range ops {
		if responseAnalogIndicators[strings.ToLower(o.Indicator)] {
			op = o
			break
		}
	}
	if op == nil {
		return &pricev1.GetResponseAnalogsResponse{ErrorMessage: "condition has no ind_response_* / ind_leg_* operand"}, nil
	}

	key := timeframeEnumToKey(req.GetTimeframe())

	conn, err := s.pool.Acquire(ctx)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "failed to acquire connection: %v", err)
	}
	defer conn.Release()
	q := db.New(conn)

	// Load the bars the operand needs for its whole-history value, as RunScan
	// does (its zigzag runs from the first bar: every stored bar).
	ctx = context.WithValue(ctx, scanNeedKey{}, alertpkg.ConditionsNeed([]string{cond}, nil, key, 0))
	data := s.loadOHLCVForKey(ctx, q, ticker, key)
	if data == nil || data.Len() == 0 {
		return &pricev1.GetResponseAnalogsResponse{ErrorMessage: "no price data for " + ticker}, nil
	}
	times, ok := parseSeriesTimes(data.Dates, key)
	if !ok || len(times) != data.Len() {
		return &pricev1.GetResponseAnalogsResponse{ErrorMessage: "could not parse bar times for " + ticker}, nil
	}

	// Resolve the operand's params the way the evaluator does: nested operand
	// params become computed series under "_computed_<key>".
	eval := expr.NewEvaluator(indicator.NewDefaultRegistry())
	ctxMap := map[string]interface{}{"ticker": ticker}
	params := make(map[string]interface{}, len(op.Params)+1)
	inputLabel := "close"
	for k, v := range op.Params {
		if nested, isOp := v.(*expr.Operand); isOp {
			series, cerr := eval.ComputeOperandSeries(data, nested, ctxMap)
			if cerr != nil {
				return &pricev1.GetResponseAnalogsResponse{ErrorMessage: "could not compute " + expr.OperandLabel(nested) + ": " + cerr.Error()}, nil
			}
			params["_computed_"+k] = series
			if k == "input" {
				inputLabel = expr.OperandLabel(nested)
			}
			continue
		}
		params[k] = v
		if k == "input" {
			if s, isStr := v.(string); isStr {
				inputLabel = strings.ToLower(s)
			}
		}
	}

	// Explain the requested bar (the scan's match date) rather than the latest
	// one, so a lookback match is explained at the bar it matched on.
	at := -1
	if want := strings.TrimSpace(req.GetBarTime()); want != "" {
		at = barIndexForTime(data.Dates, want, key)
		if at < 0 {
			return &pricev1.GetResponseAnalogsResponse{ErrorMessage: "no bar on or before " + want + " for " + ticker}, nil
		}
	}
	d := indicator.ResponseAnalogDetailAt(data, params, at)
	if d == nil {
		return &pricev1.GetResponseAnalogsResponse{ErrorMessage: "not enough data to establish an indicator leg for " + ticker}, nil
	}

	ts := func(i int) *timestamppb.Timestamp {
		if i < 0 || i >= len(times) {
			return nil
		}
		return timestamppb.New(times[i])
	}
	out := &pricev1.GetResponseAnalogsResponse{
		Label:          expr.OperandLabel(op),
		InputLabel:     inputLabel,
		Reversal:       d.Reversal,
		History:        int32(d.History),
		Direction:      int32(d.Dir),
		LegStartTime:   ts(d.LegStart),
		BarTime:        ts(d.Bar),
		IndicatorMove:  d.Move,
		Bars:           int32(d.Bars),
		PricePct:       d.PricePct,
		Pctile:         d.Pctile,
		Ratio:          d.Ratio,
		MedianResponse: d.Median,
		MinAnalogs:     int32(d.MinAnalogs),
		Analogs:        make([]*pricev1.AnalogLeg, 0, len(d.Analogs)),
	}
	for _, a := range d.Analogs {
		out.Analogs = append(out.Analogs, &pricev1.AnalogLeg{
			StartTime:     ts(a.Start),
			EndTime:       ts(a.End),
			SampleTime:    ts(a.Sample),
			IndicatorMove: a.IndMove,
			Bars:          int32(a.End - a.Start),
			SampleBars:    int32(a.Sample - a.Start),
			ResponsePct:   a.RespPct,
			FullPct:       a.FullPct,
		})
	}
	return out, nil
}

// barIndexForTime resolves a requested bar time to an index into dates (the
// last bar on or before it): date-only comparison for daily/weekly/monthly,
// exact instant for hourly. Returns -1 when no bar is on or before the time.
func barIndexForTime(dates []string, want, timeframeKey string) int {
	if len(dates) == 0 {
		return -1
	}
	norm := func(s string) string {
		if timeframeKey == "hourly" {
			if t, err := time.Parse(time.RFC3339, s); err == nil {
				return t.UTC().Format(time.RFC3339)
			}
			return s
		}
		if len(s) >= 10 {
			return s[:10]
		}
		return s
	}
	w := norm(want)
	for i := len(dates) - 1; i >= 0; i-- {
		if norm(dates[i]) <= w {
			return i
		}
	}
	return -1
}
