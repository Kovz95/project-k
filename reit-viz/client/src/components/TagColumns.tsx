// Custom tag columns on Universe › Workbook and Universe › Global (docs/custom-tags-plan.md §2.4).
// Both pages render these same pieces, so a column or value made on one shows on the other:
// there is one store (lib/tickerTags) and one key per company.
import { useEffect, useRef, useState } from "react";
import { MoreVertical, Plus, Tag } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Hinted } from "@/components/Hinted";
import {
  createTagColumn,
  deleteTagColumn,
  renameTagColumn,
  setTagValue,
  setTagValueBulk,
  tagColumnCount,
  tagColumnValues,
  tagValueOf,
  useTickerTags,
  type TagColumn,
} from "@/lib/tickerTags";
import "@/lib/hints/sharedPickers";

type RowLike = { ticker?: unknown; fdsTicker?: unknown };

/** One <datalist> per tag column with every value already used (all companies). */
export function TagValueDatalists({ prefix }: { prefix: string }) {
  const store = useTickerTags();
  return (
    <>
      {store.columns.map((c) => (
        <datalist key={c.id} id={`${prefix}-tag-values-${c.id}`}>
          {tagColumnValues(c.id, store).map((v) => <option key={v} value={v} />)}
        </datalist>
      ))}
    </>
  );
}

/** "+ Tag" header button: name a new column; it appears on both Universe tabs. */
export function AddTagColumnButton({ testId }: { testId: string }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const add = () => {
    if (createTagColumn(name)) {
      setName("");
      setOpen(false);
    }
  };
  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (!o) setName(""); }}>
      <Hinted id="shared-tag-add-column">
        <PopoverTrigger asChild>
          <button
            type="button"
            onClick={(e) => e.stopPropagation()}
            className="inline-flex items-center gap-0.5 px-1.5 h-5 rounded border border-dashed border-border text-[10px] font-mono normal-case tracking-normal text-muted-foreground hover:text-foreground hover:border-foreground/40 whitespace-nowrap"
            data-testid={testId}
          >
            <Plus className="w-3 h-3" /> Tag
          </button>
        </PopoverTrigger>
      </Hinted>
      {/* No focus return on close: a refocused trigger re-opens its hover hint, which then
          sits over the first row's cells and eats the next click. */}
      <PopoverContent className="w-64 p-2 space-y-1.5" align="end" onClick={(e) => e.stopPropagation()} onCloseAutoFocus={(e) => e.preventDefault()}>
        <div className="text-[11px] font-medium">New tag column</div>
        <input
          autoFocus
          value={name}
          maxLength={40}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") { e.preventDefault(); add(); }
            else if (e.key === "Escape") setOpen(false);
          }}
          placeholder="Column name, e.g. Theme"
          className="w-full h-7 px-2 text-xs bg-background border border-border rounded focus:outline-none focus:ring-1 focus:ring-primary"
          data-testid={`${testId}-name`}
        />
        <div className="text-[10px] text-muted-foreground leading-snug">
          Shows on Universe › Workbook and Global. Type a value in any name's cell, then filter by it on any ticker picker.
        </div>
        <button
          type="button"
          disabled={!name.trim()}
          onClick={add}
          className="w-full h-6 rounded bg-primary text-primary-foreground text-[11px] font-medium disabled:opacity-40"
          data-testid={`${testId}-create`}
        >
          Add column
        </button>
      </PopoverContent>
    </Popover>
  );
}

/** The ⋮ menu in a tag column header: rename, tag every shown row, delete. */
export function TagColumnMenu({ column, shownRows, testId }: { column: TagColumn; shownRows: RowLike[]; testId: string }) {
  const n = shownRows.length;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          onClick={(e) => e.stopPropagation()}
          className="text-muted-foreground hover:text-foreground"
          aria-label={`${column.name} column menu`}
          data-testid={`${testId}-menu`}
        >
          <MoreVertical className="w-3 h-3" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="text-xs" onClick={(e) => e.stopPropagation()}>
        <DropdownMenuItem
          data-testid={`${testId}-rename`}
          onSelect={() => {
            const next = window.prompt(`Rename the "${column.name}" tag column`, column.name);
            if (next != null) renameTagColumn(column.id, next);
          }}
        >
          Rename…
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={n === 0}
          data-testid={`${testId}-bulk`}
          onSelect={() => {
            const v = window.prompt(
              `Set "${column.name}" on the ${n.toLocaleString()} row${n === 1 ? "" : "s"} shown (after filters).\nLeave it empty to clear their value.`,
              "",
            );
            if (v != null) setTagValueBulk(column.id, shownRows, v);
          }}
        >
          Tag the {n.toLocaleString()} row{n === 1 ? "" : "s"} shown…
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          className="text-destructive focus:text-destructive"
          data-testid={`${testId}-delete`}
          onSelect={() => {
            const count = tagColumnCount(column.id);
            if (window.confirm(`Delete the "${column.name}" tag column?\n\n${count.toLocaleString()} name${count === 1 ? "" : "s"} lose their value, on both Universe tabs, and any filter on it stops applying.`)) {
              deleteTagColumn(column.id);
            }
          }}
        >
          Delete column…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Header label for a tag column (icon + name). */
export function TagColumnLabel({ column }: { column: TagColumn }) {
  return (
    <span className="inline-flex items-center gap-0.5 normal-case" title={`Your tag column "${column.name}": click a cell to type a value. Shared with the other Universe tab.`}>
      <Tag className="w-2.5 h-2.5 text-violet-600 dark:text-violet-300" />
      {column.name}
    </span>
  );
}

/** One editable tag cell: click → type (the column's values suggested) → Enter / blur saves,
 *  Escape cancels, clear the text to remove the value. */
export function TagCell({ row, column, listId, testId, className = "py-1 px-2" }: { row: RowLike; column: TagColumn; listId: string; testId?: string; className?: string }) {
  useTickerTags(); // re-render on store changes
  const value = tagValueOf(row as any, column.id) ?? "";
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => {
    if (editing && ref.current) { ref.current.focus(); ref.current.select(); }
  }, [editing]);
  const start = () => { done.current = false; setDraft(value); setEditing(true); };
  const commit = () => {
    if (done.current) return;
    done.current = true;
    if (draft.trim() !== value) setTagValue(column.id, row as any, draft);
    setEditing(false);
  };
  return (
    <td
      className={`${className} cursor-text ${value ? "text-violet-800 dark:text-violet-300" : "text-muted-foreground"}`}
      onClick={() => !editing && start()}
      title={editing ? undefined : `${value ? value + "\n" : ""}${column.name}: click to ${value ? "edit (clear the text to remove)" : "tag"}. Shared with the other Universe tab.`}
      data-testid={testId}
    >
      {editing ? (
        <input
          ref={ref}
          type="text"
          list={listId}
          value={draft}
          maxLength={60}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") { e.preventDefault(); commit(); }
            else if (e.key === "Escape") { e.preventDefault(); done.current = true; setEditing(false); }
          }}
          className="w-full min-w-[90px] bg-background border border-primary/50 rounded px-1 py-0.5 text-[11px] text-foreground outline-none focus:border-primary"
          data-testid={testId ? `${testId}-input` : undefined}
        />
      ) : value ? (
        <span className="inline-block max-w-[140px] truncate align-bottom px-1 rounded bg-violet-500/10">{value}</span>
      ) : (
        <span className="opacity-30">+</span>
      )}
    </td>
  );
}
