// Client stub for server/stockAlerts/actions/mtf-setup-actions.ts: each function is a call to
// POST /api/sa/mtf-setup-actions/<fn>.
import type * as M from "../../../../server/stockAlerts/actions/mtf-setup-actions";
import { remote } from "@/stock-alerts/lib/remote";

export type * from "../../../../server/stockAlerts/actions/mtf-setup-actions";

export const {
  listMtfSetups,
  saveMtfSetup,
  deleteMtfSetup,
} = remote<typeof M>("mtf-setup-actions");
