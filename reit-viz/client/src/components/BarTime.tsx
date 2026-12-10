// A research run's bar, as its key says it: a date, or on hourly runs a time in
// the app's time zone (lib/timeFormat formatResearchBar).
import { formatResearchBar } from "@/lib/timeFormat";
import { useTimeZone } from "@/lib/timeZone";

export function BarTime({ at }: { at: string | null | undefined }) {
  const tz = useTimeZone();
  return <>{at ? formatResearchBar(at, tz) : "—"}</>;
}
