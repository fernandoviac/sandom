// The WebGL 2 device: one shared OpenGL ES 3.0 context, its measured
// capabilities, and the capability record that its binding reports
// (core/engine/gpu-execution.watpart, gpu_stream_capabilities).
//
// One context serves every surface. A browser force-loses the oldest WebGL
// context past a small cap for each page (about 16 in Chrome), so one context
// for each surface fails when a page renders many sizes. The canvas of the
// context is not presented: each surface renders into its own framebuffer
// texture.
//
// The probe measures values. It does not compare them with a minimum:
// renderer-core refuses a device below a minimum from the limit fields of
// the capability record.
import { GPU_CAPABILITY, GPU_SHADER_FAMILY } from "./gpu-capabilities.js";
import { createNativeWebgl2Context } from "./native-webgl2-adapter.js";
import { rendererHelperCore } from "./wasm/renderer-helper-core.js";
import { layoutConstant } from "./wasm/layout-table.js";

const CONTEXT_ATTRIBUTES = Object.freeze({
  alpha: true,
  antialias: false,
  depth: false,
  stencil: false,
  premultipliedAlpha: false,
  preserveDrawingBuffer: false,
});

// The context of an OffscreenCanvas or a document canvas, or the native
// OpenGL ES context of native-gles in Deno, Node and Bun.
async function createContext() {
  let canvas = null;
  if (typeof OffscreenCanvas !== "undefined") {
    const candidate = new OffscreenCanvas(4, 4);
    if (typeof candidate.getContext === "function") canvas = candidate;
  }
  if (canvas === null && typeof document !== "undefined") {
    const candidate = document.createElement("canvas");
    if (typeof candidate.getContext === "function") canvas = candidate;
  }
  if (canvas !== null) {
    const gl = canvas.getContext("webgl2", CONTEXT_ATTRIBUTES);
    if (gl) {
      canvas.width = 4;
      canvas.height = 4;
      return {
        gl,
        canvas,
        backendInfo: Object.freeze({
          host: "browser",
          implementation: "WebGL 2",
          version: gl.getParameter(gl.VERSION),
          vendor: gl.getParameter(gl.VENDOR),
          renderer: gl.getParameter(gl.RENDERER),
        }),
      };
    }
  }
  const gl = await createNativeWebgl2Context(4, 4);
  return { gl, canvas: null, backendInfo: gl.backendInfo };
}

const SELF_TEST_VERTEX = `#version 300 es
void main() {
  vec2 corner = vec2(float((gl_VertexID & 1) << 2), float((gl_VertexID & 2) << 1)) - 1.0;
  gl_Position = vec4(corner, 0.0, 1.0);
}`;
const SELF_TEST_FRAGMENT = `#version 300 es
precision highp float;
layout(location = 0) out vec4 fragmentColor;
void main() { fragmentColor = vec4(1.0, 0.0, 0.0, 1.0); }`;

function compileSelfTestStage(gl, kind, source) {
  const shader = gl.createShader(kind);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(`WebGL 2 device self-test: a shader does not compile: ${log}`);
  }
  return shader;
}

// Draws one opaque red triangle over a 4x4 rgba8 framebuffer texture with
// source-over blending, and reads one pixel back: the probe tests the
// operations, not only the limits.
function selfTest(gl) {
  const vertex = compileSelfTestStage(gl, gl.VERTEX_SHADER, SELF_TEST_VERTEX);
  const fragment = compileSelfTestStage(gl, gl.FRAGMENT_SHADER, SELF_TEST_FRAGMENT);
  const program = gl.createProgram();
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);
  const texture = gl.createTexture();
  const framebuffer = gl.createFramebuffer();
  const vertexArray = gl.createVertexArray();
  const pixel = new Uint8Array(4);
  try {
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(`WebGL 2 device self-test: the program does not link: ${gl.getProgramInfoLog(program)}`);
    }
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, 4, 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    gl.viewport(0, 0, 4, 4);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(program);
    gl.bindVertexArray(vertexArray);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.readPixels(2, 2, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
  } finally {
    gl.disable(gl.BLEND);
    gl.bindVertexArray(null);
    gl.useProgram(null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteVertexArray(vertexArray);
    gl.deleteFramebuffer(framebuffer);
    gl.deleteTexture(texture);
    gl.deleteProgram(program);
  }
  if (pixel[0] !== 255 || pixel[1] !== 0 || pixel[2] !== 0 || pixel[3] !== 255) {
    throw new Error(`WebGL 2 device self-test: a draw read back [${pixel.join(", ")}], expected [255, 0, 0, 255]`);
  }
}

