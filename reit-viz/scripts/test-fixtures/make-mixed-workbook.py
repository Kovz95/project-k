"""A MARKET workbook that also carries fundamentals sheets: the FactSet market
fixture's sheets plus the fundamentals fixture's company sheets in one file
(docs/fundamentals-parser-plan.md — the market upload runs the fundamentals
parser over the same file). Cell values, column-A indents and % number
formats are copied so the fundamentals sheets parse exactly like the
stand-alone fixture.

usage: make-mixed-workbook.py <market.xlsx> <fundamentals.xlsx> <out.xlsx>
"""
import copy
import sys

import openpyxl


def main(market, fundamentals, out):
    wb = openpyxl.load_workbook(market)
    src = openpyxl.load_workbook(fundamentals)
    for ws in src.worksheets:
        if ws.title.lower() == "cover":
            continue
        dst = wb.create_sheet(ws.title)
        for row in ws.iter_rows():
            for c in row:
                if c.value is None:
                    continue
                d = dst.cell(c.row, c.column, c.value)
                d.number_format = c.number_format
                if c.alignment and c.alignment.indent:
                    d.alignment = copy.copy(c.alignment)
    wb.save(out)
    print("saved", out, "sheets:", wb.sheetnames)


if __name__ == "__main__":
    main(*sys.argv[1:4])
