package main

import (
	"context"
	"errors"
	"log"
	"log/slog"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	db "stockalert/database/generated"
	inboxv1 "stockalert/gen/go/inbox/v1"
	"stockalert/inbox"
)

// streamBackfillLimit caps what a reconnecting client is sent from before it
// connected; further behind than that, it's told to refetch (resync).
const streamBackfillLimit = 200

// streamHeartbeatEvery keeps the stream from looking idle to Envoy
// (stream_idle_timeout 620s) and to any proxy between the browser and the UI,
// and carries the stream's position. A variable so tests can shorten it.
var streamHeartbeatEvery = 20 * time.Second

// liveBroker is the broker type StreamNotifications reads from.
type liveBroker = inbox.Broker[*inboxv1.InboxNotification]

// newLiveBroker builds the broker over pool's inbox_notifications.
func newLiveBroker(pool *pgxpool.Pool) *liveBroker {
	q := db.New(pool)
	return inbox.NewBroker(inbox.BrokerConfig[*inboxv1.InboxNotification]{
		LoadAfter: func(ctx context.Context, after int64, limit int32) ([]*inboxv1.InboxNotification, error) {
			return loadNotificationsAfter(ctx, q, after, limit)
		},
		LatestID: q.GetInboxMaxNotificationID,
		ID:       (*inboxv1.InboxNotification).GetId,
		Logger:   slog.Default(),
	})
}

func loadNotificationsAfter(ctx context.Context, q *db.Queries, after int64, limit int32) ([]*inboxv1.InboxNotification, error) {
	rows, err := q.ListInboxNotificationsAfter(ctx, db.ListInboxNotificationsAfterParams{AfterID: after, RowLimit: limit})
	if err != nil {
		return nil, err
	}
	out := make([]*inboxv1.InboxNotification, len(rows))
	for i, r := range rows {
		out[i] = toProtoNotification(notificationRow(r))
	}
	return out, nil
}

// RunLive runs live delivery (the broker and its LISTEN connection) until ctx
// ends; StreamNotifications fails with UNAVAILABLE after that.
func (s *InboxServer) RunLive(ctx context.Context) {
	s.broker.Run(ctx, inbox.PoolListener(s.pool))
}

func notificationEvent(n *inboxv1.InboxNotification) *inboxv1.StreamNotificationsResponse {
	return &inboxv1.StreamNotificationsResponse{
		Event: &inboxv1.StreamNotificationsResponse_Notification{Notification: n},
	}
}

func heartbeatEvent(latest int64, resync bool) *inboxv1.StreamNotificationsResponse {
	return &inboxv1.StreamNotificationsResponse{
		Event: &inboxv1.StreamNotificationsResponse_Heartbeat{
			Heartbeat: &inboxv1.InboxHeartbeat{LatestId: latest, Resync: resync},
		},
	}
}

// StreamNotifications sends notifications stored after after_id (at most
// streamBackfillLimit of them), a heartbeat marking the stream as caught up,
// then each new notification as it's stored and a heartbeat every 20 s. It
// subscribes before reading the backfill and skips ids it has already sent,
// so nothing is missed or repeated in between.
func (s *InboxServer) StreamNotifications(req *inboxv1.StreamNotificationsRequest, stream grpc.ServerStreamingServer[inboxv1.StreamNotificationsResponse]) error {
	if req.GetAfterId() < 0 {
		return status.Error(codes.InvalidArgument, "after_id is negative")
	}
	ctx := stream.Context()
	sub, start, err := s.broker.Subscribe(ctx)
	switch {
	case errors.Is(err, inbox.ErrBrokerStopped):
		return status.Error(codes.Unavailable, "live delivery is stopping; reconnect")
	case err != nil:
		return status.FromContextError(err).Err()
	}
	opened := time.Now()
	defer func() {
		sub.Close()
		log.Printf("inbox stream: closed after %s (%d open)", time.Since(opened).Round(time.Second), s.broker.Subscribers())
	}()

	cursor, resync := req.GetAfterId(), false
	if cursor == 0 {
		cursor = start // live only
	}
	if cursor < start {
		rows, err := s.loadAfter(ctx, cursor, streamBackfillLimit+1)
		if err != nil {
			return inboxInternal("backfill", err)
		}
		if len(rows) > streamBackfillLimit {
			// Too far behind to replay: the client refetches its feed.
			resync, cursor = true, start
		} else {
			for _, n := range rows {
				if err := stream.Send(notificationEvent(n)); err != nil {
					return err
				}
				cursor = n.GetId()
			}
		}
	}
	if err := stream.Send(heartbeatEvent(cursor, resync)); err != nil {
		return err
	}

	t := time.NewTicker(streamHeartbeatEvery)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return nil // the client went away
		case n, ok := <-sub.C:
			if !ok {
				return status.Error(codes.Unavailable, "stream closed (server stopping or client too slow); reconnect with after_id")
			}
			if n.GetId() <= cursor {
				continue // already sent in the backfill
			}
			if err := stream.Send(notificationEvent(n)); err != nil {
				return err
			}
			cursor = n.GetId()
		case <-t.C:
			if err := stream.Send(heartbeatEvent(cursor, false)); err != nil {
				return err
			}
		}
	}
}
