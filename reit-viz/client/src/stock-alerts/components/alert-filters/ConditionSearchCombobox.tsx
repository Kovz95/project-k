// Ported from stockalert/apps/ui/web/components/alert-filters/ConditionSearchCombobox.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import * as React from "react";
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxGroup,
  ComboboxInput,
  ComboboxItem,
  ComboboxLabel,
  ComboboxList,
} from "@/stock-alerts/components/ui/combobox";
import { useAlertConditionOptions } from "@/stock-alerts/lib/hooks/useAlerts";
import { conditionTypeLabel, type ConditionOption } from "@/stock-alerts/lib/alert-filters";

type Group = { label: string; total: number; options: ConditionOption[] };

/**
 * Condition-search picker: a searchable dropdown pre-filled with the exact
 * condition expressions that exist across the user's live alerts, grouped by
 * indicator. Typing filters the list predictively and is itself committed as the
 * search term, so free-form searches still work — the dropdown just turns the
 * "guess the syntax" problem into "pick a real condition".
 *
 * `value` / `onChange` map to `filters.conditionSearch`. When a `conditionType`
 * token is selected in the sibling picker, the list narrows to conditions that
 * reference it (matching the server's substring semantics).
 */
export function ConditionSearchCombobox({
  value,
  onChange,
  conditionType,
}: {
  value: string;
  onChange: (next: string) => void;
  conditionType: string;
}) {
  const { data: options = [], isLoading } = useAlertConditionOptions();

  const groups = React.useMemo<Group[]>(() => {
    const q = value.trim().toLowerCase();
    const typeToken = conditionType.trim().toLowerCase();

    const filtered = options.filter((o) => {
      const expr = o.expression.toLowerCase();
      if (typeToken && !expr.includes(typeToken)) return false;
      if (!q) return true;
      return expr.includes(q) || o.indicatorLabel.toLowerCase().includes(q);
    });

    const byLabel = new Map<string, ConditionOption[]>();
    for (const o of filtered) {
      const arr = byLabel.get(o.indicatorLabel);
      if (arr) arr.push(o);
      else byLabel.set(o.indicatorLabel, [o]);
    }

    const result: Group[] = [];
    for (const [label, opts] of byLabel) {
      opts.sort((a, b) => b.count - a.count || a.expression.localeCompare(b.expression));
      result.push({
        label,
        total: opts.reduce((n, o) => n + o.count, 0),
        options: opts,
      });
    }
    result.sort((a, b) => b.total - a.total || a.label.localeCompare(b.label));
    return result;
  }, [options, value, conditionType]);

  const items = React.useMemo(
    () => groups.flatMap((g) => g.options.map((o) => ({ value: o.expression }))),
    [groups]
  );

  const placeholder = isLoading
    ? "Loading conditions…"
    : conditionType
      ? `Search ${conditionTypeLabel(conditionType)} conditions…`
      : "Search or pick a condition…";

  return (
    <Combobox
      items={items}
      value={value}
      inputValue={value}
      onInputValueChange={onChange}
      onValueChange={(v) => {
        const expr = Array.isArray(v) ? v[0] : v;
        onChange(expr ?? "");
      }}
    >
      <ComboboxInput
        className="h-8 w-full text-xs"
        placeholder={placeholder}
        showClear={Boolean(value)}
      />
      <ComboboxContent>
        <ComboboxEmpty>
          {options.length === 0
            ? "No conditions in your alerts yet."
            : "No saved condition matches — your text is still applied as a search."}
        </ComboboxEmpty>
        <ComboboxList>
          {groups.map((group) => (
            <ComboboxGroup key={group.label}>
              <ComboboxLabel>
                {group.label}
                <span className="text-muted-foreground ml-1">({group.options.length})</span>
              </ComboboxLabel>
              {group.options.map((o) => (
                <ComboboxItem key={o.expression} value={o.expression}>
                  <span className="font-mono">{o.expression}</span>
                  {o.count > 1 && (
                    <span className="text-muted-foreground ml-auto pr-4 tabular-nums">
                      ×{o.count}
                    </span>
                  )}
                </ComboboxItem>
              ))}
            </ComboboxGroup>
          ))}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}
