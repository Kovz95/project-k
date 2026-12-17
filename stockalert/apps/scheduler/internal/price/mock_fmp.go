package price

import "context"

// MockFMP returns fixed data for integration tests.
type MockFMP struct {
	Daily     map[string][]DailyRow    // ticker -> rows
	Hourly    map[string][]HourlyRow   // ticker -> rows
	Dividends map[string][]DividendRow // ticker -> its dividend history
	Calendar  []DividendRow            // the dividend calendar, every market
}

// FetchDividends returns the ticker's mock dividend history.
func (m *MockFMP) FetchDividends(_ context.Context, ticker string) ([]DividendRow, error) {
	return m.Dividends[ticker], nil
}

// FetchDividendCalendar returns the mock calendar's rows with an ex-dividend
// date from `from` through `to`.
func (m *MockFMP) FetchDividendCalendar(_ context.Context, from, to string) ([]DividendRow, error) {
	var out []DividendRow
	for _, r := range m.Calendar {
		if r.Date >= from && r.Date <= to {
			out = append(out, r)
		}
	}
	return out, nil
}

// FetchDaily returns mock daily rows for the ticker, or nil if not set.
func (m *MockFMP) FetchDaily(_ context.Context, ticker string, limit int) ([]DailyRow, error) {
	if m.Daily == nil {
		return nil, nil
	}
	rows, ok := m.Daily[ticker]
	if !ok || len(rows) == 0 {
		return nil, nil
	}
	if limit > 0 && len(rows) > limit {
		rows = rows[:limit]
	}
	return rows, nil
}

// FetchDailyRange returns the ticker's mock daily rows dated from `from` through
// `to` (empty: no end), in the order they were given.
func (m *MockFMP) FetchDailyRange(_ context.Context, ticker, from, to string) ([]DailyRow, error) {
	var out []DailyRow
	for _, r := range m.Daily[ticker] {
		if r.Date >= from && (to == "" || r.Date <= to) {
			out = append(out, r)
		}
	}
	return out, nil
}

// FetchHourly returns mock hourly rows for the ticker, or nil if not set.
func (m *MockFMP) FetchHourly(_ context.Context, ticker string) ([]HourlyRow, error) {
	if m.Hourly == nil {
		return nil, nil
	}
	rows, ok := m.Hourly[ticker]
	if !ok {
		return nil, nil
	}
	return rows, nil
}
