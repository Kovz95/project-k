// Ported from stockalert/apps/ui/web/app/inbox/page.tsx (the Next UI, deleted in P8 Step 5).
import { Suspense } from "react";
import { Skeleton } from "@/stock-alerts/components/ui/skeleton";
import { InboxContainer } from "@/stock-alerts/app/inbox/_components/InboxContainer";

export default function InboxPage() {
  // InboxContainer reads ?channel= from the URL, which needs a Suspense
  // boundary for the static build.
  return (
    <Suspense
      fallback={
        <div className="px-4 py-6 lg:px-6">
          <Skeleton className="h-96 w-full" />
        </div>
      }
    >
      <InboxContainer />
    </Suspense>
  );
}
