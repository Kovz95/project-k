// Control hints (docs/control-hints-plan.md §1.2–1.3).
//   <Hinted id="prk-run"><Button …/></Hinted>      hover tooltip from the page catalog
//   <HintExplainer id="prk-ladder-rule" />          "?" button → comparison popover
// The trigger carries data-hint-id + data-hint (full text) so probes can read the
// hint without hovering. We deliberately do NOT also set a native `title` on the
// child: the browser would show its own tooltip next to ours.
import * as React from "react";
import { HelpCircle } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { getExplainer, getHint, hintText, type Explainer, type Hint } from "@/lib/hints/types";
import { localizeHelpTimes } from "@/lib/timeFormat";
import { useTimeView } from "@/lib/timeZone";
import { cn } from "@/lib/utils";

type Side = "top" | "bottom" | "left" | "right";

export interface HintedProps {
  /** Catalog key — normally the child's data-testid. */
  id: string;
  /** Inline override / addition when the catalog text needs runtime values. */
  hint?: Hint | string;
  side?: Side;
  align?: "start" | "center" | "end";
  /** Wrap the child in a span (for children that don't forward refs / have pointer-events). */
  span?: boolean;
  className?: string;
  children: React.ReactElement;
}

/** Mounted only while the tooltip is open. A job's "22:45 UTC" reads in the app's time zone and clock, "13:30" in its clock. */
function HintBody({ text }: { text: string }) {
  const tv = useTimeView();
  return <>{localizeHelpTimes(text, tv)}</>;
}

/** Hover tooltip for one control, text from the registered page catalog. Falls back to
 *  rendering the child untouched when no hint is registered (so a missing entry is a
 *  test failure, never a runtime one). */
export function Hinted({ id, hint, side = "bottom", align = "center", span, className, children }: HintedProps) {
  const h = typeof hint === "string" ? { does: hint } : hint ?? getHint(id);
  const text = hintText(h);
  if (!text) return children;
  // A disabled control swallows pointer events, so the tooltip would never open:
  // wrap it in a span that still receives them.
  const disabled = !!(children.props as { disabled?: boolean } | undefined)?.disabled;
  const trigger = span || disabled ? <span className={cn("inline-flex", className)}>{children}</span> : children;
  return (
    <Tooltip>
      <TooltipTrigger asChild data-hint-id={id} data-hint={text}>{trigger}</TooltipTrigger>
      <TooltipContent side={side} align={align} className="max-w-[28rem] whitespace-pre-line text-xs leading-snug" data-testid={`hint-${id}`}>
        <HintBody text={text} />
      </TooltipContent>
    </Tooltip>
  );
}

/** Plain-text hint for places that can't take a wrapper (e.g. SortHeader's `title`). */
export const hintTitle = (id: string): string | undefined => hintText(getHint(id)) || undefined;

export interface HintExplainerProps {
  /** Catalog key of the explainer (usually the control's testid). */
  id: string;
  explainer?: Explainer;
  className?: string;
  side?: Side;
}

/** The "?" button: click opens a comparison table + latest finding. */
export function HintExplainer({ id, explainer, className, side = "bottom" }: HintExplainerProps) {
  const ex = explainer ?? getExplainer(id);
  if (!ex) return null;
  const hasReads = ex.rows.some((r) => r.reads);
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn("inline-flex items-center justify-center w-4 h-4 rounded-full text-muted-foreground hover:text-foreground hover:bg-muted shrink-0", className)}
          aria-label={`Explain: ${ex.title}`}
          data-testid={`${id}-help`}
          data-hint-id={`${id}-help`}
          data-hint={`Explain: ${ex.title}`}
        >
          <HelpCircle className="w-3.5 h-3.5" />
        </button>
      </PopoverTrigger>
      <PopoverContent side={side} align="start" className="w-[36rem] max-w-[95vw] p-3 text-xs leading-snug" data-testid={`${id}-explainer`}>
        <div className="font-semibold text-sm mb-1">{ex.title}</div>
        {ex.intro && <p className="text-muted-foreground mb-2 whitespace-pre-line">{ex.intro}</p>}
        <table className="w-full border-collapse">
          <thead>
            <tr className="text-muted-foreground text-left">
              <th className="py-1 pr-2 font-medium w-[8rem]">Option</th>
              <th className="py-1 pr-2 font-medium">What it does</th>
              {hasReads && <th className="py-1 font-medium w-[12rem]">Reads as</th>}
            </tr>
          </thead>
          <tbody>
            {ex.rows.map((r) => (
              <tr key={r.label} className="border-t border-border/50 align-top">
                <td className="py-1 pr-2 font-medium whitespace-nowrap">{r.label}</td>
                <td className="py-1 pr-2 whitespace-pre-line">{r.does}</td>
                {hasReads && <td className="py-1 text-muted-foreground italic">{r.reads ?? ""}</td>}
              </tr>
            ))}
          </tbody>
        </table>
        {ex.finding && <p className="mt-2 pt-2 border-t border-border/50 whitespace-pre-line" data-testid={`${id}-finding`}><span className="font-medium">Finding.</span> {ex.finding}</p>}
        {ex.more && <p className="mt-1 text-muted-foreground font-mono text-[11px]">{ex.more}</p>}
      </PopoverContent>
    </Popover>
  );
}
