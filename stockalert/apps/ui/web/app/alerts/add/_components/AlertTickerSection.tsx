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
import {
  addAlertIsRatioAtom,
  addAlertTickerAtom,
  addAlertStockNameAtom,
  addAlertTicker1Atom,
  addAlertTicker2Atom,
  addAlertStockName1Atom,
  addAlertStockName2Atom,
  addAlertAdjustmentMethodAtom,
} from "@/lib/store/add-alert";
import { AssetAutocomplete } from "./AssetAutocomplete";

const ADJUSTMENT_METHODS = ["None", "split", "dividend"] as const;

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
  const adjustmentMethod = useAtomValue(addAlertAdjustmentMethodAtom);
  const setAdjustmentMethod = useSetAtom(addAlertAdjustmentMethodAtom);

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
          <Field>
            <FieldLegend>Adjustment method (futures/ratio)</FieldLegend>
            <FieldContent>
              <Select
                value={adjustmentMethod || "None"}
                onValueChange={setAdjustmentMethod}
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ADJUSTMENT_METHODS.map((m) => (
                    <SelectItem key={m} value={m}>
                      {m}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FieldContent>
          </Field>
        </>
      )}
    </FieldGroup>
  );
}
