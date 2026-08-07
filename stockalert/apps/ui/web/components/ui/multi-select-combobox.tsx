"use client";

import * as React from "react";
import {
  Combobox,
  ComboboxInput,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxList,
  ComboboxItem,
} from "@/components/ui/combobox";
import { Badge } from "@/components/ui/badge";
import { XIcon } from "lucide-react";

/**
 * A searchable multi-select over a list of strings. Picking an option adds it to
 * the selection; picks render as removable chips below the input. Searchable, so
 * long option lists don't need a silent cap.
 */
export function MultiSelectCombobox({
  options,
  selected,
  onChange,
  placeholder = "Search…",
  emptyText = "No matches.",
  max = 50,
}: {
  options: string[];
  selected: string[];
  onChange: (next: string[]) => void;
  placeholder?: string;
  emptyText?: string;
  /** Max options shown at once (after search filtering). */
  max?: number;
}) {
  const [term, setTerm] = React.useState("");
  const selectedSet = React.useMemo(() => new Set(selected), [selected]);

  const filtered = React.useMemo(() => {
    const q = term.trim().toLowerCase();
    let list = options.filter((o) => !selectedSet.has(o));
    if (q) list = list.filter((o) => o.toLowerCase().includes(q));
    return list.slice(0, max);
  }, [options, selectedSet, term, max]);

  const add = (v: string) => {
    if (v && !selectedSet.has(v)) onChange([...selected, v]);
    setTerm("");
  };
  const remove = (v: string) => onChange(selected.filter((x) => x !== v));

  return (
    <div className="space-y-1.5">
      <Combobox
        items={filtered.map((o) => ({ value: o, label: o }))}
        value=""
        inputValue={term}
        onInputValueChange={setTerm}
        onValueChange={(v) => {
          const val = Array.isArray(v) ? v[0] : v;
          if (val) add(String(val));
        }}
      >
        <ComboboxInput
          className="h-8 w-full text-xs"
          placeholder={placeholder}
          showClear={Boolean(term)}
        />
        <ComboboxContent>
          <ComboboxEmpty>{term.trim() ? emptyText : "Type to search."}</ComboboxEmpty>
          <ComboboxList>
            {filtered.map((o) => (
              <ComboboxItem key={o} value={o}>
                {o}
              </ComboboxItem>
            ))}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
      {selected.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {selected.map((v) => (
            <Badge key={v} variant="secondary" className="gap-1 pr-1 text-xs font-normal">
              {v}
              <button
                type="button"
                onClick={() => remove(v)}
                aria-label={`Remove ${v}`}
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
