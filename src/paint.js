// The entry `sandom/paint`: the renderer that draws frames of plan inputs,
// and the readers of their records
// (docs/specifications/paint.md). A product that carries Sandom's paint
// from one process to another (a stream, a clip) draws it here: its own
// parts of the renderer core decode a frame into the engine's streams, and
// the paint renderer draws those streams.
//
//   const renderer = await createPaintRenderer({ graphicsDevice });
//   renderer.engine                      { exports, memory } of its core
//   await renderer.render(frame)         the result of a surface's render
//   renderer.setImage(index, image)      null removes the image
//   renderer.releaseRetiredGlyphAtlases()
//   renderer.atlasSummaries()
//   renderer.resourceCounts()
//   await renderer.release()
import { DomCore } from "./dom-wasm/core.js";
import { prepareImageProfile } from "./image-data.js";
import { decodeImage } from "./jpeg.js";
import { createSceneRendererRuntime } from "./scene-renderer.js";
import { colorRuntime } from "./wasm/color-runtime.js";
import { layoutConstant } from "./wasm/layout-table.js";

export {
  CANVAS_RECORD_VERSION,
  createRecordedCanvas,
  recordedListSource,
  releaseRecordedList,
} from "./dom/canvas-2d-recorded.js";
export { readSvgPathDefinition } from "./dom-wasm/record-readers.generated.js";
// The byte size of the paint command at an offset of a command stream.
export { commandByteSize } from "./wasm/layout.js";
// The device and the presenter of a product that draws paint without a
// document; the entry `sandom` has the same three names.
export { createCanvasPresenter } from "./canvas-presentation.js";
export { createWebgl2Device, isWebgl2Device } from "./webgl2-device.js";
// The pixels of a texture result (`readback: "none"`) of a renderer.
export { readbackTextureImage } from "./rasterize.js";
export { SAMPLE_TYPES } from "./image-data.js";
// The format of the bytes of an image file: "jpeg", "png", "webp", "jxl",
// "svg", "xml" or "unknown".
export { imageFormat as imageFileFormat } from "./image-container.js";

const RENDERER_OPTIONS = new Set(["graphicsDevice", "svgImageMode"]);

// A paint renderer with a renderer core instance of its own. `graphicsDevice`
// is a GPUDevice or a WebGL 2 device; without it the renderer takes its
// device at its first frame. `svgImageMode` draws as the document of an SVG
// image draws: its paths as device coverage.
export async function createPaintRenderer(options = {}) {
  if (options === null || typeof options !== "object") {
    throw new TypeError(`createPaintRenderer takes an options object; received ${options === null ? "null" : typeof options}`);
  }
  for (const key of Object.keys(options)) {
    if (!RENDERER_OPTIONS.has(key)) throw new TypeError(`createPaintRenderer has no option ${key}; its options are graphicsDevice and svgImageMode`);
  }
  const { graphicsDevice = null, svgImageMode = false } = options;
  if (typeof svgImageMode !== "boolean") throw new TypeError(`createPaintRenderer svgImageMode must be a boolean; received ${typeof svgImageMode}`);
  const runtime = await createSceneRendererRuntime({ core: new DomCore(), graphicsDevice, svgImageRasterMode: svgImageMode });
  const { engine } = runtime.assetIdentities;
  return Object.freeze({
    // The instance of the renderer core that this renderer draws with. The
    // exports of a product's parts of the core are among `exports`.
    engine: Object.freeze({ exports: engine.exports, memory: engine.memory }),
    // Draws one frame of plan inputs. The frames of one renderer draw one
    // after another, in the order of the calls.
    render: (frame) => runtime.renderPlanInputs(frame),
    setImage: (index, image) => runtime.setPlanImage(index, image),
    releaseRetiredGlyphAtlases: () => runtime.releaseRetiredGlyphAtlases(),
    atlasSummaries: () => runtime.atlasSummaries(),
    resourceCounts: () => runtime.resourceCounts(),
    release: () => runtime.releaseRenderContexts(),
  });
}

// The descriptor that a document's renderer draws for the raster image file
// `bytes`: its pixels with the Exif orientation and the colour profile of
// the file applied. An image entry of a frame whose `file` is not null has
// the same descriptor.
export async function decodeImageFile(bytes) {
  return prepareImageProfile(await decodeImage(bytes));
}

// The enumerations of an image descriptor in a record: `kind` is "layout",
// "sample", "alpha", "transfer" or "primaries".
function enumeration(kind) {
  const table = colorRuntime().abi.enums[kind];
  if (table === undefined) {
    throw new RangeError(`The paint format has no enumeration ${JSON.stringify(kind)}; its enumerations are ${Object.keys(colorRuntime().abi.enums).join(", ")}`);
  }
  return table;
}

// The name of the number `value` of the enumeration `kind`.
export function paintEnumName(kind, value) {
  const entry = Object.entries(enumeration(kind)).find(([, number]) => number === value);
  if (entry === undefined) throw new RangeError(`The enumeration ${kind} of the paint format has no value ${value}`);
  return entry[0];
}

// The number of the name `name` of the enumeration `kind`.
export function paintEnumValue(kind, name) {
  const value = enumeration(kind)[name];
  if (value === undefined) throw new RangeError(`The enumeration ${kind} of the paint format has no name ${JSON.stringify(name)}`);
  return value;
}

// The value of the constant `name` of the engine's records: a command
// code, a record size, a field offset.
export function paintConstant(name) {
  return layoutConstant(name);
}
