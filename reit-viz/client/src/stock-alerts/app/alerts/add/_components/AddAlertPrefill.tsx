// Ported from stockalert/apps/ui/web/app/alerts/add/_components/AddAlertPrefill.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
// Pre-fills Add Alert from its URL, for links from other pages (viz's Charts
// and screeners, reit-viz/client/src/stock-alerts/viz/create-alert.tsx):
//   ?ticker=AAPL                 the asset (?ticker=A&ticker2=B: a ratio)
//   ?timeframe=1d                1h | 1d | 1wk | 1mo
//   ?conditions=[{category,type,params},…]   condition entries (JSON)
//   ?once=1                      Alert once per setup (trigger_on_change)
//   ?from=…                      where the link came from, shown in a toast
// The ticker is looked up in the symbol list (exact symbol, case aside). One
// it doesn't hold is left out and named in the toast: the server would refuse
// an alert on it. The params are cleared once read, so a reload starts from
// the form as it is. Nothing is saved until "Add alert" is pressed.

import { useEffect, useRef } from "react";
import { useStore } from "jotai";
import { usePathname, useRouter, useSearchParams } from "@/stock-alerts/lib/nav";
import { toast } from "sonner";
import { useFullStockMetadata } from "@/stock-alerts/lib/hooks/useStockDatabase";
import {
  addAlertBulkModeAtom,
  addAlertConditionsAtom,
  addAlertEnableMixedTimeframeAtom,
  addAlertIsRatioAtom,
  addAlertRatioGroupModeAtom,
  addAlertStockName1Atom,
  addAlertStockName2Atom,
  addAlertStockNameAtom,
  addAlertTicker1Atom,
  addAlertTicker2Atom,
  addAlertTickerAtom,
  addAlertTimeframeAtom,
  addAlertTriggerOnChangeAtom,
} from "@/stock-alerts/lib/store/add-alert";
import { TIMEFRAMES } from "@/stock-alerts/app/alerts/add/_components/constants";
import type { ConditionEntry } from "@/stock-alerts/app/alerts/add/_components/types";

const newId = () => `cond_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;

/** Condition entries from ?conditions=, or null when there are none or they don't parse. */
function parseConditions(raw: string | null): ConditionEntry[] | null {
  if (!raw) return null;
  try {
    const list: unknown = JSON.parse(raw);
    if (!Array.isArray(list)) return null;
    const out = list
      .filter(
        (c): c is Omit<ConditionEntry, "id"> =>
          !!c && typeof c === "object" && typeof c.category === "string" && typeof c.type === "string" && !!c.params && typeof c.params === "object",
      )
      .map((c) => ({ id: newId(), category: c.category, type: c.type, params: c.params }) as ConditionEntry);
    return out.length ? out : null;
  } catch {
    return null;
  }
}

export function AddAlertPrefill() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const store = useStore();
  const { data: symbols, isError } = useFullStockMetadata();
  const done = useRef(false);

  const ticker = params.get("ticker")?.trim().toUpperCase() ?? "";
  useEffect(() => {
    if (done.current || !ticker) return;
    if (!symbols && !isError) return; // wait for the symbol list
    done.current = true;

    const ticker2 = params.get("ticker2")?.trim().toUpperCase() ?? "";
    const find = (t: string) => symbols?.find((s) => s.symbol.toUpperCase() === t);
    const a = find(ticker);
    const b = ticker2 ? find(ticker2) : undefined;
    const missing = [ticker, ticker2].filter((t, i) => t && !(i === 0 ? a : b));

    store.set(addAlertBulkModeAtom, false);
    store.set(addAlertRatioGroupModeAtom, false);
    if (ticker2) {
      store.set(addAlertIsRatioAtom, true);
      store.set(addAlertTicker1Atom, a ? a.symbol : "");
      store.set(addAlertStockName1Atom, a ? a.name : "");
      store.set(addAlertTicker2Atom, b ? b.symbol : "");
      store.set(addAlertStockName2Atom, b ? b.name : "");
    } else {
      store.set(addAlertIsRatioAtom, false);
      store.set(addAlertTickerAtom, a ? a.symbol : "");
      store.set(addAlertStockNameAtom, a ? a.name : "");
    }

    const timeframe = params.get("timeframe");
    if (timeframe && TIMEFRAMES.some((t) => t.value === timeframe)) store.set(addAlertTimeframeAtom, timeframe);
    const conditions = parseConditions(params.get("conditions"));
    if (conditions) {
      store.set(addAlertEnableMixedTimeframeAtom, false);
      store.set(addAlertConditionsAtom, conditions);
    }
    if (params.get("once") === "1") store.set(addAlertTriggerOnChangeAtom, true);

    const from = params.get("from");
    if (missing.length) {
      toast.error(`${missing.join(" and ")} ${missing.length > 1 ? "aren't" : "isn't"} in the alert database`, {
        description: "Pick the asset in the search box.",
      });
    } else if (from) {
      toast.success(`Pre-filled from ${from}`, { description: "Check it, then press Add alert." });
    }
    router.replace(pathname);
  }, [ticker, symbols, isError, params, store, router, pathname]);

  return null;
}
