/**
 * The fiscal-period chip next to a parsed fundamental's value — "2Q26",
 * with "ends … · reported …" on hover. One look everywhere (Charts pane
 * header, wall tiles, Data Explorer, cross-section tables…).
 */
import type { PeriodLabel } from "@/lib/fundamentalPeriods";

export default function PeriodChip({ period, className = "", testId }: { period: PeriodLabel | null | undefined; className?: string; testId?: string }) {
  if (!period) return null;
  return (
    <span
      className={`inline-block align-baseline font-mono font-normal text-[9px] leading-[13px] text-muted-foreground dark:text-muted-foreground/80 bg-muted px-1 rounded whitespace-nowrap ${className}`}
      title={`Latest print — ${period.full}`}
      data-testid={testId}
    >
      {period.label}
    </span>
  );
}
