// fetchGlobalDates and fetchGlobalDatesList are used across multiple pages;
// both return sorted string arrays of available trading dates. They share
// dataService.getDates() — one cache + one in-flight request app-wide (this
// file used to keep its own uncached-until-resolved copy of /api/dates).
import { getDates } from "@/lib/dataService";

export async function fetchGlobalDates(): Promise<string[]> {
  return getDates();
}

/** Alias for fetchGlobalDates — same endpoint, same cache. */
export async function fetchGlobalDatesList(): Promise<string[]> {
  return getDates();
}
