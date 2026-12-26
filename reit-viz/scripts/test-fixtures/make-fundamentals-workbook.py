"""Synthetic fundamentals workbook for scripts/parse_fundamentals.py
(docs/fundamentals-parser-plan.md, Phase 1). Two companies:

  AAA-US  December fiscal year, FYE cell present, "Report date" row
  BBB     June fiscal year, NO FYE cell — inferred from the report-date row;
          fiscal 1Q24 must resolve to the quarter ending 2023-09-30

Layout: A metric / B units / C source / D… 8 quarters (1Q23…4Q24), FY23, FY24,
then a stray "FY25E" column (must be skipped with a warning). The AAA sheet
also carries the optional "Concept" column (D1 = "Concept", periods from E)
tagging a few rows with cross-company concept ids; BBB has no such column. Header rows are
category (indent 0) / sub-category (indent 1). Exercises: $m, $bn, %, % stored
as points vs fractions (Excel "%" format), x, #, sh (m), blank unit inferred
from the name, a missing quarter, a duplicate metric name under two
sub-categories, parentheses negatives, a "Cover" sheet.

usage: make-fundamentals-workbook.py <out.xlsx>
"""
import datetime as dt
import sys

import openpyxl
from openpyxl.styles import Alignment, Font

QUARTERS = ["1Q23", "2Q23", "3Q23", "4Q23", "1Q24", "2Q24", "3Q24", "4Q24"]
YEARS = ["FY23", "FY24"]
HEADERS = QUARTERS + YEARS + ["FY25E"]


def month_end(y, m):
    import calendar
    return dt.date(y, m, calendar.monthrange(y, m)[1])


def period_ends(fye):
    ends = []
    for q in QUARTERS:
        fq, fy = int(q[0]), 2000 + int(q[2:])
        m = fye - 3 * (4 - fq)
        y = fy
        if m <= 0:
            m, y = m + 12, fy - 1
        ends.append(month_end(y, m))
    for fy in YEARS:
        ends.append(month_end(2000 + int(fy[2:]), fye))
    return ends


def report_dates(fye):
    return [e + dt.timedelta(days=38 if i < len(QUARTERS) else 52) for i, e in enumerate(period_ends(fye))]


CONCEPTS = {  # AAA only: the optional Concept column
    "Total revenue": "revenue", "NOI margin": "noi_margin", "Net debt": "net_debt",
    "Net debt / EBITDA": "net_debt_ebitda", "Shares outstanding": "shares_outstanding",
    "Same-store NOI growth": "ss_noi_growth", "Rental revenue": "nonsense_tag",
}


