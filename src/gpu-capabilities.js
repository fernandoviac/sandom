// The capability record of a GPU device (core/engine/gpu-execution.watpart,
// gpu_stream_capabilities): each binding reports the record of its device
// before the first record of its stream. A binding reports what its device
// has; renderer-core makes each choice from the record.
import { layoutConstant } from './wasm/layout-table.js';

export const GPU_SHADER_FAMILY = Object.freeze({
  wgsl: layoutConstant('GPU_SHADER_FAMILY_WGSL'),
  glsl: layoutConstant('GPU_SHADER_FAMILY_GLSL'),
});

export const GPU_CAPABILITY = Object.freeze({
  compute: layoutConstant('GPU_CAPABILITY_COMPUTE'),
  storageBuffers: layoutConstant('GPU_CAPABILITY_STORAGE_BUFFERS'),
  floatRenderTargets: layoutConstant('GPU_CAPABILITY_FLOAT_RENDER_TARGETS'),
  floatReadbackBinary32: layoutConstant('GPU_CAPABILITY_FLOAT_READBACK_BINARY32'),
  extendedRange: layoutConstant('GPU_CAPABILITY_EXTENDED_RANGE'),
  multisampledTextureRead: layoutConstant('GPU_CAPABILITY_MULTISAMPLED_TEXTURE_READ'),
});

// The record of `device`, a GPUDevice: WGSL, compute, storage buffers when
// the device has them in each stage, rgba16float as a blended render target
// and extended-range presentation (both in the core of WebGPU), reads of
// each sample of a multisampled texture, binary16 float readback rows, and
// the limits of the device.
export function gpuDeviceCapabilities(device) {
  // A WebGL 2 device (src/webgl2-device.js) carries its measured record.
  if (device.kind === 'webgl2') return device.capabilities;
  const limits = device.limits;
  return {
    family: GPU_SHADER_FAMILY.wgsl,
    capabilities: GPU_CAPABILITY.compute | GPU_CAPABILITY.floatRenderTargets | GPU_CAPABILITY.extendedRange |
      GPU_CAPABILITY.multisampledTextureRead |
      (limits.maxStorageBuffersPerShaderStage > 0 ? GPU_CAPABILITY.storageBuffers : 0),
    maxTextureSize: limits.maxTextureDimension2D,
    maxUniformBlockSize: limits.maxUniformBufferBindingSize,
    uniformOffsetAlignment: limits.minUniformBufferOffsetAlignment,
    maxTextureUnits: limits.maxSampledTexturesPerShaderStage,
  };
}

const REFUSAL = Object.freeze({
  compute: layoutConstant('GPU_REFUSAL_COMPUTE'),
  storageBuffers: layoutConstant('GPU_REFUSAL_STORAGE_BUFFERS'),
  extendedRange: layoutConstant('GPU_REFUSAL_EXTENDED_RANGE'),
  floatRenderTargets: layoutConstant('GPU_REFUSAL_FLOAT_RENDER_TARGETS'),
  maxTextureSize: layoutConstant('GPU_REFUSAL_MAX_TEXTURE_SIZE'),
  maxUniformBlockSize: layoutConstant('GPU_REFUSAL_MAX_UNIFORM_BLOCK_SIZE'),
  maxTextureUnits: layoutConstant('GPU_REFUSAL_MAX_TEXTURE_UNITS'),
});

// An operation that renderer-core refused for the capability record of the
// device: `reason` names the missing capability or the limit.
export class GpuCapabilityError extends Error {
  constructor(operation, reason, code) {
    super(`renderer-core refused ${operation}: ${reason}`);
    this.name = 'GpuCapabilityError';
    this.code = code;
  }
}

// The error of the last refusal of `stream` (gpu_stream_refusal) for
// `operation`.
export function gpuRefusalError(core, stream, operation) {
  const code = core.gpu_stream_refusal(stream);
  const observed = core.gpu_stream_refusal_observed(stream) >>> 0;
  const limit = core.gpu_stream_refusal_limit(stream) >>> 0;
  const reasons = new Map([
    [REFUSAL.compute, 'the device has no compute stage'],
    [REFUSAL.storageBuffers, 'the device has no storage buffers'],
    [REFUSAL.extendedRange, 'the device has no extended-range presentation; present in standard mode'],
    [REFUSAL.floatRenderTargets, 'the device has no blended rgba16float render target; request rgba8unorm'],
    [REFUSAL.maxTextureSize, `the maximum texture size ${observed} is below ${limit}`],
    [REFUSAL.maxUniformBlockSize, `the maximum uniform-block size ${observed} is below ${limit}`],
    [REFUSAL.maxTextureUnits, `the maximum texture units ${observed} are below ${limit}`],
  ]);
  return new GpuCapabilityError(operation,
    reasons.get(code) ?? `refusal code ${code} is unknown; update the host and renderer-core together`, code);
}

// Reports `record` (the form of gpuDeviceCapabilities) for `stream`. Throws
// a GpuCapabilityError for a device below a minimum of renderer-core.
export function reportGpuCapabilities(core, stream, record) {
  const accepted = core.gpu_stream_capabilities(stream, record.family, record.capabilities, record.maxTextureSize,
    record.maxUniformBlockSize, record.uniformOffsetAlignment, record.maxTextureUnits);
  if (!accepted) throw gpuRefusalError(core, stream, 'the GPU device');
}

export function reportGpuDeviceCapabilities(core, stream, device) {
  reportGpuCapabilities(core, stream, gpuDeviceCapabilities(device));
}
