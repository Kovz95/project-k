// Client stub for server/stockAlerts/vizActions/discord-delivery-actions.ts:
// each function is a call to POST /api/sa/discord-delivery-actions/<fn>.
// Written by hand, like the module it calls (viz-owned, not ported).
import type * as M from "../../../../../server/stockAlerts/vizActions/discord-delivery-actions";
import { remote } from "@/stock-alerts/lib/remote";

export type * from "../../../../../server/stockAlerts/vizActions/discord-delivery-actions";

export const { getDiscordDelivery, setDiscordDelivery } = remote<typeof M>("discord-delivery-actions");
