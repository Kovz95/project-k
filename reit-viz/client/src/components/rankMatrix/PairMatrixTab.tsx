// Rank Matrix › Pairs: the four pair rankings side by side, one directional call per
// pair (lib/pairMatrix). Agreement = mean position (50 = no consensus), Split = how far
// apart the calls are, Conflict = rankings favouring different legs.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Download, Loader2, Play, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Hinted } from "@/components/Hinted";
import { ColHead } from "@/components/ColHead";
import { ValidateTable, type ValTestRow } from "@/components/ValidateTable";
import { GH } from "@/lib/columns/glossary";
import { RMX_HINTS } from "@/lib/hints/rankMatrix";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { usePersistedState } from "@/lib/persistedState";
import { PM_COLUMNS, buildPairMatrix, type PMColKey, type PMColumn, type PMRow } from "@/lib/pairMatrix";
import { listBookSnaps, colBook, colDisloc, colSeasonalPairs, colEarningsPairs, histDisloc, histSeasonalPairs, type BookSnapRef } from "@/lib/pairMatrixRun";
import { validatePairMatrix, pairFwdByMonth, type PMHist, type PMValidate } from "@/lib/pairMatrixValidate";
import { loadOhlc, monthEndDates, type RMName, type RMOhlc } from "@/lib/rankMatrixRun";
import { scopePairs } from "@/lib/pairEarnings";
import { pairKey, legsOf } from "@/lib/pairMatrix";
import { DirectionBadge, DIRECTION_HEADER, directionPairHint, directionSort, directionCsv } from "@/components/DirectionBadge";
import { useAbsDirection } from "@/lib/useAbsDirection";
import type { Hint } from "@/lib/hints/types";

