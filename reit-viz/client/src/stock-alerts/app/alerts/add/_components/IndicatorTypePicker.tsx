// Ported from stockalert/apps/ui/web/app/alerts/add/_components/IndicatorTypePicker.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import { useEffect, useMemo, useRef, useState } from "react";
import { CheckIcon, ChevronRightIcon, ChevronsUpDownIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/stock-alerts/components/ui/button";
import { Input } from "@/stock-alerts/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/stock-alerts/components/ui/popover";
import {
  CATEGORY_OPTIONS,
  GROUPED_CATEGORY_OPTIONS,
  type CategoryOption,
} from "@/stock-alerts/app/alerts/add/_components/conditionCatalog";
import type { ConditionCategory } from "@/stock-alerts/app/alerts/add/_components/types";

/**
 * "Indicator type" picker for the condition builder: a click-through menu of
 * indicator groups (Price, Moving Averages, Momentum & Oscillators, …). Each
 * group heading expands on click to list its categories; the search box at the
 * top flattens the menu to the matching categories across every group.
 *
 * Deliberately NOT built on the base-ui Combobox: it drops any group with zero
 * rows, which makes collapsed groups disappear. This is a plain popover with
 * our own rows, so every heading is always rendered.
 */

type MenuGroup = { name: string; items: CategoryOption[]; total: number };

const ALL_GROUPS: MenuGroup[] = GROUPED_CATEGORY_OPTIONS.map((g) => ({
  name: g.group,
  items: g.options,
  total: g.options.length,
}));

// Match on the category label OR any of its signal labels, so typing "stoch"
// finds Stochastic / Slow Stoch / Kalman ROC and "response" finds Indicator
// Response. Every whitespace-separated term must match.
function matchesQuery(o: CategoryOption, query: string): boolean {
  const terms = query.split(/\s+/).filter(Boolean);
  return terms.every((t) => o.keywords.includes(t));
}

export function IndicatorTypePicker({
  value,
  onChange,
}: {
  value: ConditionCategory;
  onChange: (category: ConditionCategory) => void;
}) {
  const selected = useMemo(
    () => CATEGORY_OPTIONS.find((o) => o.value === value) ?? null,
    [value]
  );

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();

  // Groups the user has clicked open; the selected category's group starts open.
  const [expanded, setExpanded] = useState<Set<string>>(
    () => new Set(selected ? [selected.group] : [])
  );
  const toggleGroup = (name: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });

  // Searching ignores expansion: show every matching category under its group
  // heading and drop groups with no match. Browsing shows every heading.
  const groups = useMemo<MenuGroup[]>(() => {
    if (!q) return ALL_GROUPS;
    return ALL_GROUPS.map((g) => ({
      ...g,
      items: g.items.filter((o) => matchesQuery(o, q)),
    })).filter((g) => g.items.length > 0);
  }, [q]);
  const isGroupOpen = (g: MenuGroup) => Boolean(q) || expanded.has(g.name);

  // Keyboard: ↑/↓ move through the visible category rows, Enter picks.
  const visibleItems = useMemo(
    () => groups.flatMap((g) => (isGroupOpen(g) ? g.items : [])),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [groups, expanded, q]
  );
  const [active, setActive] = useState<string | null>(null);
  useEffect(() => {
    setActive(q ? (visibleItems[0]?.value ?? null) : null);
  }, [q, visibleItems]);
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!active) return;
    listRef.current
      ?.querySelector<HTMLElement>(`[data-value="${active}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const pick = (o: CategoryOption) => {
    onChange(o.value);
    setExpanded((prev) => new Set(prev).add(o.group));
    setOpen(false);
  };

  const inputRef = useRef<HTMLInputElement>(null);
  const onInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (visibleItems.length === 0) return;
      const i = visibleItems.findIndex((o) => o.value === active);
      const step = e.key === "ArrowDown" ? 1 : -1;
      const next =
        i === -1
          ? step === 1
            ? 0
            : visibleItems.length - 1
          : (i + step + visibleItems.length) % visibleItems.length;
      setActive(visibleItems[next].value);
    } else if (e.key === "Enter") {
      // Enter picks the highlighted row, or the first match while searching.
      // With nothing typed and nothing highlighted it must NOT silently pick
      // the first row of the open group (that would change the category).
      const o = visibleItems.find((x) => x.value === active) ?? (q ? visibleItems[0] : undefined);
      if (o) {
        e.preventDefault();
        pick(o);
      }
    }
  };

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          setQuery("");
          if (selected) setExpanded((prev) => new Set(prev).add(selected.group));
        }
      }}
    >
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          className="w-full justify-between font-normal"
        >
          <span className="truncate">{selected?.label ?? "Select indicator type"}</span>
          {selected && (
            <span className="text-muted-foreground ml-2 hidden truncate text-xs sm:inline">
              {selected.group}
            </span>
          )}
          <ChevronsUpDownIcon className="ml-auto size-3.5 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="w-[var(--radix-popover-trigger-width)] min-w-64 p-0"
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
            placeholder="Click a group below, or type to search all"
            className="h-8 border-none bg-transparent text-xs shadow-none focus-visible:ring-0"
          />
        </div>
        <div
          ref={listRef}
          className="max-h-[min(70vh,calc(var(--radix-popover-content-available-height)-3rem))] overflow-y-auto overscroll-contain p-1"
        >
          {groups.length === 0 && (
            <p className="text-muted-foreground py-4 text-center text-xs">
              No indicator matches.
            </p>
          )}
          {groups.map((g) => {
            const isOpen = isGroupOpen(g);
            return (
              <div key={g.name}>
                <button
                  type="button"
                  onClick={() => {
                    if (!q) toggleGroup(g.name);
                  }}
                  aria-expanded={isOpen}
                  className={cn(
                    "flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-xs font-medium",
                    q ? "cursor-default" : "hover:bg-accent hover:text-accent-foreground"
                  )}
                >
                  <ChevronRightIcon
                    className={cn(
                      "text-muted-foreground size-3.5 shrink-0 transition-transform",
                      isOpen && "rotate-90"
                    )}
                  />
                  {g.name}
                  <span className="text-muted-foreground ml-auto tabular-nums">
                    {q ? `${g.items.length}/${g.total}` : g.total}
                  </span>
                </button>
                {isOpen &&
                  g.items.map((o) => {
                    const isSelected = o.value === value;
                    const isActive = o.value === active;
                    return (
                      <button
                        type="button"
                        key={o.value}
                        data-value={o.value}
                        onClick={() => pick(o)}
                        onMouseMove={() => setActive(o.value)}
                        className={cn(
                          "flex w-full items-center rounded-md py-1 pr-2 pl-7 text-left text-xs/relaxed",
                          "hover:bg-accent hover:text-accent-foreground",
                          isActive && "bg-accent text-accent-foreground",
                          isSelected && "font-medium"
                        )}
                      >
                        {o.label}
                        {isSelected && <CheckIcon className="ml-auto size-3.5 shrink-0" />}
                      </button>
                    );
                  })}
              </div>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}
