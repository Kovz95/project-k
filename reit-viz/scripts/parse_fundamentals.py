#!/usr/bin/env python3
"""
Fundamentals workbook parser for Project K (docs/fundamentals-parser-plan.md).

Reads a reported-actuals workbook — one sheet per company — and writes, into
<output_dir>:

    fundamentals/<TICKER>.json   period table per company (source of truth)
    metric-catalog.json          workbook-wide metric metadata (category,
                                 sub-category, unit, source, cadence, order)

and prints one JSON result on stdout (progress / warnings on stderr). It never
touches data/ itself; the server (server/fundamentals/*) merges the output into
the active data mode and projects it onto the daily axis.

Sheet layout (user's template):

    col A  metric names, plus header rows (category / sub-category)
    col B  units            col C  source            col D…  one period per column
    (optional: when D1 says "Concept", column D tags rows with a cross-company
    concept id — shared/fundamentalConcepts.ts — and the periods start at E)
    row h  period labels: quarters first, then fiscal years ("QQQQ QQQQ YY");
           every column is classified on its own, so any order still parses.

Rules:
  * A row with text in A and NO data in D+ is a header. Not indented = category
    (closes the previous one); indented = sub-category of the current category.
    Everything below a header belongs to it until the next header.
  * An optional "Report date" row gives the date each column was reported.
  * Fiscal years may end off-calendar: the sheet's FYE month comes from an FYE
    cell, else is inferred from the report dates, else from earnings dates
    (EVENTS_JSON env → data/events.json), else December. Fiscal labels are kept
    as printed; every period also gets its CALENDAR end date.
  * Workbooks hold actuals only: a label with a trailing "E" is skipped + warned.
  * Units come from column B (see UNIT_RULES); percent rows are stored as
    fractions (Excel "%" number format ⇒ already fractions; else values with
    |v| > 2 are percentage points and are ÷100).

usage: parse_fundamentals.py <workbook> [output_dir] [--print-tree]
env:   DATA_SOURCE=bloomberg|factset (echoed into the result)
       EVENTS_JSON=<path to the mode's events.json> (FYE inference fallback)
"""
import calendar
import json
import os
import re
import sys
from datetime import date, datetime, timedelta

for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(encoding="utf-8")
    except Exception:
        pass

EXCEL_EPOCH = datetime(1899, 12, 30)
HEADER_SCAN_ROWS = 15
FIRST_DATA_COL = 3  # column D (0-based)
MONTHS = {m.lower(): i for i, m in enumerate(calendar.month_abbr) if m}
MONTHS.update({m.lower(): i for i, m in enumerate(calendar.month_name) if m})

# ─── units (column B) ───
# unit → (storage rule, display decimals). Scale factors convert the sheet's
# number into the app's unit ($ totals in millions, percents as fractions).
UNIT_RULES = [
    # (regex on the lower-cased unit text, unit, scale)
    (r"\$\s*bn?\b|billion|usd\s*bn?\b", "usd_m", 1000.0),
    (r"\$\s*(k|000s?)\b|thousand|usd\s*k\b|\(000", "usd_m", 0.001),
    (r"\$\s*(mm?|mn)\b|million|usd\s*(mm?|mn)\b|\$\s*\(m\)|\(\$m\)|^mm?$|^mn$", "usd_m", 1.0),
    (r"sh(are)?s?\s*\(?\s*(mm?|mn)\)?|(mm?|mn)\s*sh(are)?s|shares\s*\(mm\)", "shares_m", 1.0),
    (r"^(\$|usd)(\s*/\s*sh(are)?)?$|per\s*share|\$\s*/\s*sh|^\$\s*ps$", "usd", 1.0),
    (r"bps?\b|basis", "bps", 1.0),
    (r"^%$|pct|percent|^%\s*of|\(%\)", "pct", 1.0),
    (r"^x$|multiple|turns|^x\b|\bx$", "mult", 1.0),
    (r"^#$|count|units?$|properties|beds|number|^no\.?$", "count", 1.0),
    (r"sq\.?\s*ft|\bsf\b|msf|square", "area", 1.0),
    (r"days?|years?|months?", "duration", 1.0),
]
UNIT_DECIMALS = {"usd_m": 1, "usd": 2, "pct": 2, "bps": 0, "mult": 2, "count": 0,
                 "shares_m": 1, "area": 0, "duration": 1, "raw": 2}
# Blank unit cell → infer from the metric name (narrow on purpose).
NAME_PCT_RE = re.compile(r"growth|yield|margin|occupancy|payout|percent|%|rate\b", re.I)
NAME_USD_M_RE = re.compile(r"\(\$m\)|\$m\b|\(m\)$", re.I)

REPORT_ROW_RE = re.compile(r"report(ed|ing)?\s*date|release\s*date|filing\s*date|announce|earnings\s*date|print\s*date", re.I)
FYE_LABEL_RE = re.compile(r"fiscal\s*year\s*end|^fye$|fy\s*end|year\s*end\s*month", re.I)
TICKER_LABEL_RE = re.compile(r"^ticker$|^symbol$", re.I)
SKIP_LABELS = {"calendar", "fiscal", "fiscal date", "fiscal quarter", "period", "period end",
               "unit", "units", "currency", "source", "tag id", "notes", "metric", "metrics", "line item"}
