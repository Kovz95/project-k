import sys, datetime, openpyxl
wb = openpyxl.Workbook(); wb.remove(wb.active)
days = [datetime.date(2026,1,2)+datetime.timedelta(d) for d in range(40)]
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
