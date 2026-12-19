// Series health (docs/series-availability-plan.md, Phase 4): the server audit
// from GET /api/series-audit — tickers whose data stopped, series that went
// stale per ticker, derived metrics with no source rows, and what became stale
// with the latest upload. The server recomputes it whenever the data changes,
// so this panel is the "after every upload" check.
import { formatMoment } from "@/lib/timeFormat";
import { useTimeView } from "@/lib/timeZone";
import { useExpandedSync } from "@/lib/usePersistedExpanded";
import { useCallback, useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, ChevronDown, ChevronRight, HeartPulse, Loader2, RefreshCw } from "lucide-react";
import { apiRequest } from "@/lib/queryClient";
import { useExcludedTickers, excludeTicker } from "@/lib/excludedTickers";

interface SeriesAudit {
  generatedAt: string;
  lastDate: string;
  tickers: number;
  staleTickers: { ticker: string; lastDate: string }[];
  staleSeries: Record<string, { ticker: string; lastDate: string }[]>;
  derivedMissing: { metric: string; sources: string[] }[];
  /** Series names that look price-based but match no rule in shared/valuationRules.ts
   *  (the price extension would carry them flat). Absent on older servers. */
  heldEv?: { asOf: string; metrics: string[] } | null;
  unclassifiedPriceLike?: { metric: string; tickers: number }[];
  macroCalendar?: { type: string; lastScheduled: string; needsUpdate: boolean }[];
  newSinceLast: {
    staleTickers: string[];
    staleSeries: { ticker: string; metric: string; lastDate: string }[];
  } | null;
  previousGeneratedAt: string | null;
}

/** GET /api/price-extension — the daily price update (server/priceExtension.ts). */
interface PriceUpdate {
  state?: string;
  workbookLastDate?: string;
  extendedThrough?: string;
  extended?: number;
  skipped?: Record<string, string>;
  skippedAsOf?: Record<string, string>;
  sources?: Record<string, "yahoo" | "alert-db" | "yahoo+alert-db" | "store">;
  filled?: Record<string, { from: string; to: string; days: number }>;
  rolled?: Record<string, string>;
  drift?: string[];
  alertDb?: { names: number; error?: string };
}

/** GET /api/source-health — outside (non-workbook) data sources. */
interface SourceHealth {
  checkedAt: string;
  fred: { series: number; ok: number; overdue: { id: string; label: string; lastObs: string | null; ageDays: number | null; freq: string }[] };
  yieldCorr: { endDate: string | null; lastUpdated: string | null; tickers: number; lastBuild: { at: string; ok: boolean; message: string; providers?: { fmp: number; yahoo: number } } | null };
  adv: { nightly: { finishedAt: string | null; withAdv: number; total: number; lastError: string | null }; entries: number; stale: number; newestAsOf: string | null } | null;
  earnings: { cacheAgeHours: number; upcoming: number } | null;
  /** server/finraShortInterest.ts finraSIStatus() (absent on older servers) */
  finraShortInterest?: { latestSettlement: string; names: number; covered: number; lastRun: { at: string; ok: boolean; message: string } | null };
}

/** GET /api/fundamentals/health — uploaded fundamentals vs the companies' reporting (plan P10). */
interface FundHealth {
  checkedAt: string;
  companies: { ticker: string; lastPeriod: string | null; lastPrint: string | null; ageDays: number | null; lastEarnings: string | null; nextEarnings: string | null; behind: boolean; stale: boolean; rowsMissingLatest: string[]; quarters: number; years: number }[];
  behind: string[];
  stale: string[];
}

