package main

import (
	"context"
	"os"
	"sort"

	"github.com/jackc/pgx/v5/pgxpool"

	"stockalert/alert"
	"stockalert/calendar"
)

// The worker's schedule loop queues an hourly task for an open exchange only
// when some alert on it reads hourly bars, and the hourly run fetches only
// those alerts' tickers (apps/scheduler/internal/hourlyneed, built on
// alert.NeedsHourly / alert.ReadTickers). This file evaluates the same rule for
// every exchange in one query, so the Scheduler Status page shows which
// exchanges actually get hourly jobs and the Start button queues only those.

// hourlyAllTickers mirrors the worker's SCHEDULER_HOURLY_ALL_TICKERS switch,
// which turns the per-alert gate off. Both containers read the same .env.
func hourlyAllTickers() bool {
	v := os.Getenv("SCHEDULER_HOURLY_ALL_TICKERS")
	return v == "true" || v == "1"
}

// hourlyAlertRow is the slice of an alerts row the hourly rule reads.
type hourlyAlertRow struct {
	exchange    string
	timeframe   string
	conditions  []byte
	mixedParams []byte
	multiParams []byte
	isRatio     bool
	ticker      string
	ticker1     string
	ticker2     string
}

// exchangeHourlyNeed is what the worker's hourly gate sees for one exchange.
type exchangeHourlyNeed struct {
	alerts  int64           // alerts that read hourly bars
	tickers map[string]bool // distinct tickers an hourly run fetches
}

// hourlyNeedSummary is the hourly gate evaluated for every exchange.
type hourlyNeedSummary struct {
	bySymbol map[string]*exchangeHourlyNeed // keyed by calendar symbol
	// unscheduled counts alerts that read hourly bars but whose exchange is
	// blank or matches no calendar exchange, so no hourly job ever sees them.
	unscheduled int64
}

// tickersFor returns the number of tickers an hourly run on the exchange fetches.
func (s *hourlyNeedSummary) tickersFor(symbol string) int {
	if n := s.bySymbol[symbol]; n != nil {
		return len(n.tickers)
	}
	return 0
}

// alertsFor returns the number of alerts on the exchange that read hourly bars.
func (s *hourlyNeedSummary) alertsFor(symbol string) int64 {
	if n := s.bySymbol[symbol]; n != nil {
		return n.alerts
	}
	return 0
}

// needed reports whether the worker queues hourly jobs for the exchange. Same
// test as the worker's gate: at least one ticker to fetch.
func (s *hourlyNeedSummary) needed(symbol string) bool {
	return s.tickersFor(symbol) > 0
}

// exchangeSymbolIndex maps every spelling a job matches alerts.exchange against
// (calendar symbol and display name, exact match) to the calendar symbols that
// use it. Mirrors the worker, which loads an exchange's alerts with
// exchange = ANY([symbol, name]).
func exchangeSymbolIndex() map[string][]string {
	idx := make(map[string][]string, 2*len(calendar.ExchangeSchedules))
	add := func(spelling, sym string) {
		for _, s := range idx[spelling] {
			if s == sym {
				return
			}
		}
		idx[spelling] = append(idx[spelling], sym)
	}
	for sym, sched := range calendar.ExchangeSchedules {
		add(sym, sym)
		if sched.Name != "" {
			add(sched.Name, sym)
		}
	}
	for _, syms := range idx {
		sort.Strings(syms)
	}
	return idx
}

// summarizeHourlyNeed applies the hourly rule to every alert and groups the
// result by calendar exchange.
func summarizeHourlyNeed(rows []hourlyAlertRow) *hourlyNeedSummary {
	idx := exchangeSymbolIndex()
	out := &hourlyNeedSummary{bySymbol: map[string]*exchangeHourlyNeed{}}
	for _, r := range rows {
		if !alert.NeedsHourly(r.timeframe, r.conditions, r.mixedParams, r.multiParams) {
			continue
		}
		syms := idx[r.exchange]
		if len(syms) == 0 {
			out.unscheduled++
			continue
		}
		tickers := alert.ReadTickers(r.isRatio, r.ticker, r.ticker1, r.ticker2)
		for _, sym := range syms {
			n := out.bySymbol[sym]
			if n == nil {
				n = &exchangeHourlyNeed{tickers: map[string]bool{}}
				out.bySymbol[sym] = n
			}
			n.alerts++
			for _, t := range tickers {
				n.tickers[t] = true
			}
		}
	}
	return out
}

// loadHourlyNeed reads every alert once and evaluates the hourly rule.
func loadHourlyNeed(ctx context.Context, pool *pgxpool.Pool) (*hourlyNeedSummary, error) {
	rows, err := pool.Query(ctx, `
		SELECT COALESCE(exchange, ''), COALESCE(timeframe, ''),
		       conditions, mixed_timeframe_params, multi_timeframe_params,
		       COALESCE(is_ratio, false),
		       COALESCE(ticker, ''), COALESCE(ticker1, ''), COALESCE(ticker2, '')
		FROM alerts`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var all []hourlyAlertRow
	for rows.Next() {
		var r hourlyAlertRow
		if err := rows.Scan(&r.exchange, &r.timeframe, &r.conditions, &r.mixedParams, &r.multiParams,
			&r.isRatio, &r.ticker, &r.ticker1, &r.ticker2); err != nil {
			return nil, err
		}
		all = append(all, r)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return summarizeHourlyNeed(all), nil
}
