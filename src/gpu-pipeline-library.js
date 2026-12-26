// The shared pipeline library binding. Renderer-core
// (core/engine/gpu-pipelines.watpart) records the shader modules, pipeline
// descriptors, blend states, vertex layouts, the unit quad, and the
// placeholder texture of one device and color format. This module composes
// the WGSL sources, reports compilation errors, and answers record 17
// imports with the library's pipelines.
import { createGpuBinding } from "./gpu-binding.js";
import { composeShaderBytes } from "./shaders/compose.js";
import { GRADIENT_ACCESS_CONSTANTS, PIPELINE_LIBRARY_GLSL_SHADERS, PIPELINE_LIBRARY_SHADERS, SHADER_CONSTANTS } from "./shaders/constants.js";
import { GPU_SHADER_FAMILY } from "./gpu-capabilities.js";
import { rendererHelperCore } from "./wasm/renderer-helper-core.js";
import { layoutConstant } from "./wasm/layout-table.js";

const FORMATS = ["rgba8unorm", "rgba16float"];
// The shader source rows of gpu-pipelines.watpart, by WAT name.
const GPU_PIPELINE_SOURCE = Object.freeze(Object.fromEntries(["SIZE", "POINTER", "LENGTH"]
  .map((name) => [name, layoutConstant(`GPU_PIPELINE_SOURCE_${name}`)])));
const GRADIENT_ACCESS = Object.freeze({
  storage: layoutConstant("GPU_GRADIENT_ACCESS_STORAGE"),
  dataTexture: layoutConstant("GPU_GRADIENT_ACCESS_DATA_TEXTURE"),
});
const decoder = new TextDecoder();

export async function createGpuPipelineLibrary(device, colorFormat) {
  const format = FORMATS.indexOf(colorFormat);
  if (format < 0) {
    throw new Error(`GPU pipeline library format ${colorFormat}: expected rgba8unorm or rgba16float`);
  }
  const core = rendererHelperCore();
  const gpu = createGpuBinding(core, device, { label: "pipeline library" });
  // Renderer-core selects the shader family and the gradient access from the
  // capability record of the device.
  const glsl = core.gpu_stream_shader_family(gpu.stream) === GPU_SHADER_FAMILY.glsl;
  const gradientAccess = core.gpu_stream_gradient_access(gpu.stream) === GRADIENT_ACCESS.storage
    ? GRADIENT_ACCESS_CONSTANTS.storage : GRADIENT_ACCESS_CONSTANTS.dataTexture;
  const sources = (glsl ? PIPELINE_LIBRARY_GLSL_SHADERS : PIPELINE_LIBRARY_SHADERS).map(([name, variant]) => ({
    name,
    ...composeShaderBytes(core, name, { ...SHADER_CONSTANTS, ...gradientAccess, ...variant }, glsl ? "glsl" : "wgsl"),
  }));
  const table = gpu.input(sources.length * GPU_PIPELINE_SOURCE.SIZE);
  sources.forEach((source, index) => {
    table.setUint32(index * GPU_PIPELINE_SOURCE.SIZE + GPU_PIPELINE_SOURCE.POINTER, source.pointer, true);
    table.setUint32(index * GPU_PIPELINE_SOURCE.SIZE + GPU_PIPELINE_SOURCE.LENGTH, source.length, true);
  });
  const state = core.gpu_pipeline_library_create(gpu.stream, format, table.byteOffset);
  gpu.execute();

  // createShaderModule never throws on invalid WGSL: the module is invalid,
  // every pipeline from it draws nothing, and only getCompilationInfo()
  // reports the cause. The WebGL 2 binding throws when a GLSL program does
  // not compile or link.
  const reports = glsl ? [] : await Promise.all(sources.map((_, index) =>
    gpu.resource(core.gpu_pipeline_library_module(state, index)).getCompilationInfo()
  ));
  const failures = [];
  reports.forEach((report, index) => {
    const errors = report.messages.filter((message) => message.type === "error");
    if (errors.length === 0) return;
    const sourceLines = decoder.decode(
      new Uint8Array(core.memory.buffer, sources[index].pointer, sources[index].length),
    ).split("\n");
    for (const message of errors) {
      const sourceLine = sourceLines[message.lineNum - 1]?.trim() ?? "<source unavailable>";
      failures.push(`  ${sources[index].name} line ${message.lineNum}:${message.linePos} — ${message.message}\n    ${sourceLine}`);
    }
  });
  if (failures.length > 0) {
    core.gpu_pipeline_library_destroy(state);
    gpu.close();
    throw new Error(`WGSL compilation failed:\n${failures.join("\n")}`);
  }

  let destroyed = false;
  return Object.freeze({
    pipeline(identity) {
      if (destroyed) throw new Error("GPU pipeline library is destroyed");
      const handle = core.gpu_pipeline_library_get(state, identity);
      gpu.execute();
      return gpu.resource(handle);
    },
    quadBuffer: gpu.resource(core.gpu_pipeline_library_quad(state)),
    placeholderTexture: gpu.resource(core.gpu_pipeline_library_placeholder(state)),
    destroy() {
      if (destroyed) return;
      destroyed = true;
      core.gpu_pipeline_library_destroy(state);
      gpu.close();
    },
    // After the loss or the destruction of the device: releases the
    // library's native state without GPU work on the device.
    abandon() {
      if (destroyed) return;
      destroyed = true;
      core.gpu_pipeline_library_destroy(state);
      gpu.abandon();
    },
  });
}
