import { redirect } from "next/navigation";

/**
 * /alerts/health was merged into the Alert Monitoring hub as the "Errors" tab.
 */
export default function AlertHealthRedirect() {
  redirect("/alerts/audit?tab=errors");
}
