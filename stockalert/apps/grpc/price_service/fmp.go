package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"time"

	"stockalert/calendar"
)

const fmpBaseURL = "https://financialmodelingprep.com/api/v3"

// fmpFetcher is the interface for fetching price data (real API or mock for tests).
type fmpFetcher interface {
	FetchDaily(ctx context.Context, ticker string, limit int) ([]dailyRow, error)
	FetchHourly(ctx context.Context, ticker string) ([]hourlyRow, error)
}

// fmpClient calls the Financial Modeling Prep API for historical prices.
type fmpClient struct {
	apiKey string
	client *http.Client
}

func newFMPClient(apiKey string) *fmpClient {
	return &fmpClient{
		apiKey: apiKey,
		client: &http.Client{Timeout: 15 * time.Second},
	}
}

type dailyRow struct {
	Date   string  `json:"date"`
	Open   float64 `json:"open"`
	High   float64 `json:"high"`
	Low    float64 `json:"low"`
	Close  float64 `json:"close"`
	Volume int64   `json:"volume"`
}

// Volume is float64 because FMP sometimes returns volume as a float.
type hourlyRow struct {
	Date   string  `json:"date"`
	Open   float64 `json:"open"`
	High   float64 `json:"high"`
	Low    float64 `json:"low"`
	Close  float64 `json:"close"`
	Volume float64 `json:"volume"`
}

// QuoteExchanges asks FMP's batch quote for symbols and gives the exchange it
// names for each one it knows (INDEX, FOREX, CRYPTO, NASDAQ, LSE …). A symbol it
// doesn't know is left out.
func (c *fmpClient) QuoteExchanges(ctx context.Context, symbols []string) (map[string]string, error) {
	if c.apiKey == "" {
		return nil, fmt.Errorf("FMP_API_KEY not set")
	}
	out := map[string]string{}
	if len(symbols) == 0 {
		return out, nil
	}
	parts := make([]string, len(symbols))
	for i, s := range symbols {
		parts[i] = url.PathEscape(s)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet,
		fmpBaseURL+"/quote/"+strings.Join(parts, ",")+"?"+url.Values{"apikey": {c.apiKey}}.Encode(), nil)
	if err != nil {
		return nil, err
	}
	resp, err := c.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("FMP API %s", resp.Status)
	}
	var rows []struct {
		Symbol   string `json:"symbol"`
		Exchange string `json:"exchange"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&rows); err != nil {
		// FMP answers a refusal (its bandwidth limit, a bad key) with an object.
		return nil, fmt.Errorf("FMP quote: %w", err)
	}
	for _, r := range rows {
		if r.Symbol != "" {
			out[strings.ToUpper(r.Symbol)] = strings.TrimSpace(r.Exchange)
		}
	}
	return out, nil
}

// FetchDaily fetches a ticker's last limit daily bars, or with limit 0 all of
// its history the database keeps: from calendar.HistoryStartDay (2003), since
// the endpoint without from gives 5 years.
func (c *fmpClient) FetchDaily(ctx context.Context, ticker string, limit int) ([]dailyRow, error) {
	if c.apiKey == "" {
		return nil, fmt.Errorf("FMP_API_KEY not set")
	}
	u, _ := url.Parse(fmpBaseURL + "/historical-price-full/" + url.PathEscape(ticker))
	q := u.Query()
	q.Set("apikey", c.apiKey)
	if limit > 0 {
		q.Set("timeseries", fmt.Sprintf("%d", limit))
	} else {
		q.Set("from", calendar.HistoryStartDay)
	}
	u.RawQuery = q.Encode()

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		return nil, err
	}
	resp, err := c.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("FMP API %s", resp.Status)
	}

	var out struct {
		Historical []dailyRow `json:"historical"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
		return nil, err
	}
	return out.Historical, nil
}

func (c *fmpClient) FetchHourly(ctx context.Context, ticker string) ([]hourlyRow, error) {
	if c.apiKey == "" {
		return nil, fmt.Errorf("FMP_API_KEY not set")
	}
	u, _ := url.Parse(fmpBaseURL + "/historical-chart/1hour/" + url.PathEscape(ticker))
	u.RawQuery = url.Values{"apikey": {c.apiKey}}.Encode()

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		return nil, err
	}
	resp, err := c.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("FMP API %s", resp.Status)
	}

	var rows []hourlyRow
	if err := json.NewDecoder(resp.Body).Decode(&rows); err != nil {
		return nil, err
	}
	return rows, nil
}

// FetchHourlyRange fetches a ticker's hourly candles between two days (FMP's
// from and to are dates, both included), newest first as FMP sends them, the
// candle still forming included. Its times are the exchange's local time
// (calendar.LocationFor). GetHourlyBars fills names with it.
func (c *fmpClient) FetchHourlyRange(ctx context.Context, ticker string, from, to time.Time) ([]hourlyRow, error) {
	if c.apiKey == "" {
		return nil, fmt.Errorf("FMP_API_KEY not set")
	}
	u, _ := url.Parse(fmpBaseURL + "/historical-chart/1hour/" + url.PathEscape(ticker))
	u.RawQuery = url.Values{
		"from":   {from.UTC().Format("2006-01-02")},
		"to":     {to.UTC().Format("2006-01-02")},
		"apikey": {c.apiKey},
	}.Encode()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		return nil, err
	}
	resp, err := c.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("FMP API %s", resp.Status)
	}
	var rows []hourlyRow
	if err := json.NewDecoder(resp.Body).Decode(&rows); err != nil {
		// FMP answers an error ("Limit Reach", a bad key) as an object, not a list.
		return nil, fmt.Errorf("FMP hourly answer for %s: %w", ticker, err)
	}
	return rows, nil
}
