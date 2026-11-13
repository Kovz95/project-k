// Group calls panel for the Performance views (docs/perf-group-calls-plan.md): one relative score
// per name (supplied by the view) rolled up by classification level — which groups stand out,
// with the breadth / permutation / FDR / leave-one-out rules of lib/groupScoreCalls — plus a
// walk-forward Validate (lib/perfGroupScores, worker). Seasonal Patterns keeps its own
// window-vote panel (components/seasonal/SeasonalGroupCalls).
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ChevronDown, ChevronUp, Download, FlaskConical, Loader2, X } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { getTickers } from "@/lib/dataService";
import { getClassTaxonomy } from "@/lib/classTaxonomy";
import { groupScoreCalls, type GSResult, type GSRow } from "@/lib/groupScoreCalls";
import type { PGOutcome, PGValidateResult } from "@/lib/perfGroupScores";
import { runPerfGroupValidation } from "@/lib/perfGroupRun";
import { Hinted, HintExplainer } from "@/components/Hinted";
import { downloadCsv } from "@/components/valuation/AttributionLens";
import "@/lib/hints/perfGroupCalls";

const fmtOutcome = (st: PGOutcome) => (st.n ? `${st.n} · hit ${st.hit.toFixed(0)}% · ${st.mean >= 0 ? "+" : ""}${st.mean.toFixed(2)}%${st.t != null ? ` (t ${st.t.toFixed(1)})` : ""}` : "—");

function ValidateBlock({ v, what }: { v: PGValidateResult; what: string }) {
  const c = v.byStatus.call.real, p1 = v.byStatus.call.p1, p2 = v.byStatus.call.p2;
  const verdict = !c.n ? "No past calls to score." :
    c.t != null && c.t >= 2 && c.mean > Math.max(p1.mean || 0, p2.mean || 0) ? "Past calls came true and beat both placebos." :
    c.t != null && c.t >= 2 ? "Past calls made money, but a placebo did about as well: the edge is not specific to the call." :
    "Past calls did not reliably come true (|t| < 2): read the panel as where the evidence clusters, not a forecast.";
  return (
    <div className="mt-2 border-t border-border/50 pt-1 text-[10px]" data-testid="pgc-validate">
      <div className="font-semibold text-[11px]">Walk-forward check <span className="font-normal text-muted-foreground">· {v.checks} checks, {v.first} → {v.last} · each check sees only earlier data · outcome = {what}, signed by the call's direction</span></div>
      <table className="mt-1" data-testid="pgc-validate-table">
        <thead><tr className="text-muted-foreground text-left"><th className="px-1.5"></th><th className="px-1.5">Real (n · hit · mean)</th><th className="px-1.5">{v.placebos[0]}</th><th className="px-1.5">{v.placebos[1]}</th></tr></thead>
        <tbody>{(["call", "lean"] as const).map((k) => (
          <tr key={k}><td className="px-1.5 font-semibold">{k === "call" ? "Calls" : "Leans"}</td><td className="px-1.5">{fmtOutcome(v.byStatus[k].real)}</td><td className="px-1.5">{fmtOutcome(v.byStatus[k].p1)}</td><td className="px-1.5">{fmtOutcome(v.byStatus[k].p2)}</td></tr>
        ))}</tbody>
      </table>
      <div className="text-muted-foreground mt-1" data-testid="pgc-validate-verdict">{verdict} t-stats over check dates.</div>
      {v.examples.length > 0 && <div className="text-muted-foreground mt-1">Recent calls: {v.examples.slice(-6).map((e) => `${e.date} ${e.group} ${e.direction === "out" ? "▲" : "▼"} ${e.outcome >= 0 ? "+" : ""}${e.outcome.toFixed(1)}%`).join(" · ")}</div>}
    </div>
  );
}

