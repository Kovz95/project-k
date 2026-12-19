package config

import (
	"os"
	"strconv"
	"time"
)

// Config holds env-based configuration for the worker.
type Config struct {
	DatabaseURL string
	RedisAddr   string
	FMPAPIKey   string

	// Discord webhooks (optional). If set, status notifications are sent.
	DiscordWebhookDaily   string
	DiscordWebhookWeekly  string
	DiscordWebhookMonthly string
	DiscordWebhookHourly  string

	JobTimeoutSec int

	// Concurrency is the number of tasks this worker process runs in parallel (Asynq concurrency).
	// Default 1 = one job at a time per process; increase for parallel exchange jobs.
	Concurrency int

	// FMPDailyConcurrency is how many FMP API calls run in parallel during daily price update.
	// Throughput is still capped by FMP client rate limit (FMP_MIN_INTERVAL_MS). Lower = safer for 429s.
	FMPDailyConcurrency int

	// FMPWeeklyConcurrency is how many FMP API calls run in parallel during weekly price update.
	// Weekly uses daily data from FMP then resamples; this limits parallel fetches.
	FMPWeeklyConcurrency int

	// FMPMonthlyConcurrency is how many FMP API calls run in parallel during monthly price update.
	// Monthly uses daily data from FMP then resamples; this limits parallel fetches.
	FMPMonthlyConcurrency int

	// FMPHourlyConcurrency is how many FMP API calls run in parallel during hourly price update.
	// Throughput is still capped by FMP client rate limit. Lower = safer for 429s.
	FMPHourlyConcurrency int

	// ShadowMode: when true, write alert trigger results to ShadowOutputDir for comparison with Python.
	ShadowMode bool

	// HourlyAllTickers: fetch hourly bars for every ticker on an open exchange
	// even when no alert needs them (old behaviour). Default false.
	HourlyAllTickers bool
	ShadowOutputDir  string

	// HistoryCheck: run the monthly price history check (price/history_check.go).
	// Default true; PRICE_HISTORY_CHECK=0 or false turns it off.
	HistoryCheck bool
	// PriceBackfill: once, every listed ticker's whole FMP history and dividends
	// (price/history_check.go, the backfill). Default false; PRICE_BACKFILL=1 or
	// true turns it on. It needs HistoryCheck, whose loop runs it.
	PriceBackfill bool
	// ReferencePrices: keep the series viz reads that aren't listings (indices,
	// FX, crypto) and the listings' quote currencies (price/reference.go).
	// Default true; REFERENCE_PRICES=0 or false turns it off.
	ReferencePrices bool
}

// Load reads configuration from environment variables.
func Load() *Config {
	c := &Config{
		DatabaseURL: os.Getenv("DATABASE_URL"),
		RedisAddr:   os.Getenv("REDIS_ADDR"),
		FMPAPIKey:   os.Getenv("FMP_API_KEY"),

		DiscordWebhookDaily:   os.Getenv("DISCORD_WEBHOOK_DAILY"),
		DiscordWebhookWeekly:  os.Getenv("DISCORD_WEBHOOK_WEEKLY"),
		DiscordWebhookMonthly: os.Getenv("DISCORD_WEBHOOK_MONTHLY"),
		DiscordWebhookHourly:  os.Getenv("DISCORD_WEBHOOK_HOURLY"),

		JobTimeoutSec:         900,
		Concurrency:           2,  // two jobs at a time per process by default
		FMPDailyConcurrency:   10, // parallel FMP fetches; client rate limit (FMP_MIN_INTERVAL_MS) caps throughput
		FMPWeeklyConcurrency:  10,
		FMPMonthlyConcurrency: 10,
		FMPHourlyConcurrency:  10,

		ShadowMode:       os.Getenv("SCHEDULER_SHADOW_MODE") == "true" || os.Getenv("SCHEDULER_SHADOW_MODE") == "1",
		HourlyAllTickers: os.Getenv("SCHEDULER_HOURLY_ALL_TICKERS") == "true" || os.Getenv("SCHEDULER_HOURLY_ALL_TICKERS") == "1",
		ShadowOutputDir:  os.Getenv("SCHEDULER_SHADOW_OUTPUT_DIR"),
		HistoryCheck:     os.Getenv("PRICE_HISTORY_CHECK") != "0" && os.Getenv("PRICE_HISTORY_CHECK") != "false",
		PriceBackfill:    os.Getenv("PRICE_BACKFILL") == "1" || os.Getenv("PRICE_BACKFILL") == "true",
		ReferencePrices:  os.Getenv("REFERENCE_PRICES") != "0" && os.Getenv("REFERENCE_PRICES") != "false",
	}
	if c.ShadowOutputDir == "" {
		c.ShadowOutputDir = "shadow_results"
	}
	if v := os.Getenv("SCHEDULER_JOB_TIMEOUT"); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n >= 60 {
			c.JobTimeoutSec = n
		}
	}
	if v := os.Getenv("SCHEDULER_CONCURRENCY"); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n >= 1 {
			c.Concurrency = n
		}
	}
	if v := os.Getenv("SCHEDULER_FMP_DAILY_CONCURRENCY"); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n >= 1 {
			c.FMPDailyConcurrency = n
		}
	}
	if v := os.Getenv("SCHEDULER_FMP_WEEKLY_CONCURRENCY"); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n >= 1 {
			c.FMPWeeklyConcurrency = n
		}
	}
	if v := os.Getenv("SCHEDULER_FMP_MONTHLY_CONCURRENCY"); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n >= 1 {
			c.FMPMonthlyConcurrency = n
		}
	}
	if v := os.Getenv("SCHEDULER_FMP_HOURLY_CONCURRENCY"); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n >= 1 {
			c.FMPHourlyConcurrency = n
		}
	}
	if c.JobTimeoutSec == 0 {
		c.JobTimeoutSec = 900
	}
	if c.RedisAddr == "" {
		c.RedisAddr = "localhost:6379"
	}
	return c
}

// JobTimeout returns the job timeout as a duration.
func (c *Config) JobTimeout() time.Duration {
	return time.Duration(c.JobTimeoutSec) * time.Second
}
