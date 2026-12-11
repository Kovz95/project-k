// Daily Ranks (docs/daily-ranks-plan.md): saved groups of stocks, each ranked 1…N every trading
// night by comparing every pair, with each stock's own up/down reading beside its place. The ranking
// is made on the server (server/dailyRanks); this page shows it, its history and whether it works.
import { formatEventTime, formatRunAt } from "@/lib/timeFormat";
import { useTimeZone } from "@/lib/timeZone";
import { useEffect, useMemo, useState } from "react";
import { Compass, Download, Loader2, Pencil, Play, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Hinted } from "@/components/Hinted";
import { ValuationAsOfChip } from "@/components/ValuationAsOf";
import { useToast } from "@/hooks/use-toast";
import { useBook } from "@/lib/bookStore";
import { downloadCsv } from "@/lib/csvExport";
import { usePersistedSort } from "@/lib/useTableSort";
import { DEFAULT_METHOD, DEFAULT_SMOOTH, GROUP_LEVEL_LABEL, READING_LABEL, judgingOf, readingOf, type DailyGroup } from "@/lib/dailyRank";
import type { DailyLatest, DailySetupInfo } from "@/lib/dailyRanksApi";
import { closeDay, deleteSetup, runSetupNow, saveSetup, testSentence, useDailyLatest, useDailySetups, useWorkbookCount } from "@/lib/dailyRanksClient";
import "@/lib/hints/dailyRanks";
import { navigateToSection } from "@/stock-alerts/lib/nav";
import { SetupEditor } from "@/components/dailyRanks/SetupEditor";
import { TodayTab, useTodayRows, type TodayRow } from "@/components/dailyRanks/TodayTab";
import { OverTimeTab } from "@/components/dailyRanks/OverTimeTab";
import { RecordTab } from "@/components/dailyRanks/RecordTab";
import { SizesTab } from "@/components/dailyRanks/SizesTab";

const TABS = [{ id: "today", label: "Today" }, { id: "sizes", label: "Sizes" }, { id: "history", label: "Over time" }, { id: "record", label: "Track record" }] as const;
type Tab = (typeof TABS)[number]["id"];

function exportCsv(d: DailyLatest, rows: TodayRow[]) {
  const s = d.setup;
  const how = `${s.spec.judging.label}${s.spec.smooth > 1 ? `, ${s.spec.smooth}-day average` : ""}${s.spec.within ? `, within ${GROUP_LEVEL_LABEL[s.spec.within]}` : ""}`;
  downloadCsv(`daily-ranks-${s.name.replace(/[^\w-]+/g, "-").toLowerCase()}-${d.run!.date}.csv`,
    rows.map((r) => [r.r, r.t, r.name, r.kind, r.side, r.d1, r.w1, r.w, r.l, r.c, r.s, r.lo, r.hi, r.a == null ? "" : READING_LABEL[readingOf(r.a)], r.a, r.own, r.v == null ? "" : Math.round(1000 * r.v) / 10, d.run!.cash, d.run!.date, s.name, how]),
    ["Rank", "Ticker", "Company", s.spec.within ? "Compared within" : "Group", "Book side", "Moved 1 day", "Moved 1 week", "Beats", "Loses", "Too close", "Average margin", "Best place by one measure", "Worst place by one measure", "On its own", "Strength (-100 to 100)", "Own rank", "Volatility %", "Cash would rank", "Closes of", "List", "Judged by"]);
}

function SetupView({ setup, tab, running, waiting }: { setup: DailySetupInfo; tab: Tab; running: boolean; waiting: boolean }) {
  const q = useDailyLatest(setup);
  const { toast } = useToast();
  const d = q.data;
  const busy = running || waiting;
  if (!d?.run) {
    return (
      <div className="p-6 text-sm text-muted-foreground" data-testid="dr-empty">
        {busy ? <span className="inline-flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" />{waiting ? "Waiting for another list to finish…" : "Ranking for the first time, testing it on ten years and filling in the last 60 days. It takes under a minute for most groups, and several minutes for a few hundred names."}</span>
          : q.isError ? `The list couldn't be read: ${(q.error as Error).message}`
          : q.isLoading ? "Loading…"
          : setup.last && !setup.last.ok ? <span className="text-red-600 dark:text-red-400" data-testid="dr-failed">It couldn't be ranked: {setup.last.status}.</span>
          : <span>No list yet. <button type="button" className="underline underline-offset-2" onClick={() => void runSetupNow(setup.id).catch((e) => toast({ title: "Couldn't start it", description: e.message, variant: "destructive" }))} data-testid="dr-quick-first">Rank it now</button></span>}
      </div>
    );
  }
  return <Loaded d={d} setup={setup} tab={tab} />;
}

