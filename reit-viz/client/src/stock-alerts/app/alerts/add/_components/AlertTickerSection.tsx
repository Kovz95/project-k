// Ported from stockalert/apps/ui/web/app/alerts/add/_components/AlertTickerSection.tsx (the Next UI, deleted in P8 Step 5).
import { useState } from "react";
import { useAtomValue, useSetAtom } from "jotai";
import {
  Field,
  FieldGroup,
  FieldLabel,
  FieldContent,
  FieldLegend,
} from "@/stock-alerts/components/ui/field";
import { Button } from "@/stock-alerts/components/ui/button";
import { getSymbolsByFilters } from "@/stock-alerts/actions/stock-database-actions";
import { toast } from "sonner";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/stock-alerts/components/ui/select";
import { Checkbox } from "@/stock-alerts/components/ui/checkbox";
import { Label } from "@/stock-alerts/components/ui/label";
import { Textarea } from "@/stock-alerts/components/ui/textarea";
import {
  addAlertIsRatioAtom,
  addAlertTickerAtom,
  addAlertStockNameAtom,
  addAlertTicker1Atom,
  addAlertTicker2Atom,
  addAlertStockName1Atom,
  addAlertStockName2Atom,
  addAlertRatioGroupModeAtom,
  addAlertRatioGroupTickersAtom,
  addAlertExchangesAtom,
  addAlertCountryAtom,
  addAlertAssetTypeAtom,
  addAlertIndustryFiltersAtom,
  addAlertEtfFiltersAtom,
} from "@/stock-alerts/lib/store/add-alert";
import { AssetAutocomplete } from "@/stock-alerts/app/alerts/add/_components/AssetAutocomplete";
import { FillFromUniverse } from "@/stock-alerts/viz/universe/alert-universe";

/** Distinct, upper-cased tickers parsed from a comma/newline-separated string. */
export function parseGroupTickers(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of text.split(/[\s,]+/)) {
    const t = raw.trim().toUpperCase();
    if (t && !seen.has(t)) {
      seen.add(t);
      out.push(t);
    }
  }
  return out;
}

/** All unordered pairs (a/b, never both a/b and b/a) from a ticker list. */
export function unorderedPairs(tickers: string[]): [string, string][] {
  const pairs: [string, string][] = [];
  for (let i = 0; i < tickers.length; i++) {
    for (let j = i + 1; j < tickers.length; j++) {
      pairs.push([tickers[i], tickers[j]]);
    }
  }
  return pairs;
}

