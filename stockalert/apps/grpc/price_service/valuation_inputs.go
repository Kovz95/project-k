package main

// Valuation inputs (reit-viz/docs/valuation-alerts-and-lists-plan.md step V1).
//
// viz sends, for each workbook name (its alert symbol) and series key, the figure the close is divided by on each
// day it has: k = close ÷ multiple (per_close) or yield × close (over_close). The engine's valuation(key='p_ffo_fy1')
// reads it on the alert's own bars (stockalert/indicator/valuation.go), so a valuation alert reads viz's series on
// every day viz sent and moves with the alert's own close after. Tables valuation_days and valuation_inputs
// (migration 032); nothing else writes them.
//
// PutValuationInputs writes a call's names in one transaction, each whole (a series it no longer sends is deleted);
// a name that fails validation is refused with the reason and the others are written. GetValuationInputs answers
// what is stored; GetValuationSeries the engine's valuation on the store's own bars, as the alert checker reads it.
//
// The Scanner, condition history and GetIndicatorSeries load the inputs once per call when their conditions read a
// valuation (withScanValuations); loadOHLCVForKey attaches them. A call that reads none pays nothing.

import (
	"context"
	"fmt"
	"math"
	"regexp"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/known/timestamppb"

	alertpkg "stockalert/alert"
	db "stockalert/database/generated"
	"stockalert/expr"
	pricev1 "stockalert/gen/go/price/v1"
	"stockalert/indicator"
)

const (
	valuationMaxNames  = 500 // names in one PutValuationInputs
	valuationMaxSeries = 64  // series of one name
)

var valuationKeyRe = regexp.MustCompile(`^[a-z0-9_]+$`)

// valuationWrite is one name as it will be stored.
type valuationWrite struct {
	ticker        string
	days          []int32
	estimatesAsOf pgtype.Date
	sentThrough   pgtype.Date
	digest        string
	series        []*pricev1.ValuationSeries
}

func parseValuationDate(field, s string) (pgtype.Date, error) {
	s = strings.TrimSpace(s)
	if s == "" {
		return pgtype.Date{}, nil
	}
	t, err := time.Parse("2006-01-02", s)
	if err != nil {
		return pgtype.Date{}, fmt.Errorf("%s %q isn't a YYYY-MM-DD date", field, s)
	}
	return pgtype.Date{Time: t, Valid: true}, nil
}

func dayOf(d int32) string { return time.Unix(int64(d)*86400, 0).UTC().Format("2006-01-02") }

// validateValuationName checks one name as viz sent it: a ticker, its days ascending, each series' key, kind and
// length. Pure, so it is tested without a database.
func validateValuationName(n *pricev1.ValuationName) (valuationWrite, error) {
	w := valuationWrite{ticker: strings.TrimSpace(n.GetTicker()), days: n.GetDays(), digest: n.GetDigest()}
	if w.ticker == "" {
		return w, fmt.Errorf("no ticker")
	}
	if len(w.days) == 0 {
		return w, fmt.Errorf("no days")
	}
	for i := 1; i < len(w.days); i++ {
		if w.days[i] <= w.days[i-1] {
			return w, fmt.Errorf("days aren't ascending: %s after %s", dayOf(w.days[i]), dayOf(w.days[i-1]))
		}
	}
	var err error
	if w.estimatesAsOf, err = parseValuationDate("estimates_as_of", n.GetEstimatesAsOf()); err != nil {
		return w, err
	}
	if w.sentThrough, err = parseValuationDate("sent_through", n.GetSentThrough()); err != nil {
		return w, err
	}
	last := dayOf(w.days[len(w.days)-1])
	if w.sentThrough.Valid && w.sentThrough.Time.Format("2006-01-02") < last {
		return w, fmt.Errorf("sent_through %s is before the last day sent, %s", w.sentThrough.Time.Format("2006-01-02"), last)
	}
	if len(n.GetSeries()) > valuationMaxSeries {
		return w, fmt.Errorf("%d series: at most %d a name", len(n.GetSeries()), valuationMaxSeries)
	}
	seen := map[string]bool{}
	for _, s := range n.GetSeries() {
		key := s.GetKey()
		switch {
		case !valuationKeyRe.MatchString(key):
			return w, fmt.Errorf("series key %q isn't lower-case letters, digits and _", key)
		case seen[key]:
			return w, fmt.Errorf("series %s sent twice", key)
		case s.GetKind() != indicator.ValuationPerClose && s.GetKind() != indicator.ValuationOverClose:
			return w, fmt.Errorf("series %s: kind %q isn't per_close or over_close", key, s.GetKind())
		case len(s.GetK()) != len(w.days):
			return w, fmt.Errorf("series %s: %d values for %d days", key, len(s.GetK()), len(w.days))
		}
		for i, k := range s.GetK() {
			if math.IsInf(k, 0) {
				return w, fmt.Errorf("series %s: an infinite value on %s (NaN is no value)", key, dayOf(w.days[i]))
			}
		}
		seen[key] = true
		w.series = append(w.series, s)
	}
	return w, nil
}

