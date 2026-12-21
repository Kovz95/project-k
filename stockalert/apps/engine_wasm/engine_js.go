//go:build js && wasm

package main

import (
	"encoding/binary"
	"fmt"
	"math"
	"runtime/debug"
	"slices"
	"strconv"
	"strings"
	"syscall/js"
	"unsafe"

	"stockalert/expr"
	"stockalert/indicator"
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

// shared is the engine every door in this thread computes with (its parses are kept).
var shared *Engine

func engine() *Engine {
	if shared == nil {
		shared = NewEngine()
	}
	return shared
}

// ioWords is the memory vizSeriesIO reads an expression and its bars from and writes the line to. The page writes into
// it directly, so a call makes no js.Value: each one costs a finalizer, and they were most of a short series' time.
var ioWords []float64

// ioKeep is the most the buffers keep from call to call, in float64s (512 KB: about 10,000 bars with their candles). A
// bigger call gets buffers of its own, which go back to the collector after it: kept, a million-bar call's would hold
// 48 MB of the thread's 64 (G1) for good, as WebAssembly memory never shrinks.
const ioKeep = 1 << 16

// vizIO makes the buffer hold at least words float64s and gives its address. It moves when it grows, and when a big
// call's buffer is given back (any call for ioKeep or fewer, vizIO(0) included), so the page asks again before writing a
// call's inputs; memory.buffer may be new after any call.
//
//go:wasmexport vizIO
func vizIO(words int32) uint32 {
	switch need := max(int(words), 1); {
	case need > ioKeep && need > len(ioWords):
		ioWords = make([]float64, need)
	case need <= ioKeep && (need > len(ioWords) || len(ioWords) > ioKeep):
		ioWords = make([]float64, min(max(need, 2*len(ioWords)), ioKeep))
	}
	return uint32(uintptr(unsafe.Pointer(&ioWords[0])))
}

// vizSeriesIO is vizEngineSeries through the buffer: the expression's UTF-8 in its first ceil(textBytes / 8) words,
// then the bars (cols columns of n: Columns, DatedColumns or the closes alone), then n words the line is written to. It
// returns 0, or the length of the error, written as text at the buffer's start.
//
//go:wasmexport vizSeriesIO
func vizSeriesIO(textBytes, n, cols int32) int32 {
	if cols != 1 && cols != Columns && cols != DatedColumns {
		return ioError(fmt.Sprintf("%d columns: send %d (%d with the days), or the closes alone", cols, Columns, DatedColumns))
	}
	tw, bn := (int(textBytes)+7)/8, int(cols)*int(n)
	if n <= 0 || textBytes < 0 || tw+bn+int(n) > len(ioWords) {
		return ioError("no bars, or more than the buffer holds")
	}
	text := string(bytesOf(ioWords)[:textBytes])
	var data *indicator.OHLCV
	if cols == 1 {
		data = closesBars(ioWords[tw : tw+bn : tw+bn])
	} else {
		var err error
		if data, err = BarsOf(ioWords[tw:tw+bn], int(n), int(cols)); err != nil {
			return ioError(err.Error())
		}
	}
	vals, err := engine().Series(text, data)
	if err != nil {
		return ioError(err.Error())
	}
	copy(ioWords[tw+bn:tw+bn+int(n)], vals)
	return 0
}

// vizBatchIO is vizEngineBatch through the buffer: the expression's UTF-8 in its first ceil(textBytes / 8) words, then
// count words holding each series' length, then the series one after another (each cols columns of its length), then
// the lines, one after another. It returns 0, or the length of an error written as text at the buffer's start. Any
// series the engine can't compute is such an error, and the page asks vizEngineBatch again for that part, which names
// each series that failed. One call for many short series: Pair Rank reads an RSI of every pair, where the call's own
// cost was as much as the RSI's (reit-viz/docs/one-indicator-library-plan.md step 4 part 3).
//
//go:wasmexport vizBatchIO
func vizBatchIO(textBytes, count, cols int32) int32 {
	if cols != 1 && cols != Columns {
		return ioError(fmt.Sprintf("%d columns: send %d, or the closes alone", cols, Columns))
	}
	tw, k := (int(textBytes)+7)/8, int(count)
	if textBytes < 0 || k <= 0 || tw+k > len(ioWords) {
		return ioError("no series, or more than the buffer holds")
	}
	total := 0
	for _, l := range ioWords[tw : tw+k] {
		if l < 0 || l != math.Trunc(l) {
			return ioError("a series' length isn't a count")
		}
		total += int(l)
	}
	in, out := tw+k, tw+k+int(cols)*total
	if out+total > len(ioWords) {
		return ioError("more than the buffer holds")
	}
	text := string(bytesOf(ioWords)[:textBytes])
	for _, l := range ioWords[tw : tw+k] {
		n := int(l)
		if n == 0 {
			continue
		}
		var data *indicator.OHLCV
		if cols == 1 {
			data = closesBars(ioWords[in : in+n : in+n])
		} else {
			var err error
			if data, err = BarsOf(ioWords[in:in+int(cols)*n], n, int(cols)); err != nil {
				return ioError(err.Error())
			}
		}
		vals, err := engine().Series(text, data)
		if err != nil {
			return ioError(err.Error())
		}
		copy(ioWords[out:out+n], vals)
		in += int(cols) * n
		out += n
	}
	return 0
}

// vizRecordsIO is vizEngineRecords through the buffer: the expression's UTF-8, the bars (cols columns of n: Columns,
// DatedColumns for a function that reads the bars' days, or the closes alone), then, when
// extra is 1, the function's own column of n, then room+1 words: the rows' length, then the rows. It returns the rows'
// width, or −(the length of the error) with the error written as text at the buffer's start. Rows that need more than
// room words are an error ("rows: …"), and the page asks vizEngineRecords instead.
//
//go:wasmexport vizRecordsIO
func vizRecordsIO(textBytes, n, cols, extra, room int32) int32 {
	if cols != 1 && cols != Columns && cols != DatedColumns {
		return -ioError(fmt.Sprintf("%d columns: send %d (%d with the days), or the closes alone", cols, Columns, DatedColumns))
	}
	tw, bn, xn := (int(textBytes)+7)/8, int(cols)*int(n), 0
	if extra != 0 {
		xn = int(n)
	}
	at := tw + bn + xn
	if n <= 0 || textBytes < 0 || room < 0 || at+1+int(room) > len(ioWords) {
		return -ioError("no bars, or more than the buffer holds")
	}
	text := string(bytesOf(ioWords)[:textBytes])
	var data *indicator.OHLCV
	if cols == 1 {
		data = closesBars(ioWords[tw : tw+bn : tw+bn])
	} else {
		var err error
		if data, err = BarsOf(ioWords[tw:tw+bn], int(n), int(cols)); err != nil {
			return -ioError(err.Error())
		}
	}
	var x []float64
	if xn > 0 {
		x = slices.Clone(ioWords[tw+bn : at]) // a function may keep it; the buffer is the next call's
	}
	rows, width, err := engine().Records(text, data, x)
	if err != nil {
		return -ioError(err.Error())
	}
	if len(rows) > int(room) {
		return -ioError(fmt.Sprintf("rows: %d values, room for %d", len(rows), room))
	}
	ioWords[at] = float64(len(rows))
	copy(ioWords[at+1:], rows)
	return int32(width)
}

// closesBlock holds the open, high, low and volume closesBars lays out, from call to call: allocating them was half of
// a short call's time. Nothing keeps a call's bars after it (the evaluator holds parses only). It keeps ioKeep at most.
var closesBlock []float64

// closesBars is BarsOf's closes alone: open, high and low copies of the close, volume 0.
func closesBars(c []float64) *indicator.OHLCV {
	n := len(c)
	block := closesBlock
	if need := 4 * n; need > len(block) {
		if need > ioKeep {
			block = make([]float64, need) // this call's own: the collector takes it back
		} else {
			closesBlock = make([]float64, min(max(need, 2*len(closesBlock)), ioKeep))
			block = closesBlock
		}
	}
	col := func(k int) []float64 { return block[k*n : (k+1)*n : (k+1)*n] }
	o, h, l, v := col(0), col(1), col(2), col(3)
	copy(o, c)
	copy(h, c)
	copy(l, c)
	clear(v)
	return &indicator.OHLCV{Open: o, High: h, Low: l, Close: c, Volume: v}
}

func ioError(msg string) int32 {
	if msg == "" {
		msg = "failed" // 0 would read as a line
	}
	vizIO(int32((len(msg) + 7) / 8))
	return int32(copy(bytesOf(ioWords), msg))
}

// The browser's door (reit-viz/client/src/lib/engine). Each function returns null, or the error as text.
func main() {
	// The plan's budget is 64 MB a thread (G1). WebAssembly memory grows and never shrinks, so the collector runs before
	// the heap passes this rather than letting a big batch grow it for good. Callers send big batches in parts
	// (lib/engine's engineBatch).
	debug.SetMemoryLimit(MemoryLimit)
	// The buffers the memory path keeps, at their full size and first, so they sit at the bottom of the heap and never
	// move: grown call by call, they left blocks of every size behind them, and the heap grew past them (8–12 MB more
	// after a big batch).
	ioWords = make([]float64, ioKeep)
	closesBlock = make([]float64, ioKeep)
	eng := engine()
	// vizEngineSeries(expression, bars Uint8Array (Columns, DatedColumns or 1 columns of n), n, out Uint8Array)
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
