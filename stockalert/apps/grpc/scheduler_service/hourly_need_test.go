package main

import (
	"context"
	"log/slog"
	"testing"

	"stockalert/calendar"

	schedulerv1 "stockalert/gen/go/scheduler/v1"
)

func sampleHourlyAlerts() []hourlyAlertRow {
	return []hourlyAlertRow{
		// NYSE: an hourly alert, the same ticker again, a daily alert with an
		// _hourly operand stored under the display name, an hourly ratio, and a
		// plain daily alert that must not count.
		{exchange: calendar.ExchangeNYSE, timeframe: "1h", ticker: "AAPL"},
		{exchange: calendar.ExchangeNYSE, timeframe: "hourly", ticker: "AAPL"},
		{exchange: "New York Stock Exchange", timeframe: "1d", ticker: "MSFT",
			conditions: []byte(`["Close[-1] > sma(20)_hourly[-1]"]`)},
		{exchange: calendar.ExchangeNYSE, timeframe: "1h", isRatio: true, ticker1: "SPY", ticker2: "QQQ"},
		{exchange: calendar.ExchangeNYSE, timeframe: "1d", ticker: "IBM",
			conditions: []byte(`["rsi(14)[-1] < 30"]`)},
		// NASDAQ: only a daily alert, plus an hourly alert with no ticker (no
		// ticker to fetch, so the worker's gate stays closed).
		{exchange: calendar.ExchangeNASDAQ, timeframe: "1d", ticker: "NVDA"},
		{exchange: calendar.ExchangeNASDAQ, timeframe: "1h"},
		// Hourly alerts no job will ever see, and a blank-exchange daily alert
		// that doesn't read hourly bars at all.
		{exchange: "", timeframe: "1h", ticker: "O"},
		{exchange: "Mars Exchange", timeframe: "1h", ticker: "XYZ"},
		{exchange: "", timeframe: "1d", ticker: "SPG"},
	}
}

func TestSummarizeHourlyNeed(t *testing.T) {
	s := summarizeHourlyNeed(sampleHourlyAlerts())

	if got := s.tickersFor(calendar.ExchangeNYSE); got != 4 {
		t.Errorf("NYSE tickers = %d, want 4 (AAPL, MSFT, SPY, QQQ)", got)
	}
	if got := s.alertsFor(calendar.ExchangeNYSE); got != 4 {
		t.Errorf("NYSE hourly alerts = %d, want 4", got)
	}
	if !s.needed(calendar.ExchangeNYSE) {
		t.Error("NYSE should need hourly")
	}

	if s.needed(calendar.ExchangeNASDAQ) {
		t.Error("NASDAQ has no hourly ticker to fetch and should not need hourly")
	}
	if got := s.alertsFor(calendar.ExchangeNASDAQ); got != 1 {
		t.Errorf("NASDAQ hourly alerts = %d, want 1 (the tickerless one)", got)
	}

	if s.needed("XLON") || s.tickersFor("XLON") != 0 || s.alertsFor("XLON") != 0 {
		t.Error("exchange with no alerts should be empty")
	}

	if s.unscheduled != 2 {
		t.Errorf("unscheduled = %d, want 2 (blank + unknown exchange)", s.unscheduled)
	}
}

