// Saved-baskets manager for the Baskets page. Each saved basket is an
// expandable card exposing the full basket record: ticker list (add / remove),
// weighting scheme (with the derivation formula spelled out), rebalance, custom
// weights, vol lookback, and metadata — all editing live through
// useBaskets().updateBasket. An "Inspect" button opens BasketMetricInspector so
// the actual per-metric aggregation math is visible on this page too.

import { formatMoment } from "@/lib/timeFormat";
import { useTimeView } from "@/lib/timeZone";
import { usePersistedExpanded, useExpandedSync } from "@/lib/usePersistedExpanded";
import { useState, useMemo, useCallback, useEffect } from "react";
import { createWallFromTickers } from "@/lib/walls";
import { LayoutGrid as WallIcon } from "lucide-react";
import {
  Search,
  X,
  Trash2,
  Plus,
  ChevronDown,
  ChevronRight,
  Sigma,
  Pencil,
  Check,
  Copy,
  GitMerge,
} from "lucide-react";
import { useBaskets, type Basket } from "@/lib/useBaskets";
import { isAutoBasketId, groupAutoBaskets, AUTO_BASKET_GROUP_LABELS } from "@/lib/autoBaskets";
import { foreignModeLabel } from "@/lib/dataMode";
import { BreadthLinkButton } from "@/stock-alerts/viz/breadth-link";
import BulkAddByGroup from "./BulkAddByGroup";
import { TagMembersButton, TagMix } from "./TagColumns";
import { TagPills } from "./TagPills";
import { BasketCoverageNote } from "./BasketCoverageNote";
import { useGlobalUniverse } from "@/lib/globalUniverse";
import { listingLabels } from "@/lib/basketMembers";
import { OpenInChartsButton } from "./OpenInChartsButton";
import type { ScopeRow } from "@/lib/groupScope";
import { useClassTaxonomy } from "@/lib/classLevels";
import { useClassGroupBy } from "@/lib/useClassGroupBy";
import { GroupByBar } from "./GroupByBar";
import { BASKETS_GROUP_BY } from "@/lib/universeColumns";
import { BasketMemberGroups, type BasketGrouping } from "./BasketMemberGroups";
import { basketGroupKeys, fixedBasketWeights, memberPathKeys } from "@/lib/basketGroups";
import { useBasketMemberRows } from "@/lib/useBasketMemberRows";
import BasketMetricInspector, {
  type InspectableBasket,
} from "./BasketMetricInspector";

// The universe objects passed in (TickerMeta / GlobalRecord) carry the six
// FactSet/RBICS classification levels; declare them here so we can group by them.
interface TickerLike {
  ticker: string;
  name?: string;
  economy?: string;
  sector?: string;
  subsector?: string;
  industryGroup?: string;
  industry?: string;
  subindustry?: string;
}

const WEIGHTING_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "equal", label: "Equal" },
  { value: "market_cap", label: "Market Cap" },
  { value: "yahoo_cap", label: "Market Cap (today's snapshot)" },
  { value: "fmp_cap_daily", label: "Market Cap (daily rebalance)" },
  { value: "inverse_vol", label: "Inverse Vol" },
  { value: "price", label: "Price-Weighted" },
  { value: "custom", label: "Custom" },
];

const REBALANCE_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "none", label: "None (drift)" },
  { value: "monthly", label: "Monthly" },
  { value: "quarterly", label: "Quarterly" },
];

// Plain-language derivation of each weighting scheme's per-constituent weight.
const WEIGHTING_FORMULA: Record<string, string> = {
  equal: "wᵢ = 1 / N  — every constituent carries an identical weight.",
  market_cap:
    "wᵢ = MktCapᵢ(t) / Σ MktCap(t)  — FMP daily market cap as of each rebalance date t (Enterprise-Value-implied where FMP has none).",
  yahoo_cap:
    "wᵢ = MktCapᵢ(today) / Σ MktCap(today)  — today's market caps applied from the start (legacy snapshot scheme; looks ahead).",
  fmp_cap_daily:
    "wᵢ = MktCapᵢ(t) / Σ MktCap(t), reset every session  — FMP daily market cap; ignores the rebalance setting.",
  inverse_vol:
    "wᵢ = (1/σᵢ) / Σ (1/σ)  — σᵢ = stdev of daily log-returns over the vol-lookback window ending at each rebalance date.",
  price: "wᵢ = Pᵢ / Σ P  — each constituent's close on each rebalance date.",
  custom: "wᵢ = cᵢ / Σ c  — your custom raw weights, normalized to sum to 1.",
};

