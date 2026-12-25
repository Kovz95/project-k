// The names the Scanner's last scan couldn't check (RunScan's `unchecked`): a workbook valuation on a name that has
// none (docs/valuation-alerts-and-lists-plan.md V3), or on a pair whose leg has none (V4), no price data, too few bars.
// Neither a match nor a "no", so they are named apart, with why, as the Stock Screener's alert condition names its own
// (alert-scan/alert-condition.tsx). A pair is named by both legs.
import * as React from "react";

export function ScanUncheckedNote({ unchecked, scanned, pairs, leftOut }: { unchecked: readonly { ticker: string; ticker2?: string; reason: string }[]; scanned: number; pairs?: boolean; leftOut: boolean }) {
  const [open, setOpen] = React.useState(false);
  if (!unchecked.length) return null;
  const one = unchecked.length === 1;
  return (
    <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300" data-testid="scan-unchecked-note">
      {unchecked.length} of {scanned} {pairs ? "pairs" : "names"} couldn&apos;t be checked, so {one ? "it isn't" : "they aren't"} counted as a match or a miss
      {leftOut ? `, and "Create alerts" leaves ${one ? "it" : "them"} out` : ""}.{" "}
      <button type="button" className="underline" aria-expanded={open} onClick={() => setOpen((v) => !v)} data-testid="scan-unchecked-which">
        {open ? "Hide" : one ? "Which one?" : "Which ones?"}
      </button>
      {open && (
        <ul className="mt-1 max-h-40 overflow-y-auto" data-testid="scan-unchecked-list">
          {unchecked.map((u, i) => (
            <li key={i}>
              <span className="font-mono text-foreground">{u.ticker2 ? `${u.ticker}/${u.ticker2}` : u.ticker}</span>: {u.reason}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
