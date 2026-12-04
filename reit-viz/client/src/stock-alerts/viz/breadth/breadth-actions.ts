// Client stub for server/stockAlerts/vizActions/breadth-actions.ts: each
// function is a call to POST /api/sa/breadth-actions/<fn>. Written by hand,
// like the module it calls (viz-owned, not ported).
import type * as M from "../../../../../server/stockAlerts/vizActions/breadth-actions";
import { remote } from "@/stock-alerts/lib/remote";

export type * from "../../../../../server/stockAlerts/vizActions/breadth-actions";

export const { getBreadth } = remote<typeof M>("breadth-actions");
