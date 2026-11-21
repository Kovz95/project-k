// Large pop-up for a row's full path chart (docs/eventlab-path-sparklines-plan.md S4). Opened by
// clicking a sparkline (or ⤢ on an inline panel); ← / → step through the table's rows in their
// current order without closing.
import { useEffect, type ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";

export function PathDialog({ open, onClose, index, count, onStep, title, children }: {
  open: boolean;
  onClose: () => void;
  /** Position of the shown row in the table's order (0-based), and how many rows there are. */
  index: number;
  count: number;
  /** -1 = previous row, +1 = next row. */
  onStep: (dir: -1 | 1) => void;
  title: string;
  children: ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "SELECT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      e.preventDefault();
      onStep(e.key === "ArrowLeft" ? -1 : 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onStep]);
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent
        className="max-w-[min(1280px,96vw)] w-[96vw] max-h-[92dvh] p-0 gap-0 flex flex-col overflow-hidden"
        onOpenAutoFocus={(e) => e.preventDefault()}
        data-testid="path-dialog"
      >
        <div className="flex items-center gap-2 px-4 py-2 border-b border-border pr-12">
          <DialogTitle className="text-sm font-semibold truncate">{title}</DialogTitle>
          <DialogDescription className="sr-only">Full path chart for this row. Use the left and right arrow keys to step through the table.</DialogDescription>
          <span className="ml-auto flex items-center gap-1 text-[11px] text-muted-foreground">
            <button type="button" className="p-1 rounded hover:bg-accent disabled:opacity-40" onClick={() => onStep(-1)} disabled={index <= 0} aria-label="Previous row" title="Previous row (←)" data-testid="path-dialog-prev">
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="font-mono tabular-nums" data-testid="path-dialog-pos">{index + 1} of {count}</span>
            <button type="button" className="p-1 rounded hover:bg-accent disabled:opacity-40" onClick={() => onStep(1)} disabled={index >= count - 1} aria-label="Next row" title="Next row (→)" data-testid="path-dialog-next">
              <ChevronRight className="w-4 h-4" />
            </button>
          </span>
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto">{children}</div>
      </DialogContent>
    </Dialog>
  );
}
