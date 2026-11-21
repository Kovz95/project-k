// "Legs vs MA" strip for the pair ratio charts: where leg A, leg B and the A/B ratio sit
// against their own moving average, how stretched each is versus its own history
// (distance percentile + quintile), which side the pair is on (both above / both below /
// split) and the ratio's 14-week trend. Maths in lib/pairMaState.ts.
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Hinted } from "@/components/Hinted";
import { MA_TYPES, type MaType } from "@/lib/maEngine";
import { pairMaState, normalizePairMaCfg, PAIR_MA_DEFAULT, PAIR_MA_ROC_WEEKS, type PairMaCfg, type SeriesMaState, type PairSide } from "@/lib/pairMaState";

const LS_KEY = "reit-viz:pair-ma-strip";
export function loadPairMaCfg(): PairMaCfg {
  try { const s = localStorage.getItem(LS_KEY); if (s) return normalizePairMaCfg(JSON.parse(s)); } catch { /* ignore */ }
  return PAIR_MA_DEFAULT;
}
function savePairMaCfg(c: PairMaCfg) { try { localStorage.setItem(LS_KEY, JSON.stringify(c)); } catch { /* ignore */ } }

const ordinal = (n: number) => {
  const v = n % 100;
  return `${n}${v >= 11 && v <= 13 ? "th" : n % 10 === 1 ? "st" : n % 10 === 2 ? "nd" : n % 10 === 3 ? "rd" : "th"}`;
};
const pctTxt = (d: number) => `${d >= 0 ? "+" : "−"}${Math.abs(d).toFixed(1)}%`;

function StateChip({ label, s, maLabel, testid, extra }: { label: string; s: SeriesMaState | null; maLabel: string; testid: string; extra?: ReactNode }) {
  if (!s) {
    return <span className="font-mono text-muted-foreground" data-testid={testid} data-label={label} data-state="none">{label} — <span className="text-[10px]">(not enough history for the {maLabel})</span></span>;
  }
  const above = s.dist > 0;
  const hasPct = Number.isFinite(s.pct);
  const pctRound = hasPct ? Math.min(100, Math.max(0, Math.round(s.pct * 100))) : null;
  const hint = {
    does: `${label}: ${s.value.toPrecision(5)} vs its ${maLabel} ${s.ma.toPrecision(5)} on ${s.date} — ${pctTxt(s.dist)} ${above ? "above" : "below"} it.${hasPct ? ` That distance is in the ${ordinal(pctRound!)} percentile of ${label}'s own history (quintile Q${s.quintile} of 5): how stretched it is compared with its own past, not with other names.` : " The percentile needs a year of history first."}`,
    read: "▲ above / ▼ below the MA. Q5 = among its most stretched above the MA; Q1 = among its deepest below.",
  };
  return (
    <Hinted id={testid} hint={hint}>
      <span className="font-mono whitespace-nowrap" data-testid={testid} data-label={label} data-state={above ? "above" : "below"} data-dist={s.dist.toFixed(3)} data-pct={hasPct ? s.pct.toFixed(4) : ""} data-q={s.quintile}>
        <span className="text-foreground">{label}</span>{" "}
        <span className={above ? "text-emerald-400" : "text-rose-400"}>{above ? "▲" : "▼"} {pctTxt(s.dist)}</span>
        <span className="text-muted-foreground"> · {hasPct ? <>{ordinal(pctRound!)} pct <span className={s.quintile === 5 ? "text-emerald-300" : s.quintile === 1 ? "text-rose-300" : ""}>Q{s.quintile}</span></> : "pct n/a"}</span>
        {extra}
      </span>
    </Hinted>
  );
}

export const PAIR_SIDE_CLS: Record<PairSide, string> = {
  bothAbove: "border-emerald-500/50 text-emerald-300 bg-emerald-500/10",
  bothBelow: "border-rose-500/50 text-rose-300 bg-rose-500/10",
  split: "border-amber-500/50 text-amber-300 bg-amber-500/10",
};

