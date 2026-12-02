// Custom tag columns on Universe › Workbook and Universe › Global (docs/custom-tags-plan.md §2.4).
// Both pages render these same pieces, so a column or value made on one shows on the other:
// there is one store (lib/tickerTags) and one key per company.
// Built-in columns (sys-…, the Long/Short Book) render read-only: no edit, rename or
// delete, and they're never offered as a target for tagging.
import { useEffect, useRef, useState } from "react";
import { Briefcase, MoreVertical, Plus, Tag } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Hinted } from "@/components/Hinted";
import {
  createTagColumn,
  deleteTagColumn,
  isSystemTagColumn,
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
      {store.columns.filter((c) => !isSystemTagColumn(c.id)).map((c) => (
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
  if (isSystemTagColumn(column.id)) {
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
        <DropdownMenuContent align="start" className="text-xs max-w-[240px]" onClick={(e) => e.stopPropagation()}>
          <div className="px-2 py-1 text-[10px] text-muted-foreground leading-snug">Built in and read-only: Long / Short from your Long/Short Book.</div>
          <DropdownMenuItem data-testid={`${testId}-open-book`} onSelect={() => { window.location.hash = "#/book"; }}>
            Edit on Long/Short Book
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    );
  }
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

const NEW_COLUMN = "__new__";

/** "Tag all members" for a list of symbols (a basket's members): pick a tag column (or
 *  make one) and a value; every member gets it, so the list becomes a filter on every
 *  ticker picker. An empty value clears the column for these names. */
export function TagMembersButton({ tickers, suggestedValue, testId }: { tickers: string[]; suggestedValue?: string; testId: string }) {
  const tagStore = useTickerTags();
  // Built-in columns can't be written to.
  const store = { ...tagStore, columns: tagStore.columns.filter((c) => !isSystemTagColumn(c.id)) };
  const [open, setOpen] = useState(false);
  const [columnId, setColumnId] = useState<string>("");
  const [newName, setNewName] = useState("");
  const [value, setValue] = useState("");
  const [done, setDone] = useState<string | null>(null);
  const reset = () => {
    setColumnId(store.columns[0]?.id ?? NEW_COLUMN);
    setNewName("");
    setValue(suggestedValue ?? "");
    setDone(null);
  };
  const isNew = columnId === NEW_COLUMN || store.columns.length === 0;
  const colName = isNew ? newName.trim() : store.columns.find((c) => c.id === columnId)?.name ?? "";
  const canApply = tickers.length > 0 && (!isNew || !!newName.trim()) && (isNew ? !!value.trim() : true);
  const apply = () => {
    if (!canApply) return;
    const id = isNew ? createTagColumn(newName) : columnId;
    if (!id) return;
    setTagValueBulk(id, tickers, value);
    setDone(value.trim() ? `Tagged ${tickers.length} name${tickers.length === 1 ? "" : "s"} as ${colName} = ${value.trim()}.` : `Cleared ${colName} on ${tickers.length} name${tickers.length === 1 ? "" : "s"}.`);
    if (isNew) setColumnId(id);
  };
  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (o) reset(); }}>
      <Hinted id="shared-tag-members">
        <PopoverTrigger asChild>
          <button
            type="button"
            disabled={tickers.length === 0}
            className="text-muted-foreground hover:text-violet-700 dark:hover:text-violet-300 flex-shrink-0 disabled:opacity-40"
            aria-label="Tag all members"
            data-testid={testId}
          >
            <Tag className="w-3.5 h-3.5" />
          </button>
        </PopoverTrigger>
      </Hinted>
      <PopoverContent className="w-72 p-2 space-y-1.5" align="end" onCloseAutoFocus={(e) => e.preventDefault()}>
        <div className="text-[11px] font-medium">Tag all {tickers.length} member{tickers.length === 1 ? "" : "s"}</div>
        <select
          value={isNew ? NEW_COLUMN : columnId}
          onChange={(e) => { setColumnId(e.target.value); setDone(null); }}
          className="w-full h-7 px-1.5 text-xs bg-background border border-border rounded"
          data-testid={`${testId}-column`}
        >
          {store.columns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          <option value={NEW_COLUMN}>+ New tag column…</option>
        </select>
        {isNew && (
          <input
            value={newName}
            maxLength={40}
            onChange={(e) => { setNewName(e.target.value); setDone(null); }}
            placeholder="New column name, e.g. Book"
            className="w-full h-7 px-2 text-xs bg-background border border-border rounded focus:outline-none focus:ring-1 focus:ring-primary"
            data-testid={`${testId}-new-name`}
          />
        )}
        <input
          value={value}
          maxLength={60}
          list={!isNew ? `tag-members-values-${columnId}` : undefined}
          onChange={(e) => { setValue(e.target.value); setDone(null); }}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); apply(); } }}
          placeholder={isNew ? "Value, e.g. Long" : "Value (empty clears it for these names)"}
          className="w-full h-7 px-2 text-xs bg-background border border-border rounded focus:outline-none focus:ring-1 focus:ring-primary"
          data-testid={`${testId}-value`}
        />
        {!isNew && (
          <datalist id={`tag-members-values-${columnId}`}>
            {tagColumnValues(columnId, store).map((v) => <option key={v} value={v} />)}
          </datalist>
        )}
        <button
          type="button"
          disabled={!canApply}
          onClick={apply}
          className="w-full h-6 rounded bg-primary text-primary-foreground text-[11px] font-medium disabled:opacity-40"
          data-testid={`${testId}-apply`}
        >
          {value.trim() || isNew ? `Tag ${tickers.length} name${tickers.length === 1 ? "" : "s"}` : `Clear for ${tickers.length} name${tickers.length === 1 ? "" : "s"}`}
        </button>
        {done && <div className="text-[10px] text-emerald-700 dark:text-emerald-400" data-testid={`${testId}-done`}>{done}</div>}
        <div className="text-[10px] text-muted-foreground leading-snug">
          Shows on Universe › Workbook and Global, and as a filter on every ticker picker. Names that already have a value in this column are overwritten.
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** A list's make-up by tag column: "Theme: AI 4 · Towers 2 · untagged 1". Nothing when
 *  no member carries a tag. */
