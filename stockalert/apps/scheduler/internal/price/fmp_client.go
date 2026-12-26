package price

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"

	"stockalert/calendar"
)

var fmpBaseURL = "https://financialmodelingprep.com/api/v3" // a var for tests

// FMPFetcher is the interface for fetching price data (real API or mock for tests).
type FMPFetcher interface {
	FetchDaily(ctx context.Context, ticker string, limit int) ([]DailyRow, error)
	// FetchDailyRange returns the daily bars from `from` through `to` ("2006-01-02";
	// an empty `to` means up to the newest bar).
	FetchDailyRange(ctx context.Context, ticker, from, to string) ([]DailyRow, error)
	FetchHourly(ctx context.Context, ticker string) ([]HourlyRow, error)
	// FetchDividends returns a ticker's whole dividend history.
	FetchDividends(ctx context.Context, ticker string) ([]DividendRow, error)
	// FetchDividendCalendar returns every dividend with an ex-dividend date from
	// `from` through `to`, on every market.
	FetchDividendCalendar(ctx context.Context, from, to string) ([]DividendRow, error)
}

// historyFrom is the `from` of a whole-history download: the database's first
// day (calendar.HistoryStartDay, 2003), not FMP's first bar, which is older for
// some names. FetchDailyRange(ctx, t, historyFrom, "") is all of a ticker's
// history the database keeps. FMP's endpoint without a `from` gives only the
// last five years.
const historyFrom = calendar.HistoryStartDay

// ErrFMPRefused wraps an answer that refuses the account rather than one
// request: a 429 still there after the retries, a 401 or 403, or an
// "Error Message" body (a bad key, a call outside the plan, or the plan's
// bandwidth limit, which FMP counts over 30 days and which the daily jobs share).
// A long pass stops at it rather than keep asking for every ticker
// (HistoryCheck.pauseIfRefused).
var ErrFMPRefused = errors.New("FMP refused the request")

// FMPClient calls the Financial Modeling Prep API for historical prices.
// It applies a global rate limit (min interval between requests) and retries on 429.
type FMPClient struct {
	apiKey      string
	client      *http.Client
	mu          sync.Mutex
	lastRequest time.Time
	minInterval time.Duration
}

// NewFMPClient creates an FMP API client with rate limiting and 429 retry.
// Min interval between requests is read from FMP_MIN_INTERVAL_MS (default 200ms = 5 req/s, ~300/min).
func NewFMPClient(apiKey string) *FMPClient {
	interval := 200 * time.Millisecond
	if s := os.Getenv("FMP_MIN_INTERVAL_MS"); s != "" {
		if ms, err := strconv.Atoi(strings.TrimSpace(s)); err == nil && ms > 0 {
			interval = time.Duration(ms) * time.Millisecond
		}
	}
	return NewFMPClientEvery(apiKey, interval)
}

// NewFMPClientEvery is an FMP client with its own pace: at most one request per
// interval. The price history check uses one, slower than the jobs' client, so
// it never takes their turns.
func NewFMPClientEvery(apiKey string, interval time.Duration) *FMPClient {
	return &FMPClient{
		apiKey:      apiKey,
		client:      &http.Client{Timeout: 30 * time.Second}, // a whole history is up to ~1 MB gzipped
		minInterval: interval,
	}
}

func (c *FMPClient) rateLimit() {
	c.mu.Lock()
	defer c.mu.Unlock()
	if elapsed := time.Since(c.lastRequest); elapsed < c.minInterval {
		time.Sleep(c.minInterval - elapsed)
	}
	c.lastRequest = time.Now()
}

// DailyRow is one day of OHLCV from FMP historical-price-full.
type DailyRow struct {
	Date   string  `json:"date"`
	Open   float64 `json:"open"`
	High   float64 `json:"high"`
	Low    float64 `json:"low"`
	Close  float64 `json:"close"`
	Volume int64   `json:"volume"`
}

// HourlyRow is one bar from FMP historical-chart/1hour.
// Volume is float64 because FMP sometimes returns volume as a float (e.g. 1111905.34).
type HourlyRow struct {
	Date   string  `json:"date"`
	Open   float64 `json:"open"`
	High   float64 `json:"high"`
	Low    float64 `json:"low"`
	Close  float64 `json:"close"`
	Volume float64 `json:"volume"`
}

// FetchDaily fetches daily historical prices for a ticker (up to limit days).
func (c *FMPClient) FetchDaily(ctx context.Context, ticker string, limit int) ([]DailyRow, error) {
	q := url.Values{}
	if limit > 0 {
		q.Set("timeseries", fmt.Sprintf("%d", limit)) // FMP: timeseries = number of days
	}
	return c.fetchDaily(ctx, ticker, q)
}

// FetchDailyRange fetches the daily bars from `from` through `to` (empty: the newest).
func (c *FMPClient) FetchDailyRange(ctx context.Context, ticker, from, to string) ([]DailyRow, error) {
	q := url.Values{}
	q.Set("from", from)
	if to != "" {
		q.Set("to", to)
	}
	return c.fetchDaily(ctx, ticker, q)
}

func (c *FMPClient) fetchDaily(ctx context.Context, ticker string, q url.Values) ([]DailyRow, error) {
	var out struct {
		Historical   []DailyRow `json:"historical"`
		ErrorMessage string     `json:"Error Message"`
	}
	if err := c.getJSON(ctx, "/historical-price-full/"+url.PathEscape(ticker), q, &out); err != nil {
		return nil, err
	}
	if out.ErrorMessage != "" {
		return nil, fmt.Errorf("%w: %s", ErrFMPRefused, out.ErrorMessage)
	}
	if len(out.Historical) == 0 {
		return nil, nil
	}
	return out.Historical, nil
}