export function PairMaStrip({ labelA, labelB, a, b, cfg: cfgProp, onCfg, locked, testid = "pair-ma-strip", className = "" }: {
  labelA: string;
  labelB: string;
  a: { time: string; value: number }[] | null | undefined;
  b: { time: string; value: number }[] | null | undefined;
  /** Controlled MA setting (lift it to the page to save it with the workspace); omitted → remembered per browser. */
  cfg?: PairMaCfg;
  onCfg?: (c: PairMaCfg) => void;
  /** Fixed MA (pass `cfg`): shows it as text instead of the pickers; the string says why (hint). */
  locked?: string;
  testid?: string;
  className?: string;
}) {
  const [own, setOwn] = useState<PairMaCfg>(loadPairMaCfg);
  const cfg = cfgProp ?? own;
  const setCfg = (c: PairMaCfg) => { const n = normalizePairMaCfg(c); savePairMaCfg(n); if (onCfg) onCfg(n); else setOwn(n); };
  const [lenDraft, setLenDraft] = useState(String(cfg.len));
  useEffect(() => setLenDraft(String(cfg.len)), [cfg.len]);
  const st = useMemo(() => pairMaState(a, b, cfg), [a, b, cfg]);
  if (!a?.length || !b?.length) return null;

  const maLabel = `${cfg.type} ${cfg.len}`;
  const ratioLabel = `${labelA}/${labelB}`;
  const sideTxt = st.side === "bothAbove" ? "Both above" : st.side === "bothBelow" ? "Both below"
    : st.side === "split" ? `Split: ${st.a!.dist > 0 ? labelA : labelB} above, ${st.a!.dist > 0 ? labelB : labelA} below` : null;
  const roc = st.roc14w;
  const commitLen = () => { const n = Number(lenDraft); if (Number.isFinite(n) && n >= 2) setCfg({ ...cfg, len: n }); else setLenDraft(String(cfg.len)); };

  return (
    <div className={`flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] ${className}`} data-testid={testid} data-side={st.side ?? ""}>
      <Hinted id={`${testid}-ma`} hint={{
        does: "Where each leg and the ratio sit against their own moving average, read at the pair's last common date. Bars are the series' own (daily for prices). The ratio is built on the legs' common dates.",
        read: locked ?? "Default EMA 50 = the Setups model and the MA / pullback study (docs/ma-extension-study-results.md).",
      }}>
        {locked ? (
          <span className="text-muted-foreground whitespace-nowrap" data-testid={`${testid}-ma-fixed`}>vs <span className="text-foreground font-mono">{maLabel}</span></span>
        ) : (
        <span className="flex items-center gap-1 text-muted-foreground">
          vs
          <select className="h-5 bg-background border border-border rounded px-0.5 text-[11px]" value={cfg.type} onChange={(e) => setCfg({ ...cfg, type: e.target.value as MaType })} data-testid={`${testid}-ma-type`}>
            {MA_TYPES.map((t) => <option key={t}>{t}</option>)}
          </select>
          <input type="number" min={2} max={400} className="h-5 w-12 bg-background border border-border rounded px-1 text-[11px]" value={lenDraft}
            onChange={(e) => setLenDraft(e.target.value)} onBlur={commitLen} onKeyDown={(e) => { if (e.key === "Enter") commitLen(); }} data-testid={`${testid}-ma-len`} />
        </span>
        )}
      </Hinted>
      <StateChip label={labelA} s={st.a} maLabel={maLabel} testid={`${testid}-a`} />
      <StateChip label={labelB} s={st.b} maLabel={maLabel} testid={`${testid}-b`} />
      <span className="text-border" aria-hidden>|</span>
      <StateChip label={ratioLabel} s={st.ratio} maLabel={maLabel} testid={`${testid}-ratio`}
        extra={roc != null ? (
          <span className="text-muted-foreground" data-testid={`${testid}-roc`} data-roc={roc.toFixed(3)}> · {PAIR_MA_ROC_WEEKS}-wk <span className={roc > 0 ? "text-emerald-400" : roc < 0 ? "text-rose-400" : ""}>{roc > 0 ? "▲" : roc < 0 ? "▼" : ""} {pctTxt(roc)}</span></span>
        ) : null} />
      {st.side && sideTxt && (
        <Hinted id={`${testid}-side`} hint={{
          does: `Which side of their own ${maLabel} the two legs are on. The ratio chart can't show this: its distance from its MA is about ${labelA}'s distance minus ${labelB}'s, so "${ratioLabel} above its MA" just means ${labelA} is the more extended leg (or the less depressed one).`,
          read: `MA / pullback study, 71 REITs: "ratio above its MA → long ${labelA}" worked only with both legs above since 2021 (3M +33 bp; both below −47, split −52; no t above 2). Before 2021 the split case did best. Treat it as context, not a signal.`,
        }}>
          <span className={`px-1.5 py-px rounded border font-medium whitespace-nowrap ${PAIR_SIDE_CLS[st.side]}`} data-testid={`${testid}-side`}>{sideTxt}</span>
        </Hinted>
      )}
    </div>
  );
}
