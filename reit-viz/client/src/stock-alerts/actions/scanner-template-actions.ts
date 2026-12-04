// Client stub for server/stockAlerts/actions/scanner-template-actions.ts: each function is a call to
// POST /api/sa/scanner-template-actions/<fn>.
import type * as M from "../../../../server/stockAlerts/actions/scanner-template-actions";
import { remote } from "@/stock-alerts/lib/remote";

export type * from "../../../../server/stockAlerts/actions/scanner-template-actions";

export const {
  listScannerTemplates,
  saveScannerTemplate,
  deleteScannerTemplate,
} = remote<typeof M>("scanner-template-actions");
