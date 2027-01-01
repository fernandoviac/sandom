// The globals of the host (Deno 2.9.9) and what a document's realm does
// with each (docs/specifications/host-boundary.md, "Classic-script session"):
//
//   context  a new `node:vm` context has its own (an ECMAScript intrinsic)
//   copy     the realm copies the host's: it runs synchronously and reads
//            no host state that changes from run to run
//   window   Sandom's window installs its own (src/dom/component-globals.js)
//   absent   the realm does not have it; the reason says why
//
// A primitive that can make JavaScript run later (it queues a task, settles
// a Promise when a host operation completes, or registers a callback that
// the host calls) is never `copy`: page code reaches it only through the
// document's task queue, or not at all. createDocumentContextSession
// (default-classic-scripts.js) copies only `copy` globals: a global that this
// file does not list is the host program's own (a test harness's `log`), and
// the page does not see it. test/dom-core/single_task_queue_test.js fails
// for a global of a new host version that this file does not list.

const CONTEXT = [
  "AggregateError", "Array", "ArrayBuffer", "AsyncDisposableStack", "Atomics", "BigInt", "BigInt64Array",
  "BigUint64Array", "Boolean", "DataView", "Date", "DisposableStack", "Error", "EvalError",
  "FinalizationRegistry", "Float16Array", "Float32Array", "Float64Array", "Function", "Infinity",
  "Int16Array", "Int32Array", "Int8Array", "Intl", "Iterator", "JSON", "Map", "Math", "NaN", "Number",
  "Object", "Promise", "Proxy", "RangeError", "ReferenceError", "Reflect", "RegExp", "Set",
  "SharedArrayBuffer", "String", "SuppressedError", "Symbol", "SyntaxError", "Temporal", "TypeError",
  "URIError", "Uint16Array", "Uint32Array", "Uint8Array", "Uint8ClampedArray", "WeakMap", "WeakRef",
  "WeakSet", "WebAssembly", "console", "decodeURI", "decodeURIComponent", "encodeURI",
  "encodeURIComponent", "escape", "eval", "globalThis", "isFinite", "isNaN", "parseFloat", "parseInt",
  "queueMicrotask", "undefined", "unescape",
];

// Synchronous, and free of host state. Streams, bodies and compression run
// on JavaScript and the microtasks of the page's own calls when their source
// is in memory, which is the only source a page realm can give them.
const COPY = [
  "AbortController", "ByteLengthQueuingStrategy", "CloseEvent", "CompressionStream",
  "CountQueuingStrategy", "Crypto", "CryptoKey", "DOMException", "DecompressionStream", "Headers",
  "MessageEvent", "ProgressEvent", "QuotaExceededError", "ReadableByteStreamController", "ReadableStream",
  "ReadableStreamBYOBReader", "ReadableStreamBYOBRequest", "ReadableStreamDefaultController",
  "ReadableStreamDefaultReader", "Request", "Response", "Storage", "SubtleCrypto", "TextDecoder",
  "TextDecoderStream", "TextEncoder", "TextEncoderStream", "TransformStream",
  "TransformStreamDefaultController", "URL", "URLPattern", "URLSearchParams", "WritableStream",
  "WritableStreamDefaultController", "WritableStreamDefaultWriter", "atob", "btoa", "structuredClone",
];

// Sandom's window installs these (src/dom/component-globals.js, page-clock.js,
// message-channel.js, realm-host-completions.js): the GPU interfaces are its
// facade of the canvas's WebGPU context, and `fetch` the document's
// (document-fetch.js).
const WINDOW = [
  "AbortSignal", "Blob", "CustomEvent", "DOMMatrix", "DOMMatrixReadOnly", "DOMPoint", "DOMPointReadOnly",
  "DOMQuad", "DOMRect", "DOMRectReadOnly", "ErrorEvent", "Event",
  "EventTarget", "File", "FormData", "ImageBitmap", "ImageData", "Location", "MessageChannel",
  "MessagePort", "Navigator", "OffscreenCanvas",
  "Performance", "PerformanceEntry", "PerformanceMark", "PerformanceMeasure",
  "PerformanceObserver", "PromiseRejectionEvent", "Window", "clearInterval", "clearTimeout",
  "createImageBitmap", "crypto", "location", "navigator", "onbeforeunload", "onerror", "onload",
  "onunhandledrejection", "onunload", "performance", "reportError", "self",
  "setInterval", "setTimeout", "fetch",
];

