"use client";

import { useAtom } from "jotai";
import {
  Combobox,
  ComboboxChips,
  ComboboxChip,
  ComboboxChipsInput,
  ComboboxContent,
  ComboboxList,
  ComboboxItem,
  ComboboxEmpty,
  useComboboxAnchor,
} from "@/components/ui/combobox";
import { Field, FieldContent, FieldLegend } from "@/components/ui/field";
import { Badge } from "@/components/ui/badge";
import { usePortfoliosList } from "@/lib/hooks/usePortfolios";
import { addAlertPortfolioIdsAtom } from "@/lib/store/add-alert";

export function AlertPortfolioSection() {
  const [selectedIds, setSelectedIds] = useAtom(addAlertPortfolioIdsAtom);
  const { data: portfolios, isLoading } = usePortfoliosList();
  const anchor = useComboboxAnchor();

  const portfolioList = portfolios ?? [];
  const nameById = Object.fromEntries(portfolioList.map((p) => [p.portfolioId, p.name]));
  const items = portfolioList.map((p) => ({ value: p.portfolioId, label: p.name }));

  return (
    <Field>
      <FieldLegend>Tag created alerts into portfolios (optional)</FieldLegend>
      <FieldContent>
        <p className="mb-2 text-xs text-muted-foreground">
          After the alert is created, also add its ticker(s) as holdings in these
          portfolios. This does <span className="font-medium">not</span> choose which
          stocks the alert runs on — to create alerts <em>for</em> a portfolio&apos;s
          stocks, use{" "}
          <span className="font-medium">Ticker Selection → Filter tickers by portfolio</span>.
        </p>
        <Combobox
          value={selectedIds}
          onValueChange={(v) => setSelectedIds(Array.isArray(v) ? v : v ? [v] : [])}
          items={items}
          multiple
        >
          <ComboboxChips ref={anchor} className="w-full">
            {selectedIds.map((id) => (
              <ComboboxChip key={id}>{nameById[id] ?? id}</ComboboxChip>
            ))}
            <ComboboxChipsInput
              placeholder={
                isLoading
                  ? "Loading portfolios..."
                  : portfolioList.length === 0
                    ? "No portfolios available"
                    : "Select portfolios..."
              }
            />
          </ComboboxChips>
          <ComboboxContent anchor={anchor}>
            <ComboboxList>
              {portfolioList.map((p) => (
                <ComboboxItem key={p.portfolioId} value={p.portfolioId}>
                  <span className="flex items-center gap-2">
                    {p.name}
                    <Badge variant="secondary" className="text-xs">
                      {p.tickers.length} stocks
                    </Badge>
                  </span>
                </ComboboxItem>
              ))}
              <ComboboxEmpty>No portfolios found</ComboboxEmpty>
            </ComboboxList>
          </ComboboxContent>
        </Combobox>
      </FieldContent>
    </Field>
  );
}
