// Rank Matrix › Pairs: the four pair rankings side by side, one directional call per
// pair (lib/pairMatrix). Agreement = mean position (50 = no consensus), Split = how far
// apart the calls are, Conflict = rankings favouring different legs.
import { useEffect, useMemo, useRef, useState } from "react";
import { Download, Loader2, Play, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Hinted } from "@/components/Hinted";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { usePersistedState } from "@/lib/persistedState";
import { PM_COLUMNS, buildPairMatrix, type PMColKey, type PMColumn, type PMRow } from "@/lib/pairMatrix";
import { listBookSnaps, colBook, colDisloc, colSeasonalPairs, colEarningsPairs, type BookSnapRef } from "@/lib/pairMatrixRun";
import { loadOhlc, type RMName } from "@/lib/rankMatrixRun";
import { scopePairs } from "@/lib/pairEarnings";
import { pairKey, legsOf } from "@/lib/pairMatrix";

type Peers = "subindustry" | "any";
type SortKey = PMColKey | "consensus" | "split" | "pair";
type St = { status: "running" | "done" | "error"; done: number; total: number; error?: string };
const f1 = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? "—" : v.toFixed(0));
/** Diverging: leg A side blue, leg B side amber, intensity = distance from 50. */
const tint = (pos: number) => `hsla(${pos >= 50 ? 205 : 35}, 75%, 45%, ${Math.min(0.75, (Math.abs(pos - 50) / 50) * 0.75 + 0.05)})`;

