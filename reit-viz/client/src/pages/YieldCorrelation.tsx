// Macro → Yield Corr: REIT returns vs Treasury yield changes. Native rebuild of
// the former standalone :8091 app (16 views); analytics served by
// server/yieldCorr.ts at /api/yc/*. Views live in ./yieldcorr/.

import { formatMoment, type TimeView } from "@/lib/timeFormat";
import { useTimeView } from "@/lib/timeZone";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { API_BASE } from "@/lib/queryClient";
import { usePageState } from "@/lib/pageState";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  KpiCard, PE, fullDate, sectorGroupOf, setYcSectors, ycGroupNames,
  type YcDashboard, type YcFreshness, type YcRankingRow, type YcSector,
} from "./yieldcorr/shared";
import {
  AdjustedRolling, CorrMatrix, CurveOverlay, CurveRanking, ExcessReturn, PriceOverlay, RealRate, Regime,
  RollingBeta, RollingCorr, RollingCurve, SectorMap, SpreadSensitivity, StatTests,
} from "./yieldcorr/views";
import SpreadTA from "./yieldcorr/SpreadTA";

const WINDOWS = [
  { v: "63", l: "63d rolling (3mo)" }, { v: "126", l: "126d rolling (6mo)" }, { v: "252", l: "252d rolling (1yr)" },
  { v: "504", l: "504d rolling (2yr)" }, { v: "756", l: "756d rolling (3yr)" },
];
// Return frequency: daily REIT closes and FRED constant-maturity yields aren't snapshotted at the
// same moment, so daily rate betas are noisy; weekly (week-end to week-end) is the usual remedy.
const FREQS = [{ v: "daily", l: "D" }, { v: "weekly", l: "W" }, { v: "monthly", l: "M" }] as const;
type YcFreq = (typeof FREQS)[number]["v"];
const TAB_GROUPS = [
  { id: "core", label: "Core Analysis", tabs: [["overlay", "Price Overlay"], ["curve", "Curve Overlay"], ["rolling", "Rolling Corr"], ["adjusted", "Adjusted Rolling"], ["matrix", "Corr Matrix"], ["stats", "Stat Tests"]] },
  { id: "advanced", label: "Advanced", tabs: [["rollingCurve", "Rolling Curve"], ["ranking", "Curve Ranking"], ["regime", "Regime"], ["beta", "Rolling Beta"], ["spread", "Spread"], ["sector", "Sector Map"], ["realrate", "Real Rate"], ["excess", "Excess Return"], ["spreadTA", "Spread TA"]] },
] as const;
const ALL_TABS: string[] = TAB_GROUPS.flatMap((g) => g.tabs.map(([v]) => v));

const getJson = async <T,>(path: string): Promise<T> => {
  const r = await fetch(`${API_BASE || ""}${path}`);
  const body = await r.json();
  if (!r.ok) throw new Error(body?.error || `HTTP ${r.status}`);
  return body as T;
};

function TickerPicker({ value, onChange, tickers }: { value: string; onChange: (t: string) => void; tickers: string[] }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (open) requestAnimationFrame(() => input.current?.focus()); else setQ(""); }, [open]);
  const groups = useMemo(() => {
    const s = q.toLowerCase();
    const hit = tickers.filter((t) => t.toLowerCase().includes(s) || sectorGroupOf(t).toLowerCase().includes(s));
    const out: [string, string[]][] = [];
    const seen = new Set<string>();
    for (const g of ycGroupNames(tickers)) {
      const list = hit.filter((t) => sectorGroupOf(t) === g);
      if (list.length) { out.push([g, list]); list.forEach((t) => seen.add(t)); }
    }
    const rest = hit.filter((t) => !seen.has(t));
    if (rest.length) out.push(["Other", rest]);
    return { out, count: hit.length };
  }, [tickers, q]);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" data-testid="yc-ticker" className="flex items-center gap-2 h-8 px-3 rounded-md border border-border bg-background text-sm hover:bg-muted/50 min-w-[140px]">
          <span className="font-semibold text-xs">{value}</span>
          <span className="text-xs text-muted-foreground truncate max-w-[110px]">{sectorGroupOf(value)}</span>
          <svg className="ml-auto w-3 h-3 text-muted-foreground shrink-0" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2"><path d="M3 5l3 3 3-3" /></svg>
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-0 max-h-[440px] flex flex-col">
        <div className="p-2 border-b border-border shrink-0">
          <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search ticker or sector..." data-testid="yc-ticker-search"
            className="w-full h-8 px-2.5 text-sm bg-muted/50 border border-border rounded-sm outline-none focus:ring-1 focus:ring-ring" />
        </div>
        <div className="overflow-y-auto flex-1 p-1">
          {groups.out.map(([g, list]) => (
            <div key={g}>
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground px-2 pt-2.5 pb-1 font-semibold select-none">{g}</div>
              <div className="grid grid-cols-4 gap-0.5 px-1">
                {list.map((t) => (
                  <button key={t} type="button" onClick={() => { onChange(t); setOpen(false); }} data-testid={`yc-ticker-${t}`}
                    className={`text-left px-2 py-1.5 text-xs rounded-sm ${t === value ? "bg-primary/20 text-primary font-semibold" : "hover:bg-muted/70"}`}>{t}</button>
                ))}
              </div>
            </div>
          ))}
          {groups.count === 0 && <p className="text-xs text-muted-foreground p-4 text-center">No tickers match "{q}"</p>}
        </div>
        <div className="text-[10px] text-muted-foreground px-3 py-1.5 border-t border-border shrink-0">{groups.count} of {tickers.length} REITs · ESC to close</div>
      </PopoverContent>
    </Popover>
  );
}

