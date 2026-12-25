// When viz sends its valuations to the alert engine (server/valuationInputs.ts), and the status route. Production
// only, unless VALUATION_INPUTS=1: a run 5 minutes after start, then whenever the price update has run again or the
// data changed (an upload, a decision: both rerun the price update), checked every 5 minutes.
import fs from "fs";
import path from "path";
import type { Express } from "express";
import { getActiveMode, modeDataDir } from "./dataMode";
import { priceExtensionSettled, readExtensionState } from "./priceExtension";
import { workbookStoreBars } from "./bars";
import { compareSeries, createValuationSender, newCounts, readNames, readValuationState, type NameRead } from "./valuationInputs";

const CHECK_MS = 5 * 60_000;

/** What the figures are read from: the axis, the price update's last run and the copy's newest sync. */
function stampOf(dir: string): string {
  const mt = (f: string) => { try { return String(fs.statSync(path.join(dir, f)).mtimeMs); } catch { return "-"; } };
  const st = readExtensionState(dir);
  return [mt("dates.json"), st.appliedAt ?? "-", st.lastRun?.at ?? "-", st.workbook?.checkedAt ?? "-"].join("|");
}

export function registerValuationInputs(app: Express, schedule: boolean): void {
  const sender = createValuationSender({
    dataDir: () => modeDataDir(getActiveMode()),
    storeBars: (tickers) => {
      const r = workbookStoreBars(tickers);
      const bars = new Map<string, { symbol: string; dates: string[]; closes: number[] } | null>();
      for (const [t, b] of r.bars) bars.set(t, b ? { symbol: b.symbol, dates: b.dates, closes: b.closes } : null);
      return { synced: r.synced, bars };
    },
    workbookLastDate: (dir) => {
      const st = readExtensionState(dir);
      return st.state === "extended" ? st.workbookLastDate : undefined;
    },
    settled: () => priceExtensionSettled(),
    put: async (names, removeTickers) => {
      const { priceClient } = await import("./stockAlerts/channel");
      const r = await priceClient.putValuationInputs(
        { names, removeTickers },
        { signal: AbortSignal.timeout(120_000) },
      );
      return { names: r.namesWritten, removed: r.namesRemoved, refused: r.refused.map((x) => ({ ticker: x.ticker, reason: x.reason })) };
    },
  });

  // Counts only: which names and series are sent is the alert database's business (GetValuationInputs).
  app.get("/api/valuation-inputs", (_req, res) => {
    const mode = getActiveMode();
    const s = readValuationState(modeDataDir(mode));
    res.json({ mode, scheduled: schedule, running: sender.running(), sentNames: Object.keys(s.sent).length, noStore: s.noStore ?? null, lastRun: s.lastRun ?? null });
  });
  // The check (verify-prod what=valuation action=alerts): for every name and series sent, the engine's daily reading
  // (PriceService.GetValuationSeries, the store's bars, the stored figures) against viz's own series on every day, and
  // the bars after viz's last day against the held figure. Counts only; reads, writes nothing.
  app.get("/api/valuation-inputs/check", async (_req, res) => {
    const t0 = Date.now();
    try {
      await priceExtensionSettled();
      const { priceClient } = await import("./stockAlerts/channel");
      const { Timeframe } = await import("./stockAlerts/gen/price/v1/price");
      const dir = modeDataDir(getActiveMode());
      const closes = new Map<string, Map<string, number>>();
      const deps = {
        storeBars: (tickers: string[]) => {
          const r = workbookStoreBars(tickers);
          const bars = new Map<string, { symbol: string; dates: string[]; closes: number[] } | null>();
          for (const [t, b] of r.bars) {
            bars.set(t, b ? { symbol: b.symbol, dates: b.dates, closes: b.closes } : null);
            if (b) closes.set(b.symbol, new Map(b.dates.map((d, i) => [d, b.closes[i]])));
          }
          return { synced: r.synced, bars };
        },
        workbookLastDate: (d: string) => { const st = readExtensionState(d); return st.state === "extended" ? st.workbookLastDate : undefined; },
      };
      const c = newCounts();
      const r = await readNames(dir, deps, async ({ name, viz }: NameRead) => {
        c.names++;
        // A name's series side by side (each call reads the name's bars).
        const answers = await Promise.all(name.series.map((s) => priceClient.getValuationSeries(
          { ticker: name.ticker, key: s.key, timeframe: Timeframe.TIMEFRAME_DAILY },
          { signal: AbortSignal.timeout(60_000) },
        )));
        name.series.forEach((s, i) => {
          const a = answers[i];
          compareSeries(c, name, s.key, viz.get(s.key) ?? [], { dates: a.dates, values: a.values, error: a.errorMessage || undefined },
            (d) => closes.get(name.ticker)?.get(d));
        });
      }, true);
      res.json({ synced: r.synced, noStore: r.noStore, ...c, tookMs: Date.now() - t0 });
    } catch (e: any) {
      res.status(502).json({ error: String(e?.message ?? e).replace(/\b[A-Z][A-Z0-9]{0,5}([.-][A-Z0-9]{1,4})?\b/g, "…") });
    }
  });
  // Send now (what changed only). Answers when the run is done.
  app.post("/api/valuation-inputs/run", async (_req, res) => {
    res.json({ message: await sender.run() });
  });

  if (!schedule) return;
  let last = "";
  const tick = () => {
    const dir = modeDataDir(getActiveMode());
    const stamp = stampOf(dir);
    if (stamp !== last && !sender.running()) {
      last = stamp;
      void sender.run();
    }
  };
  setTimeout(() => { tick(); setInterval(tick, CHECK_MS).unref?.(); }, 5 * 60_000).unref?.();
  console.log("[valuation-inputs] scheduled: after each price update, checked every 5 min");
}
