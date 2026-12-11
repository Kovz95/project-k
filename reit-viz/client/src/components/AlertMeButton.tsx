// "Alert me" — save the screen's current settings as a nightly alert
// (docs/screen-alerts-plan.md). The page supplies getSpec(): exactly the input
// it passes its own engine (resolved names + parameters), which the server
// replays every night; and getConfig(): its preset capture(), used to reopen
// the screen with these settings from Nightly Screens and its Inbox cards.
import { useState } from "react";
import { Link } from "wouter";
import { BellPlus, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { createAlert, runAlertsNow } from "@/lib/alerts";
import { Hinted } from "@/components/Hinted";
import "@/lib/hints/sharedWidgets";

export function AlertMeButton({
  screenId, route, presetKey, defaultName, getSpec, getConfig, testIdPrefix = "alert-me",
}: {
  screenId: string;
  route: string;
  presetKey?: string;
  defaultName: string;
  /** null = the screen can't run as configured (the reason is shown). */
  getSpec: () => { spec: unknown; summary?: string } | { error: string };
  getConfig?: () => unknown;
  testIdPrefix?: string;
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [mode, setMode] = useState<"new" | "every">("new");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string; id?: number } | null>(null);
  const [preview, setPreview] = useState<{ spec?: unknown; summary?: string; error?: string } | null>(null);

  const onOpen = (o: boolean) => {
    setOpen(o);
    if (o) {
      setMsg(null);
      setName(defaultName);
      try { setPreview(getSpec()); } catch (e: any) { setPreview({ error: e?.message ?? String(e) }); }
    }
  };
  const create = async () => {
    if (!preview || preview.error) return;
    setBusy(true); setMsg(null);
    try {
      let config: unknown = null;
      try { config = getConfig?.() ?? null; } catch { /* reopen just shows the page */ }
      const a = await createAlert({ name: name.trim() || defaultName, screenId, route, presetKey: presetKey ?? null, config, spec: preview.spec, mode });
      setMsg({ ok: true, text: mode === "new" ? "Alert saved. Its first run (tonight, or Run now) records what matches today; after that you get only new hits." : "Alert saved — it runs every night after the close.", id: a.id });
    } catch (e: any) { setMsg({ ok: false, text: e?.message ?? String(e) }); }
    finally { setBusy(false); }
  };
  const runNow = async (id: number) => {
    try { await runAlertsNow([id]); setMsg({ ok: true, text: mode === "new" ? "Running the baseline now — see its status on Nightly Screens; new hits appear from the next run on." : "Running now — results land in your Inbox in a minute.", id }); }
    catch (e: any) { setMsg({ ok: false, text: e?.message ?? String(e), id }); }
  };

  return (
    <Popover open={open} onOpenChange={onOpen}>
      <Hinted id="shared-alertme-open"><PopoverTrigger asChild>
        <Button variant="outline" size="sm" className="h-7 px-2 text-[11px] gap-1" data-testid={testIdPrefix}>
          <BellPlus className="w-3 h-3" /> Alert me
        </Button>
      </PopoverTrigger></Hinted>
      <PopoverContent className="w-80 p-3 space-y-2 text-[11px]" align="end">
        <div className="font-medium text-xs">Nightly alert on this screen</div>
        {preview?.error ? (
          <div className="text-destructive" data-testid={`${testIdPrefix}-error`}>{preview.error}</div>
        ) : (
          <>
            {preview?.summary && <div className="text-muted-foreground" data-testid={`${testIdPrefix}-summary`}>{preview.summary}</div>}
            <Hinted id="shared-alertme-name"><textarea rows={2} className="w-full resize-none rounded-md border border-input bg-background px-2 py-1 text-[11px] leading-snug focus:outline-none focus:ring-1 focus:ring-ring" value={name} onChange={(e) => setName(e.target.value.replace(/[\r\n]+/g, " "))} placeholder="Alert name" data-testid={`${testIdPrefix}-name`} /></Hinted>
            <div className="flex gap-3 text-muted-foreground">
              <Hinted id="shared-alertme-mode-new"><label className="flex items-center gap-1"><input type="radio" checked={mode === "new"} onChange={() => setMode("new")} /> only new hits</label></Hinted>
              <Hinted id="shared-alertme-mode-every"><label className="flex items-center gap-1"><input type="radio" checked={mode === "every"} onChange={() => setMode("every")} /> every hit</label></Hinted>
            </div>
            <div className="text-[10px] text-muted-foreground leading-snug">
              Uses these exact settings. "Only new" skips a signal already reported in the last ~5 trading days.
            </div>
            <div className="flex items-center gap-2">
              <Hinted id="shared-alertme-create"><Button size="sm" className="h-7 text-[11px]" onClick={() => void create()} disabled={busy || !!msg?.id} data-testid={`${testIdPrefix}-create`}>
                {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : "Create alert"}
              </Button></Hinted>
              {msg?.id && (
                <>
                  <Hinted id="shared-alertme-run"><Button size="sm" variant="outline" className="h-7 text-[11px]" onClick={() => void runNow(msg.id!)} data-testid={`${testIdPrefix}-run`}>Run now</Button></Hinted>
                  <Hinted id="shared-alertme-inbox" span><Link href="/stock-alerts/alerts/screens" className="underline text-muted-foreground hover:text-foreground" onClick={() => setOpen(false)}>Nightly Screens →</Link></Hinted>
                </>
              )}
            </div>
          </>
        )}
        {msg && <div className={msg.ok ? "text-emerald-400" : "text-destructive"} data-testid={`${testIdPrefix}-msg`}>{msg.text}</div>}
      </PopoverContent>
    </Popover>
  );
}