def write_sheet(wb, name, fye, fye_cell, base, concepts=None):
    ws = wb.create_sheet(name)
    first = 5 if concepts else 4  # data column (1-based): E with a Concept column, else D
    ws.cell(1, 1, "Metric"); ws.cell(1, 2, "Units"); ws.cell(1, 3, "Source")
    if concepts:
        ws.cell(1, 4, "Concept")
    for i, h in enumerate(HEADERS):
        ws.cell(1, first + i, h)
    if fye_cell:
        ws.cell(3, 1, "Fiscal year end"); ws.cell(3, 2, fye_cell)
    ws.cell(2, 1, "Report date")
    for i, d in enumerate(report_dates(fye)):
        ws.cell(2, first + i, d)
    ws.cell(2, first + len(HEADERS) - 1, None)  # no report date for the E column

    r = [5]

    def header(label, indent):
        c = ws.cell(r[0], 1, label)
        c.alignment = Alignment(indent=indent)
        c.font = Font(bold=indent == 0)
        r[0] += 1

    def metric(label, unit, source, values, pct_format=False, est=None):
        ws.cell(r[0], 1, label); ws.cell(r[0], 2, unit); ws.cell(r[0], 3, source)
        if concepts and label in concepts:
            ws.cell(r[0], 4, concepts[label])
        for i, v in enumerate(values):
            c = ws.cell(r[0], first + i, v)
            if pct_format and v is not None:
                c.number_format = "0.0%"
        if est is not None:
            ws.cell(r[0], first + len(HEADERS) - 1, est)
        r[0] += 1

    q = list(range(8))
    rev_q = [round(base * (1 + 0.03 * i), 1) for i in q]
    rev_fy = [round(sum(rev_q[0:4]), 1), round(sum(rev_q[4:8]), 1)]

    header("INCOME STATEMENT", 0)
    header("Revenue", 1)
    metric("Total revenue", "$m", "Company filings", rev_q + rev_fy, est=rev_fy[1] * 1.05)
    metric("Rental revenue", "$m", "Company filings", [round(v * 0.9, 1) for v in rev_q] + [round(v * 0.9, 1) for v in rev_fy])
    metric("Other", "$m", "Company filings", [round(v * 0.1, 1) for v in rev_q] + [round(v * 0.1, 1) for v in rev_fy])
    header("Margins", 1)
    # percent in POINTS (no % number format): 68.2 → stored 0.682
    metric("NOI margin", "%", "Company filings", [68.2 + 0.1 * i for i in q] + [68.4, 68.8])
    # percent as FRACTIONS with Excel % format: stays 0.95
    metric("Occupancy", "%", "Company filings", [0.95 + 0.002 * i for i in q] + [0.953, 0.961], pct_format=True)
    metric("Other", "%", "Company filings", [1.0 + 0.1 * i for i in q] + [1.2, 1.6])  # duplicate name
    # Flow rows for the TTM operator and the reported × market ratios (Phase B):
    # per-share FFO / dividends ($) and an EBITDA total ($m); FY = sum of the quarters.
    ffo_q = [round(1.50 + 0.02 * i, 2) for i in q]
    metric("Core FFO per share", "$", "Company filings", ffo_q + [round(sum(ffo_q[0:4]), 2), round(sum(ffo_q[4:8]), 2)])
    dps_q = [round(0.80 + 0.01 * i, 2) for i in q]
    metric("Dividends declared per share", "$", "Company filings", dps_q + [round(sum(dps_q[0:4]), 2), round(sum(dps_q[4:8]), 2)])
    ebitda_q = [round(base * 0.6 * (1 + 0.03 * i), 1) for i in q]
    metric("Adjusted EBITDA", "$m", "Company filings", ebitda_q + [round(sum(ebitda_q[0:4]), 1), round(sum(ebitda_q[4:8]), 1)])
    header("BALANCE SHEET", 0)
    nd = [round(base * 4 + 10 * i, 1) for i in q] + [round(base * 4 + 30, 1), round(base * 4 + 70, 1)]
    nd[2] = None  # missing quarter 3Q23
    metric("Net debt", "$m", "FactSet", nd)
    metric("Total assets", "$bn", "FactSet", [round(base / 100 + 0.1 * i, 2) for i in q] + [round(base / 100 + 0.3, 2), round(base / 100 + 0.7, 2)])
    metric("Net debt / EBITDA", "x", "FactSet", [5.0 + 0.1 * i for i in q] + [5.15, 5.55])
    metric("Properties", "#", "Company filings", [100 + i for i in q] + [103, 107])
    metric("Shares outstanding", "sh (m)", "FactSet", [400 + 2 * i for i in q] + [406, 414])
    metric("Net income", "$m", "FactSet", ["(12.5)", "(10.0)", "5.0", "7.5", "9.0", "11.0", "13.0", "15.0", "(10.0)", "48.0"])
    header("Operating", 1)
    # a metric row with units but no values: must NOT become a header
    metric("Pending metric", "$m", "Company filings", [None] * 10)
    metric("Same-store NOI growth", "", "Company filings", [0.03 + 0.001 * i for i in q] + [0.032, 0.036], pct_format=True)
    metric("Leverage", "bps", "Company filings", [150 + 5 * i for i in q] + [160, 180])
    # Guidance as issued with each quarter's results (Phase D guidance walk): the Q4 column carries NEXT year's
    # guidance. FY23 (first three prints only) 6.00-6.20 → 6.05-6.25 → flat; FY24 initial (4Q23) 6.30-6.50, raised at 1Q24
    # and 3Q24; FY25 initial (4Q24) 6.70-6.90. FY actual Core FFO/share = 6.12 (FY23) / 6.44 (FY24).
    header("GUIDANCE", 0)
    g_low = [6.00, 6.05, 6.05, 6.30, 6.35, 6.35, 6.40, 6.70]
    metric("Core FFO per share guidance, low", "$", "Company filings", g_low + [None, None])
    metric("Core FFO per share guidance, high", "$", "Company filings", [round(v + 0.20, 2) for v in g_low] + [None, None])
    return ws


def main(out):
    wb = openpyxl.Workbook()
    cover = wb.active
    cover.title = "Cover"
    cover.cell(1, 1, "Fundamentals test workbook")
    write_sheet(wb, "AAA-US", 12, "Dec", 400.0, concepts=CONCEPTS)
    write_sheet(wb, "BBB", 6, None, 120.0)
    wb.save(out)
    print("saved", out)


if __name__ == "__main__":
    main(sys.argv[1])