SHEET_SKIP_RE = re.compile(r"^(cover|notes?|readme|index|contents|summary|instructions)$|_mktdata$|_bbg$|^(tickerlist|field map|periods|bql query)$"
                            # market-workbook event sheets (parse-workbook.py reads them) — never companies
                            r"|^(ex[\s-]*dividend dates?|earnings (report|announcement) dates?|fiscal (quarter|year) end dates?)$", re.I)
TICKER_RE = re.compile(r"^[A-Z0-9.\-/]{1,12}$")


# ─── small helpers ───
def round_store(v):
    """4 decimals, or 6 significant figures for small magnitudes."""
    if v == 0 or v != v or v in (float("inf"), float("-inf")):
        return v
    import math
    return round(v, max(4, 5 - int(math.floor(math.log10(abs(v))))))


def clean_numeric(raw):
    if raw is None or raw is True or raw is False:
        return None
    if isinstance(raw, (int, float)):
        return float(raw) if raw == raw and raw not in (float("inf"), float("-inf")) else None
    if isinstance(raw, (datetime, date)):
        return None
    s = str(raw).strip()
    if not s or re.match(r"^(n/?a|na|nm|n\.m\.|-|–|—|#n/a.*|#div/0!|#ref!|#value!)$", s, re.I):
        return None
    neg = False
    m = re.match(r"^\((.*)\)$", s)
    if m:
        neg, s = True, m.group(1)
    s = re.sub(r"[,$%\s]|x$", "", s)
    if not s:
        return None
    try:
        n = float(s)
    except ValueError:
        return None
    if n != n:
        return None
    return -n if neg else n


def to_date(val):
    """Cell value → ISO date string or None."""
    if val is None:
        return None
    if isinstance(val, datetime):
        return val.strftime("%Y-%m-%d")
    if isinstance(val, date):
        return val.isoformat()
    if isinstance(val, (int, float)) and 20000 < val < 80000:
        return (EXCEL_EPOCH + timedelta(days=float(val))).strftime("%Y-%m-%d")
    s = str(val).strip()
    m = re.match(r"^(\d{4})-(\d{1,2})-(\d{1,2})", s)
    if m:
        return f"{m.group(1)}-{m.group(2).zfill(2)}-{m.group(3).zfill(2)}"
    m = re.match(r"^(\d{1,2})/(\d{1,2})/(\d{2,4})$", s)
    if m:
        y = int(m.group(3))
        y = y + 2000 if y < 100 else y
        return f"{y}-{m.group(1).zfill(2)}-{m.group(2).zfill(2)}"
    m = re.match(r"^(\d{1,2})-([A-Za-z]{3})-(\d{2,4})$", s)
    if m and m.group(2).lower() in MONTHS:
        y = int(m.group(3))
        y = y + 2000 if y < 100 else y
        return f"{y}-{MONTHS[m.group(2).lower()]:02d}-{m.group(1).zfill(2)}"
    return None


def iso(d):
    return d.isoformat()


def parse_iso(s):
    return date(int(s[0:4]), int(s[5:7]), int(s[8:10]))


def month_end(y, m):
    return date(y, m, calendar.monthrange(y, m)[1])


def full_year(s):
    n = int(s)
    if len(s) <= 2:
        return 2000 + n if n < 70 else 1900 + n
    return n


# ─── period labels ───
_SEP = r"[\s\-_/'.]*"
PERIOD_PATTERNS = [
    # 2023Q1, FY2023 Q1, 23Q1, FY23-Q1
    (re.compile(rf"^(?:FY)?{_SEP}(\d{{4}}|\d{{2}}){_SEP}Q([1-4])$"), lambda m: ("Q", full_year(m.group(1)), int(m.group(2)))),
    # Q1 2023, Q1'23, Q1-23, Q1 FY24
    (re.compile(rf"^Q([1-4]){_SEP}(?:FY)?{_SEP}(\d{{4}}|\d{{2}})$"), lambda m: ("Q", full_year(m.group(2)), int(m.group(1)))),
    # 1Q23, 1Q 2023, 1Q FY24
    (re.compile(rf"^([1-4])Q{_SEP}(?:FY)?{_SEP}(\d{{4}}|\d{{2}})$"), lambda m: ("Q", full_year(m.group(2)), int(m.group(1)))),
    # FY2023, FY23, FY'23
    (re.compile(rf"^FY{_SEP}(\d{{4}}|\d{{2}})$"), lambda m: ("FY", full_year(m.group(1)), None)),
    # 2023FY, 2023 FY
    (re.compile(rf"^(\d{{4}}){_SEP}FY$"), lambda m: ("FY", int(m.group(1)), None)),
    # bare 2023
    (re.compile(r"^(\d{4})$"), lambda m: ("FY", int(m.group(1)), None)),
]


