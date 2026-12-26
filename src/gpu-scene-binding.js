import { layoutConstant } from './wasm/layout-table.js';

const formats = ['rgba8unorm', 'rgba16float', 'rgba16uint', 'rgba32float'];
// The image record and frame entry fields of gpu-frame.watpart, by WAT name.
const layoutConstants = (prefix, names) =>
  Object.freeze(Object.fromEntries(names.map((name) => [name, layoutConstant(`${prefix}${name}`)])));
const GPU_IMAGE = layoutConstants('GPU_IMAGE_', ['SIZE', 'FLAGS', 'WIDTH', 'HEIGHT', 'FORMAT', 'TEXTURE', 'IDENTITY',
  'UPLOAD', 'UPLOAD_LENGTH', 'ROW_BYTES', 'UNIFORM']);
const GPU_IMAGE_FLAG = layoutConstants('GPU_IMAGE_FLAG_', ['GPU_TEXTURE', 'GLYPH_PAGE', 'OPAQUE', 'RETAINED', 'ABSENT',
  'UNAVAILABLE']);
const GPU_FRAME_ENTRY = layoutConstants('GPU_FRAME_ENTRY_', ['SIZE', 'RESOURCE', 'REQUEST', 'REQUESTED']);
const GPU_FRAME_REQUEST = layoutConstants('GPU_FRAME_REQUEST_', ['ATLAS', 'IMAGE']);
const GPU_FRAME_INPUT = layoutConstants('GPU_FRAME_INPUT_', ['SIZE', 'TARGET', 'QUAD', 'TILE_CLEAR', 'PATH_MASK', 'FLAGS',
  'READBACK_FORMAT', 'COMPARISON', 'COMPARISON_SEQUENCE', 'CANDIDATE', 'COMPARISON_TOKEN', 'CLEAR']);
const GPU_FRAME_FLAG = layoutConstants('GPU_FRAME_FLAG_', ['READBACK', 'WORKING_CLEAR']);
const GPU_FRAME_RECORD = layoutConstants('GPU_FRAME_RECORD_', ['UNSUPPORTED', 'ABSENT_IMAGE', 'READBACK_FULL']);
const emptyBytes = new Uint8Array(0);
const emptyConversion = new Float32Array(20);

