// Exchange closures and early closes for the Market Hours tab (docs/market-hours-plan.md).
// FMP is the feed; shared/marketHours.ts MANUAL_HOLIDAYS fills its gaps. FMP_API_KEY exists
// only on prod, so local dev answers with the manual list alone. Coverage is uneven: only
// the US reaches a year out, and Shanghai ends in Oct 2026, so the client shows dates past
// `coveredThrough` as "not confirmed".
import fs from "fs";
import path from "path";
import { sharedDataDir } from "./dataMode";
import { EXCHANGES, buildHolidayMap, normaliseFmpHolidays, type HolidayMap, type HolidayRow } from "../shared/marketHours";

const TTL_MS = 24 * 3600 * 1000;
const RETRY_MS = 3600 * 1000;

interface CacheFile { fetchedAt: number; byCode: Record<string, HolidayRow[]> }
export interface MarketHolidaysResponse { fetchedAt: number | null; exchanges: HolidayMap }

const cachePath = () => path.join(sharedDataDir(), "market-holidays.json");
function readCache(): CacheFile | null {
  try {
    const c = JSON.parse(fs.readFileSync(cachePath(), "utf-8"));
    return c && typeof c.fetchedAt === "number" && c.byCode ? c : null;
  } catch {
    return null;
  }
}

async function fetchCode(code: string, from: string, to: string, key: string): Promise<HolidayRow[] | null> {
  const url = `https://financialmodelingprep.com/stable/holidays-by-exchange?exchange=${encodeURIComponent(code)}&from=${from}&to=${to}&apikey=${key}`;
  try {
    const resp = await fetch(url);
    if (!resp.ok) return null;
    const raw = await resp.json();
    return Array.isArray(raw) ? normaliseFmpHolidays(raw) : null;
  } catch {
    return null;
  }
}

let failedAt = 0;
let inflight: Promise<CacheFile | null> | null = null;

async function refresh(prev: CacheFile | null, key: string): Promise<CacheFile | null> {
  const year = new Date().getUTCFullYear();
  const byCode: Record<string, HolidayRow[]> = { ...(prev?.byCode ?? {}) };
  let failed = false;
  // Sequential: 13 small calls a day, and FMP's limits are shared with the nightly jobs.
  for (const code of Array.from(new Set(EXCHANGES.map((e) => e.fmpCode)))) {
    const rows = await fetchCode(code, `${year}-01-01`, `${year + 1}-12-31`, key);
    if (rows) byCode[code] = rows; // a failed code keeps its last good rows
    else failed = true;
  }
  if (failed) {
    failedAt = Date.now();
    console.warn("[market-holidays] FMP refresh incomplete; keeping the last good rows");
    return prev ? { ...prev, byCode } : Object.keys(byCode).length ? { fetchedAt: 0, byCode } : null;
  }
  failedAt = 0;
  const next = { fetchedAt: Date.now(), byCode };
  try {
    fs.writeFileSync(cachePath(), JSON.stringify(next));
  } catch (e: any) {
    console.warn("[market-holidays] cache write failed:", e?.message ?? e);
  }
  return next;
}

export async function getMarketHolidays(): Promise<MarketHolidaysResponse> {
  const cached = readCache();
  const key = process.env.FMP_API_KEY?.trim() ?? "";
  const fresh = cached && Date.now() - cached.fetchedAt < TTL_MS;
  const backingOff = Date.now() - failedAt < RETRY_MS;
  let data = cached;
  if (!fresh && key && !backingOff) {
    inflight ??= refresh(cached, key).finally(() => { inflight = null; });
    data = await inflight;
  }
  return { fetchedAt: data?.fetchedAt || null, exchanges: buildHolidayMap(data?.byCode ?? {}) };
}