export function AlertTickerSection() {
  const isRatio = useAtomValue(addAlertIsRatioAtom);
  const setIsRatio = useSetAtom(addAlertIsRatioAtom);
  const ticker = useAtomValue(addAlertTickerAtom);
  const setTicker = useSetAtom(addAlertTickerAtom);
  const stockName = useAtomValue(addAlertStockNameAtom);
  const setStockName = useSetAtom(addAlertStockNameAtom);
  const ticker1 = useAtomValue(addAlertTicker1Atom);
  const setTicker1 = useSetAtom(addAlertTicker1Atom);
  const ticker2 = useAtomValue(addAlertTicker2Atom);
  const setTicker2 = useSetAtom(addAlertTicker2Atom);
  const stockName1 = useAtomValue(addAlertStockName1Atom);
  const setStockName1 = useSetAtom(addAlertStockName1Atom);
  const stockName2 = useAtomValue(addAlertStockName2Atom);
  const setStockName2 = useSetAtom(addAlertStockName2Atom);
  const groupMode = useAtomValue(addAlertRatioGroupModeAtom);
  const setGroupMode = useSetAtom(addAlertRatioGroupModeAtom);
  const groupTickers = useAtomValue(addAlertRatioGroupTickersAtom);
  const setGroupTickers = useSetAtom(addAlertRatioGroupTickersAtom);
  const exchanges = useAtomValue(addAlertExchangesAtom);
  const country = useAtomValue(addAlertCountryAtom);
  const assetType = useAtomValue(addAlertAssetTypeAtom);
  const industryFilters = useAtomValue(addAlertIndustryFiltersAtom);
  const etfFilters = useAtomValue(addAlertEtfFiltersAtom);
  const [fillingGroup, setFillingGroup] = useState(false);

  const groupList = parseGroupTickers(groupTickers);
  const pairCount = (groupList.length * (groupList.length - 1)) / 2;

  // Populate the ratio group from the symbols matching the page's current
  // universe filters (exchange/country/asset-type/industry/ETF) — the same
  // filters the "apply to filtered" bulk mode uses. Portfolio isn't applied here
  // (its control is hidden in ratio mode).
  const fillGroupFromFilters = async () => {
    setFillingGroup(true);
    try {
      const result = await getSymbolsByFilters({
        exchanges,
        country,
        assetType,
        industry: industryFilters,
        etf:
          assetType !== "Stocks"
            ? {
                etfIssuers: etfFilters.etfIssuers,
                assetClasses: etfFilters.assetClasses,
                etfFocuses: etfFilters.etfFocuses,
                etfNiches: etfFilters.etfNiches,
              }
            : undefined,
      });
      if (result.error) {
        toast.error(result.error);
        return;
      }
      if (result.symbols.length === 0) {
        toast.error("No symbols match the current filters.");
        return;
      }
      setGroupTickers(result.symbols.map((s) => s.symbol).join(", "));
      toast.success(`Filled ${result.symbols.length} symbols from filters.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to load filtered symbols.");
    } finally {
      setFillingGroup(false);
    }
  };

  return (
    <FieldGroup>
      <Field>
        <FieldLegend>Ratio of 2 assets?</FieldLegend>
        <FieldContent>
          <Select
            value={isRatio ? "Yes" : "No"}
            onValueChange={(v) => setIsRatio(v === "Yes")}
          >
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="No">No</SelectItem>
              <SelectItem value="Yes">Yes</SelectItem>
            </SelectContent>
          </Select>
        </FieldContent>
      </Field>

      {!isRatio ? (
        <>
          <Field>
            <FieldLabel>Stock / asset *</FieldLabel>
            <FieldContent>
              <AssetAutocomplete
                placeholder="Search by ticker or company name"
                ticker={ticker}
                stockName={stockName}
                onSelect={({ symbol, name }) => {
                  setTicker(symbol);
                  setStockName(name);
                }}
              />
            </FieldContent>
          </Field>
        </>
      ) : (
        <>
          <Field>
            <div className="flex items-center gap-2">
              <Checkbox
                id="ratio-group-mode"
                checked={groupMode}
                onCheckedChange={(c) => setGroupMode(!!c)}
              />
              <Label htmlFor="ratio-group-mode" className="text-sm leading-tight">
                Ratio group — create every pair from a set of assets
              </Label>
            </div>
          </Field>

          {groupMode ? (
            <Field>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <FieldLabel>Assets in the group *</FieldLabel>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={fillGroupFromFilters}
                  disabled={fillingGroup}
                >
                  {fillingGroup ? "Loading…" : "Fill from filtered symbols"}
                </Button>
              </div>
              <FieldContent>
                <FillFromUniverse onFill={(symbols) => setGroupTickers(symbols.join(", "))} testId="ratio-group-fill" />
                <Textarea
                  placeholder="AAPL, MSFT, GOOGL, AMZN"
                  value={groupTickers}
                  onChange={(e) => setGroupTickers(e.target.value)}
                  rows={4}
                  className="font-mono text-sm"
                />
                <p className="mt-1 text-xs text-muted-foreground">
                  {groupList.length < 2
                    ? "Enter at least 2 tickers."
                    : `${groupList.length} assets → ${pairCount.toLocaleString()} ratio alert(s) (every unordered pair a/b, never both a/b and b/a).`}
                </p>
                {pairCount > 300 && (
                  <p className="mt-1 text-xs text-destructive">
                    {pairCount.toLocaleString()} pairs is a lot — this may take a
                    while and some may fail. Consider a smaller set.
                  </p>
                )}
              </FieldContent>
            </Field>
          ) : (
            <>
              <Field>
                <FieldLabel>First asset *</FieldLabel>
                <FieldContent>
                  <AssetAutocomplete
                    placeholder="Search first asset"
                    ticker={ticker1}
                    stockName={stockName1}
                    onSelect={({ symbol, name }) => {
                      setTicker1(symbol);
                      setStockName1(name);
                    }}
                  />
                </FieldContent>
              </Field>
              <Field>
                <FieldLabel>Second asset *</FieldLabel>
                <FieldContent>
                  <AssetAutocomplete
                    placeholder="Search second asset"
                    ticker={ticker2}
                    stockName={stockName2}
                    onSelect={({ symbol, name }) => {
                      setTicker2(symbol);
                      setStockName2(name);
                    }}
                  />
                </FieldContent>
              </Field>
            </>
          )}
        </>
      )}
    </FieldGroup>
  );
}
