// When viz sends its valuations to the alert engine (server/valuationInputs.ts), and the status route. Production
// only, unless VALUATION_INPUTS=1: a run 5 minutes after start, then whenever the price update has run again or the
// data changed (an upload, a decision: both rerun the price update), checked every 5 minutes.
import fs from "fs";
import path from "path";
import type { Express } from "express";
import { getActiveMode, modeDataDir } from "./dataMode";
import { priceExtensionSettled, readExtensionState } from "./priceExtension";
import { workbookStoreBars } from "./bars";
import { createValuationSender, readValuationState } from "./valuationInputs";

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
      return { names: r.names, removed: r.removed };
    },
  });

  // Counts only: which names and series are sent is the alert database's business (GetValuationInputs).
  app.get("/api/valuation-inputs", (_req, res) => {
    const mode = getActiveMode();
    const s = readValuationState(modeDataDir(mode));
    res.json({ mode, scheduled: schedule, running: sender.running(), sentNames: Object.keys(s.sent).length, noStore: s.noStore ?? null, lastRun: s.lastRun ?? null });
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
