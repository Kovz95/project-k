// Client stub for server/stockAlerts/vizActions/push-actions.ts: each function
// is a call to POST /api/sa/push-actions/<fn>. Written by hand, like the
// module it calls (viz-owned, not ported).
import type * as M from "../../../../../server/stockAlerts/vizActions/push-actions";
import { remote } from "@/stock-alerts/lib/remote";

export type * from "../../../../../server/stockAlerts/vizActions/push-actions";

export const { getPushStatus, subscribePush, updatePushDevice, removePushDevice, sendTestPush } =
  remote<typeof M>("push-actions");
