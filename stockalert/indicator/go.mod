module stockalert/indicator

go 1.24.0

require github.com/markcheno/go-talib v0.0.0-20250114000313-ec55a20c902f // indirect

// The one period rule (calendar/periods), which harsi_decile.go reads. Every module that builds this one outside
// go.work (the images) needs this replace too: a dependency's replace lines aren't read.
require stockalert/calendar v0.0.0

replace stockalert/calendar => ../calendar
