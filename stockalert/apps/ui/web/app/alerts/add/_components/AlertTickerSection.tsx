"use client";

import { useAtomValue, useSetAtom } from "jotai";
import {
  Field,
  FieldGroup,
  FieldLabel,
  FieldContent,
  FieldLegend,
} from "@/components/ui/field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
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
} from "@/lib/store/add-alert";
import { AssetAutocomplete } from "./AssetAutocomplete";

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

  const groupList = parseGroupTickers(groupTickers);
  const pairCount = (groupList.length * (groupList.length - 1)) / 2;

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
              <FieldLabel>Assets in the group *</FieldLabel>
              <FieldContent>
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
