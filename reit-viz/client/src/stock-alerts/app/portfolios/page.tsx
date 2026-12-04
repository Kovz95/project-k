// Ported from stockalert/apps/ui/web/app/portfolios/page.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import * as React from "react";
import { usePortfoliosList } from "@/stock-alerts/lib/hooks/usePortfolios";
import { Skeleton } from "@/stock-alerts/components/ui/skeleton";
import { Button } from "@/stock-alerts/components/ui/button";
import { Input } from "@/stock-alerts/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/stock-alerts/components/ui/tabs";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/stock-alerts/components/ui/card";
import { Separator } from "@/stock-alerts/components/ui/separator";
import {
  ArrowRightIcon,
  BellRingIcon,
  FolderPlusIcon,
  Link2Icon,
  SearchIcon,
  Settings2Icon,
  WorkflowIcon,
} from "lucide-react";
import {
  PortfolioList,
  CreatePortfolioDialog,
  PortfolioSettings,
  PortfolioHoldings,
  AddStocksSection,
  PortfolioPairsSection,
  PortfolioSummaryTable,
  PortfolioImportSection,
} from "@/stock-alerts/app/portfolios/_components";

function WorkspaceStat({
  label,
  value,
  tone = "default",
}: {
  label: string;
  value: string;
  tone?: "default" | "success" | "warning";
}) {
  const toneClassName =
    tone === "success"
      ? "border-emerald-500/30 bg-emerald-500/10"
      : tone === "warning"
        ? "border-amber-500/30 bg-amber-500/10"
        : "border-border bg-background/70";

  return (
    <div className={`rounded-xl border p-3 ${toneClassName}`}>
      <p className="text-[11px] uppercase tracking-[0.18em] text-muted-foreground">
        {label}
      </p>
      <p className="mt-2 text-lg font-semibold">{value}</p>
    </div>
  );
}

