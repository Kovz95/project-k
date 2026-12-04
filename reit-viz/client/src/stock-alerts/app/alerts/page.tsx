// Ported from stockalert/apps/ui/web/app/alerts/page.tsx (the Next UI, deleted in P8 Step 5).
import { AlertsContainer } from "@/stock-alerts/app/alerts/_components/AlertsContainer";

export default function AlertsPage() {
  return (
    <div className="px-4 lg:px-6 py-8">
      <h1 className="text-2xl font-bold mb-6">Alerts</h1>
      <AlertsContainer />
    </div>
  );
}
