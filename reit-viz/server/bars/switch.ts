// The price source switch file (BARS_DIR/source.json, /state/bars on prod): read once, kept across restarts and deploys.
//
// It holds one switch since step 8 part 3b (docs/one-price-source-plan.md), `workbook` (step 6, choice V1): the price
// extension rebuilds each workbook name that passes its check on the store's closes, valuations included
// (server/workbookPrices.ts). Off until it is switched on (POST /api/bars/source?workbook=1; verify-prod.yml what=bars
// action=workbook-on).
//
// The store, hourly and Yahoo switches went in part 3b: the copy of the store answers every daily and hourly ask once
// it has synced, and nothing asks Yahoo. An older file's fields for them are ignored.
import fs from "fs";
import path from "path";
import { barsDir } from "./store";

export interface SourceSwitch {
  /** Workbook names' prices and valuations are the store's (step 6). */
  workbook: boolean;
  /** When that was last set (null: never). */
  workbookAt: string | null;
}

let current: SourceSwitch | null = null;
const fileIn = (dir: string) => path.join(dir, "source.json");

/** The switch: read from the copy's folder the first time, then kept. */
export function sourceSwitch(dir = barsDir()): SourceSwitch {
  if (current) return current;
  try {
    const j = JSON.parse(fs.readFileSync(fileIn(dir), "utf8"));
    current = { workbook: j?.workbook === true, workbookAt: typeof j?.workbookAt === "string" ? j.workbookAt : null };
  } catch {
    current = { workbook: false, workbookAt: null };
  }
  return current;
}

/** Sets the workbook switch and saves it. */
export function setWorkbookSwitch(workbook: boolean, dir = barsDir()): SourceSwitch {
  const next = { ...sourceSwitch(dir), workbook, workbookAt: new Date().toISOString() };
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${fileIn(dir)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next));
  fs.renameSync(tmp, fileIn(dir));
  return (current = next);
}

/** What /api/data/status adds to its data stamp: open tabs drop the prices they hold when the switch moves
 *  (client lib/dataRefresh). Empty while it is off. */
export function sourceStamp(): string {
  const s = sourceSwitch();
  return s.workbook ? `workbook:${s.workbookAt}` : "";
}

/** For tests: forget the switch read, so the next read is from disk. */
export function resetSourceSwitchForTests(): void { current = null; }
