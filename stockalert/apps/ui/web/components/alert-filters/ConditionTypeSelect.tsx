"use client";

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
} from "@/components/ui/combobox";
import {
  CONDITION_TYPE_GROUPS,
  conditionTypeLabel,
  type ConditionTypeOption,
} from "@/lib/alert-filters";

const ALL_VALUE = "__all__";

/**
 * Searchable, grouped, single-select condition-type picker. The selected value
 * is the underlying expression token ("" = all condition types), which the
 * server matches against the conditions JSON — see CONDITION_TYPE_GROUPS.
 */
export function ConditionTypeSelect({
  value,
  onChange,
}: {
  value: string;
  onChange: (token: string) => void;
}) {
  const [search, setSearch] = React.useState("");

  const groups = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return CONDITION_TYPE_GROUPS.map((group) => ({
      label: group.label,
      options: q
        ? group.options.filter(
            (o) =>
              o.label.toLowerCase().includes(q) ||
              group.label.toLowerCase().includes(q)
          )
        : group.options,
    })).filter((g) => g.options.length > 0);
  }, [search]);

  const items = React.useMemo(() => {
    const flat: { value: string; label: string }[] = [
      { value: ALL_VALUE, label: "All conditions" },
    ];
    for (const group of groups) {
      for (const o of group.options) {
        flat.push({ value: o.token, label: `${group.label} · ${o.label}` });
      }
    }
    return flat;
  }, [groups]);

  return (
    <Combobox
      items={items}
      value={value || ALL_VALUE}
      inputValue={search}
      onInputValueChange={setSearch}
      onValueChange={(v) => {
        const token = Array.isArray(v) ? v[0] : v;
        onChange(token === ALL_VALUE || token == null ? "" : token);
        setSearch("");
      }}
    >
      <ComboboxInput
        className="h-8 w-full text-xs"
        placeholder={value ? conditionTypeLabel(value) : "All conditions"}
        showClear={Boolean(search)}
      />
      <ComboboxContent>
        <ComboboxEmpty>No condition types match.</ComboboxEmpty>
        <ComboboxList>
          {!search.trim() && (
            <ComboboxItem value={ALL_VALUE}>All conditions</ComboboxItem>
          )}
          {groups.map((group) => (
            <ComboboxGroup key={group.label}>
              <ComboboxLabel>{group.label}</ComboboxLabel>
              {group.options.map((o: ConditionTypeOption) => (
                <ComboboxItem key={o.token} value={o.token}>
                  {o.label}
                </ComboboxItem>
              ))}
            </ComboboxGroup>
          ))}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}
