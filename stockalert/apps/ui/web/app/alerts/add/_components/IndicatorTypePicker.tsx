"use client";

import { useMemo, useState } from "react";
import { ChevronRightIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  Combobox,
  ComboboxCollection,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxGroup,
  ComboboxInput,
  ComboboxItem,
  ComboboxLabel,
  ComboboxList,
} from "@/components/ui/combobox";
import {
  CATEGORY_OPTIONS,
  GROUPED_CATEGORY_OPTIONS,
  type CategoryOption,
} from "./conditionCatalog";
import type { ConditionCategory } from "./types";

/**
 * "Indicator type" picker for the condition builder: a click-through menu of
 * indicator groups (Price, Moving Averages, Momentum & Oscillators, …) where
 * each group expands on click to list its categories, plus a search box that
 * flattens everything to the matching categories across all groups.
 *
 * Built on the base-ui Combobox. We hand it the already-expanded / already-
 * filtered groups as `items` (instead of using its internal filter), which is
 * what lets collapsed groups keep their heading with zero rows underneath.
 */

type MenuGroup = { value: string; items: CategoryOption[]; total: number };

const ALL_GROUPS: MenuGroup[] = GROUPED_CATEGORY_OPTIONS.map((g) => ({
  value: g.group,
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

  // Text the user has actually typed since opening (not the selected label
  // base-ui writes into the input on open / select).
  const [typed, setTyped] = useState("");
  const query = typed.trim().toLowerCase();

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

  const groups = useMemo<MenuGroup[]>(() => {
    if (query) {
      // Searching: ignore expansion, show every matching category under its
      // group heading, drop groups with no match.
      return ALL_GROUPS.map((g) => ({
        ...g,
        items: g.items.filter((o) => matchesQuery(o, query)),
      })).filter((g) => g.items.length > 0);
    }
    // Browsing: every heading, rows only for open groups.
    return ALL_GROUPS.map((g) => ({
      ...g,
      items: expanded.has(g.value) ? g.items : [],
    }));
  }, [query, expanded]);

  return (
    <Combobox<CategoryOption>
      items={groups}
      value={selected}
      onValueChange={(v) => {
        const opt = Array.isArray(v) ? v[0] : v;
        if (!opt) return;
        onChange(opt.value);
        setExpanded((prev) => new Set(prev).add(opt.group));
      }}
      onInputValueChange={(v, details) =>
        setTyped(details.reason === "input-change" ? v : "")
      }
      onOpenChange={(open) => {
        if (open) setTyped("");
      }}
      itemToStringLabel={(o) => o.label}
      isItemEqualToValue={(a, b) => a?.value === b?.value}
      // `items` is already filtered above; keep base-ui from filtering again.
      filter={() => true}
      openOnInputClick
    >
      <ComboboxInput
        className="w-full"
        placeholder="Pick a group, or type to search"
      />
      <ComboboxContent>
        <ComboboxEmpty>No indicator matches.</ComboboxEmpty>
        <ComboboxList className="max-h-[min(75vh,calc(var(--available-height)-2.5rem))]">
          {(group: MenuGroup) => {
            const open = Boolean(query) || expanded.has(group.value);
            return (
              <ComboboxGroup key={group.value} items={group.items}>
                <ComboboxLabel
                  className={cn(
                    "bg-popover text-foreground sticky top-0 z-10 flex items-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-medium",
                    !query && "hover:bg-accent cursor-pointer select-none"
                  )}
                  // Keep focus in the search input so the popup stays open.
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    if (!query) toggleGroup(group.value);
                  }}
                >
                  <ChevronRightIcon
                    className={cn(
                      "text-muted-foreground size-3.5 transition-transform",
                      open && "rotate-90"
                    )}
                  />
                  {group.value}
                  <span className="text-muted-foreground ml-auto tabular-nums">
                    {query ? `${group.items.length}/${group.total}` : group.total}
                  </span>
                </ComboboxLabel>
                <ComboboxCollection>
                  {(o: CategoryOption) => (
                    <ComboboxItem key={o.value} value={o} className="pl-7">
                      {o.label}
                    </ComboboxItem>
                  )}
                </ComboboxCollection>
              </ComboboxGroup>
            );
          }}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}
