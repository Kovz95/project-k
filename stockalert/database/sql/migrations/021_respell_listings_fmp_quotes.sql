-- Data change requested 2026-12-05 (reit-viz/docs/universe-sync-plan.md, Step B):
-- make every stock listing the alert database holds one FMP can price, so the
-- price database and viz's Global Universe list the same companies.
--
-- Prod had 752 stock listings with no daily bar at all (checked 2026-12-05).
-- Their symbols came from the FactSet screen loader (migration/refresh_stock_universe.py,
-- 2026-06-16), whose spellings FMP doesn't use for some markets. Each listing
-- below was looked up on FMP by ISIN and by spelling, and its new symbol is the
-- one FMP quoted that day on the same exchange:
--
--   * 224 BSE India names were stored as BSE codes (500002.NS), which FMP doesn't
--     know: now FMP's BSE symbols (ABB.BO), or NSE's where FMP has no BSE quote
--     (10, which move to NSE INDIA).
--   * 23 Toronto unit trusts: -UT.TO → -UN.TO (AP-UN.TO).
--   * 5 Iceland names: .IS → .IC (.IS is Istanbul on FMP).
--   * BT.A.L → BT-A.L; Santiago classes AGUAS.A.SN → AGUAS-A.SN, SQM.B.SN → SQM-B.SN;
--     two Korean names FMP quotes on KOSPI (.KQ → .KS); one Taiwan TPEx name
--     (.TW → .TWO); two renamed companies (AVARDA.ST → TFBANK.ST, BYLOT.AT → INLOT.AT).
--
-- The same list is reit-viz/shared/alertSymbolRespellings.json, which viz reads
-- so its Global Universe rows still find these listings (a test keeps the two
-- equal). A new symbol with stored bars (BT-A.L, FESTI.IC and ISB.IC had history
-- from before the screen loader renamed them) gets it back; the others get the
-- full download on their next daily run, like any new listing.
--
-- Also:
--   * Retires 10 listings FMP carries no prices for, and never had a bar: 5
--     Bucharest (.BU), KOEI.HR (Zagreb), GR6.BG (Sofia), NLBR.SI (Ljubljana; .SI is
--     Singapore on FMP), LIVEPOLC.1.MX (FMP has only its US OTC line) and ARION.IS.
--     viz keeps them in the Global Universe, priced from Yahoo where it can.
--   * Lists GOLD, Gold.com, Inc. (NYSE). Migration 012 moved the old GOLD row to
--     the ASX ETF it really was, so the NYSE company was never listed. FMP's GOLD
--     history is Gold.com's (formerly A-Mark).
--
-- The other zero-bar listings (241 Korean names FMP doesn't carry, kept on
-- purpose when Korea was loaded; 166 Istanbul; a few elsewhere) stay as they are.
--
-- Alerts and portfolio entries follow a respelled listing, as in migration 012
-- (prod had none on any of these on 2026-12-05). A listing is respelled only while
-- the old symbol is listed and the new one isn't, and retired only while it has
-- no bar, alert or portfolio entry, so this never fails and is safe to re-run.

DROP TABLE IF EXISTS pg_temp.listing_respell;
CREATE TEMP TABLE listing_respell (
    old_symbol   TEXT PRIMARY KEY,
    new_symbol   TEXT NOT NULL,
    new_exchange TEXT
) ON COMMIT DROP;

