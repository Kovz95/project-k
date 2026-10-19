/**
 * Data Manager: which vendor's dataset the next upload goes into — Bloomberg or
 * FactSet (docs/data-source-modes-plan.md). The two are never mixed: the server
 * parses only that vendor's sheets (refusing the other's workbook before
 * anything is written) and switches the app to that mode when the upload lands.
 */
import { useEffect, useState } from "react";
import { Database } from "lucide-react";
import { useUpload } from "@/lib/uploadContext";
import { DATA_MODES, DATA_MODE_LABEL, fetchDataModeStatus, type DataModeStatus } from "@/lib/dataMode";

export function DataModeUploadPicker() {
  const { uploadDataMode, setUploadDataMode, activeJob } = useUpload();
  const [status, setStatus] = useState<DataModeStatus | null>(null);
  useEffect(() => { fetchDataModeStatus(true).then(setStatus); }, [activeJob?.status]);
  const busy = activeJob != null && activeJob.status !== "complete" && activeJob.status !== "error";

  if (!status || !uploadDataMode) return null;
  const switching = uploadDataMode !== status.active;
  const target = status.modes[uploadDataMode];

  return (
    <div className="rounded-md border border-border p-2.5 space-y-2" data-testid="data-mode-upload-picker">
      <div className="flex items-center gap-1.5 text-xs font-medium">
        <Database className="w-3.5 h-3.5 text-muted-foreground" />
        Upload into
        <span className="ml-auto text-[11px] font-normal text-muted-foreground">
          App is showing {DATA_MODE_LABEL[status.active]} data
        </span>
      </div>
      <div className="flex gap-2">
        {DATA_MODES.map((m) => (
          <button
            key={m}
            className={`flex-1 px-3 py-1.5 rounded-md border text-xs font-medium transition-colors ${
              uploadDataMode === m
                ? "border-primary bg-primary/10 text-primary"
                : "border-border text-muted-foreground hover:text-foreground hover:bg-accent"
            }`}
            onClick={() => setUploadDataMode(m)}
            disabled={busy}
            data-testid={`upload-data-mode-${m}`}
          >
            {DATA_MODE_LABEL[m]}
            <span className="ml-1 font-normal opacity-70">
              ({status.modes[m].tickers ? `${status.modes[m].tickers} names` : "empty"})
            </span>
          </button>
        ))}
      </div>
      <div className="text-[11px] text-muted-foreground leading-relaxed" data-testid="data-mode-upload-note">
        {uploadDataMode === "bloomberg"
          ? "Bloomberg workbooks only (BQL ticker sheets). A FactSet workbook is refused before anything changes."
          : "FactSet workbooks only (<TICKER>_mktdata sheets). A Bloomberg workbook is refused before anything changes."}
        {switching && (
          <>
            {" "}
            <strong className="text-foreground">
              The app switches to {DATA_MODE_LABEL[uploadDataMode]} mode when this upload finishes
            </strong>
            {target.tickers ? "" : ` (${DATA_MODE_LABEL[uploadDataMode]} has no data yet)`}; the{" "}
            {DATA_MODE_LABEL[status.active]} data stays as it is.
          </>
        )}
      </div>
    </div>
  );
}
