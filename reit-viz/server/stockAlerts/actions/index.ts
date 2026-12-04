// The action modules callable through POST /api/sa/:module/:fn (routes.ts).
import * as alertActions from "./alert-actions";
import * as alertHistoryActions from "./alert-history-actions";
import * as auditActions from "./audit-actions";
import * as dashboardActions from "./dashboard-actions";
import * as discordCustomActions from "./discord-custom-actions";
import * as discordHourlyActions from "./discord-hourly-actions";
import * as discordTickerActions from "./discord-ticker-actions";
import * as inboxActions from "./inbox-actions";
import * as mtfSetupActions from "./mtf-setup-actions";
import * as portfolioActions from "./portfolio-actions";
import * as priceDatabaseActions from "./price-database-actions";
import * as scannerActions from "./scanner-actions";
import * as scannerPresetActions from "./scanner-preset-actions";
import * as scannerTemplateActions from "./scanner-template-actions";
import * as schedulerActions from "./scheduler-actions";
import * as signalPerformanceActions from "./signal-performance-actions";
import * as stockDatabaseActions from "./stock-database-actions";

export const ACTION_MODULES = {
  "alert-actions": alertActions,
  "alert-history-actions": alertHistoryActions,
  "audit-actions": auditActions,
  "dashboard-actions": dashboardActions,
  "discord-custom-actions": discordCustomActions,
  "discord-hourly-actions": discordHourlyActions,
  "discord-ticker-actions": discordTickerActions,
  "inbox-actions": inboxActions,
  "mtf-setup-actions": mtfSetupActions,
  "portfolio-actions": portfolioActions,
  "price-database-actions": priceDatabaseActions,
  "scanner-actions": scannerActions,
  "scanner-preset-actions": scannerPresetActions,
  "scanner-template-actions": scannerTemplateActions,
  "scheduler-actions": schedulerActions,
  "signal-performance-actions": signalPerformanceActions,
  "stock-database-actions": stockDatabaseActions,
} as const;
