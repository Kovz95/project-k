// Price sources (docs/indicator-gaps-plan.md §3.3, step 2): Charts' daily bars against the alert price
// database's, for every name both hold, from GET /api/price-sources (server/priceCompare, refreshed
// nightly). A chart and an alert read the same name's bars from different places; this shows where
// they disagree, by how much, and which days one side lacks. Click a name for its days.
import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertCircle, CheckCircle2, ChevronDown, ChevronRight, GitCompareArrows, Loader2, Play, RefreshCw } from "lucide-react";
import { apiRequest } from "@/lib/queryClient";
import { formatCalendarDay, formatMoment } from "@/lib/timeFormat";
import { useTimeView } from "@/lib/timeZone";
import { useExpandedSync } from "@/lib/usePersistedExpanded";

type Flag =
  | { kind: "units"; ratio: number }
  | { kind: "scale"; ratio: number }
  | { kind: "step"; date: string; before: number; after: number; split?: string }
  | { kind: "stops"; side: "charts" | "alert"; last: string };

interface Row {
  ticker: string;
  symbol: string;
  /** "yahoo" in a report from before one price source step 8 part 3b: the store's since. */
  charts: "workbook" | "store" | "yahoo";
  chartsFirst: string;
  chartsLast: string;
  alertFirst: string;
  alertLast: string;
  from: string;
  to: string;
  shared: number;
  over01: number;
  over1: number;
  worst?: { date: string; charts: number; alert: number; pct: number };
  latest?: { date: string; pct: number };
  ratio: number;
  alertOnly: number;
  offAxis: number;
  chartsOnly: number;
  chartsOnlyRepeat: number;
  hl: { checked: number; over1: number };
  tail?: { after: string; shared: number; over1: number };
  flags: Flag[];
}

interface Report {
  ranAt: string;
  tookMs: number;
  alertFrom: string;
  workbookLast?: string;
  counts: { names: number; workbook: number; store?: number; yahoo?: number; agree: number; over1: number; flagged: number; alertOnly: number; noOverlap: number; flags: Record<Flag["kind"], number> };
  noCharts: string[];
  noAlert: { ticker: string; symbol: string }[];
  rows: Row[];
  lastError?: { at: string; message: string };
}

interface Answer {
  mode: string;
  running: { done: number; total: number; startedAt: string } | null;
  scheduled: boolean;
  report: Report | null;
}

interface Detail {
  row: Row;
  error?: string;
  days?: { list: { date: string; charts: number; alert: number; pct: number }[]; more: number };
  alertOnly?: { list: string[]; more: number };
  offAxis?: { list: string[]; more: number };
  chartsOnly?: { list: string[]; more: number };
}

type View = "issues" | "flags" | "over1" | "missing";
const VIEWS: { id: View; label: string; keep: (r: Row) => boolean }[] = [
  { id: "issues", label: "Every issue", keep: () => true },
  { id: "flags", label: "Flagged", keep: (r) => r.flags.length > 0 },
  { id: "over1", label: "A day over 1%", keep: (r) => r.over1 > 0 },
  { id: "missing", label: "Days missing on Charts", keep: (r) => r.alertOnly > 0 },
];
const PAGE = 100;

