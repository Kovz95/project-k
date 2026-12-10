// Daily Ranks › Sizes: the newest list turned into position sizes, next to what your Book holds.
// Nothing here changes the Book until "Copy to my Book" is pressed and confirmed.
import { useEffect, useMemo, useState } from "react";
import { Download, NotebookPen } from "lucide-react";
import { ColHead } from "@/components/ColHead";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { Button } from "@/components/ui/button";
import { Hinted } from "@/components/Hinted";
import { HEAD_CELL, STICKY_CORNER, STICKY_HEAD, ScrollTable } from "@/components/ScrollTable";
import { useToast } from "@/hooks/use-toast";
import { bookToday, getBook, hydrateBook, saveBookSnapshot, setBook, useBook, whenBookHydrated } from "@/lib/bookStore";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { downloadCsv } from "@/lib/csvExport";
import { READING_LABEL, readingOf } from "@/lib/dailyRank";
import type { DailyLatest, DailySetupInfo } from "@/lib/dailyRanksApi";
import { closeDay, saveSetup, sizingSentence } from "@/lib/dailyRanksClient";
import { DEFAULT_SIZES, movesTogether, normalizeSizes, planSizes, type Side, type SizeLine, type SizeSettings } from "@/lib/dailySizing";
import { DR_SIZE_COLUMNS } from "@/lib/hints/dailyRanks";
import { CAPACITY_CONFIG_KEY, DEFAULT_CAPACITY_CONFIG, basisValue, effectiveAdvMM, maxPositionPct, sanitizeConfig, tierThresholds, type CapacityConfig } from "@/lib/liquidityCapacity";
import { usePersistedState } from "@/lib/persistedState";
import { useTableSort } from "@/lib/useTableSort";
import { loadBulkAdv, loadWorkbookAdv, type AdvMap } from "@/lib/workbookAdv";
import type { TodayRow } from "./TodayTab";
import { READING_TEXT } from "./parts";

const ADV_WINDOW = 63;
const p2 = (x: number | null | undefined) => (x == null ? "—" : `${x.toFixed(2)}%`);
const p1 = (x: number) => `${x.toFixed(1)}%`;
const plus = (x: number, dp = 2) => { const s = Math.abs(x).toFixed(dp); return `${Number(s) === 0 ? "" : x > 0 ? "+" : "−"}${s}%`; };
const sideWord = (s: Side) => (s > 0 ? "Long" : "Short");
const sideText = (s: Side) => (s > 0 ? "text-emerald-700 dark:text-emerald-400" : "text-red-700 dark:text-red-400");
const ACT: Record<SizeLine["act"], string> = { hold: "Hold", add: "Add", trim: "Trim", close: "Take to zero", open: "New", unsized: "No size in Book" };

/** Daily dollar volume by name: the nightly figures, then a direct read for what they lack. */
function useAdv(names: string[], on: boolean): { map: AdvMap | null; failed: boolean } {
  const key = names.join(",");
  const [s, set] = useState<{ map: AdvMap | null; failed: boolean }>({ map: null, failed: false });
  useEffect(() => {
    if (!on || !key) return;
    let off = false;
    (async () => {
      const want = key.split(","), bulk = (await loadBulkAdv(ADV_WINDOW)).map, missing = want.filter((t) => !bulk.has(t));
      const more = missing.length ? await loadWorkbookAdv(missing, ADV_WINDOW).catch(() => null) : new Map();
      if (!off) set({ map: new Map([...bulk, ...(more ?? [])]), failed: !more });
    })().catch(() => { if (!off) set({ map: new Map(), failed: true }); });
    return () => { off = true; };
  }, [key, on]);
  return s;
}

/** A number that saves when you leave it or press Enter. */
function NumberBox({ value, onCommit, testId, label }: { value: number; onCommit: (v: number) => void; testId: string; label: string }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = () => { const v = Number(text); if (text.trim() === "" || !Number.isFinite(v) || v < 0) setText(String(value)); else if (v !== value) onCommit(v); };
  return (
    <Hinted id={testId}><input type="number" min={0} step="any" value={text} aria-label={label} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
      className="h-7 w-16 rounded border border-border bg-background px-1.5 text-right text-xs tabular-nums text-foreground" data-testid={testId} /></Hinted>
  );
}