type Peers = "subindustry" | "any";
type SortKey = PMColKey | "consensus" | "split" | "pair" | "chart";
type St = { status: "running" | "done" | "error"; done: number; total: number; error?: string };
const f1 = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? "—" : v.toFixed(0));
/** Diverging: leg A side blue, leg B side amber, intensity = distance from 50. */
const tint = (pos: number) => `hsla(${pos >= 50 ? 205 : 35}, 75%, 45%, ${Math.min(0.75, (Math.abs(pos - 50) / 50) * 0.75 + 0.05)})`;
/** Chart says on a pair row (docs/absolute-direction-plan.md §4, P3c): both legs' own-chart readings. */
const PAIR_DIR_HINT = directionPairHint("The consensus long leg / the other leg");
/** The consensus long leg first (A when there's no consensus). */
const legPair = (r: PMRow): [string, string] => { const l = r.consensus?.long ?? r.a; return [l, l === r.a ? r.b : r.a]; };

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
  // Validate: prices, pairs and histories stay in memory only.
  const pxRef = useRef<Map<string, RMOhlc> | null>(null);
  const pairsRef = useRef<Array<[string, string]>>([]);
  const [extra, setExtra] = useState<Partial<Record<PMColKey, PMHist>>>({});
  const [valBusy, setValBusy] = useState("");
  const [valErr, setValErr] = useState("");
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
    setExtra({}); setValErr(""); pairsRef.current = pairs;
    const px = await loadOhlc(names.filter((n) => legs.includes(n.ticker)), (_k, d, t) => prog("prices", d, t), isCancelled);
    pxRef.current = px;
    setState((s) => ({ ...s, prices: { status: "done", done: px.size, total: legs.length } }));
    if (!cancel.current) await Promise.all([early, settle("disloc", colDisloc(px, pairs, prog, isCancelled)), settle("seasonal", colSeasonalPairs(px, pairs, prog, isCancelled))]);
    setRunning(false);
  };

  const colList = useMemo(() => PM_COLUMNS.map((c) => cols[c.k]).filter((c): c is PMColumn => !!c), [cols]);
  const rows = useMemo(() => buildPairMatrix(colList, 1), [colList]);
  // Chart says: each leg's own-chart up / down (absolute) — lib/useAbsDirection.
  const { get: dirOf } = useAbsDirection(useMemo(() => names.map((n) => n.ticker), [names]));
  /** The pair's chart spread: consensus-long score minus the other leg's (null when a leg has no reading). */
  const chartSpread = useCallback((r: PMRow): number | null => {
    const [l, s] = legPair(r); const a = directionSort(dirOf(l)), b = directionSort(dirOf(s));
    return a == null || b == null ? null : a - b;
  }, [dirOf]);
  const shown = useMemo(() => {
    const v = rows.filter((r) => r.have >= minHave && (!onlyConflict || r.conflict));
    const key = (r: PMRow): number | string | null => sort.k === "pair" ? r.key : sort.k === "consensus" ? r.consensus?.strength ?? null : sort.k === "split" ? r.split : sort.k === "chart" ? chartSpread(r) : r.cells[sort.k] ? Math.abs(r.cells[sort.k]!.pos - 50) : null;
    return v.sort((a, b) => { const x = key(a), y = key(b); if (x == null && y == null) return 0; if (x == null) return 1; if (y == null) return -1; return (x < y ? -1 : x > y ? 1 : 0) * sort.dir; });
  }, [rows, minHave, onlyConflict, sort, chartSpread]);
  const th = (k: SortKey, label: string, title: string | Hint, sub?: React.ReactNode) => (
    <th key={k} className="px-1.5 text-right align-bottom font-normal whitespace-normal cursor-pointer select-none hover:text-foreground" onClick={() => setSort((s) => ({ k, dir: s.k === k ? (-s.dir as 1 | -1) : k === "pair" ? 1 : -1 }))} data-testid={`rmxp-sort-${k}`} data-col={k}>
      <div><ColHead col={k} align="right" hintId={`rmxp-col-${k}`} hint={title} label={<>{label}{sort.k === k ? (sort.dir < 0 ? " ▼" : " ▲") : ""}</>} /></div>{sub}
    </th>
  );
  const csv = () => {
    const head = ["pair", "consensus_long", "consensus_strength", "split", "conflict", "chart_says_long", "chart_says_short", ...PM_COLUMNS.flatMap((c) => [`${c.k}_long`, `${c.k}_strength_pct`, `${c.k}_reading`])];
    const q = (s: string) => `"${s.replace(/"/g, '""')}"`;
    const lines = shown.map((r) => [`${r.a}/${r.b}`, r.consensus?.long ?? "", f1(r.consensus?.strength), f1(r.split), r.conflict ? "yes" : "", ...legPair(r).map((t) => q(directionCsv(dirOf(t)))), ...PM_COLUMNS.flatMap((c) => { const x = r.cells[c.k]; return x ? [x.long, x.strengthPct.toFixed(0), q(x.text)] : ["", "", ""]; })].join(","));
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
            const label = k === "prices" ? "Prices" : PM_COLUMNS.find((c) => c.k === k)!.head;
            return <span key={k} className={`px-1.5 py-0.5 rounded border ${s.status === "done" ? "border-emerald-500/40 text-emerald-300" : s.status === "error" ? "border-rose-500/40 text-rose-300" : "border-border text-muted-foreground"}`} title={(s as St).error ?? ""} data-testid={`rmxp-status-${k}`}>{s.status === "running" && <Loader2 className="inline w-3 h-3 animate-spin mr-0.5" />}{label}{s.status === "running" && s.total ? ` ${s.done}/${s.total}` : ""}{s.status === "done" && k !== "prices" ? ` ${cols[k as PMColKey]?.calls.size ?? 0}` : ""}{s.status === "done" && k === "prices" ? ` ${s.done}/${s.total}` : ""}{s.status === "error" ? " failed" : ""}</span>;
          })}
          {cols.book?.note && <span className="text-muted-foreground">· Pair Book: {cols.book.note}</span>}
        </div>
      )}
      {ranKey && ranKey !== runKey && !running && <div className="text-[11px] text-muted-foreground">Pairs or snapshot changed — rank again.</div>}
      {!running && cols.disloc && cols.seasonal && cols.earnings && (
        <PairValidateBlock cols={cols} extra={extra} px={pxRef.current} minHave={minHave} busy={valBusy} err={valErr}
          onCancel={() => { cancel.current = true; setValBusy(""); }}
          onRun={async () => {
            const px = pxRef.current; if (!px) return;
            cancel.current = false; setValErr("");
            try {
              const asOfs = monthEndDates(px, 5), next = { ...extra };
              if (!next.disloc) { setValBusy("disloc history"); next.disloc = await histDisloc(px, pairsRef.current, asOfs, (_k, d, t) => setValBusy(`disloc history ${d}/${t} pairs`), () => cancel.current); }
              if (!next.seasonal && !cancel.current) { setValBusy("seasonal history"); next.seasonal = await histSeasonalPairs(px, pairsRef.current, asOfs, () => {}); }
              if (!cancel.current) setExtra(next);
            } catch (e: any) { if (!cancel.current) setValErr(e?.message ?? "Validate failed"); }
            finally { setValBusy(""); }
          }} />
      )}
      <div className="text-[10px] text-muted-foreground leading-snug">
        Each ranking makes a call on which leg to own. A cell shows the leg it favours and how strong that call is <b>within that ranking</b> (percentile of its strength) — <span style={{ color: "hsl(205,75%,60%)" }}>blue</span> = favours the first leg, <span style={{ color: "hsl(35,75%,60%)" }}>amber</span> = the second. <b>Consensus long</b> = the average call (equal weight; strength 0 = the rankings cancel out). <b>Disagreement</b> = how far apart the calls are; <b>conflict</b> = at least one ranking favours each leg. <b>Backtest t</b> under a header = that ranking's own walk-forward test where it comes free; none is a proven edge.
      </div>
      {rows.length > 0 && (
        <div className="overflow-auto max-h-[70vh] border border-border/40 rounded">
          <table className="text-[11px] font-mono w-full" data-testid="rmxp-table">
            <thead className="sticky top-0 bg-card text-muted-foreground text-[10px] z-20 [&_th]:bg-card"><tr>
              <th className="px-1.5 text-left align-bottom font-normal cursor-pointer select-none hover:text-foreground" onClick={() => setSort((s) => ({ k: "pair", dir: s.k === "pair" ? (-s.dir as 1 | -1) : 1 }))} data-testid="rmxp-sort-pair" data-col="pair"><ColHead col="pair" hintId="rmxp-col-pair" hint={RMX_HINTS["rmxp-col-pair"]} label={<>Pair{sort.k === "pair" ? (sort.dir < 0 ? " ▼" : " ▲") : ""}</>} /></th>
              {th("consensus", "Consensus long (strength 0–100)", "The leg the average call favours, and how strongly (0–100). The small number = rankings calling.")}
              {th("split", "Disagreement", "Max − min call position: high = the rankings point at different legs. (Not the same as Split on the Stocks tab.)")}
              {th("chart", DIRECTION_HEADER, PAIR_DIR_HINT)}
              {PM_COLUMNS.map((c) => {
                const col = cols[c.k];
                return th(c.k, c.head, `${c.label}: ${c.reads}.\nBacktest t (small line below): ${col?.t == null ? col?.tNote ?? "—" : `t ${col.t.toFixed(2)} (${col.tNote})`} — that ranking's own walk-forward Validate t.`,
                  <div className={`text-[9px] font-normal ${col?.t != null && Math.abs(col.t) >= 2 ? "text-foreground font-semibold" : "opacity-60"}`} data-testid={`rmxp-t-${c.k}`}>{col ? (col.t == null ? "Backtest t —" : `Backtest t ${col.t.toFixed(2)}`) : ""}</div>);
              })}
              <th />
            </tr></thead>
            <tbody>
              {shown.slice(0, 2000).map((r) => (
                <tr key={r.key} className="border-t border-border/30 hover:bg-accent/20" data-testid={`rmxp-row-${r.a}-${r.b}`}>
                  <td className="px-1.5 font-bold whitespace-nowrap">{r.a} / {r.b}{r.conflict ? <span className="ml-1 text-[9px] text-amber-400" title="Rankings favour different legs">⇄</span> : null}</td>
                  <td className="px-1.5 text-right whitespace-nowrap" style={r.agreement != null ? { background: tint(r.agreement) } : undefined}>{r.consensus ? <>long <b>{r.consensus.long}</b> {r.consensus.strength.toFixed(0)}<span className="text-[9px] text-muted-foreground"> · {r.have}</span></> : "—"}</td>
                  <td className="px-1.5 text-right">{f1(r.split)}</td>
                  {(() => { const [l, s] = legPair(r); const key = `${r.a}-${r.b}`; return (
                    <td className="px-1.5 text-right whitespace-nowrap" data-testid={`rmxp-chart-says-${key}`} data-spread={chartSpread(r) ?? ""}>
                      <span className="text-muted-foreground">{l}</span> <DirectionBadge cell={dirOf(l)} compact days={false} testId={`rmxp-chart-says-long-${key}`} />
                      <span className="text-muted-foreground"> / {s}</span> <DirectionBadge cell={dirOf(s)} compact days={false} testId={`rmxp-chart-says-short-${key}`} />
                    </td>); })()}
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

const H = 21;
function PairValidateBlock({ cols, extra, px, minHave, busy, err, onRun, onCancel }: {
  cols: Partial<Record<PMColKey, PMColumn>>; extra: Partial<Record<PMColKey, PMHist>>; px: Map<string, RMOhlc> | null;
  minHave: number; busy: string; err: string; onRun: () => void; onCancel: () => void;
}) {
  const hists = useMemo(() => {
    const h: Partial<Record<PMColKey, PMHist>> = {};
    if (extra.disloc) h.disloc = extra.disloc;
    if (extra.seasonal) h.seasonal = extra.seasonal;
    if (cols.earnings?.hist) h.earnings = cols.earnings.hist;
    return h;
  }, [cols, extra]);
  const ready = !!(hists.disloc && hists.seasonal && hists.earnings);
  const val = useMemo<PMValidate | null>(() => {
    if (!ready || !px) return null;
    const keys = new Set<string>(); for (const hh of Object.values(hists)) for (const m of hh!.values()) for (const k of m.keys()) keys.add(k);
    const yms = [...hists.earnings!.keys(), ...hists.seasonal!.keys()].sort();
    const since = yms.length ? yms[0] : "0000-00";
    return validatePairMatrix(hists, pairFwdByMonth(px, [...keys], H, since), H, Math.min(minHave, 3));
  }, [ready, hists, px, minHave]);
  const pct = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`);
  const f2 = (v: number | null | undefined, d = 2) => (v == null || !Number.isFinite(v) ? "—" : v.toFixed(d));
  const c = val?.consensus;
  const best = val ? [...val.columns].filter((x) => x.trade.t != null).sort((a, b) => Math.abs(b.trade.t!) - Math.abs(a.trade.t!))[0] : null;
  const short = (k: PMColKey) => PM_COLUMNS.find((x) => x.k === k)!.head;
  const verdict = !c || c.t == null ? "Too few pairs with calls to judge." :
    c.t >= 2 ? `Trading the consensus paid: long the favoured leg ${pct(c.mean)} per ${H} days (t ${f2(c.t)}).${best && Math.abs(best.trade.t!) > c.t ? ` But ${short(best.k)} alone did better (t ${best.trade.t!.toFixed(2)}).` : ""}`
    : c.t <= -2 ? `The consensus was WRONG: long the favoured leg ${pct(c.mean)} per ${H} days (t ${f2(c.t)}) — fading it would have paid.`
    : `Trading the consensus didn't reach significance: ${pct(c.mean)} per ${H} days (t ${f2(c.t)}).${best && Math.abs(best.trade.t!) > Math.abs(c.t) ? ` ${short(best.k)} alone: ${pct(best.trade.mean)} (t ${best.trade.t!.toFixed(2)}).` : best && c.t > Math.abs(best.trade.t!) ? ` It did beat every single ranking (best: ${short(best.k)} t ${best.trade.t!.toFixed(2)}) — a lead to watch, not a proven edge.` : " Combining the pair rankings didn't create an edge."}${(val!.ic.t ?? 0) >= 2 ? ` The consensus position's IC reached t ${val!.ic.t!.toFixed(2)} — one of nine tests here, so treat it as a lead too.` : ""}`;
  const row = (label: string, s: { mean: number | null; t: number | null; hit: number | null; months: number; perMonth: number }, kind: "ic" | "ret", what: string, id: string, bold = false): ValTestRow => ({
    testId: `rmxp-val-${id}`, test: label.replace(/ \(IC\)$/, ""), unit: kind === "ic" ? "corr" : "%", unitNote: kind === "ic" ? undefined : `per ${H}d`,
    mean: s.mean, t: s.t, pctPos: s.hit, perPeriod: s.perMonth, n: s.months, what, bold,
  });
  return (
    <div className="border border-border/40 rounded p-2 space-y-1" data-testid="rmxp-validate">
      <div className="flex items-center gap-2 flex-wrap text-[10px] text-muted-foreground">
        <span className="font-semibold text-foreground text-[11px]">Validate the consensus</span>
        <span>— at each month-end over 5y, Disloc reversion, Seasonal pairs and Relative earnings rebuilt from data up to that date only; the consensus exactly as above; outcome = the favoured leg minus the other over the next {H} days. The Pair Book is left out: it has no history, only your saved snapshots. t is Newey-West on the monthly series.</span>
        {!ready && !busy && <Hinted id="rmxp-val-run"><Button size="sm" className="h-6 text-[10px] gap-1" onClick={onRun} data-testid="rmxp-val-run"><Play className="w-3 h-3" /> Validate (builds the Disloc and Seasonal histories)</Button></Hinted>}
        {busy && <span className="inline-flex items-center gap-1" data-testid="rmxp-val-busy"><Loader2 className="w-3 h-3 animate-spin" /> {busy} <button type="button" className="underline" onClick={onCancel}>cancel</button></span>}
      </div>
      {err && <div className="text-[11px] text-rose-400">{err}</div>}
      {val && (
        <>
          <div className="text-[11px]" data-testid="rmxp-val-verdict"><b>{verdict}</b></div>
          <ValidateTable testId="rmxp-val-table" showPctPos periods="months" tNote="Newey–West on the monthly series"
            perPeriod={{ label: "Pairs per month", hint: "Average number of pairs behind each month's value." }}
            n={{ label: "Month-ends", hint: GH.sampleSize("month-ends in the test").does }}
            rows={[
              row(`Long the consensus leg (≥ ${Math.min(minHave, 3)} calls)`, val.consensus, "ret", `the favoured leg minus the other over ${H} days, pairs with at least ${Math.min(minHave, 3)} rankings calling`, "consensus", true),
              row("… any number of calls", val.consensusAll, "ret", "the same, every pair with at least one call", "consensus-all"),
              row("Consensus position (IC)", val.ic, "ic", "how far the average call leans vs the pair's forward move (both orientations)", "ic"),
              row("… strongest third of consensus", val.strong, "ret", "only the pairs whose rankings lean hardest", "strong"),
              row("… pairs where the rankings agree", val.agreeing, "ret", "no ranking favours the other leg", "agreeing"),
              row("… pairs in conflict", val.conflicted, "ret", "at least one ranking favours each leg", "conflicted"),
              ...val.columns.map((x) => row(`${PM_COLUMNS.find((q) => q.k === x.k)!.label} alone`, x.trade, "ret", "long the leg that ranking favours, every pair it calls", `col-${x.k}`)),
            ]} />
          <div className="text-[10px] text-muted-foreground">{val.decisions.toLocaleString()} pair-months over {val.months} month-ends. Pairs share legs, so a month's pairs aren't independent — t is on the monthly series. Nine tests here: one |t| ≥ 2 can be luck.</div>
        </>
      )}
    </div>
  );
}
