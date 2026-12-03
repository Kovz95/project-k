package main

import (
	"context"

	"github.com/jackc/pgx/v5/pgtype"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	db "stockalert/database/generated"
	inboxv1 "stockalert/gen/go/inbox/v1"
)

// ListInboxChannels returns every channel with its unread, rule and route
// counts, plus the "All alerts" unread count.
func (s *InboxServer) ListInboxChannels(ctx context.Context, _ *inboxv1.ListInboxChannelsRequest) (*inboxv1.ListInboxChannelsResponse, error) {
	q := s.queries()
	rows, err := q.ListInboxChannels(ctx)
	if err != nil {
		return nil, inboxInternal("list channels", err)
	}
	all, err := q.InboxAllUnreadCount(ctx)
	if err != nil {
		return nil, inboxInternal("count unread", err)
	}
	starred, err := q.InboxStarredCount(ctx)
	if err != nil {
		return nil, inboxInternal("count starred", err)
	}
	out := make([]*inboxv1.InboxChannel, len(rows))
	for i, r := range rows {
		out[i] = toProtoInboxChannel(r)
	}
	return &inboxv1.ListInboxChannelsResponse{Channels: out, AllUnreadCount: all, StarredCount: starred}, nil
}

// channelFields are the validated editable fields shared by create and update.
type channelFields struct {
	name, description, category, color string
}

func parseChannelFields(name, description, category, color string) (channelFields, error) {
	var f channelFields
	var err error
	if f.name, err = parseChannelName(name); err != nil {
		return f, err
	}
	if f.description, err = trimLimited("description", description, maxInboxDescLen); err != nil {
		return f, err
	}
	if f.category, err = trimLimited("category", category, maxInboxCategoryLen); err != nil {
		return f, err
	}
	if f.color, err = parseColor(color); err != nil {
		return f, err
	}
	return f, nil
}

// CreateInboxChannel adds a channel at the end of its category. It receives
// nothing until a route or rule points at it.
func (s *InboxServer) CreateInboxChannel(ctx context.Context, req *inboxv1.CreateInboxChannelRequest) (*inboxv1.CreateInboxChannelResponse, error) {
	f, err := parseChannelFields(req.GetName(), req.GetDescription(), req.GetCategory(), req.GetColor())
	if err != nil {
		return nil, err
	}
	enabled := true
	if req.Enabled != nil {
		enabled = req.GetEnabled()
	}
	q := s.queries()
	id, err := q.CreateInboxChannel(ctx, db.CreateInboxChannelParams{
		Name:        f.name,
		Description: f.description,
		Category:    f.category,
		Color:       f.color,
		Enabled:     enabled,
	})
	if err != nil {
		if isUniqueViolation(err) {
			return nil, duplicateChannelName(f.name)
		}
		return nil, inboxInternal("create channel", err)
	}
	ch, err := getChannel(ctx, q, id)
	if err != nil {
		return nil, err
	}
	return &inboxv1.CreateInboxChannelResponse{Channel: ch}, nil
}