function Card({ r, levelLabel, fmt, open, onToggle }: { r: GSRow; levelLabel: string; fmt: (x: number) => string; open: boolean; onToggle: () => void }) {
  const out = r.direction === "out", lean = r.status === "lean";
  return (
    <div onClick={onToggle} data-testid={`pgc-card-${r.direction}-${r.group.replace(/[^A-Za-z0-9]+/g, "_")}`}
      className={`border rounded px-2 py-1.5 text-[10px] cursor-pointer ${lean ? "border-border opacity-70" : out ? "border-emerald-500/50 bg-emerald-500/[0.06]" : "border-rose-500/50 bg-rose-500/[0.06]"}`}>
      <div className="flex items-baseline gap-1.5 flex-wrap">
        <span className={`font-semibold text-[11px] ${out ? "text-emerald-300" : "text-rose-300"}`}>{r.group}</span>
        <span className="text-muted-foreground">({levelLabel})</span>
        <span className="font-semibold">{out ? "outperform" : "underperform"}</span>
        {lean && <span className="text-amber-400">lean — could be chance</span>}
      </div>
      <div className="text-muted-foreground mt-0.5">mean {fmt(r.mean)} vs pool {fmt(r.poolMean)} · {r.n} of {r.members} names · {Math.round(r.onSide * 100)}% on its side · q {Number.isFinite(r.q) ? r.q.toFixed(3) : "—"}</div>
      {open && <div className="mt-1 border-t border-border/50 pt-1" data-testid="pgc-card-detail">{r.names.map((n) => `${n.name} ${fmt(n.score)}`).join(" · ")}</div>}
    </div>
  );
}

export interface PerfGroupCallsProps {
  /** e.g. "in December" — completes "These groups have beaten the rest of scope …". */
  title: string;
  /** One relative score per name (null while loading). */
  scores: Map<string, number> | null;
  busy?: boolean;
  busyText?: string;
  scope: string[];
  fmtScore: (x: number) => string;
  /** What the score is, one line (shown under the header). */
  scoreNote: string;
  /** View-specific controls (e.g. this month / next month). */
  controls?: ReactNode;
  /** Worker message for the walk-forward check (null = not available yet), and the outcome's description. */
  validateMsg?: (Record<string, unknown> & { view: string }) | null;
  outcomeLabel?: string;
  /** Latest validation finding (with its date) for the honesty line. */
  finding?: string;
}

