// Ported from stockalert/apps/ui/web/app/indicators/page.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import { IndicatorLibrary } from "@/stock-alerts/app/indicators/_components/IndicatorLibrary";

export default function IndicatorsPage() {
  return (
    <div className="p-6 flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-bold">Indicator Library</h1>
        <p className="text-muted-foreground">
          Every indicator available to alert conditions, and the signals you can
          build with each. Examples use default parameters — <code>[-1]</code> is
          the latest bar.
        </p>
      </div>
      <IndicatorLibrary />
    </div>
  );
}
