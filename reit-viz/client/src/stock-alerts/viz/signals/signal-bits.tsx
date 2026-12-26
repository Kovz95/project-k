// Pieces Signal Performance and the Dashboard share: number formats, the verdict
// badge, the "read as" picker, and the cell that says how far a signal beat its group by more than usual.
import * as React from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/stock-alerts/components/ui/select";
import { cn } from "@/lib/utils";
import { formatCalendarDay, formatMoment, type TimeView } from "@/lib/timeFormat";
import { VERDICT_LABEL, VERDICT_RULES, type HorizonStats, type SignalRead, type Verdict } from "@shared/signalStats";
import { setSignalRead, type SignalInfo, type SignalSource, type SignalVerdict } from "./signal-actions";
import { cellValue } from "./signalViews";

/** Every query made from the scored fires; one change of "read as" refreshes them all. */
export const SIGNALS_KEY = ["signals"] as const;

/** A fraction as a signed percentage: 0.0123 → "+1.2%". */
export const signed = (v: number | null | undefined, digits = 1): string => {
  if (v == null) return "—";
  const s = Math.abs(v * 100).toFixed(digits);
  return Number(s) === 0 ? `${s}%` : `${v > 0 ? "+" : "−"}${s}%`;
};
export const share = (v: number | null | undefined): string => (v == null ? "—" : `${Math.round(v * 100)}%`);
export const tone = (v: number | null | undefined): string =>
  v == null || Math.abs(v) < 0.0005 ? "" : v > 0 ? "text-emerald-700 dark:text-emerald-400" : "text-rose-700 dark:text-rose-400";

/** Fewer fires than this and a figure is greyed. */
export const FEW = 10;

/** The two lines and the two-sided bars, validated on both card colours (see viz/breadth). */
export const SERIES_VARS = "[--sig-1:#257de0] [--sig-2:#f47230] dark:[--sig-1:#338ced] dark:[--sig-2:#e76624]";

export const SOURCE_NAME: Record<SignalSource, string> = { live: "your alerts", replay: "the replay" };

const VERDICT_STYLE: Record<Verdict, string> = {
  working: "bg-emerald-500/15 text-emerald-800 dark:text-emerald-300",
  backwards: "bg-rose-500/15 text-rose-800 dark:text-rose-300",
  none: "bg-muted text-foreground",
  early: "bg-muted text-muted-foreground",
  watch: "bg-muted text-muted-foreground",
};
const VERDICT_MARK: Record<Verdict, string> = { working: "✓", backwards: "↺", none: "–", early: "…", watch: "" };

export function verdictReason(v: SignalVerdict, read: SignalRead): string {
  const j = v.judged;
  if (read === "watch") return "No direction to judge it by. Choose Up or Down under Read as.";
  if (v.verdict === "early") {
    return `Judged after ${j.days} trading days, on every name. So far ${j.nEdge} fires over ${j.weeks} weeks; it needs ${VERDICT_RULES.minFires} over ${VERDICT_RULES.minWeeks}.`;
  }
  return `Judged after ${j.days} trading days on ${SOURCE_NAME[v.from]}, every name and the whole record: ${signed(j.edge)} in its favour, right on ${share(j.beat)} of ${j.nEdge.toLocaleString("en-US")} fires, t ${j.t?.toFixed(1) ?? "—"}. First half ${signed(j.halves[0])}, second half ${signed(j.halves[1])}.${usualLead(j)}`;
}

/** " On an ordinary day these names beat their group by 0.2% over 10 days, which is taken off." */
function usualLead(j: HorizonStats): string {
  if (j.usual == null || Math.abs(j.usual) < 0.0005) return "";
  const size = `${Math.abs(j.usual * 100).toFixed(1)}% over ${j.days} days`;
  return j.usual > 0 ? ` On an ordinary day these names beat their group by ${size}, which is taken off.` : ` On an ordinary day these names trail their group by ${size}, which is allowed for.`;
}

export function VerdictBadge({ v, read }: { v: SignalVerdict; read: SignalRead }) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap" title={verdictReason(v, read)}>
      <span className={cn("rounded px-1.5 py-0.5 text-[11px] font-medium", VERDICT_STYLE[v.verdict])} data-testid="signal-verdict" data-verdict={v.verdict}>
        {VERDICT_MARK[v.verdict] && <span aria-hidden className="mr-1">{VERDICT_MARK[v.verdict]}</span>}
        {VERDICT_LABEL[v.verdict]}
      </span>
      {v.from === "replay" && v.verdict !== "watch" && <span className="text-[10px] text-muted-foreground">from replay</span>}
    </span>
  );
}

