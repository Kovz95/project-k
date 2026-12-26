#!/usr/bin/env python3
"""
Build the downloadable example workbooks offered by the Data Management guide
("How to format your Excel files", client/src/components/ExcelFormatGuide.tsx).

    client/public/examples/factset-market-data-example.xlsx
    client/public/examples/bloomberg-bql-market-data-example.xlsx
    client/public/examples/fundamentals-example.xlsx

Each follows the layout its parser reads (scripts/parse-workbook.py,
scripts/parse_bloomberg.py, scripts/parse_fundamentals.py). Every number is
made up (seeded, reproducible) and the companies are the fake tickers DEMOA /
DEMOB, so uploading an example can never overwrite a real company. openpyxl is
used (not the browser) because the fundamentals layout needs real Excel cell
indents.

Rebuild after a layout change, then re-run the parsers on the output:
    python scripts/build-example-workbooks.py
"""
import os
import random
from datetime import date, timedelta

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter

OUT = os.path.join(os.path.dirname(__file__), "..", "client", "public", "examples")
NOTE = "EXAMPLE DATA - every number is made up. Replace with your own data."
DATE_FMT = "yyyy-mm-dd"
NOTE_FONT = Font(italic=True, color="C00000")
HEAD_FILL = PatternFill("solid", fgColor="DDEBF7")

COMPANIES = [
    # ticker, name, start price, FFO FY1, dividend, classification (FactSet Tickerlist B..H), BICS L1..L4
    ("DEMOA", "Demo Apartment REIT (example)", 52.0, 3.10, 2.40,
     ("Finance", "Real Estate", "REITs", "Equity REITs", "Equity REITs", "Apartment REITs"),
     ("Real Estate", "REITs", "REIT", "Multi-Family Residential REIT")),
    ("DEMOB", "Demo Industrial REIT (example)", 118.0, 5.60, 3.80,
     ("Finance", "Real Estate", "REITs", "Equity REITs", "Equity REITs", "Industrial REITs"),
     ("Real Estate", "REITs", "REIT", "Industrial REIT")),
]

START, END = date(2025, 6, 2), date(2025, 11, 28)


def business_days(a, b):
    d, out = a, []
    while d <= b:
        if d.weekday() < 5:
            out.append(d)
        d += timedelta(days=1)
    return out


