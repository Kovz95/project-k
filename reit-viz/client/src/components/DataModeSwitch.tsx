/**
 * Switch the whole app between the Bloomberg and FactSet datasets
 * (docs/data-source-modes-plan.md). The server serves one mode at a time; a
 * switch reloads the page so every page shows the new mode's data only.
 *   variant "nav"    — header badge + menu ("Data: Bloomberg ▾")
 *   variant "inline" — a labelled two-button row (Workspaces, Data Management)
 * Also exports EmptyDataModeBanner for a mode with no upload yet.
 */
import { useEffect, useState } from "react";
import { ChevronDown, Database, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { toast } from "@/hooks/use-toast";
import { useUpload } from "@/lib/uploadContext";
import { OPEN_DATA_MANAGER_EVENT } from "@/components/StaleDataBanner";
import {
  DATA_MODES, DATA_MODE_LABEL, fetchDataModeStatus, switchDataMode, type DataMode, type DataModeStatus,
} from "@/lib/dataMode";

function useDataModeStatus(): DataModeStatus | null {
  const [status, setStatus] = useState<DataModeStatus | null>(null);
  useEffect(() => { fetchDataModeStatus().then(setStatus); }, []);
  return status;
}

const describe = (s: DataModeStatus, m: DataMode) =>
  s.modes[m].tickers ? `${s.modes[m].tickers} names${s.modes[m].lastDate ? ` · to ${s.modes[m].lastDate}` : ""}` : "no data yet";

export function DataModeSwitch({ variant = "nav" }: { variant?: "nav" | "inline" }) {
  const status = useDataModeStatus();
  const { activeJob } = useUpload();
  const [switching, setSwitching] = useState<DataMode | null>(null);
  const busy = activeJob != null && activeJob.status !== "complete" && activeJob.status !== "error";
  if (!status) return null;

  const go = async (m: DataMode) => {
    if (m === status.active || switching) return;
    setSwitching(m);
    try {
      await switchDataMode(m); // reloads on success
    } catch (e: any) {
      setSwitching(null);
      toast({ title: `Couldn't switch to ${DATA_MODE_LABEL[m]}`, description: e?.message ?? String(e), variant: "destructive" });
    }
  };
  const disabledWhy = busy ? "An upload is running — switch when it has finished." : undefined;

  if (variant === "inline") {
    return (
      <div className="flex items-center gap-2 text-xs" data-testid="data-mode-switch-inline">
        <span className="text-muted-foreground whitespace-nowrap">Data mode</span>
        {DATA_MODES.map((m) => (
          <button
            key={m}
            className={`flex-1 px-2.5 py-1 rounded-md border text-xs font-medium transition-colors ${
              status.active === m
                ? "border-primary bg-primary/10 text-primary"
                : "border-border text-muted-foreground hover:text-foreground hover:bg-accent"
            }`}
            onClick={() => go(m)}
            disabled={busy || !!switching}
            title={disabledWhy ?? (status.active === m ? "Showing this dataset" : `Switch the app to ${DATA_MODE_LABEL[m]} (${describe(status, m)})`)}
            data-testid={`data-mode-inline-${m}`}
          >
            {switching === m && <Loader2 className="inline w-3 h-3 mr-1 animate-spin" />}
            {DATA_MODE_LABEL[m]}
            <span className="ml-1 font-normal opacity-70">({status.modes[m].tickers || "empty"})</span>
          </button>
        ))}
      </div>
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="h-7 px-2 text-xs gap-1"
          title={`Showing ${DATA_MODE_LABEL[status.active]} data (${describe(status, status.active)}). Click to switch.`}
          data-testid="data-mode-switch"
          data-mode={status.active}
        >
          {switching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Database className="w-3.5 h-3.5" />}
          {DATA_MODE_LABEL[status.active]}
          <ChevronDown className="w-3 h-3 opacity-60" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-[220px]">
        <DropdownMenuLabel className="text-[11px]">Data mode — one dataset at a time</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {DATA_MODES.map((m) => (
          <DropdownMenuItem
            key={m}
            className={`text-xs cursor-pointer flex-col items-start gap-0 ${status.active === m ? "bg-accent" : ""}`}
            disabled={busy || !!switching}
            onClick={() => go(m)}
            data-testid={`data-mode-option-${m}`}
          >
            <span className="font-medium">{DATA_MODE_LABEL[m]}{status.active === m ? " (showing)" : ""}</span>
            <span className="text-[10px] text-muted-foreground">{describe(status, m)}</span>
          </DropdownMenuItem>
        ))}
        {busy && <div className="px-2 py-1 text-[10px] text-muted-foreground">{disabledWhy}</div>}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Shown while the active mode has no data: say so instead of blank pages. */
export function EmptyDataModeBanner() {
  const status = useDataModeStatus();
  if (!status || status.modes[status.active].tickers > 0) return null;
  const other = DATA_MODES.find((m) => m !== status.active)!;
  return (
    <div className="flex items-center gap-3 px-3 py-1.5 text-xs border-b border-border bg-amber-500/10 text-amber-200" data-testid="empty-data-mode-banner">
      <Database className="w-3.5 h-3.5 flex-shrink-0" />
      <span>
        No {DATA_MODE_LABEL[status.active]} data yet. Upload a {DATA_MODE_LABEL[status.active]} workbook in Data Management
        {status.modes[other].tickers ? `, or switch back to ${DATA_MODE_LABEL[other]}.` : "."}
      </span>
      <div className="ml-auto flex gap-2">
        <Button variant="outline" size="sm" className="h-6 px-2 text-[11px]" onClick={() => window.dispatchEvent(new Event(OPEN_DATA_MANAGER_EVENT))}>
          Upload…
        </Button>
        {status.modes[other].tickers > 0 && (
          <Button variant="outline" size="sm" className="h-6 px-2 text-[11px]" onClick={() => switchDataMode(other).catch(() => {})} data-testid="empty-mode-switch-back">
            Switch to {DATA_MODE_LABEL[other]}
          </Button>
        )}
      </div>
    </div>
  );
}
