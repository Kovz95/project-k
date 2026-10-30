#!/usr/bin/env python3
"""Check a fundamentals workbook against the reit-viz parser's rules (SKILL.md).

usage: validate_workbook.py workbook.xlsx
exit 0 and "OK" when clean; otherwise one line per problem, exit 1.
"""
import re
import sys
from datetime import date, datetime

try:
    import openpyxl
except ImportError:
    sys.exit("openpyxl is required: pip install openpyxl")

UNITS = {"$m", "$", "%", "bps", "x", "#", "sh (m)", "sq ft", "days", "years", "months"}
Q_RE = re.compile(r"^[1-4]Q\d{2}$")
FY_RE = re.compile(r"^FY\d{2}$")
SKIP_SHEETS = re.compile(r"^(cover|notes?|index|summary)$", re.I)
MONTHS = {m.lower() for m in ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec",
                              "january", "february", "march", "april", "june", "july", "august", "september",
                              "october", "november", "december"]}


def main(path):
    problems = []
    wb = openpyxl.load_workbook(path, data_only=True)
    first_layout = None
    for ws in wb.worksheets:
        if SKIP_SHEETS.match(ws.title.strip()):
            continue
        p = lambda row, msg: problems.append(f"{ws.title} row {row}: {msg}")
        if not re.match(r"^[A-Za-z0-9.\-]{1,10}(-US)?$", ws.title.strip()):
            problems.append(f"{ws.title}: sheet name should be the ticker only")

        # Row 1: period labels (an optional "Concept" column in D moves them to E)
        has_concept = str(ws.cell(1, 4).value or "").strip().lower() == "concept"
        labels = [(c.column, str(c.value).strip()) for c in ws[1][(4 if has_concept else 3):] if c.value not in (None, "")]
        if len(labels) < 2:
            p(1, "fewer than two period labels from column D")
            continue
        kinds = []
        for col, lab in labels:
            if lab.upper().endswith("E") and not FY_RE.match(lab) and not Q_RE.match(lab):
                p(1, f"column {col}: '{lab}' looks like an estimate column (actuals only)")
            elif Q_RE.match(lab):
                kinds.append("Q")
            elif FY_RE.match(lab):
                kinds.append("FY")
            else:
                p(1, f"column {col}: '{lab}' is not a 1Q23 / FY23 style label")
        if "FY" in kinds and "Q" in kinds and kinds.index("FY") < len(kinds) - 1 - kinds[::-1].index("Q"):
            p(1, "annual columns must come after all quarterly columns")
        qs = [lab for (_, lab), k in zip(labels, kinds) if k == "Q"]
        if qs != sorted(qs, key=lambda s: (s[2:], s[0])):
            p(1, "quarterly columns are not oldest → newest")
        layout = [k for k in kinds]
        if first_layout is None:
            first_layout = (layout, [lab for _, lab in labels])
        elif [lab for _, lab in labels] != first_layout[1]:
            p(1, "period columns differ from the first company sheet")

        # Row 2: report dates
        if str(ws.cell(2, 1).value or "").strip().lower() != "report date":
            p(2, "A2 must say 'Report date'")
        for col, lab in labels:
            v = ws.cell(2, col).value
            if not isinstance(v, (datetime, date)):
                p(2, f"column {col} ({lab}): report date missing or not a real Excel date")

        # Row 3: fiscal year end
        if str(ws.cell(3, 1).value or "").strip().lower() != "fiscal year end":
            p(3, "A3 must say 'Fiscal year end'")
        fye = str(ws.cell(3, 2).value or "").strip().lower()
        if fye not in MONTHS:
            p(3, f"B3 must be a month name (got '{fye}')")

        # Rows 5+: headers and metrics
        cols = [col for col, _ in labels]
        category, seen = None, set()
        header_seen = False
        for r in range(5, ws.max_row + 1):
            a = ws.cell(r, 1)
            name = str(a.value).strip() if a.value is not None else ""
            vals = [ws.cell(r, c).value for c in cols]
            has_data = any(v not in (None, "") for v in vals)
            b, c3 = ws.cell(r, 2).value, ws.cell(r, 3).value
            if not name:
                if has_data:
                    p(r, "values without a metric name in column A")
                continue
            indent = int(a.alignment.indent or 0) if a.alignment else 0
            if not has_data:
                header_seen = True
                if b not in (None, "") or c3 not in (None, ""):
                    p(r, f"header '{name}' has text in column B/C — headers must be bare")
                if indent > 1:
                    p(r, f"header '{name}' indent {indent}: only 0 (category) or 1 (sub-category)")
                if indent == 0:
                    category = name
                elif category is None:
                    p(r, f"sub-category '{name}' before any category")
                if name.isupper() and len(name) > 3:
                    p(r, f"header '{name}' should be Title Case")
                continue
            if not header_seen:
                p(r, f"metric '{name}' before any category header")
                header_seen = True
            if indent:
                p(r, f"metric '{name}' is indented (metrics stay at indent 0)")
            if name in seen:
                p(r, f"metric '{name}' repeated in this sheet — names must be unique")
            seen.add(name)
            units = str(b).strip() if b is not None else ""
            if units not in UNITS:
                p(r, f"'{name}': units '{units}' must be one of {sorted(UNITS)}")
            if c3 in (None, ""):
                p(r, f"'{name}': source (column C) is empty")
            pct_fmt = None
            text_numbers, text_other = [], []
            for c in cols:
                cell = ws.cell(r, c)
                v = cell.value
                if v in (None, ""):
                    continue
                if isinstance(v, str):
                    s = v.strip()
                    (text_numbers if re.match(r"^\(?-?[\d,]*\.?\d+\)?$", s) else text_other).append(s)
                    continue
                if not isinstance(v, (int, float)):
                    p(r, f"'{name}': unexpected cell type {type(v).__name__}")
                    continue
                if units == "%":
                    is_pct = "%" in (cell.number_format or "")
                    if pct_fmt is None:
                        pct_fmt = is_pct
                    elif pct_fmt != is_pct:
                        p(r, f"'{name}': mixes percent-formatted and plain cells")
                    if not is_pct and abs(v) <= 1 and v != 0:
                        p(r, f"'{name}': plain cell holds {v} — points expected (68.2), or format the cell as %")
                    if is_pct and abs(v) > 2:
                        p(r, f"'{name}': percent-formatted cell holds {v} — fractions expected (0.682)")
            if text_numbers:
                p(r, f"'{name}': {len(text_numbers)} value(s) stored as text (e.g. '{text_numbers[0]}') — store them as numbers")
            if text_other:
                p(r, f"'{name}': non-numeric cell(s) {text_other[:3]} — missing values must be empty")
    if problems:
        print("\n".join(problems))
        print(f"\n{len(problems)} problem(s)")
        sys.exit(1)
    print("OK")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
