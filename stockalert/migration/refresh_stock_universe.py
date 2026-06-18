#!/usr/bin/env python3
"""Refresh stock_metadata from a FactSet Universal Screen Excel export.

This builds a staging CSV from the screen: it converts FactSet FDS tickers
(e.g. "2330-TW", "700-HK", "NVDA-US") to the FMP symbol format used in
stock_metadata ("2330.TW", "0700.HK", "NVDA"), maps the columns, dedups by
symbol, and writes a CSV ready to load via the companion SQL.

The conversion mirrors src/utils/utils.py:get_fmp_ticker (country/region ->
exchange suffix, 4-digit zero-pad for HK/JP/TW/etc., dual-class and Turkish .E
handling) and is kept in sync with the Go ingestion and the hourly_prices
timezone map.

Workflow (the SQL upsert is ADD + UPDATE only; it never removes rows and
preserves ETFs, plus each existing row's exchange/country/asset_type/raw_payload):

    # 1. Build the staging CSV (optionally report add/update counts)
    python migration/refresh_stock_universe.py "GLOBAL UNIVERSE.xlsx" \
        --out-csv stage.csv [--db-symbols db_symbols.txt]

    # 2. Load it (Postgres in Docker, exposed as container stockalert-postgres)
    docker cp stage.csv stockalert-postgres:/tmp/stage.csv
    docker exec -i stockalert-postgres sh -c \
        'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < migration/refresh_stock_universe.sql

Removals (symbols in the DB but not in the screen) are intentionally NOT handled
here; do them as a reviewed, separate pass.
"""
import argparse
import sys

import pandas as pd

if sys.platform == "win32":
    import codecs

    sys.stdout = codecs.getwriter("utf-8")(sys.stdout.buffer, "strict")

# FactSet region code -> FMP exchange suffix (US = bare).
SUFFIX = {
    "US": "", "GB": ".L", "UK": ".L", "CA": ".TO", "AU": ".AX", "JP": ".T",
    "DE": ".DE", "FR": ".PA", "ES": ".MC", "IT": ".MI", "CH": ".SW", "NL": ".AS",
    "BE": ".BR", "SE": ".ST", "NO": ".OL", "DK": ".CO", "FI": ".HE", "AT": ".VI",
    "PT": ".LS", "IE": ".IR", "GR": ".AT", "PL": ".WA", "CZ": ".PR", "HU": ".BD",
    "RO": ".BU", "TR": ".IS", "ZA": ".JO", "SG": ".SI", "IN": ".NS", "KR": ".KS",
    "TW": ".TW", "TH": ".BK", "ID": ".JK", "MY": ".KL", "PH": ".PS", "VN": ".VN",
    "NZ": ".NZ", "SA": ".SR", "AE": ".DU", "BR": ".SA", "MX": ".MX", "AR": ".BA",
    "CL": ".SN", "CO": ".CN", "PE": ".LM", "HK": ".HK",
}
# Exchanges whose numeric codes are zero-padded to 4 digits in FMP.
PAD = {"MY", "HK", "JP", "KR", "TW", "TH", "ID", "PH"}

# stock_metadata column -> FactSet screen column.
COLS = {
    "name": "Name", "isin": "ISIN Symbol", "exchange": "Stock Exchange",
    "country": "Nation", "closing_price": "Closing Price",
    "market_value": "Market Value", "sales": "Sales",
    "avg_daily_volume": "Average Daily Volume",
    "rbics_economy": "RBICS Economy", "rbics_sector": "FR RBICS Name Sector",
    "rbics_subsector": "FR RBICS Name Subsector",
    "rbics_industry_group": "FR RBICS Name Industry Group",
    "rbics_industry": "FR RBICS Name Industry",
    "rbics_subindustry": "FR RBICS Name Subindustry",
}


def to_fmp(fds: str) -> str:
    """Convert a FactSet FDS ticker (e.g. '2330-TW') to the FMP symbol format."""
    fds = str(fds).strip()
    if "-" not in fds:
        return fds
    base, reg = fds.rsplit("-", 1)
    if reg not in SUFFIX:
        return fds.replace("-", ".")
    suf = SUFFIX[reg]
    if suf == "":
        # US: dual-class shares use a hyphen in FMP (BRK.B -> BRK-B, MOG.A -> MOG-A);
        # strip the FactSet ".EQ" equity-line indicator (COMP.EQ -> COMP). Mirrors
        # src/utils/utils.py:get_fmp_ticker. SPAC unit ".UT" symbols are left as-is
        # (FMP has no equivalent; stripping would collide with an unrelated ticker).
        if "." in base:
            parts = base.rsplit(".", 1)
            if len(parts) == 2 and len(parts[1]) == 1 and parts[1].isalpha():
                return f"{parts[0]}-{parts[1]}"
            if base.endswith(".EQ"):
                return base[:-3]
        return base
    if reg in ("SE", "DK", "NO", "FI", "CA") and "." in base:
        parts = base.rsplit(".", 1)
        if len(parts) == 2 and len(parts[1]) in (1, 2) and parts[1].isalpha():
            base = f"{parts[0]}-{parts[1]}"  # dual class: VOLV.B -> VOLV-B
        elif base.endswith(".UT"):
            base = base[:-3]  # Canadian unit trust
    if reg == "TR" and base.endswith(".E"):
        base = base[:-2]  # Turkish equity-class indicator
    if base.isdigit() and reg in PAD:
        base = base.zfill(4)
    return f"{base}{suf}"


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("xlsx", help="FactSet Universal Screen .xlsx export")
    ap.add_argument("--out-csv", required=True, help="staging CSV to write")
    ap.add_argument("--db-symbols", help="optional file of current DB symbols (one per line) for an add/update report")
    ap.add_argument("--header", type=int, default=4, help="0-based header row in the screen (default 4)")
    args = ap.parse_args()

    df = pd.read_excel(args.xlsx, header=args.header, dtype=str)
    df = df[df["FDS Ticker Symbol"].notna()].copy()
    df["symbol"] = df["FDS Ticker Symbol"].map(to_fmp)

    out = pd.DataFrame({"symbol": df["symbol"]})
    for db_col, xl_col in COLS.items():
        out[db_col] = df[xl_col] if xl_col in df.columns else None
    out["asset_type"] = "Stock"
    out["data_source"] = "FactSet Universal Screen"

    before = len(out)
    out = out.drop_duplicates(subset="symbol", keep="first")
    for col in ("closing_price", "market_value", "sales", "avg_daily_volume"):
        out[col] = pd.to_numeric(out[col], errors="coerce")

    out.to_csv(args.out_csv, index=False, encoding="utf-8")
    print(f"rows={len(out)} (deduped {before - len(out)}) -> {args.out_csv}")

    if args.db_symbols:
        db = {l.strip() for l in open(args.db_symbols, encoding="utf-8") if l.strip()}
        sym = set(out["symbol"])
        print(f"new(insert)={len(sym - db)} existing(update)={len(sym & db)} "
              f"in_db_not_in_screen(left untouched)={len(db - sym)}")


if __name__ == "__main__":
    main()