export default function PortfoliosPage() {
  const { data: portfolios, isLoading, error } = usePortfoliosList();
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [createOpen, setCreateOpen] = React.useState(false);
  const [portfolioQuery, setPortfolioQuery] = React.useState("");
  const [activeTab, setActiveTab] = React.useState("holdings");

  const selectedPortfolio = React.useMemo(() => {
    if (!portfolios || !selectedId) return null;
    return portfolios.find((p) => p.portfolioId === selectedId) ?? null;
  }, [portfolios, selectedId]);

  const filteredPortfolios = React.useMemo(() => {
    const query = portfolioQuery.trim().toLowerCase();
    if (!portfolios || query.length === 0) return portfolios ?? [];

    return portfolios.filter((portfolio) => {
      const searchable = [
        portfolio.name,
        portfolio.enabled ? "active enabled" : "disabled inactive",
        portfolio.discordWebhook ? "webhook configured" : "no webhook",
        ...portfolio.tickers,
      ]
        .join(" ")
        .toLowerCase();

      return searchable.includes(query);
    });
  }, [portfolioQuery, portfolios]);

  // Auto-select first portfolio when data loads
  React.useEffect(() => {
    if (portfolios && portfolios.length > 0 && !selectedId) {
      setSelectedId(portfolios[0].portfolioId);
    }
  }, [portfolios, selectedId]);

  React.useEffect(() => {
    if (!selectedPortfolio) {
      setActiveTab("holdings");
    }
  }, [selectedPortfolio]);

  if (isLoading) {
    return (
      <div className="p-6 space-y-6">
        <Skeleton className="h-8 w-48" />
        <div className="grid gap-6 xl:grid-cols-[320px_1fr]">
          <Skeleton className="h-[540px] w-full" />
          <div className="space-y-6">
            <Skeleton className="h-48 w-full" />
            <Skeleton className="h-[420px] w-full" />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="p-6">
      {error && (
        <div className="mb-6 rounded-lg border border-destructive/50 bg-destructive/10 px-4 py-3 text-destructive text-sm">
          Failed to load portfolios: {error.message}
        </div>
      )}

      <div className="grid gap-6 xl:grid-cols-[320px_minmax(0,1fr)]">
        <aside className="xl:sticky xl:top-6 xl:self-start">
          <Card className="border-border/70 bg-gradient-to-b from-card via-card to-muted/30">
            <CardHeader className="gap-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <CardTitle className="text-xl font-semibold">Portfolios</CardTitle>
                  <CardDescription>
                    Build alert routing workspaces with dedicated holdings, pairs,
                    and Discord destinations.
                  </CardDescription>
                </div>
                <Button size="sm" onClick={() => setCreateOpen(true)}>
                  <FolderPlusIcon className="mr-1 size-4" />
                  New
                </Button>
              </div>
              <div className="relative">
                <SearchIcon className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={portfolioQuery}
                  onChange={(event) => setPortfolioQuery(event.target.value)}
                  placeholder="Search portfolios or tickers"
                  className="pl-9"
                />
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-3 gap-2">
                <WorkspaceStat
                  label="Portfolios"
                  value={String(portfolios?.length ?? 0)}
                />
                <WorkspaceStat
                  label="Enabled"
                  value={String((portfolios ?? []).filter((p) => p.enabled).length)}
                  tone="success"
                />
                <WorkspaceStat
                  label="Missing hooks"
                  value={String((portfolios ?? []).filter((p) => !p.discordWebhook).length)}
                  tone={
                    (portfolios ?? []).some((p) => !p.discordWebhook)
                      ? "warning"
                      : "default"
                  }
                />
              </div>
              <Separator />
              <PortfolioList
                portfolios={filteredPortfolios}
                selectedId={selectedId}
                onSelect={setSelectedId}
              />
            </CardContent>
          </Card>
        </aside>

        <main className="min-w-0">
          {selectedPortfolio ? (
            <div className="space-y-6">
              <Card className="overflow-hidden border-border/70 bg-[radial-gradient(circle_at_top_left,rgba(59,130,246,0.14),transparent_32%),linear-gradient(180deg,rgba(255,255,255,0.02),transparent)]">
                <CardHeader className="gap-4">
                  <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-full border border-border/70 bg-background/80 px-2.5 py-1 text-[11px] uppercase tracking-[0.16em] text-muted-foreground">
                          Focused workspace
                        </span>
                        <span
                          className={`rounded-full px-2.5 py-1 text-xs font-medium ${
                            selectedPortfolio.enabled
                              ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                              : "bg-muted text-muted-foreground"
                          }`}
                        >
                          {selectedPortfolio.enabled ? "Alerts enabled" : "Alerts paused"}
                        </span>
                        <span
                          className={`rounded-full px-2.5 py-1 text-xs font-medium ${
                            selectedPortfolio.discordWebhook
                              ? "bg-sky-500/10 text-sky-700 dark:text-sky-300"
                              : "bg-amber-500/10 text-amber-700 dark:text-amber-300"
                          }`}
                        >
                          {selectedPortfolio.discordWebhook
                            ? "Webhook configured"
                            : "Webhook missing"}
                        </span>
                      </div>
                      <div>
                        <h1 className="text-3xl font-semibold tracking-tight">
                          {selectedPortfolio.name}
                        </h1>
                        <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
                          Configure routing, curate holdings, and manage reusable
                          stock pairs from one workspace instead of spreading setup
                          across disconnected panels.
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <Button
                        variant="outline"
                        onClick={() => setActiveTab("settings")}
                      >
                        <Settings2Icon className="mr-1 size-4" />
                        Routing settings
                      </Button>
                      <Button onClick={() => setActiveTab("holdings")}>
                        <ArrowRightIcon className="mr-1 size-4" />
                        Manage holdings
                      </Button>
                    </div>
                  </div>
                </CardHeader>
                <CardContent>
                  <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
                    <WorkspaceStat
                      label="Tracked stocks"
                      value={String(selectedPortfolio.tickers.length)}
                    />
                    <WorkspaceStat
                      label="Saved pairs"
                      value={String(selectedPortfolio.pairs.length)}
                    />
                    <WorkspaceStat
                      label="Alert routing"
                      value={selectedPortfolio.discordWebhook ? "Ready" : "Needs setup"}
                      tone={selectedPortfolio.discordWebhook ? "success" : "warning"}
                    />
                    <WorkspaceStat
                      label="Portfolio state"
                      value={selectedPortfolio.enabled ? "Enabled" : "Disabled"}
                      tone={selectedPortfolio.enabled ? "success" : "warning"}
                    />
                  </div>
                </CardContent>
              </Card>

              <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
                <TabsList className="w-full justify-start overflow-x-auto">
                  <TabsTrigger value="holdings">Holdings</TabsTrigger>
                  <TabsTrigger value="pairs">Pairs</TabsTrigger>
                  <TabsTrigger value="import">Import</TabsTrigger>
                  <TabsTrigger value="settings">Routing & settings</TabsTrigger>
                  <TabsTrigger value="overview">Overview</TabsTrigger>
                </TabsList>

                <TabsContent value="holdings" className="mt-4 space-y-6">
                  <div className="grid gap-6 2xl:grid-cols-[380px_minmax(0,1fr)]">
                    <AddStocksSection portfolio={selectedPortfolio} />
                    <PortfolioHoldings portfolio={selectedPortfolio} />
                  </div>
                </TabsContent>

                <TabsContent value="pairs" className="mt-4">
                  <PortfolioPairsSection portfolio={selectedPortfolio} />
                </TabsContent>

                <TabsContent value="import" className="mt-4">
                  <PortfolioImportSection portfolio={selectedPortfolio} />
                </TabsContent>

                <TabsContent value="settings" className="mt-4">
                  <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
                    <PortfolioSettings
                      portfolio={selectedPortfolio}
                      onDeleted={() => setSelectedId(null)}
                    />
                    <Card className="border-border/70 bg-muted/20">
                      <CardHeader>
                        <CardTitle>Configuration checklist</CardTitle>
                        <CardDescription>
                          This route is optimized for portfolio-level alert setup.
                        </CardDescription>
                      </CardHeader>
                      <CardContent className="space-y-3">
                        <div className="rounded-lg border bg-background/80 p-3">
                          <div className="flex items-center gap-2 font-medium">
                            <BellRingIcon className="size-4 text-muted-foreground" />
                            Enablement
                          </div>
                          <p className="mt-1 text-muted-foreground">
                            {selectedPortfolio.enabled
                              ? "Alerts from this portfolio can currently route."
                              : "This portfolio is paused until you enable alerts."}
                          </p>
                        </div>
                        <div className="rounded-lg border bg-background/80 p-3">
                          <div className="flex items-center gap-2 font-medium">
                            <Link2Icon className="size-4 text-muted-foreground" />
                            Discord destination
                          </div>
                          <p className="mt-1 text-muted-foreground">
                            {selectedPortfolio.discordWebhook
                              ? "Webhook is present. Keep it current if the target channel changes."
                              : "Add a webhook so triggered portfolio alerts have a delivery target."}
                          </p>
                        </div>
                        <div className="rounded-lg border bg-background/80 p-3">
                          <div className="flex items-center gap-2 font-medium">
                            <WorkflowIcon className="size-4 text-muted-foreground" />
                            Pair setup
                          </div>
                          <p className="mt-1 text-muted-foreground">
                            Save pairs here if you frequently use the same combinations
                            in downstream alert workflows.
                          </p>
                        </div>
                      </CardContent>
                    </Card>
                  </div>
                </TabsContent>

                <TabsContent value="overview" className="mt-4 space-y-6">
                  <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
                    <PortfolioSummaryTable portfolios={portfolios ?? []} showTitle={false} />
                    <Card className="border-border/70 bg-muted/20">
                      <CardHeader>
                        <CardTitle>How portfolio alerts work</CardTitle>
                        <CardDescription>
                          Operational notes for portfolio-specific routing.
                        </CardDescription>
                      </CardHeader>
                      <CardContent className="space-y-3 text-muted-foreground">
                        <p>
                          Each portfolio can target a different Discord webhook, so
                          one stock can route differently depending on the workspace
                          it belongs to.
                        </p>
                        <p>
                          Portfolio alerts include the portfolio name in the payload,
                          which makes channel-level triage easier when multiple teams
                          or strategies are involved.
                        </p>
                        <p>
                          Saved pairs act as reusable setup shortcuts for workflows
                          that repeatedly compare the same holdings.
                        </p>
                      </CardContent>
                    </Card>
                  </div>
                </TabsContent>
              </Tabs>
            </div>
          ) : (
            <Card className="border-dashed bg-muted/20">
              <CardContent className="flex min-h-[360px] flex-col items-center justify-center text-center">
                <h2 className="text-lg font-semibold">No portfolio selected</h2>
                <p className="mt-2 max-w-md text-muted-foreground">
                  {portfolios && portfolios.length > 0
                    ? "Select a portfolio from the workspace rail to manage holdings, pairs, and routing."
                    : "Create your first portfolio to start building dedicated alert workspaces."}
                </p>
                <Button className="mt-4" onClick={() => setCreateOpen(true)}>
                  <FolderPlusIcon className="mr-1 size-4" />
                  Create portfolio
                </Button>
              </CardContent>
            </Card>
          )}
        </main>
      </div>

      <CreatePortfolioDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        onCreated={(id) => setSelectedId(id)}
      />
    </div>
  );
}
