// Market Hours and Exchange Hours as two tabs of one page. Each link opens on
// its own tab: #/market-hours, and #/stock-alerts/exchange-hours inside the
// Stock Alerts section and the phone app. Market Hours is 13 main markets day by
// day, with holidays and overnight trading; Exchange Hours is every exchange
// the alert app evaluates, with its regular session.
import { lazy, Suspense, useState } from "react";

const MarketHours = lazy(() => import("@/pages/MarketHours"));
const ExchangeHours = lazy(() => import("@/stock-alerts/app/exchange-hours/page"));

const TABS = [
  { key: "market", label: "Market Hours", hint: "The main markets on a given day: pre-market, lunch, after-hours, holidays and early closes" },
  { key: "exchange", label: "Exchange Hours", hint: "Every exchange the alert app covers, with its regular opening and closing times" },
] as const;

export default function HoursPage({ initial, inSection }: { initial: (typeof TABS)[number]["key"]; inSection?: boolean }) {
  const [tab, setTab] = useState(initial);
  return (
    // The section and the phone app scroll the page themselves.
    <div className={inSection ? "" : "h-full overflow-y-auto"} data-testid="hours-page">
      <div className="flex gap-1 px-4 pt-3" role="tablist" aria-label="Hours">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={tab === t.key}
            title={t.hint}
            onClick={() => setTab(t.key)}
            className={`rounded border px-2.5 py-1 text-xs ${tab === t.key ? "border-primary/40 bg-primary/15 text-primary" : "border-border text-muted-foreground hover:text-foreground"}`}
            data-testid={`hours-tab-${t.key}`}
          >
            {t.label}
          </button>
        ))}
      </div>
      <Suspense fallback={<p className="p-6 text-sm text-muted-foreground">Loading…</p>}>{tab === "market" ? <MarketHours /> : <ExchangeHours />}</Suspense>
    </div>
  );
}

/** The Stock Alerts section's Exchange Hours page. */
export const SectionHoursPage = () => <HoursPage initial="exchange" inSection />;
