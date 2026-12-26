// The WebGL 2 binding of the GPU command stream
// (docs/specifications/gpu-command-stream.md). It performs records 1 to 22,
// 25, 28 to 34 and 37 on the context of a WebGL 2 device
// (src/webgl2-device.js), and record 26 as a fence. It refuses records 23,
// 24, 27, 35 and 36, and an unknown kind: each error names the record kind
// and its byte offset.
//
// Queue order: the binding keeps the commands of each encoder in a list and
// performs the list when record 13 or 26 submits it. Records 4 and 18 write
// at once. Thus queue writes come before the commands of a later
// submission, as in WebGPU.
//
// Readback: a buffer with the MAP_READ usage is a processor copy. Record 21
// reads the pixels of a texture into it with readPixels when its encoder is
// submitted; records 22 and 33 copy it to renderer-core memory. The binding
// reports each completion with gpu_completion after the records of
// execute(): the context performs its commands in order, so the work of a
// submission is complete for each later command.
//
// Bind groups: OpenGL ES Shading Language 3.00 has no binding indices. The
// binding table of each program (record 37) gives the uniform-block point or
// the texture unit of each (group, binding) pair, and the binding of the
// sampler of each texture unit. A draw binds the resources of the bound
// groups through the table of the bound pipeline.
import { reportGpuCapabilities } from "./gpu-capabilities.js";
import { layoutConstant } from "./wasm/layout-table.js";
import { Webgl2ContextLostError } from "./webgl2-device.js";

const BINDING = Object.freeze({
  SIZE: layoutConstant("GPU_GLSL_BINDING_SIZE"),
  GROUP: layoutConstant("GPU_GLSL_BINDING_GROUP"),
  BINDING: layoutConstant("GPU_GLSL_BINDING_BINDING"),
  KIND: layoutConstant("GPU_GLSL_BINDING_KIND"),
  UNIT: layoutConstant("GPU_GLSL_BINDING_UNIT"),
  SAMPLER: layoutConstant("GPU_GLSL_BINDING_SAMPLER"),
  NAME: layoutConstant("GPU_GLSL_BINDING_NAME"),
  NAME_LENGTH: layoutConstant("GPU_GLSL_BINDING_NAME_LENGTH"),
  UNIFORM_BLOCK: layoutConstant("GPU_GLSL_RESOURCE_UNIFORM_BLOCK"),
  TEXTURE: layoutConstant("GPU_GLSL_RESOURCE_TEXTURE"),
});
const MAP_READ = 1;
const REFUSED_RECORDS = new Map([
  [23, "WebGL 2 has no compute passes; renderer-core emits no compute record for a device without compute"],
  [24, "WebGL 2 has no compute passes; renderer-core emits no compute record for a device without compute"],
  [27, "a WGSL shader module does not run on WebGL 2; a GLSL stream creates programs with record 37"],
  [35, "WebGL 2 has no override constants; a GLSL stream composes one program for each value"],
  [36, "WebGL 2 has no compute pipelines"],
]);
const FORMAT_NAMES = ["rgba8unorm", "rgba16float", "rgba16uint", "rgba32float", "r8unorm", "r8uint",
  "depth24plus-stencil8", "bgra8unorm", "rgba8unorm-srgb", "bgra8unorm-srgb", "rgba32uint"];

// Texture format index to its OpenGL ES 3.0 form: internal format, upload
// format and type, texel bytes, the typed array of an upload, whether it is
// an unsigned-integer format, and the readPixels format, type and pixel
// bytes (null when the binding does not read it back).
function textureFormats(gl) {
  return [
    { internal: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE, bytes: 4, array: Uint8Array, integer: false,
      read: { format: gl.RGBA, type: gl.UNSIGNED_BYTE, bytes: 4, array: Uint8Array } },
    { internal: gl.RGBA16F, format: gl.RGBA, type: gl.HALF_FLOAT, bytes: 8, array: Uint16Array, integer: false,
      read: { format: gl.RGBA, type: gl.FLOAT, bytes: 16, array: Float32Array } },
    { internal: gl.RGBA16UI, format: gl.RGBA_INTEGER, type: gl.UNSIGNED_SHORT, bytes: 8, array: Uint16Array, integer: true, read: null },
    { internal: gl.RGBA32F, format: gl.RGBA, type: gl.FLOAT, bytes: 16, array: Float32Array, integer: false,
      read: { format: gl.RGBA, type: gl.FLOAT, bytes: 16, array: Float32Array } },
    { internal: gl.R8, format: gl.RED, type: gl.UNSIGNED_BYTE, bytes: 1, array: Uint8Array, integer: false, read: null },
    { internal: gl.R8UI, format: gl.RED_INTEGER, type: gl.UNSIGNED_BYTE, bytes: 1, array: Uint8Array, integer: true, read: null },
    { internal: gl.DEPTH24_STENCIL8, format: null, type: null, bytes: 4, array: null, integer: false, read: null },
    null,
    { internal: gl.SRGB8_ALPHA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE, bytes: 4, array: Uint8Array, integer: false,
      read: { format: gl.RGBA, type: gl.UNSIGNED_BYTE, bytes: 4, array: Uint8Array } },
    null,
    { internal: gl.RGBA32UI, format: gl.RGBA_INTEGER, type: gl.UNSIGNED_INT, bytes: 16, array: Uint32Array, integer: true, read: null },
  ];
}