const GPU = [
  "GPU", "GPUAdapter", "GPUAdapterInfo", "GPUBindGroup", "GPUBindGroupLayout", "GPUBuffer",
  "GPUBufferUsage", "GPUCanvasContext", "GPUColorWrite", "GPUCommandBuffer", "GPUCommandEncoder",
  "GPUCompilationInfo", "GPUCompilationMessage", "GPUComputePassEncoder", "GPUComputePipeline",
  "GPUDevice", "GPUDeviceLostInfo", "GPUError", "GPUInternalError", "GPUMapMode", "GPUOutOfMemoryError",
  "GPUPipelineError", "GPUPipelineLayout", "GPUQuerySet", "GPUQueue", "GPURenderBundle",
  "GPURenderBundleEncoder", "GPURenderPassEncoder", "GPURenderPipeline", "GPUSampler", "GPUShaderModule",
  "GPUShaderStage", "GPUSupportedFeatures", "GPUSupportedLimits", "GPUTexture", "GPUTextureUsage",
  "GPUTextureView", "GPUUncapturedErrorEvent", "GPUValidationError",
];

const ABSENT = new Map([
  ["BroadcastChannel", "delivers messages in host tasks, and reaches other documents of the host"],
  ["Buffer", "Node's, not a web platform global"],
  ["Cache", "the host's persistent cache: state that outlives the document"],
  ["CacheStorage", "the host's persistent cache: state that outlives the document"],
  ["caches", "the host's persistent cache: state that outlives the document"],
  ["Deno", "the host's runtime, with its files, network and processes"],
  ["EventSource", "a network connection that delivers events in host tasks"],
  ["FileReader", "reads in host tasks"],
  ["ImageBitmapRenderingContext", "the context of the host's own canvas; Sandom's canvases have their own contexts"],
  ["Lock", "grants locks in host tasks, shared with the other documents of the host"],
  ["LockManager", "grants locks in host tasks, shared with the other documents of the host"],
  ["NavigatorUAData", "describes the host's runtime; Sandom's navigator describes the page's"],
  ["PerformanceObserverEntryList", "observes the host's timeline, in host tasks"],
  ["WebSocket", "a network connection that delivers messages in host tasks; a host installs its own"],
  ["Worker", "would run a page's worker script as a worker of the host, outside the document, with the host's permissions"],
  ["alert", "blocks on the host's terminal"],
  ["clearImmediate", "not a web platform global; setImmediate queues a host task"],
  ["close", "closes the host"],
  ["closed", "the host's state"],
  ["confirm", "blocks on the host's terminal"],
  ["global", "names the host's global object"],
  ["localStorage", "the host's persistent storage: state that outlives the document"],
  ["name", "the host's state"],
  ["process", "Node's, with the host's environment and its exit"],
  ["prompt", "blocks on the host's terminal"],
  ["sessionStorage", "the host's storage"],
  ["setImmediate", "not a web platform global, and queues a host task"],
]);

export const HOST_GLOBAL_CLASSES = new Map([
  ...CONTEXT.map((name) => [name, "context"]),
  ...COPY.map((name) => [name, "copy"]),
  ...WINDOW.map((name) => [name, "window"]),
  ...GPU.map((name) => [name, "window"]),
  // V8 gives each context its own `gc` when the host runs with --expose-gc
  // (Sandom's tests); otherwise neither has it.
  ["gc", "context"],
  ...[...ABSENT.keys()].map((name) => [name, "absent"]),
]);

// Why the realm does not have the host global `name`.
export function absentReason(name) {
  return ABSENT.get(name);
}

// The class of the host global `name`, or null for a global that the
// inventory does not list: the host program's own.
export function hostGlobalClass(name) {
  return HOST_GLOBAL_CLASSES.get(name) ?? null;
}
