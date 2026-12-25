// The Valuation category's offer (docs/valuation-alerts-and-lists-plan.md V3): Add Alert offers the series its one
// workbook name holds (a ratio's: the series both legs hold, V4), the Scanner every workbook name's, through a context
// the condition builder reads (it is used on other pages too, where there is no offer and the category says so).
// ValuationFields is the category's settings.
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { Field, FieldContent, FieldLabel } from "@/stock-alerts/components/ui/field";
import { Input } from "@/stock-alerts/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/stock-alerts/components/ui/select";
import type { ConditionParams } from "@/stock-alerts/app/alerts/add/_components/types";
import { getValuationKeys, getWorkbookValuations } from "./valuation-actions";
import {
  VALUATION_NOWHERE,
  VALUATION_PAIRS,
  VALUATION_RATIO_GROUP,
  VALUATION_YEARS,
  offerOnTimeframe,
  pairValuationOffer,
  pickValuationKey,
  valuationLookback,
  valuationNeedsValue,
  valuationReadsOwnHistory,
  type ValuationOffer,
} from "./valuation-forms";

const OfferContext = React.createContext<ValuationOffer | null>(null);

export function ValuationOfferProvider({ offer, children }: { offer: ValuationOffer; children: React.ReactNode }) {
  return <OfferContext.Provider value={offer}>{children}</OfferContext.Provider>;
}

/** A timeframe group's own timeframe (hourly has no valuation). */
export function ValuationTimeframe({ timeframe, children }: { timeframe: string; children: React.ReactNode }) {
  const offer = React.useContext(OfferContext);
  const value = React.useMemo(() => (offer ? offerOnTimeframe(offer, timeframe) : null), [offer, timeframe]);
  return <OfferContext.Provider value={value}>{children}</OfferContext.Provider>;
}

/** The offer here, or null where no page gives one. */
export const useValuationOffer = (): ValuationOffer | null => React.useContext(OfferContext);

const STALE_MS = 5 * 60_000;
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Add Alert's: the series one alert symbol's workbook name holds, or for a ratio (symbol = its first leg, `ticker2`
 *  its second) the series both legs hold (V4). A list of names has none, nor has a ratio group. */
export function useNameValuationOffer(symbol: string, o: { ratio: boolean; ticker2?: string; ratioGroup?: boolean; many: boolean; timeframe: string }): ValuationOffer {
  const s = symbol.trim().toUpperCase();
  const s2 = (o.ticker2 ?? "").trim().toUpperCase();
  const single = !o.ratio && !o.many;
  const pair = o.ratio && !o.ratioGroup;
  const q = useQuery({
    queryKey: ["stock-alerts", "valuation-keys", s],
    queryFn: () => getValuationKeys(s),
    enabled: !!s && (single || (pair && !!s2)),
    staleTime: STALE_MS,
  });
  const q2 = useQuery({
    queryKey: ["stock-alerts", "valuation-keys", s2],
    queryFn: () => getValuationKeys(s2),
    enabled: !!s && !!s2 && pair,
    staleTime: STALE_MS,
  });
  return React.useMemo((): ValuationOffer => {
    const tf = o.timeframe;
    if (o.ratio) {
      if (o.ratioGroup) return { keys: [], note: VALUATION_RATIO_GROUP, timeframe: tf };
      if (!s || !s2) return { keys: [], note: "pick both tickers of the ratio first: valuations are the workbook's names", timeframe: tf };
      if (q.isLoading || q2.isLoading) return { keys: [], loading: true, timeframe: tf };
      if (q.error || !q.data || q2.error || !q2.data) return { keys: [], note: `couldn't find the legs' valuation series: ${errText(q.error ?? q2.error)}`, timeframe: tf };
      return pairValuationOffer(q.data, q2.data, tf);
    }
    if (o.many) return { keys: [], note: "valuations are one workbook name's: pick a single ticker", timeframe: tf };
    if (!s) return { keys: [], note: "pick a ticker first: valuations are the workbook's names", timeframe: tf };
    if (q.isLoading) return { keys: [], loading: true, timeframe: tf };
    if (q.error || !q.data) return { keys: [], note: `couldn't find this name's valuation series: ${errText(q.error)}`, timeframe: tf };
    return offerOnTimeframe({ keys: q.data.keys, note: q.data.reason, timeframe: tf }, tf);
  }, [s, s2, o.ratio, o.ratioGroup, o.many, o.timeframe, q.isLoading, q.error, q.data, q2.isLoading, q2.error, q2.data]);
}

/** The Scanner's: every series any workbook name holds. A name without the one picked (in pairs mode, a pair whose
 *  legs don't both hold it, V4) is listed as one the scan couldn't check. */
