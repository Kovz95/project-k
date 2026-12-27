// Auto baskets, the rule alone (docs/valuation-alerts-and-lists-plan.md, "Auto baskets and tag values"): which baskets
// the universe makes and who is in each. Pure (no fetch, no window), so the browser (lib/autoBaskets.ts, from what it
// loaded) and the server (server/lists/auto.ts, from its own files, for the alert app's copy of the lists) build the
// same baskets with the same ids:
//   - one per value on each of the six classification levels: `auto:<level>:<value>`, "Auto Sub: <value>";
//   - one per country and exchange: `auto:country:<nation>`, `auto:exchange:<exchange>`;
//   - a subindustry's split by country or exchange, when it spans two or more:
//     `auto:subindustry:<value>:country:<nation>`, "Auto Sub: <value> (<nation>)";
//   - one per value of each tag column: `auto:tag:<column id>:<value>`, "Auto Tag: <column> › <value>"; workbook names
//     join by their workbook ticker, tagged Global-only names by their price symbol.
//   - one for the futures and one per sector of them: `auto:futures:<sector>`, "Auto Fut: Energy".
import { FUTURES } from "@shared/futures";
import type { TagStore } from "@/lib/tickerTagsCore";
import { priceSymbolOf } from "@shared/priceSymbol";

export interface AutoBasketDef {
  id: string;
  name: string;
  /** Workbook tickers and (tag baskets) Global-only price symbols, upper-cased, in the universe's order. */
  tickers: string[];
}

export interface AutoBasketRow {
  ticker: string;
  [field: string]: unknown;
}

export interface AutoBasketGlobalRow {
  ticker?: string | null;
  fdsTicker?: string | null;
  nation?: string | null;
  exchange?: string | null;
}

export interface AutoBasketInputs {
  /** The workbook's names, with the hidden ones left out and the reclassifications applied. */
  workbook: AutoBasketRow[];
  /** The Global Universe's rows: each workbook name's country and exchange, and the tagged Global-only names. */
  globalRecords: AutoBasketGlobalRow[];
  /** The tag columns and their values. */
  tags: TagStore;
  /** Every key a company's tag value may sit under, the saved key first (`tagKeysOf` in the browser, `tagKeysBy` on a
   *  server's own index). */
  tagKeys: (row: { ticker?: unknown; fdsTicker?: unknown }) => string[];
}

/** Classification levels, in drill-down order, with the short label the basket's name carries ("Auto Sub: Apartment"). */
export const AUTO_LEVELS: readonly [field: string, label: string][] = [
  ["economy", "Econ"],
  ["sector", "Sect"],
  ["subsector", "Subsect"],
  ["industryGroup", "IndGrp"],
  ["industry", "Ind"],
  ["subindustry", "Sub"],
];

const up = (s: unknown) => String(s ?? "").trim().toUpperCase();

function push(groups: Map<string, string[]>, key: string, ticker: string): void {
  const arr = groups.get(key);
  if (arr) arr.push(ticker);
  else groups.set(key, [ticker]);
}

