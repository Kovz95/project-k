# usage: make-factset-workbook.py out.xlsx [start YYYY-MM-DD] [calendar days]
# Default: 40 days from 2026-01-02. The fundamentals suite asks for a multi-year
# axis so report dates from 2023-2025 land on it.
import sys, datetime, openpyxl
wb = openpyxl.Workbook(); wb.remove(wb.active)
start = datetime.date.fromisoformat(sys.argv[2]) if len(sys.argv) > 2 else datetime.date(2026,1,2)
ndays = int(sys.argv[3]) if len(sys.argv) > 3 else 40
days = [start+datetime.timedelta(d) for d in range(ndays)]
days = [d for d in days if d.weekday()<5]
for t, base in (("AAA", 50.0), ("BBB", 20.0)):
    ws = wb.create_sheet(f"{t}-US_mktdata")
    ws.cell(1,1,"Ticker"); ws.cell(1,2,f"{t}-US")
    ws.cell(8,1,"Date")
    for i,d in enumerate(days): ws.cell(8,2+i,d)
    for r,(lab,mult) in enumerate((("Stock Price Close",1.0),("Stock Price Open",0.99),("Stock Price High",1.01),("Stock Price Low",0.98),("EPS FY1",0.05)), start=9):
        ws.cell(r,1,lab)
        for i in range(len(days)): ws.cell(r,2+i, round(base*mult*(1+0.002*i),4))
tl = wb.create_sheet("Tickerlist")
tl.append(["Ticker","Name","Economy","Sector","Subsector","Industry Group","Industry","Sub-Industry"])
tl.append(["AAA-US","Alpha Test REIT","Finance","Real Estate","REITs","Equity REITs","Equity REITs","Office REITs"])
tl.append(["BBB-US","Beta Test REIT","Finance","Real Estate","REITs","Equity REITs","Equity REITs","Retail REITs"])
wb.save(sys.argv[1]); print("saved", sys.argv[1])
