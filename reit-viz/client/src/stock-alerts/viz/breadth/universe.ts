// Breadth's universes (docs/breadth-universe-plan.md §3): which viz names a
// Universe key stands for, and the caller-made groups (book side, a tag
// column's values, the saved baskets). Pure, so the tests can run it.
import type { Basket } from "@/lib/useBaskets";
import { BOOK_KEY_LABEL, basketIdOfKey, isBookKey } from "@/lib/rankingsModel";

/** What the page needs of the book: its tickers. */
export type BookLite = { longs: { t: string }[]; shorts: { t: string }[] };

export type Universe = {
  key: string;
  label: string;
  /** undefined = every name in the alert database. */
  tickers: string[] | undefined;
  /** "loading": a basket key before the baskets have loaded; "missing": a deleted basket. */
  state: "ok" | "loading" | "missing";
};

export const ALL_NAMES: Universe = { key: "", label: "All names", tickers: undefined, state: "ok" };

const uniq = (xs: string[]) => [...new Set(xs.map((t) => t.trim().toUpperCase()).filter(Boolean))];

export function bookTickers(book: BookLite, side: "all" | "long" | "short"): string[] {
  const longs = side === "short" ? [] : book.longs.map((p) => p.t);
  const shorts = side === "long" ? [] : book.shorts.map((p) => p.t);
  return uniq([...longs, ...shorts]);
}

/** The names a Universe key stands for. `ready`: the baskets have loaded, so a missing one is gone. */
export function resolveUniverse(key: string, baskets: Basket[], book: BookLite, ready: boolean): Universe {
  if (!key) return ALL_NAMES;
  if (isBookKey(key)) {
    const side = key === "book:long" ? "long" : key === "book:short" ? "short" : "all";
    return { key, label: BOOK_KEY_LABEL[key], tickers: bookTickers(book, side), state: "ok" };
  }
  const id = basketIdOfKey(key);
  const b = id ? baskets.find((x) => x.id === id) : undefined;
  if (b) return { key, label: basketLabel(b), tickers: uniq(b.tickers), state: "ok" };
  return { ...ALL_NAMES, key, state: ready && id ? "missing" : id ? "loading" : "missing" };
}

/** "Apartment" for "Auto Sub: Apartment", "Theme › AI" for a tag basket. */
export function basketLabel(b: { name: string }): string {
  return b.name.replace(/^Auto [^:]+:\s*/, "");
}

/** A hash-query `universe=` value → a Universe key ("book" → "book:all"). */
export function universeFromParam(v: string | null): string | null {
  if (v == null) return null;
  const s = v.trim();
  if (s === "" || s === "all") return "";
  if (s === "book") return "book:all";
  if (isBookKey(s) || s.startsWith("basket:")) return s;
  return null;
}

export type TagColumn = { id: string; name: string; values: { value: string; tickers: string[] }[] };

const TAG_PREFIX = "auto:tag:";

/** The tag columns with values, from the "Your tags" auto baskets (auto:tag:<column id>:<value>). */
export function tagColumns(baskets: Basket[]): TagColumn[] {
  const cols = new Map<string, TagColumn>();
  for (const b of baskets) {
    if (!b.id.startsWith(TAG_PREFIX)) continue;
    const m = /^Auto Tag: (.*) › (.*)$/.exec(b.name);
    if (!m || !b.id.endsWith(`:${m[2]}`)) continue;
    const id = b.id.slice(TAG_PREFIX.length, b.id.length - m[2].length - 1);
    let col = cols.get(id);
    if (!col) cols.set(id, (col = { id, name: m[1], values: [] }));
    col.values.push({ value: m[2], tickers: uniq(b.tickers) });
  }
  return [...cols.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** The page's own group-by choices, sent as GetBreadth's custom groups. */
export type CustomGroupBy = "book_side" | "tag" | "baskets";

export function customGroups(
  by: CustomGroupBy,
  baskets: Basket[],
  book: BookLite,
  tagColumnId: string
): { name: string; tickers: string[] }[] {
  switch (by) {
    case "book_side":
      return [
        { name: "Long", tickers: bookTickers(book, "long") },
        { name: "Short", tickers: bookTickers(book, "short") },
      ];
    case "baskets":
      return baskets.filter((b) => !b.id.startsWith("auto:")).map((b) => ({ name: b.name, tickers: uniq(b.tickers) }));
    case "tag": {
      const col = tagColumns(baskets).find((c) => c.id === tagColumnId);
      return (col?.values ?? []).map((v) => ({ name: v.value, tickers: v.tickers }));
    }
  }
}
