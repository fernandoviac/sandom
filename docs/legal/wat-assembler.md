# Vendored WAT assembler

`core/tools/wat-assembler/wat-assembler.wasm` is the WebAssembly-hosted assembler
that the build uses instead of a native `wat2wasm`. This record holds its
origin, version, modifications, and build procedure. The machine-readable form
is [`core/tools/wat-assembler/identity.json`](../../core/tools/wat-assembler/identity.json).

The assembler is build tooling. `.library-setignore` ignores everything and
re-includes no path under `/core/tools/`, and `deployment/build-npm.js` stages
only the runtime closure (`src/**` JavaScript and HTML, an explicit `vendor/`
and `test-assets/` file list, and the npm-only entry points). Neither the
library set nor the npm package can carry it, and no published byte depends on
it beyond the modules it compiles. The public GitHub snapshot of Sandom holds
the assembler and this record, because the snapshot holds the source and the
build tools of the core (`core/`).

## Origin and version

This repository vendors the built artifact only. The programme-authored
wrapper source (Apache-2.0, Copyright 2026 DevBlanket AB) is in
`tools/wat-assembler/` of the SandScript repository: `src/lib.rs`,
`Cargo.toml`, and the `Cargo.lock` that pins its build. The public snapshot of
SandScript, <https://github.com/fernandoviac/sandscript>, holds
`tools/wat-assembler/` from its first publication after SandScript commit
`dd646b52`. The wrapper compiles against the Bytecode Alliance
`wat` crate, which performs the parsing and encoding:

| Crate | Version | License |
| --- | --- | --- |
| `wat` | 1.259.0 | Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT |
| `wast` | 259.0.0 | Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT |
| `wasm-encoder` | 0.259.0 | Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT |
| `bumpalo` | 3.20.3 | MIT OR Apache-2.0 |
| `leb128fmt` | 0.1.0 | MIT OR Apache-2.0 |
| `memchr` | 2.8.3 | Unlicense OR MIT |
| `unicode-width` | 0.2.2 | MIT OR Apache-2.0 |

That is the complete linked closure; the `Cargo.lock` held in SandScript pins
it exactly. Upstream source:
<https://github.com/bytecodealliance/wasm-tools>. This repository elects
Apache-2.0 for every dual-licensed crate, whose text is at
[`LICENSE`](../../LICENSE).

The same artifact is vendored in SandScript, which adopted it first, and in
Velk. Every copy shares `sha256
af95dc1c00b4710f887df1780360ea4ab88c3698d391a61b4bb08685d28b68a3`
(1,229,075 bytes).

## Modifications

No upstream crate is patched. The wrapper adds two mechanical behaviours:

- a four-call host protocol (`assembler_input_reserve`, `assembler_assemble`,
  `assembler_result_ptr`, `assembler_result_len`);
- removal of the `name` custom section, which the `wat` crate always emits and
  `wat2wasm` omits. Every other section, custom sections included, is copied
  verbatim.

The artifact imports nothing, so `core/tools/wat-assembler/assemble.js` only
instantiates it and copies bytes across the boundary. The binding adds one
mechanical step: the `wat` crate encodes without validating, while `wat2wasm`
refused an invalid module, so the binding compiles each result with
`WebAssembly.compile` — the engine that will run it — and reports a failure
there as a build error.

The `wat` crate enables every WebAssembly proposal, while the previous call
sites passed no `--enable-*` flag. Nothing in the committed sources depends on
that difference, but WAT that `wat2wasm` would have rejected as
proposal-gated is now accepted; the single-memory constraint recorded in
`plans/PLAN-safari-browser-support.md` is a design rule, not a toolchain one.

## Build procedure

This repository vendors the artifact and does not build it. The `build` object
of `identity.json` records the target, the pinned container image, the
compiler version, and the build command. The rebuild procedure is in
`docs/legal/wat-assembler.md` of the SandScript repository, and the wrapper
source is in its `tools/wat-assembler/`.

A version bump arrives here as a new vendored binary: replace
`core/tools/wat-assembler/wat-assembler.wasm`, confirm its `sha256` matches
`identity.json`, then rerun `deno task wasm` and `deno task dom-wasm` and
confirm that every module below is unchanged — `deno task dom-wasm --check` is
the standing assertion for the DOM core. A changed binary byte means the
encoder changed, not the source.

## Encoder equivalence

Checked 2026-09-16 against `wat2wasm` from wabt 1.0.41, invoked without
feature flags exactly as the replaced call sites did. The assembler reproduces
every programme-authored module byte for byte:

| Module | Bytes | Checked against |
| --- | ---: | --- |
| `src/wasm/engine.wasm` | 136,147 | committed artifact and a direct `wat2wasm` run |
| `core/build/motion-capture.wasm` | 31,609 | committed artifact and a direct `wat2wasm` run |
| `src/dom-wasm/dom-core.wasm` | 1,449,089 | committed artifact (its WAT aggregate exists only in memory) |

The base64 loader payloads regenerated beside them —
`src/wasm/engine-binary.js`,
`src/wasm/motion-capture-binary.js` and `src/dom-wasm/dom-core-binary.js` —
are byte-identical too, as is the `dom-core-binary.js` source digest.
`deno task dom-wasm --check` is the standing assertion for the DOM core; it
compares a freshly assembled module against the committed bytes on every run.

No source change was needed. The one known divergence — `wat2wasm` elides an
explicitly written empty `else` branch while the `wat` crate encodes the
opcode — does not arise here: no `.wat` or `.watpart` in this repository
contains such a form.