export function TagMix({ tickers, testId }: { tickers: string[]; testId?: string }) {
  const store = useTickerTags();
  const lines = store.columns
    .map((c) => {
      const counts = new Map<string, number>();
      let untagged = 0;
      for (const t of tickers) {
        const v = tagValueOf(t, c.id, store);
        if (v) counts.set(v, (counts.get(v) ?? 0) + 1);
        else untagged++;
      }
      return { c, parts: [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])), untagged };
    })
    .filter((x) => x.parts.length > 0);
  if (!lines.length) return null;
  return (
    <div className="flex flex-col gap-0.5 text-[10px] text-muted-foreground" data-testid={testId}>
      {lines.map(({ c, parts, untagged }) => (
        <div key={c.id} className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
          <span className="inline-flex items-center gap-0.5 font-medium text-foreground">
            <Tag className="w-2.5 h-2.5 text-violet-600 dark:text-violet-300" />
            {c.name}:
          </span>
          {parts.map(([v, n]) => (
            <span key={v} className="px-1 rounded bg-violet-500/10 text-violet-800 dark:text-violet-300 font-mono">{v} {n}</span>
          ))}
          {untagged > 0 && <span className="font-mono">untagged {untagged}</span>}
        </div>
      ))}
    </div>
  );
}

/** Header label for a tag column (icon + name). */
export function TagColumnLabel({ column }: { column: TagColumn }) {
  if (isSystemTagColumn(column.id)) {
    return (
      <span className="inline-flex items-center gap-0.5 normal-case" title={`"${column.name}": Long / Short from your Long/Short Book. Read-only here; edit the book on its page.`}>
        <Briefcase className="w-2.5 h-2.5 text-sky-600 dark:text-sky-300" />
        {column.name}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-0.5 normal-case" title={`Your tag column "${column.name}": click a cell to type a value. Shared with the other Universe tab.`}>
      <Tag className="w-2.5 h-2.5 text-violet-600 dark:text-violet-300" />
      {column.name}
    </span>
  );
}

/** One editable tag cell: click → type (the column's values suggested) → Enter / blur saves,
 *  Escape cancels, clear the text to remove the value. */
export function TagCell(props: { row: RowLike; column: TagColumn; listId: string; testId?: string; className?: string }) {
  return isSystemTagColumn(props.column.id) ? <SystemTagCell {...props} /> : <EditableTagCell {...props} />;
}

/** A built-in column's cell: the value as a badge (Long green, Short red), no editing. */
function SystemTagCell({ row, column, testId, className = "py-1 px-2" }: { row: RowLike; column: TagColumn; testId?: string; className?: string }) {
  useTickerTags(); // re-render on store changes
  const value = tagValueOf(row as any, column.id) ?? "";
  const tone = value === "Long" ? "text-emerald-700 dark:text-emerald-400 border-emerald-500/50"
    : value === "Short" ? "text-rose-700 dark:text-rose-400 border-rose-500/50"
      : "text-foreground border-border";
  return (
    <td
      className={className}
      title={value ? `${value} in your Long/Short Book. Read-only here: edit the book on its page.` : `Not in your Long/Short Book.`}
      data-testid={testId}
      data-value={value}
    >
      {value ? (
        <a
          href="#/book"
          onClick={(e) => e.stopPropagation()}
          className={`inline-block px-1 rounded border text-[10px] font-semibold leading-tight ${tone}`}
        >
          {value}
        </a>
      ) : (
        <span className="opacity-30">·</span>
      )}
    </td>
  );
}

function EditableTagCell({ row, column, listId, testId, className = "py-1 px-2" }: { row: RowLike; column: TagColumn; listId: string; testId?: string; className?: string }) {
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
