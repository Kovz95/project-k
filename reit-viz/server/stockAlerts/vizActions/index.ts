// Bridge modules written in viz rather than ported from the Next UI (see
// ../actions/index.ts for the ported ones). Same surface rules: only the
// exported functions are callable, through POST /api/sa/:module/:fn.
import * as breadthActions from "./breadth-actions";
import * as discordDeliveryActions from "./discord-delivery-actions";
import * as pushActions from "./push-actions";
import * as phoneDiagActions from "./phone-diag-actions"; // TEMPORARY (2026-12-08)

export const VIZ_ACTION_MODULES = {
  "breadth-actions": breadthActions,
  "discord-delivery-actions": discordDeliveryActions,
  "push-actions": pushActions,
  "phone-diag-actions": phoneDiagActions,
};