const FRESH = {
  current: { label: "Live", badge: "All Current", cls: "border-green-500/30 bg-green-500/10 text-green-800 dark:text-green-400 hover:bg-green-500/20", dot: "bg-green-400" },
  slightly_stale: { label: "Warning", badge: "Some Issues", cls: "border-yellow-500/30 bg-yellow-500/10 text-yellow-800 dark:text-yellow-400 hover:bg-yellow-500/20", dot: "bg-yellow-400 animate-pulse" },
  stale: { label: "Stale", badge: "Data Stale", cls: "border-red-500/30 bg-red-500/10 text-red-800 dark:text-red-400 hover:bg-red-500/20", dot: "bg-red-400 animate-pulse" },
};

/** The server's stamp is UTC without saying so: "2026-12-10 23:31:05". */
function updatedText(stamp: string, tv: TimeView): string {
  const d = new Date(`${stamp.replace(" ", "T")}Z`);
  return Number.isNaN(d.getTime()) ? stamp : formatMoment(d, tv);
}

function FreshnessBadge({ f }: { f: YcFreshness }) {
  const s = FRESH[f.overallStatus] ?? FRESH.stale;
  const flagged = f.items.filter((i) => i.status !== "current");
  const updated = updatedText(f.lastUpdated, useTimeView());
  const Row = ({ k, v }: { k: string; v: string }) => <div className="flex justify-between"><span>{k}</span><span className="font-medium text-foreground tabular-nums">{v}</span></div>;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button className={`flex items-center gap-1.5 h-8 px-2.5 rounded-md border text-xs ${s.cls}`} data-testid="yc-freshness">
          <span className={`w-1.5 h-1.5 rounded-full ${s.dot}`} />
          <span>{s.label}</span>
          <span className="text-muted-foreground hidden sm:inline">· {fullDate(f.latestDate)}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-0">
        <div className="p-3 border-b border-border/50">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium">Data Freshness</span>
            <Badge variant={f.overallStatus === "current" ? "default" : f.overallStatus === "slightly_stale" ? "secondary" : "destructive"}
              className={`text-[10px] ${f.overallStatus === "current" ? "bg-green-600/80 hover:bg-green-600/80" : ""}`}>{s.badge}</Badge>
          </div>
          <div className="mt-2 space-y-1 text-xs text-muted-foreground">
            <Row k="Latest market date" v={fullDate(f.latestDate)} />
            <Row k="Last rebuild" v={updated} />
            <Row k="Calendar days old" v={`${f.calendarDaysOld}d`} />
          </div>
        </div>
        <div className="p-3 border-b border-border/50">
          <div className="text-xs font-medium mb-2">Ticker Coverage ({f.totalTickers})</div>
          <div className="flex gap-3 text-xs">
            {[["bg-green-400", "Current", f.summary.current], ["bg-yellow-400", "Slight lag", f.summary.slightlyStale], ["bg-red-400", "Stale", f.summary.stale + f.summary.missing]].map(([c, l, n]) => (
              <div key={String(l)} className="flex items-center gap-1.5"><span className={`w-2 h-2 rounded-full ${c}`} /><span className="text-muted-foreground">{l}</span><span className="font-semibold tabular-nums">{n}</span></div>
            ))}
          </div>
        </div>
        {flagged.length > 0 ? (
          <div className="p-3 max-h-48 overflow-y-auto">
            <div className="text-xs font-medium mb-2 text-yellow-400">Flagged Tickers</div>
            <div className="space-y-1">
              {flagged.map((i) => (
                <div key={i.ticker} className="flex items-center justify-between text-xs">
                  <div className="flex items-center gap-1.5">
                    <span className={`w-1.5 h-1.5 rounded-full ${i.status === "slightly_stale" ? "bg-yellow-400" : "bg-red-400"}`} />
                    <span className="font-medium">{i.ticker}</span><span className="text-muted-foreground">{sectorGroupOf(i.ticker)}</span>
                  </div>
                  <span className="text-muted-foreground tabular-nums">{i.lastDate ? `${i.daysOld}d behind · ${fullDate(i.lastDate)}` : "No data"}</span>
                </div>
              ))}
            </div>
          </div>
        ) : <div className="p-3 text-xs text-muted-foreground text-center">All {f.totalTickers} REITs have data through {fullDate(f.latestDate)}</div>}
      </PopoverContent>
    </Popover>
  );
}

