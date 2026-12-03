// Ported from stockalert/apps/ui/web/components/channel-rules/ConditionRuleInput.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import { useId, useState } from "react";
import { Label } from "@/stock-alerts/components/ui/label";
import { ConditionBuilder } from "@/stock-alerts/app/alerts/add/_components/ConditionBuilder";
import { conditionEntryToExpression } from "@/stock-alerts/app/alerts/add/_components/types";
import type { ConditionEntry } from "@/stock-alerts/app/alerts/add/_components/types";

interface Props {
  value: string;
  onChange: (condition: string) => void;
}

/**
 * Category keywords stored as the channel condition instead of an expression.
 * discord/custom.go matches them; apps/grpc/discord_service validates them
 * (Discord custom channels and in-app condition rules alike).
 */
const KEYWORDS = ["price_level", "multi_timeframe"] as const;
type Keyword = (typeof KEYWORDS)[number];
type Mode = "specific" | Keyword;

function isKeyword(v: string): v is Keyword {
  return (KEYWORDS as readonly string[]).includes(v);
}

export function ConditionRuleInput({ value, onChange }: Props) {
  // One radio group per instance, so two inputs on a page don't share it.
  const group = useId();
  const [mode, setMode] = useState<Mode>(isKeyword(value) ? value : "specific");

  function handleModeChange(next: Mode) {
    setMode(next);
    onChange(next === "specific" ? "" : next);
  }

  function handleAdd(entry: ConditionEntry) {
    const expr = conditionEntryToExpression(entry);
    onChange(expr);
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <label className="flex items-center gap-2 cursor-pointer">
          <input
            type="radio"
            name={group}
            value="specific"
            checked={mode === "specific"}
            onChange={() => handleModeChange("specific")}
            className="accent-primary"
          />
          <Label className="cursor-pointer">Specific condition</Label>
        </label>
        <label className="flex items-center gap-2 cursor-pointer">
          <input
            type="radio"
            name={group}
            value="price_level"
            checked={mode === "price_level"}
            onChange={() => handleModeChange("price_level")}
            className="accent-primary"
          />
          <Label className="cursor-pointer">Any price level</Label>
        </label>
        <label className="flex items-center gap-2 cursor-pointer">
          <input
            type="radio"
            name={group}
            value="multi_timeframe"
            checked={mode === "multi_timeframe"}
            onChange={() => handleModeChange("multi_timeframe")}
            className="accent-primary"
          />
          <Label className="cursor-pointer">Any multi-timeframe alert</Label>
        </label>
      </div>

      {mode === "specific" && (
        <div className="rounded-lg border border-border p-4">
          <ConditionBuilder onAdd={handleAdd} />
          {value && !isKeyword(value) && (
            <p className="mt-3 text-sm text-muted-foreground">
              Selected:{" "}
              <code className="rounded bg-muted px-1.5 py-0.5 text-xs font-mono">
                {value}
              </code>
            </p>
          )}
          {!value && (
            <p className="mt-3 text-xs text-muted-foreground">
              Build a condition above, then click &quot;Add condition&quot; to set it.
            </p>
          )}
        </div>
      )}

      {mode === "price_level" && (
        <p className="text-sm text-muted-foreground">
          This channel will receive alerts for any price-level condition (e.g.{" "}
          <code className="rounded bg-muted px-1 py-0.5 text-xs font-mono">
            Close[-1] &lt; 150
          </code>
          ).
        </p>
      )}

      {mode === "multi_timeframe" && (
        <p className="text-sm text-muted-foreground">
          This channel will receive every alert that reads another timeframe: a
          condition with a{" "}
          <code className="rounded bg-muted px-1 py-0.5 text-xs font-mono">_weekly</code>
          {" / "}
          <code className="rounded bg-muted px-1 py-0.5 text-xs font-mono">_daily</code>
          {" "}operand (such as the &quot;Pullback in trend&quot; preset) or
          mixed-timeframe groups.
        </p>
      )}
    </div>
  );
}