// Transport only: the draw sequence, group steps, pool selection, cache
// comparison, shaders, samplers, image conversion passes, mip levels and
// draw records belong to renderer-core (core/engine/gpu-frame.watpart).
export function createGpuSceneResources(gpu, width, height, colorFormat) {
  const { core, stream } = gpu;
  core.gpu_scene_create(stream, width, height, formats.indexOf(colorFormat));
  const identities = new WeakMap();
  function identity(object) {
    let handle = identities.get(object);
    if (handle === undefined) {
      handle = core.gpu_handle_allocate();
      identities.set(object, handle);
    }
    return handle;
  }
  // The image records and the input of one frame: each lives until
  // gpu_frame_record has recorded the frame.
  const frameAllocations = [];
  function frameAllocation(length) {
    const pointer = core.abi_malloc(Math.max(1, length));
    if (pointer === 0) throw new Error(`renderer-core could not allocate ${length} bytes of a frame record`);
    frameAllocations.push(pointer);
    return new DataView(core.memory.buffer, pointer, Math.max(1, length));
  }
  function releaseFrameAllocations() {
    for (const pointer of frameAllocations.splice(0)) core.abi_free(pointer);
  }
  // Copies `arrays` after a zeroed prefix into the stream input, or with
  // `allocate` into memory of its own.
  function transport(prefix, arrays, allocate = gpu.input) {
    const spans = arrays.map(array => ({
      buffer: array.buffer, offset: array.byteOffset, length: array.byteLength,
      native: array.buffer === core.memory.buffer,
    }));
    const length = spans.reduce((sum, span) => sum + span.length, prefix);
    const view = allocate(length);
    const bytes = new Uint8Array(core.memory.buffer, view.byteOffset, length);
    bytes.fill(0, 0, prefix);
    let offset = prefix;
    const pointers = [];
    for (const span of spans) {
      pointers.push(view.byteOffset + offset);
      bytes.set(new Uint8Array(span.native ? core.memory.buffer : span.buffer, span.offset, span.length), offset);
      offset += span.length;
    }
    return { view, pointers };
  }
  function writeUniform(buffer, data) {
    const length = data.byteLength;
    const { view } = transport(0, [data]);
    core.gpu_scene_uniform_write(stream, gpu.importResource(buffer), view.byteOffset, length);
    gpu.execute();
  }
  function uniform(size) {
    const handle = core.gpu_scene_uniform(stream, size);
    gpu.execute();
    return gpu.resource(handle);
  }
  function texture(descriptor) {
    const format = formats.indexOf(descriptor.format);
    if (format < 0) throw new Error(`GPU scene texture format ${descriptor.format} is unsupported`);
    const handle = core.gpu_scene_texture(stream, descriptor.size.width, descriptor.size.height,
      format, descriptor.usage, descriptor.mipLevelCount ?? 1);
    gpu.execute();
    return gpu.resource(handle);
  }
  // The plan in renderer-core memory; a plan of another memory is copied.
  function planPointer(reader) {
    const source = reader.bytes;
    if (source.buffer === core.memory.buffer) return source.byteOffset;
    const plan = core.gpu_groups_plan_input(stream, source.byteLength);
    new Uint8Array(core.memory.buffer, plan, source.byteLength).set(reader.bytes);
    return plan;
  }
  // Writes the image record of one image entry (gpu-frame.watpart).
  function flagRecord(flag) {
    const view = frameAllocation(GPU_IMAGE.SIZE);
    new Uint8Array(core.memory.buffer, view.byteOffset, GPU_IMAGE.SIZE).fill(0);
    view.setUint32(GPU_IMAGE.FLAGS, flag, true);
    return view.byteOffset;
  }
  function imageRecord(image, imageIndex, resources) {
    if (resources.unavailableImages.has(imageIndex)) return flagRecord(GPU_IMAGE_FLAG.UNAVAILABLE);
    if (image === undefined) return flagRecord(GPU_IMAGE_FLAG.ABSENT);
    const conversion = image.kind === 'gpu-texture'
      ? { uniformData: resources.imageConversionUniformFor(image.descriptor), upload: null }
      : image.kind === 'color-glyph-cache-page'
      ? { uniformData: emptyConversion, upload: null }
      : resources.imageConversionFor(image);
    const upload = conversion.upload;
    const { view, pointers } = transport(GPU_IMAGE.SIZE, [conversion.uniformData, upload?.data ?? emptyBytes], frameAllocation);
    view.setUint32(GPU_IMAGE.FLAGS, (image.kind === 'gpu-texture' ? GPU_IMAGE_FLAG.GPU_TEXTURE : 0) |
      (image.kind === 'color-glyph-cache-page' ? GPU_IMAGE_FLAG.GLYPH_PAGE : 0) |
      (image.contentsOpaque === true ? GPU_IMAGE_FLAG.OPAQUE : 0) |
      (resources.images?.get(imageIndex) === image ? GPU_IMAGE_FLAG.RETAINED : 0), true);
    view.setUint32(GPU_IMAGE.WIDTH, image.width, true);
    view.setUint32(GPU_IMAGE.HEIGHT, image.height, true);
    view.setUint32(GPU_IMAGE.FORMAT, upload ? formats.indexOf(upload.format) : 1, true);
    view.setUint32(GPU_IMAGE.TEXTURE, image.texture ? gpu.importResource(image.texture) : 0, true);
    view.setUint32(GPU_IMAGE.IDENTITY, identity(image), true);
    view.setUint32(GPU_IMAGE.UPLOAD, pointers[1], true);
    view.setUint32(GPU_IMAGE.UPLOAD_LENGTH, upload?.data.byteLength ?? 0, true);
    view.setUint32(GPU_IMAGE.ROW_BYTES, upload?.bytesPerRow ?? 0, true);
    view.setUint32(GPU_IMAGE.UNIFORM, pointers[0], true);
    return view.byteOffset;
  }
  return {
    end(submitted) { core.gpu_scene_end(stream, submitted ? 1 : 0); gpu.execute(); },
    planPointer,
    // Begins the scene and forms the draw sequence (gpu_frame_prepare).
    // Returns the entry count and whether the frame reads the path-mask
    // atlas.
    prepare(plan, textThickening) {
      const count = core.gpu_frame_prepare(stream, plan, textThickening.lightInk, textThickening.darkInk);
      if (count < 0) {
        throw new RangeError(`raster plan payload of record ${core.gpu_frame_failure_record(stream)} ends at ` +
          `${core.gpu_frame_failure_value(stream)}, outside its region or word alignment`);
      }
      gpu.execute();
      return { count, pathMaskInUse: core.gpu_frame_path_mask(stream) !== 0 };
    },
    // Fetches the object of each entry: its atlas texture or image record.
    fetchEntries(count, resources) {
      for (let entry = 0; entry < count; entry++) {
        const at = core.gpu_frame_entries(stream) + entry * GPU_FRAME_ENTRY.SIZE;
        const fields = new DataView(core.memory.buffer, at, GPU_FRAME_ENTRY.SIZE);
        const request = fields.getUint32(GPU_FRAME_ENTRY.REQUEST, true);
        const resource = fields.getUint32(GPU_FRAME_ENTRY.REQUESTED, true);
        let handle = 0;
        if (request === GPU_FRAME_REQUEST.ATLAS) {
          if (!resources.atlasForIdentity) {
            throw new Error(`Native atlas ${resource} requires the raster plan's graphics resource reader`);
          }
          handle = gpu.importResource(resources.atlasTexture(resources.atlasForIdentity(resource)));
        } else if (request === GPU_FRAME_REQUEST.IMAGE) {
          handle = imageRecord(resources.resolvedImages?.get(resource), resource, resources);
        }
        new DataView(core.memory.buffer, at, GPU_FRAME_ENTRY.SIZE).setUint32(GPU_FRAME_ENTRY.RESOURCE, handle, true);
      }
    },
    // Records the frame (gpu_frame_record) of raster frame `frame` with the
    // imported objects, the clear color and the readback request. Returns
    // the readback slot (0 without a readback), the candidate result and
    // the comparison token.
    record(frame, objects) {
      try {
        // The pointer outlives memory growth; a view of it does not.
        const pointer = frameAllocation(GPU_FRAME_INPUT.SIZE).byteOffset;
        const target = gpu.importResource(objects.target);
        const quad = gpu.importResource(objects.quad);
        const tileClear = gpu.importResource(objects.tileClear);
        const pathMask = gpu.importResource(objects.pathMask);
        const input = new DataView(core.memory.buffer, pointer, GPU_FRAME_INPUT.SIZE);
        new Uint8Array(core.memory.buffer, pointer, GPU_FRAME_INPUT.SIZE).fill(0);
        input.setUint32(GPU_FRAME_INPUT.TARGET, target, true);
        input.setUint32(GPU_FRAME_INPUT.QUAD, quad, true);
        input.setUint32(GPU_FRAME_INPUT.TILE_CLEAR, tileClear, true);
        input.setUint32(GPU_FRAME_INPUT.PATH_MASK, pathMask, true);
        input.setUint32(GPU_FRAME_INPUT.FLAGS, (objects.readbackFormat === null ? 0 : GPU_FRAME_FLAG.READBACK) |
          (objects.workingClear ? GPU_FRAME_FLAG.WORKING_CLEAR : 0), true);
        input.setUint32(GPU_FRAME_INPUT.READBACK_FORMAT, objects.readbackFormat ?? 0, true);
        input.setUint32(GPU_FRAME_INPUT.COMPARISON, objects.comparison?.state ?? 0, true);
        input.setUint32(GPU_FRAME_INPUT.COMPARISON_SEQUENCE, objects.frameSequence ?? 0, true);
        objects.clear.forEach((channel, index) => input.setFloat64(GPU_FRAME_INPUT.CLEAR + index * 8, channel, true));
        const slot = core.gpu_frame_record(stream, frame.pointer, pointer);
        const output = new DataView(core.memory.buffer, pointer, GPU_FRAME_INPUT.SIZE);
        const candidate = output.getUint32(GPU_FRAME_INPUT.CANDIDATE, true);
        const comparisonToken = output.getUint32(GPU_FRAME_INPUT.COMPARISON_TOKEN, true);
        if (slot < 0) {
          const record = core.gpu_frame_failure_record(stream);
          const value = core.gpu_frame_failure_value(stream);
          if (slot === GPU_FRAME_RECORD.UNSUPPORTED) {
            throw new Error(`render: unknown raster-plan record kind 0x${(value & 65535).toString(16)} at index ${record}`);
          }
          if (slot === GPU_FRAME_RECORD.ABSENT_IMAGE) throw new Error(`native CMD_IMAGE resource ${value} is absent from the host image map`);
          throw new Error("GPU readback ring has 4 outstanding frames; finish a readback before submitting another");
        }
        gpu.execute();
        return { slot, candidate, comparisonToken };
      } finally {
        releaseFrameAllocations();
      }
    },
    takeFrameUniformBuffer: uniform,
    writeUniform,
    takeScratchTexture(usage, textureWidth = width, textureHeight = height) {
      return texture({ size: { width: textureWidth, height: textureHeight }, format: colorFormat, usage });
    },
  };
}
