// Ported from stockalert/apps/ui/web/app/alerts/audit/_components/EvaluationLogTab.tsx (the Next UI, deleted in P8 Step 5).
import { useAtomValue } from "jotai";
import { useAuditLog } from "@/stock-alerts/lib/hooks/useAudit";
import {
  auditDaysAtom,
  auditAlertIdFilterAtom,
  auditTickerFilterAtom,
  auditEvalTypeFilterAtom,
  auditStatusFilterAtom,
  auditLogPageAtom,
  auditLogPageSizeAtom,
  auditLogSortFieldAtom,
  auditLogSortDirectionAtom,
} from "@/stock-alerts/lib/store/audit";
import { EvaluationLogTable } from "@/stock-alerts/app/alerts/audit/_components/EvaluationLogTable";
import { EvaluationLogPagination } from "@/stock-alerts/app/alerts/audit/_components/EvaluationLogPagination";
import { AuditDetailSheet } from "@/stock-alerts/app/alerts/audit/_components/AuditDetailSheet";

const STATUS_MAP: Record<string, string> = {
  All: "",
  Success: "success",
  Error: "error",
  // Not made: the alert had already fired that day, or was off (shared/auditSkip.ts).
  Skipped: "skipped",
  Triggered: "triggered",
  "Not Triggered": "not_triggered",
};

export function EvaluationLogTab() {
  const days = useAtomValue(auditDaysAtom);
  const alertId = useAtomValue(auditAlertIdFilterAtom);
  const ticker = useAtomValue(auditTickerFilterAtom);
  const evalType = useAtomValue(auditEvalTypeFilterAtom);
  const statusFilter = useAtomValue(auditStatusFilterAtom);
  const page = useAtomValue(auditLogPageAtom);
  const pageSize = useAtomValue(auditLogPageSizeAtom);
  const sortField = useAtomValue(auditLogSortFieldAtom);
  const sortDirection = useAtomValue(auditLogSortDirectionAtom);

  const { data, isLoading } = useAuditLog({
    days,
    page,
    pageSize,
    sortField,
    sortDirection,
    alertId: alertId.trim() || undefined,
    ticker: ticker.trim() || undefined,
    evaluationType: evalType !== "All" ? evalType : undefined,
    statusFilter: STATUS_MAP[statusFilter] || undefined,
  });

  return (
    <div className="space-y-4">
      <EvaluationLogTable rows={data?.rows ?? []} isLoading={isLoading} />
      <EvaluationLogPagination
        totalCount={data?.totalCount ?? 0}
        pageSize={pageSize}
      />
      <AuditDetailSheet />
    </div>
  );
}
