import { ExchangeHoursTable } from "./_components/ExchangeHoursTable";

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