export function useWorkbookValuationOffer(o: { pairs: boolean; timeframe: string }): ValuationOffer {
  const q = useQuery({
    queryKey: ["stock-alerts", "workbook-valuations"],
    queryFn: () => getWorkbookValuations(),
    staleTime: STALE_MS,
  });
  return React.useMemo((): ValuationOffer => {
    const tf = o.timeframe;
    if (q.isLoading) return { keys: [], loading: true, timeframe: tf };
    if (q.error || !q.data) return { keys: [], note: `couldn't find the workbook's valuation series: ${errText(q.error)}`, timeframe: tf };
    const d = q.data;
    const note = d.reason ?? (o.pairs ? `the workbook's ${d.names} names; ${VALUATION_PAIRS}` : `the workbook's ${d.names} names: one without the series picked is listed as not checked`);
    return offerOnTimeframe({ keys: d.keys, note, timeframe: tf }, tf);
  }, [o.pairs, o.timeframe, q.isLoading, q.error, q.data]);
}

const numberOr = (v: string): number | undefined => (v.trim() === "" || !Number.isFinite(Number(v)) ? undefined : Number(v));

/** The category's settings: the series, then what the form compares it with. */
export function ValuationFields({ type, params, setParams }: { type: string; params: ConditionParams; setParams: (p: ConditionParams) => void }) {
  const offer = useValuationOffer();
  const note = (text: string) => <p className="text-xs text-muted-foreground" data-testid="valuation-note">{text}</p>;
  if (!offer) return note(VALUATION_NOWHERE);
  if (offer.loading) return note("Finding which valuation series this name has…");
  const key = pickValuationKey(offer.keys, params.valKey);
  if (!key) return note(offer.note ?? VALUATION_NOWHERE);
  const set = (patch: Partial<ConditionParams>) => setParams({ ...params, ...patch });
  const num = (paramKey: keyof ConditionParams, label: string, fallback: number | undefined, extra: { step?: string; placeholder?: string } = {}) => (
    <Field>
      <FieldLabel>{label}</FieldLabel>
      <FieldContent>
        <Input
          type="number"
          step={extra.step ?? "any"}
          placeholder={extra.placeholder}
          value={(params[paramKey] as number | undefined) ?? fallback ?? ""}
          onChange={(e) => set({ [paramKey]: numberOr(e.target.value) } as Partial<ConditionParams>)}
        />
      </FieldContent>
    </Field>
  );
  const years = params.valYears ?? 3;
  return (
    <>
      {offer.note && note(offer.note)}
      <Field>
        <FieldLabel>Valuation series</FieldLabel>
        <FieldContent>
          <Select value={key.key} onValueChange={(v) => set({ valKey: v, valLabel: offer.keys.find((k) => k.key === v)?.label })}>
            <SelectTrigger className="w-full" data-testid="valuation-series">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {offer.keys.map((k) => (
                <SelectItem key={k.key} value={k.key}>
                  {k.label}
                  {k.names != null ? ` (${k.names} name${k.names === 1 ? "" : "s"})` : ""}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FieldContent>
      </Field>
      {valuationNeedsValue(type) && num("valValue", "Value", undefined, { placeholder: "e.g. 15" })}
      {(type === "val_above_avg" || type === "val_below_avg") && num("valAvgBars", "Its average over (bars)", 200, { step: "1" })}
      {valuationReadsOwnHistory(type) && (
        <Field>
          <FieldLabel>Its own history</FieldLabel>
          <FieldContent>
            <Select value={String(years)} onValueChange={(v) => set({ valYears: Number(v), valLookback: valuationLookback(Number(v), offer.timeframe) })}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {VALUATION_YEARS.map((y) => (
                  <SelectItem key={y} value={String(y)}>
                    {y} year{y === 1 ? "" : "s"} ({valuationLookback(y, offer.timeframe)} bars)
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FieldContent>
        </Field>
      )}
      {type === "val_z_above" && num("valZ", "Z-score above", 2)}
      {type === "val_z_below" && num("valZ", "Z-score below", -2)}
      {type === "val_pctile_above" && num("valPctile", "Percentile above (0–100)", 80)}
      {type === "val_pctile_below" && num("valPctile", "Percentile below (0–100)", 20)}
      {(type === "val_change_above" || type === "val_change_below") && (
        <>
          {num("valChangeBars", "Over (bars)", 20, { step: "1" })}
          {num("valChangePct", type === "val_change_above" ? "% change above" : "% change below", type === "val_change_above" ? 10 : -10)}
        </>
      )}
    </>
  );
}
