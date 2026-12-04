// Alerts inbox (docs/screen-alerts-plan.md): the nightly runs' NEW hits by
// day, plus every alert's settings (on/off, mode, cooldown), last-run status
// and Run now. Clicking a hit opens its screen with the alert's settings.
import { usePersistedExpanded } from "@/lib/usePersistedExpanded";
import { CreateAlertButton } from "@/stock-alerts/viz/create-alert";
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { useLocation } from "wouter";
import { Bell, BarChart3, CheckCheck, History, Loader2, Pencil, Play, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Hinted } from "@/components/Hinted";
import {
  listAlerts, listHits, listRuns, markRead, runAlertsNow, updateAlert, deleteAlert, stashAlertApply, ALERTS_CHANGED_EVENT,
  type AlertWithUnread, type AlertInboxHit, type AlertRunState,
} from "@/lib/alerts";
import { openRatioInChartsWindow } from "@/lib/chartIndicatorHandoff";
import { foreignModeLabel } from "@/lib/dataMode";

const SCREEN_LABEL: Record<string, string> = {
  "ma-slope": "MA Slope",
  "wall-scan": "Wall scan",
  "pattern-screener": "Pattern Screener",
  "levels-breakouts": "Levels breakouts",
  "attribution-screener": "Attribution Screener",
  "optimizer-signal": "Optimizer signal",
  "ma-cross-signal": "MA Crossover",
  "rsi-regime-signal": "RSI Regime",
  "oscillators-signal": "Oscillators",
  "slow-stoch-signal": "Slow Stoch",
  "harsi-signal": "HARSI",
  "tva-signal": "TVA",
  "roc-signal": "ROC",
  "momentum-signal": "Momentum",
  "combo-signal": "Combo",
  "zscore-signal": "Z-Score",
  "dual-ma-signal": "Dual MA",
  "macro-sensitivity": "Macro Sensitivity",
  "macro-regime-flip": "Macro regime flip",
  "fib-levels": "Fibonacci",
  "trend-template": "Trend Template",
  "pair-rank": "Pair Rank",
  "corr-dislocation": "Correlation dislocations",
  "seasonal-upcoming": "Seasonality windows",
  "mtf-setups": "MTF Setups",
  "stock-screener": "Stock Screener",
  "signal-scanner": "Signal Scanner",
  "analogs": "Analogs",
  "earnings-reaction": "Earnings Reaction",
  "pair-screener": "Pair Screener",
  "gap-fill": "Gap Fill",
  "short-interest": "Short Interest",
  "ratings": "Ratings",
  "pd-screener": "P/D Screener",
  "setups-screener": "Setups Screener",
  "universal-screener": "Universal Screener",
  "fundamentals-print": "Fundamental prints",
  "range-bands": "Range Optimizer",
  "harsi-deciles": "HARSI MTF Deciles",
  "auto-trendline": "Fractal Trendline BT",
  "ranking": "Ranking",
  "heatmap-conviction": "Heatmap conviction",
  "val-rerate": "Re-Rate + Residence",
};
const dayOf = (iso: string) => new Date(iso).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric" });

function openChart(subject: string) {
  const i = subject.indexOf("/");
  if (i > 0 && i < subject.length - 1) { openRatioInChartsWindow(subject.slice(0, i), subject.slice(i + 1), "close", "Alerts"); return; }
  window.open(`${window.location.origin}${window.location.pathname}?ticker=${encodeURIComponent(subject)}#/`, "reit-viz-charts");
}

