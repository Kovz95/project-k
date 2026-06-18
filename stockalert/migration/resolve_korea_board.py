#!/usr/bin/env python3
"""Fix KOSPI/KOSDAQ FMP suffixes in a Korea staging CSV.

refresh_stock_universe.py maps every FactSet "-KR" ticker to the ".KS" (KOSPI)
suffix because the FactSet screen labels both boards "KOREA" and gives no board.
FMP, however, uses ".KS" for the Korea Exchange (KOSPI) and ".KQ" for KOSDAQ, so
KOSDAQ names need their suffix flipped or their prices never fetch.

This reads the staging CSV produced by refresh_stock_universe.py, pulls FMP's
authoritative KSC (KOSPI / ".KS") and KOE (KOSDAQ / ".KQ") symbol universes once,
and rewrites each row's `symbol` to the suffix FMP actually lists it under
(keyed on the bare numeric code). Codes FMP lists on neither board are left as
".KS" and reported so they can be reviewed (delisted, pre-IPO, or non-KR rows).

    FMP_API_KEY=... python migration/resolve_korea_board.py migration/korea_stage.csv

Idempotent: re-running on an already-resolved CSV is a no-op.
"""
import argparse
import csv
import json
import os
import sys
import urllib.request

FMP_BASE = "https://financialmodelingprep.com/api/v3/symbol"
# FMP exchange code -> FMP symbol suffix.
BOARDS = {"KSC": ".KS", "KOE": ".KQ"}


def fetch_board(exchange: str, api_key: str) -> list[str]:
    url = f"{FMP_BASE}/{exchange}?apikey={api_key}"
    with urllib.request.urlopen(url, timeout=60) as resp:
        data = json.load(resp)
    return [row["symbol"] for row in data if row.get("symbol")]


def base_code(symbol: str) -> str:
    """Strip a trailing .KS/.KQ (or any suffix) to the bare listing code."""
    return symbol.split(".", 1)[0]


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("csv", help="staging CSV from refresh_stock_universe.py (rewritten in place)")
    ap.add_argument("--api-key", default=os.environ.get("FMP_API_KEY"), help="FMP API key (or FMP_API_KEY env)")
    args = ap.parse_args()
    if not args.api_key:
        print("ERROR: no FMP API key (set FMP_API_KEY or pass --api-key)", file=sys.stderr)
        return 2

    # code -> correct FMP suffix. KOE (KOSDAQ) wins if a code somehow appears on both.
    code_to_suffix: dict[str, str] = {}
    for exch, suffix in BOARDS.items():
        syms = fetch_board(exch, args.api_key)
        for s in syms:
            code_to_suffix[base_code(s)] = suffix
        print(f"{exch} ({suffix}): {len(syms)} symbols")

    with open(args.csv, newline="", encoding="utf-8") as f:
        reader = csv.DictReader(f)
        rows = list(reader)
        fields = reader.fieldnames or []

    flipped = 0
    unresolved: list[str] = []
    for r in rows:
        code = base_code(r["symbol"])
        suffix = code_to_suffix.get(code)
        if suffix is None:
            unresolved.append(r["symbol"])
            continue
        new_symbol = f"{code}{suffix}"
        if new_symbol != r["symbol"]:
            flipped += 1
        r["symbol"] = new_symbol

    with open(args.csv, "w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=fields)
        writer.writeheader()
        writer.writerows(rows)

    kospi = sum(1 for r in rows if r["symbol"].endswith(".KS"))
    kosdaq = sum(1 for r in rows if r["symbol"].endswith(".KQ"))
    print(f"rows={len(rows)} -> .KS(KOSPI)={kospi} .KQ(KOSDAQ)={kosdaq} flipped_to_KQ={flipped}")
    if unresolved:
        print(f"WARNING: {len(unresolved)} code(s) not found on KSC or KOE (left as-is): "
              + ", ".join(unresolved[:40]) + ("..." if len(unresolved) > 40 else ""))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