INSERT INTO listing_respell (old_symbol, new_symbol, new_exchange) VALUES
    ('0126Z0.KQ', '0126Z0.KS', NULL),
    ('278470.KQ', '278470.KS', NULL),
    ('500002.NS', 'ABB.BO', NULL),
    ('500008.NS', 'ARE&M.BO', NULL),
    ('500033.NS', 'FORCEMOT.BO', NULL),
    ('500034.NS', 'BAJFINANCE.BO', NULL),
    ('500049.NS', 'BEL.BO', NULL),
    ('500086.NS', 'EXIDEIND.BO', NULL),
    ('500087.NS', 'CIPLA.BO', NULL),
    ('500093.NS', 'CGPOWER.BO', NULL),
    ('500103.NS', 'BHEL.BO', NULL),
    ('500104.NS', 'HINDPETRO.BO', NULL),
    ('500106.NS', 'IFCI.BO', NULL),
    ('500109.NS', 'MRPL.BO', NULL),
    ('500110.NS', 'CHENNPETRO.BO', NULL),
    ('500112.NS', 'SBIN.BO', NULL),
    ('500113.NS', 'SAIL.BO', NULL),
    ('500114.NS', 'TITAN.BO', NULL),
    ('500124.NS', 'DRREDDY.BO', NULL),
    ('500163.NS', 'GODFRYPHLP.BO', NULL),
    ('500180.NS', 'HDFCBANK.BO', NULL),
    ('500182.NS', 'HEROMOTOCO.BO', NULL),
    ('500183.NS', 'HFCL.BO', NULL),
    ('500184.NS', 'HSCL.BO', NULL),
    ('500188.NS', 'HINDZINC.BO', NULL),
    ('500209.NS', 'INFY.BO', NULL),
    ('500247.NS', 'KOTAKBANK.BO', NULL),
    ('500251.NS', 'TRENT.BO', NULL),
    ('500285.NS', 'SPICEJET.BO', NULL),
    ('500295.NS', 'VEDL.BO', NULL),
    ('500300.NS', 'GRASIM.BO', NULL),
    ('500312.NS', 'ONGC.BO', NULL),
    ('500325.NS', 'RELIANCE.BO', NULL),
    ('500331.NS', 'PIDILITIND.BO', NULL),
    ('500368.NS', 'PATANJALI.BO', NULL),
    ('500400.NS', 'TATAPOWER.BO', NULL),
    ('500411.NS', 'THERMAX.BO', NULL),
    ('500440.NS', 'HINDALCO.BO', NULL),
    ('500469.NS', 'FEDERALBNK.BO', NULL),
    ('500470.NS', 'TATASTEEL.BO', NULL),
    ('500477.NS', 'ASHOKLEY.BO', NULL),
    ('500480.NS', 'CUMMINSIND.BO', NULL),
    ('500493.NS', 'BHARATFORG.BO', NULL),
    ('500510.NS', 'LT.BO', NULL),
    ('500520.NS', 'M&M.BO', NULL),
    ('500547.NS', 'BPCL.BO', NULL),
    ('500570.NS', 'TATAMOTORS.BO', NULL),
    ('500620.NS', 'GESHIP.BO', NULL),
    ('500696.NS', 'HINDUNILVR.BO', NULL),
    ('500790.NS', 'NESTLEIND.BO', NULL),
    ('500800.NS', 'TATACONSUM.BO', NULL),
    ('500820.NS', 'ASIANPAINT.BO', NULL),
    ('500825.NS', 'BRITANNIA.BO', NULL),
    ('500850.NS', 'INDHOTEL.BO', NULL),
    ('500875.NS', 'ITC.BO', NULL),
    ('501423.NS', 'SHAILY.BO', NULL),
    ('502355.NS', 'BALKRISIND.BO', NULL),
    ('503806.NS', 'SRF.BO', NULL),
    ('505200.NS', 'EICHERMOT.BO', NULL),
    ('505537.NS', 'ZEEL.BO', NULL),
    ('507685.NS', 'WINPRO.BO', NULL),
    ('508869.NS', 'APOLLOHOSP.BO', NULL),
    ('511034.NS', 'JINDRILL.BO', NULL),
    ('511218.NS', 'SHRIRAMFIN.BO', NULL),
    ('511243.NS', 'CHOLAFIN.BO', NULL),
    ('512068.NS', 'DECNGOLD.BO', NULL),
    ('512455.NS', 'LLOYDSME.BO', NULL),
    ('512599.NS', 'ADANIENT.BO', NULL),
    ('513599.NS', 'HINDCOPPER.BO', NULL),
    ('515055.NS', 'ANANTRAJ.BO', NULL),
    ('517271.NS', 'HBLENGINE.BO', NULL),
    ('517334.NS', 'MOTHERSON.BO', NULL),
    ('517569.NS', 'KEI.BO', NULL),
    ('519477.NS', 'CIANAGRO.BO', NULL),
    ('522275.NS', 'GVT&D.NS', 'NSE INDIA'),
    ('523598.NS', 'SCI.BO', NULL),
    ('524715.NS', 'SUNPHARMA.BO', NULL),
    ('526371.NS', 'NMDC.BO', NULL),
    ('530001.NS', 'GUJALKALI.BO', NULL),
    ('530843.NS', 'CUPID.BO', NULL),
    ('530965.NS', 'IOC.BO', NULL),
    ('531213.NS', 'MANAPPURAM.BO', NULL),
    ('531335.NS', 'ZYDUSWELL.BO', NULL),
    ('532134.NS', 'BANKBARODA.BO', NULL),
    ('532144.NS', 'WELCORP.BO', NULL),
    ('532155.NS', 'GAIL.BO', NULL),
    ('532174.NS', 'ICICIBANK.BO', NULL),
    ('532181.NS', 'GMDCLTD.BO', NULL),
    ('532187.NS', 'INDUSINDBK.BO', NULL),
    ('532215.NS', 'AXISBANK.BO', NULL),
    ('532234.NS', 'NATIONALUM.BO', NULL),
    ('532259.NS', 'APARINDS.BO', NULL),
    ('532281.NS', 'HCLTECH.BO', NULL),
    ('532300.NS', 'WOCKPHARMA.BO', NULL),
    ('532343.NS', 'TVSMOTOR.BO', NULL),
    ('532374.NS', 'STLTECH.BO', NULL),
    ('532424.NS', 'GODREJCP.BO', NULL),
    ('532432.NS', 'UNITDSPR.BO', NULL),
    ('532454.NS', 'BHARTIARTL.BO', NULL),
    ('532461.NS', 'PNB.BO', NULL),
    ('532466.NS', 'OFSS.BO', NULL),
    ('532477.NS', 'UNIONBANK.BO', NULL),
    ('532483.NS', 'CANBK.BO', NULL),
    ('532488.NS', 'DIVISLAB.BO', NULL),
    ('532497.NS', 'RADICO.BO', NULL),
    ('532500.NS', 'MARUTI.BO', NULL),
    ('532514.NS', 'IGL.BO', NULL),
    ('532523.NS', 'BIOCON.BO', NULL),
    ('532525.NS', 'MAHABANK.BO', NULL),
    ('532538.NS', 'ULTRACEMCO.BO', NULL),
    ('532540.NS', 'TCS.BO', NULL),
    ('532541.NS', 'COFORGE.BO', NULL),
    ('532555.NS', 'NTPC.BO', NULL),
    ('532605.NS', 'JBMA.BO', NULL),
    ('532627.NS', 'JPPOWER.BO', NULL),
    ('532636.NS', 'IIFL.BO', NULL),
    ('532648.NS', 'YESBANK.BO', NULL),
    ('532667.NS', 'SUZLON.BO', NULL),
    ('532725.NS', 'SOLARINDS.BO', NULL),
    ('532726.NS', 'GALLANTT.BO', NULL),
    ('532754.NS', 'GMRAIRPORT.BO', NULL),
    ('532755.NS', 'TECHM.BO', NULL),
    ('532777.NS', 'NAUKRI.BO', NULL),
    ('532810.NS', 'PFC.BO', NULL),
    ('532822.NS', 'IDEA.BO', NULL),
    ('532868.NS', 'DLF.BO', NULL),
    ('532898.NS', 'POWERGRID.BO', NULL),
    ('532921.NS', 'ADANIPORTS.BO', NULL),
    ('532939.NS', 'RPOWER.BO', NULL),
    ('532955.NS', 'RECLTD.BO', NULL),
    ('532966.NS', 'TITAGARH.BO', NULL),
    ('532977.NS', 'BAJAJ-AUTO.BO', NULL),
    ('532978.NS', 'BAJAJFINSV.BO', NULL),
    ('533096.NS', 'ADANIPOWER.BO', NULL),
    ('533106.NS', 'OIL.BO', NULL),
    ('533148.NS', 'JSWENERGY.BO', NULL),
    ('533150.NS', 'GODREJPROP.BO', NULL),
    ('533155.NS', 'JUBLFOOD.BO', NULL),
    ('533179.NS', 'PERSISTENT.BO', NULL),
    ('533272.NS', 'CEBBCO.NS', 'NSE INDIA'),
    ('533274.NS', 'PRESTIGE.BO', NULL),
    ('533278.NS', 'COALINDIA.BO', NULL),
    ('533339.NS', 'ZENTEC.BO', NULL),
    ('533398.NS', 'MUTHOOTFIN.BO', NULL),
    ('533581.NS', 'PGEL.BO', NULL),
    ('533655.NS', 'TRITURBINE.BO', NULL),
    ('534091.NS', 'MCX.BO', NULL),
    ('534816.NS', 'INDUSTOWER.BO', NULL),
    ('534976.NS', 'VMART.BO', NULL),
    ('535789.NS', 'IBULHSGFIN.BO', NULL),
    ('539254.NS', 'ADANIENSOL.BO', NULL),
    ('539268.NS', 'SYNGENE.BO', NULL),
    ('539437.NS', 'IDFCFIRSTB.BO', NULL),
    ('539448.NS', 'INDIGO.BO', NULL),
    ('540180.NS', 'VBL.BO', NULL),
    ('540222.NS', 'LAURUSLABS.BO', NULL),
    ('540376.NS', 'DMART.BO', NULL),
    ('540595.NS', 'TEJASNET.BO', NULL),
    ('540678.NS', 'COCHINSHIP.BO', NULL),
    ('540699.NS', 'DIXON.BO', NULL),
    ('540719.NS', 'SBILIFE.BO', NULL),
    ('540762.NS', 'TIINDIA.BO', NULL),
    ('540777.NS', 'HDFCLIFE.BO', NULL),
    ('540879.NS', 'APOLLO.BO', NULL),
    ('540902.NS', 'AMBER.BO', NULL),
    ('540975.NS', 'ASTERDM.BO', NULL),
    ('541143.NS', 'BDL.BO', NULL),
    ('541153.NS', 'BANDHANBNK.BO', NULL),
    ('541154.NS', 'HAL.BO', NULL),
    ('541450.NS', 'ADANIGREEN.BO', NULL),
    ('541729.NS', 'HDFCAMC.BO', NULL),
    ('542011.NS', 'GRSE.BO', NULL),
    ('542066.NS', 'ATGL.BO', NULL),
    ('542333.NS', 'RPSGVENT.BO', NULL),
    ('542649.NS', 'RVNL.BO', NULL),
    ('542652.NS', 'POLYCAB.BO', NULL),
    ('542772.NS', '360ONE.BO', NULL),
    ('543064.NS', 'COHANCE.BO', NULL),
    ('543187.NS', 'POWERINDIA.BO', NULL),
    ('543220.NS', 'MAXHEALTH.BO', NULL),
    ('543232.NS', 'CAMS.BO', NULL),
    ('543235.NS', 'ANGELONE.BO', NULL),
    ('543237.NS', 'MAZDOCK.BO', NULL),
    ('543257.NS', 'IRFC.BO', NULL),
    ('543270.NS', 'MTARTECH.BO', NULL),
    ('543276.NS', 'CRAFTSMAN.BO', NULL),
    ('543278.NS', 'KALYANKJIL.BO', NULL),
    ('543280.NS', 'NAZARA.BO', NULL),
    ('543287.NS', 'LODHA.BO', NULL),
    ('543300.NS', 'SONACOMS.BO', NULL),
    ('543320.NS', 'ETERNAL.BO', NULL),
    ('543367.NS', 'PARAS.BO', NULL),
    ('543390.NS', 'POLICYBZR.BO', NULL),
    ('543396.NS', 'PAYTM.BO', NULL),
    ('543428.NS', 'DATAPATTNS.BO', NULL),
    ('543526.NS', 'LICI.BO', NULL),
    ('543573.NS', 'SYRMA.BO', NULL),
    ('543664.NS', 'KAYNES.BO', NULL),
    ('543904.NS', 'MANKIND.BO', NULL),
    ('543932.NS', 'IDEAFORGE.BO', NULL),
    ('543940.NS', 'JIOFIN.BO', NULL),
    ('543945.NS', 'NETWEB.BO', NULL),
    ('544028.NS', 'TATATECH.BO', NULL),
    ('544037.NS', 'AMIC.BO', NULL),
    ('544225.NS', 'OLAELEC.NS', 'NSE INDIA'),
    ('544238.NS', 'PREMIERENE.NS', 'NSE INDIA'),
    ('544274.NS', 'HYUNDAI.BO', NULL),
    ('544277.NS', 'WAAREEENER.NS', 'NSE INDIA'),
    ('544285.NS', 'SWIGGY.BO', NULL),
    ('544289.NS', 'NTPCGREEN.NS', 'NSE INDIA'),
    ('544325.NS', 'ITCHOTELS.NS', 'NSE INDIA'),
    ('544390.NS', 'ENRIN.NS', 'NSE INDIA'),
    ('544397.NS', 'ATHERENERG.BO', NULL),
    ('544405.NS', 'BELRISE.BO', NULL),
    ('544449.NS', 'ANTHEM.NS', 'NSE INDIA'),
    ('544466.NS', 'CPPLUS.NS', 'NSE INDIA'),
    ('544467.NS', 'NSDL.BO', NULL),
    ('544515.NS', 'URBANCO.BO', NULL),
    ('544569.NS', 'TMCV.BO', NULL),
    ('544576.NS', 'LGEINDIA.BO', NULL),
    ('544597.NS', 'PIRAMALFIN.BO', NULL),
    ('544606.NS', 'PINELABS.BO', NULL),
    ('544632.NS', 'MEESHO.BO', NULL),
    ('544658.NS', 'ICICIAMC.BO', NULL),
    ('544723.NS', 'SEDEMAC.BO', NULL),
    ('544754.NS', 'KISSHT.BO', NULL),
    ('6831.TW', '6831.TWO', NULL),
    ('AD-UT.TO', 'AD-UN.TO', NULL),
    ('AGUAS.A.SN', 'AGUAS-A.SN', NULL),
    ('AP-UT.TO', 'AP-UN.TO', NULL),
    ('AVARDA.ST', 'TFBANK.ST', NULL),
    ('BEI-UT.TO', 'BEI-UN.TO', NULL),
    ('BEP-UT.TO', 'BEP-UN.TO', NULL),
    ('BRIM.IS', 'BRIM.IC', NULL),
    ('BT.A.L', 'BT-A.L', NULL),
    ('BYLOT.AT', 'INLOT.AT', NULL),
    ('CAR-UT.TO', 'CAR-UN.TO', NULL),
    ('CHE-UT.TO', 'CHE-UN.TO', NULL),
    ('CHP-UT.TO', 'CHP-UN.TO', NULL),
    ('CRR-UT.TO', 'CRR-UN.TO', NULL),
    ('CRT-UT.TO', 'CRT-UN.TO', NULL),
    ('CSH-UT.TO', 'CSH-UN.TO', NULL),
    ('DIR-UT.TO', 'DIR-UN.TO', NULL),
    ('FCR-UT.TO', 'FCR-UN.TO', NULL),
    ('FESTI.IS', 'FESTI.IC', NULL),
    ('GRT-UT.TO', 'GRT-UN.TO', NULL),
    ('HAGA.IS', 'HAGA.IC', NULL),
    ('HR-UT.TO', 'HR-UN.TO', NULL),
    ('IIP-UT.TO', 'IIP-UN.TO', NULL),
    ('ISB.IS', 'ISB.IC', NULL),
    ('KMP-UT.TO', 'KMP-UN.TO', NULL),
    ('MI-UT.TO', 'MI-UN.TO', NULL),
    ('NXR-UT.TO', 'NXR-UN.TO', NULL),
    ('PMZ-UT.TO', 'PMZ-UN.TO', NULL),
    ('REI-UT.TO', 'REI-UN.TO', NULL),
    ('REITIR.IS', 'REITIR.IC', NULL),
    ('SGR-UT.TO', 'SGR-UN.TO', NULL),
    ('SQM.B.SN', 'SQM-B.SN', NULL),
    ('SRU-UT.TO', 'SRU-UN.TO', NULL),
    ('VITL-UT.TO', 'VITL-UN.TO', NULL);