export default function Alerts() {
  const [, setLocation] = useLocation();
  const [alerts, setAlerts] = useState<AlertWithUnread[]>([]);
  const [run, setRun] = useState<AlertRunState | null>(null);
  const [hits, setHits] = useState<AlertInboxHit[]>([]);
  const [filter, setFilter] = useState<{ alertId: number | null; unread: boolean }>({ alertId: null, unread: false });
  // Client-side narrowing of the loaded hits.
  const [screenSel, setScreenSel] = useState<string>("all");
  const [dirSel, setDirSel] = useState<"all" | "long" | "short">("all");
  const [q, setQ] = useState("");
  // The ticker box is typed into: query the server once typing pauses.
  const [qDebounced, setQDebounced] = useState("");
  useEffect(() => { const t = setTimeout(() => setQDebounced(q), 300); return () => clearTimeout(t); }, [q]);
  const [total, setTotal] = useState(0);
  const narrowed = screenSel !== "all" || dirSel !== "all" || !!qDebounced.trim();
  const hitFilter = useMemo(() => ({
    alertId: filter.alertId ?? undefined, unread: filter.unread,
    screenId: screenSel !== "all" ? screenSel : undefined,
    dir: dirSel !== "all" ? dirSel : undefined,
    q: qDebounced.trim() || undefined,
  }), [filter, screenSel, dirSel, qDebounced]);
  const [expanded, setExpanded] = usePersistedExpanded<Set<string>>("alerts", new Set<string>());
  const GROUP_CAP = 25;
  const [renaming, setRenaming] = useState<number | null>(null);
  const [historyFor, setHistoryFor] = useState<number | null>(null);
  const [runs, setRuns] = useState<Awaited<ReturnType<typeof listRuns>>["runs"]>([]);
  useEffect(() => {
    if (historyFor == null) return;
    let live = true;
    setRuns([]);
    listRuns(historyFor).then((r) => { if (live) setRuns(r.runs); }).catch(() => {});
    return () => { live = false; };
  }, [historyFor, run?.lastFinishedAt]);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  const load = useCallback(async () => {
    try {
      const [a, h] = await Promise.all([listAlerts(), listHits(hitFilter)]);
      setTotal(h.total ?? h.hits.length);
      setAlerts(a.alerts); setRun(a.run); setHits(h.hits); setError(null);
    } catch (e: any) { setError(e?.message ?? String(e)); }
    finally { setLoaded(true); }
  }, [hitFilter]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const on = () => void load();
    window.addEventListener(ALERTS_CHANGED_EVENT, on);
    return () => window.removeEventListener(ALERTS_CHANGED_EVENT, on);
  }, [load]);
  // While a run is going, poll until it finishes.
  useEffect(() => {
    if (!run?.running) return;
    const t = setInterval(() => void load(), 3000);
    return () => clearInterval(t);
  }, [run?.running, load]);

  const byId = useMemo(() => new Map(alerts.map((a) => [a.id, a])), [alerts]);
  const screensPresent = useMemo(() => [...new Set(alerts.map((a) => a.screenId))].sort((a, b) => (SCREEN_LABEL[a] ?? a).localeCompare(SCREEN_LABEL[b] ?? b)), [alerts]);
  const shownHits = hits; // filtered server-side (hitFilter)
  const groups = useMemo(() => {
    const out: { day: string; alerts: { alertId: number; name: string; hits: AlertInboxHit[] }[] }[] = [];
    for (const h of shownHits) {
      const day = dayOf(h.runAt);
      let g = out.find((x) => x.day === day);
      if (!g) out.push((g = { day, alerts: [] }));
      let ag = g.alerts.find((x) => x.alertId === h.alertId);
      if (!ag) g.alerts.push((ag = { alertId: h.alertId, name: h.alertName, hits: [] }));
      ag.hits.push(h);
    }
    return out;
  }, [shownHits]);
  const unreadTotal = alerts.reduce((s, a) => s + a.unread, 0);

  const openHit = async (h: AlertInboxHit) => {
    const a = byId.get(h.alertId);
    if (!h.readAt) await markRead({ ids: [h.id] }).catch(() => {});
    stashAlertApply(a?.presetKey, a?.config, h.subject, a?.spec);
    setLocation(h.route);
  };
  const runNow = async (ids?: number[]) => {
    try { const r = await runAlertsNow(ids); setRun(r.run); if (r.message) setError(r.message); } catch (e: any) { setError(e?.message ?? String(e)); }
  };

  return (
    <div className="h-full overflow-y-auto p-4 space-y-4" data-testid="alerts-root">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-sm font-semibold flex items-center gap-1.5"><Bell className="w-4 h-4 text-primary" /> Screen Alerts</h1>
        <span className="text-[11px] text-muted-foreground">
          Saved screens run every night after the close; new hits land here. Add one with <b>Alert me</b> on a screen.
        </span>
        <span className="flex-1" />
        {run?.running ? (
          <span className="flex items-center gap-1 text-[11px] text-muted-foreground" data-testid="alerts-running"><Loader2 className="w-3 h-3 animate-spin" /> running {run.done}/{run.total}…</span>
        ) : run?.lastSummary ? (
          <span className="text-[11px] text-muted-foreground" data-testid="alerts-last-run" title={run.lastFinishedAt ?? ""}>last run: {run.lastSummary}</span>
        ) : null}
        {!run?.running && run?.nextScheduledAt && (
          <span className="text-[11px] text-muted-foreground" data-testid="alerts-next-run" title={run.nextScheduledAt}>
            next nightly run: {new Date(run.nextScheduledAt).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" })}
          </span>
        )}
        <Button size="sm" variant="outline" className="h-7 text-xs gap-1" disabled={!!run?.running || !alerts.some((a) => a.enabled)} onClick={() => void runNow()} data-testid="alerts-run-all">
          <Play className="w-3 h-3" /> Run all now
        </Button>
        <Button size="sm" variant="ghost" className="h-7 text-xs gap-1" disabled={!unreadTotal} onClick={() => void markRead({ all: true })} data-testid="alerts-read-all">
          <CheckCheck className="w-3 h-3" /> Mark all read
        </Button>
      </div>
      {error && <div className="text-xs text-destructive" data-testid="alerts-error">{error}</div>}

      <section className="rounded border border-border/60" data-testid="alerts-list">
        <div className="px-3 py-1.5 text-[10px] uppercase tracking-wide text-muted-foreground border-b border-border/60">Your alerts ({alerts.length})</div>
        {loaded && alerts.length === 0 && <div className="px-3 py-3 text-xs text-muted-foreground">No alerts yet. Open a screen (e.g. MA Slope), set it up, and press <b>Alert me</b>.</div>}
        {alerts.map((a) => (
          <Fragment key={a.id}>
          <div className="flex flex-wrap items-center gap-2 px-3 py-1.5 text-[11px] border-b border-border/30 last:border-0" data-testid={`alert-row-${a.id}`}>
            <input type="checkbox" checked={a.enabled} onChange={(e) => void updateAlert(a.id, { enabled: e.target.checked })} title="Run nightly" data-testid={`alert-enabled-${a.id}`} />
            {renaming === a.id ? (
              <input autoFocus onFocus={(e) => e.target.select()} className="h-6 w-56 px-1 bg-background border border-primary/50 rounded" defaultValue={a.name} data-testid={`alert-name-input-${a.id}`}
                onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); if (e.key === "Escape") setRenaming(null); }}
                onBlur={(e) => { const v = e.target.value.trim(); setRenaming(null); if (v && v !== a.name) void updateAlert(a.id, { name: v }); }} />
            ) : (
              <button className={`font-medium hover:underline ${a.enabled ? "" : "text-muted-foreground line-through"}`} onClick={() => setFilter((f) => ({ ...f, alertId: f.alertId === a.id ? null : a.id }))} title="Show only this alert's hits">{a.name}</button>
            )}
            {foreignModeLabel(a.dataMode) && (
              <span className="px-1 rounded border border-amber-500/40 text-amber-300 text-[9px]" title={`Screens ${foreignModeLabel(a.dataMode)} data — runs only while the app is in ${foreignModeLabel(a.dataMode)} mode`} data-testid={`alert-mode-chip-${a.id}`}>
                {foreignModeLabel(a.dataMode)} only
              </span>
            )}
            <button className="text-muted-foreground hover:text-foreground" onClick={() => setRenaming(a.id)} title="Rename" data-testid={`alert-rename-${a.id}`}><Pencil className="w-3 h-3" /></button>
            <span className="text-muted-foreground">{SCREEN_LABEL[a.screenId] ?? a.screenId}</span>
            {a.unread > 0 && <span className="px-1.5 rounded bg-primary/15 text-primary font-mono" data-testid={`alert-unread-${a.id}`}>{a.unread} new</span>}
            <span className="flex-1" />
            <span className={`truncate max-w-[22rem] ${a.lastStatus?.startsWith("error") ? "text-destructive" : "text-muted-foreground"}`} title={a.lastRunAt ?? ""} data-testid={`alert-status-${a.id}`}>
              {a.lastRunAt ? `${new Date(a.lastRunAt).toLocaleString()} · ${a.lastStatus}` : "not run yet"}
            </span>
            <select className="h-6 px-1 bg-background border border-border rounded" value={a.mode} onChange={(e) => void updateAlert(a.id, { mode: e.target.value as "new" | "every" })} data-testid={`alert-mode-${a.id}`}>
              <option value="new">only new</option>
              <option value="every">every hit</option>
            </select>
            <label className="flex items-center gap-1 text-muted-foreground" title="A hit seen within this many days isn't reported again (only-new mode)">
              cooldown
              <input type="number" min={0} max={60} className="h-6 w-12 px-1 bg-background border border-border rounded" defaultValue={a.cooldownDays}
                onBlur={(e) => { const n = parseInt(e.target.value, 10); if (Number.isFinite(n) && n !== a.cooldownDays) void updateAlert(a.id, { cooldownDays: n }); }} />d
            </label>
            <button className={historyFor === a.id ? "text-foreground" : "text-muted-foreground hover:text-foreground"} onClick={() => setHistoryFor((h) => (h === a.id ? null : a.id))} title="Run history" data-testid={`alert-history-${a.id}`}><History className="w-3 h-3" /></button>
            <button className="text-muted-foreground hover:text-foreground" onClick={() => { stashAlertApply(a.presetKey, a.config, undefined, a.spec); setLocation(a.route); }} title="Open the screen with these settings" data-testid={`alert-open-${a.id}`}>open</button>
            <button className="text-muted-foreground hover:text-foreground disabled:opacity-40" disabled={!!run?.running} onClick={() => void runNow([a.id])} title="Run this alert now" data-testid={`alert-run-${a.id}`}><Play className="w-3 h-3" /></button>
            <button className="text-muted-foreground hover:text-destructive" onClick={() => { if (window.confirm(`Delete alert "${a.name}" and its history?`)) void deleteAlert(a.id); }} title="Delete" data-testid={`alert-delete-${a.id}`}><Trash2 className="w-3 h-3" /></button>
          </div>
          {historyFor === a.id && (
            <div className="px-6 py-1.5 border-b border-border/30 bg-muted/20 text-[10px] font-mono" data-testid={`alert-history-panel-${a.id}`}>
              {runs.length === 0 ? <span className="text-muted-foreground">No runs yet.</span> : (
                <table className="w-full max-w-2xl">
                  <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card"><tr className="text-muted-foreground text-left">
                    <th className="font-normal pr-3"><Hinted id="alert-run-col-ran" hint="When the alert ran (your local time)." span><span>Ran</span></Hinted></th>
                    <th className="font-normal pr-3"><Hinted id="alert-run-col-data" hint="Last date of data the run screened." span><span>Data to</span></Hinted></th>
                    <th className="font-normal pr-3 text-right"><Hinted id="alert-run-col-hits" hint="Names that passed the screen on this run." span><span>Hits</span></Hinted></th>
                    <th className="font-normal pr-3 text-right"><Hinted id="alert-run-col-new" hint={{ does: "Hits posted to the inbox: names not seen within the cooldown window (only-new mode).", read: "Every-hit mode posts all hits. The first run of an only-new alert is a silent baseline and posts 0." }} span><span>New hits</span></Hinted></th>
                    <th className="font-normal pr-3 text-right"><Hinted id="alert-run-col-time" hint="Seconds the run took." span><span>Run time</span></Hinted></th>
                    <th className="font-normal"><Hinted id="alert-run-col-result" hint="ok, or the error the run stopped on." span><span>Result</span></Hinted></th>
                  </tr></thead>
                  <tbody>
                    {runs.slice(0, 15).map((r) => (
                      <tr key={r.id} data-testid="alert-history-row">
                        <td className="pr-3">{new Date(r.ran_at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</td>
                        <td className="pr-3">{r.data_date ?? "–"}</td>
                        <td className="pr-3 text-right">{r.error ? "–" : r.hit_count}</td>
                        <td className="pr-3 text-right">{r.error ? "–" : r.new_count}</td>
                        <td className="pr-3 text-right">{r.ms != null ? `${(r.ms / 1000).toFixed(1)}s` : "–"}</td>
                        <td className={r.error ? "text-destructive truncate max-w-[24rem]" : "text-muted-foreground"} title={r.error ?? ""}>{r.error ?? "ok"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}
          </Fragment>
        ))}
      </section>

      <section className="space-y-3" data-testid="alerts-hits">
        <div className="flex items-center gap-3 text-[11px]">
          <span className="font-medium text-xs">New hits</span>
          {filter.alertId != null && (
            <button className="px-1.5 rounded border border-border text-muted-foreground hover:text-foreground" onClick={() => setFilter((f) => ({ ...f, alertId: null }))}>
              {byId.get(filter.alertId)?.name ?? "alert"} ×
            </button>
          )}
          <label className="flex items-center gap-1 text-muted-foreground"><input type="checkbox" checked={filter.unread} onChange={(e) => setFilter((f) => ({ ...f, unread: e.target.checked }))} data-testid="alerts-unread-only" /> unread only</label>
          <select className="h-6 px-1 bg-background border border-border rounded" value={screenSel} onChange={(e) => setScreenSel(e.target.value)} data-testid="alerts-filter-screen" title="Only hits from one kind of screen">
            <option value="all">all screens</option>
            {screensPresent.map((sid) => <option key={sid} value={sid}>{SCREEN_LABEL[sid] ?? sid}</option>)}
          </select>
          <select className="h-6 px-1 bg-background border border-border rounded" value={dirSel} onChange={(e) => setDirSel(e.target.value as any)} data-testid="alerts-filter-dir">
            <option value="all">long + short</option>
            <option value="long">long / bullish</option>
            <option value="short">short / bearish</option>
          </select>
          <input className="h-6 w-28 px-1.5 bg-background border border-border rounded font-mono" placeholder="ticker…" value={q} onChange={(e) => setQ(e.target.value)} data-testid="alerts-filter-q" />
          {total > hits.length && <span className="text-muted-foreground" data-testid="alerts-shown-count">showing {hits.length} of {total.toLocaleString()}</span>}
          {narrowed && total > 0 && (
            <button className="px-1.5 rounded border border-border text-muted-foreground hover:text-foreground" data-testid="alerts-read-shown"
              onClick={() => void markRead({ filter: hitFilter })} title="Mark every hit matching these filters as read (not just the ones listed)">
              mark these read
            </button>
          )}
          <span className="text-muted-foreground">kept 90 days</span>
        </div>
        {loaded && hits.length === 0 && <div className="text-xs text-muted-foreground">Nothing yet{filter.unread ? " unread" : ""}.</div>}
        {groups.map((g) => (
          <div key={g.day} className="space-y-1.5">
            <div className="text-[10px] uppercase tracking-wide text-muted-foreground">{g.day}</div>
            {g.alerts.map((ag) => (
              <div key={ag.alertId} className="rounded border border-border/60">
                <div className="px-3 py-1 text-[11px] font-medium border-b border-border/40 flex items-center gap-2">
                  {ag.name}<span className="text-muted-foreground font-normal">{ag.hits.length} new</span>
                </div>
                {(expanded.has(`${g.day}|${ag.alertId}`) ? ag.hits : ag.hits.slice(0, GROUP_CAP)).map((h) => (
                  <div key={h.id} className={`flex items-center gap-2 px-3 py-1 text-[11px] hover:bg-accent/40 cursor-pointer ${h.readAt ? "text-muted-foreground" : ""}`} onClick={() => void openHit(h)} data-testid={`alert-hit-${h.id}`} title="Open the screen with this alert's settings">
                    <span className={`w-1.5 h-1.5 rounded-full ${h.readAt ? "bg-transparent" : "bg-primary"}`} />
                    <span className={`font-mono w-24 truncate ${h.readAt ? "" : "font-semibold text-foreground"}`}>{h.subject}</span>
                    <span className={h.direction === 1 ? "text-emerald-400" : h.direction === -1 ? "text-rose-400" : ""}>{h.label}</span>
                    {h.date && <span className="text-muted-foreground font-mono">{h.date}</span>}
                    <span className="text-muted-foreground truncate flex-1">{h.detail}</span>
                    <button className="text-muted-foreground hover:text-foreground" onClick={(e) => { e.stopPropagation(); openChart(h.subject); }} title="Open the chart"><BarChart3 className="w-3 h-3" /></button>
                    <CreateAlertButton prefill={{ symbol: h.subject, from: `Screen Alerts: ${ag.name}` }} iconClassName="w-3 h-3" className="hover:text-foreground" testId={`alert-hit-create-alert-${h.id}`} />
                  </div>
                ))}
                {ag.hits.length > GROUP_CAP && !expanded.has(`${g.day}|${ag.alertId}`) && (
                  <button className="w-full px-3 py-1 text-[10px] text-muted-foreground hover:text-foreground text-left" data-testid={`alerts-show-all-${ag.alertId}`}
                    onClick={() => setExpanded((prev) => new Set(prev).add(`${g.day}|${ag.alertId}`))}>
                    show all {ag.hits.length} …
                  </button>
                )}
              </div>
            ))}
          </div>
        ))}
      </section>
    </div>
  );
}