// UpdateInboxChannel changes the fields that are set. Renaming keeps the id,
// so routes, rules, deliveries and read state stay with the channel.
func (s *InboxServer) UpdateInboxChannel(ctx context.Context, req *inboxv1.UpdateInboxChannelRequest) (*inboxv1.UpdateInboxChannelResponse, error) {
	id, err := parseChannelID(req.GetId())
	if err != nil {
		return nil, err
	}
	arg := db.UpdateInboxChannelParams{ID: pgUUID(id)}
	if req.Name != nil {
		name, err := parseChannelName(req.GetName())
		if err != nil {
			return nil, err
		}
		arg.Name = pgtype.Text{String: name, Valid: true}
	}
	if req.Description != nil {
		v, err := trimLimited("description", req.GetDescription(), maxInboxDescLen)
		if err != nil {
			return nil, err
		}
		arg.Description = pgtype.Text{String: v, Valid: true}
	}
	if req.Category != nil {
		v, err := trimLimited("category", req.GetCategory(), maxInboxCategoryLen)
		if err != nil {
			return nil, err
		}
		arg.Category = pgtype.Text{String: v, Valid: true}
	}
	if req.Color != nil {
		v, err := parseColor(req.GetColor())
		if err != nil {
			return nil, err
		}
		arg.Color = pgtype.Text{String: v, Valid: true}
	}
	if req.Enabled != nil {
		arg.Enabled = pgtype.Bool{Bool: req.GetEnabled(), Valid: true}
	}
	if req.Muted != nil {
		arg.Muted = pgtype.Bool{Bool: req.GetMuted(), Valid: true}
	}

	q := s.queries()
	n, err := q.UpdateInboxChannel(ctx, arg)
	if err != nil {
		if isUniqueViolation(err) {
			return nil, duplicateChannelName(arg.Name.String)
		}
		return nil, inboxInternal("update channel", err)
	}
	if n == 0 {
		return nil, channelNotFound(id)
	}
	ch, err := getChannel(ctx, q, id)
	if err != nil {
		return nil, err
	}
	return &inboxv1.UpdateInboxChannelResponse{Channel: ch}, nil
}

// DeleteInboxChannel removes a channel with its routes, rules, deliveries and
// read state. The notifications themselves stay in "All alerts".
func (s *InboxServer) DeleteInboxChannel(ctx context.Context, req *inboxv1.DeleteInboxChannelRequest) (*inboxv1.DeleteInboxChannelResponse, error) {
	id, err := parseChannelID(req.GetId())
	if err != nil {
		return nil, err
	}
	err = s.inTx(ctx, func(q *db.Queries) error {
		n, err := q.DeleteInboxChannel(ctx, pgUUID(id))
		if err != nil {
			return inboxInternal("delete channel", err)
		}
		if n == 0 {
			return channelNotFound(id)
		}
		if err := q.DeleteInboxReadState(ctx, id); err != nil {
			return inboxInternal("delete read state", err)
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return &inboxv1.DeleteInboxChannelResponse{}, nil
}

// ReorderInboxChannels sets the category and position of the listed channels
// in one transaction (all or nothing). Channels not listed keep their place.
func (s *InboxServer) ReorderInboxChannels(ctx context.Context, req *inboxv1.ReorderInboxChannelsRequest) (*inboxv1.ReorderInboxChannelsResponse, error) {
	ps := req.GetPlacements()
	if len(ps) > maxPlacements {
		return nil, status.Errorf(codes.InvalidArgument, "at most %d placements per call", maxPlacements)
	}
	args := make([]db.SetInboxChannelPlacementParams, 0, len(ps))
	ids := make([]string, 0, len(ps))
	seen := make(map[string]bool, len(ps))
	for _, p := range ps {
		id, err := parseChannelID(p.GetId())
		if err != nil {
			return nil, err
		}
		if seen[id] {
			return nil, status.Errorf(codes.InvalidArgument, "channel %s is listed twice", id)
		}
		seen[id] = true
		cat, err := trimLimited("category", p.GetCategory(), maxInboxCategoryLen)
		if err != nil {
			return nil, err
		}
		if p.GetPosition() < 0 {
			return nil, status.Errorf(codes.InvalidArgument, "position of %s is negative", id)
		}
		args = append(args, db.SetInboxChannelPlacementParams{Category: cat, Position: p.GetPosition(), ID: pgUUID(id)})
		ids = append(ids, id)
	}
	err := s.inTx(ctx, func(q *db.Queries) error {
		for i, a := range args {
			n, err := q.SetInboxChannelPlacement(ctx, a)
			if err != nil {
				return inboxInternal("reorder channels", err)
			}
			if n == 0 {
				return channelNotFound(ids[i])
			}
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return &inboxv1.ReorderInboxChannelsResponse{}, nil
}
