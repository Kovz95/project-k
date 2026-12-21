module stockalert/expr

go 1.24.0

replace stockalert/indicator => ../indicator

replace stockalert/calendar => ../calendar

require stockalert/indicator v0.0.0-00010101000000-000000000000

require (
	github.com/markcheno/go-talib v0.0.0-20250114000313-ec55a20c902f // indirect
	stockalert/calendar v0.0.0 // indirect
)
