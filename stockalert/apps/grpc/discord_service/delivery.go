package main

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/known/timestamppb"

	db "stockalert/database/generated"
	"stockalert/discord"
	discordv1 "stockalert/gen/go/discord/v1"
)

// The delivery switches (discord/delivery.go): whether alerts and status
// messages go to Discord at all. The worker and alert_service read the same
// document before each send.

// GetDiscordDelivery returns the switches; both are on until first saved.
func (s *Server) GetDiscordDelivery(ctx context.Context, _ *discordv1.GetDiscordDeliveryRequest) (*discordv1.DiscordDelivery, error) {
	cur, updated, err := loadDelivery(ctx, db.New(s.pool))
	if err != nil {
		return nil, err
	}
	return deliveryProto(cur, updated), nil
}

// SetDiscordDelivery changes the switches that are set in the request and
// keeps the rest.
func (s *Server) SetDiscordDelivery(ctx context.Context, req *discordv1.SetDiscordDeliveryRequest) (*discordv1.DiscordDelivery, error) {
	if req.AlertsEnabled == nil && req.StatusEnabled == nil {
		return nil, status.Error(codes.InvalidArgument, "nothing to change: set alerts_enabled or status_enabled")
	}
	var out *discordv1.DiscordDelivery
	err := pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		// One change at a time: two quick toggles in different tabs must not
		// lose either.
		if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock(hashtext($1))", discord.DeliveryDocumentKey); err != nil {
			return status.Errorf(codes.Internal, "lock: %v", err)
		}
		q := db.New(tx)
		cur, _, err := loadDelivery(ctx, q)
		if err != nil {
			return err
		}
		next := cur
		if req.AlertsEnabled != nil {
			next.Alerts = req.GetAlertsEnabled()
		}
		if req.StatusEnabled != nil {
			next.Status = req.GetStatusEnabled()
		}
		payload, err := json.Marshal(next)
		if err != nil {
			return status.Errorf(codes.Internal, "encode: %v", err)
		}
		if err := q.UpsertAppDocument(ctx, db.UpsertAppDocumentParams{
			DocumentKey: discord.DeliveryDocumentKey,
			Payload:     payload,
			SourcePath:  pgtype.Text{},
		}); err != nil {
			return status.Errorf(codes.Internal, "save: %v", err)
		}
		saved, updated, err := loadDelivery(ctx, q)
		if err != nil {
			return err
		}
		if saved != cur {
			slog.Info("discord delivery switches set", "alerts", saved.Alerts, "status", saved.Status)
		}
		out = deliveryProto(saved, updated)
		return nil
	})
	if err != nil {
		if _, ok := status.FromError(err); ok {
			return nil, err
		}
		return nil, status.Errorf(codes.Internal, "set delivery: %v", err)
	}
	return out, nil
}

// loadDelivery reads the document: the switches, and when they were saved
// (invalid before the first save).
func loadDelivery(ctx context.Context, q *db.Queries) (discord.DeliverySettings, pgtype.Timestamptz, error) {
	doc, err := q.GetAppDocument(ctx, discord.DeliveryDocumentKey)
	if errors.Is(err, pgx.ErrNoRows) {
		return discord.DefaultDeliverySettings(), pgtype.Timestamptz{}, nil
	}
	if err != nil {
		return discord.DeliverySettings{}, pgtype.Timestamptz{}, status.Errorf(codes.Internal, "load delivery: %v", err)
	}
	cur, err := discord.ParseDeliverySettings(doc.Payload)
	if err != nil {
		return discord.DeliverySettings{}, pgtype.Timestamptz{}, status.Errorf(codes.Internal, "parse delivery: %v", err)
	}
	return cur, doc.UpdatedAt, nil
}

func deliveryProto(cur discord.DeliverySettings, updated pgtype.Timestamptz) *discordv1.DiscordDelivery {
	out := &discordv1.DiscordDelivery{
		AlertsEnabled:     cur.Alerts,
		StatusEnabled:     cur.Status,
		ServerSendEnabled: discord.SendEnabled(),
	}
	if updated.Valid {
		out.UpdatedAt = timestamppb.New(updated.Time)
	}
	return out
}