def parse_period_label(raw):
    """→ {cadence, fiscalYear, fiscalQuarter, label, estimate, end?} or None.
    Literal dates get `end` directly (cadence decided by column spacing later)."""
    if raw is None or raw == "":
        return None
    if isinstance(raw, (datetime, date)) or (isinstance(raw, (int, float)) and 20000 < raw < 80000):
        d = to_date(raw)
        return {"cadence": "DATE", "end": d, "label": d, "estimate": False} if d else None
    if isinstance(raw, (int, float)):
        if float(raw).is_integer() and 1990 <= raw <= 2100:
            return {"cadence": "FY", "fiscalYear": int(raw), "fiscalQuarter": None, "label": str(int(raw)), "estimate": False}
        return None
    s = re.sub(r"\s+", " ", str(raw).strip().upper())
    if not s:
        return None
    d = to_date(s)
    if d:
        return {"cadence": "DATE", "end": d, "label": s, "estimate": False}
    estimate = False
    core = s
    m = re.match(r"^(.*?)\s*([AE])$", s)
    if m and not re.match(r"^\d{4}$", s):
        core, estimate = m.group(1), m.group(2) == "E"
    elif re.match(r"^\d{4}[AE]$", s):
        core, estimate = s[:4], s[4] == "E"
    core = core.strip()
    for rx, fn in PERIOD_PATTERNS:
        m = rx.match(core)
        if m:
            cad, fy, fq = fn(m)
            if not (1990 <= fy <= 2100):
                return None
            return {"cadence": cad, "fiscalYear": fy, "fiscalQuarter": fq, "label": str(raw).strip(), "estimate": estimate}
    return None


def fiscal_to_end(fy, fq, fye_month):
    """Calendar end date of fiscal quarter fq (1-4, None = full year) of fiscal year fy."""
    if fq is None:
        return month_end(fy, fye_month)
    m = fye_month - 3 * (4 - fq)
    y = fy
    if m <= 0:
        m += 12
        y -= 1
    return month_end(y, m)


