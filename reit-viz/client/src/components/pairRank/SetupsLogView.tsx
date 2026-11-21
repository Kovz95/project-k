// Pair Rank › Setups › Log (docs/pair-setups-log.md): the monthly forward record.
// The server (server/setupsLog) writes one entry per month-end for each saved log; this view
// starts / pauses / deletes logs and scores every entry against the prices that came after it
// (lib/setupsLog scoreSetupsLogEntry), at the tab's 1M / 2M / 3M horizon.
// Column / stat hints go through the th() and <Stat hint> helpers (dynamic ids); scripts/test-hints.ts
// finds live keys from JSX markers, so they are named here:
//   <Hinted id="prk-setups-log-col-asof"> <Hinted id="prk-setups-log-col-logged"> <Hinted id="prk-setups-log-col-names">
//   <Hinted id="prk-setups-log-col-calls"> <Hinted id="prk-setups-log-col-tmb"> <Hinted id="prk-setups-log-col-ic">
//   <Hinted id="prk-setups-log-col-spread"> <Hinted id="prk-setups-log-col-hit"> <Hinted id="prk-setups-log-col-status">
//   <Hinted id="prk-setups-log-stat-tmb"> <Hinted id="prk-setups-log-stat-ic"> <Hinted id="prk-setups-log-stat-spread"> <Hinted id="prk-setups-log-stat-hit">
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, BookOpen, Pause, Play, Trash2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Hinted } from "@/components/Hinted";
import { ScrollTable, STICKY_HEAD, HEAD_CELL } from "@/components/ScrollTable";
import { navigateToPairs } from "@/lib/navigateToPairs";
import { loadBars, type BarRow } from "@/lib/yahooBars";
import { SETUPS_HORIZON_LABEL } from "@/lib/pairSetups";
import type { SetupsBarRow } from "@/lib/pairSetupsRun";
import { nyClock } from "@shared/usMarketCalendar";
import {
  normalizeSetupsLogSpec, sameSetupsLogSpec, describeSetupsLogSettings, scoreSetupsLogEntry, setupsLogRecord,
  SIDE_KEYS, SIDE_LABEL, SETUPS_LOG_MAX_LEGS, SETUPS_LOG_MIN_LEGS,
  type SetupsLogSettings, type SetupsLogEntry, type ScoredEntry, type ScoredHorizon, type RecordStat, type SetupsLogRecord,
} from "@/lib/setupsLog";
import { listSetupsLogs, listSetupsLogEntries, createSetupsLog, updateSetupsLog, deleteSetupsLog, checkSetupsLogsNow } from "@/lib/setupsLogApi";

