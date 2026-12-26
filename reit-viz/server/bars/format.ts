// viz's copy of the alert price database (docs/one-price-source-plan.md step 4): how one ticker's rows
// of one kind are held, on disk and in memory, and summed up the store's way. Pure: no fs, no gRPC.
import crypto from "crypto";
import os from "os";

/** What the copy holds: bars of three timeframes, and dividends. */
export const BAR_KINDS = ["daily", "weekly", "monthly", "dividends"] as const;
export type BarKind = (typeof BAR_KINDS)[number];

/** Each kind's value columns, in the order the store sends and sums them (bars_mirror.go). */
export const KIND_COLUMNS: Record<BarKind, readonly string[]> = {
  daily: ["open", "high", "low", "close", "volume"],
  weekly: ["open", "high", "low", "close", "volume"],
  monthly: ["open", "high", "low", "close", "volume"],
  // amount = FMP's split-adjusted dividend, dividend = as declared.
  dividends: ["amount", "dividend"],
};

/**
 * One ticker's rows of one kind, oldest first, one row per day. `days` count from 1970-01-01 (a bar's
 * date, week ending, month ending or ex-date), and `cols` follow KIND_COLUMNS; a NULL in the store is NaN.
 */
export interface BarSeries {
  kind: BarKind;
  days: Int32Array;
  cols: Float64Array[];
}

export const dayOf = (iso: string): number => Math.round(Date.parse(`${iso}T00:00:00Z`) / 86_400_000);
export const isoOf = (day: number): string => new Date(day * 86_400_000).toISOString().slice(0, 10);

export function emptySeries(kind: BarKind): BarSeries {
  return { kind, days: new Int32Array(0), cols: KIND_COLUMNS[kind].map(() => new Float64Array(0)) };
}

/** A series from plain arrays (a StreamBars block's). Throws when the columns don't fit. */
export function seriesOf(kind: BarKind, days: ArrayLike<number>, cols: ArrayLike<number>[]): BarSeries {
  const want = KIND_COLUMNS[kind].length;
  if (cols.length !== want) throw new Error(`${kind}: ${cols.length} columns, want ${want}`);
  for (const c of cols) if (c.length !== days.length) throw new Error(`${kind}: a column of ${c.length} for ${days.length} days`);
  return { kind, days: Int32Array.from(days), cols: cols.map((c) => Float64Array.from(c)) };
}

// ── On disk ─────────────────────────────────────────────────────────────────────────────────────────────
// A file is a 24-byte header, the days (Int32, padded to 8 bytes), then each column (Float64), all
// little-endian: so a read is one file and typed-array views, with no parsing.
//   0  "VZB1"   4  kind (u8)   5  columns (u8)   6  0 (u16)   8  rows (u32)   12  0 (u32)
//   16 the ticker's history_version when written (f64)

const MAGIC = 0x3142_5a56; // "VZB1" read as a little-endian u32
const HEADER = 24;
if (os.endianness() !== "LE") throw new Error("server/bars: the copy's files are little-endian, this machine isn't");

const pad8 = (n: number) => (n + 7) & ~7;

export function encodeSeries(s: BarSeries, historyVersion: number): Buffer {
  const n = s.days.length, ncols = s.cols.length;
  const daysBytes = pad8(n * 4);
  const buf = Buffer.alloc(HEADER + daysBytes + ncols * n * 8);
  buf.writeUInt32LE(MAGIC, 0);
  buf.writeUInt8(BAR_KINDS.indexOf(s.kind), 4);
  buf.writeUInt8(ncols, 5);
  buf.writeUInt32LE(n, 8);
  buf.writeDoubleLE(historyVersion, 16);
  Buffer.from(s.days.buffer, s.days.byteOffset, n * 4).copy(buf, HEADER);
  s.cols.forEach((c, j) => Buffer.from(c.buffer, c.byteOffset, n * 8).copy(buf, HEADER + daysBytes + j * n * 8));
  return buf;
}

export interface DecodedSeries extends BarSeries {
  historyVersion: number;
}

