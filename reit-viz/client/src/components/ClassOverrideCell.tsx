// One editable classification cell, shared by Universe › Workbook and Universe › Global
// (docs/global-classification-edit-plan.md §2.3) so both behave identically:
// click → type (datalist of the level's values) → Enter / blur saves, Escape cancels;
// clearing the text, or typing the baseline value, reverts. Edited cells are amber with a ●.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { commitClassificationOverride, type ClassificationField } from "@/lib/reclassificationOverrides";

export interface ClassOverrideCellProps {
  /** The override key (workbook ticker, or a global-only row id). */
  overrideKey: string;
  field: ClassificationField;
  /** Effective value shown in the cell. */
  value: string;
  /** The value "clear to revert" returns to (workbook raw, else the global file's). */
  base: string;
  /** This field carries an override. */
  overridden: boolean;
  /** <datalist> id with the level's values. */
  listId: string;
  /** Classes for the cell when NOT overridden (overridden cells are amber). */
  className?: string;
  /** Extra tooltip line (e.g. "Also changes this name on the Workbook tab"). */
  note?: string;
  testId?: string;
  /** Rendered after the value (e.g. a "WB" tag). */
  suffix?: ReactNode;
  /** After a save that changed the value: the field and its new value (the baseline after a revert). */
  onCommitted?: (field: ClassificationField, value: string) => void;
}

export function ClassOverrideCell({ overrideKey, field, value, base, overridden, listId, className = "text-muted-foreground", note, testId, suffix, onCommitted }: ClassOverrideCellProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);

  useEffect(() => {
    if (editing && ref.current) { ref.current.focus(); ref.current.select(); }
  }, [editing]);

  const start = () => { done.current = false; setDraft(value || ""); setEditing(true); };
  const commit = () => {
    if (done.current) return;
    done.current = true;
    const v = draft.trim();
    // Clearing the text reverts to the baseline; typing the baseline itself also drops the override.
    if (v !== (value || "") || v === "") {
      commitClassificationOverride(overrideKey, field, v, v === "" ? "" : base);
      const next = v === "" ? base : v;
      if (next !== (value || "")) onCommitted?.(field, next);
    }
    setEditing(false);
  };
  const cancel = () => { done.current = true; setEditing(false); };

  const title = [overridden ? "Reclassified (click to edit; clear text to revert)" : "Click to reclassify", note].filter(Boolean).join("\n");
  return (
    <td
      className={`py-1 px-2 cursor-text ${overridden ? "text-amber-800 dark:text-amber-400 font-medium bg-amber-500/5" : className}`}
      onClick={() => !editing && start()}
      title={editing ? undefined : `${value ? value + "\n" : ""}${title}`}
      data-testid={testId}
      data-overridden={overridden ? "true" : undefined}
    >
      {editing ? (
        <input
          ref={ref}
          type="text"
          list={listId}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") { e.preventDefault(); commit(); }
            else if (e.key === "Escape") { e.preventDefault(); cancel(); }
          }}
          className="w-full min-w-[120px] bg-background border border-primary/50 rounded px-1 py-0.5 text-[11px] text-foreground outline-none focus:border-primary"
          data-testid={testId ? `${testId}-input` : undefined}
        />
      ) : (
        <span className="inline-flex items-center gap-1 max-w-full">
          <span className="truncate">{value || <span className="opacity-50 italic">—</span>}</span>
          {overridden && <span className="text-[8px]">●</span>}
          {suffix}
        </span>
      )}
    </td>
  );
}
