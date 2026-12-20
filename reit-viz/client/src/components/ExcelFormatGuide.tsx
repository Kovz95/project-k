// "How to format your Excel files" — a first-time-user guide opened from Data
// Management. One tab per parser, each rule taken from the parser itself:
//   FactSet market data   scripts/parse-workbook.py   (<TICKER>_mktdata, Tickerlist, event sheets)
//   Bloomberg market data scripts/parse_bloomberg.py  (BQL ticker sheets, column-per-ticker events)
//   Fundamentals          scripts/parse_fundamentals.py / docs/fundamentals-workbook-spec.md
// Keep this in step with those files when a layout rule changes.
import { useState, type ReactNode } from "react";
import { BookOpen, CheckCircle2, AlertTriangle, Download } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";

// ── Small building blocks ────────────────────────────────────────────────────

type Tone = "key" | "head" | "muted" | undefined;
interface MockRow { n: number | string; cells: (string | { v: string; tone?: Tone })[]; tone?: Tone; note?: string }

/** A miniature spreadsheet: column letters, row numbers, highlighted key rows
 *  and a margin note per row. Purely illustrative (theme tokens only). */
function MockSheet({ title, cols, rows, testId }: { title: string; cols: string[]; rows: MockRow[]; testId?: string }) {
  const toneCls = (t: Tone) =>
    t === "key" ? "bg-primary/15 text-foreground font-medium"
      : t === "head" ? "bg-muted font-semibold text-foreground"
      : t === "muted" ? "text-muted-foreground italic"
      : "";
  return (
    <div className="space-y-1" data-testid={testId}>
      <div className="text-[11px] font-medium text-muted-foreground">{title}</div>
      <div className="overflow-x-auto rounded border border-border">
        <table className="text-[11px] font-mono border-collapse">
          <thead>
            <tr className="bg-muted/60 text-muted-foreground">
              <th className="w-8 px-1.5 py-0.5 border-r border-border" />
              {cols.map((c) => <th key={c} className="px-2 py-0.5 border-r border-border font-normal text-center min-w-[64px]">{c}</th>)}
              <th className="px-2 py-0.5 text-left font-normal" />
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} className="border-t border-border">
                <td className="px-1.5 py-0.5 text-right text-muted-foreground bg-muted/40 border-r border-border">{r.n}</td>
                {cols.map((_, ci) => {
                  const cell = r.cells[ci];
                  const v = typeof cell === "string" ? cell : cell?.v ?? "";
                  const tone = typeof cell === "object" && cell?.tone ? cell.tone : r.tone;
                  // whitespace-pre: leading spaces stand in for an Excel indent (sub-category rows).
                  return <td key={ci} className={`px-2 py-0.5 border-r border-border whitespace-pre ${toneCls(tone)}`}>{v}</td>;
                })}
                <td className="px-2 py-0.5 text-[10px] text-primary whitespace-nowrap font-sans">{r.note ? `← ${r.note}` : ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-1.5">
      <h3 className="text-sm font-semibold">{title}</h3>
      <div className="text-xs leading-relaxed space-y-1.5">{children}</div>
    </section>
  );
}

function Checklist({ items }: { items: ReactNode[] }) {
  return (
    <ul className="space-y-1">
      {items.map((it, i) => (
        <li key={i} className="flex gap-1.5"><CheckCircle2 className="w-3.5 h-3.5 mt-px flex-shrink-0 text-emerald-700 dark:text-emerald-400" /><span>{it}</span></li>
      ))}
    </ul>
  );
}

function Pitfalls({ items }: { items: ReactNode[] }) {
  return (
    <div className="rounded-md border border-amber-500/30 bg-amber-500/10 p-2.5 space-y-1">
      <div className="text-xs font-semibold text-amber-700 dark:text-amber-300 flex items-center gap-1"><AlertTriangle className="w-3.5 h-3.5" /> Common mistakes</div>
      <ul className="list-disc pl-4 space-y-0.5 text-xs">{items.map((it, i) => <li key={i}>{it}</li>)}</ul>
    </div>
  );
}

const C = ({ children }: { children: ReactNode }) => <code className="bg-muted px-1 rounded text-[11px]">{children}</code>;

