package main

import (
	"context"
	"sort"
	"time"

	"stockalert/calendar"
	schedulerv1 "stockalert/gen/go/scheduler/v1"
)

// ListExchangeHours returns the regular trading session (open/close) for every
// exchange present in stock_metadata, expressed in both the exchange's local time
// and US Eastern (ET). Exchanges that hold stocks but have no calendar/session
// data are returned with supported=false so the UI can flag them.
func (s *Server) ListExchangeHours(ctx context.Context, _ *schedulerv1.ListExchangeHoursRequest) (*schedulerv1.ListExchangeHoursResponse, error) {
	now := time.Now()
	eastern, err := time.LoadLocation("America/New_York")
	if err != nil {
		eastern = time.FixedZone("EST", -5*3600)
	}

	// The universe is what we actually hold prices/alerts for: distinct exchanges
	// in stock_metadata. This is the "48" the user expects, and it surfaces any
	// exchange that has stocks but no calendar coverage.
	counts := fetchStockCounts(ctx, s.pool)
	exchanges := make([]string, 0, len(counts))
	for ex := range counts {
		exchanges = append(exchanges, ex)
	}
	sort.Strings(exchanges)

	rows := make([]*schedulerv1.ExchangeHoursRow, 0, len(exchanges))
	for _, ex := range exchanges {
		h := calendar.GetExchangeHours(ex, now)
		name := ex
		if sched, ok := calendar.ExchangeSchedules[ex]; ok && sched.Name != "" {
			name = sched.Name
		}
		// next_open_unix drives the UI countdown. It is only meaningful when the
		// market is closed but has a known schedule; 0 otherwise (open now /
		// unsupported), which the UI renders as "Open" / "—".
		var nextOpenUnix int64
		if h.Supported && !h.IsOpen {
			if nextOpen := calendar.GetNextOpen(ex, now); !nextOpen.IsZero() {
				nextOpenUnix = nextOpen.Unix()
			}
		}
		// Holiday / half-day status for today's local session (informational; is_open
		// already accounts for holidays). Only meaningful for supported exchanges.
		var day calendar.ExchangeDayInfo
		if h.Supported {
			day = calendar.ExchangeDayStatus(ex, now)
		}
		rows = append(rows, &schedulerv1.ExchangeHoursRow{
			Exchange:        ex,
			DisplayName:     name,
			Timezone:        h.Timezone,
			OpenLocal:       h.OpenLocal,
			CloseLocal:      h.CloseLocal,
			OpenEt:          h.OpenET,
			CloseEt:         h.CloseET,
			IsOpen:          h.IsOpen,
			Supported:       h.Supported,
			StockCount:      counts[ex],
			NextOpenUnix:    nextOpenUnix,
			IsHoliday:       day.IsHoliday,
			IsHalfDay:       day.IsHalfDay,
			EarlyCloseLocal: day.EarlyCloseLocal,
			EarlyCloseEt:    day.EarlyCloseET,
		})
	}

	s.logger.Info("ListExchangeHours: built rows",
		"exchange_count", len(rows),
		"now_et", now.In(eastern).Format(time.RFC3339),
	)

	return &schedulerv1.ListExchangeHoursResponse{
		Rows:        rows,
		ReferenceEt: now.In(eastern).Format("2006-01-02 3:04 PM") + " ET",
	}, nil
}
