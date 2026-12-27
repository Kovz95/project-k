// Auto baskets: virtual, always-live baskets derived from the current universe.
// One basket per classification value on each of the six levels, top-level
// Country and Exchange splits, per-subindustry Country / Exchange drill-downs,
// and one per value of each custom tag column ("Auto Tag: Theme › AI",
// docs/custom-tags-plan.md; tagged Global-only names join as price-only members). Never persisted: rebuilt from the workbook tickers (server-side
// exclusions applied) merged with this browser's reclassification overrides, so
// workbook uploads, ticker deletions, and Universe-tab reclassifications are
// reflected the next time the list is read — no manual maintenance.
//
// They flow into the app through useBaskets(), which appends them to the saved
// list, so every basket consumer (Charts BASKET: series, pickers, basket
// scopes, screeners) can use them like a saved basket. They are read-only:
// update/delete are no-ops, and the Baskets tab renders them in their own
// section without editing controls.

import { getClassTaxonomy } from "@/lib/classTaxonomy";
import { fetchWorkbookTickers } from "@/lib/fetchWorkbookTickers";
import { loadGlobalRecords } from "@/lib/globalUniverse";
import {
  loadOverrides,
  OVERRIDES_CHANGE_EVENT,
  OVERRIDES_STORAGE_KEY,
} from "@/lib/reclassificationOverrides";
import type { Basket } from "@/lib/useBaskets";
import { getTagStore, tagKeysOf, TAGS_CHANGE_EVENT } from "@/lib/tickerTagsCore";
import { buildAutoBasketDefs } from "@/lib/autoBasketsCore";

export const AUTO_BASKETS_CHANGED = "reit-viz:auto-baskets:changed";
const AUTO_ID_PREFIX = "auto:";

export function isAutoBasketId(id: string): boolean {
  return id.startsWith(AUTO_ID_PREFIX);
}

// ── Shared grouping for basket lists (BasketManager, Charts sidebar, …) ──
// Group key = the name prefix before ":" ("Auto Sub", "Auto Ctry", …), so the
// per-subindustry country/exchange drill-downs fold into the Subindustry group.

export const AUTO_BASKET_GROUP_ORDER = [
  "Auto Tag",
  "Auto Econ",
  "Auto Sect",
  "Auto Subsect",
  "Auto IndGrp",
  "Auto Ind",
  "Auto Sub",
  "Auto Ctry",
  "Auto Exch",
  "Auto Fut",
];

const AUTO_GROUP_LEVEL: Record<string, string> = {
  "Auto Econ": "economy",
  "Auto Sect": "sector",
  "Auto Subsect": "subsector",
  "Auto IndGrp": "industryGroup",
  "Auto Ind": "industry",
  "Auto Sub": "subindustry",
};
const AUTO_GROUP_OTHER: Record<string, string> = { "Auto Ctry": "Country", "Auto Exch": "Exchange", "Auto Tag": "Your tags", "Auto Fut": "Futures" };

/** Group heading per auto-basket kind, in the loaded data's level names
 *  (Bloomberg: "Sub-Industry"; FactSet: "Subindustry"). */
export const AUTO_BASKET_GROUP_LABELS: Record<string, string> = new Proxy({} as Record<string, string>, {
  get: (_t, k) => {
    if (typeof k !== "string") return undefined;
    const level = AUTO_GROUP_LEVEL[k];
    if (!level) return AUTO_GROUP_OTHER[k];
    const label = getClassTaxonomy().label(level);
    return level === "subindustry" ? `${label} (incl. country / exchange splits)` : label;
  },
});

// Groups of a level that only repeats another (Bloomberg BICS fills economy =
// sector, subsector = industry group). Their baskets are still built, so saved
// references resolve, but the lists skip the duplicate groups.
const TWIN_GROUP: Record<string, string> = { "Auto Econ": "economy", "Auto Subsect": "subsector" };

/** True for an auto basket of a level that only repeats another (hidden in lists). */
export function isTwinLevelAutoBasket(b: { id: string; name: string }): boolean {
  if (!isAutoBasketId(b.id)) return false;
  const level = TWIN_GROUP[b.name.split(":")[0]];
  return !!level && !getClassTaxonomy().isVisible(level);
}

/** A basket list for a picker: drops auto baskets of a duplicate level,
 *  keeping `keepId` (the current selection) so it still displays. */
export function listedBaskets<T extends { id: string; name: string }>(baskets: T[], keepId?: string): T[] {
  return baskets.filter((b) => b.id === keepId || !isTwinLevelAutoBasket(b));
}