export function decodeSeries(buf: Buffer): DecodedSeries {
  if (buf.length < HEADER || buf.readUInt32LE(0) !== MAGIC) throw new Error("not a bars file");
  const kind = BAR_KINDS[buf.readUInt8(4)];
  const ncols = buf.readUInt8(5), n = buf.readUInt32LE(8);
  if (!kind || ncols !== KIND_COLUMNS[kind].length) throw new Error("a bars file of an unknown kind");
  const daysBytes = pad8(n * 4);
  if (buf.length !== HEADER + daysBytes + ncols * n * 8) throw new Error(`a bars file of ${buf.length} bytes for ${n} rows`);
  // Typed arrays need their own alignment: a buffer that isn't 8-aligned is copied first.
  const src = buf.byteOffset % 8 === 0 ? buf : Buffer.from(buf);
  const base = src.byteOffset;
  return {
    kind,
    historyVersion: buf.readDoubleLE(16),
    days: new Int32Array(src.buffer, base + HEADER, n),
    cols: Array.from({ length: ncols }, (_, j) => new Float64Array(src.buffer, base + HEADER + daysBytes + j * n * 8, n)),
  };
}

// ── Merging what changed ─────────────────────────────────────────────────────────────────────────────────

/** `base` with `update`'s rows put in: a day both hold takes update's row, new days go in order. */
export function mergeSeries(base: BarSeries, update: BarSeries): BarSeries {
  if (base.kind !== update.kind) throw new Error(`merging ${update.kind} into ${base.kind}`);
  if (!update.days.length) return base;
  const ncols = base.cols.length;
  const days: number[] = [];
  const cols: number[][] = base.cols.map(() => []);
  let i = 0, j = 0;
  const take = (s: BarSeries, k: number) => {
    days.push(s.days[k]);
    for (let c = 0; c < ncols; c++) cols[c].push(s.cols[c][k]);
  };
  while (i < base.days.length || j < update.days.length) {
    const a = i < base.days.length ? base.days[i] : Infinity;
    const b = j < update.days.length ? update.days[j] : Infinity;
    if (b <= a) {
      take(update, j++);
      if (a === b) i++;
    } else take(base, i++);
  }
  return seriesOf(base.kind, days, cols);
}

// ── Summed up the store's way ────────────────────────────────────────────────────────────────────────────

/**
 * The sha256 (hex) of the rows as the store's barDigest writes them (stockalert/apps/grpc/price_service/
 * bars_mirror.go): each row its day as a 4-byte little-endian int, then each column as an 8-byte
 * little-endian float64, every NaN as 0x7FF8000000000000. No rows: "". Both are held to
 * stockalert/apps/grpc/price_service/testdata/bar_digest.json.
 */
export function seriesDigest(s: BarSeries): string {
  const n = s.days.length;
  if (!n) return "";
  const width = 4 + 8 * s.cols.length;
  const buf = Buffer.alloc(n * width);
  for (let i = 0; i < n; i++) {
    const at = i * width;
    buf.writeInt32LE(s.days[i], at);
    for (let j = 0; j < s.cols.length; j++) {
      const v = s.cols[j][i];
      if (Number.isNaN(v)) {
        buf.writeUInt32LE(0, at + 4 + 8 * j);
        buf.writeUInt32LE(0x7ff8_0000, at + 8 + 8 * j);
      } else buf.writeDoubleLE(v, at + 4 + 8 * j);
    }
  }
  return crypto.createHash("sha256").update(buf).digest("hex");
}

/** What the store's GetBarDigests answers for one ticker and kind. */
export interface SeriesSummary {
  rows: number;
  firstDay: number;
  lastDay: number;
  sha256: string;
}

export function summarize(s: BarSeries | null): SeriesSummary {
  if (!s || !s.days.length) return { rows: 0, firstDay: 0, lastDay: 0, sha256: "" };
  return { rows: s.days.length, firstDay: s.days[0], lastDay: s.days[s.days.length - 1], sha256: seriesDigest(s) };
}
