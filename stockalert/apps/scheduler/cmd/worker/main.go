// Package main implements the Asynq worker that processes scheduled
// price update and alert check tasks.
package main

import (
	"context"
	"errors"
	"log/slog"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"syscall"
	"time"
	_ "time/tzdata" // embed IANA timezone database for distroless/scratch containers

	"github.com/hibiken/asynq"
	"github.com/jackc/pgx/v5/pgxpool"

	"stockalert/alert"
	"stockalert/calendar"
	"stockalert/database"
	db "stockalert/database/generated"
	"stockalert/discord"
	"stockalert/inbox"
	"stockalert/indicator"

	"stockalert/apps/scheduler/internal/config"
	"stockalert/apps/scheduler/internal/handler"
	"stockalert/apps/scheduler/internal/hourlyneed"
	"stockalert/apps/scheduler/internal/price"
	"stockalert/apps/scheduler/internal/schedule"
	"stockalert/apps/scheduler/internal/status"
	"stockalert/apps/scheduler/internal/tasks"
)

const (
	dbConnectRetries = 30
	dbConnectBackoff = 2 * time.Second
)

// maskSecret masks a secret string, showing only the first 4 chars.
func maskSecret(s string) string {
	if len(s) <= 4 {
		return "****"
	}
	return s[:4] + "****"
}

// envInt32 reads an int32 from env, returning def on empty/invalid input.
func envInt32(key string, def int32) int32 {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 {
			return int32(n)
		}
	}
	return def
}