const READ_LABEL: Record<SignalRead, string> = { up: "Up", down: "Down", watch: "Just watch" };
const READ_MARK: Record<SignalRead, string> = { up: "▲", down: "▼", watch: "○" };

export function ReadMark({ read }: { read: SignalRead }) {
  return <span className="whitespace-nowrap"><span aria-hidden className="mr-1 text-[9px]">{READ_MARK[read]}</span>{READ_LABEL[read]}</span>;
}

/** Which way the signal is read. Saved for every device; the default goes back to none saved. */
export function ReadPicker({ signal, className }: { signal: SignalInfo; className?: string }) {
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: (read: SignalRead) => setSignalRead(signal.id, read === signal.defaultRead ? null : read),
    onSuccess: () => qc.invalidateQueries({ queryKey: SIGNALS_KEY }),
    onError: (e: Error) => toast.error("Couldn't save how this signal is read", { description: e.message }),
  });
  const read = save.isPending && save.variables ? save.variables : signal.read;
  return (
    <Select value={read} onValueChange={(v) => save.mutate(v as SignalRead)}>
      <SelectTrigger
        size="sm"
        className={cn("h-7 min-h-7 w-[6.75rem] px-2 text-xs", className)}
        aria-label={`Read ${signal.label} as`}
        title={signal.read === signal.defaultRead ? "Which way this signal is read" : `Changed from ${READ_LABEL[signal.defaultRead]}`}
        data-testid="signal-read"
      >
        <SelectValue><ReadMark read={read} /></SelectValue>
      </SelectTrigger>
      <SelectContent>
        {(["up", "down", "watch"] as const).map((r) => (
          <SelectItem key={r} value={r}>
            <ReadMark read={r} />
            {r === signal.defaultRead && <span className="ml-1 text-muted-foreground">(default)</span>}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** Deeper the surer: the shade follows the t value, the words carry the number. */
function shade(h: HorizonStats): React.CSSProperties | undefined {
  if (h.edge == null || h.t == null || h.nEdge < FEW) return undefined;
  const depth = Math.min(1, Math.abs(h.t) / 3) * 0.3;
  return depth < 0.03 ? undefined : { backgroundColor: `hsl(${h.edge > 0 ? "152 70% 40%" : "350 75% 55%"} / ${depth.toFixed(3)})` };
}

/** How far it beat its group by more than usual, in the direction it is read; or the plain return. */
export function EdgeCell({ h, plain, className }: { h: HorizonStats; plain?: boolean; className?: string }) {
  const n = plain ? h.n : h.nEdge, v = cellValue(h, plain);
  if (v == null) {
    return <td className={cn("text-right text-muted-foreground", className)} title={h.n ? "Nothing to compare: no direction is set, its group is too small, or its prices don't go back far enough" : `No fire is ${h.days} trading days old yet`}>—</td>;
  }
  return (
    <td
      className={cn("text-right tabular-nums", n < FEW && "text-muted-foreground", className)}
      style={plain ? undefined : shade(h)}
      title={[
        `${h.days} trading days after: ${n.toLocaleString("en-US")} fires`,
        h.edge != null ? `${signed(h.edge, 2)} in its favour on average, ${signed(h.median, 2)} in the middle, right on ${share(h.beat)}` : "",
        `plain return ${signed(h.ret, 2)}`,
        h.usual ? `usual lead ${signed(h.usual, 2)}, taken off` : "",
        h.t != null ? `t ${h.t.toFixed(1)} over ${h.weeks} weeks` : "",
      ].filter(Boolean).join(" · ")}
    >
      {signed(v)}
    </td>
  );
}

/** When it last fired: the moment, or the day for a replayed one. */
export function LastFired({ ms, day, tv }: { ms: number | null; day: string | null; tv: TimeView }) {
  if (!day) return <span className="text-muted-foreground">—</span>;
  return <>{ms ? formatMoment(ms, tv) : formatCalendarDay(day)}</>;
}

/** "28.2", "0.0041". */
export const reading = (v: number | null): string => (v == null ? "" : Math.abs(v) >= 1000 ? Math.round(v).toLocaleString("en-US") : Math.abs(v) >= 1 ? v.toFixed(1) : v.toPrecision(2));

export function downloadCsv(name: string, head: string[], rows: (string | number | null)[][]): void {
  const cell = (v: string | number | null) => (v == null ? "" : typeof v === "string" && /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : String(v));
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([[head, ...rows].map((r) => r.map(cell).join(",")).join("\n")], { type: "text/csv" }));
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

/** Percent for a CSV: 0.0123 → 1.23. */
export const csvPct = (v: number | null | undefined): number | null => (v == null ? null : +(v * 100).toFixed(3));
