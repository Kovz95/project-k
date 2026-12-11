// "Test this setup": an alert's conditions on Setups › MTF Setups, which shows
// what followed each past date they came true together. The way back from
// "Create alert" on that page. Only conditions both engines answer the same way
// go over (viz/condition-bridge.ts); the rest are named in a message.

import * as React from "react";
import { FlaskConical } from "lucide-react";
import { toast } from "sonner";
import { isPhoneApp } from "@/lib/phoneApp";
import { isInboxPopout } from "@/lib/popout";
import { alertToSetup, legKey, MAX_SETUP_LEGS } from "./condition-bridge";
import { openSetup } from "./setup-handoff";
import { useChartSymbol } from "./chart-symbol";

export interface TestableSetup {
  ticker: string;
  ticker2?: string;
  exchange?: string;
  /** The alert's own timeframe, whose bars it is checked on (viz/history/). */
  timeframe?: string;
  /** The conditions, one list per timeframe. */
  groups: { timeframe: string; conditions: string[]; logic?: string }[];
  /** How the groups combine. */
  logic?: string;
}

/** Any OR between two or more conditions? Setups tests conditions that hold together. */
const usesOr = (s: TestableSetup) =>
  (s.groups.length > 1 && s.logic === "OR") || s.groups.some((g) => g.conditions.length > 1 && (g.logic ?? "AND") !== "AND");

export function TestSetupButton({
  setup,
  label,
  className,
}: {
  /** null = nothing to test yet (the button is off). */
  setup: TestableSetup | null;
  /** Text beside the icon; leave out for an icon button in a table. */
  label?: string;
  className?: string;
}) {
  const resolve = useChartSymbol();
  const [busy, setBusy] = React.useState(false);
  // Setups is a desktop page.
  if (isPhoneApp || isInboxPopout) return null;

  const open = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (busy || !setup) return;
    if (usesOr(setup)) {
      toast.error("Setups can't test these conditions", { description: "It tests conditions that are all true together, and these are combined with OR." });
      return;
    }
    const { legs, leftOut } = alertToSetup(setup.groups, { pair: !!setup.ticker2 });
    if (!legs.length) {
      toast.error("Setups has no match for these conditions", { description: leftOut.join("; ") });
      return;
    }
    setBusy(true);
    try {
      const first = await resolve(setup.ticker, undefined, setup.exchange);
      const second = setup.ticker2 ? await resolve(setup.ticker2) : null;
      const bad = [first, second].find((r): r is { error: string } => !!r && "error" in r);
      if (bad) {
        toast.error(`Can't open ${setup.ticker} on Setups`, { description: bad.error });
        return;
      }
      const symbol = [first, second].flatMap((r) => (r && "symbol" in r ? [r.symbol] : [])).join("/");
      openSetup({ page: "mtf-setups", config: { symbol, legKeys: legs.map(legKey), ...(leftOut.length ? { leftOut } : {}) } });
    } finally {
      setBusy(false);
    }
  };

  const title = setup
    ? `Test on Setups: what followed each time these conditions came true together (up to ${MAX_SETUP_LEGS})`
    : "Pick a ticker and add a condition to test them on Setups";
  return (
    <button
      type="button"
      onClick={open}
      disabled={busy || !setup}
      className={`inline-flex items-center justify-center gap-1.5 rounded-md text-muted-foreground hover:text-primary disabled:opacity-50 ${className ?? (label ? "h-8 border px-2.5 text-sm" : "h-7 w-7")}`}
      title={title}
      aria-label={label ? undefined : title}
      data-testid="sa-test-setup"
      data-viz-only
    >
      <FlaskConical className={label ? "h-4 w-4" : "h-3.5 w-3.5"} />
      {label}
    </button>
  );
}