DELETE FROM listing_respell f
WHERE NOT EXISTS (SELECT 1 FROM stock_metadata s WHERE s.symbol = f.old_symbol)
   OR EXISTS (SELECT 1 FROM stock_metadata s WHERE s.symbol = f.new_symbol);

INSERT INTO stock_metadata (
    symbol, isin, name, exchange, country, asset_type,
    rbics_economy, rbics_sector, rbics_subsector,
    rbics_industry_group, rbics_industry, rbics_subindustry,
    closing_price, market_value, sales, avg_daily_volume,
    data_source, last_updated, raw_payload
)
SELECT f.new_symbol, s.isin, s.name, COALESCE(f.new_exchange, s.exchange), s.country, s.asset_type,
       s.rbics_economy, s.rbics_sector, s.rbics_subsector,
       s.rbics_industry_group, s.rbics_industry, s.rbics_subindustry,
       s.closing_price, s.market_value, s.sales, s.avg_daily_volume,
       s.data_source, NOW(), s.raw_payload
FROM listing_respell f
JOIN stock_metadata s ON s.symbol = f.old_symbol
ON CONFLICT (symbol) DO NOTHING;

UPDATE alerts a SET ticker = f.new_symbol, exchange = COALESCE(f.new_exchange, a.exchange)
FROM listing_respell f WHERE a.ticker = f.old_symbol;
UPDATE alerts a SET ticker1 = f.new_symbol, exchange = COALESCE(f.new_exchange, a.exchange)
FROM listing_respell f WHERE a.ticker1 = f.old_symbol;
UPDATE alerts a SET ticker2 = f.new_symbol
FROM listing_respell f WHERE a.ticker2 = f.old_symbol;