const signed = (p: number) => `${p > 0 ? "+" : ""}${p.toFixed(Math.abs(p) < 1 ? 2 : 1)}%`;
const price = (x: number) => (x >= 100 ? x.toFixed(2) : x.toPrecision(4));
const day = (d: string) => (d ? formatCalendarDay(d) : "—");
const days = (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "day" : "days"}`;

export function flagText(f: Flag): string {
  switch (f.kind) {
    case "units": return `×${f.ratio >= 1 ? Math.round(f.ratio) : `1/${Math.round(1 / f.ratio)}`}: pence and pounds, or cents?`;
    case "scale": return `Charts ÷ alerts ≈ ${f.ratio.toFixed(2)} every day: another listing or currency?`;
    case "step": return `From ${day(f.date)} Charts ÷ alerts goes ${f.before.toFixed(2)} → ${f.after.toFixed(2)}${f.split ? ` (a ${f.split} split one side never adjusted?)` : ""}`;
    case "stops": return f.side === "charts" ? `Charts' bars stop on ${day(f.last)}` : `The alert database's bars stop on ${day(f.last)}`;
  }
}

export default function PriceSourcesPanel() {
  const tv = useTimeView();
  const [open, setOpen] = useState(false);
  useExpandedSync("price-sources", open, setOpen);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<View>("issues");
  const [source, setSource] = useState<"all" | "workbook" | "store">("all");
  const [search, setSearch] = useState("");
  const [shown, setShown] = useState(PAGE);
  const [picked, setPicked] = useState<string | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const json = await (await apiRequest("GET", "/api/price-sources")).json();
      if (json?.error) throw new Error(json.error);
      setAnswer(json as Answer);
    } catch (e: any) {
      setError(e?.message ?? "Couldn't read the report");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { if (open && !answer) void load(); }, [open, answer, load]);
  // While a run goes, follow it.
  useEffect(() => {
    if (!answer?.running) return;
    const t = setTimeout(() => void load(), 4000);
    return () => clearTimeout(t);
  }, [answer, load]);

  const runNow = async () => {
    try {
      await apiRequest("POST", "/api/price-sources/run");
    } catch (e: any) {
      setError(e?.message ?? "Couldn't start a run");
    }
    void load();
  };

  const pick = async (ticker: string) => {
    if (picked === ticker) { setPicked(null); return; }
    setPicked(ticker);
    setDetail(null);
    setDetailError(null);
    try {
      const json = await (await apiRequest("GET", `/api/price-sources/name/${encodeURIComponent(ticker)}`)).json();
      if (json?.error && !json.row) throw new Error(json.error);
      setDetail(json as Detail);
    } catch (e: any) {
      setDetailError(e?.message ?? "Couldn't read it");
    }
  };

  const report = answer?.report ?? null;
  const rows = useMemo(() => {
    if (!report) return [];
    const keep = VIEWS.find((v) => v.id === view)!.keep;
    const q = search.trim().toUpperCase();
    return report.rows.filter((r) => keep(r) && (source === "all" || (r.charts === "workbook" ? "workbook" : "store") === source) && (!q || r.ticker.includes(q) || r.symbol.includes(q)));
  }, [report, view, source, search]);
  useEffect(() => setShown(PAGE), [view, source, search]);

  const c = report?.counts;
  const issues = c ? c.names - c.agree : 0;

  return (
    <div className="rounded-md border border-border" data-testid="price-sources">
      <button
        className="w-full flex items-center justify-between px-3 py-2 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors"
        onClick={() => setOpen((v) => !v)}
        data-testid="price-sources-toggle"
      >
        <div className="flex items-center gap-1.5">
          <GitCompareArrows className="w-3.5 h-3.5" />
          Price sources: Charts against the alert database
          {loading && <Loader2 className="w-3 h-3 animate-spin" />}
          {c && issues === 0 && <CheckCircle2 className="w-3 h-3 text-emerald-400" />}
          {c && issues > 0 && (
            <span className="ml-1 px-1.5 rounded bg-amber-500/15 text-amber-800 dark:text-amber-400 border border-amber-500/30">
              {issues.toLocaleString("en-US")} of {c.names.toLocaleString("en-US")} names differ
            </span>
          )}
        </div>
        {open ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
      </button>

      {open && (
        <div className="border-t border-border px-3 pb-3 pt-2 space-y-2 text-xs" data-testid="price-sources-body">
          {error && <div className="flex items-center gap-1.5 text-red-400"><AlertCircle className="w-3 h-3" />{error}</div>}
          <div className="flex items-center justify-between gap-2 text-muted-foreground">
            <span data-testid="price-sources-ran">
              {report
                ? <>Compared {formatMoment(report.ranAt, tv)} in {Math.round(report.tookMs / 1000)} s · the alert database from {day(report.alertFrom)}{report.workbookLast && <> · the workbook ends {day(report.workbookLast)}</>}</>
                : answer && !answer.running ? <>No report yet{answer.scheduled ? ": it runs every night" : ""}.</> : null}
              {answer?.running && <> · <span className="text-foreground">comparing {answer.running.done.toLocaleString("en-US")} / {answer.running.total.toLocaleString("en-US")}…</span></>}
            </span>
            <span className="flex items-center gap-3">
              <button className="flex items-center gap-1 hover:text-foreground disabled:opacity-50" onClick={() => void runNow()} disabled={!!answer?.running} data-testid="price-sources-run" title="Compare every name again now (a few minutes)">
                <Play className="w-3 h-3" /> Run now
              </button>
              <button className="flex items-center gap-1 hover:text-foreground" onClick={() => void load()} title="Read the report again">
                <RefreshCw className="w-3 h-3" /> Reload
              </button>
            </span>
          </div>
          {report?.lastError && (
            <div className="flex items-center gap-1.5 text-red-400"><AlertCircle className="w-3 h-3" />The last run, {formatMoment(report.lastError.at, tv)}, failed: {report.lastError.message}. These are the run before.</div>
          )}

          {c && (
            <div className="space-y-1" data-testid="price-sources-counts">
              <div>
                <span className="font-medium">{c.names.toLocaleString("en-US")} names</span> both hold ({c.workbook} workbook, {(c.store ?? c.yahoo ?? 0).toLocaleString("en-US")} from the copy of the store on Charts):{" "}
                {c.agree.toLocaleString("en-US")} agree to 1% on every shared day · {c.over1.toLocaleString("en-US")} have a day over 1% · {c.flagged.toLocaleString("en-US")} flagged · {c.alertOnly.toLocaleString("en-US")} missing days on Charts
                {c.noOverlap > 0 && <> · {c.noOverlap} share no day</>}
              </div>
              <div className="text-muted-foreground">
                Flags: units {c.flags.units} · scale {c.flags.scale} · level change {c.flags.step} · one side stops {c.flags.stops}.
                {report!.noCharts.length > 0 && <> {report!.noCharts.length.toLocaleString("en-US")} names have no bars on Charts' side (no prices yet).</>}
                {report!.noAlert.length > 0 && <> {report!.noAlert.length.toLocaleString("en-US")} have no bars in the alert database.</>}
              </div>
              <div className="text-muted-foreground">
                Charts keeps a name's bars on its own date axis: a day the alert database has and the axis lacks (a local holiday) can't be on Charts, and isn't counted as missing.
              </div>
            </div>
          )}

          {report && (
            <>
              <div className="flex flex-wrap items-center gap-2">
                {VIEWS.map((v) => (
                  <button key={v.id} onClick={() => setView(v.id)} className={`px-2 py-0.5 rounded border ${view === v.id ? "border-primary text-foreground bg-primary/10" : "border-border text-muted-foreground hover:text-foreground"}`}>
                    {v.label}
                  </button>
                ))}
                <select className="bg-background border border-border rounded px-1 py-0.5" value={source} onChange={(e) => setSource(e.target.value as typeof source)} aria-label="Charts' prices">
                  <option value="all">Any source on Charts</option>
                  <option value="workbook">Workbook names</option>
                  <option value="store">Other names (the store's)</option>
                </select>
                <input className="bg-background border border-border rounded px-2 py-0.5 w-40" placeholder="Ticker or symbol" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Find a name" />
                <span className="text-muted-foreground">{rows.length.toLocaleString("en-US")} names</span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-[11px]" data-testid="price-sources-table">
                  <thead className="text-muted-foreground">
                    <tr className="text-left">
                      <th className="py-1 pr-2 font-medium">Name</th>
                      <th className="py-1 pr-2 font-medium">Alert symbol</th>
                      <th className="py-1 pr-2 font-medium">Charts' prices</th>
                      <th className="py-1 pr-2 font-medium text-right">Shared days</th>
                      <th className="py-1 pr-2 font-medium text-right">Over 0.1%</th>
                      <th className="py-1 pr-2 font-medium text-right">Over 1%</th>
                      <th className="py-1 pr-2 font-medium">Largest gap</th>
                      <th className="py-1 pr-2 font-medium text-right" title="Days the alert database has, on Charts' axis, that Charts left empty">Missing on Charts</th>
                      <th className="py-1 font-medium">Flags</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.slice(0, shown).map((r) => (
                      <PriceRow key={r.ticker} r={r} open={picked === r.ticker} onPick={() => void pick(r.ticker)} detail={picked === r.ticker ? detail : null} detailError={picked === r.ticker ? detailError : null} />
                    ))}
                  </tbody>
                </table>
              </div>
              {rows.length > shown && (
                <button className="text-muted-foreground hover:text-foreground" onClick={() => setShown((n) => n + PAGE * 5)}>
                  Show more ({(rows.length - shown).toLocaleString("en-US")} left)
                </button>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

function PriceRow({ r, open, onPick, detail, detailError }: { r: Row; open: boolean; onPick: () => void; detail: Detail | null; detailError: string | null }) {
  return (
    <>
      <tr className="border-t border-border/50 hover:bg-muted/40 cursor-pointer align-top" onClick={onPick} data-testid="price-sources-row">
        <td className="py-1 pr-2 font-mono">{open ? "▾ " : "▸ "}{r.ticker}</td>
        <td className="py-1 pr-2 font-mono text-muted-foreground">{r.symbol}</td>
        <td className="py-1 pr-2">{r.charts === "workbook" ? "Workbook" : "Store"}</td>
        <td className="py-1 pr-2 text-right tabular-nums">{r.shared.toLocaleString("en-US")}</td>
        <td className="py-1 pr-2 text-right tabular-nums">{r.over01.toLocaleString("en-US")}</td>
        <td className={`py-1 pr-2 text-right tabular-nums ${r.over1 > 0 ? "text-amber-700 dark:text-amber-400" : ""}`}>{r.over1.toLocaleString("en-US")}</td>
        <td className="py-1 pr-2 tabular-nums">{r.worst ? <>{signed(r.worst.pct)} on {day(r.worst.date)} ({price(r.worst.charts)} vs {price(r.worst.alert)})</> : "—"}</td>
        <td className={`py-1 pr-2 text-right tabular-nums ${r.alertOnly > 0 ? "text-amber-700 dark:text-amber-400" : ""}`}>{r.alertOnly.toLocaleString("en-US")}</td>
        <td className="py-1">{r.flags.map((f, i) => <div key={i}>{flagText(f)}</div>)}</td>
      </tr>
      {open && (
        <tr>
          <td colSpan={9} className="pb-2 pl-4" data-testid="price-sources-detail">
            {detailError && <div className="text-red-400">{detailError}</div>}
            {!detail && !detailError && <Loader2 className="w-3 h-3 animate-spin" />}
            {detail && (
              <div className="space-y-1 text-muted-foreground">
                <div>
                  Charts {day(r.chartsFirst)} – {day(r.chartsLast)} · the alert database {day(r.alertFirst)} – {day(r.alertLast)} · compared {day(r.from)} – {day(r.to)}
                  {r.latest && <> · the newest shared day ({day(r.latest.date)}) {signed(r.latest.pct)}</>}
                  {Number.isFinite(r.ratio) && <> · Charts ÷ alerts typically {r.ratio.toFixed(4)}</>}
                </div>
                {r.tail && <div>The price extension's days (after {day(r.tail.after)}): {r.tail.shared.toLocaleString("en-US")} shared, {r.tail.over1.toLocaleString("en-US")} over 1%.</div>}
                {r.hl.checked > 0 && <div>Highs and lows on {days(r.hl.checked)}: {r.hl.over1.toLocaleString("en-US")} differ by more than 1%.</div>}
                {r.chartsOnly > 0 && <div>{days(r.chartsOnly)} only on Charts ({r.chartsOnlyRepeat.toLocaleString("en-US")} repeat the close before){detail.chartsOnly?.list.length ? <>: {detail.chartsOnly.list.slice(-20).map(day).join(", ")}</> : null}.</div>}
                {r.offAxis > 0 && <div>{days(r.offAxis)} only in the alert database and not on Charts' axis.</div>}
                {detail.error && <div className="text-red-400">{detail.error}</div>}
                {detail.alertOnly && detail.alertOnly.list.length > 0 && (
                  <div>Missing on Charts: {detail.alertOnly.list.slice(-30).map(day).join(", ")}{detail.alertOnly.list.length > 30 || detail.alertOnly.more ? " (newest 30)" : ""}</div>
                )}
                {detail.days && detail.days.list.length > 0 && (
                  <table className="text-[11px] tabular-nums">
                    <thead><tr className="text-left"><th className="pr-3 font-medium">Day</th><th className="pr-3 font-medium text-right">Charts</th><th className="pr-3 font-medium text-right">Alerts</th><th className="font-medium text-right">Gap</th></tr></thead>
                    <tbody>
                      {[...detail.days.list].reverse().slice(0, 60).map((x) => (
                        <tr key={x.date}><td className="pr-3">{day(x.date)}</td><td className="pr-3 text-right">{price(x.charts)}</td><td className="pr-3 text-right">{price(x.alert)}</td><td className="text-right">{signed(x.pct)}</td></tr>
                      ))}
                    </tbody>
                  </table>
                )}
                {detail.days && detail.days.list.length > 60 && <div>The newest 60 of {(detail.days.list.length + detail.days.more).toLocaleString("en-US")} days over 0.1%.</div>}
              </div>
            )}
          </td>
        </tr>
      )}
    </>
  );
}