// planValuationPut sorts a call into the names to write, the tickers to remove and the refusals. Pure.
func planValuationPut(req *pricev1.PutValuationInputsRequest) (writes []valuationWrite, remove []string, refused []*pricev1.ValuationRefusal) {
	removing := map[string]bool{}
	for _, t := range req.GetRemoveTickers() {
		if t = strings.TrimSpace(t); t != "" {
			removing[t] = true
		}
	}
	sent := map[string]bool{}
	for _, n := range req.GetNames() {
		w, err := validateValuationName(n)
		switch {
		case err != nil:
			refused = append(refused, &pricev1.ValuationRefusal{Ticker: w.ticker, Reason: err.Error()})
		case sent[w.ticker]:
			refused = append(refused, &pricev1.ValuationRefusal{Ticker: w.ticker, Reason: "sent twice in one call"})
		case removing[w.ticker]:
			refused = append(refused, &pricev1.ValuationRefusal{Ticker: w.ticker, Reason: "both sent and in remove_tickers"})
			delete(removing, w.ticker)
		default:
			writes = append(writes, w)
		}
		sent[w.ticker] = true
	}
	for _, t := range req.GetRemoveTickers() {
		if t = strings.TrimSpace(t); removing[t] {
			remove = append(remove, t)
			delete(removing, t)
		}
	}
	return writes, remove, refused
}

// writeValuationName replaces one name's rows whole: its days, its series, and none it no longer sends.
func writeValuationName(ctx context.Context, q *db.Queries, w valuationWrite) (written, removed int, err error) {
	if err := q.UpsertValuationDays(ctx, db.UpsertValuationDaysParams{
		Ticker: w.ticker, Days: w.days, EstimatesAsOf: w.estimatesAsOf, SentThrough: w.sentThrough, Digest: w.digest,
	}); err != nil {
		return 0, 0, fmt.Errorf("%s: days: %w", w.ticker, err)
	}
	keys := make([]string, 0, len(w.series))
	for _, s := range w.series {
		keys = append(keys, s.GetKey())
	}
	n, err := q.DeleteValuationInputsNotIn(ctx, db.DeleteValuationInputsNotInParams{Ticker: w.ticker, Keys: keys})
	if err != nil {
		return 0, 0, fmt.Errorf("%s: old series: %w", w.ticker, err)
	}
	for _, s := range w.series {
		if err := q.UpsertValuationInput(ctx, db.UpsertValuationInputParams{
			Ticker: w.ticker, Key: s.GetKey(), Kind: s.GetKind(), K: s.GetK(),
		}); err != nil {
			return 0, 0, fmt.Errorf("%s: series %s: %w", w.ticker, s.GetKey(), err)
		}
	}
	return len(w.series), int(n), nil
}