// Return `base`, or `base 2` / `base 3` / … if that name is already taken.
// addBasket upserts by name, so a fresh basket needs a non-colliding name to
// avoid silently overwriting an existing one.
function uniqueName(base: string, taken: Set<string>): string {
  if (!taken.has(base)) return base;
  let n = 2;
  let name = `${base} ${n}`;
  while (taken.has(name)) name = `${base} ${++n}`;
  return name;
}


// ── One expandable basket card ────────────────────────────────────────────────
function BasketCard({
  basket,
  tickers,
  onInspect,
  selected,
  onToggleSelect,
  grouping,
}: {
  basket: Basket;
  tickers: TickerLike[];
  onInspect: (id: string) => void;
  selected: boolean;
  onToggleSelect: (id: string) => void;
  /** Group by is on: members sit under classification headers. */
  grouping: BasketGrouping | null;
}) {
  const tv = useTimeView();
  const { baskets, updateBasket, deleteBasket, addBasket } = useBaskets();
  const [expanded, setExpanded] = usePersistedExpanded<boolean>(`basket-card:${basket.id}`, false);
  // Baskets saved with row ids (054052) still read as listings.
  const { metas } = useGlobalUniverse();
  const labels = useMemo(() => listingLabels(metas as ScopeRow[]), [metas]);
  const [search, setSearch] = useState("");
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState(basket.name);

  // Keep the name draft in sync when the basket changes underneath us (unless
  // we're actively editing it).
  useEffect(() => {
    if (!editingName) setNameDraft(basket.name);
  }, [basket.name, editingName]);

  const selectedSet = useMemo(() => new Set(basket.tickers), [basket.tickers]);

  const matches = useMemo(() => {
    const q = search.trim().toUpperCase();
    if (!q) return [] as TickerLike[];
    return tickers
      .filter((t) => {
        if (selectedSet.has(t.ticker.toUpperCase())) return false;
        return (
          t.ticker.toUpperCase().includes(q) ||
          (t.name ?? "").toUpperCase().includes(q)
        );
      })
      .slice(0, 10);
  }, [search, tickers, selectedSet]);

  const addTicker = useCallback(
    (t: string) => {
      const up = t.trim().toUpperCase();
      if (!up || basket.tickers.includes(up)) return;
      updateBasket(basket.id, { tickers: [...basket.tickers, up] });
      setSearch("");
      // Grouped: open the headers the new member lands under, so it shows.
      if (grouping) grouping.expand(memberPathKeys(basket.id, up, grouping.levels, grouping.rows));
    },
    [basket.id, basket.tickers, updateBasket, grouping],
  );

  // ---- Bulk add by classification group (shared BulkAddByGroup panel) ----
  const addGroupTickers = useCallback(
    (matched: string[]) => {
      updateBasket(basket.id, {
        tickers: [...new Set([...basket.tickers, ...matched])],
      });
    },
    [basket.id, basket.tickers, updateBasket],
  );

  const removeTicker = useCallback(
    (t: string) => {
      updateBasket(basket.id, {
        tickers: basket.tickers.filter((x) => x !== t),
      });
    },
    [basket.id, basket.tickers, updateBasket],
  );

  const commitName = useCallback(() => {
    const trimmed = nameDraft.trim();
    if (trimmed && trimmed !== basket.name) {
      updateBasket(basket.id, { name: trimmed });
    } else {
      setNameDraft(basket.name);
    }
    setEditingName(false);
  }, [nameDraft, basket.id, basket.name, updateBasket]);

  // Duplicate: new id + a non-colliding "(copy)" name, same tickers/config.
  // (addBasket upserts by name, so the name must be unique to avoid overwrite.)
  const duplicate = useCallback(() => {
    const names = new Set(baskets.map((b) => b.name));
    const name = uniqueName(`${basket.name} (copy)`, names);
    addBasket(name, [...basket.tickers], {
      weighting: basket.weighting,
      rebalance: basket.rebalance,
      customWeights: { ...basket.customWeights },
      volLookback: basket.volLookback,
    });
  }, [baskets, basket, addBasket]);

  const setWeighting = (weighting: string) =>
    updateBasket(basket.id, { weighting });
  const setRebalance = (rebalance: string) =>
    updateBasket(basket.id, { rebalance });
  const setVolLookback = (volLookback: number) =>
    updateBasket(basket.id, { volLookback });

  const setCustomWeight = (ticker: string, raw: number) => {
    const next = { ...basket.customWeights, [ticker]: raw };
    updateBasket(basket.id, { customWeights: next });
  };

  // Share of the weight per member, for the group headers (equal / custom only).
  const fixedWeights = useMemo(
    () => fixedBasketWeights(basket),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [basket.tickers, basket.weighting, basket.customWeights],
  );

  const chip = (t: string) => (
    <span
      key={t}
      className="inline-flex items-center gap-1 text-[10px] font-mono bg-sky-500/15 border border-sky-500/40 text-sky-200 rounded px-1.5 py-0.5"
      data-testid={`basket-${basket.id}-member-${t}`}
    >
      {labels.get(t) ?? t}
      <TagPills row={t} />
      <OpenInChartsButton
        ticker={t}
        source={`Basket · ${basket.name}`}
        className="text-sky-300 dark:text-sky-300/70 hover:text-sky-100"
        iconClassName="w-2.5 h-2.5"
        testId={`basket-${basket.id}-open-charts-${t}`}
      />
      <button
        type="button"
        onClick={() => removeTicker(t)}
        className="hover:text-rose-300"
        title={`Remove ${t}`}
        data-testid={`basket-${basket.id}-remove-${t}`}
      >
        <X className="w-2.5 h-2.5" />
      </button>
    </span>
  );

  // Normalized custom-weight preview (mirrors the app's normalizeWeights).
  const customTotal = useMemo(() => {
    if (basket.weighting !== "custom") return 0;
    return basket.tickers.reduce(
      (acc, t) => acc + (basket.customWeights[t] ?? 1 / basket.tickers.length),
      0,
    );
  }, [basket.weighting, basket.tickers, basket.customWeights]);

  return (
    <div
      className={`rounded-md border bg-card ${
        selected ? "border-sky-500/70" : "border-border"
      }`}
      data-testid={`basket-card-${basket.id}`}
    >
      {/* Header row */}
      <div className="flex items-center gap-2 px-2 py-1.5">
        <input
          type="checkbox"
          checked={selected}
          onChange={() => onToggleSelect(basket.id)}
          className="flex-shrink-0 w-3.5 h-3.5 accent-sky-500 cursor-pointer"
          title="Select for merge"
          data-testid={`basket-select-${basket.id}`}
        />
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="text-muted-foreground hover:text-foreground flex-shrink-0"
          title={expanded ? "Collapse" : "Expand"}
          data-testid={`basket-toggle-${basket.id}`}
        >
          {expanded ? (
            <ChevronDown className="w-3.5 h-3.5" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5" />
          )}
        </button>

        {editingName ? (
          <input
            autoFocus
            value={nameDraft}
            onChange={(e) => setNameDraft(e.target.value)}
            onBlur={commitName}
            onKeyDown={(e) => {
              if (e.key === "Enter") commitName();
              if (e.key === "Escape") {
                setNameDraft(basket.name);
                setEditingName(false);
              }
            }}
            className="flex-1 min-w-0 text-xs font-medium bg-background border border-amber-500/50 rounded px-1.5 py-0.5 text-foreground focus:outline-none"
            data-testid={`basket-name-edit-${basket.id}`}
          />
        ) : (
          <button
            type="button"
            onClick={() => setEditingName(true)}
            className="flex-1 min-w-0 flex items-center gap-1 text-left group"
            title="Rename basket"
          >
            <span className="text-xs font-medium text-foreground truncate">
              {basket.name}
            </span>
            {!isAutoBasketId(basket.id) && foreignModeLabel(basket.dataMode) && (
              <span className="flex-shrink-0 px-1 rounded border border-amber-500/40 text-amber-300 text-[9px]" title={`Made in ${foreignModeLabel(basket.dataMode)} mode`} data-testid={`basket-mode-chip-${basket.id}`}>
                {foreignModeLabel(basket.dataMode)}
              </span>
            )}
            <Pencil className="w-2.5 h-2.5 text-muted-foreground opacity-0 group-hover:opacity-100 flex-shrink-0" />
          </button>
        )}

        <span className="text-[9px] font-mono text-muted-foreground flex-shrink-0">
          {basket.tickers.length} · {basket.weighting} · {basket.rebalance}
        </span>

        <button
          type="button"
          onClick={() => onInspect(basket.id)}
          className="flex items-center gap-1 text-[10px] font-mono px-1.5 py-0.5 rounded border border-amber-500/50 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20 flex-shrink-0"
          title="Inspect this basket: metric math and weights breakdown"
          data-testid={`basket-inspect-${basket.id}`}
        >
          <Sigma className="w-3 h-3" />
          Inspect
        </button>
        <OpenInChartsButton
          ticker={`BASKET:${basket.id}`}
          label={basket.name}
          source="Universe · Baskets"
          className="flex-shrink-0"
          iconClassName="w-3.5 h-3.5"
          testId={`basket-open-charts-${basket.id}`}
        />
        <BreadthLinkButton universe={`basket:${basket.id}`} label={basket.name.replace(/^Auto [^:]+:\s*/, "")} className="flex-shrink-0" testId={`basket-breadth-${basket.id}`} />
        <button
          type="button"
          onClick={() => { createWallFromTickers(`${basket.name} · P/FFO FY2`, basket.tickers, { source: { kind: "basket", id: basket.id } }); window.location.hash = "#/walls"; }}
          className="text-muted-foreground hover:text-sky-300 flex-shrink-0"
          title={`Open ${basket.name} as a Chart Wall`}
          data-testid={`basket-wall-${basket.id}`}
        >
          <WallIcon className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={duplicate}
          className="text-muted-foreground hover:text-sky-300 flex-shrink-0"
          title={`Duplicate ${basket.name}`}
          data-testid={`basket-duplicate-${basket.id}`}
        >
          <Copy className="w-3.5 h-3.5" />
        </button>
        <TagMembersButton tickers={basket.tickers} suggestedValue={basket.name} testId={`basket-tag-${basket.id}`} />
        <button
          type="button"
          onClick={() => {
            if (
              typeof window !== "undefined" &&
              !window.confirm(`Delete basket "${basket.name}"?`)
            )
              return;
            deleteBasket(basket.id);
          }}
          className="text-rose-400 hover:text-rose-300 flex-shrink-0"
          title={`Delete ${basket.name}`}
          data-testid={`basket-delete-${basket.id}`}
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Expanded body */}
      {expanded && (
        <div className="border-t border-border px-2 py-2 flex flex-col gap-3">
          {/* Tickers */}
          <div>
            <div className="text-[9px] font-mono uppercase tracking-wider text-muted-foreground mb-1">
              Tickers ({basket.tickers.length})
            </div>
            <div
              className={`${grouping && basket.tickers.length > 0 ? "flex" : "flex flex-wrap gap-1"} min-h-[26px] p-1.5 bg-background/40 border border-border rounded`}
              data-testid={`basket-tickers-${basket.id}`}
              data-grouped={grouping ? "true" : undefined}
            >
              {basket.tickers.length === 0 ? (
                <span className="text-[10px] text-muted-foreground px-1 py-0.5">
                  No tickers. Add some below.
                </span>
              ) : grouping ? (
                <BasketMemberGroups basketId={basket.id} tickers={basket.tickers} grouping={grouping} weights={fixedWeights} renderChip={chip} />
              ) : (
                basket.tickers.map(chip)
              )}
            </div>
            <div className="mt-1">
              <BasketCoverageNote basket={basket} testId={`basket-${basket.id}-coverage`} />
            </div>
            <div className="mt-1">
              <TagMix tickers={basket.tickers} testId={`basket-${basket.id}-tag-mix`} />
            </div>
            {/* Add-ticker search */}
            <div className="relative mt-1.5">
              <div className="flex items-center gap-1.5 bg-background border border-border rounded px-2 py-1.5">
                <Search className="w-3 h-3 text-muted-foreground flex-shrink-0" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      if (matches.length > 0) addTicker(matches[0].ticker);
                      else if (search.trim()) addTicker(search);
                    }
                  }}
                  placeholder="Search or type a ticker to add…"
                  className="flex-1 bg-transparent text-xs font-mono text-foreground focus:outline-none"
                  data-testid={`basket-add-search-${basket.id}`}
                />
                {search.trim() && matches.length === 0 && (
                  <button
                    type="button"
                    onClick={() => addTicker(search)}
                    className="flex items-center gap-1 text-[10px] font-mono text-amber-300 hover:text-amber-200 flex-shrink-0"
                    title={`Add ${search.trim().toUpperCase()}`}
                  >
                    <Plus className="w-3 h-3" />
                    Add
                  </button>
                )}
              </div>
              {matches.length > 0 && (
                <div className="absolute z-10 mt-1 w-full bg-card border border-border rounded shadow-lg max-h-48 overflow-y-auto">
                  {matches.map((t) => (
                    <button
                      key={t.ticker}
                      type="button"
                      onClick={() => addTicker(t.ticker)}
                      className="w-full flex items-center gap-2 px-2 py-1.5 text-left text-xs hover:bg-muted/40"
                      data-testid={`basket-${basket.id}-add-${t.ticker}`}
                    >
                      <Plus className="w-3 h-3 text-amber-400 flex-shrink-0" />
                      <span className="font-mono font-medium">{t.ticker}</span>
                      {t.name && (
                        <span className="text-[10px] text-muted-foreground truncate">
                          {t.name}
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Add many at once by classification group */}
            <BulkAddByGroup
              tickers={tickers}
              selectedSet={selectedSet}
              onAdd={addGroupTickers}
              testIdPrefix={`basket-${basket.id}`}
              geoStorageKey={`basket-geo-${basket.id}`}
              className="mt-1.5"
            />
          </div>

          {/* Weighting + rebalance */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div className="flex items-center gap-2">
              <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider w-16 flex-shrink-0">
                Weighting
              </label>
              <select
                value={basket.weighting}
                onChange={(e) => setWeighting(e.target.value)}
                className="flex-1 text-[10px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground focus:outline-none focus:border-amber-500/50"
                data-testid={`basket-weighting-${basket.id}`}
              >
                {WEIGHTING_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-center gap-2">
              <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider w-16 flex-shrink-0">
                Rebalance
              </label>
              <select
                value={basket.rebalance}
                onChange={(e) => setRebalance(e.target.value)}
                className="flex-1 text-[10px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground focus:outline-none focus:border-amber-500/50"
                data-testid={`basket-rebalance-${basket.id}`}
              >
                {REBALANCE_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Weighting derivation formula */}
          <div className="text-[10px] font-mono bg-muted/40 border border-border rounded p-2 leading-relaxed">
            <span className="uppercase tracking-wider text-[9px] text-muted-foreground">
              Weight derivation
            </span>
            <div className="text-foreground mt-0.5">
              {WEIGHTING_FORMULA[basket.weighting] ?? "—"}
            </div>
          </div>

          {/* Inverse-vol lookback */}
          {basket.weighting === "inverse_vol" && (
            <div className="flex items-center gap-2">
              <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider flex-shrink-0">
                Vol lookback (days)
              </label>
              <input
                type="number"
                min={2}
                max={504}
                value={basket.volLookback}
                onChange={(e) =>
                  setVolLookback(Math.max(2, Number(e.target.value) || 60))
                }
                className="w-24 text-[10px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground focus:outline-none focus:border-amber-500/50"
                data-testid={`basket-vol-lookback-${basket.id}`}
              />
            </div>
          )}

          {/* Custom weights editor */}
          {basket.weighting === "custom" && basket.tickers.length > 0 && (
            <div>
              <div className="text-[9px] font-mono uppercase tracking-wider text-muted-foreground mb-1">
                Custom raw weights (normalized live)
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                {basket.tickers.map((t) => {
                  const raw =
                    basket.customWeights[t] ?? 1 / basket.tickers.length;
                  const pct = customTotal > 0 ? (raw / customTotal) * 100 : 0;
                  return (
                    <div
                      key={t}
                      className="flex items-center gap-1 bg-background/40 border border-border rounded px-1.5 py-1"
                    >
                      <span className="text-[10px] font-mono text-amber-300 w-12 flex-shrink-0 truncate">
                        {t}
                      </span>
                      <input
                        type="number"
                        step="0.1"
                        min={0}
                        value={Number.isFinite(raw) ? raw : 0}
                        onChange={(e) =>
                          setCustomWeight(t, Math.max(0, Number(e.target.value) || 0))
                        }
                        className="w-14 text-[10px] font-mono bg-background border border-border rounded px-1 py-0.5 text-foreground focus:outline-none focus:border-amber-500/50"
                        data-testid={`basket-${basket.id}-cw-${t}`}
                      />
                      <span className="text-[9px] font-mono text-muted-foreground tabular-nums ml-auto">
                        {pct.toFixed(1)}%
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Metadata */}
          <div className="flex flex-wrap gap-x-4 gap-y-0.5 text-[9px] font-mono text-muted-foreground border-t border-border/60 pt-2">
            <span>Created {formatMoment(basket.createdAt, tv)}</span>
            <span>Updated {formatMoment(basket.updatedAt, tv)}</span>
            <span className="truncate">id {basket.id}</span>
          </div>
        </div>
      )}
    </div>
  );
}

// ── Compact read-only card for a derived (auto) basket ────────────────────────
// Auto baskets are live views over the current classifications — no rename,
// delete, or ticker editing. They can be inspected, merge-selected, and
// duplicated into a normal editable basket.
function AutoBasketCard({
  basket,
  onInspect,
  selected,
  onToggleSelect,
  grouping,
}: {
  basket: Basket;
  onInspect: (id: string) => void;
  selected: boolean;
  onToggleSelect: (id: string) => void;
  grouping: BasketGrouping | null;
}) {
  const { baskets, addBasket } = useBaskets();
  const [expanded, setExpanded] = usePersistedExpanded<boolean>(`auto-basket-card:${basket.id}`, false);

  const duplicate = useCallback(() => {
    const names = new Set(baskets.map((b) => b.name));
    const name = uniqueName(`${basket.name} (copy)`, names);
    addBasket(name, [...basket.tickers], {
      weighting: basket.weighting,
      rebalance: basket.rebalance,
    });
  }, [baskets, basket, addBasket]);

  const autoChip = (t: string) => (
    <span
      key={t}
      className="inline-flex items-center gap-1 text-[10px] font-mono bg-sky-500/10 border border-sky-500/30 text-sky-200 rounded px-1.5 py-0.5"
      data-testid={`basket-${basket.id}-member-${t}`}
    >
      {t}
      <TagPills row={t} />
      <OpenInChartsButton
        ticker={t}
        source={`Basket · ${basket.name}`}
        className="text-sky-300 dark:text-sky-300/70 hover:text-sky-100"
        iconClassName="w-2.5 h-2.5"
        testId={`basket-${basket.id}-open-charts-${t}`}
      />
    </span>
  );

  return (
    <div
      className={`rounded-md border bg-card/60 ${selected ? "border-sky-500/70" : "border-border/60"}`}
      data-testid={`basket-card-${basket.id}`}
    >
      <div className="flex items-center gap-2 px-2 py-1">
        <input
          type="checkbox"
          checked={selected}
          onChange={() => onToggleSelect(basket.id)}
          className="flex-shrink-0 w-3.5 h-3.5 accent-sky-500 cursor-pointer"
          title="Select for merge"
          data-testid={`basket-select-${basket.id}`}
        />
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="text-muted-foreground hover:text-foreground flex-shrink-0"
          title={expanded ? "Collapse" : "Expand"}
          data-testid={`basket-toggle-${basket.id}`}
        >
          {expanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
        </button>
        <span className="flex-1 min-w-0 text-xs text-foreground truncate">{basket.name}</span>
        <span className="text-[9px] font-mono text-muted-foreground flex-shrink-0">
          {basket.tickers.length} · live
        </span>
        <button
          type="button"
          onClick={() => onInspect(basket.id)}
          className="flex items-center gap-1 text-[10px] font-mono px-1.5 py-0.5 rounded border border-amber-500/50 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20 flex-shrink-0"
          title="Inspect this basket: metric math and weights breakdown"
          data-testid={`basket-inspect-${basket.id}`}
        >
          <Sigma className="w-3 h-3" />
        </button>
        <OpenInChartsButton
          ticker={`BASKET:${basket.id}`}
          label={basket.name}
          source="Universe · Baskets"
          className="flex-shrink-0"
          iconClassName="w-3.5 h-3.5"
          testId={`basket-open-charts-${basket.id}`}
        />
        <BreadthLinkButton universe={`basket:${basket.id}`} label={basket.name.replace(/^Auto [^:]+:\s*/, "")} className="flex-shrink-0" testId={`basket-breadth-${basket.id}`} />
        <button
          type="button"
          onClick={duplicate}
          className="text-muted-foreground hover:text-sky-300 flex-shrink-0"
          title={`Duplicate ${basket.name} into an editable saved basket`}
          data-testid={`basket-duplicate-${basket.id}`}
        >
          <Copy className="w-3.5 h-3.5" />
        </button>
        <TagMembersButton
          tickers={basket.tickers}
          suggestedValue={basket.name.replace(/^Auto [^:]+:\s*/, "")}
          testId={`basket-tag-${basket.id}`}
        />
      </div>
      {expanded && (
        <div className="border-t border-border/60 px-2 py-1.5 flex flex-col gap-1">
        <div className={grouping ? "flex" : "flex flex-wrap gap-1"} data-testid={`basket-tickers-${basket.id}`} data-grouped={grouping ? "true" : undefined}>
          {grouping ? (
            <BasketMemberGroups basketId={basket.id} tickers={basket.tickers} grouping={grouping} renderChip={autoChip} />
          ) : (
            basket.tickers.map(autoChip)
          )}
        </div>
        <TagMix tickers={basket.tickers} testId={`basket-${basket.id}-tag-mix`} />
        </div>
      )}
    </div>
  );
}

// ── Manager (list of cards + shared inspector dialog) ─────────────────────────
export function BasketManager({ tickers }: { tickers: TickerLike[] }) {
  const { baskets, addBasket } = useBaskets();
  const [inspectId, setInspectId] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  const inspectBasket = useMemo<InspectableBasket | null>(
    () =>
      (baskets.find((b) => b.id === inspectId) as
        | InspectableBasket
        | undefined) ?? null,
    [baskets, inspectId],
  );

  const filtered = useMemo(() => {
    const q = filter.trim().toUpperCase();
    if (!q) return baskets;
    return baskets.filter(
      (b) =>
        b.name.toUpperCase().includes(q) ||
        b.tickers.some((t) => t.includes(q)),
    );
  }, [baskets, filter]);

  // Saved vs derived (auto) baskets — autos render in their own read-only
  // section below, grouped by kind, and are always live-derived from the
  // current classifications (see lib/autoBaskets.ts).
  const userFiltered = useMemo(() => filtered.filter((b) => !isAutoBasketId(b.id)), [filtered]);
  const autoFiltered = useMemo(() => filtered.filter((b) => isAutoBasketId(b.id)), [filtered]);
  const [autoOpen, setAutoOpen] = useState(false);
  useExpandedSync("basket-manager-auto", autoOpen, setAutoOpen);
  const [openAutoGroups, setOpenAutoGroups] = useState<Set<string>>(new Set());
  useExpandedSync("basket-manager-auto-groups", openAutoGroups, setOpenAutoGroups);
  const autoGroups = useMemo(() => groupAutoBaskets(autoFiltered), [autoFiltered]);
  const AUTO_GROUP_LABELS = AUTO_BASKET_GROUP_LABELS;

  const toggleSelect = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  // Baskets selected for merge, in the order they appear in the list. The first
  // one supplies the weighting scheme / rebalance / vol-lookback for the merge.
  const selectedBaskets = useMemo(
    () => baskets.filter((b) => selectedIds.has(b.id)),
    [baskets, selectedIds],
  );

  // Merge: union the constituents of every selected basket (dedup, first-seen
  // order) into a brand-new basket, inheriting config from the first selection.
  const mergeSelected = useCallback(() => {
    if (selectedBaskets.length < 2) return;
    const seen = new Set<string>();
    const tickers: string[] = [];
    for (const b of selectedBaskets) {
      for (const t of b.tickers) {
        if (!seen.has(t)) {
          seen.add(t);
          tickers.push(t);
        }
      }
    }
    // First basket that defines a custom weight for a ticker wins.
    const customWeights: Record<string, number> = {};
    for (const b of selectedBaskets) {
      for (const [t, w] of Object.entries(b.customWeights)) {
        if (!(t in customWeights)) customWeights[t] = w;
      }
    }
    const first = selectedBaskets[0];
    const joined = selectedBaskets.map((b) => b.name).join(" + ");
    const base =
      joined.length <= 48
        ? `Merge: ${joined}`
        : `Merge of ${selectedBaskets.length} baskets`;
    const name = uniqueName(base, new Set(baskets.map((b) => b.name)));
    addBasket(name, tickers, {
      weighting: first.weighting,
      rebalance: first.rebalance,
      customWeights,
      volLookback: first.volLookback,
    });
    setSelectedIds(new Set());
  }, [selectedBaskets, baskets, addBasket]);

  const mergedTickerCount = useMemo(
    () => new Set(selectedBaskets.flatMap((b) => b.tickers)).size,
    [selectedBaskets],
  );

  // Group by (docs/universe-group-by-plan.md §13): every basket's members under
  // classification headers, one setting for the tab, folds per basket.
  const tax = useClassTaxonomy();
  const { groupBy, setGroupBy, groupNested, setGroupNested, groupLevels, groups, atTopLevel } = useClassGroupBy("basket-manager", tax, { workspace: true });
  const memberRows = useBasketMemberRows();
  const grouping = useMemo<BasketGrouping | null>(
    () =>
      groupLevels.length === 0
        ? null
        : { levels: groupLevels, rows: memberRows, labelOf: (k) => tax.label(k), isCollapsed: groups.isCollapsed, toggle: groups.toggle, expand: groups.expand },
    [groupLevels, memberRows, tax, groups.isCollapsed, groups.toggle, groups.expand],
  );
  const groupKeys = useMemo(
    () => (grouping ? basketGroupKeys(filtered, groupLevels, memberRows) : []),
    [grouping, filtered, groupLevels, memberRows],
  );

  return (
    <div data-testid="basket-manager">
      <GroupByBar
        prefix="baskets"
        levels={tax.keys.map((k) => ({ key: k, label: tax.label(k) }))}
        groupBy={groupBy}
        onGroupBy={setGroupBy}
        nested={groupNested}
        onNested={setGroupNested}
        atTopLevel={atTopLevel}
        groupCount={grouping ? groupKeys.length : null}
        nameCount={0}
        summary={grouping ? "members grouped inside each basket you open" : null}
        allCollapsed={groups.allCollapsed(groupKeys)}
        onToggleAll={() => groups.toggleAll(groupKeys)}
        hint={BASKETS_GROUP_BY}
        className="rounded-md border mb-2"
      />
      <div className="flex items-center justify-between gap-2 mb-2">
        <div className="text-[9px] font-mono uppercase tracking-wider text-muted-foreground">
          Saved baskets ({baskets.filter((b) => !isAutoBasketId(b.id)).length})
        </div>
        {baskets.length > 3 && (
          <input
            type="text"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter baskets…"
            className="text-[10px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground focus:outline-none focus:border-amber-500/50 w-40"
            data-testid="basket-manager-filter"
          />
        )}
      </div>

      {/* Merge action bar — appears once at least one basket is selected. */}
      {selectedIds.size > 0 && (
        <div
          className="flex items-center gap-2 mb-2 px-2 py-1.5 rounded border border-sky-500/50 bg-sky-500/10"
          data-testid="basket-merge-bar"
        >
          <span className="text-[10px] font-mono text-sky-200">
            {selectedIds.size} selected
            {selectedBaskets.length >= 2 && (
              <span className="text-sky-300 dark:text-sky-300/70">
                {" "}
                → {mergedTickerCount} unique tickers
              </span>
            )}
          </span>
          <button
            type="button"
            onClick={mergeSelected}
            disabled={selectedBaskets.length < 2}
            className="flex items-center gap-1 text-[10px] font-mono px-1.5 py-0.5 rounded border border-sky-500/50 bg-sky-500/20 text-sky-100 hover:bg-sky-500/30 disabled:opacity-40 disabled:cursor-not-allowed ml-auto"
            title={
              selectedBaskets.length < 2
                ? "Select at least two baskets to merge"
                : "Merge selected baskets into a new one (union of tickers)"
            }
            data-testid="basket-merge-button"
          >
            <GitMerge className="w-3 h-3" />
            Merge
          </button>
          <button
            type="button"
            onClick={() => setSelectedIds(new Set())}
            className="text-muted-foreground hover:text-foreground"
            title="Clear selection"
            data-testid="basket-merge-clear"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {userFiltered.length === 0 && autoFiltered.length === 0 && filter.trim() ? (
        <div className="text-xs text-muted-foreground py-4 text-center">
          No baskets match “{filter}”.
        </div>
      ) : userFiltered.length === 0 ? (
        <div className="text-xs text-muted-foreground py-6 text-center">
          No saved baskets yet. Create one above and it will appear here with
          full details, weighting math, and per-metric inspection.
        </div>
      ) : (
        <div className="flex flex-col gap-1.5">
          {userFiltered.map((b) => (
            <BasketCard
              key={b.id}
              basket={b}
              tickers={tickers}
              onInspect={setInspectId}
              selected={selectedIds.has(b.id)}
              onToggleSelect={toggleSelect}
              grouping={grouping}
            />
          ))}
        </div>
      )}

      {/* Auto baskets — always-live views derived from the current
          classifications (uploads / reclassifications / deletions reflect
          automatically). Read-only; duplicate one to make it editable. */}
      {autoFiltered.length > 0 && (
        <div className="mt-3" data-testid="auto-baskets-section">
          <button
            type="button"
            onClick={() => setAutoOpen((v) => !v)}
            className="flex items-center gap-1.5 text-[9px] font-mono uppercase tracking-wider text-muted-foreground hover:text-foreground"
            data-testid="auto-baskets-toggle"
          >
            {autoOpen ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
            Auto baskets ({autoFiltered.length}) — live from classifications and your tags
          </button>
          {autoOpen && (
            <div className="mt-1.5 flex flex-col gap-2">
              {autoGroups.map(([groupKey, groupBaskets]) => {
                const open = openAutoGroups.has(groupKey);
                return (
                  <div key={groupKey}>
                    <button
                      type="button"
                      onClick={() =>
                        setOpenAutoGroups((prev) => {
                          const next = new Set(prev);
                          next.has(groupKey) ? next.delete(groupKey) : next.add(groupKey);
                          return next;
                        })
                      }
                      className="flex items-center gap-1.5 text-[10px] font-medium text-muted-foreground hover:text-foreground py-0.5"
                      data-testid={`auto-group-toggle-${groupKey.replace(/\s+/g, "-")}`}
                    >
                      {open ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                      {AUTO_GROUP_LABELS[groupKey] ?? groupKey}
                      <span className="font-mono text-muted-foreground dark:text-muted-foreground/85">({groupBaskets.length})</span>
                    </button>
                    {open && (
                      <div className="flex flex-col gap-1 pl-4 mt-0.5">
                        {groupBaskets.map((b) => (
                          <AutoBasketCard
                            key={b.id}
                            basket={b}
                            onInspect={setInspectId}
                            selected={selectedIds.has(b.id)}
                            onToggleSelect={toggleSelect}
                            grouping={grouping}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      <BasketMetricInspector
        basket={inspectBasket}
        open={inspectId !== null}
        onClose={() => setInspectId(null)}
      />
    </div>
  );
}

export default BasketManager;
