// Weights breakdown for a basket (the basket inspector's "Weights" tab): what
// each member weighs in the price index, what that weight was set from, and
// how it has drifted since the last reset. Everything comes from the server's
// index (/api/basket/weights, server/basketIndex.ts), so these are exactly the
// weights the plotted basket uses.

import { useEffect, useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import { fetchBasketWeights, type BasketWeightSchedule } from "@/lib/basketWeights";
import { useTableSort, SortHeader } from "@/lib/useTableSort";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";

export interface WeightsPanelBasket {
  tickers: string[];
  weighting?: string;
  rebalance?: string;
  customWeights?: Record<string, number>;
  volLookback?: number;
}

interface WeightRow {
  ticker: string;
  /** null = not held on this date (no prices yet, or dropped). */
  set: number | null;
  now: number | null;
  drift: number | null;
  raw: number | null;
  source: string | null;
}

const SCHEME_LABEL: Record<string, string> = {
  equal: "Equal",
  market_cap: "Market cap",
  yahoo_cap: "Market cap (today's snapshot)",
  fmp_cap_daily: "Market cap (daily rebalance)",
  inverse_vol: "Inverse vol",
  price: "Price-weighted",
  custom: "Custom",
  static: "Fixed weights",
};

const SOURCE_LABEL: Record<string, { label: string; tip: string; cls: string }> = {
  fmp: { label: "FMP cap", tip: "FMP daily market cap on the reset date", cls: "text-emerald-400" },
  "ev-implied": { label: "EV-implied", tip: "No FMP cap on that date — Enterprise Value scaled to market-cap units", cls: "text-amber-400" },
  snapshot: { label: "cap snapshot", tip: "No FMP cap outside the workbook: the universe file's current market cap, used on every date, not history", cls: "text-amber-400" },
  average: { label: "avg fallback", tip: "No data to weight this member on that date — given the average of the others", cls: "text-rose-400" },
  computed: { label: "computed", tip: "Computed from the member's own prices / settings", cls: "text-muted-foreground" },
  static: { label: "fixed", tip: "Fixed weight supplied with the basket", cls: "text-muted-foreground" },
};

const pct = (v: number | null) => (v == null || !Number.isFinite(v) ? "—" : `${(v * 100).toFixed(2)}%`);

function money(v: number): string {
  if (v >= 1e12) return `$${(v / 1e12).toFixed(2)}T`;
  if (v >= 1e9) return `$${(v / 1e9).toFixed(1)}B`;
  if (v >= 1e6) return `$${(v / 1e6).toFixed(0)}M`;
  return `$${v.toFixed(2)}`;
}

/** The weight's basis in the scheme's own units. */
function formatBasis(scheme: string, raw: number | null, n: number): string {
  if (raw == null || !Number.isFinite(raw)) return "—";
  switch (scheme) {
    case "market_cap":
    case "fmp_cap_daily":
    case "yahoo_cap":
      return money(raw);
    case "price":
      return `$${raw.toFixed(2)}`;
    case "inverse_vol":
      return raw > 0 ? `σ ${(100 / raw).toFixed(2)}%/day` : "—";
    case "equal":
      return `1/${n}`;
    default:
      return raw.toLocaleString(undefined, { maximumFractionDigits: 4 });
  }
}

/** When the weights next reset (plain words). */
function nextReset(rebalance: string, from: string | undefined): string {
  if (rebalance === "daily") return "every session";
  if (rebalance === "none" || !from) return "never — weights drift with prices";
  const d = new Date(from + "T00:00:00Z");
  const step = rebalance === "quarterly" ? 3 - (d.getUTCMonth() % 3) : 1;
  const nx = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + step, 1));
  return `first session of ${nx.toLocaleString("en-US", { month: "short", year: "numeric", timeZone: "UTC" })}`;
}

