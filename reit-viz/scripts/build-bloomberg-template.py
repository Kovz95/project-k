#!/usr/bin/env python3
"""
Build the Bloomberg Excel-add-in workbook that feeds the app in place of the
FactSet D_REITS / D_Utilities workbooks.

    python scripts/build-bloomberg-template.py <tickers.json> <out.xlsx> [--limit N]

<tickers.json> is the app's data/tickers.json (ticker, name, 6 classification
levels). Output sheets:
  README      how to refresh + upload, legend, caveats
  Settings    start / end date for every BDH
  Field Map   app metric label → Bloomberg field (+ override, scale, status).
              Every ticker sheet's formulas reference this sheet, so a field fix
              here updates all tickers at once.
  Tickerlist  cols A–H in the exact layout parse-workbook.py reads, col I the
              Bloomberg security, cols K+ Bloomberg BICS/GICS for reference.
  <T>_bbg     one per ticker: a vertical BDH block per metric + two BDS event
              blocks (layout documented in parse-workbook.py, "Bloomberg layout").

Field statuses are best effort WITHOUT a terminal to check against: "Field" =
standard field, "Verify" = best guess to confirm with FLDS <GO>, "Derived" =
no pull needed (parse-workbook.py computes it from other rows), "None" = no
Bloomberg equivalent known (row left empty).
"""
import json
import re
import sys
from datetime import date

from openpyxl import Workbook
from openpyxl.comments import Comment
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter

FONT = "Arial"
F = Font(name=FONT, size=10)
FB = Font(name=FONT, size=10, bold=True)
FH = Font(name=FONT, size=14, bold=True)
FBLUE = Font(name=FONT, size=10, color="0000FF")
FGREEN = Font(name=FONT, size=10, color="008000")
YELLOW = PatternFill("solid", fgColor="FFFF00")
GREY = PatternFill("solid", fgColor="EDEDED")
STATUS_FILL = {
    "Field": PatternFill("solid", fgColor="D9EAD3"),
    "Verify": PatternFill("solid", fgColor="FFF2CC"),
    "Derived": PatternFill("solid", fgColor="DDEBF7"),
    "None": PatternFill("solid", fgColor="F4CCCC"),
}

FY1 = ("BEST_FPERIOD_OVERRIDE", "1FY")
FY2 = ("BEST_FPERIOD_OVERRIDE", "2FY")
NQ = ("BEST_FPERIOD_OVERRIDE", "1FQ")
NO = (None, None)

