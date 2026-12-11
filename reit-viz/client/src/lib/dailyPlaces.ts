// Daily Ranks on other pages (docs/daily-ranks-plan.md §14): the newest place each saved list gives a
// name, and which list a page should read. Pure: the server, the Book, Weekly Ranks › Vs models and
// the tests share it.
import type { DailyGroup } from "./dailyRank";

/** A saved list's newest day, cut to what another page shows. */
export interface PlaceList {
  id: number;
  name: string;
  hash: string;
  /** The group as Weekly Ranks and the pickers key it ("book:all", "basket:…", "workbook"); "" for a built filter. */
  key: string;
  judging: string;
  /** Margins this small are too close to call (−1 … 1). */
  tau: number;
  /** The closes ranked, and how many days this stretch holds. */
  date: string;
  lists: number;
  n: number;
  /** [place, average margin −100…+100, own reading −100…+100 or null] by name. */
  names: Record<string, [number, number, number | null]>;
}
export interface DailyPlaces { lists: PlaceList[]; mode: string }

export const groupKey = (g: DailyGroup): string => (g.kind === "workbook" ? "workbook" : g.kind === "book" ? `book:${g.side}` : g.kind === "basket" ? `basket:${g.id}` : "");
/** A UniversePicker key → the group it means. */
export function groupOfKey(key: string): DailyGroup | null {
  if (key === "workbook") return { kind: "workbook" };
  if (key.startsWith("book:")) { const side = key.slice(5); return { kind: "book", side: side === "long" || side === "short" ? side : "all" }; }
  if (key.startsWith("basket:")) return { kind: "basket", id: key.slice(7) };
  return null;
}

const covers = (l: PlaceList, names: readonly string[]) => names.reduce((c, t) => c + (t in l.names ? 1 : 0), 0);

/** The lists holding at least `min` of these names, the one to read first: a list of this very group
 *  (while it holds half the names), then the fullest, then the smallest. `want` = the one you picked. */
export function listsFor(lists: readonly PlaceList[], names: readonly string[], key = "", want = 0, min = 1): PlaceList[] {
  const has = new Map(lists.map((l) => [l.id, covers(l, names)]));
  const same = (l: PlaceList) => (key !== "" && l.key === key && has.get(l.id)! * 2 >= names.length ? 1 : 0);
  return lists.filter((l) => has.get(l.id)! >= min)
    .sort((a, b) => Number(b.id === want) - Number(a.id === want) || same(b) - same(a) || has.get(b.id)! - has.get(a.id)! || a.n - b.n || a.id - b.id);
}

/** Does the list side with a position? A margin inside `tau` is too close to call. */
export function sidesWith(margin: number, side: 1 | -1, tau: number): "with" | "against" | "close" {
  if (Math.abs(margin) < 100 * tau) return "close";
  return Math.sign(margin) === side ? "with" : "against";
}
