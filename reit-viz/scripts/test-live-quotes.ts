// Previous close from a Yahoo spark or chart block. Run from reit-viz/:
// npx tsx --tsconfig tsconfig.json scripts/test-live-quotes.ts
import { quoteFromBlock } from "../server/liveQuotes";

let fails = 0;
const check = (name: string, got: unknown, want: unknown) => {
  const ok = got === want;
  if (!ok) fails++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name} ${got}${ok ? "" : ` (want ${want})`}`);
};
const at = (d: string, h = 16) => Date.parse(`${d}T${String(h).padStart(2, "0")}:00:00Z`) / 1000;
const block = (closes: (number | null)[], dates: string[], rmt: number, gmtoffset = 0, hour = 16) => ({
  meta: { regularMarketPrice: 1, regularMarketTime: rmt, gmtoffset },
  timestamp: dates.map((d) => at(d, hour)),
  indicators: { quote: [{ close: closes }] },
});
const days = ["2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05", "2026-11-06"];

// Real shapes from Yahoo, 2026-11-07. HSBC's array has no close for its last day.
check("today's close missing", quoteFromBlock("HSBA", block([1283.4, 1258, 1318.2, 1307.4, null], days, at("2026-11-06", 17))).previousClose, 1307.4);
check("today's close present", quoteFromBlock("AAPL", block([338.32, 331.9, 349.51, 344.17, 342.37], days, at("2026-11-06", 21))).previousClose, 344.17);
check("gap in the middle", quoteFromBlock("X", block([10, null, 12, 13, 14], days, at("2026-11-06"))).previousClose, 13);
// Tokyo: bars sit at 00:00 UTC; the close at 06:30 UTC is the same local day.
check("Asian session", quoteFromBlock("7203", block([3070, 3051, 3028, 3533, 3338], days, at("2026-11-06", 6), 32400, 0)).previousClose, 3533);
// No timestamps: the old rule still applies.
check("no timestamps", quoteFromBlock("Y", { meta: { regularMarketPrice: 1 }, indicators: { quote: [{ close: [1, 2, 3] }] } }).previousClose, 2);
check("meta fallback", quoteFromBlock("Z", { meta: { regularMarketPrice: 1, chartPreviousClose: 9 } }).previousClose, 9);
console.log(fails ? `\n${fails} FAILED` : "\nall passed");
process.exit(fails ? 1 : 0);