/** Every auto basket the inputs make, by name. */
export function buildAutoBasketDefs(i: AutoBasketInputs): AutoBasketDef[] {
  const merged = i.workbook;

  // Geo (nation + exchange) from the Global Universe: the workbook carries none. A row id wins over a FactSet listing.
  const geo = new Map<string, { nation?: string | null; exchange?: string | null }>();
  for (const r of i.globalRecords) {
    const k = String(r.ticker).toUpperCase();
    if (!geo.has(k)) geo.set(k, { nation: r.nation ?? null, exchange: r.exchange ?? null });
  }
  for (const r of i.globalRecords) {
    if (!r.fdsTicker) continue;
    const k = String(r.fdsTicker).toUpperCase();
    if (!geo.has(k)) geo.set(k, { nation: r.nation ?? null, exchange: r.exchange ?? null });
  }

  const out: AutoBasketDef[] = [];

  let subindustryGroups = new Map<string, string[]>();
  for (const [field, label] of AUTO_LEVELS) {
    const groups = new Map<string, string[]>();
    for (const t of merged) {
      const v = String(t[field] ?? "").trim();
      if (!v) continue;
      push(groups, v, String(t.ticker).toUpperCase());
    }
    for (const [v, tickers] of groups) out.push({ id: `auto:${field}:${v}`, name: `Auto ${label}: ${v}`, tickers });
    if (field === "subindustry") subindustryGroups = groups;
  }

  const byNation = new Map<string, string[]>();
  const byExchange = new Map<string, string[]>();
  for (const t of merged) {
    const tk = String(t.ticker).toUpperCase();
    const g = geo.get(tk);
    if (g?.nation) push(byNation, g.nation, tk);
    if (g?.exchange) push(byExchange, g.exchange, tk);
  }
  for (const [n, tickers] of byNation) out.push({ id: `auto:country:${n}`, name: `Auto Ctry: ${n}`, tickers });
  for (const [e, tickers] of byExchange) out.push({ id: `auto:exchange:${e}`, name: `Auto Exch: ${e}`, tickers });

  // A subindustry's country / exchange split only when it spans more than one: one value would repeat the parent.
  for (const [v, tickers] of subindustryGroups) {
    const subNation = new Map<string, string[]>();
    const subExchange = new Map<string, string[]>();
    for (const tk of tickers) {
      const g = geo.get(tk);
      if (g?.nation) push(subNation, g.nation, tk);
      if (g?.exchange) push(subExchange, g.exchange, tk);
    }
    if (subNation.size >= 2) {
      for (const [n, tks] of subNation) out.push({ id: `auto:subindustry:${v}:country:${n}`, name: `Auto Sub: ${v} (${n})`, tickers: tks });
    }
    if (subExchange.size >= 2) {
      for (const [e, tks] of subExchange) out.push({ id: `auto:subindustry:${v}:exchange:${e}`, name: `Auto Sub: ${v} (${e})`, tickers: tks });
    }
  }

  const { tags } = i;
  if (tags.columns.length) {
    const valueOf = (row: { ticker?: unknown; fdsTicker?: unknown }, columnId: string): string | undefined => {
      const col = tags.values[columnId];
      if (!col) return undefined;
      for (const k of i.tagKeys(row)) {
        const v = col[k];
        if (v) return v;
      }
      return undefined;
    };
    const wbSet = new Set(merged.map((t) => up(t.ticker)));
    for (const col of tags.columns) {
      if (!Object.keys(tags.values[col.id] ?? {}).length) continue;
      const groups = new Map<string, string[]>();
      for (const t of merged) {
        const v = valueOf(t, col.id);
        if (v) push(groups, v, up(t.ticker));
      }
      for (const r of i.globalRecords) {
        if (wbSet.has(up(r.ticker)) || (r.fdsTicker && wbSet.has(up(r.fdsTicker)))) continue;
        const v = valueOf(r, col.id);
        if (!v) continue;
        const sym = priceSymbolOf(r);
        if (sym) push(groups, v, sym.toUpperCase());
      }
      for (const [v, tickers] of groups) out.push({ id: `auto:tag:${col.id}:${v}`, name: `Auto Tag: ${col.name} › ${v}`, tickers });
    }
  }

  // The futures, all and by sector (docs/futures-plan.md): the store's 40 series, which no universe holds.
  out.push({ id: "auto:futures:All futures", name: "Auto Fut: All futures", tickers: FUTURES.map((f) => f.symbol) });
  const bySector = new Map<string, string[]>();
  for (const f of FUTURES) push(bySector, f.sector, f.symbol);
  for (const [s, tickers] of bySector) out.push({ id: `auto:futures:${s}`, name: `Auto Fut: ${s}`, tickers });

  return out.sort((a, b) => a.name.localeCompare(b.name));
}
