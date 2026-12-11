// The Dashboard's activity chart: each day's triggers split by signal. Pure, for the
// tests (scripts/signals.test.ts).
import { TF_ORDER } from "@shared/signalNames";

export interface StackSeries {
  key: string;
  label: string;
  /** "other": signals past the first six, retired ones included. "none": triggers no signal could be named for. */
  kind: "signal" | "other" | "none";
  total: number;
}

export type StackRow = { date: string; total: number } & Record<string, number | string>;

const COLORS = 6;

/**
 * `totals`: the audit log's count per day. `split`: the named triggers per day. The
 * six busiest signals of the whole record keep a colour each, in timeframe order, so
 * changing the period doesn't repaint them.
 */
export function stackSignals(
  totals: { date: string; count: number }[],
  split: { activity: { day: string; counts: Record<string, number> }[]; signals: { id: string; label: string; retired: boolean }[] } | null,
): { series: StackSeries[]; rows: StackRow[] } {
  const order = (id: string) => TF_ORDER[id.split("|")[0]] ?? 9;
  const own = (split?.signals ?? []).filter((s) => !s.retired).slice(0, COLORS).sort((a, b) => order(a.id) - order(b.id) || a.label.localeCompare(b.label));
  const byDay = new Map((split?.activity ?? []).map((a) => [a.day, a.counts]));
  const keys = new Map(own.map((s, i) => [s.id, `s${i}`]));
  const rows = totals.map(({ date, count }) => {
    const counts = byDay.get(date) ?? {};
    const row: StackRow = { date, total: count, other: 0, none: 0 };
    keys.forEach((k) => { row[k] = 0; });
    let named = 0;
    for (const [id, n] of Object.entries(counts)) {
      const k = keys.get(id) ?? "other";
      row[k] = (row[k] as number) + n;
      named += n;
    }
    row.none = Math.max(0, count - named);
    row.total = Math.max(count, named); // a trigger can arrive between the two reads
    return row;
  });
  const sum = (k: string) => rows.reduce((a, r) => a + (r[k] as number), 0);
  const series: StackSeries[] = own.map((s) => ({ key: keys.get(s.id)!, label: s.label, kind: "signal", total: sum(keys.get(s.id)!) }));
  const rest: StackSeries[] = [
    { key: "other", label: "Other and retired signals", kind: "other", total: sum("other") },
    { key: "none", label: split ? "Not identified" : "Triggers", kind: "none", total: sum("none") },
  ];
  return { series: [...series, ...rest.filter((s) => s.total > 0)], rows };
}
