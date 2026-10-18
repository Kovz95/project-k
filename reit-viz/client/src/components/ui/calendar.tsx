import * as React from "react"
import { ChevronLeft, ChevronRight, ChevronDown } from "lucide-react"
import { DayPicker, useNavigation, type CaptionProps } from "react-day-picker"

import { cn } from "@/lib/utils"
import { buttonVariants } from "@/components/ui/button"

export type CalendarProps = React.ComponentProps<typeof DayPicker>

// Drill-up picker: click the "Month YYYY" caption to switch to a month grid,
// click the year there to switch to a 12-year grid; picking drills back down.
type View = "days" | "months" | "years"

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
]
const YEAR_PAGE = 12

const ViewContext = React.createContext<(v: View) => void>(() => {})

const navBtn = cn(
  buttonVariants({ variant: "outline" }),
  "h-7 w-7 bg-transparent p-0 opacity-50 hover:opacity-100 disabled:opacity-20"
)
const captionBtn =
  "inline-flex items-center gap-1 rounded-md px-2 h-7 text-sm font-medium hover:bg-accent hover:text-accent-foreground"

function DaysCaption({ displayMonth }: CaptionProps) {
  const setView = React.useContext(ViewContext)
  const { goToMonth, nextMonth, previousMonth } = useNavigation()
  return (
    <div className="flex justify-between pt-1 items-center">
      <button
        type="button"
        className={navBtn}
        disabled={!previousMonth}
        onClick={() => previousMonth && goToMonth(previousMonth)}
        aria-label="Previous month"
      >
        <ChevronLeft className="h-4 w-4" />
      </button>
      <button
        type="button"
        className={captionBtn}
        onClick={() => setView("months")}
        title="Pick month / year"
        data-testid="calendar-caption"
      >
        {MONTH_NAMES[displayMonth.getMonth()]} {displayMonth.getFullYear()}
        <ChevronDown className="h-3.5 w-3.5 opacity-60" />
      </button>
      <button
        type="button"
        className={navBtn}
        disabled={!nextMonth}
        onClick={() => nextMonth && goToMonth(nextMonth)}
        aria-label="Next month"
      >
        <ChevronRight className="h-4 w-4" />
      </button>
    </div>
  )
}

function GridHeader({
  label,
  onLabel,
  onPrev,
  onNext,
  prevDisabled,
  nextDisabled,
  testId,
}: {
  label: string
  onLabel?: () => void
  onPrev: () => void
  onNext: () => void
  prevDisabled: boolean
  nextDisabled: boolean
  testId: string
}) {
  return (
    <div className="flex justify-between pt-1 items-center">
      <button type="button" className={navBtn} disabled={prevDisabled} onClick={onPrev} aria-label="Previous">
        <ChevronLeft className="h-4 w-4" />
      </button>
      {onLabel ? (
        <button type="button" className={captionBtn} onClick={onLabel} data-testid={testId}>
          {label}
          <ChevronDown className="h-3.5 w-3.5 opacity-60" />
        </button>
      ) : (
        <span className="text-sm font-medium px-2" data-testid={testId}>{label}</span>
      )}
      <button type="button" className={navBtn} disabled={nextDisabled} onClick={onNext} aria-label="Next">
        <ChevronRight className="h-4 w-4" />
      </button>
    </div>
  )
}

function cellCls(active: boolean, current: boolean) {
  return cn(
    buttonVariants({ variant: "ghost" }),
    "h-12 w-full p-0 font-normal text-sm disabled:opacity-30",
    current && !active && "bg-accent text-accent-foreground",
    active && "bg-primary text-primary-foreground hover:bg-primary hover:text-primary-foreground"
  )
}

