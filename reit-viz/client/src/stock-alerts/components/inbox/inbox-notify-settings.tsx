// Ported from stockalert/apps/ui/web/components/inbox/inbox-notify-settings.tsx (the Next UI, deleted in P8 Step 5).
import * as React from "react";
import { useAtom } from "jotai";
import { toast } from "sonner";
import { BellIcon } from "lucide-react";
import { Button } from "@/stock-alerts/components/ui/button";
import { Checkbox } from "@/stock-alerts/components/ui/checkbox";
import { Label } from "@/stock-alerts/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/stock-alerts/components/ui/popover";
import { inboxDesktopAtom, inboxSoundAtom, inboxToastsAtom } from "@/stock-alerts/lib/store/inbox-live";
import { playInboxChime, unlockInboxSound } from "@/stock-alerts/lib/inbox-sound";
import { InboxWindowSettings } from "@/stock-alerts/viz/inbox-window";
import { isPhoneApp } from "@/lib/phoneApp";
import Link from "@/stock-alerts/lib/nav";

type Permission = NotificationPermission | "unsupported";

function currentPermission(): Permission {
  return typeof Notification === "undefined" ? "unsupported" : Notification.permission;
}

function Row({
  id,
  checked,
  onChange,
  label,
  hint,
  disabled,
}: {
  id: string;
  checked: boolean;
  onChange: (on: boolean) => void;
  label: string;
  hint: React.ReactNode;
  disabled?: boolean;
}) {
  return (
    <div className="flex items-start gap-2.5">
      <Checkbox id={id} checked={checked} disabled={disabled} onCheckedChange={(v) => onChange(v === true)} className="mt-0.5" />
      <div className="space-y-0.5">
        <Label htmlFor={id} className="text-sm font-medium">
          {label}
        </Label>
        <p className="text-xs text-muted-foreground">{hint}</p>
      </div>
    </div>
  );
}

/** How new alerts get your attention, saved per browser. */
export function InboxNotifySettings() {
  const [toasts, setToasts] = useAtom(inboxToastsAtom);
  const [desktop, setDesktop] = useAtom(inboxDesktopAtom);
  const [sound, setSound] = useAtom(inboxSoundAtom);
  const [permission, setPermission] = React.useState<Permission>("default");
  const ids = React.useId();

  async function changeDesktop(on: boolean) {
    if (!on) {
      setDesktop(false);
      return;
    }
    let p = currentPermission();
    if (p === "unsupported") {
      toast.error("This browser doesn't support desktop notifications.");
      return;
    }
    if (p === "default") p = await Notification.requestPermission();
    setPermission(p);
    if (p === "granted") setDesktop(true);
    else toast.error("Notifications are blocked for this site. Allow them in the browser's site settings, then try again.");
  }

  function changeSound(on: boolean) {
    setSound(on);
    if (on) {
      unlockInboxSound();
      playInboxChime(); // a sample, and it unlocks audio for this page
    }
  }

  return (
    <Popover onOpenChange={(open) => open && setPermission(currentPermission())}>
      <PopoverTrigger asChild>
        <Button size="sm" variant="outline">
          <BellIcon />
          Notifications
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 space-y-4 p-4">
        <div className="space-y-1">
          <p className="text-sm font-medium">When a new alert arrives</p>
          <p className="text-xs text-muted-foreground">
            Saved in this browser. Alerts in muted channels, or in the inbox view you have open, don&apos;t notify.
          </p>
        </div>
        <Row
          id={`${ids}-toasts`}
          checked={toasts}
          onChange={setToasts}
          label="Pop-up in the app"
          hint="A toast on whichever page you're on, with a link to the alert."
        />
        {isPhoneApp ? (
          // The phone app's notifications are push (docs/phone-app-plan.md), set on More.
          <div className="space-y-0.5" data-viz-only>
            <p className="text-sm font-medium">Lock-screen notifications</p>
            <p className="text-xs text-muted-foreground">
              Even with the app closed.{" "}
              <Link href="/more" className="text-primary underline underline-offset-2" data-testid="inbox-push-settings-link">
                Set them up on More
              </Link>
            </p>
          </div>
        ) : (
        <Row
          id={`${ids}-desktop`}
          checked={desktop && permission === "granted"}
          onChange={changeDesktop}
          label="Desktop notifications"
          disabled={permission === "unsupported"}
          hint={
            permission === "denied"
              ? "Blocked in this browser's site settings for this page."
              : permission === "unsupported"
                ? "Not supported by this browser."
                : "While this tab is in the background. The browser asks for permission first."
          }
        />
        )}
        <Row
          id={`${ids}-sound`}
          checked={sound}
          onChange={changeSound}
          label="Sound"
          hint="A short chime. Plays a sample when you turn it on."
        />
        <InboxWindowSettings />
      </PopoverContent>
    </Popover>
  );
}
