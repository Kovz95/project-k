// The Stock Screener's "Alert condition" row: Add Alert's condition builder,
// its timeframe, and how far back to look; and, over the results, which names
// the alert engine couldn't check (lib/screenerAlertScan.ts does the asking).

import * as React from "react";
import { Plus, X } from "lucide-react";
import { ALERT_TIMEFRAME_LABELS, type AlertTests } from "@/lib/stockScreenerEngine";
import type { AlertScanReport } from "@/lib/screenerAlertScan";
import { formatCalendarDay, formatMatchDate } from "@/lib/timeFormat";
import { useTimeZone } from "@/lib/timeZone";
import { ConditionBuilder } from "@/stock-alerts/app/alerts/add/_components/ConditionBuilder";
import { conditionEntryLabel, conditionEntryToExpression, type ConditionEntry } from "@/stock-alerts/app/alerts/add/_components/types";

const TIMEFRAMES: { value: AlertTests["timeframe"]; label: string }[] = [
  { value: "1h", label: "Hourly" },
  { value: "1d", label: "Daily" },
  { value: "1wk", label: "Weekly" },
  { value: "1mo", label: "Monthly" },
];
/** The engine looks back over at most this many bars. */
const MAX_LOOKBACK = 250;

function Segmented<T extends string>({ value, options, onPick, testId }: { value: T; options: { value: T; label: string }[]; onPick: (v: T) => void; testId: string }) {
  return (
    <div className="flex rounded overflow-hidden border border-border/60 h-7" data-testid={testId}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={value === o.value}
          onClick={() => onPick(o.value)}
          className={`px-1.5 text-[10px] font-medium transition-colors ${value === o.value ? "bg-primary text-primary-foreground" : "bg-muted/20 text-muted-foreground hover:bg-muted/40"}`}
          data-testid={`${testId}-${o.value}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function AlertConditionEditor({ value, onChange }: { value: AlertTests; onChange: (v: AlertTests) => void }) {
  // A new row opens on the builder; a saved one shows its tests.
  const [adding, setAdding] = React.useState(value.tests.length === 0);
  const patch = (p: Partial<AlertTests>) => onChange({ ...value, ...p });

  const add = (entry: ConditionEntry) => {
    const expression = conditionEntryToExpression(entry);
    if (!expression) return;
    patch({ tests: [...value.tests, { expression, label: conditionEntryLabel(entry) || expression }] });
    setAdding(false);
  };

  return (
    <>
      <Segmented value={value.timeframe} options={TIMEFRAMES} onPick={(timeframe) => patch({ timeframe })} testId="alert-cond-tf" />
      {value.tests.map((t, i) => (
        <React.Fragment key={i}>
          {i > 0 && <span className="text-[10px] text-muted-foreground">{value.logic === "OR" ? "or" : "and"}</span>}
          <span className="inline-flex h-7 max-w-[360px] items-center gap-1 rounded-md border border-border bg-muted/20 pl-2 pr-1 text-[11px]" title={t.expression} data-testid={`alert-cond-test-${i}`}>
            <span className="truncate">{t.label}</span>
            <button type="button" aria-label={`Remove ${t.label}`} className="rounded p-0.5 text-muted-foreground hover:text-destructive" onClick={() => patch({ tests: value.tests.filter((_, j) => j !== i) })}>
              <X size={11} />
            </button>
          </span>
        </React.Fragment>
      ))}
      <button
        type="button"
        aria-expanded={adding}
        onClick={() => setAdding((v) => !v)}
        className="inline-flex h-7 items-center gap-1 rounded-md border border-border/60 px-2 text-[10px] text-muted-foreground hover:bg-muted/40"
        data-testid="alert-cond-add"
      >
        <Plus size={11} /> Add test
      </button>
      {value.tests.length > 1 && (
        <Segmented value={value.logic} options={[{ value: "AND", label: "All of them" }, { value: "OR", label: "Any of them" }]} onPick={(logic) => patch({ logic })} testId="alert-cond-logic" />
      )}
      <div className="flex items-center gap-1 ml-1 border-l border-border/40 pl-1.5">
        <Segmented
          value={value.lookbackBars ? "back" : "now"}
          options={[{ value: "now", label: "Latest bar" }, { value: "back", label: "Last bars" }]}
          onPick={(v) => patch({ lookbackBars: v === "now" ? 0 : value.lookbackBars || 5 })}
          testId="alert-cond-lookback"
        />
        {value.lookbackBars > 0 && (
          <input
            type="number"
            min={1}
            max={MAX_LOOKBACK}
            value={value.lookbackBars}
            aria-label="Bars to look back"
            onChange={(e) => patch({ lookbackBars: Math.max(1, Math.min(MAX_LOOKBACK, parseInt(e.target.value) || 1)) })}
            className="h-7 w-14 rounded-md border border-border bg-muted/20 px-1 text-center text-[11px]"
            data-testid="alert-cond-lookback-bars"
          />
        )}
      </div>
      {adding && (
        <div className="order-last w-full rounded-md border border-border/60 bg-background p-3" data-testid="alert-cond-builder">
          <p className="mb-2 text-[11px] text-muted-foreground">
            The same conditions as Add Alert and the Scanner, tested by the alert engine on its own prices. The screen runs its other conditions first, then asks about the names still left.
          </p>
          <div className="max-w-2xl"><ConditionBuilder onAdd={add} /></div>
        </div>
      )}
    </>
  );
}

/** Which day each side was on, and who wasn't checked. Nothing without an alert condition. */
export function AlertScanNote({ report }: { report: (AlertScanReport & { ownDate: string | null }) | null }) {
  const tz = useTimeZone();
  const [open, setOpen] = React.useState(false);
  if (!report) return null;
  const day = (bar: string) => (bar.includes("T") ? formatMatchDate(bar, tz) : formatCalendarDay(bar));
  const missed = report.unchecked;
  return (
    <div className="px-3 py-1 border-b border-border/40 text-[10px] text-muted-foreground shrink-0" data-testid="alert-scan-note">
      {report.bars.length > 0 && (
        <span>
          Alert engine prices to {report.bars.map((b) => `${day(b.latest)} (${ALERT_TIMEFRAME_LABELS[b.timeframe]})`).join(", ")}
          {report.ownDate ? `; the other conditions to ${formatCalendarDay(report.ownDate)}` : ""}.{" "}
        </span>
      )}
      {(missed.length > 0 || report.notAsked > 0) && (
        <span className="text-amber-800 dark:text-amber-400">
          {missed.length > 0 && (
            <>
              {missed.length} of {report.asked} names couldn&apos;t be checked, so {missed.length === 1 ? "it isn't" : "they aren't"} listed.{" "}
              <button type="button" className="underline" aria-expanded={open} onClick={() => setOpen((v) => !v)} data-testid="alert-scan-missed">
                {open ? "Hide" : missed.length === 1 ? "Which one?" : "Which ones?"}
              </button>
            </>
          )}
          {report.notAsked > 0 && ` Stopped before asking about ${report.notAsked}.`}
        </span>
      )}
      {open && missed.length > 0 && (
        <ul className="mt-1 max-h-40 overflow-y-auto" data-testid="alert-scan-missed-list">
          {missed.map((u, i) => (
            <li key={i}>
              <span className="font-mono text-foreground">{u.ticker}</span>: {u.reason}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
