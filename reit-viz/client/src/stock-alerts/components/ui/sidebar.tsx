// The alert app's sidebar is not ported (the section has its own, in
// shell/StockAlertsSection.tsx). Ported code uses only SidebarMenuBadge (the
// inbox's unread count), which here is an inline pill, so the same badge sits
// in viz's top nav and in the section sidebar.
import * as React from "react";
import { cn } from "@/lib/utils";

export function SidebarMenuBadge({ className, ...props }: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="sidebar-menu-badge"
      className={cn(
        "pointer-events-none ml-auto inline-flex h-4 min-w-4 select-none items-center justify-center rounded px-1 text-[10px] font-medium leading-none tabular-nums",
        className,
      )}
      {...props}
    />
  );
}
