// What the alert pages hand to Setups, through lib/alerts.stashAlertApply:
// "Test this setup" (viz/test-setup.tsx) to MTF Setups, and an Inbox card's
// research menu (viz/research-menu.tsx) to Similar Setups and Analogs. Apart
// from both sides, so neither page loads the other.
import { stashAlertApply } from "@/lib/alerts";
import { isInboxPopout } from "@/lib/popout";

export const MTF_SETUP_HANDOFF = "mtf-setups:test-setup";
export const SIMILAR_SETUPS_HANDOFF = "similar-setups:subject";
export const ANALOGS_HANDOFF = "analogs:subject";

export interface MtfSetupHandoff {
  /** A viz symbol, or "A/B". */
  symbol: string;
  /** "rsi_os@D", at most three. */
  legKeys: string[];
  /** Conditions of the alert that Setups can't test, as the alert writes them. */
  leftOut?: string[];
}
export interface SubjectHandoff {
  /** A viz symbol, or "A/B". */
  symbol: string;
  /** The alert's own bars; Setups has no hourly. */
  freq: "daily" | "weekly" | "monthly";
}

/** One hand-off: the page it opens, and what that page is to apply. */
export type SetupHandoff =
  | { page: "mtf-setups"; config: MtfSetupHandoff }
  | { page: "similar-setups" | "analogs"; config: SubjectHandoff };

const KEY: Record<SetupHandoff["page"], string> = {
  "mtf-setups": MTF_SETUP_HANDOFF,
  "similar-setups": SIMILAR_SETUPS_HANDOFF,
  analogs: ANALOGS_HANDOFF,
};
export const isSetupPage = (page: unknown): page is SetupHandoff["page"] => typeof page === "string" && Object.hasOwn(KEY, page);

/**
 * Open a viz page that takes a hand-off (lib/alerts.stashAlertApply), in this
 * window. Pages read it as they open, so one that's open already (the Inbox
 * pop-out sends card after card to the same window) is left first.
 */
export function goToVizPage(route: string): void {
  const target = `#${route}`;
  if (window.location.hash.split("?")[0] !== target) {
    window.location.hash = target;
    return;
  }
  const oldURL = window.location.href;
  const go = (hash: string) => {
    history.replaceState(null, "", hash);
    window.dispatchEvent(new HashChangeEvent("hashchange", { oldURL, newURL: window.location.href }));
  };
  go("#/reopening");
  setTimeout(() => go(target), 0);
}

/** …in a new one, which starts with a copy of this window's session storage. */
export function openVizPageInNewWindow(route: string): void {
  window.open(`${window.location.origin}/#${route}`, "_blank");
}

/** Open a Setups page on `h` in this window. */
export function openSetup(h: SetupHandoff): void {
  stashAlertApply(KEY[h.page], h.config);
  goToVizPage(`/${h.page}`);
}

export function openSetupInNewWindow(h: SetupHandoff): void {
  stashAlertApply(KEY[h.page], h.config);
  openVizPageInNewWindow(`/${h.page}`);
}

/** Whether links to Setups go to another window (the Inbox pop-out has only the Inbox). */
export const setupOpensElsewhere = isInboxPopout;
