// The list picker of the alert pages (docs/valuation-alerts-and-lists-plan.md, L4): the Universe picker with viz's
// saved lists, the Book's three and the auto baskets (folded by kind, as the Universe picker shows them elsewhere), in
// place of the old portfolio filters (Add Alert, the Scanner, the Alerts list, Delete and Audit). Its value is a list's id ("" = no list), which is also the list's id in the alert app's copy, so
// what a page saved with a portfolio's id (a nightly scan alert) still names the same list once it is imported.
import * as React from "react";
import { UniversePicker } from "@/components/UniversePicker";
import type { Basket } from "@/lib/useBaskets";
import Link from "@/stock-alerts/lib/nav";
import { listIdOfKey, type PickedList } from "./lists-model";

export const ALL_KEY = "__all__";

export function ListPicker({
  value,
  onPick,
  lists,
  loading = false,
  allLabel = "All tickers",
  testId,
  triggerClassName = "h-8 w-full text-xs",
}: {
  /** A list's id, or "" for none. */
  value: string;
  onPick: (id: string) => void;
  lists: PickedList[];
  loading?: boolean;
  allLabel?: string;
  testId: string;
  triggerClassName?: string;
}) {
  const saved = React.useMemo(
    // The Universe picker reads a basket's id, name and tickers (and its data mode, which lists keep as baskets do). An
    // auto basket's id (`auto:…`) puts it in the picker's folded "Auto baskets" groups.
    () => lists.filter((l) => l.kind === "list" || l.kind === "auto").map((l) => ({ id: l.portfolioId, name: l.name, tickers: l.names, dataMode: l.dataMode }) as unknown as Basket),
    [lists]
  );
  const count = (id: string) => lists.find((l) => l.portfolioId === id)?.members ?? 0;
  const bookCounts = { all: count("book:all"), long: count("book:long"), short: count("book:short") };
  const picked = value ? lists.find((l) => l.portfolioId === value) : undefined;
  const label = !value ? allLabel : picked ? picked.name : loading ? "Loading…" : "Not one of your lists";
  const key = !value ? ALL_KEY : picked?.key ?? value;
  return (
    <UniversePicker
      activeKey={key}
      activeLabel={label}
      activeCount={picked ? picked.members : null}
      placeholder="Pick a list"
      searchPlaceholder="Search lists…"
      savedHeading="My lists"
      baskets={saved}
      bookCounts={bookCounts}
      top={[{ key: ALL_KEY, label: allLabel, count: null }]}
      onPick={(k) => onPick(k === ALL_KEY ? "" : listIdOfKey(k) ?? "")}
      footer={(close) => (
        <p className="border-t border-border px-3 py-2 text-[11px] text-muted-foreground">
          Lists are viz&apos;s saved lists, the Book and the auto baskets.{" "}
          <Link href="/lists" className="underline" onClick={close}>Edit them on the Lists page</Link>.
        </p>
      )}
      testId={testId}
      triggerClassName={triggerClassName}
    />
  );
}

/** "Limiting to 12 of 14 names in Core longs (2 have no listing in the alert app)." */
export function ListPickedNote({ list, what = "Limiting to" }: { list: PickedList | undefined; what?: string }) {
  if (!list) return null;
  const n = list.tickers.length;
  return (
    <p className="text-xs text-muted-foreground" data-testid="list-picked-note">
      {what} {n} name{n === 1 ? "" : "s"} in {list.name}
      {list.missing.length > 0 && <> ({list.missing.length} without a listing in the alert app, left out)</>}.
    </p>
  );
}
