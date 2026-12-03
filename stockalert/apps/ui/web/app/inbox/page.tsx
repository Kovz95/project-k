import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { InboxContainer } from "./_components/InboxContainer";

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