// Example workbooks: client/public/examples/, built by scripts/build-example-workbooks.py
// (made-up companies DEMOA / DEMOB; each file is checked against its parser).
const EXAMPLES = {
  factset: {
    file: "factset-market-data-example.xlsx",
    label: "FactSet market data example",
    what: "2 company sheets (DEMOA_mktdata, DEMOB_mktdata), Tickerlist, Earnings report dates, Ex dividend dates",
    after: "To try an upload, use Merge into FactSet mode, then remove DEMOA / DEMOB with Delete a ticker.",
  },
  bloomberg: {
    file: "bloomberg-bql-market-data-example.xlsx",
    label: "Bloomberg (BQL) market data example",
    what: "2 company sheets with the query text, Ticker and BICS cells and the #date block (values pasted), Earnings dates, Ex Div date",
    after: "To try an upload, use Merge into Bloomberg mode, then remove DEMOA / DEMOB with Delete a ticker.",
  },
  fundamentals: {
    file: "fundamentals-example.xlsx",
    label: "Fundamentals example",
    what: "1 company sheet (DEMOA) with categories, indented sub-categories, report dates and units, plus a Notes sheet",
    after: "Use it as a template rather than uploading it: fundamentals can only be removed all at once.",
  },
} as const;

function ExampleDownload({ kind, compact }: { kind: keyof typeof EXAMPLES; compact?: boolean }) {
  const ex = EXAMPLES[kind];
  return (
    <div className={`rounded-md border border-border bg-muted/30 p-2.5 flex items-start gap-3 ${compact ? "" : "sm:items-center"}`} data-testid={`guide-example-${kind}`}>
      <a
        href={`examples/${ex.file}`}
        download={ex.file}
        className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md border border-border bg-background text-xs font-medium hover:bg-accent whitespace-nowrap flex-shrink-0"
        data-testid={`guide-download-${kind}`}
      >
        <Download className="w-3.5 h-3.5" /> {compact ? ex.label : "Download example workbook"}
      </a>
      <div className="text-[11px] leading-snug min-w-0">
        <div>{ex.what}. Every number is made up.</div>
        <div className="text-muted-foreground">{ex.after}</div>
      </div>
    </div>
  );
}

// ── Tabs ─────────────────────────────────────────────────────────────────────

function StartHere() {
  return (
    <div className="space-y-4">
      <Section title="Two kinds of workbook">
        <div className="grid sm:grid-cols-2 gap-2">
          <div className="rounded-md border border-border p-2.5 space-y-1">
            <div className="font-semibold">Market data</div>
            <p className="text-muted-foreground">Daily prices plus consensus estimates, multiples, ratings and short interest — one sheet per company. Comes from <strong>FactSet</strong> or <strong>Bloomberg</strong>, and goes into that data mode.</p>
            <p>Upload in <strong>Market Data</strong> (top of Data Management).</p>
          </div>
          <div className="rounded-md border border-border p-2.5 space-y-1">
            <div className="font-semibold">Fundamentals</div>
            <p className="text-muted-foreground">Reported quarterly and annual actuals — revenue, NOI, FFO per share, occupancy, debt — one sheet per company. Shared by both data modes.</p>
            <p>Upload in <strong>Fundamentals</strong> (lower in Data Management).</p>
          </div>
        </div>
      </Section>

      <Section title="Pick the data mode before uploading market data">
        <p>
          The app keeps a FactSet dataset and a Bloomberg dataset side by side and never mixes them. Under <strong>Upload into</strong>, choose
          the mode that matches your workbook. A FactSet workbook (it has <C>TICKER_mktdata</C> sheets) only goes into FactSet; a Bloomberg
          workbook only into Bloomberg. Upload into the wrong one and it is refused before anything changes.
        </p>
      </Section>

      <Section title="Three ways to upload market data">
        <ul className="list-disc pl-4 space-y-1">
          <li><strong>Merge Workbook</strong> — adds the workbook's companies to what is already loaded. For a company that is already there, a single-file merge first shows a preview where you choose, per ticker, to keep the existing data or overwrite it. Everything else is untouched.</li>
          <li><strong>Replace All</strong> — wipes this mode's market data and loads only this workbook.</li>
          <li><strong>Update Dates</strong> — for keeping data current: the workbook's dates overwrite the same dates already stored, older history is kept. A short workbook (the last few weeks) is enough.</li>
        </ul>
        <p className="text-muted-foreground">Files: <C>.xlsx</C>, <C>.xlsm</C> or <C>.xlsb</C>. To remove one company later, use <strong>Delete a ticker</strong> in Data Management.</p>
      </Section>

      <Section title="Example workbooks">
        <p>Download one to see a finished layout, or start from it and replace the made-up numbers with your own.</p>
        <div className="space-y-1.5">
          <ExampleDownload kind="factset" compact />
          <ExampleDownload kind="bloomberg" compact />
          <ExampleDownload kind="fundamentals" compact />
        </div>
      </Section>

      <Section title="The steps">
        <ol className="list-decimal pl-4 space-y-1">
          <li>Build the workbook following the tab for your source (FactSet, Bloomberg or Fundamentals) — or start from its example.</li>
          <li>Open Data Management, choose the data mode (market data only) and the upload type.</li>
          <li>Upload. Large workbooks parse in the background; you can close the panel and keep working.</li>
          <li>Run the checks in <strong>After uploading</strong>.</li>
        </ol>
      </Section>
    </div>
  );
}

