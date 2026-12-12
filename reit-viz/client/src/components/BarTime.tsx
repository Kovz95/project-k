// A research run's bar, as its key says it: a date, or on hourly runs a time in
// the app's time zone (lib/timeFormat formatResearchBar).
import { formatResearchBar } from "@/lib/timeFormat";
import { useTimeView } from "@/lib/timeZone";

export function BarTime({ at }: { at: string | null | undefined }) {
  const tv = useTimeView();
  return <>{at ? formatResearchBar(at, tv) : "—"}</>;
}