export default function BasketWeightsPanel({ basket, asOf }: { basket: WeightsPanelBasket; asOf?: string }) {
  const [data, setData] = useState<BasketWeightSchedule | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setFailed(false);
    fetchBasketWeights({ ...basket }, asOf || undefined).then((d) => {
      if (cancelled) return;
      setData(d);
      setFailed(!d);
      setLoading(false);
    });
    return () => { cancelled = true; };
  }, [basket, asOf]);

  const scheme = data?.weighting ?? basket.weighting ?? "market_cap";
  const rebalance = data?.rebalance ?? basket.rebalance ?? "none";

  const rows = useMemo<WeightRow[]>(() => {
    if (!data) return [];
    const set = data.point?.weights ?? {};
    const now = data.holdings?.weights ?? {};
    const basis = data.point?.basis ?? {};
    return basket.tickers.map((t) => {
      const k = t.toUpperCase();
      const s = set[k] ?? null, n = now[k] ?? null;
      return {
        ticker: k,
        set: s,
        now: n,
        drift: s != null && n != null ? n - s : null,
        raw: basis[k]?.raw ?? null,
        source: basis[k]?.source ?? null,
      };
    });
  }, [data, basket.tickers]);

  // Membership changes: who joined (entry points) or was dropped at a reset.
  const changes = useMemo(() => {
    const out: { date: string; ticker: string; kind: "joined" | "dropped" }[] = [];
    const pts = data?.schedule ?? [];
    for (let k = 1; k < pts.length; k++) {
      const prev = pts[k - 1].weights, cur = pts[k].weights;
      for (const t of Object.keys(cur)) if (!(t in prev)) out.push({ date: pts[k].date, ticker: t, kind: "joined" });
      for (const t of Object.keys(prev)) if (!(t in cur)) out.push({ date: pts[k].date, ticker: t, kind: "dropped" });
    }
    return out.reverse();
  }, [data]);

  const sort = useTableSort<WeightRow>("now", "desc", "desc", "basket-weights-panel");
  const filterColumns = useMemo<FilterColumn<WeightRow>[]>(() => [
    { key: "ticker", type: "text", label: "Ticker", get: (r) => r.ticker },
    { key: "source", type: "text", label: "Source", get: (r) => (r.source ? SOURCE_LABEL[r.source]?.label ?? r.source : null) },
    { key: "set", type: "num", label: "Weight at reset (%)", get: (r) => (r.set == null ? null : r.set * 100) },
    { key: "now", type: "num", label: "Weight now (%)", get: (r) => (r.now == null ? null : r.now * 100) },
    { key: "drift", type: "num", label: "Drift since reset (pp)", get: (r) => (r.drift == null ? null : r.drift * 100) },
  ], []);
  const cf = useColumnFilters(filterColumns, { persistKey: "basket-weights-panel" });
  const filtered = useMemo(() => cf.apply(rows), [cf.apply, rows]);
  const display = sort.apply(filtered, (r, key) => {
    switch (key) {
      case "ticker": return r.ticker;
      case "basis": return r.raw;
      case "source": return r.source;
      case "set": return r.set;
      case "now": return r.now;
      case "drift": return r.drift;
      default: return null;
    }
  });

  const held = rows.filter((r) => r.now != null && r.now > 0);
  const nowSorted = held.map((r) => r.now!).sort((a, b) => b - a);
  const top5 = nowSorted.slice(0, 5).reduce((s, v) => s + v, 0);
  const effN = nowSorted.length ? 1 / nowSorted.reduce((s, v) => s + v * v, 0) : 0;
  const maxNow = nowSorted[0] ?? 0;
  const srcCounts = rows.reduce<Record<string, number>>((acc, r) => {
    if (r.source) acc[r.source] = (acc[r.source] ?? 0) + 1;
    return acc;
  }, {});
  const isCap = scheme === "market_cap" || scheme === "fmp_cap_daily" || scheme === "yahoo_cap";

  if (loading) {
    return (
      <div className="flex items-center gap-2 text-xs text-muted-foreground py-6 justify-center" data-testid="basket-weights-loading">
        <Loader2 className="w-3 h-3 animate-spin" /> Loading weights…
      </div>
    );
  }
  if (failed || !data?.point) {
    return (
      <div className="text-xs text-muted-foreground py-4 text-center" data-testid="basket-weights-empty">
        Couldn't load this basket's weights from the server.
      </div>
    );
  }

  return (
    <div data-testid="basket-weights-panel">
      {/* Summary */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-3 text-[11px]">
        <Stat label="Scheme" value={SCHEME_LABEL[scheme] ?? scheme} />
        <Stat
          label="Weights set"
          value={`${data.point.date} (${data.point.reason})`}
          testId="basket-weights-set-date"
        />
        <Stat label="Next reset" value={nextReset(rebalance, data.holdings?.date ?? data.point.date)} />
        <Stat
          label={`Holdings as of`}
          value={data.holdings?.date ?? "—"}
          testId="basket-weights-holdings-date"
        />
      </div>
      {isCap && Object.keys(srcCounts).length > 0 && (
        <div className="text-[10px] font-mono text-muted-foreground mb-2" data-testid="basket-weights-sources">
          Cap source:{" "}
          {Object.entries(srcCounts).map(([s, n], k) => (
            <span key={s} className={SOURCE_LABEL[s]?.cls}>
              {k > 0 && <span className="text-muted-foreground"> · </span>}
              {n} {SOURCE_LABEL[s]?.label ?? s}
            </span>
          ))}
        </div>
      )}

      <ColumnFilterBar cf={cf} shown={filtered.length} total={rows.length} className="mb-1" />
      <div data-scroll-table="" className="overflow-auto max-h-[70vh] border border-border rounded">
        <table className="w-full text-[11px] font-mono" data-testid="basket-weights-table">
          <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card text-muted-foreground">
            <tr>
              <th className="text-left px-2 py-1"><SortHeader label="Ticker" columnKey="ticker" sort={sort} filter={<ColumnFilterButton cf={cf} columnKey="ticker" rows={rows} />} /></th>
              <th className="text-right px-2 py-1"><SortHeader label="Weighted on" columnKey="basis" sort={sort} align="right" hintId="basket-weights-col-basis"
                hint={{ does: "What the weight was set from on the reset date, in the scheme's own units: market cap $, price $, daily volatility (inverse-vol weighting) or 1/N (equal)." }} /></th>
              <th className="text-left px-2 py-1"><SortHeader label="Source" columnKey="source" sort={sort} hintId="basket-weights-col-source"
                hint={{ does: "Where the weighting input came from on the reset date: FMP cap, EV-implied, cap snapshot, avg fallback, computed or fixed.", read: "Amber/red = a fallback was used. Hover a cell for the detail." }} filter={<ColumnFilterButton cf={cf} columnKey="source" rows={rows} />} /></th>
              <th className="text-right px-2 py-1"><SortHeader label="Weight at reset (%)" columnKey="set" sort={sort} align="right" hintId="basket-weights-col-set"
                hint={{ does: "Weight set at the last rebalance (reset)." }} filter={<ColumnFilterButton cf={cf} columnKey="set" rows={rows} />} /></th>
              <th className="text-right px-2 py-1"><SortHeader label="Weight now (%)" columnKey="now" sort={sort} align="right" hintId="basket-weights-col-now"
                hint={{ does: "Current weight, after price drift since the reset." }} filter={<ColumnFilterButton cf={cf} columnKey="now" rows={rows} />} /></th>
              <th className="text-right px-2 py-1"><SortHeader label="Drift since reset (pp)" columnKey="drift" sort={sort} align="right" hintId="basket-weights-col-drift"
                hint={{ does: "Weight now − weight at reset, in percentage points.", read: "Green = grew past its reset weight, red = shrank." }} filter={<ColumnFilterButton cf={cf} columnKey="drift" rows={rows} />} /></th>
              <th className="px-2 py-1 w-[120px]" />
            </tr>
          </thead>
          <tbody>
            {display.length === 0 && (
              <tr><td colSpan={7} className="px-2 py-2 text-muted-foreground">No rows match the column filters.</td></tr>
            )}
            {display.map((r) => {
              const notHeld = r.now == null || r.now === 0;
              const src = r.source ? SOURCE_LABEL[r.source] : null;
              return (
                <tr
                  key={r.ticker}
                  className={`border-t border-border/50 ${notHeld ? "opacity-40" : ""}`}
                  title={notHeld ? "Not held on this date — no prices yet, or dropped after its prices stopped" : undefined}
                  data-testid={`basket-weights-row-${r.ticker}`}
                >
                  <td className="px-2 py-1 text-amber-300 whitespace-nowrap">{r.ticker}<OpenInChartsButton ticker={r.ticker} source="Basket weights" testId={`basket-weights-open-charts-${r.ticker}`} className="ml-1.5" /></td>
                  <td className="px-2 py-1 text-right tabular-nums">{formatBasis(scheme, r.raw, held.length)}</td>
                  <td className={`px-2 py-1 text-[10px] ${src?.cls ?? "text-muted-foreground"}`} title={src?.tip}>
                    {notHeld ? "not held" : src?.label ?? "—"}
                  </td>
                  <td className="px-2 py-1 text-right tabular-nums">{pct(r.set)}</td>
                  <td className="px-2 py-1 text-right tabular-nums text-foreground">{pct(r.now)}</td>
                  <td className={`px-2 py-1 text-right tabular-nums ${r.drift == null ? "" : r.drift > 0.0005 ? "text-emerald-400" : r.drift < -0.0005 ? "text-rose-400" : "text-muted-foreground"}`}>
                    {r.drift == null ? "—" : `${r.drift >= 0 ? "+" : ""}${(r.drift * 100).toFixed(2)}`}
                  </td>
                  <td className="px-2 py-1">
                    <div className="h-1.5 rounded bg-muted overflow-hidden">
                      <div
                        className="h-full bg-primary"
                        style={{ width: `${maxNow > 0 && r.now ? (r.now / maxNow) * 100 : 0}%` }}
                      />
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot className="bg-muted/60 border-t-2 border-border">
            <tr>
              <td className="px-2 py-1 font-medium text-muted-foreground" colSpan={3}>
                {held.length} held of {rows.length}
              </td>
              <td className="px-2 py-1 text-right tabular-nums">{pct(rows.reduce((s, r) => s + (r.set ?? 0), 0))}</td>
              <td className="px-2 py-1 text-right tabular-nums">{pct(rows.reduce((s, r) => s + (r.now ?? 0), 0))}</td>
              <td colSpan={2} />
            </tr>
          </tfoot>
        </table>
      </div>

      <div className="grid grid-cols-3 gap-2 mt-3 text-[11px]" data-testid="basket-weights-concentration">
        <Stat label="Largest" value={pct(maxNow)} />
        <Stat label="Top 5" value={pct(top5)} />
        <Stat label="Effective # names" value={effN ? effN.toFixed(1) : "—"} tip="1 / Σ w² — how many equal-weight names this mix behaves like" />
      </div>

      {changes.length > 0 && (
        <div className="mt-3" data-testid="basket-weights-changes">
          <div className="text-[9px] font-mono uppercase tracking-wider text-muted-foreground mb-1">Membership changes</div>
          <div className="max-h-[120px] overflow-y-auto text-[10px] font-mono space-y-0.5">
            {changes.slice(0, 50).map((c) => (
              <div key={`${c.date}-${c.ticker}-${c.kind}`}>
                <span className="text-muted-foreground">{c.date}</span>{" "}
                <span className="text-amber-300">{c.ticker}</span>{" "}
                <span className={c.kind === "joined" ? "text-emerald-400" : "text-rose-400"}>
                  {c.kind === "joined" ? "joined (first prices) — bought in at its target weight" : "dropped (prices stopped)"}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="mt-2 text-[10px] font-mono text-muted-foreground leading-relaxed">
        "Set" is the weight given at the last reset ({rebalance === "none" ? "the start, or when the member joined" : "start, rebalance or a member joining"}).
        "Now" is the index's actual mix after prices moved since then — the price index uses these. Basket fundamentals
        (P/FFO etc.) average members by the Set weights in force on each date.
      </div>
    </div>
  );
}

function Stat({ label, value, tip, testId }: { label: string; value: string; tip?: string; testId?: string }) {
  return (
    <div className="rounded border border-border bg-muted/40 px-2 py-1" title={tip}>
      <div className="text-[9px] font-mono uppercase tracking-wider text-muted-foreground">{label}</div>
      <div className="font-mono text-foreground truncate" data-testid={testId}>{value}</div>
    </div>
  );
}
