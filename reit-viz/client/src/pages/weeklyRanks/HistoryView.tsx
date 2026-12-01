// Weekly Ranks › History — recall what you thought, and when.
// docs/weekly-ranks-history-plan.md §2.
//   left   = saved snapshots (+ "as of" date jump)
//   middle = one snapshot: its full ranking vs now, and the calls in force then
//   right  = pair lookup ("on this date I liked A over B") + the call log
import { useMemo, useState } from "react";
import { Download, Trash2, RotateCcw, GitCompare, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import DateInput from "@/components/DateInput";
import { Hinted } from "@/components/Hinted";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { useTableSort, SortHeader } from "@/lib/useTableSort";
import { downloadCsv } from "@/lib/csvExport";
import { compareRankings, impliesPreference, type ConvictionAnalysis } from "@/lib/convictionGraph";
import {
  sortSnapshots, snapshotAsOf, pairHistory, dateOfAt, firstSeenIn, pinKey, tieKey, localDate,
  type CallEvent, type CallMeta, type HistSnapshot,
} from "@/lib/rankHistory";
import { WR_HINTS } from "@/lib/hints/weeklyRanks";

export interface HistoryViewProps {
  snapshots: HistSnapshot[];
  order: string[];
  pins: Array<[string, string]>;
  ties: Array<[string, string]>;
  pinMeta: Record<string, CallMeta>;
  log: CallEvent[];
  analysis: ConvictionAnalysis;
  nameOf: (t: string) => string;
  compareId: string;
  onCompare: (id: string) => void;
  onLoadOrder: (s: HistSnapshot) => void;
  onDelete: (id: string) => void;
  onRename: (id: string, name: string) => void;
  listName: string;
}

const fmtDate = (d: string) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "—");
const fmtWhen = (at: string) => {
  const d = new Date(at);
  return isNaN(d.getTime()) ? at : d.toLocaleString(undefined, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
};
/** Plain-English verb for a log event. */
export function eventVerb(e: CallEvent): string {
  if (e.op === "add") return e.src === "import" ? "imported" : e.src === "duel" ? "made (duel)" : "made";
  return e.src === "book" ? "dropped (a name left the list)" : "retracted";
}
const callText = (e: { kind: "pin" | "tie"; a: string; b: string }) => `${e.a} ${e.kind === "pin" ? "▸" : "≈"} ${e.b}`;

interface HistRow { ticker: string; then: number; now: number | null; delta: number | null }

export function HistoryView(p: HistoryViewProps) {
  const sorted = useMemo(() => sortSnapshots(p.snapshots), [p.snapshots]);
  const newestFirst = useMemo(() => sorted.slice().reverse(), [sorted]);
  const [selId, setSelId] = useState<string>("");
  const [asOf, setAsOf] = useState("");
  const sel = newestFirst.find((s) => s.id === selId) ?? newestFirst[0] ?? null;

  const jumpAsOf = (d: string) => {
    setAsOf(d);
    if (!d) return;
    const hit = snapshotAsOf(p.snapshots, d);
    if (hit) setSelId(hit.id);
  };
  const asOfMiss = !!asOf && !snapshotAsOf(p.snapshots, asOf);

  // ── Selected snapshot vs now ──────────────────────────────────────────────
  const cmp = useMemo(() => (sel ? compareRankings(p.order, sel.order) : null), [sel, p.order]);
  const rows = useMemo<HistRow[]>(() => {
    if (!sel || !cmp) return [];
    const nowRank = new Map(p.order.map((t, i) => [t, i + 1]));
    const moved = new Map(cmp.movers.map((m) => [m.ticker, m.delta]));
    return sel.order.map((t, i) => ({ ticker: t, then: i + 1, now: nowRank.get(t) ?? null, delta: nowRank.has(t) ? moved.get(t) ?? null : null }));
  }, [sel, cmp, p.order]);
  const filterCols = useMemo<FilterColumn<HistRow>[]>(() => [
    { key: "then", type: "num", label: "Rank then", get: (r) => r.then },
    { key: "ticker", type: "text", label: "Ticker", get: (r) => r.ticker },
    { key: "name", type: "text", label: "Name", get: (r) => p.nameOf(r.ticker) },
    { key: "now", type: "num", label: "Rank now", get: (r) => r.now },
    { key: "delta", type: "num", label: "Places moved since", get: (r) => r.delta },
  ], [p.nameOf]);
  const cf = useColumnFilters(filterCols, { persistKey: "weekly-ranks-history" });
  const sort = useTableSort<HistRow>("", "asc", "asc", "wr-history");
  const shown = useMemo(() => sort.apply(cf.apply(rows), (r, k) => {
    switch (k) {
      case "then": return r.then;
      case "ticker": return r.ticker;
      case "name": return p.nameOf(r.ticker);
      case "now": return r.now;
      case "delta": return r.delta;
      default: return null;
    }
  }), [rows, cf.apply, sort.apply, p.nameOf]);

  const [renaming, setRenaming] = useState(false);
  const [renameText, setRenameText] = useState("");

  const snapCalls = useMemo(() => {
    if (!sel) return [] as Array<{ kind: "pin" | "tie"; a: string; b: string; date: string; inferred: boolean; note?: string }>;
    const one = (kind: "pin" | "tie", a: string, b: string) => {
      const m = kind === "pin" ? sel.pinMeta?.[pinKey(a, b)] : sel.tieMeta?.[tieKey(a, b)];
      const d = m?.at ? dateOfAt(m.at) : "";
      if (d) return { kind, a, b, date: d, inferred: false, note: m?.note };
      return { kind, a, b, date: firstSeenIn(p.snapshots, kind, a, b) ?? sel.date, inferred: true, note: m?.note };
    };
    return [...(sel.pins ?? []).map(([a, b]) => one("pin", a, b)), ...(sel.ties ?? []).map(([a, b]) => one("tie", a, b))];
  }, [sel, p.snapshots]);

  const exportSnapshot = () => {
    if (!sel) return;
    downloadCsv(`weekly-ranks-${sel.date}-${sel.name.replace(/[^\w-]+/g, "_")}.csv`,
      rows.map((r) => [r.then, r.ticker, p.nameOf(r.ticker), r.now ?? "", r.delta ?? (r.now == null ? "dropped" : "")]),
      ["rank_then", "ticker", "name", "rank_now", "places_moved_since"]);
  };

  // ── Pair lookup ───────────────────────────────────────────────────────────
  const allNames = useMemo(() => {
    const s = new Set<string>(p.order);
    for (const sn of p.snapshots) sn.order.forEach((t) => s.add(t));
    for (const e of p.log) { s.add(e.a); s.add(e.b); }
    return [...s].sort();
  }, [p.order, p.snapshots, p.log]);
  const [pairA, setPairA] = useState("");
  const [pairB, setPairB] = useState("");
  const ph = useMemo(() => (pairA && pairB && pairA !== pairB ? pairHistory(pairA, pairB, p.log, p.snapshots) : null), [pairA, pairB, p.log, p.snapshots]);
  const pairNow = useMemo(() => {
    if (!pairA || !pairB || pairA === pairB) return "";
    const a = pairA, b = pairB;
    const ra = p.order.indexOf(a), rb = p.order.indexOf(b);
    const pos = ra >= 0 && rb >= 0 ? ` Current order: ${a} #${ra + 1}, ${b} #${rb + 1}.` : "";
    const direct = (x: string, y: string) => p.pins.some(([u, v]) => u === x && v === y);
    if (direct(a, b) && direct(b, a)) return `Contradiction: you have called both ${a} ▸ ${b} and ${b} ▸ ${a}.${pos}`;
    const made = (x: string, y: string) => { const m = p.pinMeta[pinKey(x, y)]; return m?.at ? ` (made ${fmtDate(dateOfAt(m.at))})` : ""; };
    if (direct(a, b)) return `You call ${a} ▸ ${b}${made(a, b)}.${pos}`;
    if (direct(b, a)) return `You call ${b} ▸ ${a}${made(b, a)}.${pos}`;
    if (p.ties.some(([u, v]) => (u === a && v === b) || (u === b && v === a))) return `You call ${a} ≈ ${b} (same tier).${pos}`;
    if (impliesPreference(p.analysis, a, b)) return `${a} ▸ ${b} follows from your other calls (implied).${pos}`;
    if (impliesPreference(p.analysis, b, a)) return `${b} ▸ ${a} follows from your other calls (implied).${pos}`;
    return `No call between them now.${pos}`;
  }, [pairA, pairB, p.order, p.pins, p.ties, p.pinMeta, p.analysis]);

  // ── Call log ──────────────────────────────────────────────────────────────
  const [logFilter, setLogFilter] = useState("");
  const logRows = useMemo(() => {
    const q = logFilter.trim().toUpperCase();
    const ev = p.log.slice().reverse();
    return q ? ev.filter((e) => e.a.toUpperCase().includes(q) || e.b.toUpperCase().includes(q) || (e.note ?? "").toUpperCase().includes(q)) : ev;
  }, [p.log, logFilter]);
  const LOG_SHOW = 300;
  const exportLog = () => downloadCsv(`weekly-ranks-calls-${localDate()}.csv`,
    logRows.map((e) => [e.at, dateOfAt(e.at), e.kind === "pin" ? "over" : "tie", e.a, e.b, e.op, e.src ?? "", e.note ?? ""]),
    ["at", "date", "kind", "a", "b", "op", "source", "note"]);

  const nameSel = (val: string, set: (v: string) => void, testId: string) => (
    <Hinted id={testId}><select value={val} onChange={(e) => set(e.target.value)} data-testid={testId}
      className="h-7 flex-1 min-w-0 bg-background border border-border rounded px-1 text-[11px] font-mono">
      <option value="">—</option>
      {allNames.map((t) => <option key={t} value={t}>{t}</option>)}
    </select></Hinted>
  );

  return (
    <div className="flex flex-1 min-h-0" data-testid="wr-history-view">
      {/* ── Snapshots ─────────────────────────────────────────────────────── */}
      <div className="w-[240px] border-r border-border flex flex-col min-h-0">
        <div className="p-2 border-b border-border space-y-1">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Snapshots ({sorted.length})</div>
          <Hinted id="wr-hist-asof" span><span className="inline-flex items-center gap-1 text-[11px]">
            <span className="text-muted-foreground">as of</span>
            <DateInput value={asOf} onChange={jumpAsOf} max={localDate()} data-testid="wr-hist-asof" />
          </span></Hinted>
          {asOfMiss && <div className="text-[10px] text-amber-400" data-testid="wr-hist-asof-miss">No snapshot on or before {fmtDate(asOf)}.</div>}
        </div>
        <div className="flex-1 overflow-auto p-1.5 space-y-1" data-testid="wr-hist-snaps">
          {newestFirst.length === 0 && (
            <div className="text-[11px] text-muted-foreground p-2">No snapshots yet. Use <b>Save this week</b> in the bar above; set its date earlier to record a ranking you made before.</div>
          )}
          {newestFirst.map((s) => {
            const c = compareRankings(p.order, s.order);
            const active = sel?.id === s.id;
            return (
              <Hinted key={s.id} id="wr-hist-snap"><button onClick={() => setSelId(s.id)} data-testid={`wr-hist-snap-${s.id}`}
                className={`w-full text-left rounded border px-2 py-1.5 text-[11px] ${active ? "border-primary bg-primary/10" : "border-border hover:bg-card/80"}`}>
                <div className="font-semibold truncate">{s.name}</div>
                <div className="text-[10px] text-muted-foreground">
                  {fmtDate(s.date)}{s.backdated ? <span className="ml-1 text-amber-400">backdated</span> : null}
                  {p.compareId === s.id ? <span className="ml-1 text-cyan-300">· comparing</span> : null}
                </div>
                <div className="text-[10px] text-muted-foreground">{s.order.length} names · {(s.pins ?? []).length} calls{c.spearman != null ? ` · ρ vs now ${c.spearman.toFixed(2)}` : ""}</div>
              </button></Hinted>
            );
          })}
        </div>
      </div>

      {/* ── Selected snapshot ─────────────────────────────────────────────── */}
      <div className="flex-1 min-w-0 overflow-auto p-3 space-y-3" data-testid="wr-hist-detail">
        {!sel ? (
          <div className="text-sm text-muted-foreground text-center mt-10">Pick a snapshot on the left.</div>
        ) : (<>
          <div className="flex items-start gap-2 flex-wrap">
            <div className="min-w-0">
              {renaming ? (
                <div className="flex items-center gap-1">
                  <Hinted id="wr-hist-rename-input"><Input autoFocus value={renameText} onChange={(e) => setRenameText(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter") { p.onRename(sel.id, renameText); setRenaming(false); } else if (e.key === "Escape") setRenaming(false); }}
                    className="h-7 w-56 text-xs" data-testid="wr-hist-rename-input" /></Hinted>
                  <Button size="sm" variant="outline" className="h-7 px-2 text-[11px]" onClick={() => { p.onRename(sel.id, renameText); setRenaming(false); }} data-testid="wr-hist-rename-save">Save</Button>
                </div>
              ) : (
                <div className="text-sm font-bold flex items-center gap-1.5" data-testid="wr-hist-title">
                  {sel.name}
                  <Hinted id="wr-hist-rename"><button className="text-muted-foreground hover:text-foreground" onClick={() => { setRenameText(sel.name); setRenaming(true); }} data-testid="wr-hist-rename"><Pencil className="w-3 h-3" /></button></Hinted>
                </div>
              )}
              <div className="text-[11px] text-muted-foreground" data-testid="wr-hist-meta">
                Ranking dated <b className="text-foreground">{fmtDate(sel.date)}</b>
                {sel.savedAt ? <> · saved {fmtWhen(sel.savedAt)}</> : null}
                {sel.backdated ? <> · <span className="text-amber-400">backdated</span></> : null}
                {" · "}{sel.order.length} names · {p.listName}
              </div>
            </div>
            <div className="ml-auto flex items-center gap-1.5">
              <Hinted id="wr-hist-compare"><Button size="sm" variant="outline" className="h-7 px-2 text-[11px] gap-1" disabled={p.compareId === sel.id} onClick={() => p.onCompare(sel.id)} data-testid="wr-hist-compare">
                <GitCompare className="w-3 h-3" />{p.compareId === sel.id ? "Comparing" : "Compare against this"}
              </Button></Hinted>
              <Hinted id="wr-hist-restore"><Button size="sm" variant="outline" className="h-7 px-2 text-[11px] gap-1" onClick={() => { if (window.confirm(`Replace your current order with the order from "${sel.name}"? Your calls are not changed.`)) p.onLoadOrder(sel); }} data-testid="wr-hist-restore">
                <RotateCcw className="w-3 h-3" />Load this order
              </Button></Hinted>
              <Hinted id="wr-hist-csv"><Button size="sm" variant="outline" className="h-7 px-2 text-[11px] gap-1" onClick={exportSnapshot} data-testid="wr-hist-csv"><Download className="w-3 h-3" />CSV</Button></Hinted>
              <Hinted id="wr-hist-delete"><Button size="sm" variant="outline" className="h-7 px-2 text-[11px] gap-1 text-destructive" onClick={() => { if (window.confirm(`Delete the snapshot "${sel.name}"? This can't be undone.`)) { p.onDelete(sel.id); setSelId(""); } }} data-testid="wr-hist-delete"><Trash2 className="w-3 h-3" /></Button></Hinted>
            </div>
          </div>

          <div className="border border-border rounded overflow-auto max-h-[60vh]" data-scroll-table="">
            <ColumnFilterBar cf={cf} shown={shown.length} total={rows.length} className="px-2 py-1 border-b border-border bg-card/30" />
            <table className="w-full text-xs" data-testid="wr-hist-table">
              <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card text-[10px] text-muted-foreground">
                <tr>
                  <th className="text-right p-1.5 align-bottom w-16" data-testid="wr-hist-col-then"><SortHeader label="Rank then" columnKey="then" sort={sort} align="right" hint={WR_HINTS["wr-hist-col-then"]} hintId="wr-hist-col-then" filter={<ColumnFilterButton cf={cf} columnKey="then" rows={rows} />} /></th>
                  <th className="text-left p-1.5 align-bottom" data-testid="wr-hist-col-ticker"><SortHeader label="Ticker" columnKey="ticker" sort={sort} hint={WR_HINTS["wr-hist-col-ticker"]} hintId="wr-hist-col-ticker" filter={<ColumnFilterButton cf={cf} columnKey="ticker" rows={rows} />} /></th>
                  <th className="text-left p-1.5 align-bottom" data-testid="wr-hist-col-name"><SortHeader label="Name" columnKey="name" sort={sort} hint={WR_HINTS["wr-hist-col-name"]} hintId="wr-hist-col-name" filter={<ColumnFilterButton cf={cf} columnKey="name" rows={rows} />} /></th>
                  <th className="text-right p-1.5 align-bottom" data-testid="wr-hist-col-now"><SortHeader label="Rank now" columnKey="now" sort={sort} align="right" hint={WR_HINTS["wr-hist-col-now"]} hintId="wr-hist-col-now" filter={<ColumnFilterButton cf={cf} columnKey="now" rows={rows} />} /></th>
                  <th className="text-right p-1.5 pr-3 align-bottom" data-testid="wr-hist-col-delta"><SortHeader label="Places moved since" columnKey="delta" sort={sort} align="right" hint={WR_HINTS["wr-hist-col-delta"]} hintId="wr-hist-col-delta" filter={<ColumnFilterButton cf={cf} columnKey="delta" rows={rows} />} /></th>
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.ticker} className="border-t border-border/40" data-testid={`wr-hist-row-${r.ticker}`}>
                    <td className="p-1.5 text-right font-mono">{r.then}</td>
                    <td className="p-1.5 font-mono font-semibold whitespace-nowrap">{r.ticker}<OpenInChartsButton ticker={r.ticker} source="Weekly Ranks" className="ml-1.5" testId={`wr-hist-open-charts-${r.ticker}`} /></td>
                    <td className="p-1.5 text-muted-foreground truncate max-w-[240px]">{p.nameOf(r.ticker)}</td>
                    <td className="p-1.5 text-right font-mono">{r.now ?? "—"}</td>
                    <td className={`p-1.5 pr-3 text-right font-mono ${r.now == null ? "text-amber-400" : r.delta == null ? "text-muted-foreground" : r.delta > 0 ? "text-emerald-400" : r.delta < 0 ? "text-rose-400" : "text-muted-foreground"}`} data-testid={`wr-hist-delta-${r.ticker}`}>
                      {r.now == null ? "Dropped" : r.delta == null ? "—" : r.delta > 0 ? `+${r.delta}` : r.delta}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {cmp && cmp.entered.length > 0 && (
            <div className="text-[11px] text-muted-foreground">Ranked now but not in this snapshot: <span className="font-mono">{cmp.entered.join(", ")}</span></div>
          )}

          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mb-1">Calls in force then ({snapCalls.length})</div>
            <div className="space-y-0.5" data-testid="wr-hist-calls">
              {snapCalls.length === 0 && <div className="text-[11px] text-muted-foreground">This snapshot holds no calls.</div>}
              {snapCalls.map((c) => (
                <div key={`${c.kind}:${c.a}:${c.b}`} className="flex items-baseline gap-2 text-[11px]" data-testid={`wr-hist-call-${c.a}-${c.b}`}>
                  <span className={`font-mono ${c.kind === "tie" ? "text-violet-300" : ""}`}><b>{c.a}</b> {c.kind === "pin" ? "▸" : "≈"} {c.b}</span>
                  <span className="text-[10px] text-muted-foreground whitespace-nowrap">{c.inferred ? `by ${fmtDate(c.date)}` : fmtDate(c.date)}</span>
                  {c.note && <span className="text-[10px] text-muted-foreground truncate">— {c.note}</span>}
                </div>
              ))}
            </div>
          </div>
        </>)}
      </div>

      {/* ── Pair lookup + call log ────────────────────────────────────────── */}
      <div className="w-[340px] border-l border-border flex flex-col min-h-0">
        <div className="p-2 border-b border-border space-y-1.5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Pair lookup</div>
          <div className="flex items-center gap-1">
            {nameSel(pairA, setPairA, "wr-hist-pair-a")}
            <span className="text-muted-foreground text-[11px]">vs</span>
            {nameSel(pairB, setPairB, "wr-hist-pair-b")}
          </div>
          {ph && (
            <div className="space-y-1.5 text-[11px] max-h-[38vh] overflow-auto" data-testid="wr-hist-pair-result">
              <div className="text-foreground" data-testid="wr-hist-pair-now">{pairNow}</div>
              {ph.events.length > 0 && (
                <div>
                  <div className="text-[10px] text-muted-foreground">Calls on record</div>
                  {ph.events.map((e, i) => (
                    <div key={i} className="flex gap-1.5 text-[10.5px]" data-testid="wr-hist-pair-event">
                      <span className="text-muted-foreground whitespace-nowrap">{fmtWhen(e.at)}</span>
                      <span className="font-mono">{callText(e)}</span>
                      <span className="text-muted-foreground">{eventVerb(e)}</span>
                    </div>
                  ))}
                </div>
              )}
              {ph.snapshots.length > 0 && (
                <div>
                  <div className="text-[10px] text-muted-foreground">In each snapshot</div>
                  {ph.snapshots.map((s) => {
                    const aFirst = s.rankA != null && s.rankB != null && s.rankA < s.rankB;
                    const bFirst = s.rankA != null && s.rankB != null && s.rankB < s.rankA;
                    return (
                      <div key={s.id} className="flex gap-1.5 text-[10.5px]" data-testid={`wr-hist-pair-snap-${s.id}`}>
                        <span className="text-muted-foreground whitespace-nowrap w-[84px]">{fmtDate(s.date)}</span>
                        <span className="font-mono">
                          <span className={aFirst ? "font-bold text-foreground" : ""}>{pairA} {s.rankA ? `#${s.rankA}` : "—"}</span>
                          {" vs "}
                          <span className={bFirst ? "font-bold text-foreground" : ""}>{pairB} {s.rankB ? `#${s.rankB}` : "—"}</span>
                        </span>
                        {s.call && <span className="text-cyan-300">{s.call === "a>b" ? `${pairA} ▸ ${pairB}` : s.call === "b>a" ? `${pairB} ▸ ${pairA}` : "tie"}</span>}
                      </div>
                    );
                  })}
                </div>
              )}
              {ph.events.length === 0 && ph.snapshots.every((s) => s.rankA == null || s.rankB == null) && (
                <div className="text-[10.5px] text-muted-foreground">Nothing on record for this pair yet.</div>
              )}
            </div>
          )}
        </div>
        <div className="p-2 flex items-center gap-1 border-b border-border">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mr-auto">Call log ({p.log.length})</span>
          <Hinted id="wr-hist-log-filter"><Input value={logFilter} onChange={(e) => setLogFilter(e.target.value)} placeholder="Ticker or note…" className="h-6 w-28 text-[11px]" data-testid="wr-hist-log-filter" /></Hinted>
          <Hinted id="wr-hist-log-csv"><Button size="sm" variant="outline" className="h-6 px-1.5 text-[11px] gap-1" onClick={exportLog} disabled={!logRows.length} data-testid="wr-hist-log-csv"><Download className="w-3 h-3" />CSV</Button></Hinted>
        </div>
        <div className="flex-1 overflow-auto p-2 space-y-1" data-testid="wr-hist-log">
          {p.log.length === 0 && <div className="text-[11px] text-muted-foreground">Calls are logged here as you make, retract or lose them (from today on).</div>}
          {logRows.slice(0, LOG_SHOW).map((e, i) => (
            <div key={`${e.at}-${i}`} className="text-[10.5px] leading-snug" data-testid="wr-hist-log-row">
              <div className="flex gap-1.5">
                <span className="text-muted-foreground whitespace-nowrap">{fmtWhen(e.at)}</span>
                <span className={`font-mono ${e.op === "remove" ? "line-through text-muted-foreground" : e.kind === "tie" ? "text-violet-300" : ""}`}>{callText(e)}</span>
              </div>
              <div className="pl-2 text-muted-foreground">{eventVerb(e)}{e.note ? ` — ${e.note}` : ""}</div>
            </div>
          ))}
          {logRows.length > LOG_SHOW && <div className="text-[10px] text-muted-foreground">Showing the newest {LOG_SHOW} of {logRows.length}. CSV has them all.</div>}
        </div>
      </div>
    </div>
  );
}
