// Long/Short Book › Find (docs/long-short-candidates-plan.md §3.2, F2): every name in the Book's pool against the other
// leg of your book. A new short is each of your longs ÷ the name: it passes when at least the pass share of those charts
// go up (your longs beat it). A new long is the name ÷ each of your shorts: it passes when it beats that share of them.
// Passing names come first, with the charts as a strip, the Book's correlation with the other leg, $ ADV, short
// interest (for a short) and the next earnings date; a row opens all its charts. Add to Book puts it on that side.
// Scored by lib/bookRatiosRun's runFind (F1's judge, in Pair Rank's workers) on the prices the Book loaded.
import { Fragment, useEffect, useMemo, useState } from "react";
import { Loader2, Plus } from "lucide-react";
import { Hinted } from "@/components/Hinted";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { usePersistedState } from "@/lib/persistedState";
import { useChartsEngineRev } from "@/lib/engine/chartsRev";
import { useTableSort, SortHeader } from "@/lib/useTableSort";
import { useWorkbookAdv } from "@/lib/workbookAdv";
import { useEarningsNow } from "@/lib/earningsNow";
import { fetchSiLatest, type SiLatest } from "@/lib/shortInterestEngine";
import { SI_SOURCES } from "@shared/shortInterestSources";
import { formatCalendarDay } from "@/lib/timeFormat";
import { createWallFromTickers } from "@/lib/walls";
import { pairKey, pairKeysFromLegs } from "@/lib/wallPairs";
import { candidateLegRho, type BookCorrResult } from "@/lib/bookCorr";
import { DEFAULT_PASS, DEFAULT_RATIO_JUDGE, RATIO_JUDGES, SPARK_BARS, cellsUpFirst, findRatio, ratioJudge, type FindRow, type FindSide, type RatioLegInput, type RatioTf } from "@/lib/bookRatios";
import { findSparks, runFind, type FindResult } from "@/lib/bookRatiosRun";
import type { BookPosition } from "@/lib/bookStore";
import { FINDER_RECORD, finderRecord } from "@/lib/bookFinderRecord";
import { getLatestMetricsForAllTickers } from "@/lib/dataService";
import { VFG_METRICS, VFG_PEG, VFG_THIRD, VFG_YIELD, valueForGrowth, vfgPasses, type ValueForGrowth } from "@/lib/valueForGrowth";
import { fetchHarsi, openHarsiOnCharts, type HarsiAnswer } from "@/lib/harsiSetupClient";
import { setupWords } from "@/lib/harsiSetup";
import { HARSI_RECORD, harsiJudgeRecordText, harsiOwnRecordText } from "@/lib/harsiSetupRecord";
import { ValuationAsOfChip } from "@/components/ValuationAsOf";
import { CALL_CELL, CALL_MARK, CALL_WORD, Seg, Spark, openBookRatio, pct, shapeText } from "./ratioParts";

interface FindView { side: FindSide; judge: string; tf: RatioTf; pass: number; hideBook: boolean; sameSub: boolean; vfgOnly: boolean; harsiOnly: boolean }
const VIEW_DEFAULT: FindView = { side: "short", judge: DEFAULT_RATIO_JUDGE, tf: "daily", pass: DEFAULT_PASS, hideBook: true, sameSub: false, vfgOnly: false, harsiOnly: false };
const PASS_STEPS = [0.6, 0.7, 0.8, 0.9, 1];
const TF_LABEL: Record<RatioTf, string> = { daily: "daily", weekly: "weekly", both: "daily and weekly" };
const PAGE = 40;
const SI_W = SI_SOURCES.workbook.level, SI_F = SI_SOURCES.finra.level, DTC = SI_SOURCES.finra.dtc!;

const fmtRho = (r: number) => (Number.isFinite(r) ? r.toFixed(2).replace(/^(-?)0\./, "$1.") : "—");
const fmtMoney = (mm: number | null | undefined) => (mm == null || !Number.isFinite(mm) ? "—" : mm >= 1000 ? `$${(mm / 1000).toFixed(1)}B` : mm >= 10 ? `$${mm.toFixed(0)}M` : `$${mm.toFixed(1)}M`);

