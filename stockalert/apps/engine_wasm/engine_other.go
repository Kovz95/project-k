//go:build !(js && wasm)

package main

// Natively the module only builds and tests (the Go gate); viz runs the js/wasm build.
func main() {}
