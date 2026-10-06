// React binding for the app-wide fiscal-year roll adjustment switch
// (lib/attribution getRollAdjust / setRollAdjust). Every page that caches
// attribution data includes the value in its cache / query key so a flip
// reloads it; one-shot loaders (Charts panels) read the default on each call.
import { useEffect, useState, useCallback } from "react";
import { getRollAdjust, setRollAdjust, ROLL_ADJUST_EVENT } from "@/lib/attribution";

export function useRollAdjust(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(getRollAdjust);
  useEffect(() => {
    const sync = () => setOn(getRollAdjust());
    window.addEventListener(ROLL_ADJUST_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(ROLL_ADJUST_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  const set = useCallback((v: boolean) => { setRollAdjust(v); setOn(v); }, []);
  return [on, set];
}

export const ROLL_ADJUST_HELP =
  "FY1 / FY2 estimates step forward a year at the Q4 report (mostly February). That step is the growth spread to the next year, not a revision. " +
  "On (default): the step is removed from Est and booked to the multiple, so only genuine revisions count. Off: raw series.";
