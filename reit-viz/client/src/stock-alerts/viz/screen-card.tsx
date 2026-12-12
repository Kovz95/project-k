// The Inbox card of a nightly screen (source "screen"): what it newly found in
// one run, however many names. Clicking a name, or Open, goes to the screen with
// the settings it was saved with.
import * as React from "react";
import { ExternalLinkIcon, MoonStarIcon } from "lucide-react";
import Link from "@/stock-alerts/lib/nav";
import { Badge } from "@/stock-alerts/components/ui/badge";
import { Button } from "@/stock-alerts/components/ui/button";
import { alertTitle } from "@/stock-alerts/lib/inbox-format";
import type { InboxNotificationData } from "@/stock-alerts/actions/inbox-actions";
import { formatCalendarDay, formatMoment } from "@/lib/timeFormat";
import { useTimeView } from "@/lib/timeZone";
import { isPhoneApp } from "@/lib/phoneApp";
import { cn } from "@/lib/utils";
import { sendToMainWindow } from "./main-window";
import { openScreen, screenOpen } from "./open-screen";
import { setupOpensElsewhere } from "./setup-handoff";

/** Names shown on the card; the rest are a click away on Nightly Screens. */
const SHOWN = 12;
/** A card this much later than its run was waiting for the alert app: say when it ran. */
const LATE_MS = 30 * 60_000;

/** This screen's results on Nightly Screens. */
export const nightlyScreensHref = (screenId: number) => `/alerts/screens?screen=${screenId}`;

export function ScreenCardHeader({ notification: n }: { notification: InboxNotificationData }) {
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <MoonStarIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <h3 className="font-semibold">{alertTitle(n)}</h3>
      <Badge variant="outline">{n.screen!.kind || "Screen"}</Badge>
    </div>
  );
}

function useOpen(n: InboxNotificationData) {
  const [busy, setBusy] = React.useState(false);
  const open = async (subject?: string) => {
    const target = screenOpen(n.screen!, subject);
    if (setupOpensElsewhere) {
      sendToMainWindow({ type: "stock-alerts:screen", open: target });
      return;
    }
    setBusy(true);
    try {
      await openScreen(target);
    } finally {
      setBusy(false);
    }
  };
  return { open, busy };
}

export function ScreenCardBody({ notification: n }: { notification: InboxNotificationData }) {
  const s = n.screen!;
  const tv = useTimeView();
  const { open, busy } = useOpen(n);
  const shown = s.hits.slice(0, SHOWN);
  const more = s.newCount - shown.length;
  const late = s.ranAt && n.createdAt && Date.parse(n.createdAt) - Date.parse(s.ranAt) > LATE_MS;
  return (
    <div className="mt-2 text-sm" data-testid="screen-card-hits">
      <ul className="space-y-0.5">
        {shown.map((h, i) => (
          <li key={`${h.subject}\u0000${h.label}\u0000${i}`} className="flex min-w-0 items-baseline gap-2">
            {isPhoneApp ? (
              // viz's screens are desktop pages.
              <span className="shrink-0 font-mono text-xs font-semibold">{h.subject}</span>
            ) : (
              <button
                type="button"
                className="shrink-0 font-mono text-xs font-semibold hover:underline disabled:opacity-60"
                onClick={() => void open(h.subject)}
                disabled={busy}
                title={`Open ${s.kind || "the screen"} on ${h.subject}`}
              >
                {h.subject}
              </button>
            )}
            <span className={cn("shrink-0", h.direction > 0 && "text-emerald-600 dark:text-emerald-400", h.direction < 0 && "text-rose-600 dark:text-rose-400")}>
              {h.label}
            </span>
            {h.date && <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{formatCalendarDay(h.date)}</span>}
            <span className="min-w-0 truncate text-xs text-muted-foreground" title={h.detail}>
              {h.detail}
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-1.5 text-xs text-muted-foreground">
        {more > 0 && (
          <>
            <Link href={nightlyScreensHref(s.screenId)} className="underline hover:text-foreground">
              +{more} more
            </Link>
            {" · "}
          </>
        )}
        {s.dataDate && <>Data to {formatCalendarDay(s.dataDate)}</>}
        {late && <> · Ran {formatMoment(s.ranAt!, tv)}</>}
      </p>
    </div>
  );
}

export function ScreenCardActions({ notification: n }: { notification: InboxNotificationData }) {
  const { open, busy } = useOpen(n);
  return (
    <>
      <Button size="icon-sm" variant="ghost" asChild>
        <Link href={nightlyScreensHref(n.screen!.screenId)} aria-label="Nightly Screens" title="This screen on Nightly Screens: every result, history, on and off">
          <MoonStarIcon />
        </Link>
      </Button>
      {!isPhoneApp && (
        <Button size="icon-sm" variant="ghost" onClick={() => void open()} disabled={busy} aria-label="Open the screen" title="Open the screen with its saved settings" data-testid="screen-card-open">
          <ExternalLinkIcon />
        </Button>
      )}
    </>
  );
}