// The measured values and the capability record of a context.
function measure(gl) {
  const colorBufferFloat = gl.getExtension("EXT_color_buffer_float") !== null;
  const measured = Object.freeze({
    maxTextureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE),
    maxVertexAttributes: gl.getParameter(gl.MAX_VERTEX_ATTRIBS),
    maxFragmentUniformVectors: gl.getParameter(gl.MAX_FRAGMENT_UNIFORM_VECTORS),
    maxUniformBlockSize: gl.getParameter(gl.MAX_UNIFORM_BLOCK_SIZE),
    uniformOffsetAlignment: gl.getParameter(gl.UNIFORM_BUFFER_OFFSET_ALIGNMENT),
    maxTextureUnits: gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS),
    colorBufferFloat,
  });
  const capabilities = Object.freeze({
    family: GPU_SHADER_FAMILY.glsl,
    capabilities: GPU_CAPABILITY.floatReadbackBinary32 | (colorBufferFloat ? GPU_CAPABILITY.floatRenderTargets : 0),
    maxTextureSize: measured.maxTextureSize,
    maxUniformBlockSize: measured.maxUniformBlockSize,
    uniformOffsetAlignment: measured.uniformOffsetAlignment,
    maxTextureUnits: measured.maxTextureUnits,
  });
  return { measured, capabilities };
}

const DEVICE_STATE = Object.freeze({
  ready: layoutConstant("GPU_DEVICE_READY"),
  lost: layoutConstant("GPU_DEVICE_LOST"),
  restoring: layoutConstant("GPU_DEVICE_RESTORING"),
  failed: layoutConstant("GPU_DEVICE_FAILED"),
});
const DEVICE_STATE_NAMES = new Map(Object.entries(DEVICE_STATE).map(([name, value]) => [value, name]));

// The loss of a WebGL 2 context: a render that the loss interrupts, or one
// that starts while the context is lost, throws it.
export class Webgl2ContextLostError extends Error {
  constructor(message) {
    super(message);
    this.name = "Webgl2ContextLostError";
  }
}

