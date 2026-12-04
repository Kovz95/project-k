// Client stub for server/stockAlerts/actions/scanner-preset-actions.ts: each function is a call to
// POST /api/sa/scanner-preset-actions/<fn>.
import type * as M from "../../../../server/stockAlerts/actions/scanner-preset-actions";
import { remote } from "@/stock-alerts/lib/remote";

export type * from "../../../../server/stockAlerts/actions/scanner-preset-actions";

export const {
  listScannerPresets,
  saveScannerPreset,
  deleteScannerPreset,
} = remote<typeof M>("scanner-preset-actions");
