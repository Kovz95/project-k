// Hand-written from call-site inference (Performance.tsx)
//
// NOTE — these four feeds (period performance, monthly seasonality, event returns,
// seasonal patterns) were COMPUTED CLIENT-SIDE in the original frontend from base
// data; they were never backend GET routes. The reconstruction split them into
// /api/performance* GET calls, which the LIVE production backend does not serve — it
// returned the SPA index.html, so res.json() blew up as "Unexpected token '<'".
//
// The reconstruction's own server DOES implement these routes, so they will resolve
// after a FULL server+client deploy ("Deploy reit-viz FULL"). Until then we degrade
// gracefully: try the static export, then the API, guard against HTML, and return an
// empty result on a miss (so the Performance page renders empty instead of crashing).
// FLAG: to fully restore these features on the client-only deploy, port the original
// client-side computation or run a FULL deploy.

async function fetchJsonArray(url: string): Promise<any[] | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const text = await res.text();
    if (!text || text.trimStart().startsWith("<")) return null; // HTML, not JSON
    const data = JSON.parse(text);
    if (Array.isArray(data)) return data;
    if (data && Array.isArray(data.data)) return data.data;
    return null;
  } catch {
    return null;
  }
}

export async function fetchPerfData(
  start?: string,
  end?: string,
  opts?: Record<string, any>
): Promise<any[]> {
  const params = new URLSearchParams();
  if (start) params.set("start", start);
  if (end) params.set("end", end);
  if (opts) {
    for (const [k, v] of Object.entries(opts)) params.set(k, String(v));
  }
  const qs = params.toString();
  // A metric run (docs/metric-expansion-plan.md M2) or weekly / monthly bars never read the
  // daily price-only static file.
  const isMetric = (!!opts?.metric && opts.metric !== "close") || !!opts?.bar;
  return (
    (isMetric ? null : await fetchJsonArray("/data/performance.json")) ??
    (await fetchJsonArray(`/api/performance${qs ? `?${qs}` : ""}`)) ??
    []
  );
}

// Accepts the intra-month touch threshold (%; in the change unit — bp … — on a level metric).
// Legacy call sites passed a string id here which was always ignored — keep tolerating (and ignoring) it.
// `metricParams` (docs/metric-expansion-plan.md M2): { metric, change } — absent = price.
export async function fetchMonthlySeasonality(touchPct?: number | string, metricParams?: Record<string, string>): Promise<any[]> {
  const params = new URLSearchParams();
  if (typeof touchPct === "number" && Number.isFinite(touchPct)) params.set("touch", String(touchPct));
  // Weekly / monthly bars (`bar`) skip the daily static file like a metric run.
  const isMetric = (!!metricParams?.metric && metricParams.metric !== "close") || !!metricParams?.bar;
  if (isMetric) for (const [k, v] of Object.entries(metricParams!)) params.set(k, v);
  const qs = params.toString() ? `?${params.toString()}` : "";
  return (
    (isMetric ? null : await fetchJsonArray("/data/performance-monthly-seasonality.json")) ??
    (await fetchJsonArray(`/api/performance/monthly-seasonality${qs}`)) ??
    []
  );
}

export async function fetchEventReturns(eventKind: string): Promise<any[]> {
  const params = new URLSearchParams({ kind: eventKind });
  return (
    (await fetchJsonArray(`/data/performance-event-returns.json`)) ??
    (await fetchJsonArray(`/api/performance/event-returns?${params.toString()}`)) ??
    []
  );
}

export async function fetchSeasonalPatterns(
  minYears?: number,
  minDays?: number,
  maxDays?: number,
  /** Scan grid + pool (shared/seasonalScan); omitted = the server's old defaults. */
  extra?: { steps?: number; grid?: string; top?: number; distinct?: boolean; metric?: string; change?: string; bar?: string }
): Promise<any[]> {
  const params = new URLSearchParams();
  // A metric run (docs/metric-expansion-plan.md M1) or weekly / monthly bars never read the
  // daily price-only static file.
  const onMetric = !!extra?.metric && extra.metric !== "close";
  const isMetric = onMetric || !!extra?.bar;
  if (onMetric) {
    params.set("metric", extra!.metric!);
    if (extra?.change) params.set("change", extra.change);
  }
  if (extra?.bar) params.set("bar", extra.bar);
  if (minYears !== undefined) params.set("minYears", String(minYears));
  if (minDays !== undefined) params.set("minDays", String(minDays));
  if (maxDays !== undefined) params.set("maxDays", String(maxDays));
  if (extra?.steps !== undefined) params.set("steps", String(extra.steps));
  if (extra?.grid !== undefined) params.set("grid", extra.grid);
  if (extra?.top !== undefined) params.set("top", String(extra.top));
  if (extra?.distinct !== undefined) params.set("distinct", extra.distinct ? "1" : "0");
  return (
    (isMetric ? null : await fetchJsonArray(`/data/performance-seasonal-patterns.json`)) ??
    (await fetchJsonArray(`/api/performance/seasonal-patterns?${params.toString()}`)) ??
    []
  );
}