export function BookFind({ pool, longs, shorts, legsOf, corr, ready, waiting, asOf, endDay, readOnly, nameOf, subOf, subLabel, workbook, scopeLabel, onAdd }: {
  /** The Book's pool: its "Compare against" names and the book's own. */
  pool: string[];
  longs: BookPosition[];
  shorts: BookPosition[];
  /** Price closes for these names, from the Book's load. */
  legsOf: (syms: string[]) => RatioLegInput[];
  corr: BookCorrResult | null;
  /** The Book's load for the current pool is done. */
  ready: boolean;
  /** Why it isn't: "" while it loads, else what to do (a big pool waits for Run). */
  waiting: string;
  asOf: string;
  endDay?: number;
  readOnly: boolean;
  nameOf: Map<string, string>;
  /** A name's narrowest classification (sub-industry), and that level's name. */
  subOf: (t: string) => string | null;
  subLabel: string;
  /** Workbook names (pairs walls read the workbook). */
  workbook: Set<string>;
  scopeLabel: string;
  onAdd: (side: FindSide, sym: string) => void;
}) {
  const [view, setView] = usePersistedState<FindView>("reit-viz:book:find-view", VIEW_DEFAULT);
  const v = { ...VIEW_DEFAULT, ...view };
  const set = (patch: Partial<FindView>) => setView((p) => ({ ...VIEW_DEFAULT, ...p, ...patch }));
  const engineRev = useChartsEngineRev();
  const [res, setRes] = useState<FindResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [shown, setShown] = useState(PAGE);

  const side = v.side;
  const otherSide = side === "short" ? "long" : "short";
  const others = useMemo(() => (side === "short" ? longs : shorts).map((p) => p.t), [side, longs, shorts]);
  const inBook = useMemo(() => {
    const m = new Map<string, "long" | "short">();
    for (const p of longs) m.set(p.t, "long");
    for (const p of shorts) m.set(p.t, "short");
    return m;
  }, [longs, shorts]);
  const otherSubs = useMemo(() => new Set(others.map(subOf).filter((x): x is string => !!x)), [others, subOf]);
  const cands = useMemo(() => {
    const otherSet = new Set(others);
    return pool.filter((t, i, a) => a.indexOf(t) === i && !otherSet.has(t)
      && (!v.hideBook || !inBook.has(t))
      && (!v.sameSub || (subOf(t) != null && otherSubs.has(subOf(t)!))));
  }, [pool, others, inBook, v.hideBook, v.sameSub, subOf, otherSubs]);

  const today = asOf || new Date().toISOString().slice(0, 10);
  const runKey = JSON.stringify([side, others, cands, v.judge, v.tf, v.pass, endDay ?? null, today]);
  const legs = useMemo(() => (ready ? legsOf([...others, ...cands]) : []), [ready, legsOf, others, cands]);
  useEffect(() => {
    let live = true;
    if (!ready || !others.length || !cands.length) { setRes(null); setBusy(false); setProgress(null); return; }
    setBusy(true);
    setErr(null);
    const t = setTimeout(() => {
      runFind({
        legs, side, others, cands, endDay, judgeId: v.judge, tf: v.tf, pass: v.pass, today,
        isCancelled: () => !live,
        onProgress: (done, total) => { if (live) setProgress({ done, total }); },
      })
        .then((r) => { if (live && r) { setRes(r); setShown(PAGE); } })
        .catch((e) => { if (live) setErr(e?.message ?? String(e)); })
        .finally(() => { if (live) { setBusy(false); setProgress(null); } });
    }, 60);
    return () => { live = false; clearTimeout(t); };
    // runKey stands for side, others, cands and the settings; legs follow the Book's load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runKey, legs, ready, engineRev]);

  // A result for another side or other settings is never shown as this one.
  const fresh = res && res.side === side ? res : null;
  const rhoOf = (t: string) => (corr && fresh ? candidateLegRho(corr, t, fresh.others) : { rho: NaN, n: 0 });

  // Practical columns, for every name the finder scored (ADV pages its requests; the others are one cached read).
  const allSyms = useMemo(() => (fresh ? fresh.rows.map((r) => r.t) : []), [fresh]);
  const { advMap } = useWorkbookAdv(allSyms, 90);
  const advOf = (t: string) => advMap.get(t)?.advUsdMM ?? null;
  const earnings = useEarningsNow(allSyms.length > 0);
  const [si, setSi] = useState<SiLatest | null>(null);
  useEffect(() => {
    if (side !== "short" || !allSyms.length || si) return;
    let live = true;
    fetchSiLatest().then((x) => { if (live) setSi(x); }).catch(() => {});
    return () => { live = false; };
  }, [side, allSyms, si]);
  const siOf = (t: string): { v: number; finra: boolean } | null => {
    const w = si?.[SI_W]?.[t];
    if (w != null && Number.isFinite(w)) return { v: w, finra: false };
    const f = si?.[SI_F]?.[t];
    return f != null && Number.isFinite(f) ? { v: f, finra: true } : null;
  };
  const dtcOf = (t: string): number | null => { const x = si?.[DTC]?.[t]; return x != null && Number.isFinite(x) ? x : null; };

  // Your HARSI pullback on each name's own chart (the server reads it on the bars Charts draws; plan §14.2).
  const [own, setOwn] = useState<{ key: string; map: Map<string, HarsiAnswer>; err?: string } | null>(null);
  const ownKey = JSON.stringify([allSyms, asOf]);
  useEffect(() => {
    if (!allSyms.length || own?.key === ownKey) return;
    let live = true;
    fetchHarsi(allSyms.map((t) => [t]), asOf || undefined, { isCancelled: () => !live })
      .then((a) => { if (live && a) setOwn({ key: ownKey, map: new Map(allSyms.map((t, i) => [t, a[i]] as const)) }); })
      .catch((e) => { if (live) setOwn({ key: ownKey, map: new Map(), err: e?.message ?? String(e) }); });
    return () => { live = false; };
    // ownKey stands for the names and the day.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ownKey]);
  const ownFresh = own?.key === ownKey ? own : null;
  const ownOf = (t: string) => {
    const r = ownFresh?.map.get(t)?.reading;
    return r ? { r, x: side === "long" ? r.long : r.short } : null;
  };

  // Value for growth across the workbook names in the pool and the Book (plan §14.1).
  const [vfgRaw, setVfgRaw] = useState<{ at: string; data: Record<string, Record<string, number>> } | null>(null);
  const hasRows = allSyms.length > 0;
  useEffect(() => {
    if (!hasRows || vfgRaw?.at === asOf) return;
    let live = true;
    getLatestMetricsForAllTickers(VFG_METRICS, asOf ? { at: asOf } : undefined)
      .then((d) => { if (live) setVfgRaw({ at: asOf, data: d }); })
      .catch(() => {});
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasRows, asOf]);
  const vfgScope = useMemo(() => [...pool, ...longs.map((p) => p.t), ...shorts.map((p) => p.t)].filter((t) => workbook.has(t)), [pool, longs, shorts, workbook]);
  const vfg = useMemo(() => (vfgRaw && vfgRaw.at === asOf ? valueForGrowth(vfgScope, vfgRaw.data[VFG_YIELD] ?? {}, vfgRaw.data[VFG_PEG] ?? {}) : null), [vfgRaw, asOf, vfgScope]);

  const rankOf = useMemo(() => new Map((fresh?.rows ?? []).map((r, i) => [r.t, i + 1] as const)), [fresh]);
  const sort = useTableSort<FindRow>("", "desc", "desc", "book-find");
  const rows = !fresh ? [] : sort.apply(fresh.rows, (r, k) => {
    switch (k) {
      // The finder's own order, first on the first (descending) click.
      case "rank": return -(rankOf.get(r.t) ?? 0);
      case "t": return r.t;
      case "pass": return r.up + (r.pass ? 1e6 : 0);
      case "strength": return Number.isFinite(r.strength) ? r.strength : null;
      case "rho": { const x = rhoOf(r.t).rho; return Number.isFinite(x) ? x : null; }
      case "adv": return advOf(r.t);
      case "si": return siOf(r.t)?.v ?? null;
      case "dtc": return dtcOf(r.t);
      // Soonest first on the first (descending) click.
      case "earn": { const e = earnings.statusFor(r.t); return e ? -e.days : null; }
      case "vfg": return vfg?.get(r.t)?.pct ?? null;
      case "harsi": { const o = ownOf(r.t); return o ? o.x.met : null; }
      default: return null;
    }
  });
  const filtering = v.vfgOnly || v.harsiOnly;
  const kept = !filtering ? rows : rows.filter((r) => (!v.vfgOnly || vfgPasses(vfg?.get(r.t), side)) && (!v.harsiOnly || !!ownOf(r.t)?.x.setup));
  const visible = kept.slice(0, shown);

  const judge = fresh?.judge ?? ratioJudge(v.judge);
  const passWord = `at least ${Math.round(v.pass * 100)}%`;
  const otherWord = side === "short" ? "longs" : "shorts";
  const passing = fresh ? fresh.rows.filter((r) => r.pass).length : 0;
  const sparkMonths = `${Math.round(SPARK_BARS / 21)} months`;

  const tallyText = (r: FindRow) => (side === "short" ? `${r.up} of ${r.n} longs beat it` : `beats ${r.up} of ${r.n} shorts`);
  const cellWords = (c: FindRow["cells"][number], t: string) => {
    const [a, b] = findRatio(side, t, c.other);
    const words = c.call === "up" ? `going up: ${a} is beating ${b}` : c.call === "down" ? `going down: ${b} is beating ${a}` : c.thin ? "unclear: too little shared history to judge" : "unclear: no decided trend either way";
    return [
      `${a} ÷ ${b}: ${words}.`,
      c.daily && c.weekly ? `Daily ${CALL_WORD[c.daily].toLowerCase()}, weekly ${CALL_WORD[c.weekly].toLowerCase()}.` : "",
      judge.kind === "harsi" ? "" : `${judge.label} (score ${c.s >= 0 ? "+" : ""}${Number.isFinite(c.s) ? c.s.toFixed(2) : "—"}, confidence ${Math.round((c.conf || 0) * 100)}%):`,
      c.why,
    ].filter(Boolean).join("\n");
  };

  const openWall = (r: FindRow) => {
    if (!fresh) return;
    const legsOrder = side === "short" ? [...fresh.others, r.t] : [r.t, ...fresh.others];
    const keep = new Set(fresh.others.map((o) => pairKey(...findRatio(side, r.t, o))));
    const excluded = pairKeysFromLegs(legsOrder).filter((k) => !keep.has(k));
    createWallFromTickers(`Book · ${side === "short" ? `longs ÷ ${r.t}` : `${r.t} ÷ shorts`}`, [], {
      metric: "close",
      source: { kind: "pairs", legs: legsOrder, excluded },
    });
    window.location.hash = "#/walls";
  };

  return (
    <div data-testid="book-find" data-side={side}>
      <div className="flex items-center gap-1.5 px-2 py-1.5 flex-wrap">
        <Seg value={side} onChange={(k) => { set({ side: k }); setOpen(null); }} testId="book-find-side" hint="book-find-side"
          options={[{ k: "short", label: "New short", title: "Names your longs beat" }, { k: "long", label: "New long", title: "Names that beat your shorts" }]} />
        <Hinted id="book-find-judge">
          <select value={judge.id} onChange={(e) => set({ judge: e.target.value })} className="h-6 rounded border border-border/50 bg-background px-1.5 text-[10px]"
            data-testid="book-find-judge" aria-label="What counts as going up">
            {RATIO_JUDGES.map((j) => <option key={j.id} value={j.id}>{j.label}</option>)}
          </select>
        </Hinted>
        {judge.kind === "harsi" ? (
          <Hinted id="book-harsi-judge"><span className="text-[10px] text-muted-foreground" data-testid="book-find-harsi-tf">Weekly + daily HARSI</span></Hinted>
        ) : (
          <Seg value={v.tf} onChange={(k) => set({ tf: k })} testId="book-find-tf" hint="book-find-tf"
            options={[{ k: "daily", label: "Daily" }, { k: "weekly", label: "Weekly" }, { k: "both", label: "Daily + weekly", title: "Up only when the daily and the weekly chart both go up" }]} />
        )}
        <span className="text-[10px] text-muted-foreground ml-1">Pass at</span>
        <Seg value={v.pass} onChange={(k) => set({ pass: k })} testId="book-find-pass" hint="book-find-pass"
          options={PASS_STEPS.map((x) => ({ k: x, label: `${Math.round(x * 100)}%` }))} />
        <Hinted id="book-find-hide">
          <label className="flex items-center gap-1 text-[10px] text-muted-foreground ml-1 cursor-pointer">
            <input type="checkbox" checked={v.hideBook} onChange={(e) => set({ hideBook: e.target.checked })} data-testid="book-find-hide" />
            Hide names in the Book
          </label>
        </Hinted>
        <Hinted id="book-find-samesub">
          <label className="flex items-center gap-1 text-[10px] text-muted-foreground cursor-pointer">
            <input type="checkbox" checked={v.sameSub} onChange={(e) => set({ sameSub: e.target.checked })} data-testid="book-find-samesub" />
            Same {subLabel.toLowerCase()} as a {side === "short" ? "long" : "short"} only
          </label>
        </Hinted>
        <Hinted id="book-find-vfg-only">
          <label className="flex items-center gap-1 text-[10px] text-muted-foreground cursor-pointer">
            <input type="checkbox" checked={v.vfgOnly} onChange={(e) => set({ vfgOnly: e.target.checked })} data-testid="book-find-vfg-only" />
            {side === "long" ? "Cheap for growth only" : "Rich for growth only"}
          </label>
        </Hinted>
        <Hinted id="book-find-harsi-only">
          <label className="flex items-center gap-1 text-[10px] text-muted-foreground cursor-pointer">
            <input type="checkbox" checked={v.harsiOnly} onChange={(e) => set({ harsiOnly: e.target.checked })} data-testid="book-find-harsi-only" />
            In your HARSI setup only
          </label>
        </Hinted>
        {busy && <Loader2 className="w-3 h-3 animate-spin text-muted-foreground" data-testid="book-find-busy" />}
        {progress && progress.total > 0 && <span className="text-[10px] text-muted-foreground font-mono">{progress.done}/{progress.total}</span>}
      </div>
      <div className="px-2 pb-1.5 text-[10px] text-muted-foreground space-y-0.5">
        <div>
          {side === "short"
            ? <>Each of your longs ÷ the name, over the last {sparkMonths}: a line going up means that long is beating it. A name passes when {passWord} of your longs beat it.</>
            : <>The name ÷ each of your shorts, over the last {sparkMonths}: a line going up means it is beating that short. A name passes when it beats {passWord} of your shorts.</>}
          {" "}Unclear counts as not beaten. Judge: {judge.label}, {judge.kind === "harsi" ? "weekly and daily HARSI" : TF_LABEL[v.tf]}. Searching {scopeLabel}: change it under Compare against above.
        </div>
        <div data-testid="book-find-caveat">
          A pass says the name has been on the right side of your {otherWord}, not that it will stay there.
        </div>
        <RecordLine judgeId={judge.id} judgeLabel={judge.label} side={side} pass={v.pass} tf={v.tf} />
        {v.harsiOnly && <div data-testid="book-find-harsi-record" data-verdict={side === "long" ? HARSI_RECORD.namesLong.verdict : HARSI_RECORD.namesShort.verdict}>Own HARSI: {harsiOwnRecordText()}</div>}
      </div>

      {err ? (
        <div className="px-3 py-4 text-[11px] text-rose-700 dark:text-rose-300" data-testid="book-find-error">The finder could not score the charts: {err}</div>
      ) : !others.length ? (
        <div className="px-3 py-6 text-[11px] text-muted-foreground text-center" data-testid="book-find-need-side">
          {side === "short" ? "A new short is judged against your longs: add a long first." : "A new long is judged against your shorts: add a short first."}
        </div>
      ) : !ready ? (
        <div className="px-3 py-6 text-[11px] text-muted-foreground text-center" data-testid="book-find-waiting">{waiting || "Loading the pool's prices…"}</div>
      ) : !cands.length ? (
        <div className="px-3 py-6 text-[11px] text-muted-foreground text-center" data-testid="book-find-no-pool">
          No names to search{v.sameSub ? ` in the ${subLabel.toLowerCase()}s of your ${otherWord}` : ""}: widen Compare against above{v.hideBook ? " or show names in the Book" : ""}.
        </div>
      ) : !fresh ? (
        <div className="px-3 py-6 text-[11px] text-muted-foreground text-center">Scoring the charts…</div>
      ) : (
        <div className={busy ? "opacity-60 transition-opacity" : ""}>
          <div className="px-2 pb-1 text-[11px] flex items-center gap-2 flex-wrap" data-testid="book-find-summary" data-passing={passing} data-of={fresh.rows.length} data-others={fresh.others.length}>
            <span className="font-semibold">{passing} of {fresh.rows.length}</span>
            <span className="text-muted-foreground">
              names pass against your {fresh.others.length} {otherWord}{fresh.lastDate ? `, closes to ${formatCalendarDay(fresh.lastDate)}` : ""}.
              {fresh.missing.length > 0 && <> {fresh.missing.length} without prices left out.</>}
              {fresh.othersMissing.length > 0 && <> No prices for your {fresh.othersMissing.join(", ")}: left out of the count.</>}
            </span>
            {filtering && (
              <span className="text-muted-foreground" data-testid="book-find-filtered" data-kept={kept.length}>
                · {kept.length} shown by your filters
                {v.vfgOnly && !vfg ? " (value for growth still loading)" : ""}
                {v.harsiOnly && !ownFresh ? " (HARSI readings still loading)" : ""}
              </span>
            )}
            {vfg && vfg.size > 0 && <ValuationAsOfChip metrics={[...VFG_METRICS]} tickers={visible.map((r) => r.t).filter((t) => workbook.has(t))} asOf={asOf || null} compact testId="book-find-vfg-asof" />}
          </div>
          <div className="overflow-auto max-h-[70vh]" data-scroll-table="">
            <table className="w-full text-[11px]" data-testid="book-find-table">
              <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card text-muted-foreground">
                <tr>
                  <th className="px-1.5 py-1 font-normal text-right w-6"><SortHeader label="#" columnKey="rank" sort={sort} align="right" hintId="book-find-col-rank" /></th>
                  <th className="px-1.5 py-1 font-normal text-left"><SortHeader label="Name" columnKey="t" sort={sort} hintId="book-find-col-name" /></th>
                  <th className="px-1.5 py-1 font-normal text-left"><SortHeader label={side === "short" ? "Longs beating it" : "Shorts it beats"} columnKey="pass" sort={sort} hintId="book-find-col-pass" /></th>
                  <th className="px-1.5 py-1 font-normal text-left"><Hinted id="book-find-col-charts"><span>Charts, up first</span></Hinted></th>
                  <th className="px-1.5 py-1 font-normal text-right"><SortHeader label="Strength" columnKey="strength" sort={sort} align="right" hintId="book-find-col-strength" /></th>
                  <th className="px-1.5 py-1 font-normal text-right"><SortHeader label={`ρ with ${otherWord}`} columnKey="rho" sort={sort} align="right" hintId="book-find-col-rho" /></th>
                  <th className="px-1.5 py-1 font-normal text-right"><SortHeader label="Value for growth" columnKey="vfg" sort={sort} align="right" hintId="book-find-col-vfg" /></th>
                  <th className="px-1.5 py-1 font-normal text-left"><SortHeader label="Own HARSI" columnKey="harsi" sort={sort} hintId="book-find-col-harsi" /></th>
                  <th className="px-1.5 py-1 font-normal text-right"><SortHeader label="$ ADV" columnKey="adv" sort={sort} align="right" hintId="book-find-col-adv" /></th>
                  {side === "short" && <th className="px-1.5 py-1 font-normal text-right"><SortHeader label="Short int." columnKey="si" sort={sort} align="right" hintId="book-find-col-si" /></th>}
                  {side === "short" && <th className="px-1.5 py-1 font-normal text-right"><SortHeader label="Days to cover" columnKey="dtc" sort={sort} align="right" hintId="book-find-col-dtc" /></th>}
                  <th className="px-1.5 py-1 font-normal text-right"><SortHeader label="Next earnings" columnKey="earn" sort={sort} align="right" hintId="book-find-col-earn" /></th>
                  {!readOnly && <th className="px-1 py-1" />}
                </tr>
              </thead>
              <tbody>
                {visible.map((r) => {
                  const rank = rankOf.get(r.t) ?? 0;
                  const sub = subOf(r.t);
                  const rho = rhoOf(r.t);
                  const s = siOf(r.t), dtc = dtcOf(r.t), adv = advOf(r.t);
                  const e = earnings.statusFor(r.t);
                  const isOpen = open === r.t;
                  const tag = inBook.get(r.t);
                  return (
                    <Fragment key={r.t}>
                      <tr className={`border-b border-border/20 hover:bg-accent/20 cursor-pointer ${isOpen ? "bg-accent/20" : ""}`} onClick={() => setOpen(isOpen ? null : r.t)}
                        data-testid={`book-find-row-${r.t}`} data-rank={rank} data-up={r.up} data-n={r.n} data-pass={r.pass ? "1" : "0"} data-strength={Number.isFinite(r.strength) ? r.strength : ""} data-rho={Number.isFinite(rho.rho) ? rho.rho : ""}>
                        <td className="px-1.5 py-1 text-right font-mono text-muted-foreground">{rank}</td>
                        <td className="px-1.5 py-1 whitespace-nowrap">
                          <div className="flex items-center gap-1">
                            <span className="font-mono font-semibold">{r.t}</span>
                            <span onClick={(ev) => ev.stopPropagation()}><OpenInChartsButton ticker={r.t} source="Long/Short Book" testId={`book-find-chart-${r.t}`} /></span>
                            {tag && <span className={`text-[9px] px-1 rounded ${tag === "long" ? "bg-emerald-500/15 text-emerald-800 dark:text-emerald-300" : "bg-rose-500/15 text-rose-800 dark:text-rose-300"}`}>in book · {tag}</span>}
                          </div>
                          <div className="text-[10px] text-muted-foreground truncate max-w-[200px]" title={[nameOf.get(r.t), sub].filter(Boolean).join(" · ")}>
                            {nameOf.get(r.t) ?? ""}{sub ? <span className="opacity-70"> · {sub}</span> : null}
                          </div>
                        </td>
                        <td className={`px-1.5 py-1 whitespace-nowrap font-mono ${r.pass ? "text-emerald-700 dark:text-emerald-300 font-semibold" : "text-muted-foreground"}`} data-testid={`book-find-tally-${r.t}`}>
                          {tallyText(r)} <span aria-hidden="true">{r.pass ? "✓" : "✗"}</span>
                        </td>
                        <td className="px-1.5 py-1"><Strip res={fresh} row={r} side={side} cellWords={cellWords} /></td>
                        <td className="px-1.5 py-1 text-right font-mono" title="The judge's average score on these charts (+ = on your side)">{Number.isFinite(r.strength) ? `${r.strength >= 0 ? "+" : ""}${r.strength.toFixed(2)}` : "—"}</td>
                        <td className="px-1.5 py-1 text-right font-mono" data-testid={`book-find-rho-${r.t}`}
                          title={Number.isFinite(rho.rho) ? `Average ρ with your ${rho.n} ${otherWord}, from the Book's correlations${side === "short" ? ": a short that moves with your longs hedges them" : ""}` : "No correlation in the Book's window"}>
                          {fmtRho(rho.rho)}
                        </td>
                        <VfgCell t={r.t} v={vfg?.get(r.t)} loaded={!!vfg} n={vfg?.size ?? 0} workbook={workbook.has(r.t)} />
                        <OwnHarsiCell t={r.t} side={side} ans={ownFresh?.map.get(r.t)} loaded={!!ownFresh} err={ownFresh?.err} />
                        <td className="px-1.5 py-1 text-right font-mono" data-testid={`book-find-adv-${r.t}`}>{fmtMoney(adv)}</td>
                        {side === "short" && (
                          <td className="px-1.5 py-1 text-right font-mono" data-testid={`book-find-si-${r.t}`} title={s ? `Short interest, % of float (${s.finra ? "FINRA" : "workbook"})` : "No short interest"}>
                            {s ? `${s.v.toFixed(1)}%${s.finra ? "ᶠ" : ""}` : "—"}
                          </td>
                        )}
                        {side === "short" && <td className="px-1.5 py-1 text-right font-mono" data-testid={`book-find-dtc-${r.t}`}>{dtc != null ? dtc.toFixed(1) : "—"}</td>}
                        <td className="px-1.5 py-1 text-right whitespace-nowrap" data-testid={`book-find-earn-${r.t}`}
                          title={e ? `${formatCalendarDay(e.date)}${e.time ? ` (${e.time === "bmo" ? "before the open" : e.time === "amc" ? "after the close" : e.time})` : ""}${e.confirmed === false ? ", FMP's projection" : ""}` : "No date on FMP's calendar"}>
                          {e ? <span className={e.days <= 7 ? "text-amber-700 dark:text-amber-400 font-semibold" : ""}>{formatCalendarDay(e.date, "monthDay")} <span className="text-muted-foreground text-[10px]">{e.days}d</span></span> : <span className="text-muted-foreground">—</span>}
                        </td>
                        {!readOnly && (
                          <td className="px-1 py-1">
                            <Hinted id="book-find-add">
                              <button type="button" onClick={(ev) => { ev.stopPropagation(); onAdd(side, r.t); }}
                                className={`h-5 px-1.5 rounded border text-[10px] inline-flex items-center gap-0.5 ${side === "short" ? "border-rose-500/40 text-rose-700 dark:text-rose-300 hover:bg-rose-500/10" : "border-emerald-500/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/10"}`}
                                data-testid={`book-find-add-${r.t}`}>
                                <Plus className="w-2.5 h-2.5" /> {side === "short" ? "Short" : "Long"}
                              </button>
                            </Hinted>
                          </td>
                        )}
                      </tr>
                      {isOpen && (
                        <tr className="border-b border-border/40" data-testid={`book-find-detail-${r.t}`}>
                          <td />
                          <td colSpan={readOnly ? (side === "short" ? 11 : 9) : (side === "short" ? 12 : 10)} className="px-1.5 py-2">
                            <FindDetail res={fresh} row={r} side={side} wallOk={[r.t, ...fresh.others].every((t) => workbook.has(t))} onWall={() => openWall(r)} cellWords={cellWords} />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
          {kept.length > shown && (
            <Hinted id="book-find-more">
              <button type="button" onClick={() => setShown((n) => n + PAGE)} className="m-2 px-2 py-0.5 rounded border border-border/50 text-[10px] text-muted-foreground hover:text-foreground"
                data-testid="book-find-more">
                Show {Math.min(PAGE, kept.length - shown)} more of {kept.length - shown}
              </button>
            </Hinted>
          )}
        </div>
      )}
    </div>
  );
}

/** A row's small charts, the ones going up first. */
function Strip({ res, row, side, cellWords }: { res: FindResult; row: FindRow; side: FindSide; cellWords: (c: FindRow["cells"][number], t: string) => string }) {
  const sparks = useMemo(() => new Map(findSparks(res, row).map((x) => [x.other, x.spark] as const)), [res, row]);
  return (
    <div className="flex gap-0.5">
      {cellsUpFirst(row.cells).map((c) => {
        const [a, b] = findRatio(side, row.t, c.other);
        return (
          <span key={c.other} className={`relative rounded-sm ${CALL_CELL[c.call]}`} title={cellWords(c, row.t)} data-testid={`book-find-spark-${row.t}-${c.other}`} data-call={c.call}
            aria-label={`${a} ÷ ${b}: ${CALL_WORD[c.call]}`}>
            <Spark values={sparks.get(c.other) ?? new Float64Array(0)} w={34} h={16} />
            <span className="absolute top-0 right-0.5 text-[7px] leading-none" aria-hidden="true">{CALL_MARK[c.call]}</span>
          </span>
        );
      })}
    </div>
  );
}

/** A row's charts against the whole other leg, in book order, larger, with their shape; each opens in Charts. */
function FindDetail({ res, row, side, wallOk, onWall, cellWords }: {
  res: FindResult;
  row: FindRow;
  side: FindSide;
  wallOk: boolean;
  onWall: () => void;
  cellWords: (c: FindRow["cells"][number], t: string) => string;
}) {
  const charts = useMemo(() => findSparks(res, row, true), [res, row]);
  return (
    <div>
      <div className="flex flex-wrap gap-1.5">
        {row.cells.map((c, k) => {
          const [a, b] = findRatio(side, row.t, c.other);
          const ch = charts[k];
          return (
            <button key={c.other} type="button" onClick={() => openBookRatio(a, b, res.judge)}
              className={`text-left rounded border border-border/40 px-1.5 pt-1 pb-0.5 hover:outline hover:outline-1 hover:outline-primary/70 ${CALL_CELL[c.call]}`}
              title={`${cellWords(c, row.t)}\nClick to open the ratio in Charts (a new window).`}
              data-testid={`book-find-multi-${row.t}-${c.other}`} data-call={c.call} data-chg={ch.shape?.chg ?? ""}>
              <div className="flex items-center gap-1 text-[10px] font-mono">
                <span className="font-semibold">{a} ÷ {b}</span>
                <span aria-hidden="true">{CALL_MARK[c.call]}</span>
              </div>
              <Spark values={ch.spark} w={132} h={40} />
              <div className="text-[9px] leading-tight text-muted-foreground w-[132px] whitespace-normal">{shapeText(ch.shape, "6M") || pct(NaN)}</div>
            </button>
          );
        })}
      </div>
      <div className="mt-1.5 flex items-center gap-2">
        <Hinted id="book-find-wall">
          <button type="button" disabled={!wallOk} onClick={onWall}
            className="h-6 px-2 rounded border border-border/50 text-[10px] text-muted-foreground hover:text-foreground disabled:opacity-50 disabled:cursor-not-allowed"
            title={wallOk ? "A Chart Wall of these ratios (price), one tile each" : "Walls read workbook names only: one of these isn't in the workbook"}
            data-testid={`book-find-wall-${row.t}`}>
            Open as a pairs wall
          </button>
        </Hinted>
        <span className="text-[10px] text-muted-foreground">Click a chart to open it in Charts.</span>
      </div>
    </div>
  );
}

/** What the finder's own test found for this judge and side (lib/bookFinderRecord, plan §10). */
function RecordLine({ judgeId, judgeLabel, side, pass, tf }: { judgeId: string; judgeLabel: string; side: FindSide; pass: number; tf: RatioTf }) {
  const rec = finderRecord(judgeId, side);
  const R = FINDER_RECORD;
  if (judgeId === "harsi") {
    return (
      <Hinted id="book-harsi-record">
        <div data-testid="book-find-record" data-verdict={HARSI_RECORD.pairsLong.verdict} data-t={HARSI_RECORD.pairsLong.t3}>{harsiJudgeRecordText()}</div>
      </Hinted>
    );
  }
  if (!rec) {
    return <div data-testid="book-find-record" data-verdict="untested">{judgeLabel} wasn't part of the finder's test, so there is no record for it.</div>;
  }
  const size = (x: number) => `${Math.abs(100 * x).toFixed(1)}%`;
  const moreLess = (x: number) => `${size(x)} ${x >= 0 ? "more" : "less"}`;
  const tt = (x: number) => x.toFixed(2);
  const did = side === "short" ? "fell behind your longs" : "beat your shorts";
  const tone = rec.verdict === "has worked" ? "text-emerald-700 dark:text-emerald-300" : rec.verdict === "worked backwards" ? "text-rose-700 dark:text-rose-300" : "";
  const differs = pass !== R.pass || tf !== R.tf;
  return (
    <Hinted id="book-find-record">
      <div data-testid="book-find-record" data-verdict={rec.verdict} data-t={rec.t3}>
        <span className="font-semibold">The finder's test</span> ({judgeLabel}, at each month-end from {R.from.slice(0, 4)} to {R.to.slice(0, 4)}, 200 random
        books of {R.longs} long{R.longs === 1 ? "" : "s"} and {R.shorts} short{R.shorts === 1 ? "" : "s"} from the {R.names} workbook REITs): names it passed as a new {side} {did} by {moreLess(rec.gap3)} than
        names it failed over the next 3 months (t {tt(rec.t3)}; {tt(rec.t3a)} and {tt(rec.t3b)} in each half), and by {moreLess(rec.gap1)} over 1 month
        (t {tt(rec.t1)}). <span className={`font-semibold ${tone}`}>{rec.verdict === "no record either way" ? "No record either way" : rec.verdict === "has worked" ? "It has worked" : "It has worked backwards: names it passed did worse"}.</span>
        {differs && <> The test used an {Math.round(R.pass * 100)}% pass on daily charts.</>}
      </div>
    </Hinted>
  );
}

/** Value for growth: 100 = the cheapest for its growth among the workbook names in the pool and the Book. */
function VfgCell({ t, v, loaded, n, workbook }: { t: string; v: ValueForGrowth | undefined; loaded: boolean; n: number; workbook: boolean }) {
  const tone = !v ? "text-muted-foreground" : v.pct >= 100 - VFG_THIRD ? "text-emerald-700 dark:text-emerald-300" : v.pct <= VFG_THIRD ? "text-rose-700 dark:text-rose-300" : "";
  const title = !workbook
    ? "Not a workbook name: no estimates to judge its growth"
    : !loaded
      ? "Loading"
      : !v
        ? "No FFO yield + growth or PEG on this day"
        : [
          `${Math.round(v.pct)} of 100 for its growth, among the ${n} workbook names in the pool and the Book (100 = the cheapest, 0 = the richest).`,
          v.yieldGrowth !== undefined ? `FFO yield + growth (NTM) ${v.yieldGrowth.toFixed(1)}%: cheaper than ${Math.round(v.yieldPct ?? 0)}% of them.` : "No FFO yield + growth.",
          v.peg !== undefined ? `PEG (P/FFO, NTM) ${v.peg.toFixed(2)}: cheaper than ${Math.round(v.pegPct ?? 0)}% of them.` : "No PEG.",
          "On the workbook REITs both ranked the next 3 months (growth-adjusted study: IC +0.07, t 4.4 and 3.2). A record, not a promise.",
        ].join("\n");
  return (
    <td className={`px-1.5 py-1 text-right font-mono ${tone}`} data-testid={`book-find-vfg-${t}`} data-pct={v ? v.pct : ""} title={title}>
      {v ? Math.round(v.pct) : "—"}
    </td>
  );
}

/** Your HARSI pullback on the name's own chart, for the side sought: "Setup" when all four parts hold. */
function OwnHarsiCell({ t, side, ans, loaded, err }: { t: string; side: FindSide; ans: HarsiAnswer | undefined; loaded: boolean; err?: string }) {
  const r = ans?.reading ?? null;
  const x = r ? (side === "long" ? r.long : r.short) : null;
  const title = !loaded
    ? "Loading"
    : !r
      ? `No reading: ${err ?? ans?.error ?? "no answer"}`
      : [`${t}'s own chart, your HARSI pullback for a new ${side}${x?.setup ? ": the setup holds" : `: ${x?.met} of 4 parts`}.`, ...setupWords(r, side), "Click to open it on Charts with the HARSI and the weekly EMAs."].join("\n");
  return (
    <td className="px-1.5 py-1 whitespace-nowrap" data-testid={`book-find-harsi-${t}`} data-met={x ? x.met : ""} data-setup={x?.setup ? "1" : "0"} title={title}
      onClick={(ev) => { if (!r) return; ev.stopPropagation(); openHarsiOnCharts([t]); }}>
      {!x ? <span className="text-muted-foreground">—</span>
        : x.setup ? <span className={`text-[9px] px-1 rounded font-semibold cursor-pointer ${side === "long" ? "bg-emerald-500/15 text-emerald-800 dark:text-emerald-300" : "bg-rose-500/15 text-rose-800 dark:text-rose-300"}`}>Setup</span>
          : <span className="font-mono text-muted-foreground cursor-pointer">{x.met}/4</span>}
    </td>
  );
}