def series_for(ticker, price0, ffo1, dps, days):
    """Seeded random walk → dict of daily metric lists (one value per day)."""
    rng = random.Random(ticker)
    close, out = price0, {k: [] for k in (
        "close", "open", "high", "low", "volume", "eps1", "eps2", "ffo1", "ffo2", "affo1", "affo2", "sales1", "si", "buy", "hold", "sell")}
    f1, f2 = ffo1, ffo1 * 1.05
    for i, _ in enumerate(days):
        prev = close
        close = round(max(1.0, close * (1 + rng.gauss(0.0003, 0.013))), 2)
        op = round(prev * (1 + rng.gauss(0, 0.004)), 2)
        out["close"].append(close)
        out["open"].append(op)
        out["high"].append(round(max(close, op) * (1 + abs(rng.gauss(0, 0.006))), 2))
        out["low"].append(round(min(close, op) * (1 - abs(rng.gauss(0, 0.006))), 2))
        out["volume"].append(int(rng.uniform(0.8e6, 2.5e6)))
        if i % 20 == 0:  # estimates drift a little every ~month
            f1 = round(f1 * (1 + rng.gauss(0.001, 0.004)), 3)
            f2 = round(f2 * (1 + rng.gauss(0.001, 0.005)), 3)
        out["ffo1"].append(f1)
        out["ffo2"].append(f2)
        out["affo1"].append(round(f1 * 0.88, 3))
        out["affo2"].append(round(f2 * 0.88, 3))
        out["eps1"].append(round(f1 * 0.42, 3))
        out["eps2"].append(round(f2 * 0.42, 3))
        out["sales1"].append(round(f1 * 410, 1))  # $m
        out["si"].append(round(2.0 + 0.6 * ((i // 10) % 3), 2))
        out["buy"].append(12 + (i // 40) % 3)
        out["hold"].append(8 - (i // 40) % 3)
        out["sell"].append(1)
    return out


def autosize(ws, widths):
    for col, w in widths.items():
        ws.column_dimensions[col].width = w


# ── FactSet market data ─────────────────────────────────────────────────────

def build_factset(path):
    wb = Workbook()
    wb.remove(wb.active)
    days = business_days(START, END)
    for ticker, name, p0, ffo1, dps, _cls, _bics in COMPANIES:
        ws = wb.create_sheet(f"{ticker}_mktdata")
        s = series_for(ticker, p0, ffo1, dps, days)
        ws["A1"], ws["B1"] = "Ticker", f"{ticker}-US"
        ws["A2"], ws["B2"] = "Start date", START
        ws["A3"], ws["B3"] = "End date", END
        ws["B2"].number_format = ws["B3"].number_format = DATE_FMT
        ws["A5"] = NOTE
        ws["A5"].font = NOTE_FONT
        ws["A6"] = "Rows 1-7 are free for your FactSet inputs. Dates go across row 8 from column B; one metric per row below, name in column A."
        ws["A6"].font = Font(italic=True)
        ws["A8"] = "Date"
        ws["A8"].font = Font(bold=True)
        for j, d in enumerate(days):
            c = ws.cell(row=8, column=2 + j, value=d)
            c.number_format = DATE_FMT
            c.font = Font(bold=True)
        rows = [
            ("Stock Price Close", s["close"]),
            ("Stock Price Open", s["open"]),
            ("Stock Price High", s["high"]),
            ("Stock Price Low", s["low"]),
            ("EPS FY1", s["eps1"]),
            ("EPS FY2", s["eps2"]),
            ("FFO FY1", s["ffo1"]),
            ("FFO FY2", s["ffo2"]),
            ("AFFO FY1", s["affo1"]),
            ("AFFO FY2", s["affo2"]),
            ("Sales FY1", s["sales1"]),
            ("P/FFO FY2", [round(c / f, 2) for c, f in zip(s["close"], s["ffo2"])]),
            ("P/AFFO FY2", [round(c / f, 2) for c, f in zip(s["close"], s["affo2"])]),
            ("Dividend (Current Annualized)", [dps] * len(days)),
            ("Dividend Yield", [round(dps / c * 100, 2) for c in s["close"]]),
            ("Short Interest", s["si"]),
            ("Buy Ratings", s["buy"]),
            ("Hold Ratings", s["hold"]),
            ("Sell Ratings", s["sell"]),
        ]
        for i, (label, vals) in enumerate(rows):
            r = 9 + i
            ws.cell(row=r, column=1, value=label)
            for j, v in enumerate(vals):
                ws.cell(row=r, column=2 + j, value=v)
        ws.freeze_panes = "B9"
        autosize(ws, {"A": 32})
        for j in range(len(days)):
            ws.column_dimensions[get_column_letter(2 + j)].width = 11

    tl = wb.create_sheet("Tickerlist")
    tl.append(["Ticker", "Name", "Economy", "Sector", "Subsector", "Industry Group", "Industry", "Sub-industry"])
    for ticker, name, *_rest in COMPANIES:
        cls = _rest[3]
        tl.append([f"{ticker}-US", name, *cls])
    for c in tl[1]:
        c.font, c.fill = Font(bold=True), HEAD_FILL
    autosize(tl, {"A": 12, "B": 34, "C": 12, "D": 14, "E": 12, "F": 16, "G": 16, "H": 20})

    events = {
        "Earnings report dates": {"DEMOA": ["2025-02-04", "2025-04-29", "2025-07-29", "2025-10-28"],
                                  "DEMOB": ["2025-01-22", "2025-04-16", "2025-07-16", "2025-10-15"]},
        "Ex dividend dates": {"DEMOA": ["2025-03-14", "2025-06-13", "2025-09-12"],
                              "DEMOB": ["2025-03-17", "2025-06-16", "2025-09-15"]},
    }
    for sheet, by_t in events.items():
        ws = wb.create_sheet(sheet)
        ws.append(["Ticker", "Dates (one row per company, going right)"])
        for c in ws[1]:
            c.font, c.fill = Font(bold=True), HEAD_FILL
        for t, ds in by_t.items():
            ws.append([f"{t}-US", *[date.fromisoformat(d) for d in ds]])
            for c in ws[ws.max_row][1:]:
                c.number_format = DATE_FMT
        autosize(ws, {"A": 12, "B": 12, "C": 12, "D": 12, "E": 12})
    wb.save(path)


# ── Bloomberg BQL market data ───────────────────────────────────────────────

BQL_ITEMS = [
    ("#date", "px_last().date+0d", None),
    ("#close", "px_last().value", "close"),
    ("#open", "px_open().value", "open"),
    ("#high", "px_high().value", "high"),
    ("#low", "px_low().value", "low"),
    ("#volume", "px_volume().value", "volume"),
    ("#eps_fy1", "is_eps(fpt=a, fpo=1, ae=e).value", "eps1"),
    ("#eps_fy2", "is_eps(fpt=a, fpo=2, ae=e).value", "eps2"),
    ("#ffo_fy1_per_sh", "cf_ffo_per_sh(fpt=a, fpo=1, ae=e).value", "ffo1"),
    ("#ffo_fy2_per_sh", "cf_ffo_per_sh(fpt=a, fpo=2, ae=e).value", "ffo2"),
    ("#sales_fy1", "sales_rev_turn(fpt=a, fpo=1, ae=e).value/1m", "sales1"),
    ("#si_pct_float", "si_percent_equity_float().value", "si"),
    ("#buy_ratings", "tot_buy_rec().value", "buy"),
    ("#hold_ratings", "tot_hold_rec().value", "hold"),
    ("#sell_ratings", "tot_sell_rec().value", "sell"),
]


def bql_query_text():
    lets = "; ".join(f"{k}={expr}" for k, expr, _ in BQL_ITEMS)
    gets = ", ".join(k for k, _, _ in BQL_ITEMS)
    return f"let({lets};) get({gets})"


def build_bloomberg(path):
    wb = Workbook()
    wb.remove(wb.active)
    trading = business_days(START, END)
    cal = [START + timedelta(days=i) for i in range((END - START).days + 1)]
    for ticker, name, p0, ffo1, dps, _cls, bics in COMPANIES:
        ws = wb.create_sheet(ticker)
        s = series_for(ticker, p0, ffo1, dps, trading)
        ws["B1"] = bql_query_text()
        ws["B3"] = NOTE
        ws["B3"].font = NOTE_FONT
        ws["B4"] = ("In your workbook B14 holds the BQL.QUERY formula that runs the query in B1 for the security in C9 "
                    "(one row per calendar day, fill=prev). Here the values are pasted so the file opens without Bloomberg.")
        ws["B4"].font = Font(italic=True)
        ws["B9"], ws["C9"] = "Ticker", f"{ticker} US Equity"
        ws["B9"].font = Font(bold=True)
        for i, (label, val) in enumerate(zip(["BICS L1 Sector", "BICS L2 Industry Group", "BICS L3 Industry", "BICS L4 Sub-Industry"], bics)):
            ws.cell(row=9 + i, column=5, value=label).font = Font(bold=True)
            ws.cell(row=9 + i, column=6, value=val)
        for j, (k, _expr, _key) in enumerate(BQL_ITEMS):
            c = ws.cell(row=14, column=2 + j, value=k)
            c.font, c.fill = Font(bold=True), HEAD_FILL
        # One row per CALENDAR day, oldest first; weekends repeat Friday (fill=prev).
        idx_of = {d: i for i, d in enumerate(trading)}
        last = None
        for r, d in enumerate(cal):
            if d in idx_of:
                last = idx_of[d]
            if last is None:
                continue
            row = 15 + r
            c = ws.cell(row=row, column=2, value=d)
            c.number_format = DATE_FMT
            for j, (_k, _expr, key) in enumerate(BQL_ITEMS[1:], start=1):
                ws.cell(row=row, column=2 + j, value=s[key][last])
        ws.freeze_panes = "C15"
        autosize(ws, {"A": 3, "B": 12, "C": 18, "E": 22, "F": 28})

    events = {
        "Earnings dates": {"DEMOA": ["2025-02-04", "2025-04-29", "2025-07-29", "2025-10-28"],
                           "DEMOB": ["2025-01-22", "2025-04-16", "2025-07-16", "2025-10-15"]},
        "Ex Div date": {"DEMOA": ["2025-03-14", "2025-06-13", "2025-09-12"],
                        "DEMOB": ["2025-03-17", "2025-06-16", "2025-09-15"]},
    }
    for sheet, by_t in events.items():
        ws = wb.create_sheet(sheet)
        for j, (t, ds) in enumerate(by_t.items()):
            h = ws.cell(row=1, column=1 + j, value=f"{t} US Equity")
            h.font, h.fill = Font(bold=True), HEAD_FILL
            for i, d in enumerate(ds):
                c = ws.cell(row=2 + i, column=1 + j, value=date.fromisoformat(d))
                c.number_format = DATE_FMT
        autosize(ws, {"A": 18, "B": 18})
    wb.save(path)


# ── Fundamentals ────────────────────────────────────────────────────────────

def build_fundamentals(path):
    wb = Workbook()
    ws = wb.active
    ws.title = "DEMOA"
    quarters = ["1Q24", "2Q24", "3Q24", "4Q24", "1Q25", "2Q25", "3Q25"]
    years = ["FY24"]
    reported = [date(2024, 4, 30), date(2024, 7, 30), date(2024, 10, 29), date(2025, 2, 4),
                date(2025, 4, 29), date(2025, 7, 29), date(2025, 10, 28)]
    fy_reported = [date(2025, 2, 4)]
    ws.append(["Metric", "Units", "Source", *quarters, *years])
    ws.append(["Report date", None, None, *reported, *fy_reported])
    ws.append(["Fiscal year end", "Dec"])
    ws.append([])
    for c in ws[1]:
        c.font, c.fill = Font(bold=True), HEAD_FILL
    for c in ws[2][3:]:
        c.number_format = DATE_FMT

    rev = [410.2, 415.8, 421.3, 426.0, 431.9, 437.4, 444.1]
    rental = [round(v * 0.93, 1) for v in rev]
    noi = [round(v * 0.68, 1) for v in rev]
    ebitda = [round(v * 0.61, 1) for v in rev]
    ffo = [0.76, 0.78, 0.79, 0.80, 0.81, 0.82, 0.84]
    affo = [round(v * 0.88, 2) for v in ffo]
    dps = [0.60] * 7
    occ = [95.1, 95.3, 95.6, 95.4, 95.2, 95.5, 95.8]
    props = [312, 314, 318, 321, 322, 325, 329]
    ssnoi = [3.1, 3.4, 3.2, 2.9, 2.8, 3.0, 3.3]
    netdebt = [5210.0, 5185.0, 5240.0, 5302.0, 5288.0, 5310.0, 5355.0]
    shares = [108.4, 108.5, 108.9, 109.2, 109.3, 109.6, 110.1]

    def fy_sum(v):
        return round(sum(v[:4]), 2)

    lev = [round(nd / (e * 4), 2) for nd, e in zip(netdebt, ebitda)]
    plan = [
        ("cat", "Income Statement"),
        ("sub", "Revenue"),
        ("row", "Total revenue", "$m", "Company filings", rev, fy_sum(rev)),
        ("row", "Rental revenue", "$m", "Company filings", rental, fy_sum(rental)),
        ("sub", "Profitability"),
        ("row", "NOI", "$m", "Company filings", noi, fy_sum(noi)),
        ("row", "NOI margin", "%", "Company filings", [68.0] * 7, 68.0),
        ("row", "Adjusted EBITDA", "$m", "Company filings", ebitda, fy_sum(ebitda)),
        ("cat", "Per Share"),
        ("row", "FFO per share", "$", "Company filings", ffo, fy_sum(ffo)),
        ("row", "AFFO per share", "$", "Company filings", affo, fy_sum(affo)),
        ("row", "Dividend per share", "$", "Company filings", dps, fy_sum(dps)),
        ("cat", "Operating Metrics"),
        ("sub", "Portfolio"),
        ("row", "Occupancy", "%", "Company filings", occ, occ[3]),
        ("row", "Properties", "#", "Company filings", props, props[3]),
        ("row", "Same-store NOI growth", "%", "Company filings", ssnoi, 3.15),
        ("cat", "Balance Sheet"),
        ("row", "Net debt", "$m", "Company filings", netdebt, netdebt[3]),
        ("row", "Net debt / EBITDA", "x", "Company filings", lev, lev[3]),
        ("row", "Shares outstanding", "sh (m)", "Company filings", shares, shares[3]),
    ]
    for item in plan:
        if item[0] in ("cat", "sub"):
            ws.append([item[1]])
            c = ws.cell(row=ws.max_row, column=1)
            c.font = Font(bold=True)
            # Only the Excel indent marks the level: 0 = category, 1 = sub-category.
            c.alignment = Alignment(indent=1 if item[0] == "sub" else 0)
        else:
            _, name, unit, src, qs, fy = item
            ws.append([name, unit, src, *qs, fy])
    ws.freeze_panes = "D2"
    autosize(ws, {"A": 26, "B": 8, "C": 16})
    for j in range(len(quarters) + len(years)):
        ws.column_dimensions[get_column_letter(4 + j)].width = 11
    # Notes go on their own sheet: a text-only row on a company sheet would be
    # read as a category header. "Notes" is one of the names the parser skips.
    notes = wb.create_sheet("Notes")
    for i, line in enumerate([
        NOTE,
        "One sheet per company, named just the ticker (this one: DEMOA).",
        "Row 1: Metric | Units | Source, then period labels - all quarters oldest to newest, then fiscal years.",
        "Row 2: Report date (a real Excel date for every period). Row 3: Fiscal year end month in column B. Row 4 blank.",
        "Header rows have text in column A only. Category = no indent; sub-category = Excel's Increase Indent once.",
        "Units in column B: $m, $, %, bps, x, #, sh (m), sq ft, days / years / months. Missing values stay empty.",
        "Actuals only - no estimate columns (no labels ending in E).",
    ], start=1):
        c = notes.cell(row=i, column=1, value=line)
        if i == 1:
            c.font = NOTE_FONT
    notes.column_dimensions["A"].width = 110
    wb.save(path)


def main():
    os.makedirs(OUT, exist_ok=True)
    build_factset(os.path.join(OUT, "factset-market-data-example.xlsx"))
    build_bloomberg(os.path.join(OUT, "bloomberg-bql-market-data-example.xlsx"))
    build_fundamentals(os.path.join(OUT, "fundamentals-example.xlsx"))
    for f in sorted(os.listdir(OUT)):
        print(f, os.path.getsize(os.path.join(OUT, f)), "bytes")


if __name__ == "__main__":
    main()