// Creates the WebGL 2 device. Its capability record has the GLSL ES 3.00
// family, no compute and no storage buffers, rgba16float as a blended render
// target when EXT_color_buffer_float is available, binary32 float readback
// rows (readPixels with RGBA and FLOAT), and no extended-range presentation.
//
// The device follows the loss and the restoration of its context with the
// device state of renderer-core (gpu_device_transition): ready, lost,
// restoring, ready, or failed. Each restoration starts an epoch: `lost` is
// the promise of the current epoch, which settles at the next loss, as
// GPUDevice.lost does, so each owner of GPU state on the device releases it
// then and creates it again on the restored context. `whenUsable()`
// resolves when the device is ready, and rejects when it failed.
export async function createWebgl2Device() {
  const { gl, canvas, backendInfo } = await createContext();
  gl.activate?.();
  const { measured, capabilities } = measure(gl);
  selfTest(gl);
  const stateCore = rendererHelperCore();
  const state = stateCore.gpu_device_state_create();
  const stateName = () => DEVICE_STATE_NAMES.get(stateCore.gpu_device_state(state));
  const transition = (next) => {
    const from = stateName();
    if (!stateCore.gpu_device_transition(state, DEVICE_STATE[next])) {
      throw new Error(`the WebGL 2 device cannot move from ${from} to ${next}`);
    }
  };
  let destroyed = false;
  let failure = null;
  // The promise of the current epoch; it settles at the next loss.
  let settleLost;
  let lost;
  const newEpoch = () => {
    lost = new Promise((resolve) => {
      settleLost = resolve;
    });
  };
  newEpoch();
  // The restoration that the current loss waits for.
  let restoration = null;
  const events = canvas ?? gl;
  events.addEventListener?.("webglcontextlost", (event) => {
    // Without preventDefault() the browser does not restore the context.
    event.preventDefault();
    if (destroyed) return;
    transition("lost");
    let resolve;
    let reject;
    const promise = new Promise((resolveRestoration, rejectRestoration) => {
      resolve = resolveRestoration;
      reject = rejectRestoration;
    });
    // A failed restoration has no waiter until a render asks for one.
    promise.catch(() => {});
    restoration = { promise, resolve, reject };
    settleLost({ reason: "unknown", message: "the WebGL 2 context was lost" });
  });
  events.addEventListener?.("webglcontextrestored", () => {
    if (destroyed) return;
    transition("restoring");
    const waiting = restoration;
    try {
      gl.activate?.();
      const restored = measure(gl);
      // A restored context with other capabilities serves none of the
      // device's choices.
      if (JSON.stringify(restored.capabilities) !== JSON.stringify(capabilities)) {
        throw new Error(`the restored WebGL 2 context has the capability record ${JSON.stringify(restored.capabilities)}, ` +
          `not the device's ${JSON.stringify(capabilities)}; create a new device`);
      }
      selfTest(gl);
    } catch (error) {
      failure = new Error(`the WebGL 2 device failed to restore its context: ${error.message}`, { cause: error });
      transition("failed");
      waiting.reject(failure);
      return;
    }
    newEpoch();
    transition("ready");
    restoration = null;
    waiting.resolve();
  });
  // The default framebuffer of the context as a presentation target: the
  // binding binds no framebuffer object for it. Its size is the canvas's.
  const defaultFramebuffer = Object.freeze({
    type: "texture", gl: 0, format: 0, levels: 1, baseLevel: 0, maxLevel: 0,
    framebuffers: new Map([[0, null]]),
    get width() { return canvas?.width ?? 0; },
    get height() { return canvas?.height ?? 0; },
  });
  return Object.freeze({
    kind: "webgl2",
    gl,
    canvas,
    defaultFramebuffer,
    backendInfo,
    measured,
    capabilities,
    // "ready", "lost", "restoring" or "failed".
    get state() {
      return stateName();
    },
    // The count of restorations.
    get epoch() {
      return stateCore.gpu_device_epoch(state);
    },
    get contextLost() {
      return stateName() !== "ready";
    },
    get destroyed() {
      return destroyed;
    },
    get lost() {
      return lost;
    },
    // Resolves when the device is ready; rejects with its failure.
    whenUsable() {
      if (destroyed) return Promise.reject(new Error("the WebGL 2 device is destroyed"));
      if (failure !== null) return Promise.reject(failure);
      if (restoration !== null) return restoration.promise;
      return Promise.resolve();
    },
    // Releases a native context. A browser context ends with its canvas.
    destroy() {
      if (destroyed) return;
      destroyed = true;
      settleLost({ reason: "destroyed", message: "the WebGL 2 device was destroyed" });
      restoration?.reject(new Error("the WebGL 2 device is destroyed"));
      stateCore.gpu_device_state_destroy(state);
      gl.destroy?.();
    },
  });
}

export function isWebgl2Device(value) {
  return value?.kind === "webgl2" && value.capabilities?.family === GPU_SHADER_FAMILY.glsl;
}
