// Ported from stockalert/apps/ui/web/app/exchange-hours/page.tsx (the Next UI, deleted in P8 Step 5).
import { ExchangeHoursTable } from "@/stock-alerts/app/exchange-hours/_components/ExchangeHoursTable";

export default function ExchangeHoursPage() {
  return (
    <div className="space-y-6 p-6">
      <div>
        <h1 className="text-2xl font-bold">Exchange Hours</h1>
        <p className="text-sm text-muted-foreground">
          Opening and closing times for every stock exchange in the app, in Eastern time.
        </p>
      </div>

      <ExchangeHoursTable />
    </div>
  );
}
