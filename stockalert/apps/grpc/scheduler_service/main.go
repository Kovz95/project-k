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
	_ "time/tzdata" // embed IANA timezone database for distroless/scratch containers

	"github.com/hibiken/asynq"
	"github.com/jackc/pgx/v5/pgxpool"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/health"
	healthpb "google.golang.org/grpc/health/grpc_health_v1"
	"google.golang.org/grpc/reflection"
	"google.golang.org/grpc/status"

	"stockalert/database"
	schedulerv1 "stockalert/gen/go/scheduler/v1"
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
				logger.Info("database connection established",
					"max_conns", cfg.MaxConns,
					"min_conns", cfg.MinConns,
				)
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
	logger := slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{
		Level: slog.LevelDebug,
	}))
	slog.SetDefault(logger)

	logger.Info("scheduler_service starting")

	dbURL := os.Getenv("DATABASE_URL")
	if dbURL == "" {
		logger.Error("DATABASE_URL is required")
		os.Exit(1)
	}

	redisAddr := os.Getenv("REDIS_ADDR")
	if redisAddr == "" {
		redisAddr = "localhost:6379"
	}
	logger.Debug("redis address resolved", "addr", redisAddr)

	port := os.Getenv("PORT")
	if port == "" {
		port = "50051"
	}
	logger.Debug("gRPC port resolved", "port", port)

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	logger.Info("connecting to database")
	pool, err := connectPool(ctx, dbURL, logger)
	if err != nil {
		logger.Error("failed to connect to database", "error", err)
		os.Exit(1)
	}
	defer pool.Close()

	migrated, err := database.RunMigrations(ctx, pool)
	if err != nil {
		logger.Error("failed to apply migrations", "error", err)
		os.Exit(1)
	}
	if len(migrated) > 0 {
		logger.Info("applied migrations", "versions", migrated)
	}

	logger.Info("connecting to Redis", "addr", redisAddr)
	redisOpt := asynq.RedisClientOpt{Addr: redisAddr}
	asynqClient := asynq.NewClient(redisOpt)
	defer asynqClient.Close()
	logger.Info("asynq client created")

	inspector := asynq.NewInspector(redisOpt)
	defer inspector.Close()
	logger.Info("asynq inspector created")

	grpcServer := grpc.NewServer(
		grpc.UnaryInterceptor(unaryLoggingInterceptor(logger)),
	)
	schedulerv1.RegisterSchedulerServiceServer(grpcServer, NewServer(pool, asynqClient, inspector, logger))
	logger.Info("SchedulerService registered")

	serviceName := schedulerv1.SchedulerService_ServiceDesc.ServiceName
	healthServer := health.NewServer()
	healthpb.RegisterHealthServer(grpcServer, healthServer)
	healthServer.SetServingStatus("", healthpb.HealthCheckResponse_SERVING)
	healthServer.SetServingStatus(serviceName, healthpb.HealthCheckResponse_SERVING)
	logger.Info("health server registered", "status", "SERVING")

	// Readiness: reflect real DB reachability in the health status.
	healthCtx, healthCancel := context.WithCancel(ctx)
	defer healthCancel()
	go monitorDBHealth(healthCtx, pool, healthServer, serviceName, logger)

	reflection.Register(grpcServer)
	logger.Debug("gRPC server reflection enabled")

	lis, err := net.Listen("tcp", fmt.Sprintf(":%s", port))
	if err != nil {
		logger.Error("failed to listen", "port", port, "error", err)
		os.Exit(1)
	}

	sigCh := make(chan os.Signal, 1)
	signal.Notify(sigCh, syscall.SIGINT, syscall.SIGTERM)

	go func() {
		sig := <-sigCh
		logger.Info("shutdown signal received, stopping gracefully", "signal", sig.String())
		healthCancel()
		healthServer.SetServingStatus("", healthpb.HealthCheckResponse_NOT_SERVING)
		healthServer.SetServingStatus(serviceName, healthpb.HealthCheckResponse_NOT_SERVING)
		logger.Debug("health status set to NOT_SERVING")
		grpcServer.GracefulStop()
		logger.Info("gRPC server stopped")
	}()

	logger.Info("scheduler_service ready", "port", port)
	if err := grpcServer.Serve(lis); err != nil {
		logger.Error("gRPC serve error", "error", err)
		os.Exit(1)
	}
}

// unaryLoggingInterceptor logs the method, duration, and result code for every unary RPC.
func unaryLoggingInterceptor(logger *slog.Logger) grpc.UnaryServerInterceptor {
	return func(
		ctx context.Context,
		req any,
		info *grpc.UnaryServerInfo,
		handler grpc.UnaryHandler,
	) (any, error) {
		start := time.Now()
		logger.Debug("gRPC request received", "method", info.FullMethod)

		resp, err := handler(ctx, req)

		dur := time.Since(start)
		code := codes.OK
		if err != nil {
			code = status.Code(err)
		}

		logFn := logger.Info
		if err != nil {
			logFn = logger.Warn
		}
		logFn("gRPC request completed",
			"method", info.FullMethod,
			"code", code.String(),
			"duration_ms", dur.Milliseconds(),
			"error", err,
		)
		return resp, err
	}
}
