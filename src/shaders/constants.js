// The constant values of the shared scene shaders. The JavaScript pipeline
// library and the native shader bundle (tools/build-shaders.js) compose
// with these values. Matrices mirror src/color.js's kernel matrices in WGSL
// column order.
import {
  KERNEL_MATRICES,
  KERNEL_MATRIX_INDEX,
  XYZ_WHITE_D50,
} from "../color.js";
import { MAX_SHADER_CLIP_ENTRIES } from "../gpu-composition-clip.js";

function wgslMat3(matrix) {
  const columns = [0, 1, 2].map((column) =>
    [0, 1, 2].map((row) => matrix[row][column]).join(", ")
  );
  return `mat3x3f(${columns.join(", ")})`;
}

// The access of the WGSL rectangle and SVG path sources to the gradient
// records and stops: storage buffers, or rgba32float data textures. Entry i
// of a data texture of width w is texel (i mod w, i / w). A record is three
// texels: (hasGradient, kind, stopStart, stopCount), (geom0 to geom3),
// (geom4 to geom7). A stop is two texels: (color), (position, 0, 0, 0).
// Renderer-core selects the access from the storage-buffer field of the
// capability record (gpu_stream_gradient_access).
const GRADIENT_ACCESS_CONSTANTS_STORAGE = Object.freeze({
  GRADIENT_ADDRESS_SPACE: "<storage, read>",
  GRADIENT_RECORDS_TYPE: "array<GradientRecord>",
  GRADIENT_STOPS_TYPE: "array<GradientStop>",
  GRADIENT_ACCESS_WGSL: [
    "fn gradientRecordAt(index: u32) -> GradientRecord { return gradientRecords[index]; }",
    "fn gradientStopAt(index: u32) -> GradientStop { return gradientStops[index]; }",
  ].join("\n"),
});
export const GRADIENT_ACCESS_CONSTANTS = Object.freeze({
  storage: GRADIENT_ACCESS_CONSTANTS_STORAGE,
  dataTexture: Object.freeze({
    GRADIENT_ADDRESS_SPACE: "",
    GRADIENT_RECORDS_TYPE: "texture_2d<f32>",
    GRADIENT_STOPS_TYPE: "texture_2d<f32>",
    GRADIENT_ACCESS_WGSL: [
      "fn gradientDataTexel(data: texture_2d<f32>, index: u32) -> vec4f {",
      "  let width = textureDimensions(data).x;",
      "  return textureLoad(data, vec2u(index % width, index / width), 0);",
      "}",
      "fn gradientRecordAt(index: u32) -> GradientRecord {",
      "  let header = gradientDataTexel(gradientRecords, index * 3u);",
      "  let low = gradientDataTexel(gradientRecords, index * 3u + 1u);",
      "  let high = gradientDataTexel(gradientRecords, index * 3u + 2u);",
      "  return GradientRecord(u32(header.x), u32(header.y), u32(header.z), u32(header.w),",
      "    low.x, low.y, low.z, low.w, high.x, high.y, high.z, high.w);",
      "}",
      "fn gradientStopAt(index: u32) -> GradientStop {",
      "  return GradientStop(gradientDataTexel(gradientStops, index * 2u),",
      "    gradientDataTexel(gradientStops, index * 2u + 1u).x, array<u32, 7>());",
      "}",
    ].join("\n"),
  }),
});

