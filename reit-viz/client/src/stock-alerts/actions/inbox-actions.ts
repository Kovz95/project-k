// Client stub for server/stockAlerts/actions/inbox-actions.ts: each function is a call to
// POST /api/sa/inbox-actions/<fn>.
import type * as M from "../../../../server/stockAlerts/actions/inbox-actions";
import { remote } from "@/stock-alerts/lib/remote";

export type * from "../../../../server/stockAlerts/actions/inbox-actions";

export const {
  listInboxNotifications,
  listInboxChannels,
  getInboxTimeframeCounts,
  getRouteMatrix,
  listChannelRules,
  starInboxNotification,
  markInboxRead,
  createInboxChannel,
  updateInboxChannel,
  deleteInboxChannel,
  reorderInboxChannels,
  setInboxRoute,
  copyInboxRoutes,
  setChannelRules,
  previewInboxRouting,
  sendInboxTestNotification,
  importInboxFromDiscord,
} = remote<typeof M>("inbox-actions");
