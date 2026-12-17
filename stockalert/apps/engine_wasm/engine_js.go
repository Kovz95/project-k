//go:build js && wasm

package main

import (
	"encoding/binary"
	"runtime/debug"
	"strconv"
	"strings"
	"syscall/js"
)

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
		raw := make([]byte, args[1].Length())
		js.CopyBytesToGo(raw, args[1])
		if n <= 0 {
			return "no bars"
		}
		data, err := DecodeBars(raw, n, len(raw)/(n*8))
		if err != nil {
			return err.Error()
		}
		vals, err := eng.Series(args[0].String(), data)
		if err != nil {
			return err.Error()
		}
		out := make([]byte, n*8)
		EncodeValues(vals, out)
		js.CopyBytesToJS(args[3], out)
		return nil
	}))
	// vizEngineBatch(expression, bars Uint8Array, lens Uint8Array of int32s, cols, out Uint8Array)
	js.Global().Set("vizEngineBatch", js.FuncOf(func(_ js.Value, args []js.Value) any {
		raw := make([]byte, args[1].Length())
		js.CopyBytesToGo(raw, args[1])
		lb := make([]byte, args[2].Length())
		js.CopyBytesToGo(lb, args[2])
		lens := make([]int, len(lb)/4)
		total := 0
		for i := range lens {
			lens[i] = int(int32(binary.LittleEndian.Uint32(lb[i*4:])))
			total += lens[i]
		}
		out := make([]byte, total*8)
		errs := eng.Batch(args[0].String(), raw, lens, args[3].Int(), out)
		js.CopyBytesToJS(args[4], out)
		if len(errs) == 0 {
			return nil
		}
		parts := make([]string, 0, len(errs))
		for k, e := range errs {
			parts = append(parts, "series "+strconv.Itoa(k)+": "+e)
		}
		return strings.Join(parts, "; ")
	}))
	js.Global().Set("vizEngineReady", true)
	select {}
}