UPDATE portfolio_stocks p SET ticker = f.new_symbol
FROM listing_respell f
WHERE p.ticker = f.old_symbol
  AND NOT EXISTS (SELECT 1 FROM portfolio_stocks q
                  WHERE q.portfolio_id = p.portfolio_id AND q.ticker = f.new_symbol);
UPDATE portfolio_pairs p SET ticker1 = f.new_symbol
FROM listing_respell f
WHERE p.ticker1 = f.old_symbol AND p.ticker2 <> f.new_symbol
  AND NOT EXISTS (SELECT 1 FROM portfolio_pairs q
                  WHERE q.portfolio_id = p.portfolio_id AND q.ticker1 = f.new_symbol AND q.ticker2 = p.ticker2);
UPDATE portfolio_pairs p SET ticker2 = f.new_symbol
FROM listing_respell f
WHERE p.ticker2 = f.old_symbol AND p.ticker1 <> f.new_symbol
  AND NOT EXISTS (SELECT 1 FROM portfolio_pairs q
                  WHERE q.portfolio_id = p.portfolio_id AND q.ticker1 = p.ticker1 AND q.ticker2 = f.new_symbol);
DELETE FROM portfolio_stocks p USING listing_respell f WHERE p.ticker = f.old_symbol;
DELETE FROM portfolio_pairs  p USING listing_respell f WHERE p.ticker1 = f.old_symbol OR p.ticker2 = f.old_symbol;

