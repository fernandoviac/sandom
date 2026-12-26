// Program-image loader.
//
// Sandom's own WebAssembly modules and bundled font files ship with its
// package and its library set. They are part of the program, as its
// JavaScript modules are, and they are not document resources: a document
// resource always goes through the host resource session. This module reads
// only locators below the Sandom package root, the root of each library
// that it loads, or the font set, and the renderer core that the import map
// names, and refuses every other locator, so it cannot serve as a document
// resource provider.
//
// Deno, Node, and Bun expose the package files through `node:fs`; a browser
// loads them over its own fetch. A browser gets no `node:fs` import attempt:
// Chrome logs a console error for the failed request that no catch can
// suppress, so the attempt is gated on the runtime advertising node
// compatibility.

import { FONT_SET } from "./font-set.js";

const runtimeProvidesNodeModules = globalThis.Deno !== undefined ||
  globalThis.process?.versions !== undefined;

// Note the statement shape: `await import(...)` at statement start. Node's
// CJS/ESM detection for extensionless-package .js files accepts this form but
// misparses the same await inside a ternary expression as CommonJS and fails
// the import (verified on Node 24.4).
let nodeFileSystemPromises = null;
let nodeFileSystem = null;
if (runtimeProvidesNodeModules) {
  nodeFileSystemPromises = await import("node:fs/promises");
  nodeFileSystem = await import("node:fs");
}

// True when the runtime reads package files from a file system (Deno, Node,
// Bun). False in a browser.
export const hasFileSystem = nodeFileSystemPromises !== null;

// A library root is two levels above a library module: the set root in a
// checkout or a published set (`<root>/sandom-color/dist/color.wasm`), and
// the scope directory that holds the package in an installed package
// (`node_modules/@sandom/color/dist/color.wasm`). An install can put each
// package in its own directory: an isolated layout
// (`node_modules/.store/@sandom/color@0.3.0-…/node_modules/@sandom/`) gives
// each library a different scope directory. Thus each library module that
// Sandom loads gives one root. The npm build projects each specifier below.
const LIBRARY_MODULES = Object.freeze([
  "@sandom/color/color.wasm",
  "@sandom/gain-map/gain-map.wasm",
  "@sandom/png/png-codec.wasm",
  "@sandom/image-codecs/jpeg.wasm",
  "@sandom/image-codecs/webp.wasm",
]);
const FONT_SET_LOCATION = "https://cdn.urania-libs.com/set/103a4ecec19d8f16/sandom-fonts/";
// The font set's location as src/system-fonts.js resolves it: the
// import-map target of FONT_SET_LOCATION, else the published set of the pin
// (a realm without an import map, such as a dedicated worker). The npm
// package names the published set itself, which no import map redirects and
// which Deno, running an npm package, refuses to resolve.
const mappedFontSet = FONT_SET_LOCATION === FONT_SET.url ? FONT_SET.url : import.meta.resolve(FONT_SET_LOCATION);
const fontSetRoot = mappedFontSet === FONT_SET_LOCATION ? FONT_SET.url : mappedFontSet;
// The module URL goes through a variable on purpose. Vite's asset transform
// rewrites the literal form `new URL("../", import.meta.url)` at serve time
// into the directory's file-system path (no trailing slash), while the asset
// URLs other modules build stay origin-relative, so every bundled asset fell
// outside the root.
const moduleURL = import.meta.url;
const packageRoot = new URL("../", moduleURL).href;
const libraryRoots = LIBRARY_MODULES.map((specifier) => new URL("../../", import.meta.resolve(specifier)).href);
const programRoots = Object.freeze([...new Set([packageRoot, ...libraryRoots, fontSetRoot])]);

// The programme specifier of the renderer core (src/wasm/renderer-core-binary.js).
// A checkout maps it to its own src/wasm/renderer-core.wasm (deno.json), the
// npm package to sandom/renderer-core.wasm (deployment/npm/stage-package.js),
// and a page's import map to the build of the core that the page loads: a
// core reduced to the exports its modules name (tools/reduce-core.js), or
// another program's core, such as Glint's player core, which ships with
// that program and not below the Sandom package. The file that the import
// map names for the specifier is a program asset too.
export const RENDERER_CORE_SPECIFIER = "sandom/renderer-core.wasm";
const rendererCoreLocation = import.meta.resolve(RENDERER_CORE_SPECIFIER);