# (label, field, (override name, value), scale, status, note)
# Canonical rows FIRST, in parse-workbook.py METRIC_LABEL_RULES order: the
# parser gives each canonical name to the first label matching its tokens, so
# e.g. "FFO FY1" must precede "P/FFO (FY1)" / "FFO (guidance FY1)".
FIELDS = [
    ("Stock price close", "PX_LAST", NO, 1, "Field", "Anchors the date axis for every other row."),
    ("Stock price open", "PX_OPEN", NO, 1, "Field", ""),
    ("Stock price low", "PX_LOW", NO, 1, "Field", ""),
    ("Stock price high", "PX_HIGH", NO, 1, "Field", ""),
    ("EPS FY1", "BEST_EPS", FY1, 1, "Field", "BEst consensus mean, fiscal year 1."),
    ("EPS FY2", "BEST_EPS", FY2, 1, "Field", ""),
    ("EBITDA FY1", "BEST_EBITDA", FY1, 1, "Field", "Millions."),
    ("EBITDA FY2", "BEST_EBITDA", FY2, 1, "Field", "Millions."),
    ("FFO FY1", "BEST_FFO", FY1, 1, "Verify", "Consensus FFO per share. Confirm the BEst FFO field name with FLDS <GO>."),
    ("FFO FY2", "BEST_FFO", FY2, 1, "Verify", ""),
    ("AFFO FY1", "BEST_AFFO", FY1, 1, "Verify", "Consensus AFFO per share. Confirm with FLDS <GO>."),
    ("AFFO FY2", "BEST_AFFO", FY2, 1, "Verify", ""),
    ("Sales FY1", "BEST_SALES", FY1, 1, "Field", "Millions."),
    ("Sales FY2", "BEST_SALES", FY2, 1, "Field", "Millions."),
    ("EPS LTM", "TRAIL_12M_EPS", NO, 1, "Field", ""),
    ("Sales LTM", "TRAIL_12M_NET_SALES", NO, 1, "Verify", "Millions."),
    ("EBITDA LTM", "TRAIL_12M_EBITDA", NO, 1, "Verify", "Millions."),
    ("FFO LTM", "", NO, 1, "Verify", "Trailing FFO per share — find the REIT FFO actuals field in FLDS <GO>."),
    ("AFFO LTM", "", NO, 1, "Verify", "Trailing AFFO per share — find in FLDS <GO>."),
    ("EPS FY0", "IS_EPS", NO, 1, "Verify", "Last reported fiscal-year EPS; periodic series is carried forward daily by the parser."),
    ("FFO FY0", "", NO, 1, "Verify", "Last reported fiscal-year FFO per share."),
    ("AFFO FY0", "", NO, 1, "Verify", "Last reported fiscal-year AFFO per share."),
    ("Dividend (current annualized)", "", NO, 1, "Verify", "Indicated annual dividend per share — search FLDS <GO> for 'indicated dividend'. Dividend Yield is derived from it."),
    ("Enterprise value", "CURR_ENTP_VAL", NO, 1, "Field", "Millions."),
    ("52 week high", "HIGH_52WEEK", NO, 1, "Field", "Derived from the high/close history if left blank."),
    ("52 week low", "LOW_52WEEK", NO, 1, "Field", ""),
    ("1 year price change %", "", NO, 1, "Derived", "From close, 252 trading days."),
    ("6 month price change %", "", NO, 1, "Derived", "From close, 126 trading days."),
    ("3 month price change %", "", NO, 1, "Derived", "From close, 63 trading days."),
    ("1 month price change %", "", NO, 1, "Derived", "From close, 21 trading days."),
    ("Short interest % of float", "SI_PERCENT_EQUITY_FLOAT", NO, 1, "Verify", "App stores percent (12.2 = 12.2%)."),
    ("Buy ratings", "TOT_BUY_REC", NO, 1, "Field", ""),
    ("Hold ratings", "TOT_HOLD_REC", NO, 1, "Field", ""),
    ("Sell ratings", "TOT_SELL_REC", NO, 1, "Field", ""),
    ("Bull %", "", NO, 1, "Derived", "Buy ÷ total ratings. (FactSet's version also counted Overweight.)"),
    ("Bear %", "", NO, 1, "Derived", "Sell ÷ total ratings."),
    ("EPS growth FY1", "", NO, 1, "Derived", "EPS FY1 ÷ EPS FY0 − 1."),
    ("EPS growth FY2", "", NO, 1, "Derived", "EPS FY2 ÷ EPS FY1 − 1."),
    ("FFO growth FY1", "", NO, 1, "Derived", ""),
    ("FFO growth FY2", "", NO, 1, "Derived", ""),
    ("AFFO growth FY1", "", NO, 1, "Derived", ""),
    ("AFFO growth FY2", "", NO, 1, "Derived", ""),
    ("EBITDA growth FY1", "", NO, 1, "Derived", ""),
    ("EBITDA growth FY2", "", NO, 1, "Derived", ""),
    ("% off 52 week high", "", NO, 1, "Derived", "Close ÷ 52-week high − 1."),
    ("% off 52 week low", "", NO, 1, "Derived", ""),
    ("P/E LTM", "PE_RATIO", NO, 1, "Field", ""),
    ("P/E FY2", "", NO, 1, "Derived", "Close ÷ EPS FY2."),
    ("P/S LTM", "PX_TO_SALES_RATIO", NO, 1, "Field", ""),
    ("P/S FY2", "BEST_PX_SALES_RATIO", FY2, 1, "Verify", ""),
    ("EV/EBITDA LTM", "", NO, 1, "Derived", "Enterprise value ÷ EBITDA LTM."),
    ("EV/EBITDA FY2", "", NO, 1, "Derived", ""),
    ("P/FFO LTM", "", NO, 1, "Derived", "Close ÷ FFO LTM."),
    ("P/FFO FY2", "", NO, 1, "Derived", "Close ÷ FFO FY2."),
    ("P/AFFO LTM", "", NO, 1, "Derived", ""),
    ("P/AFFO FY2", "", NO, 1, "Derived", ""),
    ("FFO yield LTM", "", NO, 1, "Derived", "FFO ÷ close (fraction)."),
    ("FFO yield FY2", "", NO, 1, "Derived", ""),
    ("AFFO yield LTM", "", NO, 1, "Derived", ""),
    ("AFFO yield FY2", "", NO, 1, "Derived", ""),
    ("Dividend yield", "", NO, 1, "Derived", "Dividend ÷ close (fraction)."),
    # ── Other metrics the app already carries (exact labels = app metric names) ──
    ("Volume (shares)", "PX_VOLUME", NO, 1, "Field", "New input: the 3M/6M average volume rows are derived from it."),
    ("Total ratings", "TOT_ANALYST_REC", NO, 1, "Field", "Derived as buy+hold+sell if left blank."),
    ("Overweight ratings", "", NO, 1, "None", "Bloomberg counts buy/hold/sell only."),
    ("Operating Income (consensus FY1)", "BEST_EBIT", FY1, 1, "Verify", "Millions."),
    ("Operating Income (consensus FY2)", "BEST_EBIT", FY2, 1, "Verify", ""),
    ("Operating Income (consensus NQ)", "BEST_EBIT", NQ, 1, "Verify", ""),
    ("EPS (consensus NQ)", "BEST_EPS", NQ, 1, "Verify", ""),
    ("Sales (consensus NQ)", "BEST_SALES", NQ, 1, "Verify", ""),
    ("EBITDA (consensus NQ)", "BEST_EBITDA", NQ, 1, "Verify", ""),
    ("Book value (consensus FY1)", "BEST_BPS", FY1, 1, "Verify", "Per share on Bloomberg — check it matches how FactSet reported it."),
    ("Book value (consensus FY2)", "BEST_BPS", FY2, 1, "Verify", ""),
    ("Dividend per share (consensus FY1)", "BEST_DPS", FY1, 1, "Field", ""),
    ("Dividend per share (consensus FY2)", "BEST_DPS", FY2, 1, "Field", ""),
    ("Free cash flow (consensus FY1)", "BEST_ESTIMATE_FCF", FY1, 1, "Verify", ""),
    ("Free cash flow (consensus FY2)", "BEST_ESTIMATE_FCF", FY2, 1, "Verify", ""),
    ("Return on assets (consensus FY1)", "BEST_ROA", FY1, 1, "Verify", ""),
    ("Return on assets (consensus FY2)", "BEST_ROA", FY2, 1, "Verify", ""),
    ("Return on equity (consensus FY1)", "BEST_ROE", FY1, 1, "Verify", ""),
    ("Return on equity (consensus FY2)", "BEST_ROE", FY2, 1, "Verify", ""),
    ("NAV per share (consensus FY1)", "BEST_NAV", FY1, 1, "Verify", ""),
    ("NAV per share (consensus FY2)", "BEST_NAV", FY2, 1, "Verify", ""),
    ("NAV per share (reported)", "", NO, 1, "Verify", "P / NAV is derived from it."),
    ("Sales (FY0)", "SALES_REV_TURN", NO, 1, "Verify", "Last reported fiscal year, millions."),
    ("Operating Income (FY0)", "IS_OPER_INC", NO, 1, "Verify", ""),
    ("EBITDA (FY0)", "EBITDA", NO, 1, "Verify", ""),
    ("Book value (FY0)", "", NO, 1, "Verify", ""),
    ("Tangible book value per share", "TANG_BOOK_VAL_PER_SH", NO, 1, "Verify", ""),
    ("Net Debt / EBITDA", "NET_DEBT_TO_EBITDA", NO, 1, "Verify", ""),
    ("Net Operating Income (NOI)", "", NO, 1, "Verify", ""),
    ("LTM Free Cash Flow (levered)", "", NO, 1, "Verify", ""),
    ("LTM Free Cash Flow (unlevered)", "", NO, 1, "Verify", ""),
    ("LTM Free Cash Flow per share", "", NO, 1, "Verify", ""),
    ("PEG ratio", "", NO, 1, "Verify", ""),
    ("Net interest income (FY0)", "", NO, 1, "Verify", "Banks / mortgage REITs."),
    ("Net interest income (LTM)", "", NO, 1, "Verify", ""),
    ("Net interest income (consensus FY1)", "", NO, 1, "Verify", ""),
    ("Net interest income (consensus FY2)", "", NO, 1, "Verify", ""),
    ("Loan loss provision", "", NO, 1, "Verify", ""),
    ("Total loans", "", NO, 1, "Verify", ""),
    ("FFO (guidance FY1)", "", NO, 1, "Verify", "Company guidance — Bloomberg carries it; find fields via FLDS <GO> 'guidance'."),
    ("EPS (guidance FY1)", "", NO, 1, "Verify", ""),
    ("AFFO (guidance FY1)", "", NO, 1, "Verify", ""),
    ("Sales (guidance FY1)", "", NO, 1, "Verify", ""),
    ("EBITDA (guidance FY1)", "", NO, 1, "Verify", ""),
    ("Implied cap rate", "", NO, 1, "None", "Comes from your implied-cap-rate workbook, not a data field."),
    ("EPRA NTA per share", "", NO, 1, "Verify", "European REIT (EPRA) metrics — check FLDS <GO> 'EPRA'."),
    ("EPRA Earnings per share (FY0)", "", NO, 1, "Verify", ""),
    ("EPRA LTV", "", NO, 1, "Verify", ""),
    # Derived from the rows above — kept so the app's column set is unchanged.
    ("Sales growth (FY1)", "", NO, 1, "Derived", ""),
    ("Sales growth (FY2)", "", NO, 1, "Derived", ""),
    ("Operating Income growth (FY1)", "", NO, 1, "Derived", ""),
    ("Operating Income growth (FY2)", "", NO, 1, "Derived", ""),
    ("Book growth (FY1)", "", NO, 1, "Derived", ""),
    ("Book growth (FY2)", "", NO, 1, "Derived", ""),
    ("P/E (FY0)", "", NO, 1, "Derived", ""),
    ("P/E (FY1)", "", NO, 1, "Derived", ""),
    ("P/FFO (FY0)", "", NO, 1, "Derived", ""),
    ("P/FFO (FY1)", "", NO, 1, "Derived", ""),
    ("P/AFFO (FY0)", "", NO, 1, "Derived", ""),
    ("P/AFFO (FY1)", "", NO, 1, "Derived", ""),
    ("P / Tangible book value (P/TBV)", "", NO, 1, "Derived", ""),
    ("P / NAV", "", NO, 1, "Derived", ""),
    ("EV/S (LTM)", "", NO, 1, "Derived", ""),
    ("EV/S (FY2)", "", NO, 1, "Derived", ""),
    ("3M Avg Daily Volume (shares)", "", NO, 1, "Derived", "63-day mean of Volume (shares)."),
    ("6M Avg Daily Volume (shares)", "", NO, 1, "Derived", ""),
    ("3M Avg Daily Dollar Volume ($)", "", NO, 1, "Derived", "Average volume × close."),
    ("6M Avg Daily Dollar Volume ($)", "", NO, 1, "Derived", ""),
]
EVENTS = [
    ("Ex dividend dates", "DVD_HIST_ALL", "Verify", "BDS table; the parser reads its Ex-Date column."),
    ("Earnings report dates", "EARN_ANN_DT_TIME_HIST_WITH_EPS", "Verify", "BDS table; the parser reads its Announcement Date column."),
]