def end_to_fiscal(end, fye_month, cadence):
    """Calendar end date → (fiscalYear, fiscalQuarter|None)."""
    fy = end.year if end.month <= fye_month else end.year + 1
    if cadence == "FY":
        return fy, None
    k = (end.month - fye_month) % 12
    return fy, (k // 3 if k > 0 else 4)


def fiscal_label(fy, fq):
    return f"FY{fy % 100:02d}" if fq is None else f"{fq}Q{fy % 100:02d}"


# ─── workbook reading ───
class Sheet:
    """Values + column-A indent levels + '%' number-format flags per row."""

    def __init__(self, name, rows, indents, pct_formats, formats_known=True):
        self.name = name
        self.rows = rows            # list[list[cell value]]
        self.indents = indents      # list[int] per row (column A)
        self.pct_formats = pct_formats  # list[bool] per row: any D+ cell formatted as %
        # False when read without cell styles (calamine / xlsb): percent rows
        # are then judged by magnitude and indents by leading spaces only.
        self.formats_known = formats_known


LOADER_WARNINGS = []


def _text_indent(a_value):
    if isinstance(a_value, str):
        stripped = a_value.lstrip(" \t ")
        return 1 if stripped and len(stripped) < len(a_value) else 0
    return 0


def _has_header(rows):
    return find_header_row(Sheet("", rows, [0] * len(rows), [False] * len(rows)))[0] >= 0


def load_sheets(path):
    """Yield one Sheet per worksheet. Streams the file (openpyxl read-only) and
    stops reading a sheet after HEADER_SCAN_ROWS rows when they hold no period
    header, so a wrongly uploaded 20 MB market workbook is rejected in
    seconds instead of being loaded whole."""
    low = path.lower()
    if low.endswith(".xlsb"):
        yield from load_sheets_xlsb(path)
        return
    try:
        if os.environ.get("FUND_FORCE_CALAMINE"):
            raise ImportError("forced")
        import openpyxl
    except ImportError:
        # No openpyxl on this host: python-calamine reads values only.
        LOADER_WARNINGS.append("openpyxl is not installed: category / sub-category levels come from leading spaces only "
                               "and percent rows are judged by magnitude (install openpyxl for Excel indents and % formats)")
        yield from load_sheets_calamine(path)
        return
    wb = openpyxl.load_workbook(path, data_only=True, read_only=True)
    try:
        for ws in wb.worksheets:
            rows, indents, pcts = [], [], []
            for row in ws.iter_rows():
                vals = [c.value for c in row]
                rows.append(vals)
                a = row[0] if row else None
                ind = 0
                if a is not None and a.value is not None:
                    try:
                        ind = int(a.alignment.indent or 0)
                    except Exception:  # EmptyCell / no style
                        ind = 0
                    if ind == 0:
                        ind = _text_indent(a.value)
                indents.append(ind)
                pcts.append(any(isinstance(getattr(c, "number_format", None), str) and "%" in c.number_format
                                for c in row[FIRST_DATA_COL:] if c.value is not None))
                if len(rows) == HEADER_SCAN_ROWS and not _has_header(rows):
                    break
            yield Sheet(ws.title, rows, indents, pcts)
    finally:
        wb.close()


def load_sheets_xlsb(path):
    from pyxlsb import open_workbook
    with open_workbook(path) as wb:
        for name in wb.sheets:
            with wb.get_sheet(name) as ws:
                rows, indents, pcts = [], [], []
                for r in ws.rows():
                    vals = [c.v for c in r]
                    rows.append(vals)
                    indents.append(_text_indent(vals[0] if vals else None))
                    pcts.append(False)
                    if len(rows) == HEADER_SCAN_ROWS and not _has_header(rows):
                        break
            yield Sheet(name, rows, indents, pcts, formats_known=False)


def load_sheets_calamine(path):
    """Values-only reader (python-calamine, which the market parsers need
    anyway). Dates arrive as datetime objects; no styles, so indents come from
    leading spaces and percent rows from magnitude."""
    from python_calamine import CalamineWorkbook
    wb = CalamineWorkbook.from_path(path)
    for name in wb.sheet_names:
        rows, indents, pcts = [], [], []
        for vals in wb.get_sheet_by_name(name).to_python(skip_empty_area=False):
            vals = [None if v == "" else v for v in vals]
            rows.append(vals)
            indents.append(_text_indent(vals[0] if vals else None))
            pcts.append(False)
            if len(rows) == HEADER_SCAN_ROWS and not _has_header(rows):
                break
        yield Sheet(name, rows, indents, pcts, formats_known=False)


def cell(rows, r, c):
    row = rows[r] if r < len(rows) else None
    return row[c] if row is not None and c < len(row) else None


def text(v):
    return str(v).strip() if isinstance(v, str) else ("" if v is None else str(v).strip())


# ─── per-sheet parsing ───
def sheet_ticker(sheet):
    t = sheet.name.strip()
    t = re.sub(r"\s+(US\s+)?EQUITY$", "", t, flags=re.I)
    t = re.sub(r"[-_ ]US$", "", t, flags=re.I)
    t = t.strip().upper()
    if re.match(r"^[A-Z0-9.\-]{1,10}$", t):
        return t
    for r in range(min(8, len(sheet.rows))):
        for c in range(3):
            if TICKER_LABEL_RE.match(text(cell(sheet.rows, r, c))):
                v = text(cell(sheet.rows, r, c + 1))
                if v:
                    v = re.sub(r"[-_ ]US$|\s+(US\s+)?EQUITY$", "", v, flags=re.I).strip().upper()
                    if TICKER_RE.match(v):
                        return v
    # Neither the sheet name nor a Ticker cell is a ticker ("EARNINGS REPORT
    # DATES"): not a company sheet — storing it would mint a fake company.
    return None


def find_header_row(sheet):
    best, best_row, best_parsed = 0, -1, None
    for r in range(min(HEADER_SCAN_ROWS, len(sheet.rows))):
        row = sheet.rows[r]
        parsed = {}
        for c in range(FIRST_DATA_COL, len(row)):
            p = parse_period_label(row[c])
            if p:
                parsed[c] = p
        # Literal-date headers must be at least a month apart to be periods; a
        # daily date row (a market-data sheet) is not a period header.
        date_ends = sorted(parse_iso(p["end"]) for p in parsed.values() if p["cadence"] == "DATE")
        if len(date_ends) >= 2:
            gaps = sorted((b - a).days for a, b in zip(date_ends, date_ends[1:]))
            if gaps[len(gaps) // 2] < 28:
                parsed = {c: p for c, p in parsed.items() if p["cadence"] != "DATE"}
        if len(parsed) > best:
            best, best_row, best_parsed = len(parsed), r, parsed
    return (best_row, best_parsed) if best >= 2 else (-1, None)


def find_fye_cell(sheet, header_row):
    for r in range(min(HEADER_SCAN_ROWS, len(sheet.rows))):
        if r == header_row:
            continue
        row = sheet.rows[r]
        for c in range(min(len(row), 6)):
            label = text(row[c])
            if not FYE_LABEL_RE.search(label):
                continue
            # "Fiscal year end: June" in one cell, or the value to the right
            cands = [label.split(":", 1)[1] if ":" in label else ""] + [cell(sheet.rows, r, c + k) for k in (1, 2)]
            for v in cands:
                m = month_from_value(v)
                if m:
                    return m
    return None


def month_from_value(v):
    if v is None or v == "":
        return None
    if isinstance(v, (datetime, date)):
        return v.month
    if isinstance(v, (int, float)):
        if 1 <= v <= 12 and float(v).is_integer():
            return int(v)
        d = to_date(v)
        return parse_iso(d).month if d else None
    s = str(v).strip().lower()
    if s in MONTHS:
        return MONTHS[s]
    m = re.match(r"^(\d{1,2})\s*/\s*(\d{1,2})", s)
    if m:
        return int(m.group(1))
    m = re.match(r"^(\d{1,2})[\s\-]([a-z]{3})", s)
    if m and m.group(2) in MONTHS:
        return MONTHS[m.group(2)]
    for name, idx in MONTHS.items():
        if len(name) > 3 and name in s:
            return idx
    d = to_date(s)
    return parse_iso(d).month if d else None


# Plausible report lags after a period end (days): 10-Q within 45 days for
# large filers, 10-K within 60–75. Centres are where lags cluster for REITs.
LAG_RANGE = {"Q": (15, 75), "FY": (20, 105)}
LAG_CENTRE = {"Q": 35, "FY": 60}


def clean_earnings_dates(raw, today=None):
    """events.json earnings (as stored) → the print dates worth reading, as
    dates: the list's leading ascending block (data parsed before 2026-11-30
    carries spilled market data AFTER the real list — prices read as 1900
    dates, a daily date row), kept to 1990..today, minus runs of ≥ 3 dates
    chained < 21 days apart (real prints sit ~90 days apart), one per 21 days.
    The FMP-free core of shared/reportedPrints.ts."""
    today = today or date.today()
    lead = []
    for v in raw or []:
        s = str(v).strip()[:10]
        if not re.match(r"^\d{4}-\d{2}-\d{2}$", s):
            continue
        if lead and s <= lead[-1]:
            break
        lead.append(s)
    ds = [parse_iso(s) for s in lead if "1990-01-01" <= s <= today.isoformat()]
    keep = [True] * len(ds)
    i = 0
    while i < len(ds):
        j = i
        while j + 1 < len(ds) and (ds[j + 1] - ds[j]).days < 21:
            j += 1
        if j - i + 1 >= 3:
            for k in range(i, j + 1):
                keep[k] = False
        i = j + 1
    out = []
    for d, k in zip(ds, keep):
        if k and (not out or (d - out[-1]).days >= 21):
            out.append(d)
    return out


def infer_fye_from_lags(periods, reported_for):
    """Pick the fiscal-year-end month under which the periods' report dates
    fall a plausible lag after the calendar ends that month implies. A
    neighbouring month often fits too (a lag of 50 days under June is 20 days
    under July), so among months where ≥80% of lags are plausible the one whose
    lags sit closest to the typical filing lags wins.
    → {"month", "score", "deviation", "alsoFits": [months]} or None."""
    cands = []
    for m in range(1, 13):
        fits = total = 0
        dev = 0.0
        for p in periods:
            if p.get("isDate"):
                continue
            end = fiscal_to_end(p["fiscalYear"], p["fiscalQuarter"], m)
            rep = reported_for(p, end)
            if rep is None:
                continue
            total += 1
            cad = "Q" if p["fiscalQuarter"] else "FY"
            lag = (rep - end).days
            lo, hi = LAG_RANGE[cad]
            if lo <= lag <= hi:
                fits += 1
                dev += abs(lag - LAG_CENTRE[cad])
            else:
                dev += 200
        if total == 0:
            return None
        cands.append({"month": m, "score": fits / total, "deviation": dev / total})
    good = [c for c in cands if c["score"] >= 0.8]
    if not good:
        best = max(cands, key=lambda c: (c["score"], -c["deviation"], c["month"] == 12))
        return {**best, "alsoFits": []}
    good.sort(key=lambda c: (c["deviation"], c["month"] != 12))
    best = good[0]
    return {**best, "alsoFits": [c["month"] for c in good[1:]]}


def unit_from_text(unit_text, metric_name):
    """→ (unit, scale, unitLabel, inferred)."""
    label = text(unit_text)
    low = label.lower()
    if low:
        for rx, unit, scale in UNIT_RULES:
            if re.search(rx, low):
                # Stored unit label: $ totals are always kept in millions.
                return unit, scale, ("$m" if unit == "usd_m" else label), False
        return "raw", 1.0, label, False
    if NAME_USD_M_RE.search(metric_name):
        return "usd_m", 1.0, "$m", True
    if NAME_PCT_RE.search(metric_name):
        return "pct", 1.0, "%", True
    return "raw", 1.0, "", True


def low_is_fraction_hint(unit_label):
    """A unit cell that says the numbers are already fractions ("% (decimal)",
    "fraction", "ratio")."""
    return bool(re.search(r"decimal|fraction|ratio", unit_label, re.I))


def display_header(name):
    """Header text as shown in pickers: ALL-CAPS sheet headers become Title Case."""
    s = re.sub(r"\s+", " ", name.strip())
    if s.isupper() and len(s) > 3:
        small = {"and", "of", "the", "to", "per", "vs", "&"}
        words = [w.lower() if w.lower() in small and i else (w if len(w) <= 4 and w.isalpha() and w in ("NOI", "FFO", "AFFO", "EBITDA", "NAV", "REIT", "LTM", "TTM", "EPS", "DPS", "SF") else w.capitalize())
                 for i, w in enumerate(s.split(" "))]
        return " ".join(words)
    return s


def parse_sheet(sheet, events, warnings):
    """→ ticker record dict or None (skipped: reason appended to warnings)."""
    header_row, parsed_cols = find_header_row(sheet)
    if header_row < 0:
        return None, "no period header row (needs 2+ period labels from column D)"
    ticker = sheet_ticker(sheet)
    if ticker is None:
        return None, "sheet name is not a ticker and no Ticker cell (not a company sheet)"
    rows = sheet.rows

    # Estimate columns are not expected (actuals-only template).
    est_cols = [c for c, p in parsed_cols.items() if p["estimate"]]
    for c in est_cols:
        warnings.append(f"{ticker}: estimate column '{parsed_cols[c]['label']}' skipped (actuals-only workbook)")
        del parsed_cols[c]
    if len(parsed_cols) < 2:
        return None, "fewer than 2 actual period columns"

    # Literal-date headers: cadence by spacing.
    date_cols = [c for c, p in parsed_cols.items() if p["cadence"] == "DATE"]
    if date_cols:
        ends = sorted(parse_iso(parsed_cols[c]["end"]) for c in date_cols)
        gaps = sorted((b - a).days for a, b in zip(ends, ends[1:])) or [91]
        med = gaps[len(gaps) // 2]
        for c in date_cols:
            parsed_cols[c]["cadence"] = "Q" if med < 100 else "FY"
            parsed_cols[c]["isDate"] = True

    # Optional "Concept" column right after Source (the header cell says so).
    concept_col = FIRST_DATA_COL if text(cell(rows, header_row, FIRST_DATA_COL)).lower() == "concept" else None

    # Report-date row (optional).
    reported_by_col, report_row = {}, -1
    for r in range(header_row + 1, len(rows)):
        label = text(cell(rows, r, 0))
        if label and REPORT_ROW_RE.search(label):
            dates = {c: to_date(cell(rows, r, c)) for c in parsed_cols}
            dates = {c: d for c, d in dates.items() if d}
            if len(dates) >= 2:
                reported_by_col, report_row = dates, r
                break

    # Fiscal year end.
    fiscal_cols = [c for c, p in parsed_cols.items() if not p.get("isDate")]
    fye, fye_source = find_fye_cell(sheet, header_row), "cell"
    if fye is None:
        fye, fye_source = None, None
        if fiscal_cols and reported_by_col:
            got = infer_fye_from_lags([parsed_cols[c] | {"col": c} for c in fiscal_cols],
                                      lambda p, end: parse_iso(reported_by_col[p["col"]]) if p["col"] in reported_by_col else None)
            if got and got["score"] >= 0.8:
                fye, fye_source = got["month"], "report dates"
                if got["alsoFits"]:
                    others = ", ".join(calendar.month_abbr[m] for m in got["alsoFits"])
                    warnings.append(f"{ticker}: fiscal year end inferred as {calendar.month_abbr[fye]} from the report dates; {others} would also fit — override in the preview if wrong")
            elif got:
                warnings.append(f"{ticker}: report dates don't fit any fiscal year end cleanly (best {calendar.month_abbr[got['month']]}, {got['score']:.0%} of periods)")
        if fye is None and fiscal_cols and events.get(ticker, {}).get("earnings"):
            earn = clean_earnings_dates(events[ticker]["earnings"])

            def first_earn_after(p, end):
                for d in earn:
                    if d >= end:
                        return d
                return None
            got = infer_fye_from_lags([parsed_cols[c] for c in fiscal_cols], first_earn_after)
            if got and got["score"] >= 0.8:
                fye, fye_source = got["month"], "earnings"
        if fye is None:
            fye, fye_source = 12, "default"
            if fiscal_cols:
                warnings.append(f"{ticker}: no fiscal year end cell and no usable report dates — assuming December")

    # Periods with calendar ends.
    periods = {"Q": [], "FY": []}
    for c, p in parsed_cols.items():
        if p.get("isDate"):
            end = parse_iso(p["end"])
            cad = p["cadence"]
            fy, fq = end_to_fiscal(end, fye, cad)
            label = fiscal_label(fy, fq)
        else:
            cad, fy, fq = p["cadence"], p["fiscalYear"], p["fiscalQuarter"]
            end = fiscal_to_end(fy, fq, fye)
            label = p["label"]
        periods[cad].append({"col": c, "label": label, "fiscalYear": fy, "fiscalQuarter": fq,
                             "end": iso(end), "reported": reported_by_col.get(c), "stamp": "row" if c in reported_by_col else None})
    for cad in periods:
        periods[cad].sort(key=lambda p: p["end"])
        seen = {}
        for p in periods[cad]:
            if p["end"] in seen:
                warnings.append(f"{ticker}: duplicate period column '{p['label']}' (same end {p['end']}); the right-most wins")
            seen[p["end"]] = p
        periods[cad] = list(seen.values())

    # Column order check (the template is QQQQ QQQQ YY; any order still parses).
    q_cols = [p["col"] for p in periods["Q"]]
    fy_cols = [p["col"] for p in periods["FY"]]
    layout = "QQQQ QQQQ YY"
    if (q_cols and fy_cols and max(q_cols) > min(fy_cols)) or q_cols != sorted(q_cols) or fy_cols != sorted(fy_cols):
        layout = "other"
        warnings.append(f"{ticker}: period columns are not in 'quarters then years, oldest first' order")

    # Metric rows under category / sub-category headers.
    category, subcategory = "", ""
    tree = []          # [(category, subcategory, metric name)] in sheet order
    values = {}        # metric key → {"Q": [...], "FY": [...]}
    units = {}         # metric key → unit info
    seen_names = {}
    duplicates = []
    for r in range(header_row + 1, len(rows)):
        if r == report_row:
            continue
        row = rows[r]
        name = text(cell(rows, r, 0))
        if not name:
            continue
        has_data = any(clean_numeric(row[c]) is not None for c in parsed_cols if c < len(row))
        if not has_data:
            if name.lower() in SKIP_LABELS or FYE_LABEL_RE.search(name) or TICKER_LABEL_RE.match(name):
                continue
            # A header is bare: a row with a unit (col B) but no numbers is an
            # empty metric row, not a category — skip it instead of letting it
            # swallow the rows below.
            if text(cell(rows, r, 1)):
                warnings.append(f"{ticker}: '{name}' has units but no values — row skipped")
                continue
            if sheet.indents[r] > 0:
                subcategory = display_header(name)  # before any category: top-level sub
            else:
                category, subcategory = display_header(name), ""
            continue
        if name.lower() in SKIP_LABELS:
            continue
        key = name
        if key in seen_names:
            scope = subcategory or category
            key = f"{scope} – {name}" if scope else f"{name} ({len(duplicates) + 2})"
            duplicates.append({"ticker": ticker, "name": name, "key": key})
        seen_names[key] = True
        unit, scale, unit_label, inferred = unit_from_text(cell(rows, r, 1), name)
        source = text(cell(rows, r, 2))
        concept = re.sub(r"[\s\-]+", "_", text(cell(rows, r, concept_col)).lower()) if concept_col is not None else ""
        raw_q = [clean_numeric(cell(rows, r, p["col"])) for p in periods["Q"]]
        raw_fy = [clean_numeric(cell(rows, r, p["col"])) for p in periods["FY"]]
        # Percent rows → fractions. Excel "%"-formatted cells already hold
        # fractions. Plain cells under an explicit "%" unit are percentage
        # points (a sheet showing 68.2 next to "%"); for a unit inferred from
        # the name (or an .xlsb with no formats) fall back to magnitude.
        pct_points = False
        if unit == "pct" and not sheet.pct_formats[r]:
            if sheet.formats_known and not inferred and not low_is_fraction_hint(unit_label):
                pct_points = True
            else:
                pct_points = any(abs(v) > 2 for v in raw_q + raw_fy if v is not None)
        if unit == "bps" and sheet.pct_formats[r]:
            scale = 10000.0  # a %-formatted cell holding a fraction, labelled bps
        factor = scale * (0.01 if pct_points else 1.0)
        conv = lambda v: None if v is None else round_store(v * factor)
        values[key] = {"Q": [conv(v) for v in raw_q], "FY": [conv(v) for v in raw_fy]}
        units[key] = {"unit": unit, "unitLabel": unit_label, "unitInferred": inferred, "source": source,
                      "category": category, "subcategory": subcategory, "pctPoints": pct_points,
                      "concept": concept or None}
        tree.append((category, subcategory, key))

    if not values:
        return None, "no metric rows with data"

    record = {
        "ticker": ticker,
        "sheet": sheet.name,
        "fiscalYearEndMonth": fye,
        "fyeSource": fye_source,
        "layout": layout,
        "periods": {cad: [{k: v for k, v in p.items() if k != "col"} for p in periods[cad]] for cad in ("Q", "FY")},
        "values": values,
        "units": units,
        "order": [k for _, _, k in tree],
        "duplicates": duplicates,
    }
    return record, None


# ─── catalog ───
TICKER_SEP = " · "


def build_catalog(records, warnings):
    """One entry per company × row × cadence: the stored series is
    "<TICKER> · <row> (Q|FY)". Every company keeps its own metric set, so the
    same row name on two sheets is two series (no cross-sheet merging, hence
    no unit conflicts). The server rebuilds the same catalog from the stored
    tables after an apply (server/fundamentals/store.ts buildCatalog)."""
    metrics = {}
    categories = []
    order_counter = 0
    for rec in records:
        cats = {}
        for key in rec["order"]:
            u = rec["units"][key]
            cat = u["category"]
            if cat not in cats:
                cats[cat] = {"ticker": rec["ticker"], "name": cat, "order": len(categories) + len(cats), "subcategories": []}
            if u["subcategory"] and u["subcategory"] not in cats[cat]["subcategories"]:
                cats[cat]["subcategories"].append(u["subcategory"])
            for cad in ("Q", "FY"):
                if not any(v is not None for v in rec["values"][key][cad]):
                    continue
                base = f"{rec['ticker']}{TICKER_SEP}{key}"
                metrics[f"{base} ({cad})"] = {
                    "base": base, "ticker": rec["ticker"], "row": key, "cadence": cad, "kind": "fundamental",
                    "category": cat, "subcategory": u["subcategory"],
                    "unit": u["unit"], "unitLabel": u["unitLabel"], "source": u["source"],
                    "decimals": UNIT_DECIMALS.get(u["unit"], 2),
                    "tickers": 1, "order": order_counter,
                }
                order_counter += 1
        categories.extend(cats.values())
    return {
        "version": 2,
        "updatedAt": datetime.utcnow().strftime("%Y-%m-%dT%H:%M:%SZ"),
        "metrics": metrics,
        "categories": categories,
    }, []


def print_tree(catalog, stream=sys.stderr):
    tree = {}
    for name, e in sorted(catalog["metrics"].items(), key=lambda kv: kv[1]["order"]):
        tree.setdefault(e["ticker"], {}).setdefault(e["category"], {}).setdefault(e["subcategory"], []).append((name, e))
    for ticker, by_cat in tree.items():
        print(ticker, file=stream)
        for cat, subs in by_cat.items():
            print(f"  {cat or '(top level)'}", file=stream)
            for sub, items in subs.items():
                if sub:
                    print(f"    {sub}", file=stream)
                for name, e in items:
                    src = f"  [{e['source']}]" if e["source"] else ""
                    print(f"      {'  ' if sub else ''}{e['row'] + ' (' + e['cadence'] + ')':<48} {e['unitLabel'] or e['unit']:<10}{src}", file=stream)


# ─── main ───
def parse_workbook(path, output_dir=None, want_tree=False):
    warnings, skipped, records = [], [], []
    events = {}
    ev_path = os.environ.get("EVENTS_JSON")
    if ev_path and os.path.exists(ev_path):
        try:
            with open(ev_path, encoding="utf-8") as f:
                events = json.load(f)
        except Exception as e:  # noqa: BLE001
            warnings.append(f"could not read EVENTS_JSON: {e}")

    for sh in load_sheets(path):
        if SHEET_SKIP_RE.match(sh.name.strip()):
            skipped.append({"sheet": sh.name, "reason": "non-company sheet"})
            continue
        rec, why = parse_sheet(sh, events, warnings)
        if rec is None:
            skipped.append({"sheet": sh.name, "reason": why})
            print(f"  skip {sh.name}: {why}", file=sys.stderr)
            continue
        if any(r["ticker"] == rec["ticker"] for r in records):
            skipped.append({"sheet": sh.name, "reason": f"duplicate ticker {rec['ticker']}"})
            continue
        records.append(rec)
        nq, nfy = len(rec["periods"]["Q"]), len(rec["periods"]["FY"])
        print(f"  {rec['ticker']}: {len(rec['values'])} metrics, {nq} quarters, {nfy} years, FYE {calendar.month_abbr[rec['fiscalYearEndMonth']]} ({rec['fyeSource']})", file=sys.stderr)

    catalog, conflicts = build_catalog(records, warnings)
    for w in LOADER_WARNINGS:
        if w not in warnings:
            warnings.insert(0, w)
    if want_tree:
        print_tree(catalog)

    duplicates = []
    tickers_out = []
    for rec in records:
        q, fy = rec["periods"]["Q"], rec["periods"]["FY"]
        tickers_out.append({
            "ticker": rec["ticker"], "sheet": rec["sheet"],
            "quarters": len(q), "years": len(fy),
            "firstPeriod": (q or fy)[0]["label"] if (q or fy) else None,
            "lastPeriod": (fy or q)[-1]["label"] if (fy or q) else None,
            "metrics": len(rec["values"]),
            "reportDates": "row" if any(p["reported"] for p in q + fy) else "none",
            "fiscalYearEndMonth": rec["fiscalYearEndMonth"], "fyeSource": rec["fyeSource"],
            "layout": rec["layout"],
        })
        duplicates.extend(rec["duplicates"])

    result = {
        "ok": True,
        "mode": (os.environ.get("DATA_SOURCE") or "").strip().lower() or None,
        "workbook": os.path.basename(path),
        "layout": "QQQQ QQQQ YY" if all(r["layout"] == "QQQQ QQQQ YY" for r in records) else "other",
        "tickers": tickers_out,
        "catalog": catalog,
        "skippedSheets": skipped,
        "conflicts": conflicts,
        "duplicates": duplicates,
        "warnings": warnings,
    }

    if output_dir:
        fdir = os.path.join(output_dir, "fundamentals")
        os.makedirs(fdir, exist_ok=True)
        for rec in records:
            out = {k: v for k, v in rec.items() if k not in ("units", "layout", "duplicates")}
            out["metricMeta"] = {k: {kk: vv for kk, vv in u.items() if kk in ("unit", "unitLabel", "source", "category", "subcategory", "concept")}
                                 for k, u in rec["units"].items()}
            with open(os.path.join(fdir, f"{rec['ticker']}.json"), "w", encoding="utf-8") as f:
                json.dump(out, f)
        with open(os.path.join(output_dir, "metric-catalog.json"), "w", encoding="utf-8") as f:
            json.dump(catalog, f, indent=2)
    return result


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    flags = {a for a in sys.argv[1:] if a.startswith("--")}
    if not args:
        print(json.dumps({"error": "Usage: parse_fundamentals.py <workbook> [output_dir] [--print-tree]"}))
        sys.exit(1)
    path = args[0]
    out_dir = args[1] if len(args) > 1 else None
    if not os.path.exists(path):
        print(json.dumps({"error": f"File not found: {path}"}))
        sys.exit(1)
    try:
        result = parse_workbook(path, out_dir, want_tree="--print-tree" in flags)
        json.dump(result, sys.stdout)
        sys.stdout.write("\n")
    except Exception as e:  # noqa: BLE001
        import traceback
        traceback.print_exc(file=sys.stderr)
        print(json.dumps({"error": str(e)}))
        sys.exit(1)


if __name__ == "__main__":
    main()
