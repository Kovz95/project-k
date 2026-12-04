// Ported from stockalert/apps/ui/web/app/alerts/add/page.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import { Suspense } from "react";
import { AddAlertForm } from "@/stock-alerts/app/alerts/add/_components/AddAlertForm";
import { AddAlertPrefill } from "@/stock-alerts/app/alerts/add/_components/AddAlertPrefill";

export default function AddAlertPage() {
  return (
    <div className="p-8">
      <h1 className="text-2xl font-bold mb-2">Add Alert</h1>
      <p className="text-muted-foreground mb-6">
        Create a new stock alert. Set name (optional), ticker or ratio pair,
        conditions, and optionally create the same alert for multiple tickers.
      </p>
      {/* useSearchParams needs a Suspense boundary in a prerendered page. */}
      <Suspense fallback={null}>
        <AddAlertPrefill />
      </Suspense>
      <AddAlertForm />
    </div>
  );
}
