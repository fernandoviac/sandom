// A 2D canvas drawn from a recorded command list (docs/specifications/
// canvas-2d.md, "Recorded command lists"). A recorder takes the command
// list of a canvas (`paintSource.recordCommands()`); a renderer that
// receives the list draws it with createRecordedCanvas: the entry takes
// the place of the canvas's paint source in the renderer's image map, and
// draws the list once on each device that paints it.
//
//   const source = recordedListSource({ width, height, opaque, colorSpace, format, list });
//   const canvas = createRecordedCanvas(source);
//   runtime.setPlanImage(imageIndex, canvas);
//   ...
//   canvas.release();
//   releaseRecordedList(source);
//
// A list is { bytes, geometry, clips, masks, maskGeometry, paints, sources,
// payloads, fonts } as a canvas records it; a source is
// { kind: "image", image: { width, height, descriptor } }, the result of
// recordedListSource, or null; a font is { bytes, faceIndex, upem, weight,
// variationWidth, variationSlant, opticalSize }.
import {
  bitmapRenderSource,
  BITMAP_FORMATS,
  CANVAS_RECORD_SIZES,
  CANVAS_RECORD_VERSION,
  createBitmapTexture,
  rasterizeCommands,
} from "./canvas-gpu-binding.js";

export { CANVAS_RECORD_SIZES, CANVAS_RECORD_VERSION };

const FORMATS = new Set(Object.values(BITMAP_FORMATS));
const COLOR_SPACES = new Set(["srgb", "display-p3"]);

// The command list `description` ({ width, height, opaque, colorSpace,
// format, list }) as a source of another list: a list that names it draws
// it once on each device and keeps that bitmap until releaseRecordedList.
export function recordedListSource({ width, height, opaque, colorSpace, format, list }) {
  if (!(Number.isInteger(width) && width > 0 && Number.isInteger(height) && height > 0)) {
    throw new RangeError(`A recorded canvas command list has a bitmap of ${width}x${height} pixels; each side is a whole number of 1 or more`);
  }
  if (!FORMATS.has(format)) throw new RangeError(`A recorded canvas command list has the bitmap format ${format}; expected ${[...FORMATS].join(" or ")}`);
  if (!COLOR_SPACES.has(colorSpace)) {
    throw new RangeError(`A recorded canvas command list has the color space ${colorSpace}; expected ${[...COLOR_SPACES].join(" or ")}`);
  }
  for (const [span, size] of Object.entries(CANVAS_RECORD_SIZES)) {
    if (list[span].byteLength % size !== 0) {
      throw new RangeError(`A recorded canvas command list has ${list[span].byteLength} bytes of ${span}, not a multiple of its ${size}-byte record`);
    }
  }
  return { kind: "commands", width, height, opaque: opaque === true, colorSpace, format, list, persistent: true, references: 1 };
}

// Destroys the bitmaps that lists drew of `source` (recordedListSource).
export function releaseRecordedList(source) {
  for (const texture of source.textures?.values() ?? []) texture.destroy();
  source.textures?.clear();
}

// A canvas image entry of the renderer's image map that draws the list of
// `source` (recordedListSource): { kind: "canvas", width, height,
// captureForRender(device), release() }.
export function createRecordedCanvas(source) {
  if (source?.kind !== "commands" || source.persistent !== true) {
    throw new TypeError("createRecordedCanvas takes the source that recordedListSource returns");
  }
  const { width, height, opaque, colorSpace, format } = source;
  // The bitmap of the list on each device that painted it.
  const bitmaps = new Map();
  let released = false;
  const bitmapOn = (device) => {
    let texture = bitmaps.get(device);
    if (texture === undefined) {
      texture = createBitmapTexture(device, width, height, format);
      rasterizeCommands(device, { texture, width, height, opaque, colorSpace }, source.list, true);
      bitmaps.set(device, texture);
    }
    return texture;
  };
  return Object.freeze({
    kind: "canvas",
    width,
    height,
    captureForRender(device) {
      if (released) throw new Error("A recorded canvas draws no frame after release()");
      const owner = bitmapRenderSource({ device, texture: bitmapOn(device), width, height, format, colorSpace, opaque });
      return Object.freeze({
        readiness: "ready",
        owner,
        width,
        height,
        bitmapRevision: 0,
        device,
        resolve: () => Promise.resolve(owner),
        release() {},
      });
    },
    release() {
      released = true;
      for (const texture of bitmaps.values()) texture.destroy();
      bitmaps.clear();
    },
  });
}