function FactSetTab() {
  return (
    <div className="space-y-4">
      <ExampleDownload kind="factset" />
      <Section title="Sheets in the workbook">
        <ul className="list-disc pl-4 space-y-0.5">
          <li><strong>One sheet per company</strong>, named <C>TICKER_mktdata</C> — e.g. <C>WELL_mktdata</C>. A <C>-US</C> before it is fine (<C>WELL-US_mktdata</C> → WELL).</li>
          <li><strong>Tickerlist</strong> (or <C>Ticker list</C>) — company names and classification. Optional, but without it the classification is blank and names are looked up online.</li>
          <li><strong>Earnings report dates</strong> and <strong>Ex dividend dates</strong> — optional; they drive the earnings and ex-dividend markers and studies.</li>
        </ul>
      </Section>

      <Section title="A company sheet (TICKER_mktdata)">
        <p>Dates run <strong>across row 8</strong>, starting in column B. Every row below holds one metric: its name in column A, its values in the same columns as their dates.</p>
        <MockSheet
          title="WELL_mktdata"
          testId="guide-factset-sheet"
          cols={["A", "B", "C", "D", "E", "…"]}
          rows={[
            { n: 1, cells: ["Ticker", "WELL-US"], tone: "muted", note: "rows 1–7: your FactSet inputs — not read as data" },
            { n: 2, cells: ["Start date", "2010-01-04"], tone: "muted" },
            { n: 3, cells: ["End date", "2026-11-30"], tone: "muted" },
            { n: "4–7", cells: [""], tone: "muted" },
            { n: 8, cells: ["Date", "2010-01-04", "2010-01-05", "2010-01-06", "2010-01-07", "…"], tone: "key", note: "the date row: column B onward, stops at the first non-date" },
            { n: 9, cells: ["Stock Price Close", "44.10", "44.38", "43.95", "44.02", "…"], note: "metric name in A, one value per date" },
            { n: 10, cells: ["Stock Price Open", "43.90", "44.12", "44.40", "43.97", "…"] },
            { n: 11, cells: ["Stock Price High", "44.25", "44.51", "44.45", "44.20", "…"] },
            { n: 12, cells: ["Stock Price Low", "43.71", "44.02", "43.80", "43.85", "…"] },
            { n: 13, cells: ["FFO FY1", "2.75", "2.75", "2.76", "2.76", "…"] },
            { n: 14, cells: ["P/FFO FY2", "15.2", "15.3", "15.1", "15.1", "…"] },
            { n: "…", cells: ["(any other labelled row)", "…"], tone: "muted", note: "kept under its own name" },
          ]}
        />
        <p className="font-medium pt-1">How metric names are recognised</p>
        <p>
          The app finds its core metrics by the <strong>words in column A</strong>, in order, ignoring case and punctuation — extra words are
          fine. So <C>Stock Price Close (USD)</C> is the price, and <C>FFO FY1</C> never matches an <C>AFFO FY1</C> row. Any other labelled row is
          kept under its own label, so new FactSet items appear automatically.
        </p>
        <div className="grid sm:grid-cols-2 gap-x-4 gap-y-0.5 text-[11px]">
          {[
            ["Stock Price Close / Open / High / Low", "close, open, high, low — needed for price charts"],
            ["EPS / FFO / AFFO / Sales / EBITDA + FY0, FY1, FY2, LTM", "estimates, e.g. \"FFO FY1\""],
            ["P/E, P/FFO, P/AFFO, P/S, EV/EBITDA + LTM or FY2", "multiples, e.g. \"P/FFO FY2\""],
            ["FFO / AFFO Yield + LTM or FY2, Dividend Yield", "yields"],
            ["Dividend (Current Annualized)", "Dividend"],
            ["EPS growth FY1 (etc.)", "growth: \"FY1 EPS Growth\""],
            ["52 Week High / Low, % off 52 week high / low", "range"],
            ["1 Year / 6 Month / 3 Month / 1 Month Price Change", "price changes"],
            ["Short Interest, Buy / Hold / Sell Ratings, Bull, Bear", "positioning and ratings"],
            ["Enterprise Value", "Enterprise Value"],
          ].map(([l, r]) => (
            <div key={l} className="flex gap-1.5"><span className="font-mono">{l}</span><span className="text-muted-foreground">→ {r}</span></div>
          ))}
        </div>
      </Section>

      <Section title="Tickerlist sheet">
        <MockSheet
          title="Tickerlist"
          testId="guide-factset-tickerlist"
          cols={["A", "B", "C", "D", "E", "F", "G", "H"]}
          rows={[
            { n: 1, cells: ["Ticker", "Name", "Economy", "Sector", "Subsector", "Industry Group", "Industry", "Sub-industry"], tone: "head", note: "header row (skipped)" },
            { n: 2, cells: ["WELL-US", "Welltower Inc.", "Finance", "Real Estate", "REITs", "Equity REITs", "Equity REITs", "Health Care REITs"] },
            { n: 3, cells: ["PLD-US", "Prologis, Inc.", "Finance", "Real Estate", "REITs", "Equity REITs", "Equity REITs", "Industrial REITs"] },
          ]}
        />
        <p className="text-muted-foreground">The columns are read by position, A to H. <C>-US</C> is removed from the ticker. A blank name is looked up online, then falls back to the ticker.</p>
      </Section>

      <Section title="Event sheets">
        <MockSheet
          title="Earnings report dates  (same layout for Ex dividend dates)"
          testId="guide-factset-events"
          cols={["A", "B", "C", "D", "…"]}
          rows={[
            { n: 1, cells: ["Ticker", "Dates"], tone: "head", note: "header row (skipped)" },
            { n: 2, cells: ["WELL-US", "2026-10-27", "2026-07-28", "2026-04-28", "…"], note: "one row per company, dates going right" },
            { n: 3, cells: ["PLD-US", "2026-10-15", "2026-07-16", "…"] },
          ]}
        />
        <p className="text-muted-foreground">A company's list ends after 10 non-date cells in a row, so stray data far to the right is ignored. Dates from 1990 up to three years ahead count.</p>
      </Section>

      <Pitfalls items={[
        <>Dates not on <strong>row 8</strong>, or a blank cell inside the date row — everything after the gap is cut off.</>,
        <>A sheet name without <C>_mktdata</C> — it isn't read as a company.</>,
        <>Uploading into Bloomberg mode — refused; switch <strong>Upload into</strong> to FactSet.</>,
        <>Renaming a core row (e.g. <C>Px Close</C>) so the words no longer match — it is stored under that label, and price charts can't find "close".</>,
      ]} />
    </div>
  );
}