export default function SeriesHealthPanel({ refreshKey }: { refreshKey?: unknown }) {
  const tv = useTimeView();
  const [open, setOpen] = useState(false);
  useExpandedSync("series-health", open, setOpen);
  const [audit, setAudit] = useState<SeriesAudit | null>(null);
  const [fund, setFund] = useState<FundHealth | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sources, setSources] = useState<SourceHealth | null>(null);
  // Names the nightly price extension hid on its own (delisted on Yahoo + closes
  // stopped), ticker → why (server/priceExtension.ts autoExclude).
  const [autoExcluded, setAutoExcluded] = useState<Record<string, string>>({});
  const [priceUpdate, setPriceUpdate] = useState<PriceUpdate | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const resp = await apiRequest("GET", "/api/series-audit");
      const json = await resp.json();
      if (json?.error) throw new Error(json.error);
      setAudit(json as SeriesAudit);
      try {
        const sh = await (await apiRequest("GET", "/api/source-health")).json();
        if (!sh?.error) setSources(sh as SourceHealth);
      } catch { /* older server — outside-source section just stays hidden */ }
      try {
        const pe = await (await apiRequest("GET", "/api/price-extension")).json();
        setAutoExcluded(pe?.autoExcluded && typeof pe.autoExcluded === "object" ? pe.autoExcluded : {});
        setPriceUpdate(pe && typeof pe === "object" ? (pe as PriceUpdate) : null);
      } catch { /* none */ }
      try {
        const fh = await (await apiRequest("GET", "/api/fundamentals/health")).json();
        setFund(fh && Array.isArray(fh.companies) ? (fh as FundHealth) : null);
      } catch { /* older server */ }
    } catch (e: any) {
      setError(e?.message ?? "Series audit failed");
    } finally {
      setLoading(false);
    }
  }, []);

  // Load on mount and again after each upload (refreshKey changes).
  useEffect(() => { void load(); }, [load, refreshKey]);

  const newStale = audit?.newSinceLast;
  const newCount = (newStale?.staleTickers.length ?? 0) + (newStale?.staleSeries.length ?? 0);
  const staleSeriesRows = audit
    ? Object.entries(audit.staleSeries).sort((a, b) => b[1].length - a[1].length)
    : [];
  const calendarDue = audit?.macroCalendar?.filter((c) => c.needsUpdate) ?? [];
  // Names you've excluded (delisted, merged…) are listed but aren't issues, and
  // a calculated metric with no source row is information (Bloomberg simply
  // doesn't carry it) — so the all-clear can show once the real issues are gone.
  const excluded = useExcludedTickers("workbook");
  const isExcluded = (t: string) => excluded.has(t.toUpperCase());
  const fundIssues = fund ? fund.behind.length + fund.stale.length : 0;
  const unclassified = audit?.unclassifiedPriceLike ?? [];
  // Names the daily price update couldn't reach; one already listed as stopped counts once.
  const stopped = new Set((audit?.staleTickers ?? []).map((t) => t.ticker.toUpperCase()));
  const notUpdated = Object.entries(priceUpdate?.state === "extended" ? priceUpdate.skipped ?? {} : {}).filter(([t]) => !isExcluded(t));
  const issues = (audit ? audit.staleTickers.filter((t) => !isExcluded(t.ticker)).length + calendarDue.length + unclassified.length + notUpdated.filter(([t]) => !stopped.has(t.toUpperCase())).length : 0) + fundIssues;

  return (
    <div className="rounded-md border border-border" data-testid="series-health">
      <button
        className="w-full flex items-center justify-between px-3 py-2 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors"
        onClick={() => setOpen((v) => !v)}
        data-testid="series-health-toggle"
      >
        <div className="flex items-center gap-1.5">
          <HeartPulse className="w-3.5 h-3.5" />
          Series Health
          {(audit as { dataMode?: string } | null)?.dataMode && (
            <span className="font-normal" data-testid="series-health-mode">
              · {(audit as { dataMode?: string }).dataMode === "factset" ? "FactSet" : "Bloomberg"} data
            </span>
          )}
          {loading && <Loader2 className="w-3 h-3 animate-spin" />}
          {audit && newCount > 0 && (
            <span className="ml-1 px-1.5 rounded bg-amber-500/15 text-amber-800 dark:text-amber-400 border border-amber-500/30" data-testid="series-health-new">
              {newCount} new since last upload
            </span>
          )}
          {audit && newCount === 0 && issues === 0 && (
            <CheckCircle2 className="w-3 h-3 text-emerald-400" />
          )}
        </div>
        {open ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
      </button>

      {open && (
        <div className="border-t border-border px-3 pb-3 pt-2 space-y-2 text-xs">
          {error && (
            <div className="flex items-center gap-1.5 text-red-400"><AlertCircle className="w-3 h-3" />{error}</div>
          )}
          {audit && (
            <>
              <div className="flex items-center justify-between text-muted-foreground">
                <span>{audit.tickers} tickers · data through {audit.lastDate}</span>
                <button className="flex items-center gap-1 hover:text-foreground" onClick={() => void load()} title="Re-check">
                  <RefreshCw className="w-3 h-3" /> Re-check
                </button>
              </div>

              {newStale && newCount > 0 && (
                <div className="rounded border border-amber-500/30 bg-amber-500/5 p-2 space-y-1" data-testid="series-health-new-list">
                  <div className="font-medium text-amber-400">New since the previous upload</div>
                  {newStale.staleTickers.length > 0 && (
                    <div>Stopped updating: <span className="font-mono">{newStale.staleTickers.join(", ")}</span></div>
                  )}
                  {newStale.staleSeries.slice(0, 30).map((s) => (
                    <div key={`${s.ticker}|${s.metric}`} className="font-mono text-[11px]">
                      {s.ticker} · {s.metric} <span className="text-muted-foreground">last {s.lastDate}</span>
                    </div>
                  ))}
                  {newStale.staleSeries.length > 30 && (
                    <div className="text-muted-foreground">…and {newStale.staleSeries.length - 30} more</div>
                  )}
                </div>
              )}

              {priceUpdate?.state === "extended" && (() => {
                const src = Object.values(priceUpdate.sources ?? {});
                const count = (k: string) => src.filter((v) => v === k).length;
                const filled = Object.entries(priceUpdate.filled ?? {});
                return (
                  <div data-testid="series-health-price-update">
                    <div className="font-medium">Daily price update</div>
                    <div className="text-muted-foreground">
                      {priceUpdate.extended} names through {priceUpdate.extendedThrough} (workbook ends {priceUpdate.workbookLastDate})
                      {src.length > 0 && <> · bars from the price database (FMP) {count("store")}, Yahoo {count("yahoo")}, Yahoo + alert price database {count("yahoo+alert-db")}, alert price database only {count("alert-db")}</>}
                    </div>
                    {priceUpdate.alertDb?.error && (
                      <div className="text-amber-400" data-testid="series-health-alert-db">Alert price database not read: {priceUpdate.alertDb.error}</div>
                    )}
                    {filled.length > 0 && (
                      <div className="text-[11px]" data-testid="series-health-filled">
                        Workbook closes that stopped early, filled from a price source: {filled.map(([t, f]) => `${t} ${f.from}–${f.to}`).join(", ")}
                      </div>
                    )}
                    {Object.keys(priceUpdate.rolled ?? {}).length > 0 && (
                      <div className="text-[11px]" data-testid="series-health-rolled">
                        Q4 reported since the workbook, so FY1 is the next year (the workbook's FY2 estimate): {Object.entries(priceUpdate.rolled!).map(([t, d]) => `${t} ${d}`).join(", ")}. FY1 and FY2 are the same year there until the next upload.
                      </div>
                    )}
                    {(priceUpdate.drift?.length ?? 0) > 0 && (
                      <div className="text-[11px] text-muted-foreground">Price ratio drifts slowly, scaled on the newest days: {priceUpdate.drift!.join(", ")}</div>
                    )}
                    {notUpdated.length > 0 && (
                      <div data-testid="series-health-skipped">
                        <div className="text-amber-400">Not updated ({notUpdated.length}): prices and multiples stop at the date shown</div>
                        {notUpdated.map(([t, why]) => (
                          <div key={t} className="font-mono text-[11px]">
                            {t} <span className="text-muted-foreground">valuation as of {priceUpdate.skippedAsOf?.[t] ?? priceUpdate.workbookLastDate} · {why}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })()}

              <div>
                <div className="font-medium">Tickers whose data stopped ({audit.staleTickers.length})</div>
                {audit.staleTickers.length === 0 ? (
                  <div className="text-muted-foreground">None — every ticker is current.</div>
                ) : (
                  audit.staleTickers.map((t) => (
                    <div key={t.ticker} className={`font-mono text-[11px] flex items-center gap-2 ${isExcluded(t.ticker) ? "text-muted-foreground" : ""}`} data-testid={`series-health-ticker-${t.ticker}`}>
                      <span>
                        {t.ticker} <span className="text-muted-foreground">ends {t.lastDate}{isExcluded(t.ticker) ? (autoExcluded[t.ticker] ? " · hidden automatically" : " · excluded") : ""}</span>
                        {autoExcluded[t.ticker] && <span className="text-muted-foreground dark:text-muted-foreground/85" title={autoExcluded[t.ticker]}> ({autoExcluded[t.ticker].split(" · ")[0]})</span>}
                      </span>
                      {!isExcluded(t.ticker) && (
                        <button
                          className="px-1.5 rounded border border-border text-[10px] font-sans text-muted-foreground hover:text-foreground hover:bg-accent"
                          onClick={() => excludeTicker("workbook", t.ticker)}
                          title={`Hide ${t.ticker} from every page in this data mode (restorable on the Universe page)`}
                          data-testid={`series-health-exclude-${t.ticker}`}
                        >
                          Exclude
                        </button>
                      )}
                    </div>
                  ))
                )}
              </div>

              <div>
                <div className="font-medium">Calculated metrics without source data ({audit.derivedMissing.length})</div>
                {audit.derivedMissing.length === 0 ? (
                  <div className="text-muted-foreground">None.</div>
                ) : (
                  audit.derivedMissing.map((d) => (
                    <div key={d.metric} className="text-[11px]">
                      <span className="font-mono">{d.metric}</span>{" "}
                      <span className="text-muted-foreground">needs {d.sources.join(" + ")}</span>
                    </div>
                  ))
                )}
              </div>

              {unclassified.length > 0 && (
                <div data-testid="series-health-unclassified">
                  <div className="font-medium text-amber-400">Price-based names with no update rule ({unclassified.length})</div>
                  <div className="text-[11px] text-muted-foreground">
                    The daily price update carries these flat past the workbook date. Add the spelling to shared/valuationRules.ts.
                  </div>
                  {unclassified.map((u) => (
                    <div key={u.metric} className="text-[11px]">
                      <span className="font-mono">{u.metric}</span>{" "}
                      <span className="text-muted-foreground">{u.tickers} name{u.tickers === 1 ? "" : "s"}</span>
                    </div>
                  ))}
                </div>
              )}

              {sources && (
                <div data-testid="series-health-sources">
                  <div className="font-medium">Outside data sources</div>
                  <div className={sources.fred.overdue.length ? "text-amber-400" : "text-muted-foreground"} data-testid="series-health-fred">
                    FRED macro: {sources.fred.ok}/{sources.fred.series} current
                    {sources.fred.overdue.length > 0 && (
                      <> — overdue: {sources.fred.overdue.slice(0, 6).map((o) => `${o.label} (${o.lastObs ?? "no data"})`).join(", ")}{sources.fred.overdue.length > 6 ? ` +${sources.fred.overdue.length - 6}` : ""}</>
                    )}
                  </div>
                  <div className="text-muted-foreground">
                    Yield-curve build: data through {sources.yieldCorr.endDate ?? "—"}
                    {sources.yieldCorr.lastBuild?.providers && (
                      <span className={sources.yieldCorr.lastBuild.providers.yahoo > 0 ? "text-amber-400" : ""}>
                        {" "}· prices FMP {sources.yieldCorr.lastBuild.providers.fmp} / Yahoo fallback {sources.yieldCorr.lastBuild.providers.yahoo}
                      </span>
                    )}
                    {sources.yieldCorr.lastBuild && !sources.yieldCorr.lastBuild.ok && <span className="text-red-400"> · last build failed: {sources.yieldCorr.lastBuild.message}</span>}
                  </div>
                  {sources.adv && (
                    <div className="text-muted-foreground">
                      ADV (Yahoo, nightly): {sources.adv.entries - sources.adv.stale} names current · through {sources.adv.newestAsOf ?? "—"}
                      {" "}· {sources.adv.nightly.finishedAt ? `last run ${formatMoment(sources.adv.nightly.finishedAt, tv)}` : "nightly job hasn't run since the last server restart"}
                      {sources.adv.stale > 0 && <span className="text-amber-400"> · {sources.adv.stale} stopped trading (hidden)</span>}
                      {sources.adv.nightly.lastError && <span className="text-red-400"> · {sources.adv.nightly.lastError}</span>}
                    </div>
                  )}
                  {sources.earnings && (
                    <div className={sources.earnings.cacheAgeHours > 36 ? "text-amber-400" : "text-muted-foreground"}>
                      Earnings calendar (FMP): {sources.earnings.upcoming} upcoming for your names · fetched {sources.earnings.cacheAgeHours}h ago
                    </div>
                  )}
                  {sources.finraShortInterest && (() => {
                    const f = sources.finraShortInterest;
                    // a settlement older than ~35 days means FINRA reports stopped arriving
                    const stale = !f.latestSettlement || Date.now() - Date.parse(f.latestSettlement) > 35 * 864e5;
                    return (
                      <div className={f.lastRun && !f.lastRun.ok ? "text-red-400" : stale ? "text-amber-400" : "text-muted-foreground"} data-testid="sh-finra-si">
                        Short interest (FINRA): {f.covered} of {f.names} names · latest settlement {f.latestSettlement || "—"}
                        {f.lastRun ? ` · last run ${formatMoment(f.lastRun.at, tv)}` : " · not fetched yet"}
                        {f.lastRun && !f.lastRun.ok && ` · ${f.lastRun.message}`}
                      </div>
                    );
                  })()}
                </div>
              )}

              {fund && fund.companies.length > 0 && (
                <div data-testid="series-health-fund" data-behind={fund.behind.length} data-stale={fund.stale.length}>
                  <div className="font-medium">Uploaded fundamentals ({fund.companies.length} compan{fund.companies.length === 1 ? "y" : "ies"})</div>
                  <div className={fund.behind.length ? "text-amber-400" : "text-muted-foreground"} data-testid="series-health-fund-behind">
                    {fund.behind.length === 0
                      ? "Every sheet carries the latest quarter the company has reported (FMP earnings dates)."
                      : <>Behind the company's reporting: {fund.behind.map((t) => { const c = fund.companies.find((x) => x.ticker === t)!; return `${t} (sheet ends ${c.lastPeriod}${c.lastPrint ? `, printed ${c.lastPrint}` : ""}; reported again ${c.lastEarnings})`; }).join(" · ")} — upload the new quarter.</>}
                  </div>
                  {fund.stale.length > 0 && (
                    <div className="text-amber-400" data-testid="series-health-fund-stale">
                      Last period more than two quarters old: {fund.stale.map((t) => { const c = fund.companies.find((x) => x.ticker === t)!; return `${t} (${c.lastPeriod})`; }).join(", ")}
                    </div>
                  )}
                  {fund.companies.some((c) => c.rowsMissingLatest.length > 0) && (
                    <details>
                      <summary className="cursor-pointer text-muted-foreground">Rows blank in the latest quarter ({fund.companies.filter((c) => c.rowsMissingLatest.length).length} compan{fund.companies.filter((c) => c.rowsMissingLatest.length).length === 1 ? "y" : "ies"})</summary>
                      <div className="mt-1 space-y-0.5">
                        {fund.companies.filter((c) => c.rowsMissingLatest.length).map((c) => (
                          <div key={c.ticker} className="text-[11px]" data-testid={`series-health-fund-missing-${c.ticker}`}>
                            <span className="font-mono">{c.ticker}</span> <span className="text-muted-foreground">{c.lastPeriod}: {c.rowsMissingLatest.join(", ")}</span>
                          </div>
                        ))}
                      </div>
                    </details>
                  )}
                  <div className="text-muted-foreground text-[11px]">
                    {fund.companies.map((c) => `${c.ticker} ${c.lastPeriod ?? "—"}${c.nextEarnings ? ` · next print ${c.nextEarnings}` : ""}`).join(" · ")}
                  </div>
                </div>
              )}

              {audit.macroCalendar && (
                <div data-testid="series-health-calendar">
                  <div className="font-medium">Macro event calendar</div>
                  <div className={calendarDue.length ? "text-amber-400" : "text-muted-foreground"}>
                    {audit.macroCalendar.map((c) => `${c.type} through ${c.lastScheduled}`).join(" · ")}
                    {calendarDue.length > 0 && " — schedule running out: extend scripts/generate-macro-events.py"}
                  </div>
                </div>
              )}

              {audit.heldEv && (
                <div data-testid="series-health-held-ev">
                  <div className="font-medium">EV multiples held at the workbook value</div>
                  <div className="text-muted-foreground">
                    {audit.heldEv.metrics.join(", ")} as of {audit.heldEv.asOf}: the workbook has no share count to move them with the price.
                  </div>
                </div>
              )}

              <details>
                <summary className="cursor-pointer font-medium">
                  Stale series by metric ({staleSeriesRows.length} metrics) — hidden from pickers
                </summary>
                <div className="mt-1 max-h-48 overflow-y-auto space-y-0.5">
                  {staleSeriesRows.map(([m, list]) => (
                    <div key={m} className="text-[11px]" title={list.map((x) => `${x.ticker} ${x.lastDate}`).join(", ")}>
                      <span className="font-mono">{m}</span>{" "}
                      <span className="text-muted-foreground">
                        {list.length} ticker{list.length === 1 ? "" : "s"} — e.g. {list.slice(0, 3).map((x) => `${x.ticker} ${x.lastDate}`).join(", ")}
                      </span>
                    </div>
                  ))}
                </div>
              </details>
            </>
          )}
        </div>
      )}
    </div>
  );
}
