package main

import (
	"context"
	"errors"
	"os"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/proto"

	"stockalert/database"
	db "stockalert/database/generated"
	"stockalert/discord"
	discordv1 "stockalert/gen/go/discord/v1"
)

// TestDiscordDeliveryIntegration drives Get/SetDiscordDelivery through a real
// Postgres, and checks the worker's gate reads what they write. It runs only
// when INBOX_TEST_DATABASE_URL is set (e.g. the local docker postgres) and puts
// back whatever discord_delivery document was there.
func TestDiscordDeliveryIntegration(t *testing.T) {
	dsn := os.Getenv("INBOX_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("INBOX_TEST_DATABASE_URL not set")
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatalf("connect: %v", err)
	}
	t.Cleanup(pool.Close)
	if _, err := database.RunMigrations(ctx, pool); err != nil {
		t.Fatalf("migrations: %v", err)
	}

	// Keep the existing document, start from none, put it back at the end.
	q := db.New(pool)
	before, err := q.GetAppDocument(ctx, discord.DeliveryDocumentKey)
	had := err == nil
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		ctx := context.Background()
		if had {
			_ = q.UpsertAppDocument(ctx, db.UpsertAppDocumentParams{DocumentKey: before.DocumentKey, Payload: before.Payload, SourcePath: before.SourcePath})
		} else {
			_, _ = pool.Exec(ctx, `DELETE FROM app_documents WHERE document_key = $1`, discord.DeliveryDocumentKey)
		}
	})
	if _, err := pool.Exec(ctx, `DELETE FROM app_documents WHERE document_key = $1`, discord.DeliveryDocumentKey); err != nil {
		t.Fatal(err)
	}

	s := NewServer(pool)
	got, err := s.GetDiscordDelivery(ctx, &discordv1.GetDiscordDeliveryRequest{})
	if err != nil {
		t.Fatal(err)
	}
	if !got.AlertsEnabled || !got.StatusEnabled || got.UpdatedAt != nil {
		t.Fatalf("no document: got %+v, want both on and no updated_at", got)
	}

	got, err = s.SetDiscordDelivery(ctx, &discordv1.SetDiscordDeliveryRequest{AlertsEnabled: proto.Bool(false)})
	if err != nil {
		t.Fatal(err)
	}
	if got.AlertsEnabled || !got.StatusEnabled || got.UpdatedAt == nil {
		t.Fatalf("alerts off: got %+v", got)
	}

	// Only status: alerts stay off.
	got, err = s.SetDiscordDelivery(ctx, &discordv1.SetDiscordDeliveryRequest{StatusEnabled: proto.Bool(false)})
	if err != nil {
		t.Fatal(err)
	}
	if got.AlertsEnabled || got.StatusEnabled {
		t.Fatalf("status off too: got %+v", got)
	}

	if _, err := s.SetDiscordDelivery(ctx, &discordv1.SetDiscordDeliveryRequest{}); status.Code(err) != codes.InvalidArgument {
		t.Fatalf("empty set: err = %v, want InvalidArgument", err)
	}

	// The worker's gate sees the same switches.
	gate := discord.NewDeliveryGate(q, time.Millisecond, nil)
	if gate.AlertsEnabled() || gate.StatusEnabled() {
		t.Fatalf("gate: got %+v, want both off", gate.Settings(ctx))
	}

	// Two tabs at once, each flipping its own switch: neither change is lost.
	var wg sync.WaitGroup
	for i := 0; i < 8; i++ {
		wg.Add(2)
		go func() {
			defer wg.Done()
			if _, err := s.SetDiscordDelivery(ctx, &discordv1.SetDiscordDeliveryRequest{AlertsEnabled: proto.Bool(true)}); err != nil {
				t.Error(err)
			}
		}()
		go func() {
			defer wg.Done()
			if _, err := s.SetDiscordDelivery(ctx, &discordv1.SetDiscordDeliveryRequest{StatusEnabled: proto.Bool(true)}); err != nil {
				t.Error(err)
			}
		}()
	}
	wg.Wait()
	got, err = s.GetDiscordDelivery(ctx, &discordv1.GetDiscordDeliveryRequest{})
	if err != nil {
		t.Fatal(err)
	}
	if !got.AlertsEnabled || !got.StatusEnabled {
		t.Fatalf("after concurrent sets: got %+v, want both on", got)
	}
	time.Sleep(2 * time.Millisecond)
	if !gate.AlertsEnabled() || !gate.StatusEnabled() {
		t.Fatal("gate should see both back on")
	}
}
