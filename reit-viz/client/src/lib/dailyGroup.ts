// Daily Ranks — a setup's group → the stocks in it today (docs/daily-ranks-plan.md §6). The page's
// preview ("74 names · 2,701 pairs") and the nightly worker run this same code, so what you were
// shown when saving is what gets ranked. Membership is read fresh every time; nothing is trimmed.
import { fetchWorkbookTickers } from "@/lib/fetchWorkbookTickers";
import { loadEffectiveGlobalRecords } from "@/lib/globalUniverse";
import { getBook, hydrateBook, whenBookHydrated } from "@/lib/bookStore";
import { hydrateTags } from "@/lib/tickerTags";
import { getAutoBaskets, isAutoBasketId, refreshAutoBaskets } from "@/lib/autoBaskets";
import { loadSavedBaskets, savedBasketsLoaded } from "@/lib/useBaskets";
import { resolveSavedScope } from "@/lib/scopeResolve";
import type { ScopeRow } from "@/lib/groupScope";
import { displaySymbolOf } from "@shared/priceSymbol";
import { GROUP_LEVELS, type DailyGroup, type GroupLevel } from "@/lib/dailyRank";

export interface GroupMember { t: string; name: string; inWorkbook: boolean; levels: Partial<Record<GroupLevel, string>> }

async function hiddenGlobal(): Promise<Set<string>> {
  try {
    const j = await fetch("/api/excluded-tickers/global").then((r) => r.json());
    return new Set<string>((j?.tickers ?? []).map((t: string) => String(t).toUpperCase()));
  } catch { return new Set(); }
}

const levelsOf = (m: any): GroupMember["levels"] => {
  const out: GroupMember["levels"] = {};
  for (const k of GROUP_LEVELS) { const v = String(m?.[k] ?? "").trim(); if (v) out[k] = v; }
  return out;
};

/** Throws a plain sentence when the group no longer exists or can't be read. `fresh`: re-read the
 *  Book and your tags from the server (the worker); the page uses what it already holds. */
export async function resolveDailyGroup(group: DailyGroup, fresh = false): Promise<GroupMember[]> {
  // The Book and your tags are filter columns too, so both load before any group is read.
  await Promise.all([hydrateTags(fresh), fresh ? hydrateBook(true) : whenBookHydrated()]);
  const workbook = (await fetchWorkbookTickers()) as any[];
  const byWb = new Map(workbook.map((m) => [String(m.ticker).toUpperCase(), m]));
  if (group.kind === "workbook") return workbook.map(ofWorkbook);

  if (group.kind === "filter") {
    const rows = resolveSavedScope({ source: group.source, filters: group.filters, nations: group.nations, exchanges: group.exchanges, limit: group.limit, manual: group.manual }, workbook as ScopeRow[], await dailyFilterGlobal(group));
    const seen = new Set<string>();
    return rows.filter((r) => !seen.has(r.symbol) && seen.add(r.symbol)).map((r) => ({ t: r.symbol, name: String(r.name ?? r.symbol), inWorkbook: byWb.has(r.symbol), levels: levelsOf(r) }));
  }

  let symbols: string[];
  if (group.kind === "book") {
    const b = getBook();
    symbols = [...(group.side === "short" ? [] : b.longs), ...(group.side === "long" ? [] : b.shorts)].map((p) => p.t);
    if (!symbols.length) throw new Error(group.side === "all" ? "the Long/Short Book is empty" : `the Book has no ${group.side}s`);
  } else {
    let basket;
    if (isAutoBasketId(group.id)) {
      await refreshAutoBaskets();
      basket = getAutoBaskets().find((b) => b.id === group.id);
    } else {
      const saved = await loadSavedBaskets();
      if (!savedBasketsLoaded()) throw new Error("the saved baskets couldn't be read");
      basket = saved.find((b) => b.id === group.id);
    }
    if (!basket) throw new Error("the basket no longer exists");
    symbols = basket.tickers;
  }
  return describeNames(symbols);
}

/** The Global rows a built group reads: a global group's, less the names hidden on the Global Universe; none for a
 *  workbook group. */
export const dailyFilterGlobal = async (group: Extract<DailyGroup, { kind: "filter" }>): Promise<ScopeRow[]> =>
  group.source === "global" ? ((await globalRows()) as unknown as ScopeRow[]) : [];

const globalRows = async () => { const [rows, hidden] = await Promise.all([loadEffectiveGlobalRecords(), hiddenGlobal()]); return hidden.size ? rows.filter((r) => !hidden.has(String(r.ticker).toUpperCase())) : rows; };
/** Bloomberg leaves "False" where it has no company name. */
const ofWorkbook = (m: any): GroupMember => ({ t: String(m.ticker).toUpperCase(), name: m.name && m.name !== "False" ? String(m.name) : String(m.ticker), inWorkbook: true, levels: levelsOf(m) });

/** Symbols → members with their company name and classification, whatever list they came from. */
export async function describeNames(symbols: string[]): Promise<GroupMember[]> {
  const byWb = new Map(((await fetchWorkbookTickers()) as any[]).map((m) => [String(m.ticker).toUpperCase(), m]));
  const uniq = [...new Set(symbols.map((s) => s.trim().toUpperCase()).filter(Boolean))];
  // Names outside the workbook get their company name and classification from the Global Universe.
  const outside = uniq.some((s) => !byWb.has(s));
  const bySym = new Map<string, any>();
  if (outside) for (const r of await globalRows()) { for (const k of [displaySymbolOf(r as any), (r as any).fdsTicker]) { const u = String(k ?? "").toUpperCase(); if (u && !bySym.has(u)) bySym.set(u, r); } }
  return uniq.map((t) => { const wb = byWb.get(t); if (wb) return ofWorkbook(wb); const g = bySym.get(t); return { t, name: String(g?.name ?? t), inWorkbook: false, levels: levelsOf(g) }; });
}