const fmtBp = (v: number | null | undefined, d = 0) => (v == null || !Number.isFinite(v) ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(d)}`);
const fmtT = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? "—" : v.toFixed(2));
const fmtPct = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? "—" : `${(v * 100).toFixed(0)}%`);
const signCls = (v: number | null | undefined) => (v == null || !Number.isFinite(v) || v === 0 ? "" : v > 0 ? "text-emerald-400" : "text-red-400");
const tCls = (t: number | null | undefined) => (t == null ? "text-muted-foreground" : t >= 2 ? "text-emerald-400" : t <= -2 ? "text-red-400" : Math.abs(t) >= 1.5 ? "text-amber-300" : "text-muted-foreground");
const fmtWhen = (iso: string | null | undefined) => {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
};
const CALL_ROWS = 60;

interface Scored { meta: SetupsLogEntry; manual: boolean; scored: ScoredEntry }

/** Bars for scoring: adjusted + raw closes; today's bar dropped while the US session is open. */
async function loadScoringBars(legs: string[]): Promise<Record<string, SetupsBarRow>> {
  const rows: Record<string, BarRow> = {};
  await loadBars(legs, { fields: ["closes", "adjCloses"], onChunk: (c) => { Object.assign(rows, c); } });
  const { date, mins } = nyClock();
  const out: Record<string, SetupsBarRow> = {};
  for (const [k, r] of Object.entries(rows)) {
    const n = r.dates.length;
    out[k] = n && r.dates[n - 1] === date && mins < 16 * 60 + 30
      ? { dates: r.dates.slice(0, -1), closes: r.closes?.slice(0, -1), adjCloses: r.adjCloses?.slice(0, -1) }
      : r;
  }
  return out;
}

export function SetupsLogView({ legs, settings, h }: { legs: string[]; settings: SetupsLogSettings; h: number }) {
  const qc = useQueryClient();
  const logsQ = useQuery({
    queryKey: ["setups-log"], queryFn: listSetupsLogs, retry: false,
    refetchInterval: (q) => (q.state.data?.state.running ? 3000 : false),
  });
  const logs = logsQ.data?.logs ?? [];
  const st = logsQ.data?.state;
  const tabSpec = useMemo(() => normalizeSetupsLogSpec({ legs, settings }), [legs, settings]);
  const matching = tabSpec ? logs.find((l) => l.active && sameSetupsLogSpec(l.spec, tabSpec)) : undefined;
  const [selId, setSelId] = useState<number | null>(null);
  const log = logs.find((l) => l.id === selId) ?? matching ?? logs.find((l) => l.active) ?? logs[0] ?? null;
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const act = async (label: string, fn: () => Promise<unknown>) => {
    setBusy(label); setErr(null);
    try { await fn(); await qc.invalidateQueries({ queryKey: ["setups-log"] }); }
    catch (e: any) { setErr(e?.message ?? String(e)); }
    finally { setBusy(null); }
  };

  const entryKey = log ? log.entries.map((e) => e.id).join(",") : "";
  const entriesQ = useQuery({
    queryKey: ["setups-log-entries", log?.id, entryKey], queryFn: () => listSetupsLogEntries(log!.id),
    enabled: !!log && log.entries.length > 0, staleTime: Infinity,
  });
  const entries = useMemo(() => (entriesQ.data?.entries ?? []).filter((e) => e.payload?.legs), [entriesQ.data]);
  const barLegs = useMemo(() => [...new Set(entries.flatMap((e) => e.payload.legs))].sort(), [entries]);
  const barsQ = useQuery({
    queryKey: ["setups-log-bars", barLegs.join(",")], queryFn: () => loadScoringBars(barLegs),
    enabled: barLegs.length > 0, staleTime: 10 * 60_000,
  });
  const scored: Scored[] = useMemo(
    () => (barsQ.data ? entries.map((e) => ({ meta: e, manual: e.manual, scored: scoreSetupsLogEntry(e.payload, barsQ.data!) })) : []),
    [entries, barsQ.data],
  );
  const record = useMemo(() => setupsLogRecord(scored, h), [scored, h]);
  const [selAsOf, setSelAsOf] = useState<string | null>(null);
  const sel = scored.find((s) => s.meta.asOf === selAsOf) ?? scored[scored.length - 1] ?? null;
  const scoring = log && log.entries.length > 0 && (entriesQ.isLoading || barsQ.isLoading);
  const label = SETUPS_HORIZON_LABEL[h] ?? `${h}d`;

  return (
    <div className="space-y-3" data-testid="prk-setups-log">
      <div className="text-[11px] text-muted-foreground border border-border rounded p-2 leading-relaxed flex gap-2">
        <BookOpen className="w-3.5 h-3.5 mt-0.5 shrink-0" />
        <div>
          <span className="text-foreground font-medium">Monthly log: a forward record.</span> After the close on each month-end the server saves what Setups says
          for a saved list of names and settings — every pair's call and the 1..N ranking, with the time it was written and the engine version — and never edits it.
          Each month is scored once 1M / 2M / 3M have passed, entering at the next session's close as the model's own validation does. The 2021–today data has
          already been used as the test, so this record is the only clean read on whether the model works.
        </div>
      </div>

      {logsQ.error ? (
        <div className="text-xs text-amber-300" data-testid="prk-setups-log-unavailable">{(logsQ.error as Error).message}</div>
      ) : !logsQ.data ? (
        <div className="text-xs text-muted-foreground flex items-center gap-2"><Loader2 className="w-3 h-3 animate-spin" /> Loading logs…</div>
      ) : matching ? (
        <div className="text-xs text-muted-foreground" data-testid="prk-setups-log-current">These names and settings are being logged — <span className="text-foreground">{matching.name}</span>.</div>
      ) : (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Hinted id="prk-setups-log-start"><Button size="sm" className="h-7 px-3 text-xs gap-1" data-testid="prk-setups-log-start" disabled={!tabSpec || !!busy}
            onClick={() => act("start", async () => { const r = await createSetupsLog(tabSpec!); setSelId(r.log.id); })}>
            {busy === "start" ? <Loader2 className="w-3 h-3 animate-spin" /> : <Play className="w-3 h-3" />} Log this setup monthly
          </Button></Hinted>
          <span className="text-muted-foreground">{legs.length} names · {describeSetupsLogSettings(settings)}</span>
          {!tabSpec && <span className="text-amber-300">needs {SETUPS_LOG_MIN_LEGS}–{SETUPS_LOG_MAX_LEGS} names in scope</span>}
        </div>
      )}

      {log && st && (
        <>
          <div className="flex flex-wrap items-center gap-2 text-xs border-t border-border pt-2" data-testid="prk-setups-log-bar" data-log-id={log.id}>
            {logs.length > 1 ? (
              <Hinted id="prk-setups-log-select"><select className="h-7 bg-background border border-border rounded px-1 max-w-[260px]" value={log.id}
                onChange={(e) => { setSelId(Number(e.target.value)); setSelAsOf(null); }} data-testid="prk-setups-log-select">
                {logs.map((l) => <option key={l.id} value={l.id}>{l.name}{l.active ? "" : " (paused)"}</option>)}
              </select></Hinted>
            ) : <span className="font-medium" data-testid="prk-setups-log-name">{log.name}</span>}
            <span className={`px-1.5 py-0.5 rounded text-[10px] ${log.active ? "bg-emerald-500/15 text-emerald-300" : "bg-muted text-muted-foreground"}`} data-testid="prk-setups-log-active" data-active={log.active ? "1" : "0"}>{log.active ? "logging" : "paused"}</span>
            <span className="text-muted-foreground">from {log.startFrom} · <span title={log.spec.legs.join(", ")}>{log.spec.legs.length} names</span> · {describeSetupsLogSettings(log.spec.settings)}</span>
            <div className="ml-auto flex items-center gap-1">
              <Hinted id="prk-setups-log-check"><Button variant="outline" size="sm" className="h-7 px-2 text-xs gap-1" disabled={!!busy || st.running} data-testid="prk-setups-log-check"
                onClick={() => act("check", checkSetupsLogsNow)}>{st.running || busy === "check" ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />} Check now</Button></Hinted>
              <Hinted id="prk-setups-log-toggle"><Button variant="outline" size="sm" className="h-7 px-2 text-xs gap-1" disabled={!!busy} data-testid="prk-setups-log-toggle"
                onClick={() => act("toggle", () => updateSetupsLog(log.id, { active: !log.active }))}>{log.active ? <><Pause className="w-3 h-3" /> Pause</> : <><Play className="w-3 h-3" /> Resume</>}</Button></Hinted>
              <Hinted id="prk-setups-log-delete"><Button variant="outline" size="sm" className="h-7 px-2 text-xs gap-1 text-red-300" disabled={!!busy} data-testid="prk-setups-log-delete"
                onClick={() => { if (window.confirm(`Delete "${log.name}" and its ${log.entries.length} logged month-end${log.entries.length === 1 ? "" : "s"}? This can't be undone.`)) void act("delete", async () => { await deleteSetupsLog(log.id); setSelId(null); }); }}>
                <Trash2 className="w-3 h-3" /> Delete</Button></Hinted>
            </div>
          </div>
          <div className="text-[11px] text-muted-foreground" data-testid="prk-setups-log-status">
            {st.running ? "checking now…" : log.lastStatus ?? "not checked yet"}{log.lastRunAt && !st.running ? ` (${fmtWhen(log.lastRunAt)})` : ""}
            {" · "}next month-end <span className="text-foreground" data-testid="prk-setups-log-next">{st.nextMonthEnd}</span>
            {st.nextScheduledAt ? ` · nightly check ${fmtWhen(st.nextScheduledAt)}` : ""}
            {" · "}<span data-testid="prk-setups-log-count">{log.entries.length}</span> logged
          </div>
          {tabSpec && !sameSetupsLogSpec(log.spec, tabSpec) && (
            <div className="text-[11px] text-amber-300 dark:text-amber-300/90" data-testid="prk-setups-log-mismatch">This log runs its own saved names and settings, not the tab's current ones (they're shown above).</div>
          )}
          {log.entries.length === 0 ? (
            <div className="text-xs text-muted-foreground" data-testid="prk-setups-log-empty">
              Nothing logged yet. The first entry is written after the close on {st.nextMonthEnd}; its {label} result closes about {Math.max(1, Math.round(h / 21))} month{h > 21 ? "s" : ""} after that.
            </div>
          ) : scoring ? (
            <div className="text-xs text-muted-foreground flex items-center gap-2" data-testid="prk-setups-log-scoring"><Loader2 className="w-3 h-3 animate-spin" /> Scoring {log.entries.length} month-end{log.entries.length === 1 ? "" : "s"} against prices…</div>
          ) : entriesQ.error || barsQ.error ? (
            <div className="text-xs text-red-400">{((entriesQ.error ?? barsQ.error) as Error).message}</div>
          ) : (
            <>
              <RecordPanel record={record} label={label} />
              <EntriesTable scored={scored} h={h} label={label} sel={sel?.meta.asOf ?? null} onSel={setSelAsOf} />
              {sel && <EntryDetail s={sel} h={h} label={label} />}
            </>
          )}
        </>
      )}
      {err && <div className="text-xs text-red-400" data-testid="prk-setups-log-error">{err}</div>}
    </div>
  );
}

