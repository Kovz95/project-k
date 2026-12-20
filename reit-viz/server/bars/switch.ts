// The switch of docs/one-price-source-plan.md step 5 part 2: whether the Yahoo hub (server/yahooPrices.ts) answers a
// name the copy of the store holds from the copy (hub.ts). Off until it is switched on (POST
// /api/bars/source?store=1; verify-prod.yml what=bars action=store-on). It is kept in the copy's folder
// (BARS_DIR/source.json, /state/bars on prod), so a restart or a deploy keeps it, and it is read once.
//
// Its second switch, `workbook` (step 6, choice V1): the price extension rebuilds each workbook name that passes its
// check on the store's closes, valuations included (server/workbookPrices.ts). Off until it is switched on (POST
// /api/bars/source?workbook=1; verify-prod.yml what=bars action=workbook-on).
//
// Its third, `hourly` (step 7 part 3b): /api/intraday answers hourly bars from the alert store
// (PriceService.GetHourlyBars, hourly.ts) for every name it keeps, Yahoo for the rest, and viz asks FMP for none.
// Off until it is switched on (POST /api/bars/source?hourly=1; verify-prod.yml what=bars action=hourly-on).
//
// Its fourth, `yahooOff` (step 8 part 3): nothing asks Yahoo. A name the store can't keep has no prices ("no prices:
// FMP has none"), and the universe's lists leave it out. It takes effect only while the store and hourly switches are
// on and the copy has synced (yahooIsOff, server/yahooGate.ts). Off until it is set (POST /api/bars/source?yahoo=0;
// verify-prod.yml what=bars action=yahoo-off; yahoo=1 / yahoo-on undoes it).
import fs from "fs";
import path from "path";
import { barsDir } from "./store";

export interface SourceSwitch {
  /** The hub answers from the copy. */
  store: boolean;
  /** When it was last set (null: never). */
  at: string | null;
  /** Workbook names' prices and valuations are the store's (step 6). */
  workbook: boolean;
  /** When that was last set (null: never). */
  workbookAt: string | null;
  /** Hourly bars are the alert store's (step 7 part 3b). */
  hourly: boolean;
  /** When that was last set (null: never). */
  hourlyAt: string | null;
  /** Nothing asks Yahoo (step 8 part 3). */
  yahooOff: boolean;
  /** When that was last set (null: never). */
  yahooOffAt: string | null;
}

let current: SourceSwitch | null = null;
const fileIn = (dir: string) => path.join(dir, "source.json");

/** The switch: read from the copy's folder the first time, then kept. */
export function sourceSwitch(dir = barsDir()): SourceSwitch {
  if (current) return current;
  try {
    const j = JSON.parse(fs.readFileSync(fileIn(dir), "utf8"));
    current = {
      store: j?.store === true, at: typeof j?.at === "string" ? j.at : null,
      workbook: j?.workbook === true, workbookAt: typeof j?.workbookAt === "string" ? j.workbookAt : null,
      hourly: j?.hourly === true, hourlyAt: typeof j?.hourlyAt === "string" ? j.hourlyAt : null,
      yahooOff: j?.yahooOff === true, yahooOffAt: typeof j?.yahooOffAt === "string" ? j.yahooOffAt : null,
    };
  } catch {
    current = { store: false, at: null, workbook: false, workbookAt: null, hourly: false, hourlyAt: null, yahooOff: false, yahooOffAt: null };
  }
  return current;
}

/** Sets the switch and saves it. */
export function setSourceSwitch(store: boolean, dir = barsDir()): SourceSwitch {
  return save({ ...sourceSwitch(dir), store, at: new Date().toISOString() }, dir);
}

/** Sets the hourly switch and saves it. */
export function setHourlySwitch(hourly: boolean, dir = barsDir()): SourceSwitch {
  return save({ ...sourceSwitch(dir), hourly, hourlyAt: new Date().toISOString() }, dir);
}

/** Sets the Yahoo switch (true: nothing asks Yahoo) and saves it. */
export function setYahooOffSwitch(yahooOff: boolean, dir = barsDir()): SourceSwitch {
  return save({ ...sourceSwitch(dir), yahooOff, yahooOffAt: new Date().toISOString() }, dir);
}

/** Sets the workbook switch and saves it. */
export function setWorkbookSwitch(workbook: boolean, dir = barsDir()): SourceSwitch {
  return save({ ...sourceSwitch(dir), workbook, workbookAt: new Date().toISOString() }, dir);
}

function save(next: SourceSwitch, dir: string): SourceSwitch {
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${fileIn(dir)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next));
  fs.renameSync(tmp, fileIn(dir));
  return (current = next);
}

/** What /api/data/status adds to its data stamp: open tabs drop the prices they hold when the switch moves
 *  (client lib/dataRefresh). Empty while it is off, so a server with it off stamps as before. */
export function sourceStamp(): string {
  const s = sourceSwitch();
  return [
    s.store ? `store:${s.at}` : "", s.workbook ? `workbook:${s.workbookAt}` : "", s.hourly ? `hourly:${s.hourlyAt}` : "",
    s.yahooOff ? `noyahoo:${s.yahooOffAt}` : "",
  ].filter(Boolean).join("|");
}

/** For tests: forget the switch read, so the next read is from disk. */
export function resetSourceSwitchForTests(): void { current = null; }
