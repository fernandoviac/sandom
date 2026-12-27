# Sandom core

The core is the WebAssembly part of Sandom: the DOM, style, layout, paint
and frame rules, written in WAT. The hosts (the JavaScript host in `src/`,
the Rust host and the Unity host in `experiments/`) depend on the core. The
core depends on no host.

## Layout

| Directory | Content |
| --- | --- |
| `dom/` | The DOM core components (`dom-core.manifest.json`), the interface description `dom-interfaces.json`, and the user-agent stylesheets. |
| `engine/` | The engine and renderer components (`engine.manifest.json`, `renderer-core.manifest.json`), and the other modules: each `<name>.wat`, or the components that `<name>.manifest.json` lists. |
| `data/` | The pinned inputs of the generated components: Unicode 17.0.0, the WHATWG named character references and the MathML operator dictionary. |
| `tools/` | The build: the WAT assembler, composition, the explicit frame stack, the layout section, and the generators of the data components. |
| `build/` | The built modules (`<name>.wasm`), the assembled WAT of each composed module, and the digests of `renderer-core.wasm`. |
| `test/` | Tests of the core with no host: through its exports and its layout section, and of its tools. |

## Commands

- `deno task core` builds every module into `build/`.
- `deno task core:test` runs the tests of `test/`.
- `deno task core:boundary` fails when a core file refers to a file outside
  `core/`, except the third-party modules in `vendor/` and remote packages.

`deno task wasm` builds the core and then writes the JavaScript host's
generated files: `tools/write-dom-bindings.js` writes the DOM bindings from
`dom/dom-interfaces.json`, and `tools/embed-wasm.js` writes the loader
`src/wasm/<name>-binary.js` of each module of `build/`. The renderer core
ships as the file `src/wasm/renderer-core.wasm`, which its loader compiles
while it streams; the loader of each other module embeds it. The loader
resolves the core through its programme specifier
(`RENDERER_CORE_SPECIFIER` in `src/package-assets.js`), so a page's import
map can name another build of the core, such as Glint's player core, even
outside the Sandom package. The Rust host embeds
`build/renderer-core.wasm` directly.

## The core of another product

A product composes a renderer core of its own from Sandom's sources and its
own components with `buildRendererCore` of `core/tools/build-dom-wasm.js`.
This is the entry `sandom/core-build`. It is an entry of the source
checkout: the npm package and the library set do not hold the core
sources, so a product builds its core beside a checkout of Sandom. The
import map of the product resolves the specifier to that checkout.

```javascript
import { buildRendererCore } from "sandom/core/tools/build-dom-wasm.js";

await buildRendererCore({ extension: new URL("./core/product-core.manifest.json", import.meta.url), check: false });
```

The extension manifest names the build and the components of the product,
which lie beside the manifest:

```json
{
  "kind": "sandom/renderer-core-extension-manifest",
  "version": 1,
  "module": "product-core",
  "components": ["product-records.watpart", "product-stream.watpart"]
}
```

The components follow the components of Sandom's renderer core in the
module, and they name Sandom's globals and functions as a component of
Sandom does. A component name that Sandom also has fails the build. The
build writes three files into `build/` beside the manifest, and no file of
Sandom:

| File | Content |
| --- | --- |
| `<module>.wasm` | The core: Sandom's renderer core with the product's components. |
| `<module>.digests.json` | The digests of the sources and of the composed text. |
| `<module>.constants.js` | `constants`, a frozen object of each constant that a component of the product defines and marks `(; host ;)`. The product's JavaScript reads its constants from it. |

With `check: true` the build writes nothing and fails when one of the three
files, or a generated file of Sandom, differs from a new build. A process
uses the core through [`sandom/renderer-core`](../README.md#another-build-of-the-renderer-core),
and a page through its import map.

## The boundary

A core file imports and reads only core files, `vendor/` and remote
packages. A host reads the core: its modules, the constants of their
`sandom.layout` section, and `dom/dom-interfaces.json`. The core gives the
text of the JavaScript host's DOM bindings (`generateDomInterfaces` in
`core/tools/generate-dom-interfaces.js`), and the host writes it.

The engine constants that the DOM core reads are in
`dom/engine-names.watpart`: each `(global $ENGINE_<name> i32 (i32.const $<ROW>))`
takes the value of the engine global `<ROW>` when the core builds.

## Tests

An ABI test imports `test/harness.js`, which instantiates
`build/renderer-core.wasm` with a memory and `vendor/ada-url.wasm`, moves
strings across the ABI, and reads layout constants by name. A tool test
imports the tool from `tools/`. The full suite (`deno task test`) runs
`test/` with the host tests.
The plan `plans/PLAN-core-contract-tests.md` of the Sandom repository
extends the ABI tests to the exports that the hosts call.

## Build from the public snapshot

The public GitHub snapshot of Sandom holds `core/` without `test/`, and
`vendor/ada-url.wasm`. These files are the source of
`build/renderer-core.wasm`. They are also the Sandom part of the source of a
core that extends the renderer core, such as the Glint core of
sandom-glint.

The build composes the sources of two programme libraries. Get the source
of each library at the version that the table gives. The build reads the
`package.json` of each library, and it stops with the required version when
the library has a different version.

| Library | Version | Repository |
| --- | --- | --- |
| `sandom-color` | 0.5.1 | `https://github.com/fernandoviac/sandom-color` |
| `sandom-font-metrics` | 0.2.1 | `https://github.com/fernandoviac/sandom-font-metrics` |

In the snapshot, the build tools name each library by its repository
(`sandom-color/src/color.manifest.json`). In the root of the snapshot, write
an import map that maps each name to your checkout of that library:

```json
{
  "imports": {
    "sandom-color/": "../sandom-color/",
    "sandom-font-metrics/": "../sandom-font-metrics/"
  }
}
```

Then run this command in the root of the snapshot:

```sh
deno run --allow-read --allow-write --import-map=<import map> core/tools/build-dom-wasm.js --check
```

`--check` fails when a built file of `build/` is not equal to a new build.
Without `--check`, the command writes the built files.
