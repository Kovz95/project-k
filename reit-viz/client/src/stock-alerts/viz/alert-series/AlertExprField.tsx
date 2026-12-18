// The Alert indicator's expression in Charts' Indicators panel (components/IndicatorsPanel.tsx, InstanceRows): any
// alert-engine expression, a list of the engine's functions Charts has no indicator of its own for (or computes
// another way) to start from, and the engine's answer for it (docs/indicator-set-parity-plan.md §5 step 6).
import { useEffect, useId, useState } from "react";
import { Input } from "@/components/ui/input";
import { Hinted } from "@/components/Hinted";
import { indHint } from "@/lib/hints/indicatorsPanel";
import { alertSeriesStatus, useAlertSeriesStatusRev } from "./alert-series";
import { ALERT_EXPR_FUNCTIONS, alertExprNote } from "./alert-expr";

export function AlertExprField({
  value,
  placeholder,
  onPrice,
  onCommit,
  testid,
}: {
  value: string;
  placeholder?: string;
  /** The on-price indicator: only a series in price units draws there. */
  onPrice: boolean;
  onCommit: (expr: string) => void;
  testid: string;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  useAlertSeriesStatusRev();
  const listId = useId();
  const note = alertExprNote(alertSeriesStatus(value), onPrice);
  // Asked for on Enter or on leaving the box, not on every key: each new expression is a call to the engine.
  const commit = () => {
    const v = draft.trim();
    if (v && v !== value) onCommit(v);
  };
  return (
    <div className="space-y-0.5 w-full">
      <Hinted id="shared-ind-alert-expr" hint={indHint("shared-ind-alert-expr", note.text)}><Input
        list={listId}
        className="h-6 text-[10px] px-1.5 font-mono w-full"
        value={draft}
        placeholder={placeholder}
        spellCheck={false}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit();
          if (e.key === "Escape") setDraft(value);
        }}
        data-testid={testid}
      /></Hinted>
      <datalist id={listId}>
        {ALERT_EXPR_FUNCTIONS.map((f) => (
          <option key={f.call} value={f.call}>{f.label}</option>
        ))}
      </datalist>
      <div
        className={`text-[9px] leading-tight ${note.problem ? "text-amber-600 dark:text-amber-400" : "text-muted-foreground dark:text-muted-foreground/85"}`}
        data-testid={`${testid}-note`}
      >
        {note.text}
      </div>
    </div>
  );
}
