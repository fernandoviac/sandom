// The entry `sandom/renderer-core`: another build of the renderer core for
// a Deno, Node or Bun process, for example a core that a product composed
// with Sandom's core build and its own parts.
//
//   import { useRendererCore } from "sandom/renderer-core";
//   const module = await useRendererCore(bytes);
//   const { createSandomDOM } = await import("sandom/dom");
//
// Sandom compiles its renderer core once in a process, when the first
// module that needs it loads. Call useRendererCore(bytes) before that, and
// load each other module of Sandom after it resolves. It resolves to the
// compiled WebAssembly.Module. It throws when Sandom compiled a core
// before the call, and when a second call gives other bytes.
//
// A page gives another core with its import map: the specifier
// `sandom/renderer-core.wasm` names the file.
//
//   import { loadRendererCore } from "sandom/renderer-core";
//   const core = await loadRendererCore();
//   core.module                   the compiled WebAssembly.Module
//   core.instantiate({ memory })  a new instance: { exports, memory }
//
// loadRendererCore() resolves to the renderer core of the process, the
// given one or Sandom's own. It compiles the core when the process has
// none yet, and makes no instance. A tool reads the sections of the module;
// a test of a product's parts calls the exports of an instance.
import { readPackageAssetSync } from "./package-assets.js";

const CORE_BYTES = Symbol.for("sandom.rendererCoreBytes");
const URL_PARSER_BYTES = Symbol.for("sandom.urlParserBytes");

export async function useRendererCore(bytes) {
  if (!(bytes instanceof Uint8Array)) {
    throw new TypeError(`useRendererCore takes the bytes of a renderer core as a Uint8Array; received ${Object.prototype.toString.call(bytes)}`);
  }
  const seeded = globalThis[CORE_BYTES];
  if (seeded !== undefined && seeded !== bytes) {
    throw new Error("useRendererCore: this process already has the bytes of another renderer core; a process has one renderer core");
  }
  globalThis[CORE_BYTES] = bytes;
  // The core imports the URL parser; the loader takes both from the realm.
  globalThis[URL_PARSER_BYTES] ??= readPackageAssetSync(new URL("../vendor/ada-url.wasm", import.meta.url));
  const loader = await import("./wasm/renderer-core-binary.js");
  if (loader.seededRendererCoreBytes !== bytes) {
    // The loader took no bytes of the realm; leave none for a later reader.
    if (seeded === undefined) delete globalThis[CORE_BYTES];
    throw new Error(
      "useRendererCore: Sandom compiled its renderer core before the call, so the given core is not in use. " +
        "Call useRendererCore before the first import of another module of sandom",
    );
  }
  return loader.getRendererCoreModule();
}

export async function loadRendererCore() {
  const loader = await import("./wasm/renderer-core-binary.js");
  return Object.freeze({
    module: loader.getRendererCoreModule(),
    // A new instance with `memory`, or with a new memory of the core's
    // size. The exports that a reduced core omits throw when called.
    instantiate({ memory = loader.createRendererCoreMemory() } = {}) {
      if (!(memory instanceof WebAssembly.Memory)) {
        throw new TypeError(`loadRendererCore: instantiate takes a WebAssembly.Memory as memory; received ${Object.prototype.toString.call(memory)}`);
      }
      const { exports } = loader.instantiateRendererCore({ env: { memory } });
      return Object.freeze({ exports, memory });
    },
  });
}
