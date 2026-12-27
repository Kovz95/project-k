// Ported from stockalert/apps/ui/web/app/alerts/add/_components/useFilteredAssetOptions.ts (the Next UI, deleted in P8 Step 5).
import { useAtomValue } from "jotai";
import { useMemo } from "react";
import type { FullStockMetadataRow } from "@/stock-alerts/actions/stock-database-actions";
import { COUNTRY_CODE_TO_NAME } from "@/stock-alerts/app/alerts/add/_components/constants";
import { useFullStockMetadata } from "@/stock-alerts/lib/hooks/useStockDatabase";
import {
  addAlertAssetTypeAtom,
  addAlertCountryAtom,
  addAlertEtfFiltersAtom,
  addAlertExchangesAtom,
  addAlertIndustryFiltersAtom,
  addAlertPortfolioFilterIdAtom,
} from "@/stock-alerts/lib/store/add-alert";
import { useListPortfolios } from "@/stock-alerts/viz/lists/lists-api";

export type AssetOption = {
  symbol: string;
  name: string;
  exchange: string;
  country: string;
  assetType: string;
};

const MAX_OPTIONS = 200;

function matchesCountry(itemCountry: string, selectedCountry: string) {
  if (selectedCountry === "All") return true;
  const countryName = COUNTRY_CODE_TO_NAME[selectedCountry];
  return itemCountry === selectedCountry || (countryName != null && itemCountry === countryName);
}

function isEtf(item: FullStockMetadataRow) {
  return item.assetType.toLowerCase() === "etf";
}

function isFuture(item: FullStockMetadataRow) {
  return item.assetType === "Future";
}

function isStock(item: FullStockMetadataRow) {
  return !isEtf(item) && !isFuture(item);
}

/** Base ticker with any exchange suffix (after the first "-") stripped. */
function baseTicker(ticker: string): string {
  const t = ticker.toUpperCase();
  const dash = t.indexOf("-");
  return dash === -1 ? t : t.slice(0, dash);
}

/**
 * Build a lookup that matches a metadata symbol against portfolio tickers
 * tolerant of exchange suffixes (exact, base, or base + "-US") — the same
 * matching the alert service uses. An exact-only Set dropped holdings whose
 * stored form differed only by suffix.
 */
function makePortfolioMatcher(tickers: string[]): (symbol: string) => boolean {
  const allowed = new Set<string>();
  for (const ticker of tickers) {
    const base = baseTicker(ticker);
    allowed.add(ticker.toUpperCase());
    allowed.add(base);
    allowed.add(`${base}-US`);
  }
  return (symbol: string) =>
    allowed.has(symbol.toUpperCase()) || allowed.has(baseTicker(symbol));
}

function applyAssetUniverseFilters(
  items: FullStockMetadataRow[],
  filters: {
    exchanges: string[];
    country: string;
    assetType: "All" | "Stocks" | "ETFs" | "Futures";
    industry: {
      economies: string[];
      sectors: string[];
      subsectors: string[];
      industryGroups: string[];
      industries: string[];
      subindustries: string[];
    };
    etf: {
      etfIssuers: string[];
      assetClasses: string[];
      etfFocuses: string[];
      etfNiches: string[];
    };
  }
) {
  const selectedExchanges = filters.exchanges.filter((exchange) => exchange !== "All");

  return items.filter((item) => {
    if (selectedExchanges.length > 0 && !selectedExchanges.includes(item.exchange)) {
      return false;
    }

    if (!matchesCountry(item.country, filters.country)) {
      return false;
    }

    const itemIsStock = isStock(item);
    const itemIsEtf = isEtf(item);

    if (filters.assetType === "Stocks" && !itemIsStock) {
      return false;
    }

    if (filters.assetType === "ETFs" && !itemIsEtf) {
      return false;
    }

    if (filters.assetType === "Futures" && !isFuture(item)) {
      return false;
    }

    if (
      itemIsStock &&
      (
        (filters.industry.economies.length > 0 && !filters.industry.economies.includes(item.rbicsEconomy)) ||
        (filters.industry.sectors.length > 0 && !filters.industry.sectors.includes(item.rbicsSector)) ||
        (filters.industry.subsectors.length > 0 && !filters.industry.subsectors.includes(item.rbicsSubsector)) ||
        (filters.industry.industryGroups.length > 0 &&
          !filters.industry.industryGroups.includes(item.rbicsIndustryGroup)) ||
        (filters.industry.industries.length > 0 && !filters.industry.industries.includes(item.rbicsIndustry)) ||
        (filters.industry.subindustries.length > 0 &&
          !filters.industry.subindustries.includes(item.rbicsSubindustry))
      )
    ) {
      return false;
    }

    if (
      itemIsEtf &&
      (
        (filters.etf.etfIssuers.length > 0 && !filters.etf.etfIssuers.includes(item.etfIssuer)) ||
        (filters.etf.assetClasses.length > 0 && !filters.etf.assetClasses.includes(item.etfAssetClass)) ||
        (filters.etf.etfFocuses.length > 0 && !filters.etf.etfFocuses.includes(item.etfFocus)) ||
        (filters.etf.etfNiches.length > 0 && !filters.etf.etfNiches.includes(item.etfNiche))
      )
    ) {
      return false;
    }

    return true;
  });
}

export function useFilteredAssetOptions(searchTerm: string) {
  const exchanges = useAtomValue(addAlertExchangesAtom);
  const country = useAtomValue(addAlertCountryAtom);
  const assetType = useAtomValue(addAlertAssetTypeAtom);
  const industryFilters = useAtomValue(addAlertIndustryFiltersAtom);
  const etfFilters = useAtomValue(addAlertEtfFiltersAtom);
  const portfolioFilterId = useAtomValue(addAlertPortfolioFilterIdAtom);
  const metadataQuery = useFullStockMetadata();
  const portfoliosQuery = useListPortfolios(); // viz's lists, as alert symbols (plan L4)

  const options = useMemo(() => {
    const allItems = metadataQuery.data ?? [];
    const selectedPortfolio = (portfoliosQuery.data ?? []).find(
      (portfolio) => portfolio.portfolioId === portfolioFilterId
    );
    // A picked list that isn't there (loading, deleted) matches nobody, never everybody.
    const portfolioMatches = portfolioFilterId
      ? makePortfolioMatcher(selectedPortfolio?.tickers ?? [])
      : null;
    const filteredUniverse = applyAssetUniverseFilters(allItems, {
      exchanges,
      country,
      assetType,
      industry: industryFilters,
      etf: etfFilters,
    }).filter((item) => (portfolioMatches ? portfolioMatches(item.symbol) : true));
    const normalizedSearch = searchTerm.trim().toLowerCase();
    const searchedItems =
      normalizedSearch.length === 0
        ? filteredUniverse
        : filteredUniverse.filter((item) => {
            const symbol = item.symbol.toLowerCase();
            const name = item.name.toLowerCase();
            return symbol.includes(normalizedSearch) || name.includes(normalizedSearch);
          });

    return searchedItems.slice(0, MAX_OPTIONS).map<AssetOption>((item) => ({
      symbol: item.symbol,
      name: item.name,
      exchange: item.exchange,
      country: item.country,
      assetType: item.assetType,
    }));
  }, [
    assetType,
    country,
    etfFilters,
    exchanges,
    industryFilters,
    metadataQuery.data,
    portfolioFilterId,
    portfoliosQuery.data,
    searchTerm,
  ]);

  return {
    options,
    isLoading: metadataQuery.isLoading || portfoliosQuery.isLoading,
  };
}
