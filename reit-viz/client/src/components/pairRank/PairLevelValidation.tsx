// Pair-level walk-forward readout for the Pair Rank Validate tab (Pair Book, Phase 0).
// Answers: do the pair verdicts themselves predict the ratio's forward move, and
// does the part the name ranking can't express ("excess") carry anything?
import { horizonLabel, freqCal, type PairWFResult, type PairSignal, type PairStat, type Frequency } from "@/lib/pairRank";
import { ColHead } from "@/components/ColHead";
import { PRK_VAL, colOf, type PrkValCtx } from "@/lib/pairRankColumns";

/** Validate-tab column header from lib/pairRankColumns (label + hover definition). */
export function VH({ k, ctx, align = "right" }: { k: string; ctx: PrkValCtx; align?: "left" | "right" }) {
  const c = colOf(PRK_VAL, k, ctx);
  return <ColHead col={[k, ctx.h, ctx.k].filter(Boolean).join("-")} hintId={`prk-vcol-${k}`} label={c.label} hint={c.hint} align={align} />;
}

const pct1 = (v: number | null | undefined) => (v === null || v === undefined ? "—" : `${(v * 100).toFixed(1)}%`);
const pct2 = (v: number | null | undefined) => (v === null || v === undefined ? "—" : `${(v * 100).toFixed(2)}%`);
const num2 = (v: number | null | undefined) => (v === null || v === undefined ? "—" : v.toFixed(2));
const tone = (v: number | null | undefined) => ((v ?? 0) > 0 ? "text-emerald-400" : (v ?? 0) < 0 ? "text-rose-400" : "text-muted-foreground");
const tStrong = (t: number | null | undefined) => (Math.abs(t ?? 0) >= 2 ? "text-foreground font-semibold" : "text-muted-foreground");

const SIGNAL_LABEL: Record<PairSignal, string> = { direct: "Direct verdict", implied: "Name-implied", excess: "Excess (pair-only)" };
const SIGNAL_HINT: Record<PairSignal, string> = {
  direct: "The pair chart's own verdict s(A,B)",
  implied: "What the name ranking alone predicts for the pair: tanh(u_A − u_B)",
  excess: "Direct − implied: the part of the verdict no single name ranking can express",
};
const SIGNAL_COLOR: Record<PairSignal, string> = { direct: "#60a5fa", implied: "#a78bfa", excess: "#f59e0b" };
const SIGNALS: PairSignal[] = ["direct", "implied", "excess"];