func TestApplyHourlyNeed(t *testing.T) {
	newRows := func() []*schedulerv1.ExchangeScheduleRow {
		return []*schedulerv1.ExchangeScheduleRow{
			{Symbol: calendar.ExchangeNYSE, Exchange: "New York Stock Exchange", IsOpen: true,
				NextRunEt: "10:40 AM", NextRunUnix: 1796917200, TimeRemainingSeconds: 600, StocksExpected: 2000, AlertsTied: 2},
			{Symbol: calendar.ExchangeNASDAQ, Exchange: "NASDAQ", IsOpen: true,
				NextRunEt: "10:40 AM", NextRunUnix: 1796917200, TimeRemainingSeconds: 600, StocksExpected: 3000, AlertsTied: 0},
		}
	}
	need := summarizeHourlyNeed(sampleHourlyAlerts())

	t.Run("gated", func(t *testing.T) {
		rows := newRows()
		applyHourlyNeed(rows, need, false)
		nyse, nasdaq := rows[0], rows[1]
		if !nyse.HourlyNeeded || nyse.HourlyTickersNeeded != 4 || nyse.StocksExpected != 4 || nyse.AlertsTied != 4 {
			t.Errorf("NYSE row = needed %v tickers %d stocks %d alerts %d, want true/4/4/4",
				nyse.HourlyNeeded, nyse.HourlyTickersNeeded, nyse.StocksExpected, nyse.AlertsTied)
		}
		if nyse.NextRunEt != "10:40 AM" || nyse.NextRunUnix != 1796917200 || nyse.TimeRemainingSeconds != 600 {
			t.Errorf("NYSE next run cleared: %q %d", nyse.NextRunEt, nyse.TimeRemainingSeconds)
		}
		if nasdaq.HourlyNeeded || nasdaq.StocksExpected != 0 {
			t.Errorf("NASDAQ row = needed %v stocks %d, want false/0", nasdaq.HourlyNeeded, nasdaq.StocksExpected)
		}
		if nasdaq.NextRunEt != "" || nasdaq.NextRunUnix != 0 || nasdaq.TimeRemainingSeconds != 0 {
			t.Errorf("NASDAQ idle row should have no next run: %q %d", nasdaq.NextRunEt, nasdaq.TimeRemainingSeconds)
		}
	})

	t.Run("all tickers mode", func(t *testing.T) {
		rows := newRows()
		applyHourlyNeed(rows, need, true)
		nasdaq := rows[1]
		if !nasdaq.HourlyNeeded || nasdaq.StocksExpected != 3000 || nasdaq.NextRunEt == "" {
			t.Errorf("all-tickers NASDAQ = needed %v stocks %d next %q, want true/3000/kept",
				nasdaq.HourlyNeeded, nasdaq.StocksExpected, nasdaq.NextRunEt)
		}
	})

	t.Run("lookup failed", func(t *testing.T) {
		rows := newRows()
		applyHourlyNeed(rows, nil, false)
		for _, r := range rows {
			if !r.HourlyNeeded || r.NextRunEt == "" {
				t.Errorf("%s: failed lookup should leave the row scheduled", r.Symbol)
			}
		}
		if rows[0].StocksExpected != 2000 || rows[0].AlertsTied != 2 {
			t.Error("failed lookup should leave counts untouched")
		}
	})
}

func TestCountUnscheduledAlerts(t *testing.T) {
	m := map[string]int64{
		calendar.ExchangeNYSE:     3,
		"New York Stock Exchange": 2,
		"":                        4,
		"Mars Exchange":           1,
	}
	if got := countUnscheduledAlerts(m); got != 5 {
		t.Errorf("unscheduled = %d, want 5", got)
	}
}

func TestLookupCountIgnoresBlankName(t *testing.T) {
	m := map[string]int64{"": 7}
	if got := lookupCount(m, "XYZ", ""); got != 0 {
		t.Errorf("blank-name lookup = %d, want 0", got)
	}
}

func TestHourlyGateSkipped(t *testing.T) {
	s := &Server{logger: slog.Default()}
	ctx := context.Background()
	if s.hourlyGate(ctx, "daily") != nil {
		t.Error("daily-only Start should not gate")
	}
	// No pool: can't look alerts up, so queue every open exchange (worker does
	// the same when its lookup fails).
	if s.hourlyGate(ctx, "hourly") != nil {
		t.Error("no pool should mean no gate")
	}
	t.Setenv("SCHEDULER_HOURLY_ALL_TICKERS", "true")
	if !hourlyAllTickers() {
		t.Error("SCHEDULER_HOURLY_ALL_TICKERS=true not honoured")
	}
	if s.hourlyGate(ctx, "") != nil {
		t.Error("all-tickers mode should not gate")
	}
}
