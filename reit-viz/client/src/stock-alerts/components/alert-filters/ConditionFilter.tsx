// Ported from stockalert/apps/ui/web/components/alert-filters/ConditionFilter.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import * as React from "react";
import { Label } from "@/stock-alerts/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/stock-alerts/components/ui/select";
import { useAlertConditionOptions } from "@/stock-alerts/lib/hooks/useAlerts";
import { ConditionSearchCombobox } from "@/stock-alerts/components/alert-filters/ConditionSearchCombobox";

const ALL_INDICATORS = "__all_indicators__";

/**
 * Guided condition filter: pick an INDICATOR (step 1), then a specific
 * CONDITION within it, or type free text (step 2). Both dropdowns are driven by
 * the conditions that actually exist across the user's alerts (via
 * useAlertConditionOptions), so every indicator listed has real conditions
 * under it and every picked condition is guaranteed to match.
 *
 * - Indicator → `conditionType` (an indicator token; the server narrows to it).
 * - Condition → `conditionSearch` (an exact expression or free text).
 */
export function ConditionFilter({
  conditionType,
  conditionSearch,
  onChange,
}: {
  conditionType: string;
  conditionSearch: string;
  onChange: (patch: {
    conditionType?: string;
    conditionSearch?: string;
  }) => void;
}) {
  const { data: options = [], isLoading } = useAlertConditionOptions();

  // Distinct indicators actually present in the user's alerts, most-used first.
  const indicators = React.useMemo(() => {
    const m = new Map<string, { key: string; label: string; count: number }>();
    for (const o of options) {
      const e = m.get(o.indicatorKey);
      if (e) e.count += o.count;
      else m.set(o.indicatorKey, { key: o.indicatorKey, label: o.indicatorLabel, count: o.count });
    }
    return Array.from(m.values()).sort(
      (a, b) => b.count - a.count || a.label.localeCompare(b.label)
    );
  }, [options]);

  return (
    <div className="space-y-2">
      <div className="space-y-1">
        <Label className="text-xs">Indicator</Label>
        <Select
          value={conditionType || ALL_INDICATORS}
          onValueChange={(v) =>
            // Changing the indicator resets the chosen condition below.
            onChange({
              conditionType: v === ALL_INDICATORS ? "" : v,
              conditionSearch: "",
            })
          }
        >
          <SelectTrigger className="h-8 w-full text-xs">
            <SelectValue
              placeholder={isLoading ? "Loading indicators…" : "All indicators"}
            />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL_INDICATORS}>All indicators</SelectItem>
            {indicators.map((ind) => (
              <SelectItem key={ind.key} value={ind.key}>
                {ind.label} ({ind.count})
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-1">
        <Label className="text-xs">
          Condition{" "}
          <span className="text-muted-foreground font-normal">
            {conditionType ? "(within indicator)" : "(or search across all)"}
          </span>
        </Label>
        <ConditionSearchCombobox
          value={conditionSearch}
          onChange={(v) => onChange({ conditionSearch: v })}
          conditionType={conditionType}
        />
      </div>
    </div>
  );
}
