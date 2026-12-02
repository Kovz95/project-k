// "Chart says" data for every ranking table (docs/absolute-direction-plan.md §3): one fetch
// of the nightly file (GET /api/abs-direction, server/absDirection), indexed by every symbol a
// row may carry, shared by every page through react-query. Names the file lacks (off-universe
// Yahoo symbols) are asked for on demand when the caller passes its symbols.
import { useCallback, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { BOOT_DATA_MODE } from "@/lib/dataModeBoot";
import { verdictOf, type DirRecord, type DirVerdict } from "@/lib/absDirection";

/** [score, parts, bars held, date read, 1 = workbook name] — server/absDirection AbsDirRow. */
type Row = [number, string, number, string, 0 | 1];
export interface AbsDirData {
  computedAt: string | null;
  asOf: string | null;
  counts: { workbook: number; global: number; missing: number; stale: number } | null;
  record: { workbook: DirRecord; global: DirRecord } | null;
  rows: Record<string, Row>;
}
export interface DirCell {
  /** −5..+5 */
  s: number;
  v: DirVerdict;
  /** Parts in DIR_PARTS order, "+" / "0" / "-". */
  p: string;
  /** Days the verdict has held. */
  d: number;
  /** Date read. */
  a: string;
  /** The record this name's verdict is judged by. */
  rec: DirRecord | null;
  /** Workbook name (judged by the workbook record) vs global. */
  w: boolean;
  /** The newest date read across names, and whether this reading is well behind it (prices stopped). */
  asOf: string | null;
  old: boolean;
}
const OLD_DAYS = 7;

const KEY = ["/api/abs-direction", BOOT_DATA_MODE] as const;
const SYM_RE = /^[A-Z0-9][A-Z0-9.\-=^]{0,14}$/;

async function fetchFile(): Promise<AbsDirData> {
  const r = await fetch("/api/abs-direction");
  if (!r.ok) throw new Error(`abs-direction ${r.status}`);
  const j = await r.json();
  return { computedAt: j?.computedAt ?? null, asOf: j?.asOf ?? null, counts: j?.counts ?? null, record: j?.record ?? null, rows: j?.rows ?? {} };
}

/**
 * `get(symbol)` → today's reading (null = no reading). Pass `symbols` (the table's names)
 * to have names outside the nightly file computed on demand.
 */
export function useAbsDirection(symbols?: readonly string[]) {
  const q = useQuery({ queryKey: KEY, queryFn: fetchFile, staleTime: 30 * 60_000, gcTime: 6 * 3600_000, retry: 1 });
  const file = q.data;
  const missing = useMemo(() => {
    if (!file || !symbols?.length) return [];
    const out = new Set<string>();
    for (const s of symbols) { const k = String(s ?? "").toUpperCase(); if (k && !(k in file.rows) && SYM_RE.test(k)) out.add(k); }
    return [...out].sort().slice(0, 40);
  }, [file, symbols]);
  const extra = useQuery({
    queryKey: ["/api/abs-direction/symbols", missing.join(",")],
    queryFn: async () => { const r = await fetch(`/api/abs-direction/symbols?s=${encodeURIComponent(missing.join(","))}`); return r.ok ? ((await r.json())?.rows ?? {}) as Record<string, Row> : {}; },
    enabled: missing.length > 0,
    staleTime: 6 * 3600_000,
  });
  const get = useCallback((sym: string | null | undefined): DirCell | null => {
    if (!sym || !file) return null;
    const k = String(sym).toUpperCase();
    const r = file.rows[k] ?? extra.data?.[k];
    if (!r) return null;
    const w = r[4] === 1;
    const old = !!file.asOf && (Date.parse(file.asOf) - Date.parse(r[3])) / 86400000 > OLD_DAYS;
    return { s: r[0], v: verdictOf(r[0]), p: r[1], d: r[2], a: r[3], w, rec: (w ? file.record?.workbook : file.record?.global) ?? null, asOf: file.asOf, old };
  }, [file, extra.data]);
  return { get, data: file ?? null, loading: q.isLoading, error: q.error ? String(q.error) : null };
}
