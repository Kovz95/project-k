// Ported from stockalert/apps/ui/web/lib/store/inbox-live.ts (the Next UI, deleted in P8 Step 5).
import { atom } from "jotai";
import { atomWithStorage } from "jotai/utils";

/**
 * The live stream's state (components/inbox/inbox-live-provider.tsx):
 * connecting until the first heartbeat, live while events arrive, reconnecting
 * after repeated errors (the inbox then refetches every 30 s instead).
 */
export type InboxLiveStatus = "connecting" | "live" | "reconnecting";
export const inboxLiveStatusAtom = atom<InboxLiveStatus>("connecting");

// How a new alert gets your attention, saved per browser.
export const inboxToastsAtom = atomWithStorage("inbox.notify.toasts", true);
export const inboxDesktopAtom = atomWithStorage("inbox.notify.desktop", false);
export const inboxSoundAtom = atomWithStorage("inbox.notify.sound", false);

/**
 * What the stripe down each Inbox card's left edge shows (docs/inbox-timeframe-colors-plan.md):
 * the alert's timeframe colour, or its channel's colour as before. Saved per browser.
 */
export type InboxCardColor = "timeframe" | "channel";
export const inboxCardColorAtom = atomWithStorage<InboxCardColor>("inbox.cardColor", "timeframe", undefined, {
  getOnInit: true,
});