function Stat({ label, s, unit, digits = 0, testid, hint }: { label: string; s: RecordStat; unit: string; digits?: number; testid: string; hint: string }) {
  return (
    <Hinted id={hint}><div className="border border-border rounded px-2 py-1.5" data-testid={testid} data-mean={s.mean ?? ""} data-t={s.t ?? ""} data-n={s.n}>
      <div className="text-[10px] text-muted-foreground">{label}</div>
      <div className="flex items-baseline gap-2">
        <span className={`font-mono text-sm ${signCls(s.mean)}`}>{fmtBp(s.mean, digits)}{s.mean != null && unit ? <span className="text-[10px] text-muted-foreground ml-0.5">{unit}</span> : null}</span>
        <span className={`font-mono text-[11px] ${tCls(s.t)}`}>t {fmtT(s.t)}</span>
      </div>
      <div className="text-[10px] text-muted-foreground">{s.n ? `${s.pctPos?.toFixed(0)}% of ${s.n} month${s.n === 1 ? "" : "s"} positive` : "no months yet"}</div>
    </div></Hinted>
  );
}

function RecordPanel({ record, label }: { record: SetupsLogRecord; label: string }) {
  return (
    <div className="space-y-2" data-testid="prk-setups-log-record" data-months={record.months} data-open={record.open}>
      <div className="text-xs">
        <span className="font-medium">Forward record, {label}:</span>{" "}
        <span data-testid="prk-setups-log-months">{record.months}</span> closed month{record.months === 1 ? "" : "s"}
        {record.first ? ` (${record.first} – ${record.last})` : ""}{record.open ? ` · ${record.open} still open` : ""}
        <span className="text-muted-foreground"> · back-filled entries don't count</span>
      </div>
      {record.months === 0 ? (
        <div className="text-[11px] text-muted-foreground">No {label} result has closed yet — open months show their mark-to-market in the table below.</div>
      ) : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
            <Stat label="Ranking: top − bottom fifth" s={record.topMinusBottom} unit="bp" testid="prk-setups-log-stat-tmb" hint="prk-setups-log-stat-tmb" />
            <Stat label="Ranking: rank IC" s={{ ...record.rankIC, mean: record.rankIC.mean == null ? null : record.rankIC.mean * 100 }} unit="×100" digits={1} testid="prk-setups-log-stat-ic" hint="prk-setups-log-stat-ic" />
            <Stat label="Calls: spread in the call's direction" s={record.callSpread} unit="bp" testid="prk-setups-log-stat-spread" hint="prk-setups-log-stat-spread" />
            <Stat label="Calls: hit rate vs 50 %" s={record.callHit} unit="pp" digits={1} testid="prk-setups-log-stat-hit" hint="prk-setups-log-stat-hit" />
          </div>
          <div className="text-[11px] text-muted-foreground flex flex-wrap gap-x-4 gap-y-1" data-testid="prk-setups-log-sides">
            <span>All calls pooled: <span className="text-foreground">{record.pooled.n}</span> · <span className={signCls(record.pooled.meanBp)}>{fmtBp(record.pooled.meanBp)} bp</span> · hit {fmtPct(record.pooled.hit)}</span>
            {SIDE_KEYS.map((k) => (
              <span key={k} data-side={k} data-n={record.bySide[k].n}>{SIDE_LABEL[k]}: {record.bySide[k].n} · <span className={signCls(record.bySide[k].meanBp)}>{fmtBp(record.bySide[k].meanBp)} bp</span> · {fmtPct(record.bySide[k].hit)}</span>
            ))}
          </div>
          <div className="text-[10px] text-muted-foreground">t is Newey-West over the months and shows from 6. Under about two years of months a t below 2 means little either way.</div>
        </>
      )}
    </div>
  );
}