-- The old listing goes; any bars stored under it stay, as in migrations 017-019.
DELETE FROM stock_metadata s USING listing_respell f WHERE s.symbol = f.old_symbol;

-- Listings FMP carries no prices for.
DELETE FROM stock_metadata s
WHERE s.symbol IN ('H2O.BU', 'SNP.BU', 'SNG.BU', 'TLV.BU', 'SNN.BU',
                   'KOEI.HR', 'GR6.BG', 'NLBR.SI', 'LIVEPOLC.1.MX', 'ARION.IS')
  AND NOT EXISTS (SELECT 1 FROM daily_prices d WHERE d.ticker = s.symbol)
  AND NOT EXISTS (SELECT 1 FROM alerts a
                  WHERE a.ticker = s.symbol OR a.ticker1 = s.symbol OR a.ticker2 = s.symbol)
  AND NOT EXISTS (SELECT 1 FROM portfolio_stocks p WHERE p.ticker = s.symbol)
  AND NOT EXISTS (SELECT 1 FROM portfolio_pairs p WHERE p.ticker1 = s.symbol OR p.ticker2 = s.symbol);

-- Gold.com, Inc.: the FactSet screen's row (2026-06-16), ISIN from FMP's profile.
INSERT INTO stock_metadata (
    symbol, isin, name, exchange, country, asset_type,
    rbics_economy, rbics_sector, rbics_subsector,
    rbics_industry_group, rbics_industry, rbics_subindustry,
    closing_price, market_value, sales, avg_daily_volume,
    data_source, last_updated
) VALUES (
    'GOLD', 'US00181T1079', 'Gold.com, Inc.', 'NYSE', 'UNITED STATES', 'Stock',
    'Finance', 'Investment Services', 'Investment Services',
    'Securities Sales and Trading Services', 'Brokerage Services', 'Institutional Brokerage Services',
    40.46, 1152.05944067471, 23020.443, 0.4970337,
    'manual', NOW()
)
ON CONFLICT (symbol) DO NOTHING;
