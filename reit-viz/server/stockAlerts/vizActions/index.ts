// Bridge modules written in viz rather than ported from the Next UI (see
// ../actions/index.ts for the ported ones). Same surface rules: only the
// exported functions are callable, through POST /api/sa/:module/:fn.
import * as alertScanActions from "./alert-scan-actions";
import * as alertSeriesActions from "./alert-series-actions";
import * as breadthActions from "./breadth-actions";
import * as conditionHistoryActions from "./condition-history-actions";
import * as directionActions from "./direction-actions";
import * as discordDeliveryActions from "./discord-delivery-actions";
import * as pushActions from "./push-actions";
import * as scanAlertActions from "./scan-alert-actions";
import * as signalActions from "./signal-actions";
import * as universeActions from "./universe-actions";
import * as valuationActions from "./valuation-actions";

export const VIZ_ACTION_MODULES = {
  "alert-scan-actions": alertScanActions,
  "alert-series-actions": alertSeriesActions,
  "breadth-actions": breadthActions,
  "condition-history-actions": conditionHistoryActions,
  "direction-actions": directionActions,
  "discord-delivery-actions": discordDeliveryActions,
  "push-actions": pushActions,
  "scan-alert-actions": scanAlertActions,
  "signal-actions": signalActions,
  "universe-actions": universeActions,
  "valuation-actions": valuationActions,
};
