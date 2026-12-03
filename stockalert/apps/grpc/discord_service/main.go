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
	db "stockalert/database/generated"
	discordv1 "stockalert/gen/go/discord/v1"
	inboxv1 "stockalert/gen/go/inbox/v1"
	"stockalert/inbox"
)

const (
	dbConnectRetries  = 30
	dbConnectBackoff  = 2 * time.Second
	healthCheckEvery  = 10 * time.Second
	healthPingTimeout = 5 * time.Second

	// Inbox retention: first prune a minute after start, then daily.
	inboxRetentionFirstRun = time.Minute
	inboxRetentionEvery    = 24 * time.Hour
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
				log.Printf("connected to database (max_conns=%d min_conns=%d)", cfg.MaxConns, cfg.MinConns)
				return pool, nil
			}
			pool.Close()
		}
		log.Printf("database connect failed (attempt %d/%d): %v", attempt, dbConnectRetries, err)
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
func monitorDBHealth(ctx context.Context, pool *pgxpool.Pool, hs *health.Server, services ...string) {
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
				log.Printf("health: database ping failed, marking NOT_SERVING: %v", err)
			}
			hs.SetServingStatus("", st)
			for _, svc := range services {
				hs.SetServingStatus(svc, st)
			}
		}
	}
}

func main() {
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

	pool, err := connectPool(ctx, dbURL)
	if err != nil {
		log.Fatalf("failed to connect to database: %v", err)
	}
	defer pool.Close()

	migrated, err := database.RunMigrations(ctx, pool)
	if err != nil {
		log.Fatalf("failed to apply migrations: %v", err)
	}
	if len(migrated) > 0 {
		log.Printf("applied migrations: %v", migrated)
	}

	grpcServer := grpc.NewServer()
	discordServer := NewServer(pool)
	discordv1.RegisterDiscordConfigServiceServer(grpcServer, discordServer)
	// In-app alert channels (docs/IN_APP_ALERT_CHANNELS_PLAN.md).
	inboxServer := NewInboxServer(pool, discordServer)
	inboxv1.RegisterInboxServiceServer(grpcServer, inboxServer)
	// Live delivery for StreamNotifications. Stopped before GracefulStop,
	// which would otherwise wait forever on the open streams.
	liveCtx, stopLive := context.WithCancel(ctx)
	defer stopLive()
	go inboxServer.RunLive(liveCtx)

	serviceNames := []string{
		discordv1.DiscordConfigService_ServiceDesc.ServiceName,
		inboxv1.InboxService_ServiceDesc.ServiceName,
	}
	healthServer := health.NewServer()
	healthpb.RegisterHealthServer(grpcServer, healthServer)
	healthServer.SetServingStatus("", healthpb.HealthCheckResponse_SERVING)
	for _, svc := range serviceNames {
		healthServer.SetServingStatus(svc, healthpb.HealthCheckResponse_SERVING)
	}

	// Readiness: reflect real DB reachability in the health status.
	healthCtx, healthCancel := context.WithCancel(ctx)
	defer healthCancel()
	go monitorDBHealth(healthCtx, pool, healthServer, serviceNames...)

	// Delete in-app notifications past INBOX_RETENTION_DAYS (default 90).
	go inbox.RunRetention(healthCtx, db.New(pool), inbox.RetentionFromEnv(slog.Default()),
		inboxRetentionFirstRun, inboxRetentionEvery, slog.Default())

	reflection.Register(grpcServer)

	lis, err := net.Listen("tcp", fmt.Sprintf(":%s", port))
	if err != nil {
		log.Fatalf("failed to listen: %v", err)
	}

	sigCh := make(chan os.Signal, 1)
	signal.Notify(sigCh, syscall.SIGINT, syscall.SIGTERM)

	go func() {
		sig := <-sigCh
		log.Printf("received signal %v, shutting down", sig)
		healthCancel()
		stopLive() // ends the live streams so GracefulStop can finish
		healthServer.SetServingStatus("", healthpb.HealthCheckResponse_NOT_SERVING)
		for _, svc := range serviceNames {
			healthServer.SetServingStatus(svc, healthpb.HealthCheckResponse_NOT_SERVING)
		}
		grpcServer.GracefulStop()
	}()

	log.Printf("discord_service listening on :%s", port)
	if err := grpcServer.Serve(lis); err != nil {
		log.Fatalf("serve: %v", err)
	}
}
