// "Times: London (GMT)": which zone the section's times are shown in
// (docs/time-zone-plan.md §3). The desktop has a searchable list, in the
// sidebar's foot and on Scheduler Status; the phone app has the phone's own
// picker, on its More page.
import { useId, useState } from "react";
import { Check, Globe } from "lucide-react";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { AUTO_TIME_ZONE, deviceTimeZone, useTimeZone, useTimeZonePref } from "@/lib/timeZone";
import { cn } from "@/lib/utils";
import { formatClock, zoneCity, zoneName } from "@/stock-alerts/lib/time-format";
import { allZones, COMMON_ZONES, searchZones } from "./zones";

const NOTE = "Changes the times shown in Stock Alerts and on hourly charts, on all your devices. Jobs still run when each exchange closes.";

function ZoneList({ onPicked }: { onPicked: () => void }) {
  const [pref, setPref] = useTimeZonePref();
  const [query, setQuery] = useState("");
  const now = new Date();
  const device = deviceTimeZone();
  const zones = searchZones(query);
  const pick = (p: string) => {
    setPref(p);
    onPicked();
  };
  const check = (on: boolean) => <Check className={cn("h-3.5 w-3.5", on ? "opacity-100" : "opacity-0")} />;
  return (
    <Command shouldFilter={false} data-testid="time-zone-list">
      <CommandInput placeholder="Search a city…" value={query} onValueChange={setQuery} />
      <CommandList>
        {zones.length === 0 && <CommandEmpty>No time zone matches.</CommandEmpty>}
        {!query.trim() && (
          <CommandGroup>
            <CommandItem value={AUTO_TIME_ZONE} onSelect={() => pick(AUTO_TIME_ZONE)} data-testid="time-zone-auto">
              {check(pref === AUTO_TIME_ZONE)}
              <span className="flex-1">
                Automatic
                <span className="block text-xs text-muted-foreground">Follows each device: {zoneCity(device)} on this one</span>
              </span>
              <span className="text-xs tabular-nums text-muted-foreground">{formatClock(now, device)}</span>
            </CommandItem>
          </CommandGroup>
        )}
        {zones.length > 0 && (
          <CommandGroup heading={query.trim() ? undefined : "Always use"}>
            {zones.map((z) => (
              <CommandItem key={z} value={z} onSelect={() => pick(z)} data-testid={`time-zone-${z}`}>
                {check(pref === z)}
                <span className="flex-1 truncate" title={z}>
                  {zoneCity(z)}
                </span>
                <span className="text-xs tabular-nums text-muted-foreground">{formatClock(now, z)}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
      </CommandList>
      <p className="border-t border-border px-3 py-2 text-[11px] leading-snug text-muted-foreground">{NOTE}</p>
    </Command>
  );
}

export function TimeZonePicker({ variant }: { variant: "sidebar" | "link" }) {
  const tz = useTimeZone();
  const [pref] = useTimeZonePref();
  const [open, setOpen] = useState(false);
  const name = zoneName(tz);
  const title = `Times are shown in ${name}${pref === AUTO_TIME_ZONE ? ", this device's time zone" : ""}. Click to change.`;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        {variant === "sidebar" ? (
          <button
            type="button"
            title={title}
            className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-muted-foreground hover:bg-muted hover:text-foreground"
            data-testid="time-zone-sidebar"
            data-time-zone={tz}
          >
            <Globe className="h-3.5 w-3.5 flex-shrink-0" />
            <span className="min-w-0 flex-1 truncate">Times: {name}</span>
          </button>
        ) : (
          <button type="button" title={title} className="text-xs text-primary hover:underline" data-testid="time-zone-change" data-time-zone={tz}>
            Change
          </button>
        )}
      </PopoverTrigger>
      <PopoverContent side={variant === "sidebar" ? "right" : "bottom"} align={variant === "sidebar" ? "end" : "start"} className="w-72 p-0">
        <ZoneList onPicked={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  );
}

/** Under viz's 1H buttons (Charts, Pair Math): which zone the hourly chart's times are in. */
export function HourlyTimeZone() {
  const tz = useTimeZone();
  return (
    <div className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground" data-testid="chart-time-zone">
      <span className="min-w-0 truncate">Times: {zoneName(tz)}</span>
      <TimeZonePicker variant="link" />
    </div>
  );
}

/** The phone app's More page: a row that opens the phone's own list. */
export function PhoneTimeZoneRow() {
  const [pref, setPref] = useTimeZonePref();
  const tz = useTimeZone();
  const id = useId();
  const device = deviceTimeZone();
  const zones = allZones();
  const common: readonly string[] = COMMON_ZONES;
  const rest = zones.filter((z) => !common.includes(z)).sort((a, b) => zoneCity(a).localeCompare(zoneCity(b)));
  return (
    <div className="space-y-1.5 rounded-xl border border-border bg-card p-4" data-testid="phone-time-zone" data-time-zone={tz}>
      <label htmlFor={id} className="block text-sm font-medium">
        Time zone
      </label>
      {/* 16 px text: iOS zooms the page into a smaller field. */}
      <select
        id={id}
        value={pref === AUTO_TIME_ZONE || zones.includes(pref) ? pref : AUTO_TIME_ZONE}
        onChange={(e) => setPref(e.target.value)}
        className="h-11 w-full rounded-md border border-input bg-background px-3 text-base"
      >
        <option value={AUTO_TIME_ZONE}>Automatic: {zoneName(device)}</option>
        <optgroup label="Always use">
          {common.map((z) => (
            <option key={z} value={z}>
              {zoneCity(z)}
            </option>
          ))}
        </optgroup>
        <optgroup label="More">
          {rest.map((z) => (
            <option key={z} value={z}>
              {zoneCity(z)}
            </option>
          ))}
        </optgroup>
      </select>
      <p className="text-xs text-muted-foreground">{NOTE}</p>
    </div>
  );
}
