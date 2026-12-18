//go:build js && wasm

package main

import (
	"encoding/binary"
	"runtime/debug"
	"strconv"
	"strings"
	"syscall/js"
	"unsafe"

	"stockalert/expr"
)

// floatsOf copies a JS Uint8Array of float64s straight into Go's float64s. WebAssembly's memory is little-endian, as
// the bytes are, so this is what DecodeValues reads, without a pass over every value.
func floatsOf(v js.Value) []float64 {
	f := make([]float64, v.Length()/8)
	js.CopyBytesToGo(bytesOf(f), v)
	return f
}

// bytesOf is f's own memory as bytes, for js.CopyBytesToGo and js.CopyBytesToJS.
func bytesOf(f []float64) []byte {
	if len(f) == 0 {
		return []byte{}
	}
	return unsafe.Slice((*byte)(unsafe.Pointer(&f[0])), len(f)*8)
}

// The browser's door (reit-viz/client/src/lib/engine). Each function returns null, or the error as text.
func main() {
	// The plan's budget is 64 MB a thread (G1). WebAssembly memory grows and never shrinks, so the collector runs before
	// the heap passes this rather than letting a big batch grow it for good. Callers send big batches in parts
	// (lib/engine's engineBatch).
	debug.SetMemoryLimit(MemoryLimit)
	eng := NewEngine()
	// vizEngineSeries(expression, bars Uint8Array (Columns or 1 columns of n), n, out Uint8Array)
	js.Global().Set("vizEngineSeries", js.FuncOf(func(_ js.Value, args []js.Value) any {
		n := args[2].Int()
		if n <= 0 {
			return "no bars"
		}
		in := floatsOf(args[1])
		data, err := BarsOf(in, n, len(in)/n)
		if err != nil {
			return err.Error()
		}
		vals, err := eng.Series(args[0].String(), data)
		if err != nil {
			return err.Error()
		}
		js.CopyBytesToJS(args[3], bytesOf(vals))
		return nil
	}))
	// vizEngineBatch(expression, bars Uint8Array, lens Uint8Array of int32s, cols, out Uint8Array)
	js.Global().Set("vizEngineBatch", js.FuncOf(func(_ js.Value, args []js.Value) any {
		in := floatsOf(args[1])
		lb := make([]byte, args[2].Length())
		js.CopyBytesToGo(lb, args[2])
		lens := make([]int, len(lb)/4)
		total := 0
		for i := range lens {
			lens[i] = int(int32(binary.LittleEndian.Uint32(lb[i*4:])))
			total += lens[i]
		}
		out := make([]float64, total)
		errs := eng.BatchValues(args[0].String(), in, lens, args[3].Int(), out)
		js.CopyBytesToJS(args[4], bytesOf(out))
		if len(errs) == 0 {
			return nil
		}
		parts := make([]string, 0, len(errs))
		for k, e := range errs {
			parts = append(parts, "series "+strconv.Itoa(k)+": "+e)
		}
		return strings.Join(parts, "; ")
	}))
	// vizEngineRecords(expression, bars Uint8Array, n, extra Uint8Array of n float64s or null) → [width, rows Uint8Array]
	js.Global().Set("vizEngineRecords", js.FuncOf(func(_ js.Value, args []js.Value) any {
		n := args[2].Int()
		if n <= 0 {
			return "no bars"
		}
		in := floatsOf(args[1])
		data, err := BarsOf(in, n, len(in)/n)
		if err != nil {
			return err.Error()
		}
		var extra []float64
		if x := args[3]; !x.IsNull() && !x.IsUndefined() {
			extra = floatsOf(x)
		}
		rows, width, err := eng.Records(args[0].String(), data, extra)
		if err != nil {
			return err.Error()
		}
		out := js.Global().Get("Uint8Array").New(len(rows) * 8)
		js.CopyBytesToJS(out, bytesOf(rows))
		return []any{width, out}
	}))
	// vizEngineLine(expression, bars Uint8Array, n, lack (expr.BarsLack), out Uint8Array) → [label, pane] or why there's
	// no line (the Alert indicator: expr.ComputeLine).
	js.Global().Set("vizEngineLine", js.FuncOf(func(_ js.Value, args []js.Value) any {
		n := args[2].Int()
		if n <= 0 {
			return "no bars"
		}
		in := floatsOf(args[1])
		data, err := BarsOf(in, n, len(in)/n)
		if err != nil {
			return err.Error()
		}
		l := eng.Line(args[0].String(), data, expr.BarsLack(args[3].Int()))
		if l.Error != "" {
			return l.Error
		}
		js.CopyBytesToJS(args[4], bytesOf(l.Values))
		return []any{l.Label, l.Pane}
	}))
	js.Global().Set("vizEngineReady", true)
	select {}
}
