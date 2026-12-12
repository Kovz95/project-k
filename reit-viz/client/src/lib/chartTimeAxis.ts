// An hourly chart's time labels, in the chosen time zone and clock (docs/time-zone-plan.md,
// docs/clock-format-plan.md).
//
// Hourly bars keep their UTC times: panes, drawings, comparisons and indicators
// match bars by them. Only the labels change, so a new zone or clock redraws the axis
// and nothing else. Daily, weekly and monthly bars are dates and keep the
// chart library's own labels.
import { TickMarkType, type IChartApi, type Time } from "lightweight-charts";
import { formatHourlyBar, formatHourlyCrosshair, formatHourlyTick, type TimeView } from "@/lib/timeFormat";

const MARKS: Partial<Record<TickMarkType, "year" | "month" | "day">> = {
  [TickMarkType.Year]: "year",
  [TickMarkType.Month]: "month",
  [TickMarkType.DayOfMonth]: "day",
};

/** The library's own "10 Dec '26", for the dates of a chart that was hourly and no longer is. */
function dateLabel(t: Time, locale: string): string {
  const d = typeof t === "string" ? new Date(`${t.slice(0, 10)}T00:00:00Z`) : typeof t === "number" ? new Date(t * 1000) : new Date(Date.UTC(t.year, t.month - 1, t.day));
  const month = new Date(d.getUTCFullYear(), d.getUTCMonth(), 1).toLocaleString(locale, { month: "short" });
  return `${String(d.getUTCDate()).padStart(2, "0")} ${month} '${String(d.getUTCFullYear()).slice(2)}`;
}

/** Label this chart's hourly bars in `t`'s zone and clock. Bars that are dates keep the library's labels. */
export function applyHourlyTimeLabels(chart: IChartApi, t: TimeView): void {
  const locale = chart.options().localization.locale;
  chart.applyOptions({
    localization: { timeFormatter: (time: Time) => (typeof time === "number" ? formatHourlyCrosshair(time, t) : dateLabel(time, locale)) },
    timeScale: {
      tickMarkFormatter: (time: Time, mark: TickMarkType) => (typeof time === "number" ? formatHourlyTick(time, MARKS[mark] ?? "time", t) : null),
    },
  });
}

/** A bar time as text: an hourly bar (epoch seconds, as a number or its string) in `t`, a date as it is. */
export function barTimeText(time: string, t: TimeView): string {
  return /^\d{9,}$/.test(time) ? formatHourlyBar(Number(time), t) : time;
}
