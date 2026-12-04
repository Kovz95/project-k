// Ported from stockalert/apps/ui/web/app/alerts/audit/page.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import { Suspense } from "react";
import { ActivityIcon } from "lucide-react";
import { AuditContainer } from "@/stock-alerts/app/alerts/audit/_components/AuditContainer";

export default function AlertMonitoringPage() {
  return (
    <div className="p-6 space-y-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <ActivityIcon className="size-6" />
          Alert Monitoring
        </h1>
        <p className="text-muted-foreground text-sm">
          Evaluation activity, per-ticker history, alert errors, performance
          metrics, and failed price data — all in one place.
        </p>
      </div>
      <Suspense fallback={<div className="text-muted-foreground text-sm">Loading…</div>}>
        <AuditContainer />
      </Suspense>
    </div>
  );
}
