#!/usr/bin/env python3
"""Build a reit-viz fundamentals workbook from a JSON spec (see SKILL.md).

usage: build_workbook.py spec.json out.xlsx

The builder owns the parts people forget: cell indent on sub-category headers,
percent number formats, real Excel dates in the report-date row, column order
(quarters then years), and empty cells for missing values.
"""
import json
import sys
from datetime import date

try:
    import openpyxl
    from openpyxl.styles import Alignment, Font
except ImportError:
    sys.exit("openpyxl is required: pip install openpyxl")

UNITS = {"$m", "$", "%", "bps", "x", "#", "sh (m)", "sq ft", "days", "years", "months"}
MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]


def fail(msg):
    sys.exit(f"spec error: {msg}")


def parse_date(s):
    y, m, d = (int(x) for x in str(s)[:10].split("-"))
    return date(y, m, d)


def build(spec, out):
    quarters = spec.get("quarters") or []
    years = spec.get("years") or []
    periods = quarters + years
    if len(periods) < 2:
        fail("need at least two periods across 'quarters' + 'years'")
    for p in periods:
        if p.upper().endswith("E"):
            fail(f"estimate period '{p}' is not allowed (actuals only)")
    pct_style = spec.get("percentStyle", "points")
    if pct_style not in ("points", "fraction"):
        fail("percentStyle must be 'points' or 'fraction'")

    wb = openpyxl.Workbook()
    wb.remove(wb.active)
    for comp in spec.get("companies") or []:
        ticker = str(comp.get("ticker", "")).strip()
        if not ticker:
            fail("every company needs a ticker")
        ws = wb.create_sheet(ticker[:31])
        # Optional "Concept" column (D) when any row carries a cross-company concept id;
        # the periods then start at E. The parser reads D1 to know.
        has_concepts = any(r.get("concept") for r in comp.get("rows") or [] if "metric" in r)
        first = 5 if has_concepts else 4
        ws.cell(1, 1, "Metric"); ws.cell(1, 2, "Units"); ws.cell(1, 3, "Source")
        if has_concepts:
            ws.cell(1, 4, "Concept")
        for i, p in enumerate(periods):
            ws.cell(1, first + i, p).font = Font(bold=True)
        ws.cell(2, 1, "Report date")
        rd = comp.get("reportDates") or {}
        for i, p in enumerate(periods):
            if p in rd and rd[p]:
                c = ws.cell(2, first + i, parse_date(rd[p]))
                c.number_format = "yyyy-mm-dd"
        fye = comp.get("fiscalYearEnd", "Dec")
        if isinstance(fye, int):
            fye = MONTHS[fye - 1]
        ws.cell(3, 1, "Fiscal year end"); ws.cell(3, 2, fye)

        r = 5
        seen = set()
        for row in comp.get("rows") or []:
            if "category" in row:
                c = ws.cell(r, 1, row["category"])
                c.alignment = Alignment(indent=0)
                c.font = Font(bold=True)
            elif "subcategory" in row:
                c = ws.cell(r, 1, row["subcategory"])
                c.alignment = Alignment(indent=1)
                c.font = Font(italic=True)
            elif "metric" in row:
                name = str(row["metric"]).strip()
                if name in seen:
                    fail(f"{ticker}: metric '{name}' appears twice — give it a distinct name")
                seen.add(name)
                units = row.get("units", "")
                if units not in UNITS:
                    fail(f"{ticker} / {name}: units '{units}' not in {sorted(UNITS)}")
                vals = row.get("values") or {}
                if not any(v not in (None, "") for v in vals.values()):
                    # a row with a name and units but no numbers reads as a header downstream
                    print(f"warning: {ticker} / {name}: no values — row omitted", file=sys.stderr)
                    continue
                ws.cell(r, 1, name)
                ws.cell(r, 2, units)
                ws.cell(r, 3, row.get("source", ""))
                if has_concepts and row.get("concept"):
                    ws.cell(r, 4, str(row["concept"]).strip().lower().replace(" ", "_"))
                for i, p in enumerate(periods):
                    v = vals.get(p)
                    if v is None or v == "":
                        continue
                    if isinstance(v, str):
                        s = v.strip().replace(",", "")
                        neg = s.startswith("(") and s.endswith(")")
                        s = s.strip("()")
                        try:
                            v = -float(s) if neg else float(s)
                        except ValueError:
                            fail(f"{ticker} / {name} / {p}: value '{v}' is not a number")
                    c = ws.cell(r, first + i, v)
                    if units == "%" and pct_style == "fraction":
                        c.number_format = "0.0%"
            else:
                fail(f"{ticker}: row {row} needs 'category', 'subcategory' or 'metric'")
            r += 1
        ws.column_dimensions["A"].width = 34
        ws.column_dimensions["B"].width = 8
        ws.column_dimensions["C"].width = 18
        if has_concepts:
            ws.column_dimensions["D"].width = 16
        ws.freeze_panes = "E5" if has_concepts else "D5"
    if not wb.sheetnames:
        fail("no companies in spec")
    wb.save(out)
    print(f"saved {out}: {len(wb.sheetnames)} sheets, {len(periods)} periods")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    with open(sys.argv[1], encoding="utf-8") as f:
        build(json.load(f), sys.argv[2])