func (s *Server) PutValuationInputs(ctx context.Context, req *pricev1.PutValuationInputsRequest) (*pricev1.PutValuationInputsResponse, error) {
	if len(req.GetNames()) > valuationMaxNames {
		return nil, status.Errorf(codes.InvalidArgument, "%d names: at most %d a call", len(req.GetNames()), valuationMaxNames)
	}
	writes, remove, refused := planValuationPut(req)
	resp := &pricev1.PutValuationInputsResponse{Refused: refused}
	if len(writes) == 0 && len(remove) == 0 {
		return resp, nil
	}
	err := pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		q := db.New(tx)
		for _, w := range writes {
			written, removed, err := writeValuationName(ctx, q, w)
			if err != nil {
				return err
			}
			resp.NamesWritten++
			resp.SeriesWritten += int32(written)
			resp.SeriesRemoved += int32(removed)
		}
		if len(remove) > 0 {
			n, err := q.DeleteValuationNames(ctx, remove)
			if err != nil {
				return fmt.Errorf("remove names: %w", err)
			}
			resp.NamesRemoved = int32(n)
		}
		return nil
	})
	if err != nil {
		return nil, status.Errorf(codes.Internal, "write valuation inputs: %v", err)
	}
	return resp, nil
}

func (s *Server) GetValuationInputs(ctx context.Context, req *pricev1.GetValuationInputsRequest) (*pricev1.GetValuationInputsResponse, error) {
	ticker := strings.TrimSpace(req.GetTicker())
	if ticker == "" {
		return nil, status.Error(codes.InvalidArgument, "ticker is required")
	}
	rows, err := db.New(s.pool).GetValuationInputsBatch(ctx, db.GetValuationInputsBatchParams{Tickers: []string{ticker}, Keys: []string{}})
	if err != nil {
		return nil, status.Errorf(codes.Internal, "read valuation inputs: %v", err)
	}
	if len(rows) == 0 {
		return &pricev1.GetValuationInputsResponse{}, nil
	}
	r0 := rows[0]
	name := &pricev1.ValuationName{
		Ticker:        r0.Ticker,
		Days:          r0.Days,
		EstimatesAsOf: pgDateText(r0.EstimatesAsOf),
		SentThrough:   pgDateText(r0.SentThrough),
		Digest:        r0.Digest,
	}
	for _, r := range rows {
		if r.Key.Valid {
			name.Series = append(name.Series, &pricev1.ValuationSeries{Key: r.Key.String, Kind: r.Kind.String, K: r.K})
		}
	}
	resp := &pricev1.GetValuationInputsResponse{Found: true, Name: name}
	if r0.UpdatedAt.Valid {
		resp.UpdatedAt = timestamppb.New(r0.UpdatedAt.Time)
	}
	return resp, nil
}

func pgDateText(d pgtype.Date) string {
	if !d.Valid {
		return ""
	}
	return d.Time.Format("2006-01-02")
}

// GetValuationSeries is the engine's valuation(key=…) on every bar the store holds of the name, as the alert checker
// reads it. Past the 7-day hold the values are those up to it, with the reason. With ticker2 it is the ratio's
// (ticker ÷ ticker2) on the ratio's bars, as a ratio alert reads it (plan step V4).
func (s *Server) GetValuationSeries(ctx context.Context, req *pricev1.GetValuationSeriesRequest) (*pricev1.GetValuationSeriesResponse, error) {
	ticker, key := strings.TrimSpace(req.GetTicker()), strings.ToLower(strings.TrimSpace(req.GetKey()))
	ticker2 := strings.TrimSpace(req.GetTicker2())
	fail := func(msg string) (*pricev1.GetValuationSeriesResponse, error) {
		return &pricev1.GetValuationSeriesResponse{ErrorMessage: msg}, nil
	}
	if ticker == "" {
		return fail("ticker is required")
	}
	if !valuationKeyRe.MatchString(key) {
		return fail(fmt.Sprintf("series key %q isn't lower-case letters, digits and _", key))
	}
	tf := timeframeEnumToKey(req.GetTimeframe())
	if tf == "hourly" {
		return fail(indicator.ErrValuationHourly.Error())
	}
	conn, err := s.pool.Acquire(ctx)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "failed to acquire connection: %v", err)
	}
	defer conn.Release()
	q := db.New(conn)
	tickers, name := []string{ticker}, ticker
	if ticker2 != "" {
		if ticker2 == ticker {
			return fail("a ratio needs two different tickers")
		}
		tickers, name = []string{ticker, ticker2}, ticker+"/"+ticker2
	}
	loadCtx := withScanValuations(context.WithValue(ctx, scanSinceKey{}, allHistorySince), q, tickers, []string{key})
	var data *indicator.OHLCV
	if ticker2 != "" {
		data = s.loadRatioOHLCVForKey(loadCtx, q, ticker, ticker2, tf)
	} else {
		data = s.loadOHLCVForKey(loadCtx, q, ticker, tf)
	}
	if data == nil || data.Len() == 0 {
		return fail("no " + tf + " price data for " + name)
	}
	return valuationSeriesOn(data, ticker, key), nil
}