function Calendar({
  className,
  classNames,
  showOutsideDays = true,
  month: monthProp,
  defaultMonth,
  onMonthChange,
  ...props
}: CalendarProps) {
  const [view, setView] = React.useState<View>("days")
  const [month, setMonthState] = React.useState<Date>(() => {
    const m = monthProp ?? defaultMonth ?? new Date()
    return new Date(m.getFullYear(), m.getMonth(), 1)
  })
  const shown = monthProp ?? month
  const setMonth = (d: Date) => {
    setMonthState(d)
    onMonthChange?.(d)
  }
  const from = props.fromDate ?? (props.fromYear != null ? new Date(props.fromYear, 0, 1) : undefined)
  const to = props.toDate ?? (props.toYear != null ? new Date(props.toYear, 11, 31) : undefined)
  const fromKey = from ? from.getFullYear() * 12 + from.getMonth() : -Infinity
  const toKey = to ? to.getFullYear() * 12 + to.getMonth() : Infinity
  const monthOk = (y: number, m: number) => y * 12 + m >= fromKey && y * 12 + m <= toKey
  const yearOk = (y: number) => (!from || y >= from.getFullYear()) && (!to || y <= to.getFullYear())

  const sel = props.mode === "single" && props.selected instanceof Date ? props.selected : undefined
  const today = new Date()
  const year = shown.getFullYear()

  if (view === "months") {
    return (
      <div className={cn("p-3 w-[266px] space-y-4", className)} data-testid="calendar-months">
        <GridHeader
          label={String(year)}
          onLabel={() => setView("years")}
          onPrev={() => setMonth(new Date(year - 1, shown.getMonth(), 1))}
          onNext={() => setMonth(new Date(year + 1, shown.getMonth(), 1))}
          prevDisabled={!yearOk(year - 1)}
          nextDisabled={!yearOk(year + 1)}
          testId="calendar-year-caption"
        />
        <div className="grid grid-cols-3 gap-1">
          {MONTHS.map((label, m) => (
            <button
              key={label}
              type="button"
              disabled={!monthOk(year, m)}
              className={cellCls(
                !!sel && sel.getFullYear() === year && sel.getMonth() === m,
                today.getFullYear() === year && today.getMonth() === m
              )}
              onClick={() => {
                setMonth(new Date(year, m, 1))
                setView("days")
              }}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
    )
  }

  if (view === "years") {
    const start = year - (((year % YEAR_PAGE) + YEAR_PAGE) % YEAR_PAGE)
    const years = Array.from({ length: YEAR_PAGE }, (_, i) => start + i)
    return (
      <div className={cn("p-3 w-[266px] space-y-4", className)} data-testid="calendar-years">
        <GridHeader
          label={`${start} – ${start + YEAR_PAGE - 1}`}
          onPrev={() => setMonth(new Date(year - YEAR_PAGE, shown.getMonth(), 1))}
          onNext={() => setMonth(new Date(year + YEAR_PAGE, shown.getMonth(), 1))}
          prevDisabled={!yearOk(start - 1)}
          nextDisabled={!yearOk(start + YEAR_PAGE)}
          testId="calendar-decade-caption"
        />
        <div className="grid grid-cols-3 gap-1">
          {years.map((y) => (
            <button
              key={y}
              type="button"
              disabled={!yearOk(y)}
              className={cellCls(!!sel && sel.getFullYear() === y, today.getFullYear() === y)}
              onClick={() => {
                setMonth(new Date(y, shown.getMonth(), 1))
                setView("months")
              }}
            >
              {y}
            </button>
          ))}
        </div>
      </div>
    )
  }

  return (
    <ViewContext.Provider value={setView}>
      <DayPicker
        showOutsideDays={showOutsideDays}
        className={cn("p-3", className)}
        month={shown}
        onMonthChange={setMonth}
        classNames={{
          months: "flex flex-col sm:flex-row space-y-4 sm:space-x-4 sm:space-y-0",
          month: "space-y-4",
          caption: "flex justify-center pt-1 relative items-center",
          caption_label: "text-sm font-medium",
          nav: "space-x-1 flex items-center",
          nav_button: navBtn,
          nav_button_previous: "absolute left-1",
          nav_button_next: "absolute right-1",
          table: "w-full border-collapse space-y-1",
          head_row: "flex",
          head_cell:
            "text-muted-foreground rounded-md w-9 font-normal text-[0.8rem]",
          row: "flex w-full mt-2",
          cell: "h-9 w-9 text-center text-sm p-0 relative [&:has([aria-selected].day-range-end)]:rounded-r-md [&:has([aria-selected].day-outside)]:bg-accent/50 [&:has([aria-selected])]:bg-accent first:[&:has([aria-selected])]:rounded-l-md last:[&:has([aria-selected])]:rounded-r-md focus-within:relative focus-within:z-20",
          day: cn(
            buttonVariants({ variant: "ghost" }),
            "h-9 w-9 p-0 font-normal aria-selected:opacity-100"
          ),
          day_range_end: "day-range-end",
          day_selected:
            "bg-primary text-primary-foreground hover:bg-primary hover:text-primary-foreground focus:bg-primary focus:text-primary-foreground",
          day_today: "bg-accent text-accent-foreground",
          day_outside:
            "day-outside text-muted-foreground aria-selected:bg-accent/50 aria-selected:text-muted-foreground",
          day_disabled: "text-muted-foreground opacity-50",
          day_range_middle:
            "aria-selected:bg-accent aria-selected:text-accent-foreground",
          day_hidden: "invisible",
          ...classNames,
        }}
        components={{ Caption: DaysCaption }}
        {...props}
      />
    </ViewContext.Provider>
  )
}
Calendar.displayName = "Calendar"

export { Calendar }
