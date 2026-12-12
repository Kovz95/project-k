// The phone app's More tab (docs/phone-app-plan.md §4): notifications for this
// device, the time zone, the section's other pages, the full site, sign out.
import { ChevronRightIcon, ExternalLinkIcon, LayoutDashboardIcon, LogOutIcon } from "lucide-react";
import Link from "@/stock-alerts/lib/nav";
import { SECTION_GROUPS } from "@/stock-alerts/shell/pages";
import { isStandalone, leavePhoneApp } from "@/lib/phoneApp";
import { PhoneClockRow, PhoneTimeZoneRow } from "@/components/TimeZonePicker";
import { PushSettings } from "./PushSettings";

/** Pages the tab bar already has. */
const ON_TABS = new Set(["/inbox", "/alerts", "/alerts/add"]);

/** The section's dashboard is "/", which the phone app keeps for the Inbox. */
export const PHONE_DASHBOARD_PATH = "/dashboard";

const rowClass = "flex items-center gap-3 px-4 py-3 text-sm active:bg-muted";

export default function PhoneMore() {
  const groups = SECTION_GROUPS.map((g) => ({
    label: g.label,
    pages: g.pages.filter((p) => p.ported && !ON_TABS.has(p.path)),
  })).filter((g) => g.pages.length > 0);

  return (
    <div className="space-y-6 px-4 py-5" data-testid="phone-more">
      <div className="rounded-xl border border-border bg-card p-4">
        <PushSettings />
      </div>

      <PhoneTimeZoneRow />
      <PhoneClockRow />

      {groups.map((g) => (
        <nav key={g.label} aria-label={g.label} className="space-y-1.5">
          <p className="px-1 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">{g.label}</p>
          <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
            {g.pages.map(({ path, label, icon: Icon }) => {
              const href = path === "/" ? PHONE_DASHBOARD_PATH : path;
              const Shown = path === "/" ? LayoutDashboardIcon : Icon;
              return (
                <li key={path}>
                  <Link href={href} className={rowClass} data-testid={`phone-more-${label.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`}>
                    <Shown className="size-4 shrink-0 text-muted-foreground" />
                    <span className="flex-1">{label}</span>
                    <ChevronRightIcon className="size-4 text-muted-foreground" />
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      ))}

      <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
        <li>
          {isStandalone() ? (
            // From the Home Screen app: the full site opens in the browser.
            <a href="/" target="_blank" rel="noreferrer" className={rowClass}>
              <ExternalLinkIcon className="size-4 shrink-0 text-muted-foreground" />
              <span className="flex-1">Open the full site</span>
            </a>
          ) : (
            <button type="button" onClick={leavePhoneApp} className={`${rowClass} w-full text-left`}>
              <ExternalLinkIcon className="size-4 shrink-0 text-muted-foreground" />
              <span className="flex-1">Open the full site</span>
            </button>
          )}
        </li>
        <li>
          <a href="/logout" className={rowClass}>
            <LogOutIcon className="size-4 shrink-0 text-muted-foreground" />
            <span className="flex-1">Sign out</span>
          </a>
        </li>
      </ul>
    </div>
  );
}
