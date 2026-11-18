/**
 * Data Manager: where Bloomberg valuation ratios come from on the next upload
 * (the workbook's ratio columns, or computed by the parser from price / EV and
 * the inputs), a "Compare only" dry run, and the agreement report it returns.
 * Server side: server/ratioCompare.ts + scripts/parse_bloomberg.py compute_ratios.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Loader2, Scale } from "lucide-react";
import { Button } from "@/components/ui/button";
import { API_BASE } from "@/lib/queryClient";
import { ColHead } from "@/components/ColHead";
import { useUpload, type RatioAgreement, type RatioReport, type RatioSource } from "@/lib/uploadContext";

const OPTIONS: { value: RatioSource; label: string; hint: string }[] = [
  { value: "workbook", label: "From workbook", hint: "Use the ratio columns your BQL query pulls. Ratios the sheet lacks are computed." },
  { value: "computed", label: "Computed", hint: "Ignore ratio columns in the sheet; build every P/x, EV/x, FCF/P and dividend yield from price, EV and the inputs." },
];

interface Row { name: string; names: number; typical: number; within: number; worst: [string, number][] }

function summarize(ag: RatioAgreement | undefined): Row[] {
  if (!ag) return [];
  const rows: Row[] = [];
  for (const [name, per] of Object.entries(ag)) {
    const entries = Object.entries(per);
    if (!entries.length) continue;
    const meds = entries.map(([, v]) => v.median).sort((a, b) => a - b);
    const n = entries.reduce((s, [, v]) => s + v.n, 0);
    const within = n ? entries.reduce((s, [, v]) => s + v.within * v.n, 0) / n : 0;
    const worst = entries
      .filter(([, v]) => v.median > 0.005)
      .sort((a, b) => b[1].median - a[1].median)
      .slice(0, 3)
      .map(([t, v]) => [t, v.median] as [string, number]);
    rows.push({ name, names: entries.length, typical: meds[meds.length >> 1], within, worst });
  }
  return rows.sort((a, b) => b.typical - a.typical || a.name.localeCompare(b.name));
}

const pct = (x: number, d = 1) => `${(x * 100).toFixed(d)}%`;

function AgreementTable({ title, rows, testId }: { title: string; rows: Row[]; testId: string }) {
  if (!rows.length) return null;
  const exact = rows.filter((r) => r.within >= 0.99).length;
  return (
    <details className="text-[11px]" open data-testid={testId}>
      <summary className="cursor-pointer text-muted-foreground">
        {title} — {exact}/{rows.length} ratios match on ≥99% of dates
      </summary>
      <div className="mt-1 max-h-64 overflow-auto rounded border border-border">
        <table className="w-full">
          <thead className="sticky top-0 z-20 bg-muted text-muted-foreground [&_th]:bg-muted">
            <tr>
              <th className="px-1.5 py-1 text-left font-medium">Ratio</th>
              <th className="px-1.5 py-1 text-right font-medium"><ColHead label="Tickers compared" col="names" align="right" hintId="ratio-agree-col-names"
                hint={{ does: "Names that have both a computed and a reference value for this ratio." }} /></th>
              <th className="px-1.5 py-1 text-right font-medium"><ColHead label="Typical gap (%)" col="typical" align="right" hintId="ratio-agree-col-typical"
                hint={{ does: "Median, across names, of each name's median |computed ÷ other − 1| over its dates.", read: "Amber above 2%." }} /></th>
              <th className="px-1.5 py-1 text-right font-medium"><ColHead label="Dates within 0.5% (%)" col="within" align="right" hintId="ratio-agree-col-within"
                hint={{ does: "Share of all compared ticker-dates where the two values agree within 0.5%.", read: "Green at 90% or more, amber below." }} /></th>
              <th className="px-1.5 py-1 text-left font-medium"><ColHead label="Largest gaps (median %)" col="worst" hintId="ratio-agree-col-worst"
                hint={{ does: "Up to three names with the biggest median gap (only those above 0.5%), each with its median |computed ÷ other − 1|." }} /></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.name} className="border-t border-border/50">
                <td className="px-1.5 py-0.5 whitespace-nowrap">{r.name}</td>
                <td className="px-1.5 py-0.5 text-right tabular-nums">{r.names}</td>
                <td className={`px-1.5 py-0.5 text-right tabular-nums ${r.typical > 0.02 ? "text-amber-400" : ""}`}>{pct(r.typical, 2)}</td>
                <td className={`px-1.5 py-0.5 text-right tabular-nums ${r.within < 0.9 ? "text-amber-400" : "text-green-400"}`}>{pct(r.within)}</td>
                <td className="px-1.5 py-0.5 text-muted-foreground whitespace-nowrap">
                  {r.worst.map(([t, m]) => `${t} ${pct(m)}`).join(", ") || "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

export function RatioReportView({ report, compareOnly }: { report: RatioReport; compareOnly?: boolean }) {
  const live = useMemo(() => summarize(report.vsLive), [report]);
  const sheet = useMemo(() => summarize(report.compare), [report]);
  const fallback = Object.entries(report.tickers ?? {});
  const fbNames = Array.from(new Set(fallback.flatMap(([, v]) => v.fallback))).sort();
  return (
    <div className="space-y-2" data-testid="ratio-report">
      {compareOnly && (
        <div className="text-[11px] text-muted-foreground">
          Compare only — nothing was saved. Ratios were computed from the workbook's inputs and checked against
          {live.length ? " the data loaded in the app" : ""}{live.length && sheet.length ? " and" : ""}
          {sheet.length ? " the workbook's own ratio columns" : ""}.
        </div>
      )}
      <AgreementTable title="Computed vs data loaded now" rows={live} testId="ratio-report-live" />
      <AgreementTable title="Computed vs the workbook's ratio columns" rows={sheet} testId="ratio-report-sheet" />
      {report.mode === "computed" && fallback.length > 0 && (
        <div className="text-[11px] text-amber-400" data-testid="ratio-report-fallback">
          {fallback.length} name{fallback.length === 1 ? "" : "s"}: inputs missing for {fbNames.join(", ")} — the
          workbook's column {compareOnly ? "would be" : "was"} kept. Add the input items to the BQL query to compute them.
        </div>
      )}
      {!live.length && !sheet.length && (
        <div className="text-[11px] text-muted-foreground">No ratios to compare (no overlapping names or ratio columns).</div>
      )}
    </div>
  );
}

export function RatioSourcePanel() {
  const { ratioSource, setRatioSource, startBackgroundUpload, activeJob } = useUpload();
  const fileRef = useRef<HTMLInputElement>(null);
  const [comparing, setComparing] = useState(false);
  const [loaded, setLoaded] = useState<{ computed: number; workbook: number } | null>(null);
  const busy = activeJob != null && activeJob.status !== "complete" && activeJob.status !== "error";

  // What the live data was built with (tickers.json ratioSource; older uploads
  // have none = workbook). Re-read after each finished upload.
  const doneKey = activeJob?.status === "complete" ? activeJob.jobId : "";
  useEffect(() => {
    let off = false;
    fetch(`${API_BASE || ""}/api/tickers`)
      .then((r) => (r.ok ? r.json() : null))
      .then((list) => {
        if (off || !Array.isArray(list)) return;
        const computed = list.filter((t: any) => t?.ratioSource === "computed").length;
        setLoaded({ computed, workbook: list.length - computed });
      })
      .catch(() => {});
    return () => { off = true; };
  }, [doneKey]);

  const compareJob = comparing && activeJob ? activeJob : null;
  const report = activeJob?.status === "complete" ? activeJob.result?.ratioReport : undefined;
  const showReport = report && (activeJob?.result?.compareOnly || report.mode === "computed" || Object.keys(report.compare ?? {}).length > 0);

  return (
    // min-w-0: the Data Manager dialog is a grid — without it the report's
    // no-wrap tables widen the column past the dialog instead of scrolling.
    <div className="min-w-0 space-y-2 rounded-md border border-border p-2" data-testid="ratio-source-panel">
      <div className="flex items-center justify-between gap-2">
        <div className="text-xs font-medium">Valuation ratios (Bloomberg)</div>
        {loaded && (
          <div className="text-[10px] text-muted-foreground" data-testid="ratio-source-loaded">
            Loaded: {loaded.computed} computed · {loaded.workbook} from workbook
          </div>
        )}
      </div>
      <div className="flex gap-1.5" role="radiogroup" aria-label="Valuation ratio source">
        {OPTIONS.map((o) => (
          <button
            key={o.value}
            role="radio"
            aria-checked={ratioSource === o.value}
            title={o.hint}
            className={`flex-1 rounded-md border px-2 py-1.5 text-xs transition-colors ${
              ratioSource === o.value
                ? "border-primary bg-primary/10 text-primary"
                : "border-border text-muted-foreground hover:bg-accent hover:text-foreground"
            }`}
            onClick={() => setRatioSource(o.value)}
            data-testid={`ratio-source-${o.value}`}
          >
            {o.label}
          </button>
        ))}
      </div>
      <div className="text-[11px] leading-relaxed text-muted-foreground">
        {OPTIONS.find((o) => o.value === ratioSource)!.hint} Applies to Merge, Replace and Update Dates.
      </div>
      <input
        ref={fileRef}
        type="file"
        accept=".xlsx,.xlsm"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (!f) return;
          setComparing(true);
          startBackgroundUpload(f, "compare");
        }}
        data-testid="ratio-compare-input"
      />
      <Button
        variant="outline"
        size="sm"
        className="w-full"
        disabled={busy}
        onClick={() => fileRef.current?.click()}
        title="Parse a workbook with computed ratios and compare them with the data loaded now and with the workbook's own ratio columns. Nothing is saved."
        data-testid="ratio-compare-btn"
      >
        <Scale className="mr-1.5 h-3.5 w-3.5" />
        Compare only (nothing saved)…
      </Button>
      {compareJob && busy && (
        <div className="flex items-center gap-2 text-[11px] text-primary" data-testid="ratio-compare-status">
          <Loader2 className="h-3 w-3 animate-spin" />
          {compareJob.status === "uploading"
            ? `Uploading ${compareJob.workbookName}…`
            : compareJob.progress && compareJob.progress.total > 0
              ? `Parsing ${compareJob.progress.current}/${compareJob.progress.total}: ${compareJob.progress.ticker}`
              : compareJob.status === "writing" ? "Comparing with loaded data…" : `Parsing ${compareJob.workbookName}…`}
        </div>
      )}
      {compareJob && activeJob?.status === "error" && (
        <div className="text-[11px] text-destructive">{activeJob.error}</div>
      )}
      {showReport && <RatioReportView report={report!} compareOnly={activeJob?.result?.compareOnly} />}
    </div>
  );
}
