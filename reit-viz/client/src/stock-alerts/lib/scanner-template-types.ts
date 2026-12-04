// Ported from stockalert/apps/ui/web/lib/scanner-template-types.ts by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import type { TimeframeGroup } from "@/stock-alerts/app/alerts/add/_components/types";

/**
 * Scanner templates are a lighter cousin of scanner presets: they save only the
 * *conditions being scanned over* (plus timeframe + lookback), not the filters,
 * portfolio, symbol/pair universe, or single-vs-pairs scan mode. Loading a
 * template repopulates the condition builder and leaves everything else alone so
 * the user re-picks companies and scan mode fresh each time.
 *
 * Storage is shared with presets: templates are rows in the same
 * `scanner_presets` table (opaque JSON payload), disambiguated by a `kind`
 * discriminator inside the payload and a name prefix on the stored row key. The
 * prefix keeps a template from colliding with a same-named full preset (the
 * table's primary key is `name`) and lets the list actions separate the two.
 *
 * This module carries no "use client"/"use server" directive so the prefix
 * *value* can be imported into a server action without pulling client runtime
 * (jotai, etc.) into the server bundle.
 */
export const SCANNER_TEMPLATE_PREFIX = "tmpl::";

export type SavedTemplate = {
  kind: "template";
  name: string; // display name, no prefix
  conditions: string[];
  combinationLogic: string;
  enableMixedTimeframe: boolean;
  timeframeGroups: TimeframeGroup[];
  interGroupLogic: "AND" | "OR";
  timeframe: string;
  lookbackDays: number;
  savedAt: string;
};
