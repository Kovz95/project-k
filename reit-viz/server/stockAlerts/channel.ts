// gRPC clients for the stock alert services (stockalert/apps/grpc/*), reached
// through their Envoy proxy. Ported from the Next UI's lib/grpc/channel.ts
// (deleted in P8 Step 5), with the endpoint from STOCKALERT_GRPC_ENDPOINT.
// (reit-viz/docs/stock-alerts-merge-plan.md §4.1)
import { createChannel, createClientFactory } from "nice-grpc";
import { AlertServiceDefinition, type AlertServiceClient } from "./gen/alert/v1/alert";
import { DiscordConfigServiceDefinition, type DiscordConfigServiceClient } from "./gen/discord/v1/discord";
import { InboxServiceDefinition, type InboxServiceClient } from "./gen/inbox/v1/inbox";
import { PriceServiceDefinition, type PriceServiceClient } from "./gen/price/v1/price";
import { SchedulerServiceDefinition, type SchedulerServiceClient } from "./gen/scheduler/v1/scheduler";

// Envoy is published on the host at :8081 today; after the one-stack step (P8)
// viz runs in the compose network and this becomes envoy:8081.
export const GRPC_ENDPOINT = process.env.STOCKALERT_GRPC_ENDPOINT || "127.0.0.1:8081";

const channel = createChannel(GRPC_ENDPOINT, undefined, {
  // Signal Performance reads every past fire in one reply (GetSignalFires).
  "grpc.max_receive_message_length": 64 * 1024 * 1024,
  "grpc.max_send_message_length": 16 * 1024 * 1024,
});

const clientFactory = createClientFactory();

export const alertClient: AlertServiceClient = clientFactory.create(AlertServiceDefinition, channel);
export const discordClient: DiscordConfigServiceClient = clientFactory.create(DiscordConfigServiceDefinition, channel);
// In-app alert channels (InboxService, hosted by discord_service).
export const inboxClient: InboxServiceClient = clientFactory.create(InboxServiceDefinition, channel);
export const priceClient: PriceServiceClient = clientFactory.create(PriceServiceDefinition, channel);
export const schedulerClient: SchedulerServiceClient = clientFactory.create(SchedulerServiceDefinition, channel);
