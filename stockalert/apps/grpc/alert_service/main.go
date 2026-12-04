package main

import (
	"context"
	"fmt"
	"log/slog"
	"net"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"google.golang.org/grpc"
	"google.golang.org/grpc/health"
	healthpb "google.golang.org/grpc/health/grpc_health_v1"
	"google.golang.org/grpc/reflection"

	"stockalert/alert"
	"stockalert/calendar"
	"stockalert/database"
	db "stockalert/database/generated"
	"stockalert/discord"
	alertv1 "stockalert/gen/go/alert/v1"
	"stockalert/inbox"
	"stockalert/indicator"
)

const (
	dbConnectRetries  = 30
	dbConnectBackoff  = 2 * time.Second
	healthCheckEvery  = 10 * time.Second
	healthPingTimeout = 5 * time.Second
)

// envInt32 reads an int32 from env, returning def on empty/invalid input.
func envInt32(key string, def int32) int32 {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 {
			return int32(n)
		}
	}
	return def
}

// connectPool builds a sized pgxpool config (POSTGRES_POOL_MAX/MIN) and connects
// with retry + initial Ping, mirroring the worker's startup resilience so a
// transient Postgres blip at boot doesn't crash the service.
func connectPool(ctx context.Context, dsn string) (*pgxpool.Pool, error) {
	cfg, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		return nil, err
	}
	maxConns := envInt32("POSTGRES_POOL_MAX", 10)
	minConns := envInt32("POSTGRES_POOL_MIN", 2)
	if minConns > maxConns {
		minConns = maxConns
	}
	cfg.MaxConns = maxConns
	cfg.MinConns = minConns

	var pool *pgxpool.Pool
	for attempt := 1; attempt <= dbConnectRetries; attempt++ {
		pool, err = pgxpool.NewWithConfig(ctx, cfg)
		if err == nil {
			if err = pool.Ping(ctx); err == nil {
				slog.Info("database connected", "max_conns", cfg.MaxConns, "min_conns", cfg.MinConns)
				return pool, nil
			}
			pool.Close()
		}
		slog.Warn("database connect failed", "attempt", attempt, "max_attempts", dbConnectRetries, "error", err)
		if attempt == dbConnectRetries {
			break
		}
		time.Sleep(dbConnectBackoff)
	}
	return nil, err
}

// monitorDBHealth flips the gRPC health status to SERVING/NOT_SERVING based on a
// periodic pool.Ping so readiness reflects real DB reachability. Stops when ctx
// is cancelled (shutdown).
func monitorDBHealth(ctx context.Context, pool *pgxpool.Pool, hs *health.Server, service string) {
	ticker := time.NewTicker(healthCheckEvery)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			pingCtx, cancel := context.WithTimeout(ctx, healthPingTimeout)
			err := pool.Ping(pingCtx)
			cancel()
			st := healthpb.HealthCheckResponse_SERVING
			if err != nil {
				st = healthpb.HealthCheckResponse_NOT_SERVING
				slog.Warn("health: database ping failed, marking NOT_SERVING", "error", err)
			}
			hs.SetServingStatus("", st)
			hs.SetServingStatus(service, st)
		}
	}
}

func main() {
	slog.SetDefault(slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelInfo})))

	dbURL := os.Getenv("DATABASE_URL")
	if dbURL == "" {
		slog.Error("DATABASE_URL is required")
		os.Exit(1)
	}

	port := os.Getenv("PORT")
	if port == "" {
		port = "50051"
	}

	fmpAPIKey := os.Getenv("FMP_API_KEY")
	if fmpAPIKey == "" {
		slog.Warn("FMP_API_KEY not set — EvaluateExchange price updates will fail")
	}

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	pool, err := connectPool(ctx, dbURL)
	if err != nil {
		slog.Error("failed to connect to database", "error", err)
		os.Exit(1)
	}
	defer pool.Close()

	// Fatal on failure: serving against a schema the code doesn't expect is
	// worse than not starting. Concurrent services serialise on an advisory
	// lock, so whichever wins applies and the rest see the work already done.
	migrated, err := database.RunMigrations(ctx, pool)
	if err != nil {
		slog.Error("failed to apply migrations", "error", err)
		os.Exit(1)
	}
	if len(migrated) > 0 {
		slog.Info("applied migrations", "versions", migrated)
	}

	queries := db.New(pool)

	// Alert evaluation dependencies
	registry := indicator.NewDefaultRegistry()
	checker := alert.NewChecker(queries, registry)
	// Decide "already triggered today" on the exchange's local calendar day.
	checker.SetExchangeLocationFunc(calendar.LocationFor)

	router, err := discord.NewRouter(ctx, queries)
	if err != nil {
		slog.Warn("discord router init failed, using defaults", "error", err)
	}
	notifier := discord.NewNotifier()
	// The app's Discord switches (Stock Alerts › Discord) apply to
	// EvaluateExchange's sends too.
	notifier.Delivery = discord.NewDeliveryGate(queries, discord.DefaultDeliveryTTL, slog.Default())
	accum := discord.NewAccumulator(notifier)

	// Price updater (nil-safe: EvaluateExchange returns an error if apiKey is missing)
	var updater *priceUpdater
	if fmpAPIKey != "" {
		fmp := newFMPClient(fmpAPIKey)
		updater = newPriceUpdater(pool, queries, fmp)
	}

	// In-app channels (docs/IN_APP_ALERT_CHANNELS_PLAN.md): on unless
	// INBOX_ENABLED=false. Left as a nil interface when off.
	var inboxSink inbox.Sink
	if inbox.Enabled() {
		inboxSink = inbox.NewPoolSink(pool, slog.Default())
	} else {
		slog.Info("in-app inbox disabled (INBOX_ENABLED=false)")
	}

	grpcServer := grpc.NewServer()
	alertv1.RegisterAlertServiceServer(grpcServer, NewServer(pool, checker, router, accum, inboxSink, updater))

	serviceName := alertv1.AlertService_ServiceDesc.ServiceName
	healthServer := health.NewServer()
	healthpb.RegisterHealthServer(grpcServer, healthServer)
	healthServer.SetServingStatus("", healthpb.HealthCheckResponse_SERVING)
	healthServer.SetServingStatus(serviceName, healthpb.HealthCheckResponse_SERVING)

	// Readiness: reflect real DB reachability in the health status.
	healthCtx, healthCancel := context.WithCancel(ctx)
	defer healthCancel()
	go monitorDBHealth(healthCtx, pool, healthServer, serviceName)

	reflection.Register(grpcServer)

	lis, err := net.Listen("tcp", fmt.Sprintf(":%s", port))
	if err != nil {
		slog.Error("failed to listen", "error", err)
		os.Exit(1)
	}

	sigCh := make(chan os.Signal, 1)
	signal.Notify(sigCh, syscall.SIGINT, syscall.SIGTERM)

	go func() {
		sig := <-sigCh
		slog.Info("received signal, shutting down", "signal", sig.String())
		healthCancel()
		healthServer.SetServingStatus("", healthpb.HealthCheckResponse_NOT_SERVING)
		healthServer.SetServingStatus(serviceName, healthpb.HealthCheckResponse_NOT_SERVING)
		grpcServer.GracefulStop()
	}()

	slog.Info("alert_service listening", "port", port)
	if err := grpcServer.Serve(lis); err != nil {
		slog.Error("failed to serve", "error", err)
		os.Exit(1)
	}
}
