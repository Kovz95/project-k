import sys, datetime, openpyxl
wb = openpyxl.Workbook(); wb.remove(wb.active)
for t, base in (("ZZA", 40.0), ("ZZB", 15.0)):
    ws = wb.create_sheet(t)
    ws.cell(9,2,"Ticker"); ws.cell(9,3,f"{t} US Equity")
    ws.cell(9,5,"BICS L1 Sector"); ws.cell(9,6,"Real Estate")
    ws.cell(10,5,"BICS L2 Industry Group"); ws.cell(10,6,"Real Estate")
    ws.cell(11,5,"BICS L3 Industry"); ws.cell(11,6,"REITs")
    ws.cell(12,5,"BICS L4 Sub-Industry"); ws.cell(12,6,"Office REITs")
    for c,h in enumerate(("#date","#close","#px_open","#px_high","#px_low","#eps_fy1"), start=2): ws.cell(14,c,h)
    for i in range(40):
        d = datetime.date(2026,1,1)+datetime.timedelta(i)
        p = base*(1+0.002*i)
        vals = (d,p,p*0.99,p*1.01,p*0.98,base*0.05)
        if t == "ZZB" and i >= 5: vals = (d,None,None,None,None,None)  # closes stop: looks delisted
        for c,v in enumerate(vals, start=2): ws.cell(15+i,c,v)
wb.save(sys.argv[1]); print("saved")
