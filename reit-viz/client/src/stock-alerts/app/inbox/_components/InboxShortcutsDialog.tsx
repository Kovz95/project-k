// Ported from stockalert/apps/ui/web/app/inbox/_components/InboxShortcutsDialog.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import { KeyboardIcon } from "lucide-react";
import { Button } from "@/stock-alerts/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/stock-alerts/components/ui/dialog";
import { INBOX_SHORTCUTS } from "@/stock-alerts/lib/inbox-keys";

/** The ? dialog: the inbox's keyboard shortcuts. */
export function InboxShortcutsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <>
      <Button
        size="icon-sm"
        variant="ghost"
        onClick={() => onOpenChange(true)}
        aria-label="Keyboard shortcuts"
        title="Keyboard shortcuts (?)"
      >
        <KeyboardIcon />
      </Button>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Keyboard shortcuts</DialogTitle>
            <DialogDescription>On the Inbox page, when you aren&apos;t typing in a field.</DialogDescription>
          </DialogHeader>
          <dl className="divide-y divide-border text-sm">
            {INBOX_SHORTCUTS.map((s) => (
              <div key={s.label} className="flex items-center justify-between gap-4 py-2">
                <dt className="text-muted-foreground">{s.label}</dt>
                <dd className="flex shrink-0 gap-1">
                  {s.keys.map((k) => (
                    <kbd
                      key={k}
                      className="min-w-6 rounded border border-border bg-muted px-1.5 py-0.5 text-center font-mono text-xs"
                    >
                      {k}
                    </kbd>
                  ))}
                </dd>
              </div>
            ))}
          </dl>
        </DialogContent>
      </Dialog>
    </>
  );
}
