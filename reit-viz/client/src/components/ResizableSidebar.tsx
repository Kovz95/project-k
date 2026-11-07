import { cn } from "@/lib/utils";
import { useResizableWidth } from "@/lib/useResizableWidth";

interface ResizableSidebarProps {
  /** localStorage key so each panel remembers its own width independently. */
  storageKey: string;
  /** Initial width in px (used until the user drags, and on double-click reset). */
  defaultWidth: number;
  minWidth?: number;
  maxWidth?: number;
  /** Docked edge; the drag handle sits on the opposite edge. Default "right". */
  side?: "left" | "right";
  /** Largest share of the parent row the panel may take when space is short. */
  maxFraction?: number;
  /** Pixels of the parent row always left for the content beside the panel. */
  reserve?: number;
  className?: string;
  children: React.ReactNode;
}

/**
 * Docked side panel the user can drag-resize; double-click the handle to reset.
 * The dragged width persists per panel. When the window is too small for it the
 * panel shrinks (down to `minWidth`) instead of crushing the chart beside it, and
 * comes back to the dragged width when there is room again (useResizableWidth).
 *
 * The panel is a CSS size container (`container-type: inline-size`), so content
 * can re-flow by the PANEL's width with `[@container(min-width:…)]:` variants.
 * The drag handle lives outside the scrolling region so it stays put.
 */
export function ResizableSidebar({
  storageKey,
  defaultWidth,
  minWidth = 200,
  maxWidth = 680,
  side = "right",
  maxFraction,
  reserve,
  className,
  children,
}: ResizableSidebarProps) {
  const { ref, width, handleProps } = useResizableWidth({
    storageKey, defaultWidth, minWidth, maxWidth, side, maxFraction, reserve,
  });

  return (
    <div
      ref={ref}
      className={cn(
        // `min-h-0` lets this flex item be clamped to the host row's height
        // instead of growing to its (tall) content — otherwise the inner
        // scroll region never gets a bounded height and the panel is clipped.
        "relative flex-shrink-0 flex flex-col min-h-0 min-w-0 overflow-hidden bg-card/50 [container-type:inline-size]",
        side === "right" ? "border-l border-border" : "border-r border-border",
        className,
      )}
      style={{ width }}
      data-testid="resizable-sidebar"
    >
      <div
        {...handleProps}
        className={cn(
          "group absolute inset-y-0 z-30 w-2 cursor-col-resize touch-none select-none outline-none",
          side === "right" ? "left-0" : "right-0",
        )}
        data-testid="resizable-sidebar-handle"
      >
        <span
          className={cn(
            "absolute inset-y-0 w-px bg-transparent transition-colors group-hover:bg-primary/60 group-focus-visible:bg-primary",
            side === "right" ? "left-0" : "right-0",
          )}
        />
      </div>
      <div className="flex-1 min-h-0 min-w-0 overflow-y-auto overflow-x-hidden">{children}</div>
    </div>
  );
}
