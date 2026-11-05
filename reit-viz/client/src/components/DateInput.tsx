// Date entry with an explicit calendar picker. Wraps the native date input
// (typing still works) and adds a calendar-icon button that opens the themed
// react-day-picker popover — the native indicator is easy to miss on the dark
// UI, so every date field gets an obvious click target.
//
// Value protocol matches the native input: "" (unset) or "YYYY-MM-DD".

import { useLayoutEffect, useRef, useState } from "react";
import { CalendarDays } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import { Hinted } from "@/components/Hinted";
import "@/lib/hints/sharedWidgets";

interface DateInputProps {
  value: string;
  onChange: (value: string) => void;
  /** Classes for the native input (size it like the control it replaces). */
  className?: string;
  /** Classes for the calendar button; keep its height in sync with the input. */
  buttonClassName?: string;
  /** Classes for the wrapping flex row (e.g. "flex-1" to stretch in a flex parent). */
  wrapperClassName?: string;
  min?: string;
  max?: string;
  disabled?: boolean;
  "data-testid"?: string;
}

function toDate(v: string): Date | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return undefined;
  const d = new Date(`${v}T00:00:00`);
  return isNaN(d.getTime()) ? undefined : d;
}

function toStr(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export default function DateInput({
  value,
  onChange,
  className = "h-6 text-[11px] w-[130px]",
  buttonClassName = "h-6 w-6",
  wrapperClassName = "",
  min,
  max,
  disabled,
  "data-testid": testId,
}: DateInputProps) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const fromInput = useRef(false);
  // Pages that explain what the date MEANS wrap the whole widget in their own
  // <Hinted span>; nesting a second tooltip inside it would open both. Keep the
  // generic widget hints only when no ancestor already carries a hint.
  const [outerHinted, setOuterHinted] = useState(false);
  useLayoutEffect(() => {
    setOuterHinted(!!wrapRef.current?.parentElement?.closest("[data-hint-id]"));
  }, []);
  const selected = toDate(value);
  const minDate = min ? toDate(min) : undefined;
  const maxDate = max ? toDate(max) : undefined;
  const disabledDays = minDate || maxDate
    ? [
        ...(minDate ? [{ before: minDate }] : []),
        ...(maxDate ? [{ after: maxDate }] : []),
      ]
    : undefined;
  const input = (
    <Input
      type="date"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      // Clicking the box opens the calendar too; focus stays in the input so
      // typing still works (the calendar follows the typed value).
      onClick={() => {
        if (disabled) return;
        fromInput.current = true;
        setOpen(true);
      }}
      className={`${className} [&::-webkit-calendar-picker-indicator]:hidden`}
      min={min}
      max={max}
      disabled={disabled}
      data-testid={testId}
    />
  );
  const calendarTrigger = (
    <PopoverTrigger asChild>
      <Button
        variant="outline"
        size="sm"
        className={`${buttonClassName} p-0 flex-shrink-0`}
        disabled={disabled}
        data-testid={testId ? `${testId}-calendar` : undefined}
      >
        <CalendarDays className="w-3.5 h-3.5" />
      </Button>
    </PopoverTrigger>
  );
  return (
    <div ref={wrapRef} className={`flex items-center gap-0.5 ${wrapperClassName}`}>
      {outerHinted ? input : <Hinted id="shared-datepicker-input">{input}</Hinted>}
      <Popover open={open} onOpenChange={setOpen}>
        {outerHinted ? calendarTrigger : <Hinted id="shared-datepicker-calendar">{calendarTrigger}</Hinted>}
        <PopoverContent
          className="w-auto p-0"
          align="end"
          onOpenAutoFocus={(e) => {
            if (fromInput.current) e.preventDefault();
            fromInput.current = false;
          }}
          onInteractOutside={(e) => {
            if (wrapRef.current?.contains(e.target as Node)) e.preventDefault();
          }}
        >
          <Calendar
            key={value}
            mode="single"
            selected={selected}
            defaultMonth={selected ?? maxDate}
            fromDate={minDate}
            toDate={maxDate}
            disabled={disabledDays}
            onSelect={(d) => {
              if (d) {
                onChange(toStr(d));
                setOpen(false);
              }
            }}
          />
        </PopoverContent>
      </Popover>
    </div>
  );
}
