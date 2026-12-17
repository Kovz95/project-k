// viz's copy of the alert price database on disk (docs/one-price-source-plan.md step 4).
//
//   <dir>/<kind>/<ticker>.bin   one ticker's rows of one kind (format.ts)
//   <dir>/manifest.json         every ticker held, its history_version, and the sync's cursor
//
// <dir> is BARS_DIR (the container sets /state/bars: outside data/, so deploys don't back up 2.5 GB that
// the store can rebuild), else ./bars-mirror under the working directory. Every write is a temporary file
// renamed into place, and the manifest is written after the files it describes, so a crash leaves the
// manifest behind the files, never ahead: the next sync reads those tickers again.
import fs from "fs";
import path from "path";
import { BAR_KINDS, decodeSeries, encodeSeries, type BarKind, type BarSeries, type DecodedSeries } from "./format";

export interface TickerEntry {
  /** The store's history_version the files were read under. */
  v: number;
  /** Rows held per kind (a kind with none is left out). */
  rows: Partial<Record<BarKind, number>>;
}

export interface Manifest {
  format: 1;
  /** The store's clock at the start of the last complete sync: the next asks for changes since (less a margin). */
  cursor: string | null;
  /** A first sync's clock, kept until it finishes: one that failed part way goes on from it. */
  started?: string | null;
  tickers: Record<string, TickerEntry>;
}

export const barsDir = (): string => path.resolve(process.env.BARS_DIR || path.join(process.cwd(), "bars-mirror"));

/** A ticker as a file name: A–Z, 0–9, ".", "-" and "_" kept, anything else (lower case too: some disks
 *  ignore case) as %XX. */
export function tickerFile(ticker: string): string {
  const enc = ticker.replace(/[^A-Z0-9._-]/g, (c) =>
    [...Buffer.from(c, "utf8")].map((b) => `%${b.toString(16).toUpperCase().padStart(2, "0")}`).join(""));
  return `${enc}.bin`;
}

export function tickerOfFile(file: string): string {
  return decodeURIComponent(file.replace(/\.bin$/, ""));
}

function writeAtomic(file: string, data: Buffer | string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}

export class BarStore {
  readonly dir: string;
  private manifest: Manifest | null = null;

  constructor(dir: string = barsDir()) {
    this.dir = dir;
  }

  private file(kind: BarKind, ticker: string): string {
    return path.join(this.dir, kind, tickerFile(ticker));
  }

  /** The manifest (an empty one when there is none yet). */
  read(): Manifest {
    if (this.manifest) return this.manifest;
    try {
      const m = JSON.parse(fs.readFileSync(path.join(this.dir, "manifest.json"), "utf8")) as Manifest;
      if (m.format === 1 && m.tickers) return (this.manifest = m);
    } catch {
      /* none yet, or unreadable: start again */
    }
    return (this.manifest = { format: 1, cursor: null, tickers: {} });
  }

  saveManifest(): void {
    writeAtomic(path.join(this.dir, "manifest.json"), JSON.stringify(this.read()));
  }

  series(ticker: string, kind: BarKind): DecodedSeries | null {
    try {
      return decodeSeries(fs.readFileSync(this.file(kind, ticker)));
    } catch (e: any) {
      if (e?.code === "ENOENT") return null;
      throw e;
    }
  }

  /**
   * Puts a ticker's rows in: `byKind` holds each kind's whole series (an empty one, or a kind left out
   * when `whole`, removes the file). The manifest entry follows; call saveManifest() after a batch.
   */
  put(ticker: string, version: number, byKind: Partial<Record<BarKind, BarSeries>>, whole: boolean): void {
    const m = this.read();
    const entry: TickerEntry = { v: version, rows: whole ? {} : { ...(m.tickers[ticker]?.rows ?? {}) } };
    for (const kind of BAR_KINDS) {
      const s = byKind[kind];
      if (s === undefined && !whole) continue;
      const file = this.file(kind, ticker);
      if (!s || !s.days.length) {
        fs.rmSync(file, { force: true });
        delete entry.rows[kind];
      } else {
        writeAtomic(file, encodeSeries(s, version));
        entry.rows[kind] = s.days.length;
      }
    }
    if (Object.keys(entry.rows).length) m.tickers[ticker] = entry;
    else delete m.tickers[ticker];
  }

  /** Every ticker with a file of any kind, whether or not the manifest lists it. */
  filedTickers(): Set<string> {
    const out = new Set<string>();
    for (const kind of BAR_KINDS) {
      let names: string[] = [];
      try {
        names = fs.readdirSync(path.join(this.dir, kind));
      } catch {
        continue;
      }
      for (const f of names) if (f.endsWith(".bin")) out.add(tickerOfFile(f));
    }
    return out;
  }

  /** Rows held, per kind. */
  totals(): Record<BarKind, number> & { tickers: number } {
    const out = { tickers: 0, daily: 0, weekly: 0, monthly: 0, dividends: 0 };
    for (const e of Object.values(this.read().tickers)) {
      out.tickers++;
      for (const k of BAR_KINDS) out[k] += e.rows[k] ?? 0;
    }
    return out;
  }
}
