// The "At most once a day" box of an hourly alert, on Add Alert and the edit page (./once-a-day.ts has the rule).
// Rendered only for an hourly alert: every other timeframe has one bar a day at most.
import { Checkbox } from "@/stock-alerts/components/ui/checkbox";
import { Label } from "@/stock-alerts/components/ui/label";
import { isHourlyTimeframe, ONCE_A_DAY_HELP, ONCE_A_DAY_LABEL } from "./once-a-day";

export function OnceADayCheckbox({ timeframe, checked, onChange, labelClassName }: {
  timeframe: string; checked: boolean; onChange: (oncePerDay: boolean) => void; labelClassName?: string;
}) {
  if (!isHourlyTimeframe(timeframe)) return null;
  return (
    <div className="flex items-start gap-2">
      <Checkbox id="once-a-day" checked={checked} onCheckedChange={(c) => onChange(!!c)} className="mt-0.5" />
      <div className="space-y-0.5">
        <Label htmlFor="once-a-day" className={labelClassName}>{ONCE_A_DAY_LABEL}</Label>
        <p className="text-xs text-muted-foreground">{ONCE_A_DAY_HELP}</p>
      </div>
    </div>
  );
}