// DividendRow is one dividend from FMP: Date is the ex-dividend date,
// AdjDividend the amount adjusted for later splits (as FMP's bars are), Dividend
// the amount as declared. Symbol is set by the calendar only. FMP leaves an
// unknown date empty.
type DividendRow struct {
	Symbol          string  `json:"symbol"`
	Date            string  `json:"date"`
	AdjDividend     float64 `json:"adjDividend"`
	Dividend        float64 `json:"dividend"`
	RecordDate      string  `json:"recordDate"`
	PaymentDate     string  `json:"paymentDate"`
	DeclarationDate string  `json:"declarationDate"`
}

// FetchDividends returns a ticker's whole dividend history (none: nil).
func (c *FMPClient) FetchDividends(ctx context.Context, ticker string) ([]DividendRow, error) {
	var out struct {
		Historical   []DividendRow `json:"historical"`
		ErrorMessage string        `json:"Error Message"`
	}
	if err := c.getJSON(ctx, "/historical-price-full/stock_dividend/"+url.PathEscape(ticker), url.Values{}, &out); err != nil {
		return nil, err
	}
	if out.ErrorMessage != "" {
		return nil, fmt.Errorf("%w: %s", ErrFMPRefused, out.ErrorMessage)
	}
	return out.Historical, nil
}

// FetchDividendCalendar returns every dividend FMP lists with an ex-dividend
// date from `from` through `to` ("2006-01-02"), on every market, in one request.
func (c *FMPClient) FetchDividendCalendar(ctx context.Context, from, to string) ([]DividendRow, error) {
	var out []DividendRow
	err := c.getJSON(ctx, "/stock_dividend_calendar", url.Values{"from": {from}, "to": {to}}, &out)
	return out, err
}

// getJSON requests path (under fmpBaseURL) with q and decodes the JSON answer
// into out, on the client's pace, retrying a 429.
func (c *FMPClient) getJSON(ctx context.Context, path string, q url.Values, out any) error {
	if c.apiKey == "" {
		return fmt.Errorf("FMP_API_KEY not set")
	}
	u, _ := url.Parse(fmpBaseURL + path)
	q.Set("apikey", c.apiKey)
	u.RawQuery = q.Encode()

	const maxRetries = 3
	var lastErr error
	for attempt := 0; attempt < maxRetries; attempt++ {
		c.rateLimit()
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
		if err != nil {
			return err
		}
		resp, err := c.client.Do(req)
		if err != nil {
			lastErr = err
			continue
		}

		if resp.StatusCode == http.StatusTooManyRequests {
			backoff := c.parseFMPRetryAfter(resp)
			_ = resp.Body.Close()
			if attempt+1 < maxRetries && backoff > 0 {
				time.Sleep(backoff)
				continue
			}
			lastErr = fmt.Errorf("%w: 429 after %d tries", ErrFMPRefused, attempt+1)
			break
		}

		if resp.StatusCode != http.StatusOK {
			body, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
			_ = resp.Body.Close()
			lastErr = fmt.Errorf("FMP API %s %s", resp.Status, string(body))
			if resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden {
				lastErr = fmt.Errorf("%w: %s %s", ErrFMPRefused, resp.Status, string(body))
			}
			break
		}

		err = json.NewDecoder(resp.Body).Decode(out)
		_ = resp.Body.Close()
		return err
	}
	return lastErr
}

// FetchHourly fetches hourly (1h) historical chart for a ticker.
func (c *FMPClient) FetchHourly(ctx context.Context, ticker string) ([]HourlyRow, error) {
	if c.apiKey == "" {
		return nil, fmt.Errorf("FMP_API_KEY not set")
	}
	u, _ := url.Parse(fmpBaseURL + "/historical-chart/1hour/" + url.PathEscape(ticker))
	u.RawQuery = url.Values{"apikey": {c.apiKey}}.Encode()

	const maxRetries = 3
	var lastErr error
	for attempt := 0; attempt < maxRetries; attempt++ {
		c.rateLimit()
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
		if err != nil {
			return nil, err
		}
		resp, err := c.client.Do(req)
		if err != nil {
			lastErr = err
			continue
		}

		if resp.StatusCode == http.StatusTooManyRequests {
			backoff := c.parseFMPRetryAfter(resp)
			_ = resp.Body.Close()
			if attempt+1 < maxRetries && backoff > 0 {
				time.Sleep(backoff)
				continue
			}
			lastErr = fmt.Errorf("FMP API 429 rate limited after %d retries", attempt+1)
			break
		}

		if resp.StatusCode != http.StatusOK {
			body, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
			_ = resp.Body.Close()
			lastErr = fmt.Errorf("FMP API %s %s", resp.Status, string(body))
			break
		}

		var rows []HourlyRow
		if err := json.NewDecoder(resp.Body).Decode(&rows); err != nil {
			_ = resp.Body.Close()
			return nil, err
		}
		_ = resp.Body.Close()
		return rows, nil
	}
	return nil, lastErr
}

// parseFMPRetryAfter returns a backoff duration from 429 response (Retry-After header or default 60s).
func (c *FMPClient) parseFMPRetryAfter(resp *http.Response) time.Duration {
	if s := resp.Header.Get("Retry-After"); s != "" {
		if sec, err := strconv.ParseFloat(strings.TrimSpace(s), 64); err == nil && sec > 0 {
			return time.Duration(sec * float64(time.Second))
		}
	}
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 1024))
	var v struct {
		RetryAfter float64 `json:"retry_after"`
	}
	if json.Unmarshal(raw, &v) == nil && v.RetryAfter > 0 {
		return time.Duration(v.RetryAfter * float64(time.Second))
	}
	return 60 * time.Second
}