export function PairMatrixTab({ names }: { names: RMName[] }) {
  const [peers, setPeers] = usePersistedState<Peers>("reit-viz:rank-matrix:pair-peers", "subindustry");
  const [snaps, setSnaps] = useState<BookSnapRef[]>([]);
  const [snapId, setSnapId] = useState<string>("");
  useEffect(() => { void listBookSnaps().then((v) => { setSnaps(v); setSnapId((id) => id || v[0]?.id || ""); }); }, []);
  const snap = snaps.find((s) => s.id === snapId) ?? null;

  const inScope = useMemo(() => new Set(names.map((n) => n.ticker.toUpperCase())), [names]);
  const pairs = useMemo<Array<[string, string]>>(() => {
    const g = new Map(names.map((n) => [n.ticker, n.group]));
    const base = scopePairs(names.map((n) => n.ticker), peers === "any" ? undefined : (t) => g.get(t) ?? "");
    const have = new Set(base.map(([a, b]) => pairKey(a, b)));
    // Pair Book pairs in scope are always included, whatever the peer rule.
    if (snap) for (const k of snap.book.d) { const [l, s] = k.split(">"); if (l && s && inScope.has(l.toUpperCase()) && inScope.has(s.toUpperCase()) && !have.has(pairKey(l, s))) { have.add(pairKey(l, s)); base.push(legsOf(pairKey(l, s))); } }
    return base;
  }, [names, peers, snap, inScope]);

  const [cols, setCols] = useState<Partial<Record<PMColKey, PMColumn>>>({});
  const [state, setState] = useState<Record<string, St>>({});
  const [running, setRunning] = useState(false);
  const [ranKey, setRanKey] = useState("");
  const [sort, setSort] = usePersistedState<{ k: SortKey; dir: 1 | -1 }>("reit-viz:rank-matrix:pair-sort", { k: "consensus", dir: -1 });
  const [onlyConflict, setOnlyConflict] = usePersistedState("reit-viz:rank-matrix:pair-only-conflict", false);
  const [minHave, setMinHave] = usePersistedState("reit-viz:rank-matrix:pair-min-have", 2);
  const cancel = useRef(false);
  const runKey = `${pairs.length}|${names.map((n) => n.ticker).join(",")}|${snapId}`;

  const run = async () => {
    cancel.current = false; setRunning(true); setCols({}); setRanKey(runKey);
    setState({ prices: { status: "running", done: 0, total: names.length }, disloc: { status: "running", done: 0, total: 0 }, seasonal: { status: "running", done: 0, total: 0 }, earnings: { status: "running", done: 0, total: 0 } });
    const isCancelled = () => cancel.current;
    const prog = (k: string, done: number, total: number) => setState((s) => ({ ...s, [k]: { ...(s[k] ?? { status: "running" }), status: "running", done, total } }));
    const settle = (k: PMColKey, p: Promise<PMColumn>) => p.then((c) => { if (!cancel.current) { setCols((x) => ({ ...x, [k]: c })); setState((s) => ({ ...s, [k]: { ...s[k], status: "done" } })); } })
      .catch((e) => setState((s) => ({ ...s, [k]: { ...s[k], status: "error", error: String(e?.message ?? e) } })));
    setCols((x) => ({ ...x, book: colBook(snap, inScope) }));
    const early = settle("earnings", colEarningsPairs(names, pairs, prog, isCancelled));
    const legs = [...new Set(pairs.flat())];
    const px = await loadOhlc(names.filter((n) => legs.includes(n.ticker)), (_k, d, t) => prog("prices", d, t), isCancelled);
    setState((s) => ({ ...s, prices: { status: "done", done: px.size, total: legs.length } }));
    if (!cancel.current) await Promise.all([early, settle("disloc", colDisloc(px, pairs, prog, isCancelled)), settle("seasonal", colSeasonalPairs(px, pairs, prog, isCancelled))]);
    setRunning(false);
  };

  const colList = useMemo(() => PM_COLUMNS.map((c) => cols[c.k]).filter((c): c is PMColumn => !!c), [cols]);
  const rows = useMemo(() => buildPairMatrix(colList, 1), [colList]);
  const shown = useMemo(() => {
    const v = rows.filter((r) => r.have >= minHave && (!onlyConflict || r.conflict));
    const key = (r: PMRow): number | string | null => sort.k === "pair" ? r.key : sort.k === "consensus" ? r.consensus?.strength ?? null : sort.k === "split" ? r.split : r.cells[sort.k] ? Math.abs(r.cells[sort.k]!.pos - 50) : null;
    return v.sort((a, b) => { const x = key(a), y = key(b); if (x == null && y == null) return 0; if (x == null) return 1; if (y == null) return -1; return (x < y ? -1 : x > y ? 1 : 0) * sort.dir; });
  }, [rows, minHave, onlyConflict, sort]);
  const th = (k: SortKey, label: string, title: string, sub?: React.ReactNode) => (
    <th key={k} className="px-1.5 text-right whitespace-nowrap cursor-pointer select-none hover:text-foreground" title={title} onClick={() => setSort((s) => ({ k, dir: s.k === k ? (-s.dir as 1 | -1) : k === "pair" ? 1 : -1 }))} data-testid={`rmxp-sort-${k}`}>
      <div>{label}{sort.k === k ? (sort.dir < 0 ? " ▼" : " ▲") : ""}</div>{sub}
    </th>
  );
  const csv = () => {
    const head = ["pair", "consensus_long", "consensus_strength", "split", "conflict", ...PM_COLUMNS.flatMap((c) => [`${c.k}_long`, `${c.k}_strength_pct`, `${c.k}_reading`])];
    const q = (s: string) => `"${s.replace(/"/g, '""')}"`;
    const lines = shown.map((r) => [`${r.a}/${r.b}`, r.consensus?.long ?? "", f1(r.consensus?.strength), f1(r.split), r.conflict ? "yes" : "", ...PM_COLUMNS.flatMap((c) => { const x = r.cells[c.k]; return x ? [x.long, x.strengthPct.toFixed(0), q(x.text)] : ["", "", ""]; })].join(","));
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([[head.join(","), ...lines].join("\n")], { type: "text/csv" })); a.download = "rank_matrix_pairs.csv"; a.click();
  };

  return (
    <div className="space-y-2" data-testid="rmxp-tab">
      <div className="flex items-center gap-2 flex-wrap text-[11px] text-muted-foreground">
        <Hinted id="rmxp-peers"><label className="flex items-center gap-1">pairs
          <select value={peers} onChange={(e) => setPeers(e.target.value as Peers)} className="h-6 bg-background border border-border rounded text-[11px]" data-testid="rmxp-peers">
            <option value="subindustry">same sub-industry</option><option value="any">any two names</option>
          </select></label></Hinted>
        <span data-testid="rmxp-count">{pairs.length.toLocaleString()} pairs</span>
        <Hinted id="rmxp-snap"><label className="flex items-center gap-1">Pair Book
          <select value={snapId} onChange={(e) => setSnapId(e.target.value)} className="h-6 bg-background border border-border rounded text-[11px] max-w-[260px]" data-testid="rmxp-snap">
            {!snaps.length && <option value="">no saved Pair Book</option>}
            {snaps.map((s) => <option key={s.id} value={s.id}>{s.date}{s.presetLabel ? ` · ${s.presetLabel}` : ""} · {s.legs} legs</option>)}
          </select></label></Hinted>
        {running ? (
          <Hinted id="rmxp-cancel"><Button size="sm" variant="outline" className="h-7 text-[11px] gap-1" onClick={() => { cancel.current = true; setRunning(false); }} data-testid="rmxp-cancel"><Square className="w-3 h-3" /> Cancel</Button></Hinted>
        ) : (
          <Hinted id="rmxp-run"><Button size="sm" className="h-7 text-[11px] gap-1" disabled={!pairs.length || pairs.length > 20000} onClick={() => void run()} data-testid="rmxp-run"><Play className="w-3 h-3" /> Rank {pairs.length.toLocaleString()} pairs on all 4</Button></Hinted>
        )}
        <Hinted id="rmxp-min-have"><label className="flex items-center gap-1">show pairs with ≥
          <select value={minHave} onChange={(e) => setMinHave(+e.target.value)} className="h-6 bg-background border border-border rounded text-[11px]" data-testid="rmxp-min-have">{[1, 2, 3, 4].map((x) => <option key={x} value={x}>{x}</option>)}</select> calls</label></Hinted>
        <Hinted id="rmxp-only-conflict"><label className="flex items-center gap-1 cursor-pointer"><input type="checkbox" checked={onlyConflict} onChange={(e) => setOnlyConflict(e.target.checked)} data-testid="rmxp-only-conflict" />conflicts only (rankings favour different legs)</label></Hinted>
        {rows.length > 0 && <Hinted id="rmxp-csv"><Button size="sm" variant="outline" className="h-6 px-2 text-[10px] ml-auto" onClick={csv} data-testid="rmxp-csv"><Download className="w-3 h-3 mr-1" />CSV</Button></Hinted>}
      </div>
      {Object.keys(state).length > 0 && (
        <div className="flex items-center gap-1.5 flex-wrap text-[10px]" data-testid="rmxp-status">
          {["prices", "book", "disloc", "seasonal", "earnings"].map((k) => {
            const s = k === "book" ? (cols.book ? { status: "done" as const, done: 0, total: 0 } : null) : state[k]; if (!s) return null;
            const label = k === "prices" ? "Prices" : PM_COLUMNS.find((c) => c.k === k)!.short;
            return <span key={k} className={`px-1.5 py-0.5 rounded border ${s.status === "done" ? "border-emerald-500/40 text-emerald-300" : s.status === "error" ? "border-rose-500/40 text-rose-300" : "border-border text-muted-foreground"}`} title={(s as St).error ?? ""} data-testid={`rmxp-status-${k}`}>{s.status === "running" && <Loader2 className="inline w-3 h-3 animate-spin mr-0.5" />}{label}{s.status === "running" && s.total ? ` ${s.done}/${s.total}` : ""}{s.status === "done" && k !== "prices" ? ` ${cols[k as PMColKey]?.calls.size ?? 0}` : ""}{s.status === "done" && k === "prices" ? ` ${s.done}/${s.total}` : ""}{s.status === "error" ? " failed" : ""}</span>;
          })}
          {cols.book?.note && <span className="text-muted-foreground">· Pair Book: {cols.book.note}</span>}
        </div>
      )}
      {ranKey && ranKey !== runKey && !running && <div className="text-[11px] text-muted-foreground">Pairs or snapshot changed — rank again.</div>}
      <div className="text-[10px] text-muted-foreground leading-snug">
        Each ranking makes a call on which leg to own. A cell shows the leg it favours and how strong that call is <b>within that ranking</b> (percentile of its strength) — <span style={{ color: "hsl(205,75%,60%)" }}>blue</span> = favours the first leg, <span style={{ color: "hsl(35,75%,60%)" }}>amber</span> = the second. <b>Consensus</b> = the average call (equal weight; 0 = the rankings cancel out). <b>Split</b> = how far apart the calls are; <b>conflict</b> = at least one ranking favours each leg. Header t = that ranking's own walk-forward test where it comes free; none is a proven edge.
      </div>
      {rows.length > 0 && (
        <div className="overflow-auto max-h-[70vh] border border-border/40 rounded">
          <table className="text-[11px] font-mono w-full" data-testid="rmxp-table">
            <thead className="sticky top-0 bg-card text-muted-foreground text-[10px] z-10"><tr>
              <th className="px-1.5 text-left cursor-pointer" onClick={() => setSort((s) => ({ k: "pair", dir: s.k === "pair" ? (-s.dir as 1 | -1) : 1 }))} data-testid="rmxp-sort-pair">Pair</th>
              {th("consensus", "Consensus", "The leg the average call favours, and how strongly (0–100)")}
              {th("split", "Split", "Max − min call position: high = the rankings point at different legs")}
              {PM_COLUMNS.map((c) => {
                const col = cols[c.k];
                return th(c.k, c.short, `${c.label}: ${c.reads}.\nValidate: ${col?.t == null ? col?.tNote ?? "—" : `t ${col.t.toFixed(2)} (${col.tNote})`}`,
                  <div className={`text-[9px] font-normal ${col?.t != null && Math.abs(col.t) >= 2 ? "text-foreground font-semibold" : "opacity-60"}`} data-testid={`rmxp-t-${c.k}`}>{col ? (col.t == null ? "t —" : `t ${col.t.toFixed(2)}`) : ""}</div>);
              })}
              <th />
            </tr></thead>
            <tbody>
              {shown.slice(0, 2000).map((r) => (
                <tr key={r.key} className="border-t border-border/30 hover:bg-accent/20" data-testid={`rmxp-row-${r.a}-${r.b}`}>
                  <td className="px-1.5 font-bold whitespace-nowrap">{r.a} / {r.b}{r.conflict ? <span className="ml-1 text-[9px] text-amber-400" title="Rankings favour different legs">⇄</span> : null}</td>
                  <td className="px-1.5 text-right whitespace-nowrap" style={r.agreement != null ? { background: tint(r.agreement) } : undefined}>{r.consensus ? <>long <b>{r.consensus.long}</b> {r.consensus.strength.toFixed(0)}<span className="text-[9px] text-muted-foreground"> · {r.have}</span></> : "—"}</td>
                  <td className="px-1.5 text-right">{f1(r.split)}</td>
                  {PM_COLUMNS.map((c) => {
                    const x = r.cells[c.k];
                    return <td key={c.k} className="px-1.5 text-right whitespace-nowrap" style={x ? { background: tint(x.pos) } : undefined} title={x ? x.text : "no call"} data-testid={`rmxp-cell-${r.a}-${r.b}-${c.k}`}>{x ? <>{x.long} <span className="text-[9px] opacity-80">{x.strengthPct.toFixed(0)}</span></> : <span className="opacity-30">—</span>}</td>;
                  })}
                  <td className="px-1"><OpenInChartsButton ticker={`${r.a}/${r.b}`} source="Rank Matrix · Pairs" testId={`rmxp-chart-${r.a}-${r.b}`} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {rows.length > 0 && <div className="text-[10px] text-muted-foreground">{Math.min(shown.length, 2000)} of {shown.length} pairs shown ({rows.length} with any call).</div>}
    </div>
  );
}