function Check({ on, onChange, testId, children }: { on: boolean; onChange: (v: boolean) => void; testId: string; children: string }) {
  return <Hinted id={testId} span><label className="inline-flex items-center gap-1.5 cursor-pointer"><input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} data-testid={testId} />{children}</label></Hinted>;
}

interface Row extends SizeLine { rank: number; name: string; kind: string; s: number; a: number | null; v: number | null; against: boolean; tier: string }

export function SizesTab({ d, setup, rows }: { d: DailyLatest; setup: DailySetupInfo; rows: TodayRow[] }) {
  const run = d.run!, book = useBook(), { toast } = useToast();
  const [o, setO] = useState<SizeSettings>(() => normalizeSizes(setup.spec.sizes ?? DEFAULT_SIZES));
  const patch = (p: Partial<SizeSettings>) => {
    const next = normalizeSizes({ ...o, ...p });
    setO(next);
    void saveSetup({ id: setup.id, spec: { ...setup.spec, sizes: next } }).catch((e) => toast({ title: "Couldn't save the sizing settings", description: e?.message ?? String(e), variant: "destructive" }));
  };
  const [stored] = usePersistedState<CapacityConfig>(CAPACITY_CONFIG_KEY, DEFAULT_CAPACITY_CONFIG);
  const cfg = useMemo(() => sanitizeConfig(stored), [stored]);
  const tiers = useMemo(() => tierThresholds(cfg).map((t) => t.tier), [cfg]);
  const names = useMemo(() => run.names.map((x) => x.t), [run]);
  const adv = useAdv(names, o.useCap);
  const held = useMemo(() => new Map<string, { side: Side; w: number | null }>([...book.shorts.map((p) => [p.t, { side: -1 as Side, w: p.w }] as const), ...book.longs.map((p) => [p.t, { side: 1 as Side, w: p.w }] as const)]), [book]);

  const plan = useMemo(() => planSizes(run.names.map((x) => ({
    t: x.t, s: x.s, place: x.gr ?? x.r, of: x.gn ?? run.names.length, a: x.a, v: x.v,
    held: held.get(x.t)?.side ?? null, now: held.get(x.t)?.w ?? null,
    capPct: adv.map ? maxPositionPct(cfg, effectiveAdvMM(cfg, basisValue(adv.map.get(x.t), cfg.advBasis))) : null,
  })), o, setup.spec.judging.tau), [run, held, adv.map, cfg, o, setup]);
  const info = useMemo(() => new Map(rows.map((r) => [r.t, r])), [rows]);
  const lines = useMemo<Row[]>(() => plan.lines.map((l) => {
    const r = info.get(l.t)!;
    return { ...l, rank: r.r, name: r.name, kind: r.kind, s: r.s, a: r.a, v: r.v, against: l.held != null && r.s * l.side < -100 * setup.spec.judging.tau, tier: tiers.find((t) => l.size >= t.pct - 1e-9)?.label ?? (l.size > 0 ? "below" : "") };
  }), [plan, info, tiers, setup]);

  const sum = (side: Side, of: (l: Row) => number | null) => lines.filter((l) => l.side === side).reduce((a, l) => a + (of(l) ?? 0), 0);
  const now = { long: sum(1, (l) => l.now), short: sum(-1, (l) => l.now) };
  const sized = lines.some((l) => l.now != null), inBook = run.names.filter((x) => held.has(x.t)).length, anyHeld = inBook > 0;
  // With names you don't hold on the list, part of the target goes to them.
  const elsewhere = lines.filter((l) => l.held == null).reduce((a, l) => a + l.size, 0);
  const off = [...held].filter(([t]) => !info.has(t)), offPct = off.reduce((a, [, p]) => a + (p.w ?? 0), 0);
  const noVol = o.useCap && adv.map ? lines.filter((l) => l.capPct == null).length : 0;
  const changes = lines.filter((l) => l.held != null && l.act !== "hold" && l.act !== "open");
  const tilts = useMemo(() => {
    const m = new Map<string, { long: number; short: number; n: number }>();
    for (const l of lines) { const k = l.kind || "Not classified", x = m.get(k) ?? { long: 0, short: 0, n: 0 }; if (l.side > 0) x.long += l.size; else x.short += l.size; if (l.size > 0) x.n++; m.set(k, x); }
    return [...m].map(([k, x]) => ({ k, ...x, net: x.long - x.short })).filter((x) => x.n).sort((a, b) => Math.abs(b.net) - Math.abs(a.net) || b.long + b.short - a.long - a.short);
  }, [lines]);
  const together = useMemo(() => (d.detail?.near ? movesTogether(lines, d.detail.near) : null), [lines, d.detail]);
  const proof = sizingSentence(d.test, run.names.length);

  const columns = useMemo<FilterColumn<Row>[]>(() => [
    { key: "rank", type: "num", get: (r) => r.rank, label: "Rank" }, { key: "t", type: "text", get: (r) => r.t, label: "Ticker" }, { key: "name", type: "text", get: (r) => r.name, label: "Company" }, { key: "kind", type: "cat", get: (r) => r.kind, label: "Group" },
    { key: "side", type: "cat", get: (r) => sideWord(r.side), label: "Side" }, { key: "now", type: "num", get: (r) => r.now, label: "Now" }, { key: "size", type: "num", get: (r) => r.size, label: "Suggested" },
    { key: "change", type: "num", get: (r) => r.change, label: "Change" }, { key: "act", type: "cat", get: (r) => ACT[r.act], label: "Do" }, { key: "tier", type: "cat", get: (r) => r.tier, label: "Tier", facetOrder: [...tiers.map((t) => t.label), "below"] },
    { key: "conviction", type: "num", get: (r) => 100 * r.conviction, label: "Rank score" }, { key: "absMult", type: "num", get: (r) => r.absMult, label: "Own reading" }, { key: "volMult", type: "num", get: (r) => r.volMult, label: "Volatility" }, { key: "capPct", type: "num", get: (r) => r.capPct, label: "Volume limit" },
  ], [tiers]);
  const cf = useColumnFilters(columns, { persistKey: "dr-sizes" });
  const sort = useTableSort<Row>("rank", "asc", "desc", "dr-sizes");
  const shown = sort.apply(cf.apply(lines), (r, k) => (k === "side" ? sideWord(r.side) : k === "act" ? ACT[r.act] : (r as any)[k]));

  const exportCsv = () => downloadCsv(`daily-sizes-${setup.name.replace(/[^\w-]+/g, "-").toLowerCase()}-${run.date}.csv`,
    lines.map((l) => [l.rank, l.t, l.name, l.kind, sideWord(l.side), l.held != null ? "yes" : "no", l.now, l.size.toFixed(3), l.change == null ? "" : l.change.toFixed(3), ACT[l.act], ((l.size / 100) * cfg.aumMM).toFixed(1), l.tier, (100 * l.conviction).toFixed(0), l.absMult, l.volMult.toFixed(3), l.capPct == null ? "" : l.capPct.toFixed(2), l.cappedBy ?? "", run.date, setup.name]),
    ["Rank", "Ticker", "Company", "Group", "Side", "In Book", "Now % of book", "Suggested % of book", "Change", "Do", "Suggested $M", "Tier", "Rank score (0-100)", "x own reading", "x volatility", "Volume limit %", "Held down by", "Closes of", "List"]);

  const copy = async () => {
    // The server's copy first, so a change made in another tab isn't written over.
    await whenBookHydrated(); await hydrateBook(true);
    const b = getBook(), to = new Map(changes.map((l) => [l.t, l]));
    const size = (x: number) => Math.round(x * 100) / 100;
    const apply = (list: typeof b.longs, side: Side) => list.map((p) => { const l = to.get(p.t); return l && l.side === side ? { ...p, w: size(l.size) } : p; });
    const n = [...b.longs.map((p) => [p.t, 1] as const), ...b.shorts.map((p) => [p.t, -1] as const)].filter(([t, s]) => to.get(t)?.side === s).length;
    if (!n) return;
    const some = changes.slice(0, 12).map((l) => `${l.t}  ${l.now == null ? "no size" : p2(l.now)} → ${p2(size(l.size))}`).join("\n");
    const rest = elsewhere > 0.05 ? `Another ${p1(elsewhere)} of the book is suggested for names you don't hold, and isn't copied. To spread all of it over your Book, tick “Only names in my Book” first.\n\n` : "";
    if (!window.confirm(`Set the size of ${n} position${n === 1 ? "" : "s"} in your Long/Short Book?\n\n${some}${changes.length > 12 ? `\nand ${changes.length - 12} more` : ""}\n\n${rest}No position is added, removed or switched. Your Book as it stands is saved as a snapshot first, so you can undo this on the Book page.`)) return;
    saveBookSnapshot({ date: bookToday(), note: `Before sizes from Daily Ranks (${setup.name}, closes of ${run.date})`, from: b });
    setBook({ ...b, longs: apply(b.longs, 1), shorts: apply(b.shorts, -1) });
    toast({ title: `${n} size${n === 1 ? "" : "s"} set in your Book`, description: "The Book from before is in its snapshots." });
  };

  const th = (key: string, label: string, align: "left" | "right" = "right") => (
    <th className={`${HEAD_CELL} px-2 py-1.5 font-medium text-${align}`}><ColHead label={label} col={key} hint={DR_SIZE_COLUMNS[key]} align={align} sort={sort} wrap={label.length > 12} filter={<ColumnFilterButton cf={cf} columnKey={key} rows={lines} />} /></th>
  );
  const card = "rounded border border-border bg-card p-3 space-y-2", cell = "px-2 py-1", num = `${cell} text-right tabular-nums`;
  const mult = (x: number) => `× ${x.toFixed(2)}`;
  const totals: Array<[string, number, number, number]> = [["Long", now.long, plan.longPct, o.longPct], ["Short", now.short, plan.shortPct, o.shortPct], ["Gross", now.long + now.short, plan.longPct + plan.shortPct, o.longPct + o.shortPct], ["Net", now.long - now.short, plan.longPct - plan.shortPct, o.longPct - o.shortPct]];
  const match = { longPct: Math.round(10 * now.long) / 10, shortPct: Math.round(10 * now.short) / 10 };
  // A side that can't fill leaves the book leaning. The other side, shrunk to keep the net you asked for:
  const netAsked = o.longPct - o.shortPct, down1 = (x: number) => Math.floor(10 * x) / 10;
  const bothFit = Math.min(plan.longPct, plan.shortPct + netAsked), evened = plan.short.length && bothFit > 0.1 && bothFit - netAsked > 0.1 && Math.abs(plan.longPct - plan.shortPct - netAsked) > 0.5 ? { longPct: down1(bothFit), shortPct: down1(bothFit - netAsked) } : null;
  const canMatch = sized && match.longPct + match.shortPct >= 5 && (Math.abs(match.longPct - o.longPct) >= 1 || Math.abs(match.shortPct - o.shortPct) >= 1);

  return (
    <div className="space-y-3 p-3" data-testid="dr-sizes">
      <p className={`text-[11px] ${proof.proof === "none" ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground"}`} data-testid="dr-size-proof">{proof.text}</p>

      <section className="flex items-center gap-x-4 gap-y-2 flex-wrap text-[11px] text-muted-foreground" data-testid="dr-size-settings">
        <label className="inline-flex items-center gap-1.5">Long <NumberBox testId="dr-size-long" label="Long target, % of the book" value={o.longPct} onCommit={(v) => patch({ longPct: v })} />%</label>
        <label className="inline-flex items-center gap-1.5">Short <NumberBox testId="dr-size-short" label="Short target, % of the book" value={o.shortPct} onCommit={(v) => patch({ shortPct: v })} />%</label>
        {canMatch && <Hinted id="dr-size-match"><button type="button" onClick={() => patch(match)} className="underline underline-offset-2 hover:text-foreground" data-testid="dr-size-match">Use my Book's totals ({match.longPct}% / {match.shortPct}%)</button></Hinted>}
        <label className="inline-flex items-center gap-1.5">Largest position <NumberBox testId="dr-size-max" label="Largest position, % of the book" value={o.maxPct} onCommit={(v) => patch({ maxPct: v })} />%</label>
        <label className="inline-flex items-center gap-1.5">Ignore changes under <NumberBox testId="dr-size-band" label="Ignore changes under, % of the book" value={o.band} onCommit={(v) => patch({ band: v })} />%</label>
        <Check testId="dr-size-abs" on={o.useAbs} onChange={(v) => patch({ useAbs: v })}>Smaller when its own reading disagrees</Check>
        <Check testId="dr-size-vol" on={o.useVol} onChange={(v) => patch({ useVol: v })}>Smaller when it's jumpy</Check>
        <Check testId="dr-size-cap" on={o.useCap} onChange={(v) => patch({ useCap: v })}>Limit by trading volume</Check>
        {(o.heldOnly || (anyHeld && inBook < run.names.length)) && <Check testId="dr-size-held" on={o.heldOnly} onChange={(v) => patch({ heldOnly: v })}>Only names in my Book</Check>}
      </section>

      <div className="grid gap-4 grid-cols-[minmax(0,1fr)] lg:grid-cols-3 items-start">
        <section className={card}>
          <h2 className="text-xs font-semibold">Totals, % of the book</h2>
          <table className="w-full text-xs" data-testid="dr-size-totals">
            <thead><tr className="border-b border-border text-muted-foreground"><th /><th className={`${num} font-medium`}>In Book now</th><th className={`${num} font-medium`}>Suggested</th><th className={`${num} font-medium`}>Target</th></tr></thead>
            <tbody>{totals.map(([k, a, b, c]) => <tr key={k} className="border-b border-border/50 last:border-0"><td className="py-1">{k}</td><td className={num}>{sized ? (k === "Net" ? plus(a, 1) : p1(a)) : "—"}</td><td className={`${num} font-semibold`}>{k === "Net" ? plus(b, 1) : p1(b)}</td><td className={`${num} text-muted-foreground`}>{k === "Net" ? plus(c, 1) : p1(c)}</td></tr>)}</tbody>
          </table>
          <div className="space-y-1 text-[11px] text-muted-foreground leading-snug">
            {([1, -1] as const).map((side) => {
              const by = plan.short.find((x) => x.side === side)?.by ?? 0, full = plan.full.includes(side);
              if (!by && !full) return null;
              const on = lines.filter((l) => l.side === side && l.cappedBy), vol = on.filter((l) => l.cappedBy === "volume").length, word = side > 0 ? "long" : "short";
              const why = !lines.some((l) => l.side === side) ? `No name is on the ${word} side` : full ? `Every ${word} is at its limit (${[vol ? `${vol} by trading volume` : "", on.length - vol ? `${on.length - vol} by the largest size allowed` : ""].filter(Boolean).join(", ")}), so the ranking isn't deciding sizes there` : "";
              return <p key={side} className="text-amber-700 dark:text-amber-400" data-testid={`dr-size-limit-${word}`}>{why}{by ? `${why ? ", and the" : `The ${word}`} side stops ${p1(by)} short of its target` : ""}.</p>;
            })}
            {evened && <p><Hinted id="dr-size-even"><button type="button" className="underline underline-offset-2 hover:text-foreground" onClick={() => patch(evened)} data-testid="dr-size-even">Set targets to {evened.longPct}% / {evened.shortPct}%</button></Hinted> to bring the net back to {plus(o.longPct - o.shortPct, 1)}.</p>}
            <p>Long and short count together, on a ${cfg.aumMM.toLocaleString("en-US")}M book. The book size and volume rules come from Liquidity Capacity.</p>
            {off.length > 0 && <p data-testid="dr-size-off">{off.length} Book position{off.length === 1 ? " isn't" : "s aren't"} on this list{offPct > 0 ? ` (${p1(offPct)} of the book)` : ""} and {off.length === 1 ? "isn't" : "aren't"} counted here.</p>}
            {anyHeld && !sized && <p>Your Book has no sizes yet, so there is nothing to compare with.</p>}
            {plan.skipped.length > 0 && <p data-testid="dr-size-skipped">{plan.skipped.length} name{plan.skipped.length === 1 ? " is" : "s are"} too close to call, so {plan.skipped.length === 1 ? "it gets" : "they get"} no size: {plan.skipped.slice(0, 12).join(", ")}{plan.skipped.length > 12 ? ` and ${plan.skipped.length - 12} more` : ""}.</p>}
            {o.useCap && !adv.map && <p>Reading trading volume…</p>}
            {adv.failed ? <p className="text-amber-700 dark:text-amber-400">Some trading volumes couldn't be read, so those sizes aren't limited by volume.</p> : noVol > 0 && <p>{noVol} name{noVol === 1 ? " has" : "s have"} no volume figure, so volume doesn't limit {noVol === 1 ? "it" : "them"}.</p>}
          </div>
        </section>
        <section className={card}>
          <h2 className="text-xs font-semibold">Where the suggested book leans</h2>
          <table className="w-full text-xs" data-testid="dr-size-tilts">
            <thead><tr className="border-b border-border text-muted-foreground"><th className="py-1 text-left font-medium">Group</th><th className={`${num} font-medium`}>Long</th><th className={`${num} font-medium`}>Short</th><th className={`${num} font-medium`}>Net</th></tr></thead>
            <tbody>{tilts.slice(0, 8).map((x) => <tr key={x.k} className="border-b border-border/50 last:border-0"><td className="py-1 max-w-[11rem] truncate" title={x.k}>{x.k}</td><td className={num}>{x.long ? p1(x.long) : "—"}</td><td className={num}>{x.short ? p1(x.short) : "—"}</td><td className={`${num} ${sideText(x.net >= 0 ? 1 : -1)}`}>{plus(x.net, 1)}</td></tr>)}</tbody>
          </table>
          {tilts.length > 8 && <p className="text-[11px] text-muted-foreground">and {tilts.length - 8} smaller.</p>}
        </section>
        <section className={card}>
          <h2 className="text-xs font-semibold">Same side, moving together</h2>
          {!together ? <p className="text-[11px] text-muted-foreground">Comes with the next run.</p> : together.length === 0 ? <p className="text-[11px] text-muted-foreground">No two names on one side have moved alike over the last year (correlation of 0.8 or more).</p> : (
            <ul className="space-y-1.5 text-[11px]" data-testid="dr-size-together">
              {together.slice(0, 6).map((g) => <li key={g.names.join()}><b className={sideText(g.side)}>{sideWord(g.side)} {p1(g.size)}</b> in {g.names.length} names that move as one ({g.lo === g.hi ? g.lo.toFixed(2) : `${g.lo.toFixed(2)} to ${g.hi.toFixed(2)}`}): <span className="font-mono">{g.names.slice(0, 10).join(" ")}</span>{g.names.length > 10 ? ` and ${g.names.length - 10} more` : ""}</li>)}
              {together.length > 6 && <li className="text-muted-foreground">and {together.length - 6} smaller groups.</li>}
            </ul>
          )}
          {!!together?.length && <p className="text-[11px] text-muted-foreground leading-snug">A group like this is closer to one large bet than to several small ones. The sizes don't correct for it.</p>}
        </section>
      </div>

      <div className="flex items-center gap-2 flex-wrap text-[11px] text-muted-foreground">
        <Hinted id="dr-size-copy"><Button size="sm" variant="outline" className="h-7 text-xs px-2" disabled={!changes.length} onClick={() => void copy()} data-testid="dr-size-copy"><NotebookPen className="w-3 h-3 mr-1" />{changes.length ? `Copy ${changes.length} size${changes.length === 1 ? "" : "s"} to my Book…` : anyHeld ? "Your Book already matches" : "None of these is in your Book"}</Button></Hinted>
        <Hinted id="dr-size-csv"><button type="button" onClick={exportCsv} className="inline-flex items-center gap-1 hover:text-foreground" data-testid="dr-size-csv"><Download className="w-3 h-3" /> Sizes CSV</button></Hinted>
        <span>Sizes for the closes of {closeDay(run.date)}. Suggestions only: nothing trades, and the Book changes only if you copy them.</span>
      </div>
      <ColumnFilterBar cf={cf} shown={shown.length} total={lines.length} />
      <ScrollTable className="rounded border border-border bg-card" maxHeight="75vh" testId="dr-size-table">
        <table className="w-full text-xs whitespace-nowrap">
          <thead className={STICKY_HEAD}><tr className="border-b border-border text-muted-foreground align-bottom">
            <th className={`${STICKY_CORNER} px-2 py-1.5 font-medium text-left`}><ColHead label="Rank" col="rank" hint={DR_SIZE_COLUMNS.rank} sort={sort} wrap={false} filter={<ColumnFilterButton cf={cf} columnKey="rank" rows={lines} />} /></th>
            {th("t", "Ticker", "left")}{th("name", "Company", "left")}{th("kind", "Group", "left")}{th("side", "Side", "left")}{th("now", "Now")}{th("size", "Suggested")}{th("change", "Change")}{th("act", "Do", "left")}{th("tier", "Tier", "left")}
            {th("conviction", "Rank score")}{th("absMult", "Own reading", "left")}{th("volMult", "Volatility")}{th("capPct", "Volume limit")}
          </tr></thead>
          <tbody>
            {shown.map((l) => (
              <tr key={l.t} className="group border-b border-border/50 hover:bg-accent/50" data-testid={`dr-size-row-${l.t}`}>
                <td className="sticky left-0 z-10 bg-card px-2 py-1 font-semibold tabular-nums">{l.rank}</td>
                <td className={`${cell} font-mono font-semibold`}>{l.t}</td>
                <td className={`${cell} max-w-[160px] truncate`} title={l.name}>{l.name}</td>
                <td className={`${cell} max-w-[130px] truncate text-muted-foreground`} title={l.kind}>{l.kind}</td>
                <td className={cell}><span className={sideText(l.side)} title={l.held != null ? "Your Book's side" : "Picked by the list: it isn't in your Book"}>{sideWord(l.side)}</span>{l.against && <span className="ml-1.5 text-amber-700 dark:text-amber-400" title={l.side > 0 ? "You are long a name that loses to most of the others" : "You are short a name that beats most of the others"}>against you</span>}</td>
                <td className={num}>{l.held == null ? <span className="text-muted-foreground">—</span> : p2(l.now)}</td>
                <td className={`${num} font-semibold`} title={`$${((l.size / 100) * cfg.aumMM).toFixed(0)}M${l.cappedBy === "volume" ? ". Held down by its trading volume" : l.cappedBy ? ". The largest size allowed" : ""}`}>{p2(l.size)}{l.cappedBy && <span className="ml-1 font-normal text-muted-foreground">{l.cappedBy === "max" ? "max" : "vol"}</span>}</td>
                <td className={num}>{l.change == null || l.held == null ? <span className="text-muted-foreground">—</span> : plus(l.change)}</td>
                <td className={`${cell} ${l.act === "hold" ? "text-muted-foreground" : ""}`}>{ACT[l.act]}</td>
                <td className={`${cell} text-muted-foreground`}>{l.tier}</td>
                <td className={num}>{Math.round(100 * l.conviction)}</td>
                <td className={`${cell} tabular-nums`}>{o.useAbs && l.a != null ? <>{mult(l.absMult)} <span className={READING_TEXT[readingOf(l.a)]}>{READING_LABEL[readingOf(l.a)].toLowerCase()}</span></> : <span className="text-muted-foreground">—</span>}</td>
                <td className={num}>{o.useVol && l.v != null ? <>{mult(l.volMult)} <span className="text-muted-foreground">at {Math.round(100 * l.v)}%</span></> : <span className="text-muted-foreground">—</span>}</td>
                <td className={`${num} text-muted-foreground`}>{!o.useCap || l.capPct == null ? "—" : l.capPct >= 100 ? "none" : `${l.capPct.toFixed(1)}%`}</td>
              </tr>
            ))}
            {!shown.length && <tr><td colSpan={14} className="px-3 py-6 text-center text-muted-foreground">{lines.length ? "No stock passes these column filters." : o.heldOnly ? "None of your Book's names is on this list." : "No name gets a size today."}</td></tr>}
          </tbody>
        </table>
      </ScrollTable>
    </div>
  );
}
