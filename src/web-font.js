import { sharedDomCore } from "./dom-wasm/core.js";
import { layoutConstant } from "./wasm/layout-table.js";

const FONT_CODEC_RAW = layoutConstant("FONT_CODEC_RAW");
const FONT_CODEC_WOFF = layoutConstant("FONT_CODEC_WOFF");
// A bare specifier resolves in every layout: Deno maps it through the
// checkout's import map, and an installed package (Deno with a node_modules
// directory, Bun, Node) resolves it from node_modules, where Deno refuses an
// `npm:` specifier. The import names a variable, so a bundler leaves the
// decoder out of a bundle that never decodes a web font.
const WOFF_DECODER = "woff-lib/decode";

export async function decodeWebFont(bytes) {
  if (!(bytes instanceof Uint8Array)) {
    throw new TypeError("decodeWebFont requires Uint8Array bytes");
  }
  const codec = sharedDomCore.status("font_bytes_codec",
    ...sharedDomCore.byteInput(bytes.subarray(0, 4)));
  if (codec === FONT_CODEC_RAW) return bytes;
  const { woffDecode, woff2Decode } = await import(WOFF_DECODER);
  return await (codec === FONT_CODEC_WOFF ? woffDecode : woff2Decode)(bytes);
}