export const SHADER_CONSTANTS = Object.freeze({
  MAX_SHADER_CLIP_ENTRIES,
  ...GRADIENT_ACCESS_CONSTANTS_STORAGE,
  GRAD_SRGB_TO_XYZ: wgslMat3(KERNEL_MATRICES[KERNEL_MATRIX_INDEX.srgbToXyz]),
  GRAD_XYZ_TO_SRGB: wgslMat3(KERNEL_MATRICES[KERNEL_MATRIX_INDEX.xyzToSrgb]),
  GRAD_XYZ_TO_REC2020: wgslMat3(
    KERNEL_MATRICES[KERNEL_MATRIX_INDEX.xyzToRec2020],
  ),
  GRAD_XYZ_TO_DISPLAY_P3: wgslMat3(
    KERNEL_MATRICES[KERNEL_MATRIX_INDEX.xyzToDisplayP3],
  ),
  GRAD_ADAPT_D50_TO_D65: wgslMat3(
    KERNEL_MATRICES[KERNEL_MATRIX_INDEX.adaptD50ToD65],
  ),
  GRAD_DISPLAY_P3_TO_XYZ: wgslMat3(
    KERNEL_MATRICES[KERNEL_MATRIX_INDEX.displayP3ToXyz],
  ),
  GRAD_A98_RGB_TO_XYZ: wgslMat3(
    KERNEL_MATRICES[KERNEL_MATRIX_INDEX.a98RgbToXyz],
  ),
  GRAD_PROPHOTO_RGB_TO_XYZ_D50: wgslMat3(
    KERNEL_MATRICES[KERNEL_MATRIX_INDEX.prophotoRgbToXyz],
  ),
  GRAD_REC2020_TO_XYZ: wgslMat3(
    KERNEL_MATRICES[KERNEL_MATRIX_INDEX.rec2020ToXyz],
  ),
  GRAD_OKLAB_LAB_TO_LMS: wgslMat3(
    KERNEL_MATRICES[KERNEL_MATRIX_INDEX.oklabLabToLms],
  ),
  GRAD_OKLAB_LMS_TO_XYZ: wgslMat3(
    KERNEL_MATRICES[KERNEL_MATRIX_INDEX.oklabLmsToXyzD65],
  ),
  GRAD_D50_WHITE: XYZ_WHITE_D50.join(", "),
  GRAD_LAB_EPSILON: 216 / 24389,
  GRAD_LAB_KAPPA: 24389 / 27,
});

// The source-convert variants: float sources and sixteen-bit integer
// sources normalized by alphaParams.y.
export const SOURCE_CONVERT_CONSTANTS = Object.freeze({
  float: Object.freeze({
    SOURCE_TEXTURE_TYPE: "texture_2d<f32>",
    SOURCE_FETCH: "textureLoad(srcTex, texel, 0)",
  }),
  uint: Object.freeze({
    SOURCE_TEXTURE_TYPE: "texture_2d<u32>",
    SOURCE_FETCH: "vec4f(textureLoad(srcTex, texel, 0)) * uniforms.alphaParams.y",
  }),
});

// The source-convert variants of the GLSL family (src/shaders/*.glsl):
// float sources and sixteen-bit integer sources.
export const GLSL_SOURCE_CONVERT_CONSTANTS = Object.freeze({
  float: Object.freeze({
    SOURCE_TEXTURE_TYPE: "sampler2D",
    SOURCE_FETCH: "texelFetch(srcTex, texel, 0)",
  }),
  uint: Object.freeze({
    SOURCE_TEXTURE_TYPE: "usampler2D",
    SOURCE_FETCH: "vec4(texelFetch(srcTex, texel, 0)) * uniforms.alphaParams.y",
  }),
});

// The shader sources of core/engine/gpu-pipelines.watpart, in its order.
export const PIPELINE_LIBRARY_SHADERS = Object.freeze([
  ["rect", {}],
  ["tile-clear", {}],
  ["composite", {}],
  ["mask-combine", {}],
  ["box-blur", {}],
  ["drop-shadow", {}],
  ["text", {}],
  ["svg-path", {}],
  ["image", {}],
  ["box-shadow", {}],
  ["downsample", {}],
  ["source-convert", SOURCE_CONVERT_CONSTANTS.float],
  ["source-convert", SOURCE_CONVERT_CONSTANTS.uint],
]);

// The sources of a GLSL pipeline library (gpu-pipelines.watpart), in the
// order of PIPELINE_LIBRARY_SHADERS: the GLSL family has no override
// constants, so image has one variant for each value of GROUP_STRAIGHT_COLOR.
export const PIPELINE_LIBRARY_GLSL_SHADERS = Object.freeze([
  ["rect", {}],
  ["tile-clear", {}],
  ["composite", {}],
  ["mask-combine", {}],
  ["box-blur", {}],
  ["drop-shadow", {}],
  ["text", {}],
  ["svg-path", {}],
  ["image", { GROUP_STRAIGHT_COLOR: "false" }],
  ["box-shadow", {}],
  ["downsample", {}],
  ["source-convert", GLSL_SOURCE_CONVERT_CONSTANTS.float],
  ["source-convert", GLSL_SOURCE_CONVERT_CONSTANTS.uint],
  ["image", { GROUP_STRAIGHT_COLOR: "true" }],
]);
