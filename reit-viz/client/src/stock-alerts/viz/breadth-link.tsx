// "Breadth" on viz's baskets and book (docs/breadth-universe-plan.md §3):
// opens Stock Alerts › Breadth on that universe. The section reads
// `?universe=` (basket:<id> | book | book:long | book:short) and then drops it.
import { ChartNoAxesColumnIncreasing } from "lucide-react";
import { navigateToSection } from "@/stock-alerts/lib/nav";

export function breadthHref(universe: string): string {
  return `/breadth?universe=${encodeURIComponent(universe)}`;
}

export function BreadthLinkButton({
  universe,
  label,
  className = "",
  iconClassName = "w-3.5 h-3.5",
  testId,
  text,
}: {
  /** "basket:<id>", "book", "book:long" or "book:short". */
  universe: string;
  /** What it opens, for the tooltip ("Net lease", "the book"). */
  label: string;
  className?: string;
  iconClassName?: string;
  testId?: string;
  /** Show a word next to the icon. */
  text?: string;
}) {
  return (
    <button
      type="button"
      onClick={() => navigateToSection(breadthHref(universe))}
      className={`inline-flex items-center gap-1 text-muted-foreground hover:text-sky-300 ${className}`}
      title={`Breadth of ${label}: the share above their moving averages (Stock Alerts › Breadth)`}
      aria-label={`Breadth of ${label}`}
      data-testid={testId}
    >
      <ChartNoAxesColumnIncreasing className={iconClassName} aria-hidden />
      {text && <span className="text-[11px]">{text}</span>}
    </button>
  );
}