export default function YieldCorrelation() {
  const tv = useTimeView();
  const [ticker, setTicker] = useState("VNQ");
  const [win, setWin] = useState("252");
  const [freq, setFreq] = useState<YcFreq>("daily");
  const [tab, setTab] = useState("overlay");
  const getState = useCallback(() => ({ ticker, win, tab, freq }), [ticker, win, tab, freq]);
  const restore = useCallback((s: any) => {
    if (typeof s?.ticker === "string") setTicker(s.ticker);
    if (WINDOWS.some((w) => w.v === s?.win)) setWin(s.win);
    if (FREQS.some((f) => f.v === s?.freq)) setFreq(s.freq);
    if (ALL_TABS.includes(s?.tab)) setTab(s.tab);
  }, []);
  usePageState("yield-correlation", getState, restore);
  useWorkspaceTab("yield-correlation", getState, restore);

  const dash = useQuery<YcDashboard>({ queryKey: ["/api/yc/dashboard", win, ticker, freq], queryFn: () => getJson(`/api/yc/dashboard?window=${win}&ticker=${ticker}${freq === "daily" ? "" : `&freq=${freq}`}`), staleTime: 6 * 3600e3 });
  const heat = useQuery<{ sectors: YcSector[] }>({ queryKey: ["/api/yc/sector-heatmap"], queryFn: () => getJson("/api/yc/sector-heatmap"), staleTime: 24 * 3600e3 });
  const rank = useQuery<{ rankings: YcRankingRow[] }>({ queryKey: ["/api/yc/curve-ranking"], queryFn: () => getJson("/api/yc/curve-ranking"), staleTime: 24 * 3600e3 });
  const fresh = useQuery<YcFreshness>({ queryKey: ["/api/yc/data-freshness"], queryFn: () => getJson("/api/yc/data-freshness"), staleTime: 300e3, refetchInterval: 300e3 });
  const d = dash.data;
  // Ticker groups come with the data (the app's sub-industries); set before render.
  setYcSectors((d as any)?.sectors);
  const tickers = d?.tickers ?? [];
  const common = d ? { dash: d, ticker, window: win } : null;
  const m = d?.correlationMatrix;
  const signColor = (v: number) => (v >= 0 ? PE.positive : PE.negative);

  return (
    <div className="h-full overflow-y-auto" data-testid="yield-correlation-page">
      <header className="flex flex-wrap items-center justify-between gap-2 px-6 py-3 border-b border-border/50 bg-card/50">
        <div>
          <h1 className="text-base font-semibold tracking-tight">REIT Returns vs Yield Changes</h1>
          <p className="text-xs text-muted-foreground">
            {d ? `${fullDate(d.metadata.startDate)} — ${fullDate(d.metadata.endDate)} · ${d.metadata.dataPoints.toLocaleString()} obs · ${tickers.length} REITs` : "Loading..."}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {fresh.data && <FreshnessBadge f={fresh.data} />}
          {tickers.length > 0 && <TickerPicker value={ticker} onChange={setTicker} tickers={tickers} />}
          <div className="flex items-center h-8 rounded-md border border-border overflow-hidden text-xs" data-testid="yc-freq"
            title="Return frequency: D = daily close-to-close; W = week-end to week-end; M = month-end to month-end. The window stays in trading days (252 = a year of daily, weekly or monthly returns).">
            {FREQS.map((f) => (
              <button key={f.v} type="button" onClick={() => setFreq(f.v)} data-testid={`yc-freq-${f.v}`}
                className={`px-2.5 h-full ${freq === f.v ? "bg-primary/20 text-primary font-semibold" : "text-muted-foreground hover:bg-muted/50"}`}>{f.l}</button>
            ))}
          </div>
          <Select value={win} onValueChange={setWin}>
            <SelectTrigger className="w-[160px] h-8 text-xs" data-testid="yc-window"><SelectValue /></SelectTrigger>
            <SelectContent>{WINDOWS.map((w) => <SelectItem key={w.v} value={w.v}>{w.l}</SelectItem>)}</SelectContent>
          </Select>
        </div>
      </header>

      <main className="p-6 space-y-5">
        {dash.error ? (
          <Card className="max-w-md"><CardContent className="pt-6">
            <p className="text-destructive font-medium">Failed to load data</p>
            <p className="text-sm text-muted-foreground mt-1">{(dash.error as Error).message}</p>
          </CardContent></Card>
        ) : !d || !m || !common ? (
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-4">{[1, 2, 3].map((k) => <Skeleton key={k} className="h-20 rounded-lg" />)}</div>
            <Skeleton className="h-80 rounded-lg" />
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3" data-testid="yc-kpis">
              <KpiCard label={`${ticker} vs Δ2Y`} value={m.reit_vs_2y.toFixed(4)} detail="Return vs yield chg" color={signColor(m.reit_vs_2y)} />
              <KpiCard label={`${ticker} vs Δ5Y`} value={m.reit_vs_5y.toFixed(4)} detail="Return vs yield chg" color={signColor(m.reit_vs_5y)} />
              <KpiCard label={`${ticker} vs Δ10Y`} value={m.reit_vs_10y.toFixed(4)} detail="Return vs yield chg" color={signColor(m.reit_vs_10y)} />
              <KpiCard label="Δ2Y vs Δ5Y" value={m.yield2y_vs_5y.toFixed(4)} detail="Yield changes" color={PE.reit} />
              <KpiCard label="Δ2Y vs Δ10Y" value={m.yield2y_vs_10y.toFixed(4)} detail="Yield changes" color={PE.reit} />
              <KpiCard label="Data Points" value={(((d.metadata as any).bars as number | undefined) ?? d.metadata.dataPoints).toLocaleString()}
                detail={`${sectorGroupOf(ticker)} · ${win}d window${freq === "daily" ? "" : ` = ${(d.metadata as any).windowBars} ${freq === "weekly" ? "weeks" : "months"}`}`} />
            </div>

            <Tabs value={tab} onValueChange={setTab} className="space-y-4">
              <div className="flex flex-wrap gap-1 items-center">
                {TAB_GROUPS.map((g) => (
                  <div key={g.id} className="flex items-center gap-1">
                    <span className="text-[10px] uppercase tracking-wider text-muted-foreground px-1 font-semibold">{g.label}</span>
                    <TabsList className="bg-muted/50 h-8">
                      {g.tabs.map(([v, l]) => <TabsTrigger key={v} value={v} className="text-xs h-7 px-2.5" data-testid={`yc-tab-${v}`}>{l}</TabsTrigger>)}
                    </TabsList>
                    {g.id === "core" && <span className="text-muted-foreground dark:text-muted-foreground/85 mx-1">|</span>}
                  </div>
                ))}
              </div>
              <TabsContent value="overlay"><PriceOverlay {...common} /></TabsContent>
              <TabsContent value="curve"><CurveOverlay {...common} /></TabsContent>
              <TabsContent value="rolling"><RollingCorr {...common} /></TabsContent>
              <TabsContent value="adjusted"><AdjustedRolling {...common} /></TabsContent>
              <TabsContent value="matrix"><CorrMatrix {...common} /></TabsContent>
              <TabsContent value="stats"><StatTests {...common} /></TabsContent>
              <TabsContent value="rollingCurve"><RollingCurve {...common} /></TabsContent>
              <TabsContent value="ranking"><CurveRanking rows={rank.data?.rankings} onPick={(t) => { setTicker(t); setTab("overlay"); }} /></TabsContent>
              <TabsContent value="regime"><Regime {...common} /></TabsContent>
              <TabsContent value="beta"><RollingBeta {...common} /></TabsContent>
              <TabsContent value="spread"><SpreadSensitivity {...common} /></TabsContent>
              <TabsContent value="sector"><SectorMap sectors={heat.data?.sectors} /></TabsContent>
              <TabsContent value="realrate"><RealRate {...common} /></TabsContent>
              <TabsContent value="excess"><ExcessReturn {...common} /></TabsContent>
              <TabsContent value="spreadTA"><SpreadTA /></TabsContent>
            </Tabs>

            <div className="text-xs text-muted-foreground flex flex-wrap gap-4 py-2">
              <span>Selected: {ticker} ({sectorGroupOf(ticker)})</span>
              <span>Method: {freq === "daily" ? "Daily" : freq === "weekly" ? "Weekly" : "Monthly"} returns (%) vs Δ Yield (bps){freq === "daily" ? "" : " · Sector Map, Curve Ranking and Spread TA stay daily"}</span>
              <span>Yields: FRED DGS2, DGS5, DGS10, DFII10, T10YIE</span>
              <span>{tickers.length} REITs available</span>
              <span>Updated: {updatedText(d.metadata.lastUpdated, tv)}</span>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
