// The canvas presentation binding (docs/specifications/gpu-command-stream.md).
// Renderer-core (core/engine/gpu-presentation.watpart) selects the
// presentation shader mode, the color matrix, the pipeline, and each
// frame's pass. This module configures the canvas, imports the working and
// canvas textures, and executes the records on the presenter's device.
//
// The presenter sizes the canvas to each presented texture. With a
// GPU-thread device (src/gpu-thread.js), as a browser worker's renderer has,
// it takes the OffscreenCanvas: it transfers it to the GPU thread, which
// presents from that device, and sizes it there. The host does not use the
// canvas afterwards.
//
// A WebGL 2 device (src/webgl2-device.js) presents into the default
// framebuffer of its shared context, then hands the frame to the visible
// canvas with transferToImageBitmap and a bitmaprenderer context. No frame
// reaches the processor.
//
// A server host presents onto a canvas of its own, such as the
// OffscreenCanvas of sandom-gpu-host (bindings/canvas.js), whose
// getContext("webgpu") gives a GPUCanvasContext; its device may be a
// GPUDevice of the native GPU host (src/native-gpu-host.js).
import { createGpuBinding } from "./gpu-binding.js";
import { isNativeGpuDevice, nativeGpuHostOf } from "./native-gpu-host.js";
import { composeShaderBytes } from "./shaders/compose.js";
import { rendererHelperCore } from "./wasm/renderer-helper-core.js";
import { adoptGpuThreadCanvas, flushGpuThread, gpuThreadResource, sizeGpuThreadCanvas } from "./dom/webgpu-facade.js";
import { gpuRefusalError } from "./gpu-capabilities.js";
import { isWebgl2Device } from "./webgl2-device.js";

const TEXTURE_FORMATS = Object.freeze({
  rgba8unorm: 0,
  rgba16float: 1,
  bgra8unorm: 7,
});
// The host's canvas types and WebGPU, taken when the module loads:
// renderComponent() replaces these globals in its realm, and a host presents
// onto its own canvas, such as one that a page transferred to the worker.
const HostHTMLCanvasElement = globalThis.HTMLCanvasElement;
const HostOffscreenCanvas = globalThis.OffscreenCanvas;
const hostGpu = globalThis.navigator?.gpu;

export function createCanvasPresenter({
  canvas,
  device,
  renderMode = "standard",
  extended = false,
  colorSpace = extended ? "display-p3" : "srgb",
  alphaMode = renderMode === "high-dynamic-range" ? "opaque" : "premultiplied",
}) {
  const isHTMLCanvas = HostHTMLCanvasElement !== undefined &&
    canvas instanceof HostHTMLCanvasElement;
  const isOffscreenCanvas = HostOffscreenCanvas !== undefined &&
    canvas instanceof HostOffscreenCanvas;
  if (!isHTMLCanvas && !isOffscreenCanvas && typeof canvas?.getContext !== "function") {
    throw new TypeError(
      'createCanvasPresenter: canvas must be an HTMLCanvasElement, an OffscreenCanvas, or a server host\'s canvas with getContext("webgpu")',
    );
  }
  if (isWebgl2Device(device)) return createWebgl2CanvasPresenter({ canvas, device, renderMode, colorSpace });
  if (!device || typeof device.createShaderModule !== "function") {
    throw new TypeError("createCanvasPresenter: device must be a GPUDevice or a WebGL 2 device");
  }
  const nativeDevice = isNativeGpuDevice(device);
  if (renderMode !== "standard" && renderMode !== "high-dynamic-range") {
    throw new RangeError(
      `createCanvasPresenter: unknown render mode "${renderMode}"`,
    );
  }
  if (renderMode === "high-dynamic-range" && !extended) {
    throw new Error(
      "createCanvasPresenter: high-dynamic-range rendering requires an extended rgba16float canvas",
    );
  }
  const threadDevice = gpuThreadResource(device) !== null;
  if (threadDevice && isHTMLCanvas) {
    throw new TypeError(
      "createCanvasPresenter: a GPU-thread device presents onto an OffscreenCanvas, which the presenter transfers to the GPU thread; give it one, such as from transferControlToOffscreen()",
    );
  }
  // A worker's GPU-thread device takes the host's OffscreenCanvas to its
  // thread; a server host's canvas, and any canvas of a native GPU host's
  // device, makes its textures with the device itself.
  const adoptedCanvas = threadDevice && isOffscreenCanvas && !nativeDevice;

  const context = adoptedCanvas ? adoptGpuThreadCanvas(device, canvas) : canvas.getContext("webgpu");
  if (!context) {
    throw new Error(
      "createCanvasPresenter: the browser did not provide a WebGPU canvas",
    );
  }
  const format = extended
    ? "rgba16float"
    : nativeDevice ? nativeGpuHostOf(device).preferredCanvasFormat : hostGpu.getPreferredCanvasFormat();
  const formatIndex = TEXTURE_FORMATS[format];
  if (formatIndex === undefined) {
    throw new Error(
      `createCanvasPresenter: canvas format "${format}" is not rgba8unorm, bgra8unorm, or rgba16float`,
    );
  }
  if (colorSpace !== "srgb" && colorSpace !== "display-p3") {
    throw new RangeError(
      `createCanvasPresenter: unknown canvas color space "${colorSpace}"`,
    );
  }
  context.configure({
    device,
    format,
    colorSpace,
    alphaMode,
    toneMapping: { mode: extended ? "extended" : "standard" },
  });

  const core = rendererHelperCore();
  const gpu = createGpuBinding(core, device, { label: "canvas presentation" });
  const shader = composeShaderBytes(core, "canvas-presentation");
  const state = core.gpu_presentation_create(
    gpu.stream,
    shader.pointer,
    shader.length,
    formatIndex,
    renderMode === "high-dynamic-range" ? 1 : 0,
    colorSpace === "display-p3" ? 1 : 0,
  );
  if (state === 0) {
    const error = gpuRefusalError(core, gpu.stream, "high-dynamic-range presentation");
    gpu.close();
    throw error;
  }
  gpu.execute();
  let destroyed = false;
  // The canvas's size, on the GPU thread for an adopted canvas.
  let canvasWidth = 0;
  let canvasHeight = 0;

  return Object.freeze({
    format,
    dynamicRange: extended ? "high-dynamic-range" : "standard",
    present(textureImage) {
      if (destroyed) throw new Error("canvas presenter is destroyed");
      if (!textureImage?.texture) {
        throw new TypeError("canvas presenter requires a GPU texture image");
      }
      const { width, height } = textureImage.texture;
      if (width !== canvasWidth || height !== canvasHeight) {
        if (adoptedCanvas) sizeGpuThreadCanvas(context, width, height);
        else {
          canvas.width = width;
          canvas.height = height;
        }
        canvasWidth = width;
        canvasHeight = height;
      }
      gpu.beginFrame();
      core.gpu_presentation_present(
        state,
        gpu.importResource(textureImage.texture),
        gpu.importResource(context.getCurrentTexture()),
      );
      gpu.execute();
      // The submit waits in the GPU thread's queue until a request carries
      // it; no request follows a presentation.
      if (threadDevice) flushGpuThread(device);
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      core.gpu_presentation_destroy(state);
      gpu.close();
      context.unconfigure();
    },
  });
}

