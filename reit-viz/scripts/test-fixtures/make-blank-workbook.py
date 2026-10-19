"""A workbook with no data sheets at all (one empty "Notes" sheet).
Used by verify-data-modes.mjs: a Replace with it must be refused in either mode."""
import sys, openpyxl
wb = openpyxl.Workbook(); wb.active.title = "Notes"; wb.active.cell(1, 1, "nothing here")
wb.save(sys.argv[1]); print("saved", sys.argv[1])