function statusText(H: ScoredHorizon): string {
  if (H.status === "pending") return "entry at the next close";
  if (H.status === "open") return `open · ${H.elapsed}/${H.h} bars`;
  return `closed ${H.markDate}`;
}

function EntriesTable({ scored, h, label, sel, onSel }: { scored: Scored[]; h: number; label: string; sel: string | null; onSel: (d: string) => void }) {
  const rows = [...scored].sort((a, b) => (a.meta.asOf < b.meta.asOf ? 1 : -1));
  const th = (t: string, hint: string, right = true) => <th className={`${HEAD_CELL} px-2 py-1 ${right ? "text-right" : "text-left"}`}><Hinted id={hint} span><span className="text-muted-foreground">{t}</span></Hinted></th>;
  return (
    <ScrollTable maxHeight="36vh" testId="prk-setups-log-entries">
      <table className="w-full text-xs">
        <thead className={STICKY_HEAD}><tr className="border-b border-border">
          {th("Month-end", "prk-setups-log-col-asof", false)}{th("Logged", "prk-setups-log-col-logged", false)}{th("Names", "prk-setups-log-col-names")}
          {th(`${label} status`, "prk-setups-log-col-status", false)}{th("Calls", "prk-setups-log-col-calls")}{th("Spread (bp)", "prk-setups-log-col-spread")}
          {th("Hit", "prk-setups-log-col-hit")}{th("Top − bottom (bp)", "prk-setups-log-col-tmb")}{th("Rank IC", "prk-setups-log-col-ic")}
        </tr></thead>
        <tbody>
          {rows.map((s) => {
            const H = s.scored.horizons.find((x) => x.h === h);
            const tag = s.manual ? ["back-filled", "bg-muted text-muted-foreground"] : s.meta.late ? ["late", "bg-amber-500/15 text-amber-300"] : ["on time", "bg-emerald-500/15 text-emerald-300"];
            return (
              <tr key={s.meta.id} onClick={() => onSel(s.meta.asOf)} className={`border-b border-border/30 cursor-pointer hover:bg-accent/30 ${sel === s.meta.asOf ? "bg-accent/40" : ""}`}
                data-testid={`prk-setups-log-row-${s.meta.asOf}`} data-status={H?.status ?? ""} data-calls={H?.calls.n ?? 0} data-spread={H?.calls.meanBp ?? ""} data-tmb={H?.rank.topMinusBottomBp ?? ""} data-kind={tag[0]}>
                <td className="px-2 py-1 font-mono">{s.meta.asOf}</td>
                <td className="px-2 py-1"><span className="text-muted-foreground">{fmtWhen(s.meta.loggedAt)}</span> <span className={`px-1 rounded text-[10px] ${tag[1]}`} title={s.manual ? "Forced for a past date through the API — not part of the record" : s.meta.late ? "Written after the next session's close (a missed night caught up)" : "Written before the next session's close"}>{tag[0]}</span></td>
                <td className="px-2 py-1 text-right font-mono" title={`engine ${s.meta.engine}`}>{s.meta.legs}</td>
                <td className="px-2 py-1 text-muted-foreground">{H ? statusText(H) : "—"}</td>
                <td className="px-2 py-1 text-right font-mono">{H?.calls.n ?? "—"}</td>
                <td className={`px-2 py-1 text-right font-mono ${signCls(H?.calls.meanBp)}`}>{fmtBp(H?.calls.meanBp)}</td>
                <td className="px-2 py-1 text-right font-mono">{fmtPct(H?.calls.hit)}</td>
                <td className={`px-2 py-1 text-right font-mono ${signCls(H?.rank.topMinusBottomBp)}`}>{fmtBp(H?.rank.topMinusBottomBp)}</td>
                <td className="px-2 py-1 text-right font-mono">{H?.rank.ic == null ? "—" : H.rank.ic.toFixed(2)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </ScrollTable>
  );
}

function EntryDetail({ s, h, label }: { s: Scored; h: number; label: string }) {
  const [all, setAll] = useState(false);
  const p = s.meta.payload, H = s.scored.horizons.find((x) => x.h === h), P = p.horizons.find((x) => x.h === h);
  if (!H || !P) return null;
  const calls = all ? H.callRows : H.callRows.slice(0, CALL_ROWS);
  const live = P.order.filter((k) => H.legRet[k] != null);
  const avg = live.length ? live.reduce((a, k) => a + (H.legRet[k] as number), 0) / live.length : 0;
  // position in the logged 1..N order (names without a price since are skipped)
  const pos = (k: number) => P.order.indexOf(k) + 1;
  const rankRows = live.length > 10 ? [...live.slice(0, 5).map((k) => ({ k, pos: pos(k) })), null, ...live.slice(-5).map((k) => ({ k, pos: pos(k) }))] : live.map((k) => ({ k, pos: pos(k) }));
  return (
    <div className="space-y-2 border-t border-border pt-2" data-testid="prk-setups-log-detail" data-asof={p.asOf}>
      <div className="text-xs">
        <span className="font-medium font-mono">{p.asOf}</span> · {label} · {H.status === "pending" ? "waiting for the entry close" : `entry ${H.entryDate} → ${H.status === "closed" ? "exit" : "marked"} ${H.markDate} (${statusText(H)})`}
        <span className="text-muted-foreground"> · {P.modelDates == null ? "no model (too little history)" : `model fitted on ${P.modelDates} month-ends`} · engine {p.engine}</span>
      </div>
      <div className="grid md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] gap-3">
        <div>
          <div className="text-[11px] text-muted-foreground mb-1">Calls at |z| ≥ {p.zMin}: {H.callRows.length}{H.pairIC != null ? ` · pair IC (every pair, edge vs spread) ${H.pairIC.toFixed(2)}` : ""}</div>
          <ScrollTable maxHeight="40vh" testId="prk-setups-log-calls">
            <table className="w-full text-xs">
              <thead className={STICKY_HEAD}><tr className="border-b border-border text-muted-foreground">
                <th className={`${HEAD_CELL} px-2 py-1 text-left`}>Long</th><th className={`${HEAD_CELL} px-2 py-1 text-left`}>Short</th>
                <th className={`${HEAD_CELL} px-2 py-1 text-right`}>z</th><th className={`${HEAD_CELL} px-2 py-1 text-right`}>Edge (bp)</th>
                <th className={`${HEAD_CELL} px-2 py-1 text-left`}>Side</th><th className={`${HEAD_CELL} px-2 py-1 text-right`}>{H.status === "closed" ? "Realized" : "So far"} (bp)</th>
              </tr></thead>
              <tbody>
                {calls.map((c) => (
                  <tr key={`${c.long}-${c.short}`} className="border-b border-border/30 hover:bg-accent/30 cursor-pointer" title="Open in Pairs" onClick={() => navigateToPairs(p.legs[c.long], p.legs[c.short])}
                    data-testid={`prk-setups-log-call-${p.legs[c.long]}-${p.legs[c.short]}`} data-spread={c.spreadBp ?? ""}>
                    <td className="px-2 py-1 font-mono text-emerald-400">{p.legs[c.long]}</td>
                    <td className="px-2 py-1 font-mono text-red-400">{p.legs[c.short]}</td>
                    <td className="px-2 py-1 text-right font-mono">{c.z.toFixed(2)}</td>
                    <td className="px-2 py-1 text-right font-mono">{fmtBp(c.edgeBp)}</td>
                    <td className="px-2 py-1 text-muted-foreground">{c.side ? SIDE_LABEL[c.side] : "—"}</td>
                    <td className={`px-2 py-1 text-right font-mono ${signCls(c.spreadBp)}`}>{fmtBp(c.spreadBp)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollTable>
          {H.callRows.length > CALL_ROWS && <button className="text-[11px] text-primary hover:underline mt-1" onClick={() => setAll((v) => !v)} data-testid="prk-setups-log-calls-all">{all ? "show fewer" : `show all ${H.callRows.length}`}</button>}
        </div>
        <div>
          <div className="text-[11px] text-muted-foreground mb-1">Ranking: top and bottom five, return {H.status === "closed" ? "over" : "so far in"} the {label} window</div>
          <table className="w-full text-xs" data-testid="prk-setups-log-rank">
            <thead><tr className="border-b border-border text-muted-foreground">
              <th className="px-2 py-1 text-right">#</th><th className="px-2 py-1 text-left">Name</th><th className="px-2 py-1 text-right">Score</th>
              <th className="px-2 py-1 text-right">Return</th><th className="px-2 py-1 text-right">vs avg (bp)</th>
            </tr></thead>
            <tbody>
              {rankRows.map((r, i) => r == null ? (
                <tr key={`gap-${i}`}><td colSpan={5} className="px-2 text-center text-muted-foreground">…</td></tr>
              ) : (
                <tr key={r.k} className="border-b border-border/30" data-testid={`prk-setups-log-rank-${p.legs[r.k]}`}>
                  <td className="px-2 py-1 text-right font-mono">{r.pos}</td>
                  <td className="px-2 py-1 font-mono">{p.legs[r.k]}</td>
                  <td className={`px-2 py-1 text-right font-mono ${signCls(P.score[r.k])}`}>{P.score[r.k] == null ? "—" : ((P.score[r.k] as number) * 100).toFixed(1)}</td>
                  <td className={`px-2 py-1 text-right font-mono ${signCls(H.legRet[r.k])}`}>{H.legRet[r.k] == null ? "—" : `${((Math.exp(H.legRet[r.k] as number) - 1) * 100).toFixed(1)}%`}</td>
                  <td className={`px-2 py-1 text-right font-mono ${signCls((H.legRet[r.k] as number) - avg)}`}>{fmtBp(((H.legRet[r.k] as number) - avg) * 1e4)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {H.rank.n >= 10 && <div className="text-[11px] text-muted-foreground mt-1">Top fifth − bottom fifth: <span className={signCls(H.rank.topMinusBottomBp)}>{fmtBp(H.rank.topMinusBottomBp)} bp</span> · rank IC {H.rank.ic?.toFixed(2) ?? "—"} · {H.rank.n} names priced</div>}
        </div>
      </div>
    </div>
  );
}
