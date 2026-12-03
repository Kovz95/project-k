// Ported from stockalert/apps/ui/web/components/ui/grouped-multi-select.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import * as React from "react";
import {
  CheckIcon,
  ChevronRightIcon,
  ChevronsUpDownIcon,
  MinusIcon,
  XIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/stock-alerts/components/ui/button";
import { Input } from "@/stock-alerts/components/ui/input";
import { Badge } from "@/stock-alerts/components/ui/badge";
import { Popover, PopoverContent, PopoverTrigger } from "@/stock-alerts/components/ui/popover";
import type { GroupedItem, OptionGroup } from "@/stock-alerts/lib/hierarchy-groups";

export type { GroupedItem, OptionGroup };

/**
 * Click-through group menu for picking one or many values out of a long list:
 * one heading per group (region, parent sector, …), click to expand, search
 * box at the top flattens to the matching options across every group. The
 * heading's own checkbox selects / clears the whole group.
 *
 * Same construction as the "Indicator type" picker (plain popover with our
 * own rows) so collapsed groups are always rendered — the base-ui Combobox
 * drops any group with zero visible rows.
 */
export function GroupedMultiSelect({
  label,
  groups,
  selected,
  onChange,
  single = false,
  chips = false,
  stale = [],
  placeholder,
  searchPlaceholder = "Click a group below, or type to search all",
  emptyText = "No matches.",
  className,
  contentClassName,
  labelOf,
  disabled,
}: {
  /** Trigger text (and chip-mode placeholder prefix). */
  label: string;
  groups: OptionGroup[];
  selected: string[];
  onChange: (next: string[]) => void;
  /** Radio behaviour: one value, closes on pick. */
  single?: boolean;
  /** Render removable chips under the trigger instead of a count badge. */
  chips?: boolean;
  /** Selected values that are no longer in `groups` (shown with a warning tint). */
  stale?: string[];
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  className?: string;
  contentClassName?: string;
  /** Display label for a selected value (chips / single trigger). */
  labelOf?: (value: string) => string;
  disabled?: boolean;
}) {
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const q = query.trim().toLowerCase();
  const selectedSet = React.useMemo(() => new Set(selected), [selected]);
  const staleSet = React.useMemo(() => new Set(stale), [stale]);

  const labelFor = React.useCallback(
    (v: string) => {
      if (labelOf) return labelOf(v);
      for (const g of groups) for (const it of g.items) if (it.value === v) return it.label;
      return v;
    },
    [groups, labelOf]
  );

  // Groups the user has opened; groups holding a selection start open.
  const [expanded, setExpanded] = React.useState<Set<string>>(() => new Set());
  const openSelectedGroups = React.useCallback(() => {
    setExpanded((prev) => {
      const next = new Set(prev);
      for (const g of groups) if (g.items.some((it) => selectedSet.has(it.value))) next.add(g.name);
      return next;
    });
  }, [groups, selectedSet]);
  const toggleGroup = (name: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });

  const visibleGroups = React.useMemo<OptionGroup[]>(() => {
    if (!q) return groups;
    const terms = q.split(/\s+/).filter(Boolean);
    const hit = (it: GroupedItem, gname: string) => {
      const hay = `${it.label} ${it.value} ${gname}`.toLowerCase();
      return terms.every((t) => hay.includes(t));
    };
    return groups
      .map((g) => ({ ...g, items: g.items.filter((it) => hit(it, g.name)) }))
      .filter((g) => g.items.length > 0);
  }, [groups, q]);
  const isGroupOpen = (g: OptionGroup) => Boolean(q) || expanded.has(g.name);

  const visibleItems = React.useMemo(
    () => visibleGroups.flatMap((g) => (isGroupOpen(g) ? g.items : [])),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [visibleGroups, expanded, q]
  );
  const [active, setActive] = React.useState<string | null>(null);
  React.useEffect(() => {
    setActive(q ? (visibleItems[0]?.value ?? null) : null);
  }, [q, visibleItems]);
  const listRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (!active) return;
    listRef.current
      ?.querySelector<HTMLElement>(`[data-value="${CSS.escape(active)}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const toggle = (value: string) => {
    if (single) {
      onChange(selectedSet.has(value) ? [] : [value]);
      setOpen(false);
      return;
    }
    if (selectedSet.has(value)) onChange(selected.filter((v) => v !== value));
    else onChange([...selected, value]);
  };
  const toggleWholeGroup = (g: OptionGroup) => {
    const values = g.items.map((it) => it.value);
    const allOn = values.every((v) => selectedSet.has(v));
    if (allOn) onChange(selected.filter((v) => !values.includes(v)));
    else onChange([...selected, ...values.filter((v) => !selectedSet.has(v))]);
  };
  const remove = (v: string) => onChange(selected.filter((x) => x !== v));

  const inputRef = React.useRef<HTMLInputElement>(null);
  const onInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (visibleItems.length === 0) return;
      const i = visibleItems.findIndex((o) => o.value === active);
      const step = e.key === "ArrowDown" ? 1 : -1;
      const next =
        i === -1 ? (step === 1 ? 0 : visibleItems.length - 1) : (i + step + visibleItems.length) % visibleItems.length;
      setActive(visibleItems[next].value);
    } else if (e.key === "Enter") {
      // Enter toggles the highlighted row, or the first match while searching.
      // With nothing typed and nothing highlighted it must not pick anything.
      const o = visibleItems.find((x) => x.value === active) ?? (q ? visibleItems[0] : undefined);
      if (o) {
        e.preventDefault();
        toggle(o.value);
      }
    }
  };

  const total = groups.reduce((n, g) => n + g.items.length, 0);
  const triggerText = single
    ? selected[0]
      ? labelFor(selected[0])
      : (placeholder ?? label)
    : chips
      ? (placeholder ?? `All ${label.toLowerCase()}`)
      : label;

  return (
    <div className={cn(chips && "space-y-1.5")}>
      <Popover
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (next) {
            setQuery("");
            openSelectedGroups();
          }
        }}
      >
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="outline"
            size="sm"
            role="combobox"
            aria-expanded={open}
            disabled={disabled}
            className={cn("h-8 justify-between gap-1 text-xs font-normal", chips && "w-full", className)}
          >
            <span className="truncate">{triggerText}</span>
            {!single && !chips && selected.length > 0 && (
              <span className="rounded-full bg-primary px-1.5 py-0.5 text-[10px] leading-none text-primary-foreground">
                {selected.length}
              </span>
            )}
            <ChevronsUpDownIcon className="ml-auto size-3.5 shrink-0 opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          className={cn("w-[var(--radix-popover-trigger-width)] min-w-72 p-0", contentClassName)}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            inputRef.current?.focus();
          }}
        >
          <div className="border-b p-1">
            <Input
              ref={inputRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={onInputKeyDown}
              placeholder={searchPlaceholder}
              className="h-8 border-none bg-transparent text-xs shadow-none focus-visible:ring-0"
            />
          </div>
          <div
            ref={listRef}
            className="max-h-[min(70vh,calc(var(--radix-popover-content-available-height)-3rem))] overflow-y-auto overscroll-contain p-1"
          >
            {visibleGroups.length === 0 && (
              <p className="text-muted-foreground py-4 text-center text-xs">{emptyText}</p>
            )}
            {visibleGroups.map((g) => {
              const isOpen = isGroupOpen(g);
              const nSel = g.items.filter((it) => selectedSet.has(it.value)).length;
              const allOn = nSel > 0 && nSel === g.items.length;
              return (
                <div key={g.name}>
                  <div
                    className={cn(
                      "flex w-full items-center gap-1.5 rounded-md px-1.5 py-1.5 text-left text-xs font-medium",
                      q ? "cursor-default" : "hover:bg-accent hover:text-accent-foreground"
                    )}
                  >
                    {!single && (
                      <button
                        type="button"
                        aria-label={allOn ? `Clear ${g.name}` : `Select all ${g.name}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleWholeGroup(g);
                        }}
                        className={cn(
                          "border-input flex size-4 shrink-0 items-center justify-center rounded-[4px] border",
                          nSel > 0 && "bg-primary text-primary-foreground border-primary"
                        )}
                      >
                        {allOn ? (
                          <CheckIcon className="size-3" />
                        ) : nSel > 0 ? (
                          <MinusIcon className="size-3" />
                        ) : null}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        if (!q) toggleGroup(g.name);
                      }}
                      aria-expanded={isOpen}
                      className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                    >
                      <ChevronRightIcon
                        className={cn(
                          "text-muted-foreground size-3.5 shrink-0 transition-transform",
                          isOpen && "rotate-90"
                        )}
                      />
                      <span className="truncate">{g.name}</span>
                      <span className="text-muted-foreground ml-auto shrink-0 tabular-nums">
                        {nSel > 0 ? `${nSel}/` : ""}
                        {g.items.length}
                      </span>
                    </button>
                  </div>
                  {isOpen &&
                    g.items.map((it) => {
                      const isSelected = selectedSet.has(it.value);
                      const isActive = it.value === active;
                      return (
                        <button
                          type="button"
                          key={it.value}
                          data-value={it.value}
                          onClick={() => toggle(it.value)}
                          onMouseMove={() => setActive(it.value)}
                          className={cn(
                            "flex w-full items-center gap-2 rounded-md py-1 pr-2 pl-7 text-left text-xs/relaxed",
                            "hover:bg-accent hover:text-accent-foreground",
                            isActive && "bg-accent text-accent-foreground",
                            isSelected && "font-medium"
                          )}
                        >
                          {!single && (
                            <span
                              className={cn(
                                "border-input flex size-3.5 shrink-0 items-center justify-center rounded-[3px] border",
                                isSelected && "bg-primary text-primary-foreground border-primary"
                              )}
                            >
                              {isSelected && <CheckIcon className="size-2.5" />}
                            </span>
                          )}
                          <span className="truncate">{it.label}</span>
                          {it.count != null && (
                            <span className="text-muted-foreground ml-auto shrink-0 tabular-nums">{it.count}</span>
                          )}
                          {single && isSelected && <CheckIcon className="ml-auto size-3.5 shrink-0" />}
                        </button>
                      );
                    })}
                </div>
              );
            })}
          </div>
          {!single && selected.length > 0 && (
            <div className="flex items-center justify-between border-t px-2 py-1 text-[11px] text-muted-foreground">
              <span>
                {selected.length} of {total} selected
              </span>
              <button type="button" className="hover:text-foreground underline" onClick={() => onChange([])}>
                Clear
              </button>
            </div>
          )}
        </PopoverContent>
      </Popover>
      {chips && !single && selected.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {selected.map((v) => (
            <Badge
              key={v}
              variant="secondary"
              className={cn("gap-1 pr-1 text-xs font-normal", staleSet.has(v) && "border-destructive/50 text-destructive")}
              title={staleSet.has(v) ? "No rows match this with the other filters applied" : undefined}
            >
              {labelFor(v)}
              <button
                type="button"
                onClick={() => remove(v)}
                aria-label={`Remove ${labelFor(v)}`}
                className="rounded hover:bg-muted-foreground/20"
              >
                <XIcon className="size-3" />
              </button>
            </Badge>
          ))}
        </div>
      )}
    </div>
  );
}
