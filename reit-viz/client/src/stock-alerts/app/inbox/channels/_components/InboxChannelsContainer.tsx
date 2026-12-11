// Ported from stockalert/apps/ui/web/app/inbox/channels/_components/InboxChannelsContainer.tsx (the Next UI, deleted in P8 Step 5).
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/stock-alerts/components/ui/tabs";
import { ChannelsTab } from "@/stock-alerts/app/inbox/channels/_components/ChannelsTab";
import { RoutingTab } from "@/stock-alerts/app/inbox/channels/_components/RoutingTab";
import { ConditionsTab } from "@/stock-alerts/app/inbox/channels/_components/ConditionsTab";
import { TickersTab } from "@/stock-alerts/app/inbox/channels/_components/TickersTab";
import { PortfoliosTab } from "@/stock-alerts/app/inbox/channels/_components/PortfoliosTab";
import { ScreensTab } from "@/stock-alerts/viz/nightly-screens/ScreensTab";
import { useSearchParams } from "@/stock-alerts/lib/nav";
import { SystemTab } from "@/stock-alerts/app/inbox/channels/_components/SystemTab";
import { TestPreviewTab } from "@/stock-alerts/app/inbox/channels/_components/TestPreviewTab";
import { ImportTab } from "@/stock-alerts/app/inbox/channels/_components/ImportTab";

const TABS = [
  { value: "channels", label: "Channels", Component: ChannelsTab },
  { value: "routing", label: "Routing", Component: RoutingTab },
  { value: "conditions", label: "Conditions", Component: ConditionsTab },
  { value: "tickers", label: "Tickers & Pairs", Component: TickersTab },
  { value: "portfolios", label: "Portfolios", Component: PortfoliosTab },
  { value: "screens", label: "Screens", Component: ScreensTab },
  { value: "system", label: "System", Component: SystemTab },
  { value: "test", label: "Test & Preview", Component: TestPreviewTab },
  { value: "import", label: "Import", Component: ImportTab },
] as const;

export function InboxChannelsContainer() {
  // Nightly Screens links to its tab.
  const linked = useSearchParams().get("tab");
  return (
    <div className="space-y-6 px-4 py-6 lg:px-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold">In-App Channels</h1>
        <p className="text-sm text-muted-foreground">
          Every triggered alert is stored in the app as well as sent to Discord. Channels sort those alerts the
          way Discord channels do: one economy route per alert, plus any condition, ticker, pair or portfolio
          rules that match. The Screens tab places your nightly screens, and the System tab adds the
          scheduler&apos;s status messages. Discord is unaffected by anything here.
        </p>
      </div>
      <Tabs defaultValue={TABS.find((t) => t.value === linked)?.value ?? "channels"} className="space-y-4">
        <TabsList className="flex h-auto flex-wrap">
          {TABS.map((t) => (
            <TabsTrigger key={t.value} value={t.value}>
              {t.label}
            </TabsTrigger>
          ))}
        </TabsList>
        {TABS.map(({ value, Component }) => (
          <TabsContent key={value} value={value}>
            <Component />
          </TabsContent>
        ))}
      </Tabs>
    </div>
  );
}
