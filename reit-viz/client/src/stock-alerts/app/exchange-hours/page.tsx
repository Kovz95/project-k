// Ported from stockalert/apps/ui/web/app/exchange-hours/page.tsx (the Next UI, deleted in P8 Step 5).
import { useTimeZone } from "@/lib/timeZone";
import { zoneName } from "@/stock-alerts/lib/time-format";
import { TimeZonePicker } from "@/stock-alerts/viz/time-zone/TimeZonePicker";
import { ExchangeHoursTable } from "@/stock-alerts/app/exchange-hours/_components/ExchangeHoursTable";

export default function ExchangeHoursPage() {
  const tz = useTimeZone();
  return (
    <div className="space-y-6 p-6">
      <div>
        <h1 className="text-2xl font-bold">Exchange Hours</h1>
        <p className="text-sm text-muted-foreground">
          Opening and closing times for every stock exchange in the app. Times: {zoneName(tz)}.{" "}
          <TimeZonePicker variant="link" />
        </p>
      </div>

      <ExchangeHoursTable />
    </div>
  );
}
