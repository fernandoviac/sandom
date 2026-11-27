// Reduces the renderer core (src/wasm/renderer-core.wasm) to the exports that
// a set of JavaScript modules name, for a page that loads only those
// modules. A bundler passes the source text of each module of the page's
// bundle; the reduced core keeps each function export whose name occurs as an
// identifier in a source, each export that is not a function (memories,
// tables, globals), and the code that they reach. A module that names an
// export calls it only by that name, so the reduced core serves every call of
// the page. The page's import map then names the reduced core for the core's
// specifier (RENDERER_CORE_SPECIFIER in src/wasm/renderer-core-binary.js).
//
// The custom section "sandom.omitted-exports" lists the removed exports, one
// name for each line: the loader gives each of them a function that throws
// and names it.
//
// binaryen is the caller's instance of the npm package binaryen (version 123
// or later), so that the Sandom package does not depend on it:
//
//   import binaryen from "npm:binaryen@123";
//   import { reduceRendererCore } from "sandom/reduce-core";
//   const reduced = reduceRendererCore({ binaryen, coreBytes, moduleSources });

export const OMITTED_EXPORTS_SECTION = "sandom.omitted-exports";

const IDENTIFIER = /[A-Za-z_$][A-Za-z0-9_$]*/g;

// Returns { bytes, keptFunctionExports, omittedExports }.
export function reduceRendererCore({ binaryen, coreBytes, moduleSources }) {
  if (typeof binaryen?.readBinary !== "function") {
    throw new TypeError("reduceRendererCore needs binaryen: pass the default export of the npm package binaryen");
  }
  if (!(coreBytes instanceof Uint8Array)) throw new TypeError("reduceRendererCore needs coreBytes, the bytes of src/wasm/renderer-core.wasm");
  if (!Array.isArray(moduleSources) || moduleSources.length === 0) {
    throw new TypeError("reduceRendererCore needs moduleSources, the source text of each module of the page");
  }
  const named = new Set();
  for (const source of moduleSources) for (const identifier of source.match(IDENTIFIER) ?? []) named.add(identifier);

  const module = binaryen.readBinary(coreBytes);
  try {
    module.setFeatures(binaryen.Features.All);
    const omittedExports = [];
    let keptFunctionExports = 0;
    const exportCount = module.getNumExports();
    const exports = [];
    for (let index = 0; index < exportCount; index++) exports.push(binaryen.getExportInfo(module.getExportByIndex(index)));
    for (const { kind, name } of exports) {
      if (kind !== binaryen.ExternalFunction) continue;
      if (named.has(name)) {
        keptFunctionExports += 1;
        continue;
      }
      module.removeExport(name);
      omittedExports.push(name);
    }
    if (keptFunctionExports === 0) {
      throw new Error("No module source names a renderer core export: the sources are not Sandom's modules");
    }
    module.runPasses(["remove-unused-module-elements"]);
    module.addCustomSection(OMITTED_EXPORTS_SECTION, new TextEncoder().encode(omittedExports.join("\n")));
    if (!module.validate()) throw new Error("The reduced renderer core does not validate");
    return { bytes: module.emitBinary(), keptFunctionExports, omittedExports };
  } finally {
    module.dispose();
  }
}
