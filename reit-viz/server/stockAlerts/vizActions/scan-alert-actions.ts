// The Scanner's "Create alerts…" (reit-viz/docs/scan-to-alerts-plan.md): alerts made from a finished scan, one per
// stock or pair, skipping any that would repeat an alert that exists (same names, timeframe and conditions).
// Callable through the bridge as POST /api/sa/scan-alert-actions/<fn> (./index.ts). The requests themselves are
// built in the client (viz/scan-alerts.ts), from the exact strings the scan sent.
import { ClientError } from "nice-grpc-common";
import { createAlert, listAllAlertsForHistory, type CreateAlertInput } from "../actions/alert-actions";
import { alertDuplicateKey, SCAN_ALERT_BATCH, type ScanAlertInput } from "@/stock-alerts/viz/scan-alerts";

export interface ScanAlertsResult {
  created: number;
  skippedDuplicates: number;
  failed: number;
  errors: string[];
}

/** Creates at a time: quicker than one by one, gentle on the alert service. */
const LANES = 6;

/** The duplicate key of every alert there is, for the dialog's "already have this alert" count. */
export async function existingAlertKeys(): Promise<string[]> {
  return [...new Set((await listAllAlertsForHistory()).map(alertDuplicateKey))];
}

function check(inputs: unknown): asserts inputs is ScanAlertInput[] {
  if (!Array.isArray(inputs) || !inputs.length) throw new Error("No alerts to create.");
  if (inputs.length > SCAN_ALERT_BATCH) throw new Error(`At most ${SCAN_ALERT_BATCH} alerts per call.`);
  for (const a of inputs as Partial<ScanAlertInput>[]) {
    if (!a || typeof a.name !== "string" || !a.name.trim()) throw new Error("Every alert needs a name.");
    if (typeof a.ticker !== "string" || !a.ticker.trim()) throw new Error(`${a.name}: no ticker.`);
    if (a.isRatio && (typeof a.ticker2 !== "string" || !a.ticker2.trim())) throw new Error(`${a.name}: a ratio alert needs both tickers.`);
    if (typeof a.timeframe !== "string" || !a.timeframe) throw new Error(`${a.name}: no timeframe.`);
    const flat = a.conditions?.condition_1?.conditions ?? [];
    const groups = a.mixedTimeframeParams?.timeframe_groups ?? [];
    if (!flat.length && !groups.some((g) => g.conditions?.length)) throw new Error(`${a.name}: no conditions.`);
  }
}

const reason = (e: unknown): string => (e instanceof ClientError ? e.details : e instanceof Error ? e.message : String(e));

export async function createScanAlerts(inputs: ScanAlertInput[]): Promise<ScanAlertsResult> {
  check(inputs);
  const result: ScanAlertsResult = { created: 0, skippedDuplicates: 0, failed: 0, errors: [] };
  // Read once per call, then kept up to date, so a batch can't repeat itself either.
  const taken = new Set((await listAllAlertsForHistory()).map(alertDuplicateKey));
  const todo: ScanAlertInput[] = [];
  for (const a of inputs) {
    const key = alertDuplicateKey(a);
    if (taken.has(key)) result.skippedDuplicates++;
    else {
      taken.add(key);
      todo.push(a);
    }
  }
  let next = 0;
  const lane = async () => {
    while (next < todo.length) {
      const a = todo[next++];
      try {
        const made = await createAlert(a as unknown as CreateAlertInput);
        if (made) result.created++;
        else {
          result.failed++;
          result.errors.push(`${a.isRatio ? `${a.ticker1}/${a.ticker2}` : a.ticker}: not created`);
        }
      } catch (e) {
        result.failed++;
        result.errors.push(`${a.isRatio ? `${a.ticker1}/${a.ticker2}` : a.ticker}: ${reason(e)}`);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(LANES, todo.length) }, lane));
  return result;
}
