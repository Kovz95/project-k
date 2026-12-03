// Nav bell → /alerts (Screen Alerts) with the unread-hit count, and a once-a-day toast when
// the nightly run left new hits (docs/screen-alerts-plan.md).
import { useEffect } from "react";
import { Link } from "wouter";
import { Bell } from "lucide-react";
import { useUnreadAlerts } from "@/lib/alerts";
import { useToast } from "@/hooks/use-toast";

const TOAST_DAY_KEY = "reit-viz:alerts:toast-day";

export default function AlertsNavButton() {
  const { unread } = useUnreadAlerts();
  const { toast } = useToast();
  useEffect(() => {
    if (!unread) return;
    const today = new Date().toISOString().slice(0, 10);
    try {
      if (localStorage.getItem(TOAST_DAY_KEY) === today) return;
      localStorage.setItem(TOAST_DAY_KEY, today);
    } catch { /* private mode: toast anyway */ }
    toast({ title: `${unread} new alert hit${unread === 1 ? "" : "s"}`, description: "Open Screen Alerts (bell, top right) to see them." });
  }, [unread, toast]);
  return (
    // wouter's Link renders the <a> itself (an inner <a> would nest anchors).
    <Link href="/alerts" className="relative inline-flex items-center px-1.5 h-7 text-muted-foreground hover:text-foreground" title={unread ? `${unread} new screen alert hits` : "Screen Alerts"} data-testid="nav-alerts">
      <Bell className="w-3.5 h-3.5" />
      {unread > 0 && (
        <span className="absolute -top-0.5 right-0 min-w-[14px] h-[14px] px-0.5 rounded-full bg-primary text-primary-foreground text-[9px] leading-[14px] text-center font-mono" data-testid="nav-alerts-badge">
          {unread > 99 ? "99+" : unread}
        </span>
      )}
    </Link>
  );
}
