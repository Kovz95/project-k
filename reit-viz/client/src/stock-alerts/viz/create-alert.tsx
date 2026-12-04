// "Create alert" from viz's Charts and screeners (merge plan P7): opens the
// Stock Alerts Add Alert page pre-filled through its URL (the alert app's
// AddAlertPrefill reads ?ticker=, ?ticker2=, ?timeframe=, ?conditions=,
// ?once= and ?from=, then clears them). Nothing is saved until the user
// presses "Add alert" there.
//
// A Universal Screener row also carries its signal where the alert app has the
// same condition: viz/universal-prefill.ts (kept apart so Charts doesn't load
// the signal catalog).

import { BellPlus } from "lucide-react";
import type { ConditionEntry } from "@/stock-alerts/app/alerts/add/_components/types";
import { navigateToSection } from "@/stock-alerts/lib/nav";
import { isAlertableChartSymbol, toAlertTicker } from "./symbols";

export type AlertCondition = Omit<ConditionEntry, "id">;

export interface AlertPrefill {
  /** A Yahoo / viz symbol, or "A/B" for a ratio. */
  symbol: string;
  timeframe?: "1h" | "1d" | "1wk" | "1mo";
  conditions?: AlertCondition[];
  /** Alert once per setup (trigger_on_change). */
  once?: boolean;
  /** Where it came from, shown on Add Alert ("Charts", "Universal Screener: RSI 14 …"). */
  from: string;
}

/** The Add Alert URL (section-relative) for a pre-fill. */
export function addAlertHref(p: AlertPrefill): string {
  const q = new URLSearchParams();
  const [a, b] = p.symbol.split("/");
  q.set("ticker", toAlertTicker(a));
  if (b) q.set("ticker2", toAlertTicker(b));
  if (p.timeframe) q.set("timeframe", p.timeframe);
  if (p.conditions?.length) q.set("conditions", JSON.stringify(p.conditions));
  if (p.once) q.set("once", "1");
  q.set("from", p.from);
  return `/alerts/add?${q.toString()}`;
}

export function openAddAlert(p: AlertPrefill): void {
  navigateToSection(addAlertHref(p));
}

/** Small icon button: "Create a Stock Alert for …". Hidden for baskets. */
export function CreateAlertButton({
  prefill,
  className = "",
  iconClassName = "w-3.5 h-3.5",
  testId = "create-stock-alert",
}: {
  prefill: AlertPrefill | null;
  className?: string;
  iconClassName?: string;
  testId?: string;
}) {
  if (!prefill || !prefill.symbol.split("/").every(isAlertableChartSymbol)) return null;
  const name = prefill.symbol.toUpperCase();
  return (
    <button
      type="button"
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        openAddAlert(prefill);
      }}
      className={`inline-flex items-center align-middle ${/(^|\s)text-/.test(className) ? "" : "text-muted-foreground hover:text-primary"} ${className}`}
      title={`Create a Stock Alert for ${name}`}
      aria-label={`Create a Stock Alert for ${name}`}
      data-testid={testId}
    >
      <BellPlus className={iconClassName} />
    </button>
  );
}
