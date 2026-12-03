// Ported from stockalert/apps/ui/web/components/channel-rules/TimeframeCheckboxes.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import { Checkbox } from "@/stock-alerts/components/ui/checkbox";
import { Label } from "@/stock-alerts/components/ui/label";

/** The timeframes a ticker channel can route. Order matches the worker/handlers. */
export const TIMEFRAME_OPTIONS = ["hourly", "daily", "weekly", "monthly"] as const;

export type Timeframe = (typeof TIMEFRAME_OPTIONS)[number];

interface Props {
  value: string[];
  onChange: (timeframes: string[]) => void;
  idPrefix: string;
  disabled?: boolean;
}

/**
 * TimeframeCheckboxes renders one checkbox per timeframe. The output preserves
 * TIMEFRAME_OPTIONS order regardless of click order, so stored lists are stable.
 */
export function TimeframeCheckboxes({ value, onChange, idPrefix, disabled }: Props) {
  const selected = new Set(value);

  function toggle(tf: Timeframe, checked: boolean) {
    const next = new Set(selected);
    if (checked) next.add(tf);
    else next.delete(tf);
    onChange(TIMEFRAME_OPTIONS.filter((t) => next.has(t)));
  }

  return (
    <div className="flex flex-wrap gap-4">
      {TIMEFRAME_OPTIONS.map((tf) => (
        <div key={tf} className="flex items-center gap-2">
          <Checkbox
            id={`${idPrefix}-${tf}`}
            checked={selected.has(tf)}
            onCheckedChange={(v) => toggle(tf, Boolean(v))}
            disabled={disabled}
          />
          <Label htmlFor={`${idPrefix}-${tf}`} className="cursor-pointer capitalize">
            {tf}
          </Label>
        </div>
      ))}
    </div>
  );
}
