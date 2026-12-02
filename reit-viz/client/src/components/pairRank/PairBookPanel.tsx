// Pair Rank › Pair Book (docs/pair-book-plan.md Phases 1–2): the decided
// pairs as a ranked long ▸ short trade list. Verdicts split into the part the
// name ranking explains (implied) and the pair-specific remainder (excess);
// sort by Direct, Excess or Tradable (return correlation, ratio half-life,
// liquidity). Kernel lib/pairBook.
import { usePersistedSort } from "@/lib/useTableSort";
import { useEffect, useMemo, useRef, useState } from "react";
import { Download, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Hinted } from "@/components/Hinted";
import { ColHead } from "@/components/ColHead";
import type { Hint } from "@/lib/hints/types";
import { PS, PSH } from "@/lib/columns/pairStats";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { decomposeVerdicts, JUDGES, type JudgeSpec, type VerdictMatrix } from "@/lib/pairRank";
import { BOOK_MODES, BOOK_SNAP_K, basisRanks, buildBook, diffBook, pairKeyOf, rankBook, pairTrade, scoreOfRow, snapListFor, type BookMode, type BookSnap, type PairTrade } from "@/lib/pairBook";
import { loadDislocSeries } from "@/lib/dislocRankLoad";
import { loadWorkbookAdv } from "@/lib/workbookAdv";
import { DirectionBadge, DIRECTION_HEADER, directionPairHint, directionSort, directionCsv } from "@/components/DirectionBadge";
import { useAbsDirection } from "@/lib/useAbsDirection";

const f2 = (v: number | null | undefined, d = 2) => (v == null || !Number.isFinite(v) ? "—" : v.toFixed(d));
const sgn = (v: number) => `${v >= 0 ? "+" : ""}${v.toFixed(2)}`;
type SortKey = "delta" | "score" | "s" | "conf" | "implied" | "excess" | "rankLong" | "rankShort" | "chart" | "corr" | "ratioVol" | "halfLife" | "minAdv";
/** Chart says on a pair row (docs/absolute-direction-plan.md §4, P3c): both legs' own-chart readings. */
const PAIR_DIR_HINT = directionPairHint("Long leg / short leg");

/** Reversion / value judges carry most of the weight (or trend judges are flipped to fade). */
export function isReversionRun(specs: JudgeSpec[]): boolean {
  let rev = 0, tot = 0;
  for (const sp of specs) {
    const d = JUDGES.find((j) => j.id === sp.id); if (!d || d.kind === "gate") continue;
    const w = Math.abs(sp.weight || 0); tot += w;
    if (d.family === "reversion" || d.family === "value" || (sp.sign === -1 && (d.family === "trend" || d.family === "breakout"))) rev += w;
  }
  return tot > 0 && rev / tot > 0.5;
}

