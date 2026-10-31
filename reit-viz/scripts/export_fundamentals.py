#!/usr/bin/env python3
"""Write a stored fundamentals period table back out as a workbook in the
layout scripts/parse_fundamentals.py reads (docs/fundamentals-workbook-spec.md),
so a sheet can be fixed by hand and re-uploaded (plan P10 "Export").

usage: export_fundamentals.py <table.json> <out.xlsx>

<table.json> is the server's PeriodTable (GET /api/fundamentals/:ticker):
periods Q / FY with report dates, values per row and cadence, metricMeta
(unit, unitLabel, source, category, subcategory, concept), order.

Round-trip rules (so parse(export(table)) == table):
  * units are written as the canonical label of the STORED unit (scale 1:
    usd_m → "$m", usd → "$", pct → "%", bps → "bps", mult → "x", count → "#",
    shares_m → "sh (m)", area → "sq ft", duration → the sheet's own label),
    never the original label (a "$bn" sheet is stored in $m);
  * percent rows are stored as fractions and written as fractions with a "%"
    number format, which the parser reads as fractions;
  * the Concept column is emitted when any row carries a concept id;
  * category rows are bold / indent 0, sub-category rows indent 1 (the parser
    tells them apart by indent).
"""
import json
import sys
from datetime import date

try:
    import openpyxl
    from openpyxl.styles import Alignment, Font
except ImportError:
    sys.exit("openpyxl is required: pip install openpyxl")

MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
CANONICAL_UNIT = {"usd_m": "$m", "usd": "$", "pct": "%", "bps": "bps", "mult": "x", "count": "#", "shares_m": "sh (m)", "area": "sq ft"}


def unit_label(meta):
    unit = meta.get("unit") or "raw"
    if unit in CANONICAL_UNIT:
        return CANONICAL_UNIT[unit]
    if unit == "duration":
        lbl = (meta.get("unitLabel") or "").strip().lower()
        return lbl if lbl in ("days", "years", "months") else "years"
    return meta.get("unitLabel") or ""


def parse_date(s):
    y, m, d = (int(x) for x in str(s)[:10].split("-"))
    return date(y, m, d)


def export(table, out):
    ticker = str(table.get("ticker") or "").strip()
    if not ticker:
        sys.exit("table has no ticker")
    q = table.get("periods", {}).get("Q") or []
    fy = table.get("periods", {}).get("FY") or []
    periods = [("Q", i, p) for i, p in enumerate(q)] + [("FY", i, p) for i, p in enumerate(fy)]
    meta = table.get("metricMeta") or {}
    values = table.get("values") or {}
    order = [m for m in (table.get("order") or []) if m in meta]
    has_concepts = any(meta[m].get("concept") for m in order)
    first = 5 if has_concepts else 4

    wb = openpyxl.Workbook()
    wb.remove(wb.active)
    ws = wb.create_sheet(ticker[:31])
    ws.cell(1, 1, "Metric"); ws.cell(1, 2, "Units"); ws.cell(1, 3, "Source")
    if has_concepts:
        ws.cell(1, 4, "Concept")
    for k, (_cad, _i, p) in enumerate(periods):
        ws.cell(1, first + k, p["label"]).font = Font(bold=True)
    ws.cell(2, 1, "Report date")
    for k, (_cad, _i, p) in enumerate(periods):
        if p.get("reported"):
            c = ws.cell(2, first + k, parse_date(p["reported"]))
            c.number_format = "yyyy-mm-dd"
    ws.cell(3, 1, "Fiscal year end")
    ws.cell(3, 2, MONTHS[int(table.get("fiscalYearEndMonth") or 12) - 1])

    r = 5
    cat, sub = "\0", "\0"
    for name in order:
        m = meta[name]
        if (m.get("category") or "") != cat:
            cat = m.get("category") or ""
            sub = "\0"
            if cat:
                c = ws.cell(r, 1, cat); c.alignment = Alignment(indent=0); c.font = Font(bold=True); r += 1
        if (m.get("subcategory") or "") != sub:
            sub = m.get("subcategory") or ""
            if sub:
                c = ws.cell(r, 1, sub); c.alignment = Alignment(indent=1); c.font = Font(italic=True); r += 1
        v = values.get(name) or {}
        ws.cell(r, 1, name)
        ws.cell(r, 2, unit_label(m))
        ws.cell(r, 3, m.get("source") or "")
        if has_concepts and m.get("concept"):
            ws.cell(r, 4, m["concept"])
        for k, (cad, i, _p) in enumerate(periods):
            arr = v.get(cad) or []
            x = arr[i] if i < len(arr) else None
            if x is None:
                continue
            c = ws.cell(r, first + k, x)
            if m.get("unit") == "pct":
                c.number_format = "0.00%"
        r += 1
    ws.column_dimensions["A"].width = 34
    ws.column_dimensions["B"].width = 8
    ws.column_dimensions["C"].width = 18
    if has_concepts:
        ws.column_dimensions["D"].width = 16
    ws.freeze_panes = "E5" if has_concepts else "D5"
    wb.save(out)
    print(f"saved {out}: {ticker}, {len(order)} rows, {len(q)}Q + {len(fy)}FY")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    with open(sys.argv[1], encoding="utf-8") as f:
        export(json.load(f), sys.argv[2])