/** Group auto baskets by kind, in drill-down order. */
export function groupAutoBaskets(autos: Basket[]): [string, Basket[]][] {
  const groups = new Map<string, Basket[]>();
  const tax = getClassTaxonomy();
  for (const b of autos) {
    const key = b.name.split(":")[0];
    if (TWIN_GROUP[key] && !tax.isVisible(TWIN_GROUP[key])) continue;
    const arr = groups.get(key);
    if (arr) arr.push(b);
    else groups.set(key, [b]);
  }
  return [...groups.entries()].sort(
    (a, b) =>
      (AUTO_BASKET_GROUP_ORDER.indexOf(a[0]) + 1 || 99) -
      (AUTO_BASKET_GROUP_ORDER.indexOf(b[0]) + 1 || 99),
  );
}

let cache: Basket[] = [];
let initDone = false;
let inflight: Promise<void> | null = null;

export function getAutoBaskets(): Basket[] {
  return cache;
}

function mkBasket(id: string, name: string, tickers: string[]): Basket {
  return {
    id,
    name,
    tickers,
    // Stable timestamps: these are derived, not created, and a changing
    // timestamp would churn memoized consumers on every rebuild.
    createdAt: 0,
    updatedAt: 0,
    // A future has no market cap (docs/futures-plan.md).
    weighting: id.startsWith("auto:futures:") ? "equal" : "market_cap",
    rebalance: "monthly",
    customWeights: {},
    volLookback: 60,
  };
}

/** The baskets from what this browser loaded; the rule itself is lib/autoBasketsCore (the server's copy of the lists
 *  for the alert app builds them with it too, server/lists/auto.ts). */
async function build(): Promise<Basket[]> {
  const metas = await fetchWorkbookTickers();
  const overrides = loadOverrides();
  // Same merge the UniverseProvider applies for the Universe grid.
  const merged = metas.map((t) => {
    const o = overrides[t.ticker];
    return o ? { ...t, ...o } : t;
  });
  // Geo (nation + exchange) from the global-universe dataset. Missing geo just skips those splits.
  let globalRecords: Awaited<ReturnType<typeof loadGlobalRecords>> = [];
  try {
    globalRecords = await loadGlobalRecords();
  } catch {
    /* no geo data — classification baskets still build */
  }
  return buildAutoBasketDefs({ workbook: merged, globalRecords, tags: getTagStore(), tagKeys: tagKeysOf }).map((d) => mkBasket(d.id, d.name, d.tickers));
}

let again = false;

/** Rebuild the auto-basket list and notify listeners. Coalesces concurrent calls;
 *  a request that arrives mid-build runs once more afterwards (it may carry a newer edit). */
export function refreshAutoBaskets(): Promise<void> {
  if (inflight) {
    again = true;
    return inflight;
  }
  inflight = build()
    .then((b) => {
      cache = b;
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent(AUTO_BASKETS_CHANGED));
      }
    })
    .catch(() => {
      /* keep the previous cache on failure */
    })
    .finally(() => {
      inflight = null;
      if (again) {
        again = false;
        void refreshAutoBaskets();
      }
    });
  return inflight;
}

/** Idempotent bootstrap: first build + rebuild on reclassification changes
 *  (this tab via the change event, other tabs via the storage event). If the
 *  geo dataset wasn't available yet (slow/failed first fetch), the country and
 *  exchange baskets come out missing — retry a few times until they appear. */
export function initAutoBaskets(): void {
  if (initDone || typeof window === "undefined") return;
  initDone = true;
  const hasGeoBaskets = () => cache.some((b) => b.id.startsWith("auto:country:"));
  let retries = 0;
  const buildWithRetry = () =>
    refreshAutoBaskets().then(() => {
      if (cache.length > 0 && !hasGeoBaskets() && retries < 3) {
        retries += 1;
        setTimeout(buildWithRetry, 4000);
      }
    });
  void buildWithRetry();
  window.addEventListener(OVERRIDES_CHANGE_EVENT, () => void refreshAutoBaskets());
  // Tag edits (lib/tickerTags) rebuild the "Auto Tag" baskets; bulk edits fire in bursts.
  let tagTimer: ReturnType<typeof setTimeout> | null = null;
  window.addEventListener(TAGS_CHANGE_EVENT, () => {
    if (tagTimer) clearTimeout(tagTimer);
    tagTimer = setTimeout(() => void refreshAutoBaskets(), 300);
  });
  window.addEventListener("storage", (e) => {
    if (e.key === OVERRIDES_STORAGE_KEY) void refreshAutoBaskets();
  });
}
