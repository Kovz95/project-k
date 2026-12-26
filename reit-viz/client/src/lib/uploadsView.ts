// Data Management's "Data sources" section's rules (each workbook upload and the names it holds), moved from
// components/DataManager.tsx as they stood, so the page and the connector's data_health read GET /api/data/sources
// one way.

/** An upload older than this many days is marked stale. */
export const STALE_DAYS = 10;

export const isStale = (iso: string, now = Date.now()) => {
  try {
    const uploaded = new Date(iso).getTime();
    return (now - uploaded) / (1000 * 60 * 60 * 24) > STALE_DAYS;
  } catch { return false; }
};

export const daysAgo = (iso: string, now = Date.now()) => {
  try {
    const uploaded = new Date(iso).getTime();
    return Math.floor((now - uploaded) / (1000 * 60 * 60 * 24));
  } catch { return 0; }
};

export const formatBytes = (bytes: number) => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};