export function PairLevelValidation({ pw, freq }: { pw: PairWFResult; freq?: Frequency }) {
  const s1 = pw.summaries[0];
  const W = 520, H = 90;
  const paths = SIGNALS.map((sg) => ({ sg, cum: s1.top[sg][0].cum }));
  const all = paths.flatMap((p) => p.cum);
  const lo = Math.min(0, ...all), hi = Math.max(0, ...all);
  const len = paths[0].cum.length;
  const sx = (i: number) => (len > 1 ? (i / (len - 1)) * (W - 8) + 4 : W / 2);
  const sy = (v: number) => (hi > lo ? H - 6 - ((v - lo) / (hi - lo)) * (H - 12) : H / 2);
  const share = pw.meanExcessShare;
  return (
    <div className="border-t border-border" data-testid="prk-val-pairs">
      <div className="px-3 py-2 text-[11px] flex items-center gap-3 flex-wrap">
        <b>Pair level</b>
        <span className="text-muted-foreground">
          each decided pair traded as a ratio; forward return = Δlog(A/B) · ~{Math.round(pw.meanDecided)} decided pairs per {freqCal(freq).rebalance}-end · top-K books cap each name at {pw.nameCap} · t across {freqCal(freq).rebalanceLabel} (the autocorr-adj. t adjusts overlapping {horizonLabel(pw.summaries[pw.summaries.length - 1]?.horizon ?? 0, freq)} windows)
        </span>
        <span className="ml-auto" data-testid="prk-val-excess-share" title="Share of verdict variance (conf-weighted, atanh space) that one score per name cannot reproduce. ≈0 → the pair list is just the name ranking restated.">
          % not explained by name rank <b className={share !== null && share < 0.05 ? "text-muted-foreground" : "text-amber-300"}>{pct1(share)}</b>
        </span>
      </div>
      {share !== null && share < 0.05 && (
        <div className="mx-3 mb-2 text-[11px] text-muted-foreground border border-border/60 rounded px-2 py-1" data-testid="prk-val-transitive-note">
          This judge is essentially transitive: pair verdicts are almost exactly the difference of name scores, so ranking pairs adds little beyond the name ranking (best pair ≈ #1 vs #N).
        </div>
      )}
      <div className="grid grid-cols-2 gap-3 px-3 pb-2">
        {pw.summaries.map((sm) => (
          <div key={sm.horizon} className="border border-border/60 rounded text-[11px]" data-testid={`prk-val-pairs-${sm.horizon}`}>
            <div className="px-2 py-1 font-semibold border-b border-border/40">{horizonLabel(sm.horizon, freq, true)} forward · {sm.ic.direct.periods} periods{sm.nwLag ? ` · NW lag ${sm.nwLag}` : ""}</div>
            <table className="w-full">
              <thead className="text-[10px] text-muted-foreground"><tr className="align-bottom">
                {(() => { const c: PrkValCtx = { h: "", rebal: freqCal(freq).rebalanceLabel }; return (<>
                <th className="text-left px-2 py-0.5"><VH k="signal" ctx={c} align="left" /></th>
                <th className="text-right px-1"><VH k="ic" ctx={c} /></th><th className="text-right px-1"><VH k="icT" ctx={c} /></th><th className="text-right px-1"><VH k="icTNW" ctx={c} /></th><th className="text-right px-1"><VH k="icPos" ctx={c} /></th>
                {pw.topKs.map((k) => <th key={k} className="text-right px-1"><VH k="topAnn" ctx={{ ...c, k }} /></th>)}
                {pw.topKs.map((k) => <th key={`t${k}`} className="text-right px-1"><VH k="topT" ctx={{ ...c, k }} /></th>)}
                </>); })()}
              </tr></thead>
              <tbody>
                {SIGNALS.map((sg) => {
                  const ic: PairStat = sm.ic[sg];
                  return (
                    <tr key={sg} className="border-t border-border/30 font-mono" data-testid={`prk-val-pairs-${sm.horizon}-${sg}`}>
                      <td className="px-2 py-0.5 font-sans" title={SIGNAL_HINT[sg]}><span className="inline-block w-2 h-2 rounded-full mr-1" style={{ background: SIGNAL_COLOR[sg] }} />{SIGNAL_LABEL[sg]}</td>
                      <td className={`text-right px-1 ${tone(ic.mean)}`}>{num2(ic.mean)}</td>
                      <td className={`text-right px-1 ${tStrong(ic.t)}`}>{num2(ic.t)}</td>
                      <td className={`text-right px-1 ${tStrong(ic.tNW)}`}>{num2(ic.tNW)}</td>
                      <td className="text-right px-1">{pct1(ic.hit)}</td>
                      {sm.top[sg].map((b) => <td key={b.k} className={`text-right px-1 ${tone(b.ann)}`} title={`${pct2(b.mean)} per ${horizonLabel(sm.horizon, freq)} period · hit ${pct1(b.hit)} · ${b.periods} periods`}>{pct1(b.ann)}</td>)}
                      {sm.top[sg].map((b) => <td key={`t${b.k}`} className={`text-right px-1 ${tStrong(b.tNW)}`}>{num2(b.tNW)}</td>)}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ))}
      </div>
      <div className="px-3 pb-1 text-[10px] text-muted-foreground flex items-center gap-3">
        Cumulative top-{pw.topKs[0]} pair book, {horizonLabel(pw.summaries[0]?.horizon ?? 0, freq)} horizon (log, not compounded)
        {SIGNALS.map((sg) => <span key={sg} className="flex items-center gap-1"><span className="inline-block w-3 h-0.5" style={{ background: SIGNAL_COLOR[sg] }} />{SIGNAL_LABEL[sg]}</span>)}
      </div>
      <div className="px-3 pb-3"><svg width={W} height={H} className="block" data-testid="prk-val-pairs-spark">
        <line x1={0} x2={W} y1={sy(0)} y2={sy(0)} stroke="rgba(148,163,184,0.35)" strokeDasharray="3 3" />
        {paths.map(({ sg, cum }) => <path key={sg} d={cum.map((v, i) => `${i ? "L" : "M"}${sx(i).toFixed(1)},${sy(v).toFixed(1)}`).join(" ")} fill="none" stroke={SIGNAL_COLOR[sg]} strokeWidth={1.5} />)}
      </svg></div>
    </div>
  );
}