function BloombergTab() {
  return (
    <div className="space-y-4">
      <ExampleDownload kind="bloomberg" />
      <Section title="Sheets in the workbook">
        <ul className="list-disc pl-4 space-y-0.5">
          <li><strong>One sheet per company</strong>, holding a BQL query's output. The sheet name doesn't matter — the ticker is read from the sheet.</li>
          <li><strong>Earnings dates</strong> and <strong>Ex Div date</strong> sheets — optional; any sheet whose name contains "earning" or "ex div".</li>
        </ul>
      </Section>

      <Section title="A company sheet">
        <MockSheet
          title="WELL  (sheet name is free)"
          testId="guide-bbg-sheet"
          cols={["A", "B", "C", "D", "E", "F"]}
          rows={[
            { n: 1, cells: ["", "let(#date=px_last().date+0d; #close=px_last().value; …) get(…)"], tone: "muted", note: "the BQL query text (keep it here)" },
            { n: "2–8", cells: [""], tone: "muted" },
            { n: 9, cells: ["", { v: "Ticker", tone: "key" }, { v: "WELL US Equity", tone: "key" }, "", "BICS L1 Sector", "Real Estate"], note: "\"Ticker\" + the Bloomberg security next to it" },
            { n: 10, cells: ["", "", "", "", "BICS L2 Industry Group", "REITs"], note: "optional classification, label then value" },
            { n: 11, cells: ["", "", "", "", "BICS L3 Industry", "REIT"] },
            { n: 12, cells: ["", "", "", "", "BICS L4 Sub-Industry", "Health Care REIT"] },
            { n: 13, cells: [""], tone: "muted" },
            { n: 14, cells: ["", "#date", "#close", "#open", "#eps_fy1", "#ffo_fy1_per_sh"], tone: "key", note: "header row: #date, then BQL item names (BQL.QUERY sits here)" },
            { n: 15, cells: ["", "2010-01-04", "44.10", "43.90", "1.12", "2.75"], note: "one row per day, oldest first" },
            { n: 16, cells: ["", "2010-01-05", "44.38", "44.12", "1.12", "2.75"] },
            { n: "…", cells: ["", "…"], tone: "muted" },
          ]}
        />
        <ul className="list-disc pl-4 space-y-1">
          <li>The <strong>Ticker</strong> cell and the <strong>#date</strong> header can be anywhere in the first 60 rows. The security becomes the app ticker: <C>WELL US Equity</C> → WELL, <C>VNA GY Equity</C> → VNA-GY, <C>BRK/A US Equity</C> → BRK-A.</li>
          <li>Item names are the <C>#names</C> from the query's <C>let()</C>. About 160 are known (<C>#close</C>, <C>#eps_fy1</C>, <C>#ffo_fy1_per_sh</C>, <C>#ev</C>, <C>#si_pct_float</C>…) and stored under the same names as FactSet; any other item is kept under a readable name.</li>
          <li><C>#close</C> is required — days without a close are skipped. Weekends and holiday rows that BQL's <C>fill=prev</C> repeated are dropped automatically.</li>
          <li>Keep the query text in B1: it tells the app which dollar items the query already divided by 1m. The repo has a ready query: <C>docs/bloomberg-bql-query-computed-ratios.txt</C>.</li>
          <li>52-week high/low, price changes and growth rates don't need their own items — the app rebuilds them from the daily series.</li>
          <li>The sheets carry no company name: names are looked up online after the upload, falling back to the ticker.</li>
        </ul>
      </Section>

      <Section title="Event sheets">
        <MockSheet
          title="Earnings dates  (same layout for Ex Div date)"
          testId="guide-bbg-events"
          cols={["A", "B", "C"]}
          rows={[
            { n: 1, cells: ["WELL US Equity", "PLD US Equity", "O US Equity"], tone: "head", note: "one column per company" },
            { n: 2, cells: ["2026-10-27", "2026-10-15", "2026-11-03"], note: "dates going down" },
            { n: 3, cells: ["2026-07-28", "2026-07-16", "2026-08-05"] },
          ]}
        />
      </Section>

      <Pitfalls items={[
        <>One failing BQL item (<C>#N/A Unable to retrieve data…</C>) fails that company's whole sheet, so it's skipped. A Replace All upload keeps that company's existing data rather than dropping it.</>,
        <>Rows newest-first — the repeated-holiday-row check compares each day with the one before, so keep the date column oldest first.</>,
        <>Uploading into FactSet mode — refused; switch <strong>Upload into</strong> to Bloomberg.</>,
        <>Deleting the query text from B1 — dollar totals may then be scaled by guesswork.</>,
      ]} />
      <p className="text-[11px] text-muted-foreground">Also accepted: the older <C>TICKER_bbg</C> template (one BDH block per metric, label on row 6, formula on row 8) built by <C>scripts/build-bloomberg-template.py</C>.</p>
    </div>
  );
}

function FundamentalsTab() {
  return (
    <div className="space-y-4">
      <ExampleDownload kind="fundamentals" />
      <Section title="Sheets and columns">
        <ul className="list-disc pl-4 space-y-0.5">
          <li><strong>One sheet per company</strong>, named just the ticker (<C>WELL</C> or <C>WELL-US</C>). Extra sheets named <C>Cover</C>, <C>Notes</C>, <C>Index</C> or <C>Summary</C> are skipped.</li>
          <li>Column <strong>A</strong> = metric name (and category headers), <strong>B</strong> = units, <strong>C</strong> = source (free text: <C>10-K</C>, <C>Company filings</C>…). Periods start in <strong>D</strong>.</li>
          <li>Each company keeps its own rows — names, order and categories don't have to match other companies.</li>
          <li>Save as <C>.xlsx</C> or <C>.xlsm</C>: <C>.xlsb</C> doesn't keep the cell indents that mark sub-categories.</li>
        </ul>
      </Section>

      <Section title="A company sheet">
        <MockSheet
          title="WELL"
          testId="guide-fund-sheet"
          cols={["A", "B", "C", "D", "E", "…", "L", "M"]}
          rows={[
            { n: 1, cells: ["Metric", "Units", "Source", "1Q23", "2Q23", "…", "FY23", "FY24"], tone: "key", note: "periods: all quarters oldest→newest, then fiscal years" },
            { n: 2, cells: ["Report date", "", "", "2023-05-08", "2023-08-07", "…", "2024-02-21", "2025-02-21"], tone: "key", note: "real Excel dates, every period" },
            { n: 3, cells: ["Fiscal year end", "Dec"], tone: "key", note: "month the fiscal year ends" },
            { n: 4, cells: [""], tone: "muted", note: "leave blank" },
            { n: 5, cells: ["Income Statement"], tone: "head", note: "category: text in A only, NO indent" },
            { n: 6, cells: ["   Revenue"], tone: "head", note: "sub-category: Excel indent 1 (Increase Indent once)" },
            { n: 7, cells: ["Total revenue", "$m", "Company filings", "412.1", "418.7", "…"] },
            { n: 8, cells: ["NOI margin", "%", "Company filings", "68.2", "68.4", "…"] },
            { n: 9, cells: ["Balance Sheet"], tone: "head", note: "next category" },
            { n: 10, cells: ["Net debt / EBITDA", "x", "FactSet", "5.0", "5.1", "…"] },
          ]}
        />
      </Section>

      <Section title="Periods">
        <ul className="list-disc pl-4 space-y-0.5">
          <li>Labels <C>1Q23</C>…<C>4Q23</C> for quarters and <C>FY23</C> for years — <strong>fiscal</strong> periods (for a June year-end, 1Q24 is the first quarter of fiscal 2024).</li>
          <li>All quarterly columns first, then all fiscal-year columns. Never an annual column after each year's quarters.</li>
          <li>Actuals only — no estimate columns and no labels ending in <C>E</C> (<C>FY25E</C>).</li>
        </ul>
      </Section>

      <Section title="Categories">
        <p>A header row has text in column A and nothing else. <strong>Only the Excel indent</strong> sets its level: indent 0 = category, indent 1 (Home → Alignment → Increase Indent) = sub-category. Leading spaces, bold or colour don't count. Two levels only; metric rows are not indented. Metric names must be unique within a sheet.</p>
      </Section>

      <Section title="Units (column B) and values">
        <div className="grid sm:grid-cols-2 gap-x-4 gap-y-0.5 text-[11px]">
          {[
            ["$m", "dollar totals in millions (revenue, NOI, debt) — preferred"],
            ["$", "per-share / per-unit dollars (FFO per share, DPS)"],
            ["%", "percentages, margins, growth, occupancy, yields"],
            ["bps", "basis points"],
            ["x", "multiples and ratios (net debt / EBITDA)"],
            ["#", "counts (properties, tenants)"],
            ["sh (m)", "share counts in millions"],
            ["sq ft", "square feet (say 000 or m in the name)"],
            ["days / years / months", "durations"],
          ].map(([u, d]) => (
            <div key={u} className="flex gap-1.5"><span className="font-mono w-24 flex-shrink-0">{u}</span><span className="text-muted-foreground">{d}</span></div>
          ))}
        </div>
        <Checklist items={[
          <>Every metric row has a unit in column B.</>,
          <>Percents as points (<C>68.2</C>) or as fractions in %-formatted cells (<C>0.682</C> shown as 68.2%) — consistent within a row.</>,
          <>Plain numbers: no currency symbols or text separators. Negatives as <C>-12.5</C> or <C>(12.5)</C>.</>,
          <>Missing period → leave the cell <strong>empty</strong> (not NA, -, or 0).</>,
        ]} />
      </Section>

      <Pitfalls items={[
        <>Marking sub-categories with spaces or bold instead of the Excel indent — they become categories.</>,
        <>Annual columns mixed in between quarters, or estimate columns like <C>FY25E</C>.</>,
        <>A missing <strong>Report date</strong> row — the values can't be placed on the right dates.</>,
      ]} />
      <p className="text-[11px] text-muted-foreground">
        To fix a company already uploaded, download its sheet in this exact layout from the Data Explorer (the <C>.xlsx</C> button next to the
        fundamentals table), edit it, and re-upload with <strong>Merge</strong>. Full rules: <C>docs/fundamentals-workbook-spec.md</C>.
      </p>
    </div>
  );
}

function AfterUploadTab() {
  return (
    <div className="space-y-4">
      <Section title="Check the upload">
        <Checklist items={[
          <><strong>Current Data</strong> shows the ticker count and latest date you expect.</>,
          <><strong>Uploaded market-data workbooks</strong> lists each company with its dates and metrics — a company with very few metrics usually means its row labels didn't match.</>,
          <><strong>Series Health</strong> flags companies or series that stopped updating.</>,
          <>Prices are extended past the workbook's last date from the alert price database. If a company stays stuck at the workbook date, check its ticker symbol.</>,
          <>Fundamentals: <strong>Uploaded fundamentals workbooks</strong> and <strong>Coverage of the universe</strong> show which companies are complete.</>,
        ]} />
      </Section>
      <Section title="Fixing mistakes">
        <ul className="list-disc pl-4 space-y-1">
          <li><strong>Delete a ticker</strong> removes one company's market data (a backup is kept; restore it from the same panel).</li>
          <li>To only hide a company from screens and lists, use the trash icon on the <strong>Universe</strong> page — its data stays.</li>
          <li><strong>Ticker renames</strong> carries a symbol change (EQR → VMRK) through saved presets, baskets and charts.</li>
          <li>Re-upload a corrected workbook with <strong>Merge</strong> to overwrite just those companies.</li>
        </ul>
      </Section>
    </div>
  );
}

const TABS = [
  { id: "start", label: "Start here", el: <StartHere /> },
  { id: "factset", label: "FactSet market data", el: <FactSetTab /> },
  { id: "bloomberg", label: "Bloomberg market data", el: <BloombergTab /> },
  { id: "fundamentals", label: "Fundamentals", el: <FundamentalsTab /> },
  { id: "after", label: "After uploading", el: <AfterUploadTab /> },
] as const;

export default function ExcelFormatGuide({ trigger }: { trigger?: ReactNode }) {
  const [tab, setTab] = useState<string>("start");
  return (
    <Dialog>
      <DialogTrigger asChild>
        {trigger ?? (
          <Button variant="outline" size="sm" className="h-7 text-xs gap-1.5" data-testid="excel-guide-btn">
            <BookOpen className="w-3.5 h-3.5" /> How to format your Excel files
          </Button>
        )}
      </DialogTrigger>
      <DialogContent className="max-w-5xl w-[calc(100vw-2rem)] h-[88vh] flex flex-col overflow-hidden" data-testid="excel-guide">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><BookOpen className="w-4 h-4" /> How to format your Excel files</DialogTitle>
          <p className="text-xs text-muted-foreground">What each upload expects, cell by cell. The app reads these layouts automatically — match them and the upload just works.</p>
        </DialogHeader>
        <Tabs value={tab} onValueChange={setTab} className="flex-1 min-h-0 flex flex-col">
          <TabsList className="self-start flex-wrap h-auto">
            {TABS.map((t) => <TabsTrigger key={t.id} value={t.id} className="text-xs" data-testid={`excel-guide-tab-${t.id}`}>{t.label}</TabsTrigger>)}
          </TabsList>
          {TABS.map((t) => (
            <TabsContent key={t.id} value={t.id} className="flex-1 min-h-0 overflow-y-auto pr-1 mt-3" data-testid={`excel-guide-panel-${t.id}`}>
              {t.el}
            </TabsContent>
          ))}
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
