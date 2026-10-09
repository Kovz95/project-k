// Screen adapters for nightly alerts: spec → hits. Each adapter calls the
// same engine module its screen page calls (imported from the client via
// "@/lib/…"), fed by the client's own loaders (see worker.ts). Runs only
// inside the alert worker thread.
import type { AlertHit, AlertUniverse } from "@shared/alerts";

export type Adapter = (spec: any) => Promise<AlertHit[]>;

/** The spec's frozen name list, or a basket's live membership. */
async function resolveTargets(targets: string[] | undefined, universe: AlertUniverse | undefined): Promise<string[]> {
  if (universe?.kind === "basket") {
    const res = await fetch("/api/baskets");
    const body = await res.json().catch(() => null);
    const b = (body?.baskets ?? []).find((x: any) => x?.id === universe.id);
    if (!b) throw new Error(`basket "${universe.id}" no longer exists`);
    return (b.tickers as string[]).map((t) => String(t).toUpperCase());
  }
  if (!Array.isArray(targets) || !targets.length) throw new Error("the alert has no names to scan");
  return targets;
}

let dataLastDate: string | null = null;
/** Last date of the app's date axis (prices, incl. the Yahoo extension). */
async function lastDataDate(): Promise<string | null> {
  if (dataLastDate) return dataLastDate;
  const r = await fetch("/api/data/status").then((x) => x.json()).catch(() => null);
  dataLastDate = typeof r?.lastDate === "string" ? r.lastDate : null;
  return dataLastDate;
}
const CAL_DAYS_PER_BAR: Record<string, number> = { hourly: 0.25, daily: 1.5, weekly: 7, monthly: 31 };
/** An event is news only if it falls within the screen's own freshness
 *  window measured from TODAY's data date — a series that stopped updating
 *  (delisted, stale feed) keeps a "fresh" last event relative to its own last
 *  bar forever, which the page shows but an alert must not report. */
async function isRecent(date: string | undefined, freq: string, windowBars: number): Promise<boolean> {
  if (!date) return true;
  const last = await lastDataDate();
  if (!last) return true;
  const days = (Date.parse(last) - Date.parse(date.slice(0, 10))) / 86_400_000;
  return days <= Math.max(4, (windowBars + 2) * (CAL_DAYS_PER_BAR[freq] ?? 1.5));
}

const arrow = (d: "up" | "down") => (d === "up" ? "▲" : "▼");
const fmt = (v: number | null | undefined, digits = 2) => (v == null || !Number.isFinite(v) ? "–" : v.toFixed(digits));

// ── MA Slope Inflections (/ma-slope) — page: pages/MaSlope.tsx runScan ──
// A hit = a FRESH inflection (within freshBars) on the scan's best config.
// Identity ignores which config won (auto mode can switch configs between
// runs): ticker + event kind + direction + event date.
const maSlope: Adapter = async (spec) => {
  const { runUniverseScan } = await import("@/lib/maSlopeSweep");
  const tickers = await resolveTargets(spec.targets, spec.universe);
  const rows = await runUniverseScan({
    tickers,
    freq: spec.freq,
    mode: spec.mode,
    freshBars: spec.freshBars,
    primaryHorizonBars: spec.primaryHorizonBars,
    minEvents: spec.minEvents,
    holdoutFrac: spec.holdoutFrac,
  });
  const hits: AlertHit[] = [];
  for (const r of rows) {
    const b = r.status === "ok" ? r.best : null;
    if (!r.fresh || !b?.lastEvent) continue;
    const ev = b.lastEvent;
    if (!(await isRecent(ev.dailyDate, spec.freq, spec.freshBars))) continue;
    hits.push({
      key: `${r.ticker}|${ev.kind}|${ev.direction}|${ev.dailyDate}`,
      subject: r.ticker,
      label: `${arrow(ev.direction)} ${ev.kind === "slope" ? "slope flip" : "curvature flip"} · ${b.maType.toUpperCase()} ${b.period}`,
      direction: ev.direction === "up" ? 1 : -1,
      date: ev.dailyDate,
      detail: `${b.side} edge ${fmt(b.edge)}pp · t ${fmt(b.tStat, 1)} · ${b.side === "up" ? b.nUp : b.nDown} events`,
    });
  }
  return hits;
};

export const ADAPTERS: Record<string, Adapter> = {
  "ma-slope": maSlope,
};
