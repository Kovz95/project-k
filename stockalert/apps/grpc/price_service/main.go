package main

import (
	"context"
	"fmt"
	"log"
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

	"stockalert/database"
	pricev1 "stockalert/gen/go/price/v1"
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
func connectPool(ctx context.Context, dsn string, logger *slog.Logger) (*pgxpool.Pool, error) {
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
				logger.Info("database connected", "max_conns", cfg.MaxConns, "min_conns", cfg.MinConns)
				return pool, nil
			}
			pool.Close()
		}
		logger.Warn("database connect failed", "attempt", attempt, "max_attempts", dbConnectRetries, "error", err)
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
func monitorDBHealth(ctx context.Context, pool *pgxpool.Pool, hs *health.Server, service string, logger *slog.Logger) {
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
				logger.Warn("health: database ping failed, marking NOT_SERVING", "error", err)
			}
			hs.SetServingStatus("", st)
			hs.SetServingStatus(service, st)
		}
	}
}

func main() {
	logger := slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelInfo}))

	dbURL := os.Getenv("DATABASE_URL")
	if dbURL == "" {
		log.Fatal("DATABASE_URL is required")
	}

	port := os.Getenv("PORT")
	if port == "" {
		port = "50051"
	}

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	pool, err := connectPool(ctx, dbURL, logger)
	if err != nil {
		log.Fatalf("failed to connect to database: %v", err)
	}
	defer pool.Close()

	migrated, err := database.RunMigrations(ctx, pool)
	if err != nil {
		log.Fatalf("failed to apply migrations: %v", err)
	}
	if len(migrated) > 0 {
		logger.Info("applied migrations", "versions", migrated)
	}

	fmpAPIKey := os.Getenv("FMP_API_KEY")
	fmpSet := fmpAPIKey != ""
	logger.Info("FMP client configured", "fmp_api_key_set", fmpSet)
	fmp := newFMPClient(fmpAPIKey)
	updater := newPriceUpdater(fmp, pool, logger)
	logger.Info("price updater initialized")

	grpcServer := grpc.NewServer(
		grpc.MaxRecvMsgSize(16*1024*1024),
		grpc.MaxSendMsgSize(16*1024*1024),
	)

	server := NewServer(pool, updater, logger)
	pricev1.RegisterPriceServiceServer(grpcServer, server)
	// GetBreadth's closes load in the background, ready for the first request.
	server.WarmBreadth()
	// Then the signals' record, which the Dashboard opens with.
	server.WarmSignals()

	serviceName := pricev1.PriceService_ServiceDesc.ServiceName
	healthServer := health.NewServer()
	healthpb.RegisterHealthServer(grpcServer, healthServer)
	healthServer.SetServingStatus("", healthpb.HealthCheckResponse_SERVING)
	healthServer.SetServingStatus(serviceName, healthpb.HealthCheckResponse_SERVING)

	// Readiness: reflect real DB reachability in the health status.
	healthCtx, healthCancel := context.WithCancel(ctx)
	defer healthCancel()
	go monitorDBHealth(healthCtx, pool, healthServer, serviceName, logger)

	reflection.Register(grpcServer)

	lis, err := net.Listen("tcp", fmt.Sprintf(":%s", port))
	if err != nil {
		log.Fatalf("failed to listen: %v", err)
	}

	sigCh := make(chan os.Signal, 1)
	signal.Notify(sigCh, syscall.SIGINT, syscall.SIGTERM)

	go func() {
		sig := <-sigCh
		logger.Info("shutting down", "signal", sig.String())
		healthCancel()
		healthServer.SetServingStatus("", healthpb.HealthCheckResponse_NOT_SERVING)
		healthServer.SetServingStatus(serviceName, healthpb.HealthCheckResponse_NOT_SERVING)
		grpcServer.GracefulStop()
	}()

	logger.Info("price_service listening", "port", port)
	if err := grpcServer.Serve(lis); err != nil {
		log.Fatalf("failed to serve: %v", err)
	}
}
