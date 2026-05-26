"use client";

import { useAtomValue } from "jotai";
import { useMemo } from "react";
import type { FullStockMetadataRow } from "@/actions/stock-database-actions";
import { COUNTRY_CODE_TO_NAME } from "./constants";
import { useFullStockMetadata } from "@/lib/hooks/useStockDatabase";
import {
  addAlertAssetTypeAtom,
  addAlertCountryAtom,
  addAlertEtfFiltersAtom,
  addAlertExchangesAtom,
  addAlertIndustryFiltersAtom,
  addAlertPortfolioFilterIdAtom,
} from "@/lib/store/add-alert";
import { usePortfoliosList } from "@/lib/hooks/usePortfolios";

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

function isStock(item: FullStockMetadataRow) {
  return !isEtf(item);
}

function applyAssetUniverseFilters(
  items: FullStockMetadataRow[],
  filters: {
    exchanges: string[];
    country: string;
    assetType: "All" | "Stocks" | "ETFs";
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
    const itemIsEtf = !itemIsStock;

    if (filters.assetType === "Stocks" && !itemIsStock) {
      return false;
    }

    if (filters.assetType === "ETFs" && !itemIsEtf) {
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
  const portfoliosQuery = usePortfoliosList();

  const options = useMemo(() => {
    const allItems = metadataQuery.data ?? [];
    const selectedPortfolio = (portfoliosQuery.data ?? []).find(
      (portfolio) => portfolio.portfolioId === portfolioFilterId
    );
    const allowedSymbols = selectedPortfolio
      ? new Set(selectedPortfolio.tickers.map((ticker) => ticker.toUpperCase()))
      : null;
    const filteredUniverse = applyAssetUniverseFilters(allItems, {
      exchanges,
      country,
      assetType,
      industry: industryFilters,
      etf: etfFilters,
    }).filter((item) =>
      allowedSymbols ? allowedSymbols.has(item.symbol.toUpperCase()) : true
    );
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
