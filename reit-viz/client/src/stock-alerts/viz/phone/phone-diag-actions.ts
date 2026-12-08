// Client stub for server/stockAlerts/vizActions/phone-diag-actions.ts (TEMPORARY).
import type * as M from "../../../../../server/stockAlerts/vizActions/phone-diag-actions";
import { remote } from "@/stock-alerts/lib/remote";

export const { reportPhoneDiagnostics } = remote<typeof M>("phone-diag-actions");