export function PerfGroupCalls({ title, scores, busy, busyText, scope, fmtScore, scoreNote, controls, validateMsg, outcomeLabel = "the group's excess return", finding }: PerfGroupCallsProps) {
  const tax = getClassTaxonomy();
  const [open, setOpen] = useState(true);
  const [level, setLevel] = useState("");
  const [openCard, setOpenCard] = useState<string | null>(null);
  const { data: tickers } = useQuery({ queryKey: ["pgc-tickers"], queryFn: getTickers, staleTime: 10 * 60_000 });
  const metas = useMemo(() => (tickers ?? []).map((t: any) => ({ ticker: t.ticker, ...Object.fromEntries(tax.keys.map((k) => [k, t[k]])) })), [tickers, tax]);
  const [res, setRes] = useState<GSResult | null>(null);
  useEffect(() => {
    if (!scores || !metas.length || !scope.length) { setRes(null); return; }
    const id = window.setTimeout(() => setRes(groupScoreCalls(scores, metas, scope, { levels: [...tax.keys].reverse() })), 0);
    return () => window.clearTimeout(id);
  }, [scores, metas, scope, tax]);
  const [val, setVal] = useState<PGValidateResult | null>(null);
  const [valBusy, setValBusy] = useState<[number, number] | null>(null);
  const [valErr, setValErr] = useState("");
  const [valCancel, setValCancel] = useState<(() => void) | null>(null);
  useEffect(() => { setVal(null); }, [validateMsg?.view]);
  const startValidate = () => {
    if (!validateMsg || !metas.length) return;
    setValErr(""); setValBusy([0, 1]);
    const job = runPerfGroupValidation({ ...validateMsg, metas, scope, levels: [...tax.keys].reverse() }, (d, t) => setValBusy([d, t]));
    setValCancel(() => job.cancel);
    job.promise.then(setVal).catch((e) => setValErr(String(e?.message ?? e))).finally(() => { setValBusy(null); setValCancel(null); });
  };

  const contrast = res?.levels.filter((l) => l.contrast).map((l) => l.level) ?? [];
  const lv = level && contrast.includes(level) ? level : contrast[0] ?? "";
  const cards = (dir: "out" | "under") => {
    if (!res) return [];
    const calls = res.rows.filter((r) => r.direction === dir && r.status === "call");
    const pick = calls.length ? calls : res.rows.filter((r) => r.direction === dir && r.status === "lean");
    const seen = new Set<string>();
    return pick.filter((r) => (seen.has(r.group) ? false : (seen.add(r.group), true))).slice(0, 3);
  };
  const table = res ? res.rows.filter((r) => r.level === lv) : [];
  const exportCsv = () => {
    if (!res) return;
    const head = "level,group,direction,status,mean,pool_mean,scored_names,members,on_side,p,q,note";
    const lines = res.rows.map((r) => [r.level, `"${r.group}"`, r.direction, r.status, r.mean.toFixed(4), r.poolMean.toFixed(4), r.n, r.members, r.onSide.toFixed(2), r.p.toFixed(4), Number.isFinite(r.q) ? r.q.toFixed(4) : "", `"${r.thinWhy ?? ""}"`].join(","));
    downloadCsv([`# performance group calls · ${title}`, head, ...lines].join("\n"), "performance_group_calls.csv");
  };
  const outs = cards("out"), unders = cards("under");

  return (
    <div className="border border-border rounded mx-3 my-2 bg-card/30" data-testid="pgc-panel">
      <div className="flex items-center gap-2 px-2 py-1 flex-wrap text-[10px]">
        <Hinted id="pgc-toggle"><button onClick={() => setOpen((v) => !v)} className="font-semibold text-[11px] inline-flex items-center gap-1" data-testid="pgc-toggle">{open ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}Group calls {title}</button></Hinted>
        <HintExplainer id="pgc-explain" />
        <span className="text-muted-foreground" data-testid="pgc-mode">{tax.isBics ? "BICS" : "FactSet"} levels</span>
        {controls}
        {busy && <span className="inline-flex items-center gap-1 text-muted-foreground" data-testid="pgc-busy"><Loader2 className="w-3 h-3 animate-spin" />{busyText ?? "Loading…"}</span>}
        <div className="flex-1" />
        {valBusy ? (
          <Hinted id="pgc-validate-cancel"><button onClick={() => { valCancel?.(); setValBusy(null); }} data-testid="pgc-validate-cancel" className="inline-flex items-center gap-1 px-1.5 py-0.5 border border-rose-500/50 rounded text-rose-300"><X className="w-3 h-3" />Stop ({valBusy[0]}/{valBusy[1]})</button></Hinted>
        ) : (
          <Hinted id="pgc-validate-run"><button onClick={startValidate} disabled={!validateMsg || !metas.length} data-testid="pgc-validate-run" className="inline-flex items-center gap-1 px-1.5 py-0.5 border border-border rounded hover:bg-muted disabled:opacity-40"><FlaskConical className="w-3 h-3" />Validate</button></Hinted>
        )}
        <Hinted id="pgc-export"><button onClick={exportCsv} disabled={!res} data-testid="pgc-export" className="inline-flex items-center gap-1 px-1.5 py-0.5 border border-border rounded hover:bg-muted disabled:opacity-40"><Download className="w-3 h-3" />CSV</button></Hinted>
      </div>
      {open && (
        <div className="px-2 pb-2">
          <div className="text-[10px] text-muted-foreground mb-1" data-testid="pgc-note">{scoreNote}{res ? ` · ${res.scored} names scored, ${res.tests} tests` : ""}</div>
          {res && (!outs.length && !unders.length ? (
            <div className="text-[10px] text-muted-foreground" data-testid="pgc-none">No group stands out {title}.</div>
          ) : (
            <div className="grid grid-cols-2 gap-1.5 max-w-[1100px]">
              <div className="space-y-1.5">{outs.map((r) => { const k = `${r.level}|${r.group}`; return <Card key={k} r={r} levelLabel={tax.label(r.level)} fmt={fmtScore} open={openCard === k} onToggle={() => setOpenCard(openCard === k ? null : k)} />; })}</div>
              <div className="space-y-1.5">{unders.map((r) => { const k = `${r.level}|${r.group}`; return <Card key={k} r={r} levelLabel={tax.label(r.level)} fmt={fmtScore} open={openCard === k} onToggle={() => setOpenCard(openCard === k ? null : k)} />; })}</div>
            </div>
          ))}
          {res && (
            <>
              <div className="mt-2 flex items-center gap-2 text-[10px] flex-wrap">
                <span className="font-semibold text-[11px]">Every group at</span>
                <div className="flex border border-border rounded">
                  {res.levels.map((l) => (
                    <Hinted key={l.level} id="pgc-level"><button disabled={!l.contrast} onClick={() => setLevel(l.level)} data-testid={`pgc-level-${l.level}`}
                      title={l.contrast ? `${l.groups} groups` : "Every scored name is in one group at this level — no contrast"}
                      className={`px-1.5 py-0.5 ${lv === l.level ? "bg-primary text-primary-foreground" : l.contrast ? "hover:bg-muted" : "text-muted-foreground/40"}`}>{tax.label(l.level)}</button></Hinted>
                  ))}
                </div>
                <span className="text-muted-foreground">calls need ≥ 3 scored names, ≥ 60% on their side, q ≤ 0.10 (FDR), and must not rest on one name or one other group</span>
              </div>
              <div className="overflow-x-auto mt-1">
                <table className="text-[10px] w-full" data-testid="pgc-table">
                  <thead><tr className="text-muted-foreground text-left">
                    <th className="px-1.5">Group</th><th className="px-1.5">Direction</th><th className="px-1.5">Status</th><th className="px-1.5 text-right">Mean</th><th className="px-1.5 text-right">Pool</th>
                    <th className="px-1.5 text-right">Names</th><th className="px-1.5 text-right">On side</th><th className="px-1.5 text-right">p</th><th className="px-1.5 text-right">q</th><th className="px-1.5">Note</th>
                  </tr></thead>
                  <tbody>{table.map((r, i) => (
                    <tr key={i} className={`border-t border-border/40 ${r.status === "thin" || r.status === "none" ? "text-muted-foreground" : ""}`} data-testid={`pgc-row-${r.group.replace(/[^A-Za-z0-9]+/g, "_")}`}>
                      <td className="px-1.5 font-semibold">{r.group}</td>
                      <td className={`px-1.5 ${r.direction === "out" ? "text-emerald-300" : r.direction === "under" ? "text-rose-300" : ""}`}>{r.direction === "out" ? "outperform" : r.direction === "under" ? "underperform" : "flat"}</td>
                      <td className={`px-1.5 ${r.status === "call" ? "font-semibold" : ""}`}>{r.status}</td>
                      <td className="px-1.5 text-right">{fmtScore(r.mean)}</td><td className="px-1.5 text-right">{fmtScore(r.poolMean)}</td>
                      <td className="px-1.5 text-right">{r.n}/{r.members}</td><td className="px-1.5 text-right">{Math.round(r.onSide * 100)}%</td>
                      <td className="px-1.5 text-right">{r.p.toFixed(3)}</td><td className="px-1.5 text-right">{Number.isFinite(r.q) ? r.q.toFixed(3) : "—"}</td>
                      <td className="px-1.5">{r.thinWhy ?? ""}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            </>
          )}
          {val ? <ValidateBlock v={val} what={outcomeLabel} /> : <div className="text-[10px] text-muted-foreground mt-1" data-testid="pgc-honesty">{finding ?? "Run Validate to check whether past calls came true (walk-forward, two placebos)."}</div>}
          {valErr && <div className="text-[10px] text-rose-400" data-testid="pgc-validate-error">{valErr}</div>}
        </div>
      )}
    </div>
  );
}