export function PairBookPanel({ legs, matrix, order, tau, confMin, specs, onDetail, inWorkbook, prior, snaps, compareId, onCompare }: {
  legs: string[]; matrix: VerdictMatrix; order: number[]; tau: number; confMin: number; specs: JudgeSpec[];
  onDetail: (a: string, b: string) => void;
  /** Leg → in the workbook (off-workbook legs load from Yahoo). */
  inWorkbook?: (t: string) => boolean;
  /** The comparison snapshot (same scope + judge): its saved top pairs. */
  prior?: { date: string; book?: BookSnap } | null;
  /** Snapshots of this scope + judge, for the "vs" picker ("" = latest before today). */
  snaps?: Array<{ id: string; date: string }>;
  compareId?: string;
  onCompare?: (id: string) => void;
}) {
  const n = matrix.n;
  const [mode, setMode] = useState<BookMode>("direct");
  const [nameCap, setNameCap] = useState(3);
  const [minS, setMinS] = useState(0);
  const [limit, setLimit] = useState(50);
  const [minCorr, setMinCorr] = useState<number | null>(null);
  const [maxHl, setMaxHl] = useState<number | null>(null);
  const [minAdv, setMinAdv] = useState<number | null>(null);
  const [onlyDisagree, setOnlyDisagree] = useState(false);
  const [onlyNew, setOnlyNew] = useState(false);
  const [showDropped, setShowDropped] = useState(false);
  const autoRev = useMemo(() => isReversionRun(specs), [specs]);
  const [revOverride, setRevOverride] = useState<boolean | null>(null);
  const reversion = revOverride ?? autoRev;
  const [sort, setSort] = usePersistedSort<{ key: SortKey; dir: 1 | -1 }>("pair-book", { key: "score", dir: -1 });

  const dec = useMemo(() => decomposeVerdicts(matrix, confMin), [matrix, confMin]);
  // Chart says: each leg's own-chart up / down (absolute) — lib/useAbsDirection.
  const { get: dirOf } = useAbsDirection(legs);
  /** The pair's chart spread: long-leg score minus short-leg score (null when a leg has no reading). */
  const chartSpread = (r: { long: number; short: number }): number | null => {
    const a = directionSort(dirOf(legs[r.long])), b = directionSort(dirOf(legs[r.short]));
    return a == null || b == null ? null : a - b;
  };

  // Tradability: prices + ADV for the legs that appear in decided pairs (loaded once per leg set).
  const [trade, setTrade] = useState<Map<number, PairTrade | null> | null>(null);
  const [adv, setAdv] = useState<Map<string, number | null> | null>(null);
  const [loading, setLoading] = useState<string>("");
  const legKey = legs.join(",");
  const reqRef = useRef(0);
  const needTrade = mode === "tradable" || minCorr != null || maxHl != null;
  useEffect(() => { setTrade(null); setAdv(null); }, [legKey]);
  useEffect(() => {
    if (!needTrade || trade) return;
    const id = ++reqRef.current; let dead = false;
    (async () => {
      setLoading("loading prices");
      const names = legs.map((t) => ({ ticker: t, inWorkbook: inWorkbook ? inWorkbook(t) : true }));
      const { series } = await loadDislocSeries(names, (d, t) => !dead && setLoading(`loading prices ${d}/${t}`), () => dead || id !== reqRef.current);
      if (dead || id !== reqRef.current) return;
      setLoading("computing correlations");
      const by = new Map(series.map((s) => [s.ticker.toUpperCase(), s.dates.map((d, i) => ({ time: d, value: s.closes[i] }))]));
      const out = new Map<number, PairTrade | null>();
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
        const k = i * n + j; if (!(Math.abs(matrix.s[k]) >= tau) || !(matrix.conf[k] >= confMin)) continue;
        const A = by.get(legs[i].toUpperCase()), B = by.get(legs[j].toUpperCase());
        out.set(k, A && B ? pairTrade(A, B) : null);
        if (out.size % 400 === 0) await new Promise((r) => setTimeout(r, 0));
        if (dead) return;
      }
      setTrade(out); setLoading("");
    })().catch(() => { if (!dead) setLoading(""); });
    return () => { dead = true; };
  }, [needTrade, trade, legKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (minAdv == null || adv) return; let dead = false;
    loadWorkbookAdv(legs).then((m) => { if (!dead) setAdv(new Map(legs.map((t) => [t, m.get(t)?.advUsdMM ?? null]))); }).catch(() => { if (!dead) setAdv(new Map()); });
    return () => { dead = true; };
  }, [minAdv, adv, legKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const rows = useMemo(() => buildBook(matrix, dec, order, {
    tau, confMin, reversion, trade: trade ?? undefined, adv: adv ? (i) => adv.get(legs[i]) ?? null : undefined,
  }), [matrix, dec, order, tau, confMin, reversion, trade, adv, legs]);
  // Continuity (plan Phase 3): today's uncapped rank on the snapshot basis vs the snapshot's saved list.
  const basis = snapListFor(mode);
  const priorList = prior?.book?.[basis];
  const diff = useMemo(() => (priorList ? diffBook(basisRanks(rows, legs, basis), priorList) : null), [rows, legs, basis, priorList]);
  const deltaOf = (r: { long: number; short: number }) => diff?.delta.get(pairKeyOf(legs, r));
  const ranked = useMemo(() => rankBook(onlyNew && diff ? rows.filter((r) => diff.delta.get(pairKeyOf(legs, r)) === "new") : rows, n, mode,
    { minS, nameCap, minCorr, maxHalfLife: maxHl, minAdv, onlyDisagree, limit }),
    [rows, n, mode, minS, nameCap, minCorr, maxHl, minAdv, onlyDisagree, limit, onlyNew, diff, legs]);
  const newCount = diff ? [...diff.delta.values()].filter((v) => v === "new").length : 0;
  const display = useMemo(() => {
    if (sort.key === "score") return sort.dir === -1 ? ranked : [...ranked].reverse();
    const val = (r: (typeof ranked)[number]): number | null => {
      switch (sort.key) {
        case "corr": return r.trade?.corr ?? null; case "ratioVol": return r.trade?.ratioVol ?? null; case "halfLife": return r.trade?.halfLife ?? null;
        case "minAdv": return r.minAdv; case "score": return scoreOfRow(r, mode);
        case "delta": { const d = deltaOf(r); return d === "new" ? 1e9 : d ?? null; }
        case "chart": return chartSpread(r);
        default: return r[sort.key];
      }
    };
    return [...ranked].sort((a, b) => { const x = val(a), y = val(b); if (x == null) return 1; if (y == null) return -1; return (x - y) * sort.dir; });
  }, [ranked, sort, diff, dirOf]); // eslint-disable-line react-hooks/exhaustive-deps
  const excessShare = dec.excessShare;
  const disagreeCount = rows.filter((r) => !r.orderAgrees).length;
  const transitive = excessShare != null && excessShare < 0.05;

  // Plain-English headers + hover definitions (docs/plain-english-headers-plan.md §B3;
  // pair stats from lib/columns/pairStats). The CSV keeps its machine headers.
  const th = (key: SortKey, label: string, hint: Hint, left = false) => (
    <th className={`px-1.5 align-bottom ${left ? "text-left" : "text-right"} cursor-pointer select-none hover:text-foreground`}
      onClick={() => setSort((s) => (s.key === key ? { key, dir: (s.dir * -1) as 1 | -1 } : { key, dir: key === "rankLong" || key === "halfLife" ? 1 : -1 }))} data-testid={`prk-book-sort-${key}`}>
      <ColHead col={key} label={label} hint={hint} align={left ? "left" : "right"} />{sort.key === key ? (sort.dir === -1 ? " ▼" : " ▲") : ""}
    </th>
  );
  const modeLabel = BOOK_MODES.find((m) => m.v === mode)!.label;
  const csv = () => {
    const head = ["rank", "long", "short", "delta_vs_snapshot", "score", "s", "conf", "implied", "excess", "rank_long", "rank_short", "order_agrees", "chart_says_long", "chart_says_short", "corr", "ratio_vol_pct", "half_life_d", "min_adv_mm"];
    const lines = display.map((r, i) => [i + 1, legs[r.long], legs[r.short], deltaOf(r) ?? "", scoreOfRow(r, mode).toFixed(4), r.s.toFixed(4), r.conf.toFixed(3), r.implied.toFixed(4), r.excess.toFixed(4), r.rankLong, r.rankShort, r.orderAgrees, JSON.stringify(directionCsv(dirOf(legs[r.long]))), JSON.stringify(directionCsv(dirOf(legs[r.short]))), r.trade?.corr?.toFixed(3) ?? "", r.trade?.ratioVol?.toFixed(2) ?? "", r.trade?.halfLife?.toFixed(1) ?? "", r.minAdv?.toFixed(2) ?? ""].join(","));
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([[head.join(","), ...lines].join("\n")], { type: "text/csv" })); a.download = `pair_book_${mode}.csv`; a.click();
  };
  const numIn = (id: string, label: string, v: number | null, set: (x: number | null) => void, step: number, w = "w-14", placeholder = "any") => (
    <label className="flex items-center gap-1 text-muted-foreground">{label}
      <Input type="number" step={step} defaultValue={v ?? ""} placeholder={placeholder} onChange={(e) => { const t = e.target.value; if (t === "") set(null); else if (Number.isFinite(+t)) set(+t); }} className={`h-6 ${w} text-[11px]`} data-testid={id} /></label>
  );

  return (
    <div className="border border-border rounded flex flex-col min-h-0 mx-3 mt-3" data-testid="prk-book">
      <div className="px-2 py-1.5 border-b border-border text-[11px] flex items-center gap-2 flex-wrap">
        <b>Pair Book</b>
        <Hinted id="prk-book-mode"><span className="inline-flex rounded border border-border overflow-hidden" data-testid="prk-book-mode">
          {BOOK_MODES.map((m, i) => (
            <button key={m.v} title={m.hint} className={`px-2 h-6 ${i ? "border-l border-border" : ""} ${mode === m.v ? "bg-primary text-primary-foreground font-semibold" : "hover:bg-muted"}`} onClick={() => { setMode(m.v); setSort({ key: "score", dir: -1 }); }} data-testid={`prk-book-mode-${m.v}`}>{m.label}</button>
          ))}
        </span></Hinted>
        <Hinted id="prk-book-cap"><label className="flex items-center gap-1 text-muted-foreground">per name ≤
          <Input type="number" min={0} step={1} value={nameCap} onChange={(e) => setNameCap(Math.max(0, Math.round(+e.target.value || 0)))} className="h-6 w-12 text-[11px]" data-testid="prk-book-cap" /></label></Hinted>
        <Hinted id="prk-book-min-s"><label className="flex items-center gap-1 text-muted-foreground">min |s|
          <Input type="number" min={0} max={1} step={0.05} value={minS} onChange={(e) => setMinS(Math.max(0, +e.target.value || 0))} className="h-6 w-14 text-[11px]" data-testid="prk-book-min-s" /></label></Hinted>
        <Hinted id="prk-book-min-corr">{numIn("prk-book-min-corr", "min ρ", minCorr, setMinCorr, 0.1)}</Hinted>
        <Hinted id="prk-book-max-hl">{numIn("prk-book-max-hl", "max half-life", maxHl, setMaxHl, 10, "w-16")}</Hinted>
        <Hinted id="prk-book-min-adv">{numIn("prk-book-min-adv", "min ADV $MM", minAdv, setMinAdv, 1, "w-16")}</Hinted>
        <Hinted id="prk-book-disagree"><label className="flex items-center gap-1 text-muted-foreground cursor-pointer">
          <input type="checkbox" checked={onlyDisagree} onChange={(e) => setOnlyDisagree(e.target.checked)} data-testid="prk-book-disagree" /> only vs the name order ({disagreeCount})</label></Hinted>
        <Hinted id="prk-book-hl-penalty"><label className="flex items-center gap-1 text-muted-foreground cursor-pointer" title={`Auto: ${autoRev ? "on — this is a reversion/value run" : "off — not a reversion run"}`}>
          <input type="checkbox" checked={reversion} onChange={(e) => setRevOverride(e.target.checked)} data-testid="prk-book-hl-penalty" /> half-life penalty{revOverride === null ? " (auto)" : ""}</label></Hinted>
        <Hinted id="prk-book-vs"><label className="flex items-center gap-1 text-muted-foreground">Δ vs
          <select value={compareId ?? ""} onChange={(e) => onCompare?.(e.target.value)} className="h-6 bg-background border border-border rounded px-1 text-[11px]" data-testid="prk-book-vs">
            <option value="">latest before today</option>
            {(snaps ?? []).map((x) => <option key={x.id} value={x.id}>{x.date}</option>)}
          </select></label></Hinted>
        <Hinted id="prk-book-only-new"><label className={`flex items-center gap-1 cursor-pointer ${diff ? "text-muted-foreground" : "text-muted-foreground dark:text-muted-foreground/85"}`}>
          <input type="checkbox" checked={onlyNew} disabled={!diff} onChange={(e) => setOnlyNew(e.target.checked)} data-testid="prk-book-only-new" /> only new ({newCount})</label></Hinted>
        <Hinted id="prk-book-limit"><label className="flex items-center gap-1 text-muted-foreground">top
          <Input type="number" min={1} step={10} value={limit} onChange={(e) => setLimit(Math.max(1, Math.round(+e.target.value || 1)))} className="h-6 w-14 text-[11px]" data-testid="prk-book-limit" /></label></Hinted>
        {loading && <span className="text-muted-foreground inline-flex items-center gap-1" data-testid="prk-book-loading"><Loader2 className="w-3 h-3 animate-spin" />{loading}</span>}
        <Hinted id="prk-book-csv"><Button size="sm" variant="outline" className="h-6 px-2 text-[11px] ml-auto" onClick={csv} disabled={!display.length} data-testid="prk-book-csv"><Download className="w-3 h-3 mr-1" />CSV</Button></Hinted>
      </div>
      <div className="px-2 py-1 text-[10px] text-muted-foreground border-b border-border/40" data-testid="prk-book-read">
        {rows.length.toLocaleString()} decided pairs · <b className="text-foreground">Excess share {excessShare == null ? "—" : `${(excessShare * 100).toFixed(1)}%`}</b> of verdict variance isn't explained by the name ranking · {disagreeCount} calls go against it.
        {transitive && <span className="text-amber-400" data-testid="prk-book-transitive"> This judge is close to transitive: the pair list is mostly rank #1 vs #N — the Ranking tab says the same thing.</span>}
        {mode === "tradable" && !trade && !loading && <span> Tradability needs prices…</span>}
        <span data-testid="prk-book-continuity"> · {diff
          ? <>vs {prior!.date}: <b className="text-foreground">{newCount} new</b> in today's top {BOOK_SNAP_K}{mode === "tradable" ? " (Direct list — Tradable reweights it)" : ""}, <Hinted id="prk-book-dropped"><button className="underline decoration-dotted hover:text-foreground" onClick={() => setShowDropped((v) => !v)} data-testid="prk-book-dropped">{diff.dropped.length} dropped</button></Hinted></>
          : prior ? `the ${prior.date} snapshot has no saved ${basis === "e" ? "Excess " : ""}pair list (taken before Pair Book, or a very large run) — Δ starts with the next day's run`
          : "no earlier snapshot of this scope + judge yet — Δ / NEW start with the next day's run"}.</span>
        {mode === "excess" && <span> Excess-mode pairs had no out-of-sample edge on the 75-REIT test (docs/pair-book-plan.md §8) — treat them as ideas, not signals.</span>}
      </div>
      {showDropped && diff && (
        <div className="px-2 py-1 text-[10px] border-b border-border/40 flex flex-wrap gap-x-3 gap-y-0.5" data-testid="prk-book-dropped-list">
          <span className="text-muted-foreground">Out of today's top {BOOK_SNAP_K} since {prior!.date}:</span>
          {diff.dropped.length === 0 && <span className="text-muted-foreground">none</span>}
          {diff.dropped.map((x) => { const [a, b] = x.key.split(">"); return (
            <button key={x.key} className="font-mono hover:underline" onClick={() => onDetail(a, b)} title={x.now == null ? "No longer a decided call in this direction" : `Now #${x.now}`}>
              {a} ▸ {b} <span className="text-muted-foreground">#{x.was} → {x.now == null ? "no call" : `#${x.now}`}</span>
            </button>); })}
        </div>
      )}
      <div className="max-h-[520px] overflow-auto">
        <table className="text-[11px] font-mono w-full" data-testid="prk-book-table">
          <thead className="sticky top-0 z-20 bg-card text-muted-foreground text-[10px] [&_th]:bg-card"><tr>
            <th className="px-1.5 text-right align-bottom"><ColHead col="rank" label="Rank" align="right" hint={{ does: "Position in the book under the current sort." }} /></th>
            <th className="px-1.5 text-left align-bottom"><ColHead col="pair" label="Long / short" hint={{ does: "Green leg = long, red leg = short. Click to open the pair detail.", read: "\"vs order\" = the name ranking puts the short leg higher." }} /></th>
            {th("delta", "Rank chg vs snapshot", { does: `Rank change on the ${basis === "e" ? "Excess" : "Direct"} list vs the comparison snapshot (uncapped rank).`, read: `▲ = moved up. NEW = not in the snapshot's top ${BOOK_SNAP_K}.` })}
            {th("score", `Book score (${modeLabel})`, { does: "The active sort score: Direct = |verdict| × confidence; Excess = |pair-only edge| × confidence; Tradable = Direct × return correlation (clipped at 0) × a half-life penalty for reversion judges." })}
            {th("s", "Verdict (−1…+1)", { does: "Verdict strength for the long leg, from −1 to +1.", read: "Closer to +1 = the judges back the long leg more strongly." })}
            {th("conf", "Confidence %", { does: "How much the judges trust the verdict (0–100%)." })}
            {th("implied", "Name-rank implied", { does: "tanh(u_long − u_short): what the name ranking alone says about this pair.", read: "Same scale as the verdict (−1…+1)." })}
            {th("excess", "Pair-only edge", { does: "Verdict minus name-rank implied: the pair-specific part the name ranking can't express.", read: "Coloured when |edge| ≥ 0.15." })}
            {th("rankLong", "Long leg's rank", { does: "Name rank of the long leg (1 = top)." })}
            {th("rankShort", "Short leg's rank", { does: "Name rank of the short leg (1 = top)." })}
            {th("chart", DIRECTION_HEADER, PAIR_DIR_HINT, true)}
            {th("corr", PS.corr("1Y"), PSH.corr("252 trading days"))}
            {th("ratioVol", "Ratio vol % (ann.)", { does: "Annualised volatility of the daily log-ratio change, in %.", read: "Higher = a wider-swinging pair: bigger moves per unit of position." })}
            {th("halfLife", PS.halfLife("days"), PSH.halfLife("days", "AR(1) on the log ratio over the last 504 trading days. Shown only when the Dickey–Fuller t ≤ −2.57; otherwise \"no MR\" (no mean reversion)."))}
            {th("minAdv", "Smaller leg ADV ($MM)", { does: "90-day average daily $ volume of the less liquid leg, in $ millions.", read: "The liquidity that binds the pair's size." })}
            <th />
          </tr></thead>
          <tbody>
            {display.length === 0 && <tr><td colSpan={16} className="px-2 py-2 text-muted-foreground">No pairs pass these filters{mode === "excess" ? " (Excess mode needs pairs whose excess points the same way as the verdict)" : ""}.</td></tr>}
            {display.map((r, i) => (
              <tr key={r.k} className="border-t border-border/30 hover:bg-accent/20" data-testid={`prk-book-row-${i}`}>
                <td className="px-1.5 text-right text-muted-foreground">{i + 1}</td>
                <td className="px-1.5 whitespace-nowrap"><Hinted id="prk-book-pair"><button className="hover:underline" onClick={() => onDetail(legs[r.long], legs[r.short])} data-testid={`prk-book-pair-${i}`}><span className="text-emerald-400">{legs[r.long]}</span> ▸ <span className="text-rose-400">{legs[r.short]}</span></button></Hinted>
                  {!r.orderAgrees && <span className="ml-1 text-amber-400 text-[9px]" title="The name order ranks the short leg higher">vs order</span>}</td>
                <td className="px-1.5 text-right" data-testid={`prk-book-delta-${i}`}>{(() => { const d = deltaOf(r); return d === "new" ? <span className="text-[9px] font-sans font-semibold px-1 rounded bg-sky-500/20 text-sky-300">NEW</span> : d == null ? <span className="text-muted-foreground">—</span> : d > 0 ? <span className="text-emerald-400">▲{d}</span> : d < 0 ? <span className="text-rose-400">▼{-d}</span> : <span className="text-muted-foreground">=</span>; })()}</td>
                <td className="px-1.5 text-right font-semibold">{scoreOfRow(r, mode).toFixed(3)}</td>
                <td className="px-1.5 text-right">{r.s.toFixed(2)}</td>
                <td className="px-1.5 text-right text-muted-foreground">{Math.round(r.conf * 100)}%</td>
                <td className="px-1.5 text-right">{sgn(r.implied)}</td>
                <td className={`px-1.5 text-right ${Math.abs(r.excess) >= 0.15 ? (r.excess > 0 ? "text-emerald-400" : "text-rose-400") : "text-muted-foreground"}`}>{sgn(r.excess)}</td>
                <td className="px-1.5 text-right text-muted-foreground">{r.rankLong}</td>
                <td className="px-1.5 text-right text-muted-foreground">{r.rankShort}</td>
                <td className="px-1.5 whitespace-nowrap" data-testid={`prk-book-chart-says-${i}`} data-spread={chartSpread(r) ?? ""}>
                  <span className="text-muted-foreground">{legs[r.long]}</span> <DirectionBadge cell={dirOf(legs[r.long])} compact days={false} testId={`prk-book-chart-says-long-${i}`} />
                  <span className="text-muted-foreground"> / {legs[r.short]}</span> <DirectionBadge cell={dirOf(legs[r.short])} compact days={false} testId={`prk-book-chart-says-short-${i}`} />
                </td>
                <td className="px-1.5 text-right">{f2(r.trade?.corr)}</td>
                <td className="px-1.5 text-right">{f2(r.trade?.ratioVol, 1)}</td>
                <td className="px-1.5 text-right">{r.trade ? (r.trade.halfLife == null ? <span className="text-muted-foreground">no MR</span> : `${r.trade.halfLife.toFixed(0)}d`) : "—"}</td>
                <td className="px-1.5 text-right">{f2(r.minAdv, 1)}</td>
                <td className="px-1"><OpenInChartsButton ticker={`${legs[r.long]}/${legs[r.short]}`.toUpperCase()} source="Pair Rank · Pair Book" testId={`prk-book-chart-${i}`} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