func main() {
	logger := slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelDebug}))
	slog.SetDefault(logger)

	cfg := config.Load()
	if cfg.DatabaseURL == "" {
		logger.Error("DATABASE_URL is required")
		os.Exit(1)
	}

	logger.Info("worker initializing",
		"redis_addr", cfg.RedisAddr,
		"database_url", maskSecret(cfg.DatabaseURL),
		"fmp_api_key", maskSecret(cfg.FMPAPIKey),
		"job_timeout", cfg.JobTimeout().String(),
		"shadow_mode", cfg.ShadowMode,
		"fmp_daily_concurrency", cfg.FMPDailyConcurrency,
		"fmp_weekly_concurrency", cfg.FMPWeeklyConcurrency,
		"fmp_hourly_concurrency", cfg.FMPHourlyConcurrency,
		"discord_webhook_daily_set", cfg.DiscordWebhookDaily != "",
		"discord_webhook_weekly_set", cfg.DiscordWebhookWeekly != "",
		"discord_webhook_hourly_set", cfg.DiscordWebhookHourly != "",
	)

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	// Size the pool from env (POSTGRES_POOL_MAX/MIN) with modest defaults so the
	// combined connection count across all binaries stays under Postgres's
	// default max_connections (100).
	poolCfg, err := pgxpool.ParseConfig(cfg.DatabaseURL)
	if err != nil {
		logger.Error("failed to parse database URL", "error", err)
		os.Exit(1)
	}
	maxConns := envInt32("POSTGRES_POOL_MAX", 10)
	minConns := envInt32("POSTGRES_POOL_MIN", 2)
	if minConns > maxConns {
		minConns = maxConns
	}
	poolCfg.MaxConns = maxConns
	poolCfg.MinConns = minConns
	logger.Info("database pool configured", "max_conns", poolCfg.MaxConns, "min_conns", poolCfg.MinConns)

	var pool *pgxpool.Pool
	for attempt := 1; attempt <= dbConnectRetries; attempt++ {
		var err error
		pool, err = pgxpool.NewWithConfig(ctx, poolCfg)
		if err != nil {
			logger.Warn("database connect failed",
				"attempt", attempt,
				"max_attempts", dbConnectRetries,
				"error", err,
			)
			if attempt == dbConnectRetries {
				logger.Error("database connection exhausted retries", "error", err)
				os.Exit(1)
			}
			time.Sleep(dbConnectBackoff)
			continue
		}
		if err := pool.Ping(ctx); err != nil {
			pool.Close()
			logger.Warn("database ping failed",
				"attempt", attempt,
				"max_attempts", dbConnectRetries,
				"error", err,
			)
			if attempt == dbConnectRetries {
				logger.Error("database ping exhausted retries", "error", err)
				os.Exit(1)
			}
			time.Sleep(dbConnectBackoff)
			continue
		}
		break
	}
	defer pool.Close()

	poolStats := pool.Stat()
	logger.Info("database connected",
		"max_conns", poolStats.MaxConns(),
		"total_conns", poolStats.TotalConns(),
	)

	migrated, err := database.RunMigrations(ctx, pool)
	if err != nil {
		logger.Error("failed to apply migrations", "error", err)
		os.Exit(1)
	}
	if len(migrated) > 0 {
		logger.Info("applied migrations", "versions", migrated)
	}

	queries := db.New(pool)

	// Router loads config from DB; create with background load
	router, err := discord.NewRouter(ctx, queries)
	if err != nil {
		logger.Warn("discord router init error, using defaults", "error", err)
	}

	registry := indicator.NewDefaultRegistry()
	checker := alert.NewChecker(queries, registry)
	// Decide "already triggered today" on the exchange's local calendar day.
	checker.SetExchangeLocationFunc(calendar.LocationFor)
	notifier := discord.NewNotifier()
	// The app's Discord switches (Stock Alerts › Discord): checked before each
	// alert batch and status message.
	notifier.Delivery = discord.NewDeliveryGate(queries, discord.DefaultDeliveryTTL, logger)
	accum := discord.NewAccumulator(notifier)
	fmpClient := price.NewFMPClient(cfg.FMPAPIKey)
	updater := price.NewUpdater(queries, fmpClient, logger, cfg.FMPDailyConcurrency, cfg.FMPWeeklyConcurrency, cfg.FMPMonthlyConcurrency, cfg.FMPHourlyConcurrency)
	statusMgr := status.NewManager(queries, logger)

	portfolioResolver := discord.NewPortfolioResolver(pool, discord.DefaultResolverTTL, logger)
	customChannelResolver := discord.NewCustomChannelResolver(pool, discord.DefaultResolverTTL, logger)
	tickerChannelResolver := discord.NewTickerChannelResolver(pool, discord.DefaultResolverTTL, logger)

	common := &handler.Common{
		Queries:          queries,
		Checker:          checker,
		Router:           router,
		Accum:            accum,
		Notifier:         notifier,
		Updater:          updater,
		Status:           statusMgr,
		Logger:           logger,
		JobTimeout:       cfg.JobTimeout(),
		Portfolios:       portfolioResolver,
		CustomChannels:   customChannelResolver,
		TickerChannels:   tickerChannelResolver,
		WebhookDaily:     cfg.DiscordWebhookDaily,
		WebhookWeekly:    cfg.DiscordWebhookWeekly,
		WebhookMonthly:   cfg.DiscordWebhookMonthly,
		WebhookHourly:    cfg.DiscordWebhookHourly,
		ShadowDir:        "",
		HourlyAllTickers: cfg.HourlyAllTickers,
	}
	// In-app channels (docs/IN_APP_ALERT_CHANNELS_PLAN.md): on unless
	// INBOX_ENABLED=false, independent of DISCORD_SEND_ENABLED.
	if inbox.Enabled() {
		common.Inbox = inbox.NewPoolSink(pool, logger)
		// Status events for "System" channels: stored only where a channel
		// has a system rule.
		common.System = inbox.NewSystemRecorder(inbox.NewStore(pool, logger), logger)
	} else {
		logger.Info("in-app inbox disabled (INBOX_ENABLED=false)")
	}
	if cfg.ShadowMode {
		common.ShadowDir = cfg.ShadowOutputDir
		logger.Info("shadow mode enabled", "output_dir", common.ShadowDir)
	}

	asynqClient := asynq.NewClient(asynq.RedisClientOpt{Addr: cfg.RedisAddr})
	defer asynqClient.Close()

	concurrency := cfg.Concurrency
	if concurrency < 1 {
		concurrency = 1
	}
	logger.Info("worker concurrency", "concurrency", concurrency)
	srv := asynq.NewServer(
		asynq.RedisClientOpt{Addr: cfg.RedisAddr},
		asynq.Config{
			Concurrency: concurrency,
			LogLevel:    asynq.InfoLevel,
			// A job waiting for FMP to publish the session's daily bar
			// (handler.ErrSessionBarMissing) re-runs on a fixed delay; any other
			// failure keeps asynq's exponential backoff.
			RetryDelayFunc: func(n int, err error, t *asynq.Task) time.Duration {
				if errors.Is(err, handler.ErrSessionBarMissing) {
					return handler.SessionBarRecheckDelay
				}
				return asynq.DefaultRetryDelayFunc(n, err, t)
			},
			// One queue per cadence so each can be paused/resumed independently
			// (per-cadence Start/Stop). Weighted (non-strict) priority: all three
			// drain concurrently, hourly gets proportionally more worker slots
			// since it is the most time-sensitive. Without this map asynq would
			// only process the implicit "default" queue and ignore these entirely.
			Queues: map[string]int{
				tasks.QueueHourly:  3,
				tasks.QueueDaily:   2,
				tasks.QueueWeekly:  1,
				tasks.QueueMonthly: 1,
			},
		},
	)

	mux := asynq.NewServeMux()
	mux.Handle(tasks.TypeDaily, handler.NewDailyHandler(common))
	mux.Handle(tasks.TypeWeekly, handler.NewWeeklyHandler(common))
	mux.Handle(tasks.TypeMonthly, handler.NewMonthlyHandler(common))
	mux.Handle(tasks.TypeHourly, handler.NewHourlyHandler(common))
	logger.Info("registered handlers", "task_types", []string{"daily", "weekly", "monthly", "hourly"})

	go func() {
		if err := srv.Run(mux); err != nil {
			logger.Error("asynq server error", "error", err)
		}
	}()

	sched := schedule.New(asynqClient, logger, cfg.FMPAPIKey, fmpClient)
	if cfg.HourlyAllTickers {
		logger.Info("hourly: fetching every ticker on open exchanges (SCHEDULER_HOURLY_ALL_TICKERS)")
	} else {
		// No hourly task (and no FMP calls) for exchanges where no alert needs hourly bars.
		sched.SetHourlyGate(func(ctx context.Context, exchange string) bool {
			need, err := hourlyneed.Tickers(ctx, queries, exchange)
			if err != nil {
				logger.Warn("hourly gate: alert lookup failed, scheduling anyway", "exchange", exchange, "error", err)
				return true
			}
			return len(need) > 0
		})
	}
	sched.Start(ctx)

	// Once a month, slowly, every ticker's stored price history against FMP's: a
	// history FMP has adjusted (a split) is written again, with its weekly and
	// monthly bars. Its own FMP client, so the jobs keep their pace. The same loop
	// reads FMP's dividend calendar once a day and, with PRICE_BACKFILL, runs the
	// one-time whole-history backfill first.
	if cfg.HistoryCheck {
		checkFMP := price.NewFMPClientEvery(cfg.FMPAPIKey, price.HistoryCheckFMPInterval)
		go price.NewHistoryCheck(queries, checkFMP, logger).WithBackfill(cfg.PriceBackfill).Run(ctx)
	} else {
		logger.Info("price history check off (PRICE_HISTORY_CHECK)")
	}

	// Once a session, the series viz reads that aren't listings (US indices, FX
	// rates, crypto), and once a week the listings' quote currencies, each on
	// an FMP client of its own at one request a second.
	if cfg.ReferencePrices {
		refFMP := price.NewFMPClientEvery(cfg.FMPAPIKey, price.HistoryCheckFMPInterval)
		refUpdater := price.NewUpdater(queries, refFMP, logger, 2, 2, 2, 2)
		go price.NewReferencePrices(queries, refFMP, refUpdater, logger).Run(ctx)
		// Names viz asked for that FMP has and no listing holds (kept.go): their own
		// FMP client, so a fill never waits behind the reference loop's requests.
		keptFMP := price.NewFMPClientEvery(cfg.FMPAPIKey, price.HistoryCheckFMPInterval)
		keptUpdater := price.NewUpdater(queries, keptFMP, logger, 2, 2, 2, 2)
		go price.NewKeptSeries(price.PgKeptStore{Pool: pool}, queries, keptUpdater, logger).Run(ctx)
	} else {
		logger.Info("reference prices off (REFERENCE_PRICES)")
	}

	jobTypes := []string{"daily", "weekly", "monthly", "hourly"}
	for _, jt := range jobTypes {
		logger.Info("worker starting", "job_type", jt)
		common.NotifyWorkerLifecycle(jt, "start")
	}
	// In-app System channels get one event for every cadence.
	common.System.Record(ctx, inbox.WorkerLifecycle(true))

	// A missing per-cadence status webhook fails silently: statusNotifierFor returns
	// nil, so no start/complete/skipped messages are ever sent for that cadence.
	// Surface every gap — log each missing one, and post a single warning to a
	// channel that IS configured so it's visible without reading worker logs.
	cadenceWebhooks := []struct {
		label string // "Daily" / "Weekly" / "Hourly"
		env   string // env var name
		url   string
	}{
		{"Daily", "DISCORD_WEBHOOK_DAILY", cfg.DiscordWebhookDaily},
		{"Weekly", "DISCORD_WEBHOOK_WEEKLY", cfg.DiscordWebhookWeekly},
		{"Monthly", "DISCORD_WEBHOOK_MONTHLY", cfg.DiscordWebhookMonthly},
		{"Hourly", "DISCORD_WEBHOOK_HOURLY", cfg.DiscordWebhookHourly},
	}
	missingList, configuredURL := "", ""
	for _, c := range cadenceWebhooks {
		if c.url == "" {
			logger.Warn("status webhook not configured — no status messages will be sent for this cadence",
				"cadence", c.label, "env", c.env)
			if missingList != "" {
				missingList += ", "
			}
			missingList += c.label + " (" + c.env + ")"
		} else if configuredURL == "" {
			configuredURL = c.url
		}
	}
	if missingList != "" {
		if configuredURL != "" {
			msg := "⚠️ **Status webhook(s) not configured** — no alert-check messages will be sent for: " +
				missingList + ". Set the env var(s) and restart the worker."
			if err := notifier.SendMessage(configuredURL, msg); err != nil {
				logger.Warn("failed to send missing-webhook warning", "error", err)
			}
		} else {
			logger.Warn("all status webhooks are empty — no status messages will be sent for any cadence, and no channel is available to surface this")
		}
	}

	sig := make(chan os.Signal, 1)
	signal.Notify(sig, syscall.SIGINT, syscall.SIGTERM)
	received := <-sig

	logger.Info("shutting down worker", "signal", received.String())
	sched.Stop()
	for _, jt := range jobTypes {
		common.NotifyWorkerLifecycle(jt, "stop")
	}
	common.System.Record(ctx, inbox.WorkerLifecycle(false))
	srv.Shutdown()
}
