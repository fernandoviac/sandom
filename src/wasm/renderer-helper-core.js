// The helper core of a realm: one instance of the renderer core that the
// realm's GPU and shader helpers share (shader composition, the GPU
// pipeline library, canvas presentation, the compositor, texture
// hand-off, readback and placement, the render format probe, the WebGPU
// MSDF generator and the WebGL 2 device state). Each helper keeps its state
// in streams and allocations of its own (createGpuBinding), so one
// instance serves them all.
//
// A WebAssembly memory reserves address space far beyond its pages, and a
// process holds a bounded amount of it: a page that made one renderer core
// for each helper ran out of it after a few quick reloads, before the
// pages before it were collected. A document's core (DomCore) stays its
// own.
import { instantiateRendererCore } from "./renderer-core-binary.js";

let helperCore = null;

export function rendererHelperCore() {
  return helperCore ??= instantiateRendererCore().exports;
}
