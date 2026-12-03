"use client";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ChannelsTab } from "./ChannelsTab";
import { RoutingTab } from "./RoutingTab";
import { ConditionsTab } from "./ConditionsTab";
import { TickersTab } from "./TickersTab";
import { PortfoliosTab } from "./PortfoliosTab";
import { SystemTab } from "./SystemTab";
import { TestPreviewTab } from "./TestPreviewTab";
import { ImportTab } from "./ImportTab";

const TABS = [
  { value: "channels", label: "Channels", Component: ChannelsTab },
  { value: "routing", label: "Routing", Component: RoutingTab },
  { value: "conditions", label: "Conditions", Component: ConditionsTab },
  { value: "tickers", label: "Tickers & Pairs", Component: TickersTab },
  { value: "portfolios", label: "Portfolios", Component: PortfoliosTab },
  { value: "system", label: "System", Component: SystemTab },
  { value: "test", label: "Test & Preview", Component: TestPreviewTab },
  { value: "import", label: "Import", Component: ImportTab },
] as const;

export function InboxChannelsContainer() {
  return (
    <div className="space-y-6 px-4 py-6 lg:px-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold">In-App Channels</h1>
        <p className="text-sm text-muted-foreground">
          Every triggered alert is stored in the app as well as sent to Discord. Channels sort those alerts the
          way Discord channels do: one economy route per alert, plus any condition, ticker, pair or portfolio
          rules that match. The System tab adds the scheduler&apos;s status messages. Discord is unaffected by
          anything here.
        </p>
      </div>
      <Tabs defaultValue="channels" className="space-y-4">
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