# FactSet-style suffix → Bloomberg exchange code. Unsuffixed = US.
EXCH = {"GB": "LN", "DE": "GY", "FR": "FP", "IT": "IM", "NL": "NA", "SE": "SS", "BE": "BB", "ES": "SM",
        "CH": "SW", "IE": "ID", "FI": "FH", "NO": "NO", "DK": "DC", "CA": "CN", "AU": "AU", "JP": "JT",
        "HK": "HK", "SG": "SP", "IN": "IN"}


def bbg_security(ticker):
    m = re.match(r"^(.+)-([A-Z]{2})$", ticker)
    base, code = (m.group(1), EXCH.get(m.group(2), m.group(2))) if m else (ticker, "US")
    return f"{base.replace('.', '/')} {code} Equity"


def xll(fn, *args):
    # Excel stores add-in (XLL) functions as _xll.NAME in the file.
    return f"=_xll.{fn}({','.join(args)})"


def build(tickers, out_path):
    wb = Workbook()

    # ── README ──
    ws = wb.active
    ws.title = "README"
    lines = [
        ("Bloomberg workbook for the REIT Viz app", FH),
        (f"Generated {date.today().isoformat()} by scripts/build-bloomberg-template.py — {len(tickers)} tickers.", F),
        ("", F),
        ("How to use", FB),
        ("1. Open on a machine with a Bloomberg Terminal logged in and the Bloomberg Excel add-in enabled.", F),
        ("2. Settings: set the start date (and end date if you don't want today).", F),
        ("3. Field Map: work through the 'Verify' rows with FLDS <GO> — fix or fill the Bloomberg field (yellow column B). Every ticker sheet reads the field from here;", F),
        ("   a Verify row with no field yet just shows an error on the ticker sheets until you fill it in, which is harmless.", F),
        ("4. Bloomberg ribbon → Refresh Workbook. Wait until no cell shows 'Requesting Data…'.", F),
        ("5. Save as .xlsx (or .xlsm). The saved values are what the app reads — it does not need Bloomberg.", F),
        ("6. In the app: Data Manager → upload the file (Replace or Merge). Sheets named <TICKER>_bbg are recognised automatically.", F),
        ("", F),
        ("Legend", FB),
        ("Yellow cells = inputs you may edit. Blue text = typed-in values. Green text = pulled from another sheet. Everything else is formulas.", F),
        ("Field Map status: Field = standard Bloomberg field · Verify = best guess, confirm with FLDS · Derived = the app computes it, no pull needed · None = no Bloomberg equivalent.", F),
        ("", F),
        ("Important", FB),
        ("• Bloomberg meters Excel downloads per terminal. Full daily history for every ticker × field is a very large pull and can hit your terminal's data limits — do the first", F),
        ("  backfill in batches (e.g. a slice of ticker sheets per day, or a later start date) and ask your Bloomberg rep about limits. Automated/shared refresh is what Bloomberg Data License is for.", F),
        ("• Daily refresh: do ONE full-history upload first (Merge or Replace), then for daily updates set Settings → Start date to =TODAY()-14 and upload with", F),
        ("  Data Manager → 'Update Dates'. That mode overwrites only the dates in the file and keeps all older history — a tiny Bloomberg pull each day.", F),
        ("  (Merge / Replace uploads replace each ticker's whole history, so never use them with a short-window file.)", F),
        ("• Licensing: terminal data is generally for the licensed user. Don't put the refreshed file or the app's data anywhere others can reach without checking your Bloomberg agreement.", F),
        ("• UK (LN) lines price in pence (GBp). Keep price and per-share estimates in the same currency unit so derived multiples stay right.", F),
        ("• If formulas show #NAME? after opening: the add-in wasn't loaded. Enable it, then Find & Replace '_xll.' with nothing (Formulas) to re-enter them.", F),
        ("• Tickerlist columns C–H keep the app's current classifications so baskets, overrides and saved filters keep working. Bloomberg BICS/GICS are in cols K–O for reference.", F),
        ("• Adding a ticker: re-run the build script with the new ticker in tickers.json (or copy a _bbg sheet and change B1/B2).", F),
        ("", F),
        ("Sheet layout (parse-workbook.py 'Bloomberg layout')", FB),
        ("<TICKER>_bbg: B1 Bloomberg security · B2 app ticker · B3/B4 start/end. Row 6 = metric label, row 7 = Bloomberg field, row 8 = BDH formula (dates + values downward). Blocks are 3 columns wide.", F),
    ]
    for i, (text, font) in enumerate(lines, start=1):
        c = ws.cell(row=i, column=1, value=text)
        c.font = font
    ws.column_dimensions["A"].width = 180

    # ── Settings ──
    st = wb.create_sheet("Settings")
    st["A1"], st["A1"].font = "Settings", FH
    st["A3"], st["B3"] = "Setting", "Value"
    st["C3"] = "Notes"
    for c in ("A3", "B3", "C3"):
        st[c].font = FB
    st["A4"], st["B4"] = "Start date", date(2010, 1, 1)
    st["C4"] = "First date requested for every BDH. Full backfill: 2010-01-01. Daily refresh: =TODAY()-14, uploaded with Data Manager → Update Dates."
    st["A5"], st["B5"] = "End date", "=TODAY()"
    st["C5"] = "Leave as =TODAY() for a full refresh."
    for r in (4, 5):
        st[f"A{r}"].font = F
        st[f"B{r}"].font = FBLUE if r == 4 else F
        st[f"B{r}"].fill = YELLOW
        st[f"B{r}"].number_format = "yyyy-mm-dd"
        st[f"C{r}"].font = F
    st["B4"].comment = Comment("Input. Earlier start = more history but a bigger Bloomberg pull.", "build script")
    st.column_dimensions["A"].width = 14
    st.column_dimensions["B"].width = 14
    st.column_dimensions["C"].width = 80

    # ── Field Map ──
    fm = wb.create_sheet("Field Map")
    hdr = ["App metric label", "Bloomberg field", "Override name", "Override value", "Scale", "Status", "Notes"]
    for j, h in enumerate(hdr, start=1):
        c = fm.cell(row=1, column=j, value=h)
        c.font, c.fill = FB, GREY
    fm_row = {}
    all_rows = [(l, f, o, s, st_, n) for (l, f, o, s, st_, n) in FIELDS] + \
               [(l, f, NO, 1, st_, n) for (l, f, st_, n) in EVENTS]
    for i, (label, field, (oname, oval), scale, status, note) in enumerate(all_rows, start=2):
        fm_row[label] = i
        vals = [label, field or None, oname, oval, scale, status, note]
        for j, v in enumerate(vals, start=1):
            c = fm.cell(row=i, column=j, value=v)
            c.font = F
        for j in (2, 3, 4, 5):
            fm.cell(row=i, column=j).fill = YELLOW
            fm.cell(row=i, column=j).font = FBLUE
        fm.cell(row=i, column=6).fill = STATUS_FILL[status]
    for col, w in zip("ABCDEFG", (38, 30, 24, 14, 8, 9, 95)):
        fm.column_dimensions[col].width = w
    fm.freeze_panes = "A2"
    fm["E1"].comment = Comment("Multiplier the app applies to this field's values (e.g. 0.01 turns a percent into a fraction). 1 = as pulled.", "build script")

    # ── Tickerlist (cols A–H = parse-workbook.py layout) ──
    tl = wb.create_sheet("Tickerlist")
    th = ["Ticker", "Name", "Economy", "Sector", "Subsector", "Industry Group", "Industry", "Subindustry",
          "Bloomberg security", "", "BICS L1 sector", "BICS L2 industry group", "BICS L3 industry",
          "BICS L4 sub-industry", "GICS sub-industry"]
    for j, h in enumerate(th, start=1):
        if h:
            c = tl.cell(row=1, column=j, value=h)
            c.font, c.fill = FB, GREY
    ref_fields = ["BICS_LEVEL_1_SECTOR_NAME", "BICS_LEVEL_2_INDUSTRY_GROUP_NAME", "BICS_LEVEL_3_INDUSTRY_NAME",
                  "BICS_LEVEL_4_SUB_INDUSTRY_NAME", "GICS_SUB_INDUSTRY_NAME"]
    for i, t in enumerate(tickers, start=2):
        vals = [t["ticker"], t.get("name", ""), t.get("economy", ""), t.get("sector", ""), t.get("subsector", ""),
                t.get("industryGroup", ""), t.get("industry", ""), t.get("subindustry", "")]
        for j, v in enumerate(vals, start=1):
            c = tl.cell(row=i, column=j, value=v)
            c.font = FBLUE
        c = tl.cell(row=i, column=9, value=bbg_security(t["ticker"]))
        c.font, c.fill = FBLUE, YELLOW
        for k, fld in enumerate(ref_fields):
            c = tl.cell(row=i, column=11 + k, value=xll("BDP", f"$I{i}", f'"{fld}"'))
            c.font = F
    tl.cell(row=1, column=9).comment = Comment(
        "Input. Generated from the app ticker (no suffix = US, -GB = LN, …). Fix any that Bloomberg doesn't recognise — the ticker sheets read it from here.",
        "build script")
    tl.cell(row=1, column=11).comment = Comment(
        "Reference only (Verify field names with FLDS). The app reads classifications from C–H.", "build script")
    for col, w in zip("ABCDEFGHIJKLMNO", (10, 34, 14, 14, 26, 22, 22, 30, 20, 2, 22, 26, 26, 30, 30)):
        tl.column_dimensions[col].width = w
    tl.freeze_panes = "B2"

    # ── One sheet per ticker ──
    blocks = [(l, f, o, st_) for (l, f, o, _s, st_, _n) in FIELDS] + [(l, f, None, st_) for (l, f, st_, _n) in EVENTS]
    for i, t in enumerate(tickers, start=2):
        sym = t["ticker"]
        sh = wb.create_sheet(f"{sym}_bbg"[:31])
        head = [("Bloomberg security", f"=Tickerlist!$I${i}", FGREEN), ("App ticker", sym, FBLUE),
                ("Start date", "=Settings!$B$4", FGREEN), ("End date", "=Settings!$B$5", FGREEN)]
        for r, (lab, val, font) in enumerate(head, start=1):
            sh.cell(row=r, column=1, value=lab).font = FB
            c = sh.cell(row=r, column=2, value=val)
            c.font = font
            if r >= 3:
                c.number_format = "yyyy-mm-dd"
        sh.cell(row=6, column=1, value="Metric →").font = FB
        sh.cell(row=7, column=1, value="Field →").font = FB
        sh.cell(row=8, column=1, value="Data ↓").font = FB
        col = 2
        for label, field, ovr, status in blocks:
            r = fm_row[label]
            h = sh.cell(row=6, column=col, value=label)
            h.font = FB
            h.fill = STATUS_FILL[status]
            sh.cell(row=7, column=col, value=f"=IF('Field Map'!$B${r}=\"\",\"\",'Field Map'!$B${r})").font = FGREEN
            fcell = f"'Field Map'!$B${r}"
            if ovr is None:  # event block
                sh.cell(row=8, column=col, value=xll("BDS", "$B$1", fcell, '"Headers=Y"')).font = F
                width = 8
            else:
                # Verify rows get the formula even with no field yet: it errors
                # harmlessly (the parser skips non-numeric cells) until a field is
                # typed into the Field Map, then works without a rebuild.
                if field or status == "Verify":
                    args = ["$B$1", fcell, "$B$3", "$B$4"]
                    if ovr[0]:
                        args += [f"'Field Map'!$C${r}", f"'Field Map'!$D${r}"]
                    sh.cell(row=8, column=col, value=xll("BDH", *args)).font = F
                else:
                    sh.cell(row=8, column=col,
                            value="(derived by the app)" if status == "Derived" else "(no field yet — see Field Map)").font = Font(name=FONT, size=9, italic=True, color="808080")
                width = 3
            sh.cell(row=8, column=col).alignment = Alignment(wrap_text=False)
            sh.column_dimensions[get_column_letter(col)].width = 11
            sh.column_dimensions[get_column_letter(col + 1)].width = 11
            col += width
        sh.column_dimensions["A"].width = 18
        sh.freeze_panes = "B9"

    wb.save(out_path)
    return len(tickers), len(FIELDS)


if __name__ == "__main__":
    if len(sys.argv) < 3:
        print(__doc__)
        sys.exit(1)
    tickers = json.load(open(sys.argv[1], encoding="utf-8"))
    if "--limit" in sys.argv:
        tickers = tickers[: int(sys.argv[sys.argv.index("--limit") + 1])]
    n, f = build(tickers, sys.argv[2])
    print(f"Wrote {sys.argv[2]}: {n} ticker sheets × {f} metric blocks")