// valuationSeriesOn is the response for bars with their inputs attached. Pure.
func valuationSeriesOn(data *indicator.OHLCV, ticker, key string) *pricev1.GetValuationSeriesResponse {
	resp := &pricev1.GetValuationSeriesResponse{}
	if v := data.Valuations; v != nil {
		resp.EstimatesAsOf, resp.SentThrough, resp.Kind = v.EstimatesAsOf, v.SentThrough, v.ValuationKind(key)
	}
	op, err := expr.ParseOperand(fmt.Sprintf("valuation(key='%s')", key))
	if err != nil {
		resp.ErrorMessage = err.Error()
		return resp
	}
	eval := expr.NewEvaluator(indicator.NewDefaultRegistry())
	ctxMap := map[string]interface{}{"ticker": ticker}
	values, err := eval.ComputeOperandSeries(data, op, ctxMap)
	if err != nil {
		resp.ErrorMessage = err.Error()
		// Not sent lately: what it read up to the hold.
		v := data.Valuations
		if v == nil || v.StaleFrom <= 0 || v.StaleFrom >= data.Len() {
			return resp
		}
		head, herr := eval.ComputeOperandSeries(data.Slice(v.StaleFrom), op, ctxMap)
		if herr != nil {
			return resp
		}
		values = append(head, make([]float64, data.Len()-len(head))...)
		for i := len(head); i < len(values); i++ {
			values[i] = math.NaN()
		}
	}
	dates := data.DateStrings()
	for i := range dates {
		if len(dates[i]) > 10 {
			dates[i] = dates[i][:10]
		}
	}
	resp.Dates, resp.Values = dates, values
	return resp
}

// scanValuationsKey carries the valuation inputs a call loaded (withScanValuations), which loadOHLCVForKey attaches
// to every name's bars.
type scanValuationsKey struct{}

type scanValuations struct {
	keys []string
	sent map[string]*indicator.ValuationSent
	err  error
}

// withScanValuations loads, in one query, the inputs of the keys given for the tickers, when there are keys: the
// conditions read a valuation. ctx as it is otherwise.
func withScanValuations(ctx context.Context, q *db.Queries, tickers, keys []string) context.Context {
	if len(keys) == 0 || len(tickers) == 0 {
		return ctx
	}
	sent, err := alertpkg.LoadValuations(ctx, q, tickers, keys)
	return context.WithValue(ctx, scanValuationsKey{}, &scanValuations{keys: keys, sent: sent, err: err})
}

// readTickers is the tickers a call on a name reads: the name, or a ratio's two legs (t2 set).
func readTickers(t1, t2 string) []string {
	if t2 == "" || t2 == t1 {
		return []string{t1}
	}
	return []string{t1, t2}
}

// withLoadedValuations attaches the call's inputs to a name's bars, when the call loaded some.
func withLoadedValuations(ctx context.Context, ticker, timeframeKey string, data *indicator.OHLCV) *indicator.OHLCV {
	v, ok := ctx.Value(scanValuationsKey{}).(*scanValuations)
	if !ok || data == nil {
		return data
	}
	return alertpkg.WithValuations(data, v.sent[ticker], timeframeKey, v.keys, v.err)
}