// The presenter of a WebGL 2 device: renderer-core records the presentation
// pass into the default framebuffer of the device's shared context
// (device.defaultFramebuffer), and the visible canvas takes the frame
// through a bitmaprenderer context.
function createWebgl2CanvasPresenter({ canvas, device, renderMode, colorSpace }) {
  if (renderMode !== "standard" && renderMode !== "high-dynamic-range") {
    throw new RangeError(`createCanvasPresenter: unknown render mode "${renderMode}"`);
  }
  if (colorSpace !== "srgb" && colorSpace !== "display-p3") {
    throw new RangeError(`createCanvasPresenter: unknown canvas color space "${colorSpace}"`);
  }
  const shared = device.canvas;
  if (typeof shared?.transferToImageBitmap !== "function") {
    throw new TypeError("createCanvasPresenter: this WebGL 2 device has no OffscreenCanvas to present from; a native OpenGL ES context presents no canvas");
  }
  const visible = canvas?.getContext?.("bitmaprenderer");
  if (!visible) throw new TypeError("createCanvasPresenter: the canvas gave no bitmaprenderer context for a WebGL 2 frame");
  const { gl } = device;
  if (colorSpace === "display-p3" && !("drawingBufferColorSpace" in gl)) {
    throw new Error("createCanvasPresenter: this WebGL 2 context has no drawingBufferColorSpace; present display-p3 on a context that has it, or present srgb");
  }
  if ("drawingBufferColorSpace" in gl) gl.drawingBufferColorSpace = colorSpace;
  const core = rendererHelperCore();
  // The presentation program of the current epoch of the device: a
  // restoration of the lost context records it again.
  const build = () => {
    const binding = createGpuBinding(core, device, { label: "canvas presentation" });
    const shader = composeShaderBytes(core, "canvas-presentation", {}, "glsl");
    const presentation = core.gpu_presentation_create(binding.stream, shader.pointer, shader.length, TEXTURE_FORMATS.rgba8unorm,
      renderMode === "high-dynamic-range" ? 1 : 0, colorSpace === "display-p3" ? 1 : 0);
    if (presentation === 0) {
      const error = gpuRefusalError(core, binding.stream, "high-dynamic-range presentation");
      binding.close();
      throw error;
    }
    binding.execute();
    return { gpu: binding, state: presentation, epoch: device.epoch };
  };
  let current = build();
  let destroyed = false;
  return Object.freeze({
    format: "rgba8unorm",
    dynamicRange: "standard",
    present(textureImage) {
      if (destroyed) throw new Error("canvas presenter is destroyed");
      if (!textureImage?.texture) throw new TypeError("canvas presenter requires a GPU texture image");
      const { width, height } = textureImage.texture;
      if (shared.width !== width || shared.height !== height) {
        shared.width = width;
        shared.height = height;
      }
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      if (current.epoch !== device.epoch) {
        core.gpu_presentation_destroy(current.state);
        current.gpu.close();
        current = build();
      }
      const { gpu, state } = current;
      gpu.beginFrame();
      core.gpu_presentation_present(state, gpu.importResource(textureImage.texture), gpu.importResource(device.defaultFramebuffer));
      gpu.execute();
      visible.transferFromImageBitmap(shared.transferToImageBitmap());
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      core.gpu_presentation_destroy(current.state);
      current.gpu.close();
    },
  });
}