export function createWebgl2GpuBinding(core, device, effects = {}) {
  const { gl } = device;
  // The GL objects of a binding belong to the epoch of the context that it
  // starts in: a restoration of a lost context does not bring them back.
  const epoch = device.epoch;
  const stale = () => device.contextLost || device.epoch !== epoch;
  gl.activate?.();
  const stream = core.gpu_stream_create();
  try {
    reportGpuCapabilities(core, stream, device.capabilities);
  } catch (error) {
    core.gpu_stream_destroy(stream);
    throw error;
  }
  const formats = textureFormats(gl);
  const blendFactors = [gl.ZERO, gl.ONE, gl.SRC_COLOR, gl.ONE_MINUS_SRC_COLOR, gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA,
    gl.DST_COLOR, gl.ONE_MINUS_DST_COLOR, gl.DST_ALPHA, gl.ONE_MINUS_DST_ALPHA, gl.SRC_ALPHA_SATURATE,
    gl.CONSTANT_COLOR, gl.ONE_MINUS_CONSTANT_COLOR];
  const blendOperations = [gl.FUNC_ADD, gl.FUNC_SUBTRACT, gl.FUNC_REVERSE_SUBTRACT, gl.MIN, gl.MAX];
  const comparisons = [gl.NEVER, gl.LESS, gl.EQUAL, gl.LEQUAL, gl.GREATER, gl.NOTEQUAL, gl.GEQUAL, gl.ALWAYS];
  const stencilOperations = [gl.KEEP, gl.ZERO, gl.REPLACE, gl.INVERT, gl.INCR, gl.DECR, gl.INCR_WRAP, gl.DECR_WRAP];
  const topologies = [gl.TRIANGLES, gl.TRIANGLE_STRIP, gl.POINTS, gl.LINES, gl.LINE_STRIP];
  // Vertex attribute formats: component count and whether it is integer.
  const attributeFormats = [[1, false], [2, false], [3, false], [4, false], [1, true], [2, true], [3, true], [4, true]];
  const vertexArray = gl.createVertexArray();
  const resources = new Map();
  const owned = new Set();
  const imported = new WeakMap();
  const imports = new Set();
  const readbacks = new Map();
  const completions = new Map();
  // Completions of this execute(), reported after its records.
  const settled = [];
  let failure = null;
  let closed = false;
  let recordKind = 0;
  let recordOffset = 0;
  const decoder = new TextDecoder();

  function requireSpan(pointer, length) {
    if (pointer > core.memory.buffer.byteLength || length > core.memory.buffer.byteLength - pointer) {
      throw new RangeError(`GPU byte span ${pointer}+${length} exceeds memory size ${core.memory.buffer.byteLength}`);
    }
  }
  function text(pointer, length) {
    requireSpan(pointer, length);
    return decoder.decode(new Uint8Array(core.memory.buffer, pointer, length));
  }
  function requireResource(handle, type) {
    const resource = resources.get(handle >>> 0);
    if (resource === undefined) throw new Error(`GPU handle ${handle} is absent; import or create it before use`);
    if (type !== undefined && resource.type !== type) {
      throw new Error(`GPU handle ${handle} is a ${resource.type}; the record needs a ${type}`);
    }
    return resource;
  }
  function store(handle, resource, own = false) {
    if (handle === 0 || resources.has(handle)) throw new Error(`GPU handle ${handle} is zero or already bound`);
    resources.set(handle, resource);
    imported.set(resource, handle);
    if (own) owned.add(handle);
    else imports.add(handle);
  }
  function importResource(resource) {
    if (resource === null) return 0;
    let handle = imported.get(resource);
    if (handle === undefined) {
      handle = core.gpu_handle_allocate() >>> 0;
      imported.set(resource, handle);
    }
    if (!resources.has(handle)) store(handle, resource);
    return handle;
  }
  function release(resource) {
    if (resource.gl === null) return;
    if (resource.type === "buffer") {
      if (resource.gl !== null) gl.deleteBuffer(resource.gl);
    } else if (resource.type === "texture") {
      for (const framebuffer of resource.framebuffers.values()) gl.deleteFramebuffer(framebuffer);
      resource.framebuffers.clear();
      if (resource.renderbuffer) gl.deleteRenderbuffer(resource.gl);
      else gl.deleteTexture(resource.gl);
      resource.gl = null;
    } else if (resource.type === "sampler") {
      gl.deleteSampler(resource.gl);
    } else if (resource.type === "program") {
      gl.deleteProgram(resource.gl);
    }
  }
  function notifyReadbacks() {
    for (const [slot, operation] of readbacks) {
      if (failure !== null) {
        readbacks.delete(slot);
        operation.throw(failure);
      } else if (core.gpu_readback_state(slot) === 3) {
        readbacks.delete(slot);
        operation.reply();
      }
    }
    for (const [token, operation] of completions) {
      if (failure !== null) {
        completions.delete(token);
        operation.throw(failure);
      } else if (!core.gpu_operation_pending(stream, token)) {
        completions.delete(token);
        operation.reply();
      }
    }
  }

  // The framebuffer of one mip level of a texture.
  function framebuffer(texture, level) {
    let object = texture.framebuffers.get(level);
    if (object !== undefined) return object;
    object = attachmentFramebuffer(texture, level, null);
    texture.framebuffers.set(level, object);
    return object;
  }
  // A framebuffer of `texture` at `level` and of the depth-stencil texture
  // `depthStencil` when it is not null. A multisampled or depth-stencil
  // texture is a renderbuffer.
  function attachmentFramebuffer(texture, level, depthStencil) {
    const object = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, object);
    if (texture.renderbuffer) gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, texture.gl);
    else gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture.gl, level);
    if (depthStencil !== null) {
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.RENDERBUFFER, depthStencil.gl);
    }
    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    if (status !== gl.FRAMEBUFFER_COMPLETE) {
      gl.deleteFramebuffer(object);
      throw new Error(`a ${FORMAT_NAMES[texture.format]} texture (sample count ${texture.samples})` +
        (depthStencil === null ? "" : ` with a depth-stencil attachment (sample count ${depthStencil.samples})`) +
        ` is not a complete framebuffer (status 0x${status.toString(16)}); the device cannot render into this attachment set`);
    }
    return object;
  }

  // The state of the commands of one submitted list.
  function performList(commands) {
    const state = { pipeline: null, groups: [], vertexBuffers: [], enabled: new Set(), target: null };
    gl.bindVertexArray(vertexArray);
    for (const command of commands) command(state);
    for (const location of state.enabled) gl.disableVertexAttribArray(location);
    gl.bindVertexArray(null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.STENCIL_TEST);
  }
  function encoderOf(pass) {
    return requireResource(pass, "pass").encoder;
  }

  // Binds the resources of the bound groups through the table of the bound
  // pipeline's program.
  function bindGroups(state) {
    const { program } = state.pipeline;
    for (const row of program.rows) {
      const group = state.groups[row.group];
      if (group === undefined) throw new Error(`the draw needs bind group ${row.group}; bind it with record 8 before the draw`);
      const entry = group.entries.get(row.binding);
      if (entry === undefined) throw new Error(`bind group ${row.group} has no binding ${row.binding} (${row.name})`);
      if (row.kind === BINDING.UNIFORM_BLOCK) {
        if (entry.object.type !== "buffer" || entry.object.gl === null) throw new Error(`binding ${row.binding} (${row.name}) needs a GPU buffer`);
        gl.bindBufferRange(gl.UNIFORM_BUFFER, row.unit, entry.object.gl, 0, entry.object.size);
        continue;
      }
      const texture = entry.object;
      if (texture.type !== "texture") throw new Error(`binding ${row.binding} (${row.name}) needs a texture`);
      if (texture.renderbuffer) {
        throw new Error(`binding ${row.binding} (${row.name}) samples a ${texture.samples}-sample ${FORMAT_NAMES[texture.format]} texture; ` +
          "WebGL 2 samples no multisampled or depth-stencil texture (GPU_CAPABILITY_MULTISAMPLED_TEXTURE_READ is absent)");
      }
      gl.activeTexture(gl.TEXTURE0 + row.unit);
      gl.bindTexture(gl.TEXTURE_2D, texture.gl);
      const base = entry.mip === -1 ? 0 : entry.mip;
      const top = entry.mip === -1 ? texture.levels - 1 : entry.mip;
      if (texture.baseLevel !== base || texture.maxLevel !== top) {
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_BASE_LEVEL, base);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, top);
        texture.baseLevel = base;
        texture.maxLevel = top;
      }
      if (row.sampler === -1) {
        gl.bindSampler(row.unit, null);
      } else {
        const sampler = group.entries.get(row.sampler);
        if (sampler === undefined || sampler.object.type !== "sampler") {
          throw new Error(`bind group ${row.group} has no sampler at binding ${row.sampler} for ${row.name}`);
        }
        gl.bindSampler(row.unit, sampler.object.gl);
      }
    }
  }
  function bindVertexBuffers(state, firstInstance) {
    const used = new Set();
    state.pipeline.buffers.forEach((layout, slot) => {
      const bound = state.vertexBuffers[slot];
      if (bound === undefined) throw new Error(`the draw needs vertex buffer slot ${slot}; bind it with record 9`);
      gl.bindBuffer(gl.ARRAY_BUFFER, bound.buffer.gl);
      const shift = layout.instance ? firstInstance * layout.stride : 0;
      for (const attribute of layout.attributes) {
        const [components, integer] = attributeFormats[attribute.format];
        const offset = bound.offset + attribute.offset + shift;
        if (integer) gl.vertexAttribIPointer(attribute.location, components, gl.UNSIGNED_INT, layout.stride, offset);
        else gl.vertexAttribPointer(attribute.location, components, gl.FLOAT, false, layout.stride, offset);
        gl.vertexAttribDivisor(attribute.location, layout.instance ? 1 : 0);
        if (!state.enabled.has(attribute.location)) gl.enableVertexAttribArray(attribute.location);
        used.add(attribute.location);
      }
    });
    for (const location of state.enabled) {
      if (!used.has(location)) gl.disableVertexAttribArray(location);
    }
    state.enabled = used;
  }
  function applyPipeline(pipeline) {
    const depthStencil = pipeline.depthStencil;
    if (depthStencil === null) {
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.STENCIL_TEST);
    } else {
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(depthStencil.depthCompare);
      gl.depthMask(depthStencil.depthWrite);
      gl.enable(gl.STENCIL_TEST);
      // The vertex stages negate the clip-space y of WGSL, which reverses
      // the winding: a WebGPU front face (counter-clockwise) is clockwise.
      gl.frontFace(gl.CW);
      for (const [face, state] of [[gl.FRONT, depthStencil.front], [gl.BACK, depthStencil.back]]) {
        gl.stencilFuncSeparate(face, state.compare, 0, depthStencil.readMask);
        gl.stencilOpSeparate(face, state.fail, state.depthFail, state.pass);
        gl.stencilMaskSeparate(face, depthStencil.writeMask);
      }
    }
    gl.useProgram(pipeline.program.gl);
    const mask = pipeline.writeMask;
    gl.colorMask(Boolean(mask & 1), Boolean(mask & 2), Boolean(mask & 4), Boolean(mask & 8));
    if (pipeline.blend === null) {
      gl.disable(gl.BLEND);
    } else {
      gl.enable(gl.BLEND);
      const [colorSource, colorDestination, colorOperation, alphaSource, alphaDestination, alphaOperation] = pipeline.blend;
      gl.blendFuncSeparate(colorSource, colorDestination, alphaSource, alphaDestination);
      gl.blendEquationSeparate(colorOperation, alphaOperation);
    }
  }
  function beginPass(texture, level, load, clear, depthStencil = null) {
    return (state) => {
      if (depthStencil === null) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer(texture, level));
      } else {
        // A framebuffer of one pass: the pass end deletes it.
        state.passFramebuffer = attachmentFramebuffer(texture, level, depthStencil);
        gl.bindFramebuffer(gl.FRAMEBUFFER, state.passFramebuffer);
        // Depth and stencil clear to 0 and are not stored.
        gl.depthMask(true);
        gl.stencilMask(0xff);
        gl.clearBufferfi(gl.DEPTH_STENCIL, 0, 0, 0);
      }
      const width = Math.max(1, texture.width >> level);
      const height = Math.max(1, texture.height >> level);
      gl.viewport(0, 0, width, height);
      gl.depthRange(0, 1);
      gl.disable(gl.SCISSOR_TEST);
      if (load === 0) {
        gl.colorMask(true, true, true, true);
        if (formats[texture.format].integer) gl.clearBufferuiv(gl.COLOR, 0, Uint32Array.from(clear));
        else gl.clearBufferfv(gl.COLOR, 0, Float32Array.from(clear));
      }
      state.pipeline = null;
      state.groups = [];
      state.vertexBuffers = [];
      state.target = texture;
    };
  }

  // Ends a pass. A pass of record 34 also resolves its multisampled color
  // into the resolve target
  // with blitFramebuffer, invalidates a discarded color, and deletes the
  // framebuffer of a pass with a depth-stencil attachment.
  function endPass(pass) {
    return (state) => {
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.STENCIL_TEST);
      if (pass.resolve === undefined) return;
      const source = state.passFramebuffer ?? framebuffer(pass.texture, 0);
      if (pass.resolve !== null) {
        const draw = framebuffer(pass.resolve, 0);
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, source);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, draw);
        gl.disable(gl.SCISSOR_TEST);
        gl.blitFramebuffer(0, 0, pass.texture.width, pass.texture.height, 0, 0, pass.texture.width, pass.texture.height,
          gl.COLOR_BUFFER_BIT, gl.NEAREST);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, source);
      const invalid = state.passFramebuffer !== undefined ? [gl.DEPTH_STENCIL_ATTACHMENT] : [];
      if (pass.discard) invalid.push(gl.COLOR_ATTACHMENT0);
      if (invalid.length > 0) gl.invalidateFramebuffer(gl.FRAMEBUFFER, invalid);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      if (state.passFramebuffer !== undefined) {
        gl.deleteFramebuffer(state.passFramebuffer);
        delete state.passFramebuffer;
      }
    };
  }

  function compileStage(kind, source, label) {
    const shader = gl.createShader(kind);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(shader);
      gl.deleteShader(shader);
      const numbered = source.split("\n").map((line, index) => `${String(index + 1).padStart(4)} ${line}`).join("\n");
      throw new Error(`the GLSL ${label} stage does not compile:\n${log}\n${numbered}`);
    }
    return shader;
  }
  function createProgram(view, offset, second, third, fourth, fifth) {
    const vertex = compileStage(gl.VERTEX_SHADER, text(second, third), "vertex");
    let fragment;
    try {
      fragment = compileStage(gl.FRAGMENT_SHADER, text(fourth, fifth), "fragment");
    } catch (error) {
      gl.deleteShader(vertex);
      throw error;
    }
    const program = gl.createProgram();
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(program);
      gl.deleteProgram(program);
      throw new Error(`the GLSL program does not link: ${log}`);
    }
    const table = view.getUint32(offset + 28, true);
    const count = view.getUint32(offset + 32, true);
    requireSpan(table, count * BINDING.SIZE);
    const rows = [];
    const units = new Set();
    gl.useProgram(program);
    for (let index = 0; index < count; index++) {
      const row = new DataView(core.memory.buffer, table + index * BINDING.SIZE, BINDING.SIZE);
      const entry = {
        group: row.getUint32(BINDING.GROUP, true),
        binding: row.getUint32(BINDING.BINDING, true),
        kind: row.getUint32(BINDING.KIND, true),
        unit: row.getUint32(BINDING.UNIT, true),
        sampler: row.getInt32(BINDING.SAMPLER, true),
        name: text(row.getUint32(BINDING.NAME, true), row.getUint32(BINDING.NAME_LENGTH, true)),
      };
      // The linker removes a resource that the program does not read, as a
      // WGSL entry point leaves it out of its derived layout: a draw binds
      // only the active rows, and a group need not hold the others.
      if (entry.kind === BINDING.UNIFORM_BLOCK) {
        const block = gl.getUniformBlockIndex(program, entry.name);
        if (block === gl.INVALID_INDEX || block === 0xffffffff) continue;
        gl.uniformBlockBinding(program, block, entry.unit);
      } else if (entry.kind === BINDING.TEXTURE) {
        if (units.has(entry.unit)) throw new Error(`binding table row ${index} (${entry.name}) reuses texture unit ${entry.unit}`);
        units.add(entry.unit);
        const location = gl.getUniformLocation(program, entry.name);
        if (location === null) continue;
        gl.uniform1i(location, entry.unit);
      } else {
        throw new Error(`binding table row ${index} has resource kind ${entry.kind}; expected a uniform block or a texture`);
      }
      rows.push(entry);
    }
    gl.useProgram(null);
    // A program that indexes per-instance data by the instance index reads
    // the first instance of a draw from its uniform firstInstance:
    // gl_InstanceID starts at 0.
    return { type: "program", gl: program, rows, firstInstance: gl.getUniformLocation(program, "firstInstance") };
  }
  function createPipeline(second, third) {
    if (third !== 56) throw new Error(`GPU render-pipeline descriptor has ${third} bytes; expected 56`);
    requireSpan(second, 56);
    const descriptor = new DataView(core.memory.buffer, second, 56);
    const word = (at) => descriptor.getUint32(at, true);
    const program = requireResource(word(4), "program");
    if (word(32) > 1 && word(32) !== 4) throw new Error(`a multisampled pipeline has sample count ${word(32)}; the WebGL 2 binding renders 4 samples`);
    let depthStencil = null;
    if (word(44) !== 0) {
      requireSpan(word(44), 48);
      const depth = new Uint32Array(core.memory.buffer.slice(word(44), word(44) + 48));
      const comparison = (index) => {
        const value = comparisons[index];
        if (value === undefined) throw new Error(`GPU comparison ${index} is unsupported`);
        return value;
      };
      const operation = (index) => {
        const value = stencilOperations[index];
        if (value === undefined) throw new Error(`GPU stencil operation ${index} is unsupported`);
        return value;
      };
      const face = (at) => ({ compare: comparison(depth[at]), fail: operation(depth[at + 1]),
        depthFail: operation(depth[at + 2]), pass: operation(depth[at + 3]) });
      depthStencil = { depthWrite: Boolean(depth[0]), depthCompare: comparison(depth[1]), readMask: depth[2],
        writeMask: depth[3], front: face(4), back: face(8) };
    }
    let blend = null;
    if (word(40) !== 0) {
      requireSpan(word(40), 24);
      const values = new Uint32Array(core.memory.buffer.slice(word(40), word(40) + 24));
      const factor = (index) => {
        const value = blendFactors[index];
        if (value === undefined) throw new Error(`GPU blend factor ${index} has no WebGL 2 form`);
        return value;
      };
      const operation = (index) => {
        const value = blendOperations[index];
        if (value === undefined) throw new Error(`GPU blend operation ${index} is unsupported`);
        return value;
      };
      blend = [factor(values[0]), factor(values[1]), operation(values[2]), factor(values[3]), factor(values[4]), operation(values[5])];
    }
    const topology = topologies[word(28)];
    if (topology === undefined) throw new Error(`GPU topology ${word(28)} is unsupported`);
    requireSpan(word(48), word(52) * 16);
    const layouts = new Uint32Array(core.memory.buffer.slice(word(48), word(48) + word(52) * 16));
    const buffers = [];
    for (let index = 0; index < word(52); index++) {
      const at = index * 4;
      if (layouts[at + 1] > 1) throw new Error(`GPU vertex step mode ${layouts[at + 1]} is unsupported`);
      requireSpan(layouts[at + 2], layouts[at + 3] * 12);
      const fields = new Uint32Array(core.memory.buffer.slice(layouts[at + 2], layouts[at + 2] + layouts[at + 3] * 12));
      const attributes = [];
      for (let attribute = 0; attribute < layouts[at + 3]; attribute++) {
        const format = fields[attribute * 3 + 2];
        if (attributeFormats[format] === undefined) throw new Error(`GPU vertex attribute format ${format} is unsupported`);
        attributes.push({ location: fields[attribute * 3], offset: fields[attribute * 3 + 1], format });
      }
      buffers.push({ stride: layouts[at], instance: layouts[at + 1] === 1, attributes });
    }
    return { type: "pipeline", program, blend, writeMask: word(36), topology, buffers, depthStencil };
  }
  function createTexture(first, second, third, fourth, levels, samples) {
    const format = formats[fourth];
    if (format === null || format === undefined) {
      throw new Error(`GPU texture format ${FORMAT_NAMES[fourth] ?? fourth} has no OpenGL ES 3.0 form`);
    }
    if (samples > 1 && samples !== 4) throw new Error(`a texture has sample count ${samples}; the WebGL 2 binding renders 4 samples`);
    // A multisampled or depth-stencil texture renders and resolves only: a
    // renderbuffer.
    if (samples > 1 || format.format === null) {
      if (levels > 1) throw new Error(`a ${samples}-sample ${FORMAT_NAMES[fourth]} texture has ${levels} levels; a renderbuffer has one`);
      const renderbuffer = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, renderbuffer);
      if (samples > 1) gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, format.internal, second, third);
      else gl.renderbufferStorage(gl.RENDERBUFFER, format.internal, second, third);
      gl.bindRenderbuffer(gl.RENDERBUFFER, null);
      const resource = { type: "texture", gl: renderbuffer, renderbuffer: true, samples: Math.max(1, samples), width: second,
        height: third, format: fourth, levels: 1, baseLevel: 0, maxLevel: 0, framebuffers: new Map(),
        destroy() { if (stale()) { resource.gl = null; return; } gl.activate?.(); release(resource); } };
      store(first, resource, true);
      return;
    }
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texStorage2D(gl.TEXTURE_2D, levels, format.internal, second, third);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_BASE_LEVEL, 0);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, levels - 1);
    gl.bindTexture(gl.TEXTURE_2D, null);
    const resource = { type: "texture", gl: texture, renderbuffer: false, samples: 1, width: second, height: third, format: fourth, levels,
      baseLevel: 0, maxLevel: levels - 1, framebuffers: new Map(),
      // The owner of a handed texture (record 32) destroys it.
      destroy() { if (stale()) { resource.gl = null; return; } gl.activate?.(); release(resource); } };
    store(first, resource, true);
  }
  function writeTexture(view, offset, first, second, third, fourth, fifth) {
    requireSpan(second, third);
    const texture = requireResource(first, "texture");
    const format = formats[texture.format];
    if (format.array === null) throw new Error(`a ${FORMAT_NAMES[texture.format]} texture takes no texel writes`);
    if (fourth % format.bytes !== 0) throw new Error(`bytes per row ${fourth} is not a multiple of the texel size ${format.bytes}`);
    const height = view.getUint32(offset + 28, true);
    const copy = core.memory.buffer.slice(second, second + third);
    gl.bindTexture(gl.TEXTURE_2D, texture.gl);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, fourth / format.bytes);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, view.getUint32(offset + 32, true), view.getUint32(offset + 36, true),
      fifth, height, format.format, format.type, new format.array(copy, 0, Math.floor(third / format.array.BYTES_PER_ELEMENT)));
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }
  function readTexture(view, offset, first, second, third, fourth, fifth) {
    const texture = requireResource(second, "texture");
    const buffer = requireResource(third, "buffer");
    const read = formats[texture.format].read;
    if (read === null) throw new Error(`the WebGL 2 binding does not read ${FORMAT_NAMES[texture.format]} textures back`);
    if (buffer.bytes === null) throw new Error(`GPU buffer ${third} has no MAP_READ usage; a readback copies into a MAP_READ buffer`);
    if (fifth % read.bytes !== 0) throw new Error(`bytes per row ${fifth} is not a multiple of the read pixel size ${read.bytes}`);
    const x = view.getUint32(offset + 28, true);
    const y = view.getUint32(offset + 32, true);
    const width = view.getUint32(offset + 36, true);
    const height = view.getUint32(offset + 40, true);
    const end = fourth + fifth * (height - 1) + width * read.bytes;
    if (height > 0 && end > buffer.size) throw new Error(`a readback of ${width}x${height} at byte ${fourth} exceeds buffer size ${buffer.size}`);
    encoderFor(first).commands.push(() => {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, framebuffer(texture, 0));
      gl.readBuffer(gl.COLOR_ATTACHMENT0);
      gl.pixelStorei(gl.PACK_ALIGNMENT, 1);
      gl.pixelStorei(gl.PACK_ROW_LENGTH, fifth / read.bytes);
      // A browser requires the view type of the read type: a Float32Array
      // for FLOAT.
      gl.readPixels(x, y, width, height, read.format, read.type,
        new read.array(buffer.bytes.buffer, fourth, (end - fourth) / read.array.BYTES_PER_ELEMENT));
      // readPixels waits for the GPU already; a refused read throws here and
      // does not leave zero pixels.
      const error = gl.getError();
      if (error !== gl.NO_ERROR) {
        throw new Error(`WebGL 2 readPixels of a ${FORMAT_NAMES[texture.format]} texture failed with GL error 0x${error.toString(16)}`);
      }
      gl.pixelStorei(gl.PACK_ROW_LENGTH, 0);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
    });
  }
  function encoderFor(handle) {
    return requireResource(handle, "encoder");
  }
  // Copies the processor copy of a MAP_READ buffer into renderer-core memory.
  function mapReadback(bufferHandle, pointer, length, token) {
    if (bufferHandle !== 0) {
      const buffer = requireResource(bufferHandle, "buffer");
      if (buffer.bytes === null) throw new Error(`GPU buffer ${bufferHandle} has no MAP_READ usage`);
      if (length > buffer.size) throw new Error(`a map of ${length} bytes exceeds buffer size ${buffer.size}`);
      requireSpan(pointer, length);
      new Uint8Array(core.memory.buffer, pointer, length).set(buffer.bytes.subarray(0, length));
    }
    settled.push([token, 0]);
  }
  function submit(handles, token) {
    for (const handle of handles) {
      if (handle === 0) continue;
      const commands = requireResource(handle, "commands");
      resources.delete(handle);
      imports.delete(handle);
      owned.delete(handle);
      performList(commands.commands);
    }
    gl.flush?.();
    if (token !== 0) settled.push([token, 0]);
  }

  function execute() {
    if (closed) throw new Error("GPU binding is closed");
    if (failure !== null) throw failure;
    if (stale()) {
      throw new Webgl2ContextLostError(`the WebGL 2 context of this binding (${effects.label ?? "unlabeled"}) is lost; ` +
        "its owner releases it at the device's lost promise and creates a new binding on the restored context");
    }
    gl.activate?.();
    const pointer = core.gpu_stream_pointer(stream) >>> 0;
    const length = core.gpu_stream_length(stream) >>> 0;
    requireSpan(pointer, length);
    const view = new DataView(core.memory.buffer, pointer, length);
    try {
      for (let offset = 0; offset < length;) {
        recordOffset = offset;
        recordKind = length - offset >= 4 ? view.getUint32(offset, true) : 0;
        const size = core.gpu_record_size(recordKind);
        if (size === 0 || size > length - offset || view.getUint32(offset + 4, true) !== size) {
          throw new Error(`unknown or truncated GPU record; expected size ${size}, remaining ${length - offset}`);
        }
        const refusal = REFUSED_RECORDS.get(recordKind);
        if (refusal !== undefined) throw new Error(`the WebGL 2 binding refuses this record: ${refusal}`);
        const first = view.getUint32(offset + 8, true);
        const second = view.getUint32(offset + 12, true);
        const third = view.getUint32(offset + 16, true);
        const fourth = view.getUint32(offset + 20, true);
        const fifth = view.getUint32(offset + 24, true);
        switch (recordKind) {
          case 1:
            if (third & MAP_READ) {
              store(first, { type: "buffer", gl: null, bytes: new Uint8Array(second), size: second }, true);
            } else {
              const buffer = gl.createBuffer();
              gl.bindBuffer(gl.COPY_WRITE_BUFFER, buffer);
              gl.bufferData(gl.COPY_WRITE_BUFFER, second, gl.DYNAMIC_DRAW);
              gl.bindBuffer(gl.COPY_WRITE_BUFFER, null);
              store(first, { type: "buffer", gl: buffer, bytes: null, size: second }, true);
            }
            break;
          case 2:
            createTexture(first, second, third, fourth, view.getUint32(offset + 28, true) || 1, view.getUint32(offset + 32, true) || 1);
            break;
          case 3:
            if (!owned.has(first)) throw new Error(`GPU handle ${first} is borrowed; its owner must destroy it`);
            release(requireResource(first));
            resources.delete(first);
            owned.delete(first);
            break;
          case 4: {
            requireSpan(third, fourth);
            const buffer = requireResource(first, "buffer");
            if (second + fourth > buffer.size) throw new Error(`a write of ${fourth} bytes at ${second} exceeds buffer size ${buffer.size}`);
            const bytes = new Uint8Array(core.memory.buffer, third, fourth);
            if (buffer.gl === null) {
              buffer.bytes.set(bytes, second);
            } else {
              gl.bindBuffer(gl.COPY_WRITE_BUFFER, buffer.gl);
              gl.bufferSubData(gl.COPY_WRITE_BUFFER, second, bytes);
              gl.bindBuffer(gl.COPY_WRITE_BUFFER, null);
            }
            break;
          }
          case 5: {
            if (fourth > 1) throw new Error(`GPU pass load operation ${fourth} is unsupported`);
            const texture = requireResource(third, "texture");
            const level = fifth === 0 ? 0 : fifth - 1;
            const clear = [view.getFloat64(offset + 32, true), view.getFloat64(offset + 40, true),
              view.getFloat64(offset + 48, true), view.getFloat64(offset + 56, true)];
            const encoder = encoderFor(second);
            encoder.commands.push(beginPass(texture, level, fourth, clear));
            store(first, { type: "pass", encoder });
            break;
          }
          case 6: {
            const pass = requireResource(first, "pass");
            pass.encoder.commands.push(endPass(pass));
            resources.delete(first);
            imports.delete(first);
            break;
          }
          case 7: {
            const pipeline = requireResource(second, "pipeline");
            encoderOf(first).commands.push((state) => {
              state.pipeline = pipeline;
              applyPipeline(pipeline);
            });
            break;
          }
          case 8: {
            const group = requireResource(third, "group");
            encoderOf(first).commands.push((state) => {
              state.groups[second] = group;
            });
            break;
          }
          case 9: {
            const buffer = requireResource(third, "buffer");
            if (buffer.gl === null) throw new Error(`GPU buffer ${third} is a MAP_READ buffer; a vertex buffer is a GPU buffer`);
            encoderOf(first).commands.push((state) => {
              state.vertexBuffers[second] = { buffer, offset: fourth };
            });
            break;
          }
          case 10:
            encoderOf(first).commands.push(() => {
              gl.enable(gl.SCISSOR_TEST);
              gl.scissor(second, third, fourth, fifth);
            });
            break;
          case 11:
            encoderOf(first).commands.push((state) => {
              if (state.pipeline === null) throw new Error("a draw needs a pipeline; bind it with record 7");
              bindGroups(state);
              bindVertexBuffers(state, fifth);
              if (state.pipeline.program.firstInstance !== null) gl.uniform1ui(state.pipeline.program.firstInstance, fifth);
              gl.drawArraysInstanced(state.pipeline.topology, fourth, second, third);
            });
            break;
          case 12: {
            const encoder = encoderFor(first);
            resources.delete(first);
            owned.delete(first);
            imports.delete(first);
            store(second, { type: "commands", commands: encoder.commands });
            break;
          }
          case 13:
            submit([first, second, third], fourth);
            break;
          case 14:
            store(first, { type: "encoder", commands: [] }, true);
            break;
          case 15: {
            if (third > 10) throw new Error(`GPU bind entry count ${third} exceeds record capacity 10`);
            const entries = new Map();
            for (let index = 0; index < third; index++) {
              const entryOffset = offset + 24 + index * 16;
              const binding = view.getUint32(entryOffset, true);
              const kind = view.getUint32(entryOffset + 4, true);
              const object = requireResource(view.getUint32(entryOffset + 8, true));
              const mip = view.getInt32(entryOffset + 12, true);
              const expected = ["buffer", "texture", "sampler"][kind];
              if (expected === undefined) throw new Error(`GPU bind entry kind ${kind} is unsupported`);
              if (object.type !== expected) throw new Error(`bind entry ${binding} is a ${object.type}; its kind needs a ${expected}`);
              entries.set(binding, { object, mip });
            }
            requireResource(second);
            store(first, { type: "group", entries }, true);
            break;
          }
          case 16: {
            const sampler = gl.createSampler();
            const nearest = (second & 1) !== 0;
            const minify = nearest ? gl.NEAREST_MIPMAP_NEAREST : (second & 4 ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR_MIPMAP_NEAREST);
            gl.samplerParameteri(sampler, gl.TEXTURE_MIN_FILTER, minify);
            gl.samplerParameteri(sampler, gl.TEXTURE_MAG_FILTER, nearest ? gl.NEAREST : gl.LINEAR);
            const wrap = second & 2 ? gl.REPEAT : gl.CLAMP_TO_EDGE;
            gl.samplerParameteri(sampler, gl.TEXTURE_WRAP_S, wrap);
            gl.samplerParameteri(sampler, gl.TEXTURE_WRAP_T, wrap);
            gl.samplerParameterf(sampler, gl.TEXTURE_MIN_LOD, view.getFloat32(offset + 16, true));
            gl.samplerParameterf(sampler, gl.TEXTURE_MAX_LOD, view.getFloat32(offset + 20, true));
            store(first, { type: "sampler", gl: sampler }, true);
            break;
          }
          case 17:
            if (typeof effects.pipeline !== "function") throw new Error("the binding has no shared pipeline effect");
            store(first, effects.pipeline(second));
            imports.delete(first);
            break;
          case 18:
            writeTexture(view, offset, first, second, third, fourth, fifth);
            break;
          case 19:
            if (typeof effects.unpremultiplyTable !== "function") throw new Error("the binding has no unpremultiply table effect");
            store(first, effects.unpremultiplyTable());
            imports.delete(first);
            break;
          case 20: {
            const source = requireResource(second, "texture");
            const destination = requireResource(third, "texture");
            const sourceX = view.getUint32(offset + 28, true);
            const sourceY = view.getUint32(offset + 32, true);
            const destinationX = view.getUint32(offset + 36, true);
            const destinationY = view.getUint32(offset + 40, true);
            encoderFor(first).commands.push(() => {
              // Creating a framebuffer binds it to both targets: create both first.
              const read = framebuffer(source, 0);
              const draw = framebuffer(destination, 0);
              gl.bindFramebuffer(gl.READ_FRAMEBUFFER, read);
              gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, draw);
              gl.disable(gl.SCISSOR_TEST);
              gl.blitFramebuffer(sourceX, sourceY, sourceX + fourth, sourceY + fifth,
                destinationX, destinationY, destinationX + fourth, destinationY + fifth, gl.COLOR_BUFFER_BIT, gl.NEAREST);
              gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
              gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
            });
            break;
          }
          case 21:
            readTexture(view, offset, first, second, third, fourth, fifth);
            break;
          case 22:
            mapReadback(first, second, third, fourth);
            break;
          case 25: {
            const source = requireResource(second, "buffer");
            const destination = requireResource(third, "buffer");
            if (fourth > source.size || fourth > destination.size) throw new Error(`a copy of ${fourth} bytes exceeds a buffer size`);
            if (source.gl === null || destination.gl === null) {
              throw new Error("a buffer copy with a MAP_READ buffer has no WebGL 2 form; copy between GPU buffers");
            }
            encoderFor(first).commands.push(() => {
              gl.bindBuffer(gl.COPY_READ_BUFFER, source.gl);
              gl.bindBuffer(gl.COPY_WRITE_BUFFER, destination.gl);
              gl.copyBufferSubData(gl.COPY_READ_BUFFER, gl.COPY_WRITE_BUFFER, 0, 0, fourth);
              gl.bindBuffer(gl.COPY_READ_BUFFER, null);
              gl.bindBuffer(gl.COPY_WRITE_BUFFER, null);
            });
            break;
          }
          case 26:
            submit([first], 0);
            mapReadback(second, third, fourth, fifth);
            break;
          case 28:
            requireSpan(second, third * 16);
            store(first, { type: "layout", entries: Array.from(new Uint32Array(core.memory.buffer.slice(second, second + third * 16))) }, true);
            break;
          case 29:
            requireSpan(second, third * 4);
            store(first, { type: "pipelineLayout",
              layouts: Array.from(new Uint32Array(core.memory.buffer.slice(second, second + third * 4)), (handle) => requireResource(handle, "layout")) }, true);
            break;
          case 30:
            store(first, createPipeline(second, third), true);
            break;
          case 31: {
            const values = [16, 24, 32, 40, 48, 56].map((at) => view.getFloat64(offset + at, true));
            encoderOf(first).commands.push(() => {
              gl.viewport(Math.round(values[0]), Math.round(values[1]), Math.round(values[2]), Math.round(values[3]));
              gl.depthRange(values[4], values[5]);
            });
            break;
          }
          case 32:
            if (!owned.delete(first)) throw new Error(`GPU handle ${first} is not owned; only an owned resource can be handed to a caller`);
            imports.add(first);
            break;
          case 33:
            mapReadback(first, second, third, fourth);
            break;
          case 34: {
            if (fourth > 1) throw new Error(`GPU pass load operation ${fourth} is unsupported`);
            const texture = requireResource(third, "texture");
            const resolve = fifth === 0 ? null : requireResource(fifth, "texture");
            const depthHandle = view.getUint32(offset + 28, true);
            const depthStencil = depthHandle === 0 ? null : requireResource(depthHandle, "texture");
            if (resolve !== null && (resolve.renderbuffer || resolve.width !== texture.width || resolve.height !== texture.height)) {
              throw new Error(`a resolve target must be a single-sample texture of the pass size ${texture.width}x${texture.height}`);
            }
            if (depthStencil !== null && (!depthStencil.renderbuffer || depthStencil.samples !== texture.samples)) {
              throw new Error(`a depth-stencil attachment must be a depth-stencil texture of the color sample count ${texture.samples}`);
            }
            const discard = view.getUint32(offset + 32, true) === 1;
            const clear = [view.getFloat64(offset + 40, true), view.getFloat64(offset + 48, true),
              view.getFloat64(offset + 56, true), view.getFloat64(offset + 64, true)];
            const encoder = encoderFor(second);
            encoder.commands.push(beginPass(texture, 0, fourth, clear, depthStencil));
            store(first, { type: "pass", encoder, texture, resolve, discard });
            break;
          }
          case 37:
            store(first, createProgram(view, offset, second, third, fourth, fifth), true);
            break;
          default:
            throw new Error("the WebGL 2 binding does not implement the record kind");
        }
        offset += size;
      }
      core.gpu_stream_reset(stream);
    } catch (error) {
      failure = new Error(`GPU record kind ${recordKind} at byte offset ${recordOffset}: ${error.message}`, { cause: error });
      for (const [token] of settled.splice(0)) core.gpu_completion(stream, token, 1);
      notifyReadbacks();
      throw failure;
    }
    for (const [token, status] of settled.splice(0)) core.gpu_completion(stream, token, status);
    notifyReadbacks();
  }
  function close() {
    if (closed) return;
    // A binding of a lost context releases its native state only.
    if (stale()) {
      abandon();
      return;
    }
    gl.activate?.();
    try {
      if (failure !== null) {
        core.gpu_stream_abort(stream);
        throw failure;
      }
      core.gpu_stream_close(stream);
      execute();
    } finally {
      for (const handle of owned) {
        const resource = resources.get(handle);
        if (resource !== undefined) release(resource);
      }
      gl.deleteVertexArray(vertexArray);
      resources.clear();
      owned.clear();
      imports.clear();
      core.gpu_stream_destroy(stream);
      closed = true;
    }
  }
  // After the loss of the context: releases the native state of the stream
  // and makes no GL call.
  function abandon() {
    if (closed) return;
    core.gpu_stream_abort(stream);
    resources.clear();
    owned.clear();
    imports.clear();
    core.gpu_stream_destroy(stream);
    closed = true;
  }
  return {
    core, stream, importResource, resource: requireResource, execute, close, abandon,
    completion(token, operation) {
      if (closed) throw new Error("GPU binding is closed");
      if (completions.has(token)) throw new Error(`GPU operation ${token} already has a completion receiver`);
      completions.set(token, operation);
      notifyReadbacks();
    },
    get closed() { return closed; },
    // The binding completes each submission within execute().
    get busy() { return false; },
    readback(slot, operation) {
      if (closed) throw new Error("GPU binding is closed");
      if (readbacks.has(slot)) throw new Error(`GPU readback slot ${slot} already has a completion receiver`);
      readbacks.set(slot, operation);
      notifyReadbacks();
    },
    beginFrame() {
      if (failure !== null) throw failure;
      for (const handle of imports) resources.delete(handle);
      imports.clear();
      core.gpu_pass_invalidate(stream);
    },
    input(length) {
      const pointer = core.gpu_stream_input(stream, length) >>> 0;
      return new DataView(core.memory.buffer, pointer);
    },
    // The binding has no work in flight: destroy closes at once.
    destroy() {
      close();
      return Promise.resolve();
    },
  };
}
