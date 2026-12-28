// Daily Ranks › New list / Change: what the editor (components/dailyRanks/SetupEditor) reads off a group before it saves
// a list, moved out of the editor as it stood: a built group from the group control, the group's name on the list, and
// the counts its Save is held to (at least MIN_NAMES names, in groups of at least that when "within" is set; at most
// the judging's limit). The connector's save_daily_ranks_list checks a list with the same code. No React.
import { pairCountOf } from "@/lib/boundedRun";
import { getJudge, partitionLegs } from "@/lib/pairRank";
import { BOOK_KEY_LABEL } from "@/lib/rankingsModel";
import { MIN_NAMES, maxNamesOf, type DailyGroup, type DailyJudging, type DailySetupSpec, type GroupLevel } from "@/lib/dailyRank";
import type { GroupMember } from "@/lib/dailyGroup";
import type { SerializedGroupScope } from "@/lib/useGroupScope";

/** The editor's "Build a group": the group control's state as a filter group, its empty levels left out. */
export function builtDailyGroup(s: SerializedGroupScope): DailyGroup {
  const filters = Object.fromEntries(Object.entries(s.filters as Record<string, string[]>).filter(([, v]) => v.length));
  return { kind: "filter", source: s.source, filters, nations: s.nations, exchanges: s.exchanges, manual: s.manual, limit: s.limit };
}

/** The group's name on the list. `basketName`: each basket's name, an auto basket's without its "Auto …:" head. */
export function dailyGroupLabel(group: DailyGroup | null, basketName: Map<string, string>, was: DailySetupSpec | null): string {
  if (!group) return "";
  if (group.kind === "workbook") return "Whole workbook";
  if (group.kind === "book") return BOOK_KEY_LABEL[`book:${group.side}`];
  if (group.kind === "basket") return basketName.get(group.id) ?? (was?.group.kind === "basket" && was.group.id === group.id ? was.groupLabel : "Basket");
  const picked = [...Object.values(group.filters).flat(), ...(group.nations ?? []), ...(group.exchanges ?? [])];
  const typed = group.manual ?? [];
  if (picked.length) return `${picked[0]}${picked.length > 1 ? ` +${picked.length - 1}` : ""}${typed.length ? ` and ${typed.length} typed` : ""}`;
  return typed.length <= 3 ? typed.join(", ") : `${typed.slice(0, 2).join(", ")} +${typed.length - 2}`;
}

/** The basket names the editor labels a group with (its basketName memo). */
export const dailyBasketNames = (baskets: { id: string; name: string }[]): Map<string, string> =>
  new Map(baskets.map((b) => [b.id, b.name.replace(/^Auto [^:]+:\s*/, "")]));

/** "Within" groups: how many groups of at least MIN_NAMES the members make at that level, the names in them and their
 *  pairs (null without "within" or without names). */
export function dailyInGroups(members: GroupMember[], within: GroupLevel | "", n: number): { groups: number; names: number; pairs: number } | null {
  if (!within || !n) return null;
  const of = new Map(members.map((m) => [m.t, m.levels[within] ?? ""]));
  const p = partitionLegs(members.map((m) => m.t), (t) => of.get(t) ?? "", MIN_NAMES);
  return { groups: p.groups.length, names: p.groups.reduce((a, g) => a + g.idx.length, 0), pairs: p.groups.reduce((a, g) => a + pairCountOf(g.idx.length), 0) };
}

/** The counts the editor shows under the group and holds its Save to. `ok`: the preview has read the members. */
export function dailyGroupFit(members: GroupMember[], within: GroupLevel | "", judging: DailyJudging, ok: boolean, inGroups: ReturnType<typeof dailyInGroups>) {
  const n = members.length;
  const outside = members.filter((m) => !m.inWorkbook).length;
  const readsWorkbook = judging.specs.some((s) => s.series || getJudge(s.id)?.defaultSeries);
  const pairs = inGroups ? inGroups.pairs : pairCountOf(n);
  const limit = maxNamesOf(judging);
  const tooFew = ok && (inGroups ? inGroups.names : n) < MIN_NAMES, tooMany = n > limit;
  return { n, outside, readsWorkbook, pairs, limit, tooFew, tooMany };
}
