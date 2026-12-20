package calendar

import "strings"

// Kept series (reit-viz/docs/one-price-source-plan.md step 8 part 2): a name viz
// asked for that FMP has and no listing holds (an ETF, a foreign index, a
// cross rate) is kept in the price tables by the worker, beside the listings
// and the reference series. Its bars are judged on the calendar KeptSeriesExchange
// gives it.

// suffixExchanges maps FMP's listing suffixes to the calendar's exchanges.
var suffixExchanges = map[string]string{
	".TO": ExchangeToronto, ".V": ExchangeToronto, ".NE": ExchangeToronto,
	".SA": ExchangeSaoPaulo, ".MX": ExchangeMexico, ".BA": ExchangeBuenosAires, ".SN": ExchangeSantiago, ".CL": ExchangeColombia,
	".L": ExchangeLondon, ".IL": ExchangeLondon, ".IR": ExchangeEuronextDublin, ".IE": ExchangeEuronextDublin,
	".DE": ExchangeXetra, ".F": ExchangeXetra, ".PA": ExchangeEuronextParis, ".AS": ExchangeEuronextAmsterdam,
	".BR": ExchangeEuronextBrussels, ".LS": ExchangeEuronextLisbon, ".MI": ExchangeMilan, ".MC": ExchangeSpain,
	".SW": ExchangeSixSwiss, ".VI": ExchangeVienna, ".ST": ExchangeOMXNordicStockholm, ".CO": ExchangeOMXNordicCopenhagen,
	".HE": ExchangeOMXNordicHelsinki, ".IC": ExchangeOMXNordicIceland, ".OL": ExchangeOslo, ".WA": ExchangeWarsaw,
	".PR": ExchangePrague, ".BD": ExchangeBudapest, ".AT": ExchangeAthens, ".IS": ExchangeIstanbul, ".JO": ExchangeJSE,
	".T": ExchangeTokyo, ".HK": ExchangeHongKong, ".SI": ExchangeSingapore, ".AX": ExchangeASX,
	".TW": ExchangeTaiwan, ".TWO": ExchangeTaiwan, ".NS": ExchangeNSEIndia, ".BO": ExchangeBSEIndia,
	".KS": ExchangeKorea, ".KQ": ExchangeKorea, ".JK": ExchangeIndonesia, ".BK": ExchangeThailand, ".KL": ExchangeMalaysia,
}

// indexExchanges maps common indices (FMP's spellings) to the market they
// close with. An index not listed here takes ExchangeAnyDay.
var indexExchanges = map[string]string{
	"^GSPC": ExchangeNYSE, "^DJI": ExchangeNYSE, "^IXIC": ExchangeNYSE, "^NDX": ExchangeNYSE, "^RUT": ExchangeNYSE,
	"^NYA": ExchangeNYSE, "^SOX": ExchangeNYSE, "^VIX": ExchangeNYSE, "^TNX": ExchangeNYSE, "^TYX": ExchangeNYSE,
	"^FVX": ExchangeNYSE, "^IRX": ExchangeNYSE, "^OEX": ExchangeNYSE, "^MID": ExchangeNYSE, "^SP600": ExchangeNYSE,
	"^FTSE": ExchangeLondon, "^FTMC": ExchangeLondon, "^FTAS": ExchangeLondon,
	"^GDAXI": ExchangeXetra, "^MDAXI": ExchangeXetra, "^SDAXI": ExchangeXetra, "^TECDAX": ExchangeXetra,
	"^STOXX50E": ExchangeXetra, "^STOXX": ExchangeXetra, "^FCHI": ExchangeEuronextParis, "^AEX": ExchangeEuronextAmsterdam,
	"^BFX": ExchangeEuronextBrussels, "^IBEX": ExchangeSpain, "^SSMI": ExchangeSixSwiss, "^ATX": ExchangeVienna,
	"^OMX": ExchangeOMXNordicStockholm, "^OMXC25": ExchangeOMXNordicCopenhagen, "^OMXH25": ExchangeOMXNordicHelsinki,
	"^N225": ExchangeTokyo, "^TOPX": ExchangeTokyo, "^HSI": ExchangeHongKong, "^HSCE": ExchangeHongKong,
	"^STI": ExchangeSingapore, "^AXJO": ExchangeASX, "^AORD": ExchangeASX, "^TWII": ExchangeTaiwan,
	"^NSEI": ExchangeNSEIndia, "^NSEBANK": ExchangeNSEIndia, "^BSESN": ExchangeBSEIndia, "^KS11": ExchangeKorea,
	"^KQ11": ExchangeKorea, "^JKSE": ExchangeIndonesia, "^KLSE": ExchangeMalaysia, "^GSPTSE": ExchangeToronto,
	"^BVSP": ExchangeSaoPaulo, "^MXX": ExchangeMexico, "^MERV": ExchangeBuenosAires, "^IPSA": ExchangeSantiago,
	"^XU100": ExchangeIstanbul, "^WIG20": ExchangeWarsaw, "^OSEAX": ExchangeOslo,
}

// usExchanges are FMP's quote exchanges for US listings, whose bars close with NYSE.
var usExchanges = map[string]bool{
	"NASDAQ": true, "NYSE": true, "AMEX": true, "NYSEARCA": true, "ARCA": true, "BATS": true, "CBOE": true,
	"OTC": true, "PNK": true, "NYSE MKT": true,
}

// KeptSeriesExchange is the calendar a kept series' bars are judged on, from its
// FMP spelling and the exchange FMP's quote gives: an FX rate or crypto (FOREX,
// CRYPTO: FMP's word first, since SOLUSD reads as a dollar rate), a series
// SeriesExchange knows, a known index by its market, a listing by its suffix, a
// US listing (no suffix) as NYSE. Anything else, an index this list lacks or a
// market the calendar doesn't have, is ExchangeAnyDay.
func KeptSeriesExchange(symbol, fmpExchange string) string {
	s := strings.ToUpper(strings.TrimSpace(symbol))
	ex := strings.ToUpper(strings.TrimSpace(fmpExchange))
	switch ex {
	case "FOREX":
		return ExchangeFX
	case "CRYPTO":
		return ExchangeCrypto
	}
	if e, ok := SeriesExchange(s); ok {
		return e
	}
	if strings.HasPrefix(s, "^") {
		if e, ok := indexExchanges[s]; ok {
			return e
		}
		return ExchangeAnyDay
	}
	if i := strings.LastIndex(s, "."); i > 0 {
		if e, ok := suffixExchanges[s[i:]]; ok {
			return e
		}
		if !usExchanges[ex] {
			return ExchangeAnyDay
		}
	}
	if usExchanges[ex] {
		return ExchangeNYSE
	}
	if e, ok := FMPToInternal[ex]; ok {
		return e
	}
	return ExchangeAnyDay
}