function Loaded({ d, setup, tab }: { d: DailyLatest; setup: DailySetupInfo; tab: Tab }) {
  const tz = useTimeZone();
  const rows = useTodayRows(d);
  const proof = testSentence(d.test);
  const metrics = useMemo(() => setup.spec.judging.specs.map((s) => s.series?.metric).filter((m): m is string => !!m), [setup]);
  const tickers = useMemo(() => d.run!.names.map((x) => x.t), [d]);
  return (
    <>
      <div className="px-3 pt-2 space-y-1 text-[11px]">
        <div className="flex items-center gap-x-2 gap-y-1 flex-wrap text-muted-foreground" data-testid="dr-status">
          <span><b className="text-foreground">Closes of {closeDay(d.run!.date)}</b> · {d.run!.names.length.toLocaleString("en-US")} names · {d.run!.pairs.toLocaleString("en-US")} pairs · {setup.spec.judging.label}{setup.spec.smooth > 1 ? `, averaged over ${setup.spec.smooth} closes` : ""}{setup.spec.within ? `, within the same ${GROUP_LEVEL_LABEL[setup.spec.within]}` : ""}</span>
          {metrics.length > 0 && <ValuationAsOfChip metrics={metrics} tickers={tickers} />}
          <Hinted id="dr-csv"><button type="button" onClick={() => exportCsv(d, rows)} className="inline-flex items-center gap-1 hover:text-foreground" data-testid="dr-csv"><Download className="w-3 h-3" /> CSV</button></Hinted>
        </div>
        {setup.last && !setup.last.ok && <p className="text-red-600 dark:text-red-400" data-testid="dr-failed">The last run ({formatEventTime(setup.last.at, tz)}) failed: {setup.last.status}. This is the list before it.</p>}
        {tab === "today" && <p className={proof.proof === "none" ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground"} data-testid="dr-proof">{proof.text}</p>}
      </div>
      {tab === "today" ? <TodayTab d={d} setup={setup} rows={rows} /> : tab === "sizes" ? <SizesTab d={d} setup={setup} rows={rows} /> : tab === "history" ? <OverTimeTab d={d} setup={setup} /> : <RecordTab d={d} setup={setup} />}
    </>
  );
}

export default function DailyRanks() {
  const tz = useTimeZone();
  const { toast } = useToast();
  const q = useDailySetups();
  const setups = q.data?.setups ?? [], state = q.data?.state;
  const book = useBook(), inWorkbook = useWorkbookCount();
  // The list and tab on show: kept through a refresh and in the workspace.
  const [view, setView] = usePersistedSort<{ setup: number; tab: string }>("dr-view", { setup: 0, tab: "today" });
  const picked = view.setup, tab = (TABS.find((t) => t.id === view.tab)?.id ?? "today") as Tab;
  const setPicked = (id: number) => setView((v) => ({ ...v, setup: id })), setTab = (t: Tab) => setView((v) => ({ ...v, tab: t }));
  const [editor, setEditor] = useState<"new" | DailySetupInfo | null>(null);
  const setup = setups.find((s) => s.id === picked) ?? setups[0] ?? null;

  useEffect(() => { document.querySelector('[data-testid="dr-body"]')?.scrollTo(0, 0); }, [setup?.id, tab]);

  const attempt = async (fn: () => Promise<unknown>, fail: string) => { try { await fn(); } catch (e: any) { toast({ title: fail, description: e?.message ?? String(e), variant: "destructive" }); } };
  const quick = (name: string, group: DailyGroup, groupLabel: string) => attempt(async () => { const s = await saveSetup({ name, spec: { group, groupLabel, judging: judgingOf(DEFAULT_METHOD), within: null, smooth: DEFAULT_SMOOTH } }); setPicked(s.id); }, "Couldn't save it");
  const inBook = book.longs.length + book.shorts.length;
  const has = (k: DailyGroup["kind"]) => setups.some((s) => s.spec.group.kind === k);
  const quicks = [
    ...(!has("book") && inBook >= 3 ? [{ name: "My Book", count: inBook, go: () => quick("My Book", { kind: "book", side: "all" }, "Long/Short Book") }] : []),
    ...(!has("workbook") && inWorkbook >= 3 ? [{ name: "Whole workbook", count: inWorkbook, go: () => quick("Whole workbook", { kind: "workbook" }, "Whole workbook") }] : []),
  ];
  const running = !!setup && state?.running === setup.id, waiting = !!setup && !!state?.queued.includes(setup.id);

  return (
    <div className="flex flex-col h-full overflow-hidden" data-testid="daily-ranks">
      <header className="shrink-0 border-b border-border px-3 py-2 space-y-2">
        <div className="flex items-center gap-2 flex-wrap">
          <h1 className="text-sm font-semibold mr-1">Daily Ranks</h1>
          <div className="flex items-center gap-1 flex-wrap" data-testid="dr-setups">
            {setups.map((s) => (
              <Hinted key={s.id} id="dr-setup"><button type="button" onClick={() => setPicked(s.id)} aria-pressed={s.id === setup?.id} data-testid={`dr-setup-${s.id}`}
                className={`inline-flex items-center gap-1.5 h-7 px-2 rounded border text-xs max-w-[240px] ${s.id === setup?.id ? "border-primary bg-primary/10 font-semibold" : "border-border text-muted-foreground hover:text-foreground"}`}>
                {state?.running === s.id ? <Loader2 className="w-3 h-3 animate-spin shrink-0" /> : s.last && !s.last.ok ? <span className="w-1.5 h-1.5 rounded-full bg-red-600 shrink-0" aria-label="last run failed" /> : null}
                <span className="truncate">{s.name}</span>{!s.enabled && <span className="text-[10px] font-normal text-muted-foreground">off</span>}
              </button></Hinted>
            ))}
            <Hinted id="dr-new"><Button size="sm" variant={setups.length ? "outline" : "default"} className="h-7 text-xs px-2" onClick={() => setEditor("new")} data-testid="dr-new"><Plus className="w-3 h-3 mr-1" />New list</Button></Hinted>
            {setups.length > 0 && quicks.map((x) => <button key={x.name} type="button" onClick={() => void x.go()} className="h-7 px-2 rounded border border-dashed border-border text-xs text-muted-foreground hover:text-foreground" data-testid={`dr-quick-${x.name.replace(/\W+/g, "-").toLowerCase()}`}>+ {x.name} ({x.count})</button>)}
          </div>
        </div>
        {setup && (
          <div className="flex items-center gap-x-3 gap-y-1.5 flex-wrap">
            <div className="inline-flex rounded border border-border overflow-hidden h-7" role="tablist">
              {TABS.map((t, i) => <Hinted key={t.id} id={`dr-tab-${t.id}`}><button type="button" role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)} data-testid={`dr-tab-${t.id}`} className={`px-2.5 text-xs ${i ? "border-l border-border" : ""} ${tab === t.id ? "bg-primary text-primary-foreground" : "bg-card text-muted-foreground hover:text-foreground"}`}>{t.label}</button></Hinted>)}
            </div>
            <div className="flex items-center gap-1 flex-wrap text-[11px] text-muted-foreground">
              <Hinted id="dr-direction"><Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => navigateToSection(`/direction?group=daily:${setup.id}&label=${encodeURIComponent(setup.name)}`)} data-testid="dr-direction"><Compass className="w-3 h-3 mr-1" />Direction now</Button></Hinted>
              <Hinted id="dr-change"><Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => setEditor(setup)} data-testid="dr-change"><Pencil className="w-3 h-3 mr-1" />Change</Button></Hinted>
              <Hinted id="dr-run"><Button size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={running || waiting} onClick={() => void attempt(() => runSetupNow(setup.id), "Couldn't start it")} data-testid="dr-run">{running || waiting ? <Loader2 className="w-3 h-3 mr-1 animate-spin" /> : <Play className="w-3 h-3 mr-1" />}{running ? "Ranking…" : waiting ? "Waiting…" : "Run now"}</Button></Hinted>
              <Hinted id="dr-delete"><Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => { if (window.confirm(`Remove “${setup.name}”? Its ${setup.lists} saved days go with it.`)) void attempt(async () => { await deleteSetup(setup.id); setPicked(0); }, "Couldn't remove it"); }} data-testid="dr-delete" aria-label={`Remove ${setup.name}`}><Trash2 className="w-3 h-3" /></Button></Hinted>
              <Hinted id="dr-nightly" span><label className="inline-flex items-center gap-1.5 cursor-pointer"><Switch checked={setup.enabled} onCheckedChange={(v) => void attempt(() => saveSetup({ id: setup.id, enabled: v }), "Couldn't change it")} data-testid="dr-nightly" className="scale-75" />Every trading night</label></Hinted>
              {setup.enabled && state?.nextScheduledAt && <span className="hidden md:inline" data-testid="dr-next">· next {formatRunAt(state.nextScheduledAt, tz)}</span>}
            </div>
          </div>
        )}
      </header>
      <main className="flex-1 min-h-0 overflow-y-auto" data-testid="dr-body">
        {q.isLoading ? <p className="p-6 text-sm text-muted-foreground">Loading…</p>
          : q.isError ? <p className="p-6 text-sm text-red-600 dark:text-red-400" data-testid="dr-load-error">Daily Ranks couldn't be read: {(q.error as Error).message}</p>
          : setup ? <SetupView key={setup.id} setup={setup} tab={tab} running={running} waiting={waiting} />
          : (
            <div className="p-6 max-w-[70ch] space-y-3" data-testid="dr-start">
              <p className="text-sm">Pick a group of stocks and save it. After each close, every pair in it is compared and the results become one list from 1 to N. Each stock also gets a reading on its own: up or down, and how strongly.</p>
              <div className="flex gap-2 flex-wrap">
                {quicks.map((x) => <Button key={x.name} size="sm" variant="outline" className="text-xs" onClick={() => void x.go()} data-testid={`dr-quick-${x.name.replace(/\W+/g, "-").toLowerCase()}`}>Rank {x.name === "My Book" ? "my Book" : "the whole workbook"} ({x.count} names)</Button>)}
                <Button size="sm" className="text-xs" onClick={() => setEditor("new")} data-testid="dr-quick-new">Pick a group…</Button>
              </div>
            </div>
          )}
      </main>
      {editor && <SetupEditor setup={editor === "new" ? null : editor} onClose={() => setEditor(null)} onSaved={(s) => { setPicked(s.id); setTab("today"); setEditor(null); }} />}
    </div>
  );
}