function toUint8Array(buffer) {
  return buffer instanceof Uint8Array && buffer.constructor === Uint8Array
    ? buffer
    : new Uint8Array(buffer.buffer ?? buffer, buffer.byteOffset ?? 0, buffer.byteLength);
}

function programLocator(source) {
  let url;
  try {
    url = new URL(source instanceof URL ? source.href : String(source));
  } catch (cause) {
    throw new TypeError(
      `Package asset ${JSON.stringify(String(source))} must be an absolute URL`,
      { cause },
    );
  }
  if (url.href !== rendererCoreLocation && !programRoots.some((root) => url.href.startsWith(root))) {
    throw new TypeError(
      `Package asset ${url.href} is outside the Sandom package and library set (${programRoots.join(", ")}) and is not the renderer core that the import map names (${rendererCoreLocation}); documents obtain resources through a host`,
    );
  }
  return url;
}

// Reads one program asset: a WebAssembly module or a bundled font of the
// Sandom package or its library set.
export async function readPackageAsset(source) {
  return await readLocator(programLocator(source));
}

// Reads the file `path` of the font set at `location`: the location that the
// host passes to loadBundledSystemFonts or loadFontSetFallbackFamilies
// (src/system-fonts.js), such as a sandom-fonts checkout that the host's
// import map names. The location is a program root for the files that the
// pin lists (src/font-set.js) and for no other path. src/system-fonts.js
// checks each file against the SHA-256 of the pin.
export async function readFontSetAsset(location, path) {
  if (!Object.hasOwn(FONT_SET.files, path)) {
    throw new TypeError(`The pinned font set ${FONT_SET.setHash} has no file ${path}; a font set location serves only the files of the pin`);
  }
  return await readLocator(new URL(path, location));
}

async function readLocator(url) {
  if (url.protocol === "file:") {
    if (!hasFileSystem) {
      throw new Error(`Package asset ${url.href} needs a file system; this runtime has none`);
    }
    return toUint8Array(await nodeFileSystemPromises.readFile(url));
  }
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Package asset ${url.href} returned HTTP ${response.status}`);
  }
  return new Uint8Array(await response.arrayBuffer());
}

// Reads one program asset synchronously, for a worker that must finish
// evaluating its modules before its event loop runs: a message posted to the
// worker before then would find no handler. A browser worker reads it with a
// synchronous request, which a worker (unlike a page) may make.
export function readPackageAssetSync(source) {
  const url = programLocator(source);
  if (url.protocol === "file:") {
    if (!hasFileSystem) {
      throw new Error(`Package asset ${url.href} needs a file system; this runtime has none`);
    }
    return toUint8Array(nodeFileSystem.readFileSync(url));
  }
  const request = new XMLHttpRequest();
  request.open("GET", url.href, false);
  request.overrideMimeType("text/plain; charset=x-user-defined");
  request.send();
  if (request.status !== 200) {
    throw new Error(`Package asset ${url.href} returned HTTP ${request.status}`);
  }
  // A synchronous request cannot ask for an ArrayBuffer; each character of the
  // x-user-defined text holds one byte in its low eight bits.
  const text = request.responseText;
  const bytes = new Uint8Array(text.length);
  for (let index = 0; index < text.length; index++) bytes[index] = text.charCodeAt(index) & 0xff;
  return bytes;
}

// Compiles one program WebAssembly module of the Sandom package or its
// library set. A browser compiles it while it streams, so the compiled code
// can stay in the browser's cache: the response needs the type
// application/wasm. A runtime with a file system reads the file.
// `transformBytes(bytes)`, when given, changes the bytes before they compile.
export async function compilePackageModule(source, { transformBytes = null } = {}) {
  const url = programLocator(source);
  if (url.protocol === "file:" || transformBytes !== null) {
    const bytes = await readPackageAsset(url);
    return WebAssembly.compile(transformBytes === null ? bytes : transformBytes(bytes));
  }
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Package asset ${url.href} returned HTTP ${response.status}`);
  }
  try {
    return await WebAssembly.compileStreaming(response);
  } catch (cause) {
    throw new Error(
      `Package asset ${url.href} (Content-Type ${response.headers.get("content-type")}) did not compile; ` +
        "a server must send a WebAssembly module as application/wasm",
      { cause },
    );
  }
}
