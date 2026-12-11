// From a nightly screen's Inbox card to the screen itself, with the settings it
// was saved with (docs/alerts-research-setups-overlap-plan.md, Step 2). The card
// carries only the screen's id: its settings are read from viz when it's
// opened, so a screen you've since renamed or deleted is handled honestly.
import { toast } from "sonner";
import { listAlerts, markRead, stashAlertApply } from "@/lib/alerts";
import type { InboxScreenResultData } from "@/stock-alerts/actions/inbox-actions";
import { goToVizPage, openVizPageInNewWindow } from "./setup-handoff";

export interface ScreenOpen {
  screenId: number;
  runId: number;
  /** The page, if the saved screen is gone. */
  route: string;
  /** The name clicked, which the page highlights where it can. */
  subject?: string;
}

export const isScreenOpen = (o: unknown): o is ScreenOpen => {
  const s = o as Partial<ScreenOpen> | null;
  return !!s && Number.isInteger(s.screenId) && Number.isInteger(s.runId) && typeof s.route === "string" && /^\/(?!\/)/.test(s.route);
};

export const screenOpen = (s: InboxScreenResultData, subject?: string): ScreenOpen => ({ screenId: s.screenId, runId: s.runId, route: s.route, subject });

export async function openScreen(o: ScreenOpen, { newWindow = false } = {}): Promise<void> {
  let route = o.route;
  try {
    const { alerts } = await listAlerts();
    const a = alerts.find((x) => x.id === o.screenId);
    if (a) {
      stashAlertApply(a.presetKey, a.config, o.subject, a.spec);
      route = a.route;
      // Seen: Nightly Screens' own dots for this run follow.
      void markRead({ filter: { alertId: o.screenId, runId: o.runId } }).catch(() => {});
    } else {
      toast.message("Opened without its settings", { description: "This nightly screen has been deleted since." });
    }
  } catch (e) {
    toast.error("Opened without its settings", { description: e instanceof Error ? e.message : String(e) });
  }
  if (newWindow) openVizPageInNewWindow(route);
  else goToVizPage(route);
}
