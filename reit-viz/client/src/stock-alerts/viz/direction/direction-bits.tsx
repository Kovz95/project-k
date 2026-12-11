// The small marks Direction Ranks' tabs share.
import * as React from "react";
import { ToggleGroup, ToggleGroupItem } from "@/stock-alerts/components/ui/toggle-group";
import { READING_TEXT } from "@/components/dailyRanks/parts";
import { READING_LABEL, readingOf } from "@/lib/dailyRank";
import type { Agree, Score } from "@/lib/directionRank";
import { cn } from "@/lib/utils";

// Flat carries no mark: beside a number a dash reads as a minus.
const MARK = { up: "▲", leanUp: "▲", flat: "", leanDown: "▼", down: "▼" } as const;
/** −100 … +100 as "+71". */
export const points = (v: Score): string => (v == null ? "—" : Math.round(v) === 0 ? "0" : `${v > 0 ? "+" : "−"}${Math.abs(Math.round(v))}`);

/** Place and direction on one chart: "3 ▲ +71". */
export function ChartCell({ place, score, share, n, tight }: { place: Score; score: Score; /** Share of the others beaten, instead of the score. */ share?: Score; n: number; /** No place on a phone: a pair's runs to four digits. */ tight?: boolean }) {
  if (score == null) return <td className="text-right text-muted-foreground" title="Too little history, or its prices have stopped">—</td>;
  const r = readingOf(score), word = READING_LABEL[r];
  return (
    <td className="whitespace-nowrap text-right tabular-nums" title={`${word} (${points(score)} on a scale of −100 to +100), place ${place} of ${n}${share != null ? `, ahead of ${Math.round(share)}% of the others` : ""}`}>
      <span className={cn("mr-1.5 text-xs text-muted-foreground", tight && "hidden sm:inline")}>{place}</span>
      <span className={cn(READING_TEXT[r], (r === "up" || r === "down") && "font-semibold")} data-reading={r}>
        {MARK[r] && <span aria-hidden className="mr-0.5 text-[9px]">{MARK[r]}</span>}
        {share != null ? `${Math.round(share)}%` : points(score)}
      </span>
    </td>
  );
}

export function AgreeMark({ agree }: { agree: Agree }) {
  if (agree == null) return <span className="text-muted-foreground">—</span>;
  if (agree === "mixed") return <span className="text-muted-foreground">Mixed</span>;
  return <span className={cn("whitespace-nowrap font-medium", READING_TEXT[agree])}><span aria-hidden className="mr-0.5 text-[9px]">{MARK[agree]}</span>{agree === "up" ? "All up" : "All down"}</span>;
}

/** Places moved since the last close before today. */
export function Change({ v }: { v: Score }) {
  if (v == null) return <span className="text-muted-foreground">—</span>;
  if (v === 0) return <span className="text-muted-foreground">0</span>;
  return <span className={cn("tabular-nums", v > 0 ? READING_TEXT.up : READING_TEXT.down)}>{v > 0 ? "+" : "−"}{Math.abs(v)}</span>;
}

export type Show = "all" | "up" | "down";
export function Choice<T extends string>({ label, value, options, onChange, testId }: { label: string; value: T; options: readonly (readonly [T, string, string?])[]; onChange: (v: T) => void; testId?: string }) {
  return (
    <ToggleGroup type="single" variant="outline" value={value} onValueChange={(v) => v && onChange(v as T)} aria-label={label} className="justify-start" data-testid={testId}>
      {options.map(([v, text, title]) => <ToggleGroupItem key={v} value={v} title={title} className="h-8 px-2.5 text-xs">{text}</ToggleGroupItem>)}
    </ToggleGroup>
  );
}

export interface Sort { by: string; desc: boolean }
/** Sorted by one column; rows without a value go last whichever way it runs. */
export function sortRows<T>(rows: T[], sort: Sort, value: (r: T, by: string) => number | string | null): T[] {
  return [...rows].sort((a, b) => {
    const x = value(a, sort.by), y = value(b, sort.by);
    if (x == null || y == null) return x == null && y == null ? 0 : x == null ? 1 : -1;
    const d = typeof x === "string" ? x.localeCompare(String(y)) : x - Number(y);
    return sort.desc ? -d : d;
  });
}
