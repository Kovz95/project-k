// Tells the server which time zone this device is in, for the times inside a
// push notification ("Started Dec 10, 2026, 9:40:03 PM GMT"): the server can't
// see the phone's clock (docs/time-zone-plan.md §13). It sends the device's own
// zone; a zone picked in the app wins over it on the server.
import { deviceTimeZone } from "@/lib/timeZone";
import { updatePushDevice } from "./push-actions";
import { currentSubscription } from "./push-client";

let sent = "";

/** Call when the app opens and when it comes back to the front. Does nothing on a device without notifications. */
export async function reportTimeZone(): Promise<void> {
  const timeZone = deviceTimeZone();
  if (timeZone === sent) return;
  try {
    const sub = await currentSubscription();
    if (!sub) return;
    await updatePushDevice(sub.endpoint, { timeZone });
    sent = timeZone;
  } catch {
    // offline, or the server no longer knows this device: tried again next time
  }
}
