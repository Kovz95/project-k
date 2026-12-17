module stockalert/apps/engine_wasm

go 1.24.0

require (
	stockalert/expr v0.0.0
	stockalert/indicator v0.0.0
)

require github.com/markcheno/go-talib v0.0.0-20250114000313-ec55a20c902f // indirect

replace (
	stockalert/expr => ../../expr
	stockalert/indicator => ../../indicator
)
