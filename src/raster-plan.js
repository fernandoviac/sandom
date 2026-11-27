import { nativeAtlasView, flushNativeAtlasEffects } from "./atlas.js";
import {
  clipUniformFloats as packClipUniformFloats,
  MAX_SHADER_CLIP_ENTRIES,
} from "./gpu-composition-clip.js";
import {
  CMD_IMAGE_FLAG_PIXELATED,
  CMD_PUSH_BLEND_LAYER,
  CMD_PUSH_OPACITY,
  RASTER_PLAN_ABI_VERSION,
  RASTER_PLAN_BOX_SHADOW_INSTANCE_FLOATS,
  RASTER_PLAN_CLIP_ENTRY_SIZE,
  RASTER_PLAN_CLIP_FLOATS,
  RASTER_PLAN_CLIP_PATH_MASK_FLOATS,
  RASTER_PLAN_FILTER_DESCRIPTOR_BYTES,
  RASTER_PLAN_FILTER_LIST_OFFSET,
  RASTER_PLAN_FILTER_UNIFORM_SLOT_BYTES,
  RASTER_PLAN_GRADIENT_RECORD_BYTES,
  RASTER_PLAN_GRADIENT_STOP_BYTES,
  RASTER_PLAN_GROUP_POP_FLOATS,
  RASTER_PLAN_HEADER_SIZE,
  RASTER_PLAN_MAGIC,
  RASTER_PLAN_NO_CLIP,
  RASTER_PLAN_RECORD_FLAG_NEEDS_BACKDROP_COPY,
  RASTER_PLAN_RECORD_OFFSET_CLIP,
  RASTER_PLAN_RECORD_OFFSET_FLAGS,
  RASTER_PLAN_RECORD_OFFSET_GRADIENT,
  RASTER_PLAN_RECORD_OFFSET_GRADIENT_BYTES,
  RASTER_PLAN_RECORD_OFFSET_INSTANCE_COUNT,
  RASTER_PLAN_RECORD_OFFSET_KIND,
  RASTER_PLAN_RECORD_OFFSET_PAYLOAD,
  RASTER_PLAN_RECORD_OFFSET_PAYLOAD_BYTES,
  RASTER_PLAN_RECORD_OFFSET_SOURCE,
  RASTER_PLAN_RECORD_OFFSET_SOURCE_BYTES,
  RASTER_PLAN_RECORD_OFFSET_RESOURCE,
  RASTER_PLAN_RECORD_SIZE,
} from "./wasm/layout.js";
import { layoutConstant } from "./wasm/layout-table.js";
const GROUP_PUSH = Object.fromEntries(["OPACITY", "BLEND_MODE", "FLAGS"]
  .map((name) => [name, layoutConstant(`RASTER_PLAN_GROUP_PUSH_${name}`)]));
const GROUP_FLAG_MASK = layoutConstant("RASTER_PLAN_GROUP_FLAG_MASK");

const HEADER = Object.freeze(Object.fromEntries(["MAGIC", "VERSION", "TOTAL", "RECORD_COUNT", "RECORD_TABLE",
  "RECORD_STRIDE", "CLIP_TABLE", "CLIP_COUNT", "PAYLOAD", "PAYLOAD_BYTES", "PATH_ATLAS"]
  .map((name) => [name, layoutConstant(`RASTER_PLAN_HEADER_${name}`)])));
const CLIP_COUNT = layoutConstant("RASTER_PLAN_CLIP_COUNT");
const CLIP_DATA = layoutConstant("RASTER_PLAN_CLIP_DATA");
const GRADIENT_STOP_COUNT = layoutConstant("RASTER_PLAN_GRADIENT_STOP_COUNT");
const FILTER_HEADER_BYTES = layoutConstant("RASTER_PLAN_FILTER_HEADER_BYTES");
const FILTER_COUNT = layoutConstant("RASTER_PLAN_FILTER_COUNT");
const FILTER_PASS_KIND = layoutConstant("RASTER_PLAN_FILTER_PASS_KIND");
const FILTER_PASS_UNIFORM_OFFSET = layoutConstant("RASTER_PLAN_FILTER_PASS_UNIFORM_OFFSET");
const FILTER_PASS_UNIFORM_BYTES = layoutConstant("RASTER_PLAN_FILTER_PASS_UNIFORM_BYTES");
const SEQUENCE_ENTRY = Object.freeze(Object.fromEntries(["SIZE", "FIRST", "INSTANCES", "PAYLOAD_START", "PAYLOAD_END", "BOUNDS"]
  .map((name) => [name, layoutConstant(`GPU_FRAME_ENTRY_${name}`)])));
const RECT = Object.freeze(Object.fromEntries(["SIZE", "X", "Y", "WIDTH", "HEIGHT"]
  .map((name) => [name, layoutConstant(`RASTER_PLAN_RECT_${name}`) / 4])));

export const EMPTY_CLIP_STATE = Object.freeze({
  entries: Object.freeze([]),
  bounds: null,
  clipIndex: RASTER_PLAN_NO_CLIP,
  entryCount: 0,
  packedFloats: new Float32Array(RASTER_PLAN_CLIP_FLOATS),
  pathMaskFloats: null,
});
export const RECT_INSTANCE_FLOATS = 44;
export const BOX_SHADOW_INSTANCE_FLOATS =
  RASTER_PLAN_BOX_SHADOW_INSTANCE_FLOATS;
export const GRADIENT_RECORD_STRIDE = RASTER_PLAN_GRADIENT_RECORD_BYTES;
export const GRADIENT_STOP_STRIDE = RASTER_PLAN_GRADIENT_STOP_BYTES;
export function clipUniformFloats(clipState) {
  return clipState.packedFloats ?? packClipUniformFloats(clipState);
}
export { MAX_SHADER_CLIP_ENTRIES };

// The rules of raster_plan_failure (core/engine/raster-plan.watpart
// RASTER_PLAN_FAILURE_*), by code: what broke, and what to change.
const RASTER_PLAN_FAILURES = Object.freeze([
  null,
  ["an unknown command, or a command that the end of the stream cuts (value: the opcode, limit: the bytes left)",
    "write whole commands of the opcodes of the frame streams"],
  ["more clip entries in one push clip than the limit", "split the clip state over nested clips"],
  ["a command that breaks the order of the commands (value: the opcode, limit: the opening opcode it needs, or the command before it)",
    "nest the clips on the clip stack and the other opening and closing commands on the group stack, and write a mask sequence as push mask, its layers, then a push group with MASK"],
  ["a text glyph span outside the glyph stream (value: the glyph offset, limit: the glyph stream bytes)",
    "write the glyph entries of each text command into the glyph stream"],
  ["a scroll reference outside the scroll table (value: the reference, limit: the scroll entries)",
    "give each scroll reference an entry of the scroll table"],
  ["a gradient stop span outside the gradient stops (value: the stop offset, limit: the stop bytes)",
    "write the stops of each gradient into the gradient stop stream"],
  ["a color hint at the first or the last stop, or after another hint (value: the stop index, limit: the stop count)",
    "put a color stop on each side of each hint"],
  ["a font index at or above the limit", "number the fonts below the limit"],
  ["a variation key at or above the limit", "number the variation keys below the limit"],
  ["a text command with units per em 0", "write the unitsPerEm of the font"],
  ["a glyph without a row in the resource requests (value: the glyph ID, limit: its weight)",
    "write a glyph row for each glyph of each text command"],
  ["a path without a row in the resource requests, or without a path atlas (value: the path index)",
    "write a path row for each path of each SVG path command and path-mask clip entry"],
  ["a clip entry affine that has no inverse (value: the entry index)", "write an invertible affine"],
  ["an image index that its GLYPH_BITMAP flag does not match, or a cache page index (value: the index, limit: the first index of the rule)",
    "set GLYPH_BITMAP exactly on the color glyph indices"],
  ["a filter segment kind outside 1 to 3", "write matrix, blur or drop shadow segments"],
  ["a mask layer mode above 2 or composite above 3", "write the mask modes and composites of CSS Masking"],
  ["a gradient interpolation space above the limit", "write the interpolation spaces 0 to 14"],
  ["more plan bytes than a plan holds (value: the bytes the frame needs, in KiB, limit: the KiB the plan holds)",
    "split the frame into less paint"],
  ["an allocation of the plan that failed (value: the bytes)", "free memory or paint less"],
  ["a push group composite operator above the limit", "write the composite operators 0 to 13"],
  ["scrollbar rows outside memory (value: the row count)", "give the rows that lie in the core's memory"],
]);

// The failure of the last raster_plan_prepare or raster_plan_rescroll of
// renderer core `exports` (raster_plan_failure), as an Error that names
// the rule, the command, the value, the limit and the remedy. `operation`
// names the work that prepared the plan.
export function rasterPlanFailure(exports, operation) {
  const code = exports.raster_plan_failure();
  const offset = exports.raster_plan_failure_offset() >>> 0;
  const value = exports.raster_plan_failure_value() >>> 0;
  const limit = exports.raster_plan_failure_limit() >>> 0;
  const rule = RASTER_PLAN_FAILURES[code];
  if (rule === undefined || rule === null) {
    return new Error(`${operation}: raster_plan_prepare rejected the frame with failure code ${code} at command byte ${offset}`);
  }
  const error = new Error(
    `${operation}: raster_plan_prepare rejected the frame: ${rule[0]}, at command byte ${offset}: value ${value}, limit ${limit}. Remedy: ${rule[1]}.`,
  );
  error.code = code;
  error.offset = offset;
  error.value = value;
  error.limit = limit;
  return error;
}

// Opens the raster plan at address `plan` in the memory of `module`: the
// renderer core exports that built it, or an object that holds them as
// `exports` beside its `memory`.
export function openRasterPlan(module, plan) {
  const memory = module?.memory;
  const exports = module?.exports ?? module;
  if (!(memory instanceof WebAssembly.Memory)) {
    throw new TypeError(
      `openRasterPlan: the module's memory is ${Object.prototype.toString.call(memory)}; pass the WebAssembly module (or its exports) that built the plan`,
    );
  }
  if (!Number.isInteger(plan) || plan <= 0) {
    throw new RangeError(`openRasterPlan: plan handle ${plan} is not a positive integer`);
  }
  // The renderer core exports that own the plan scans.
  function planExports() {
    if (typeof exports?.raster_plan_image_resources !== "function") {
      throw new TypeError(
        `raster plan ${plan}: openRasterPlan's module has no raster_plan_image_resources export; pass the renderer core exports that built the plan`,
      );
    }
    return exports;
  }

  let view;
  let bytes;
  let recordCount;
  let recordTableOffset;
  let clipTableOffset;
  const clipStates = new Map();
  let clipCount;
  let payloadRegionOffset;
  let payloadRegionBytes;

  function refresh() {
    if (plan + RASTER_PLAN_HEADER_SIZE > memory.buffer.byteLength) {
      throw new RangeError(
        `openRasterPlan: ${RASTER_PLAN_HEADER_SIZE}-byte header at ${plan} exceeds ${memory.buffer.byteLength}-byte memory`,
      );
    }
    clipStates.clear();
    view = new DataView(memory.buffer, plan);
    const magic = view.getUint32(HEADER.MAGIC, true);
    const abiVersion = view.getUint32(HEADER.VERSION, true);
    if (magic !== RASTER_PLAN_MAGIC) {
      throw new Error(
        `openRasterPlan: magic 0x${magic.toString(16)} does not equal SRPL 0x${RASTER_PLAN_MAGIC.toString(16)}`,
      );
    }
    if (abiVersion !== RASTER_PLAN_ABI_VERSION) {
      throw new Error(
        `openRasterPlan: ABI version ${abiVersion} is unsupported; expected ${RASTER_PLAN_ABI_VERSION}`,
      );
    }

    const totalBytes = view.getUint32(HEADER.TOTAL, true);
    recordCount = view.getUint32(HEADER.RECORD_COUNT, true);
    recordTableOffset = view.getUint32(HEADER.RECORD_TABLE, true);
    const recordStride = view.getUint32(HEADER.RECORD_STRIDE, true);
    clipTableOffset = view.getUint32(HEADER.CLIP_TABLE, true);
    clipCount = view.getUint32(HEADER.CLIP_COUNT, true);
    payloadRegionOffset = view.getUint32(HEADER.PAYLOAD, true);
    payloadRegionBytes = view.getUint32(HEADER.PAYLOAD_BYTES, true);
    if (recordTableOffset !== RASTER_PLAN_HEADER_SIZE || recordStride !== RASTER_PLAN_RECORD_SIZE) {
      throw new Error(
        `openRasterPlan: record table offset/stride ${recordTableOffset}/${recordStride} does not equal ${RASTER_PLAN_HEADER_SIZE}/${RASTER_PLAN_RECORD_SIZE}`,
      );
    }
    if (totalBytes < RASTER_PLAN_HEADER_SIZE || plan + totalBytes > memory.buffer.byteLength) {
      throw new RangeError(
        `openRasterPlan: ${totalBytes}-byte plan at ${plan} exceeds ${memory.buffer.byteLength}-byte memory`,
      );
    }
    const recordsEnd = recordTableOffset + recordCount * recordStride;
    const clipsEnd = clipTableOffset + clipCount * RASTER_PLAN_CLIP_ENTRY_SIZE;
    const payloadEnd = payloadRegionOffset + payloadRegionBytes;
    if (
      clipTableOffset < recordsEnd || payloadRegionOffset < clipsEnd ||
      payloadEnd > totalBytes || (payloadRegionOffset & 15) !== 0
    ) {
      throw new Error(
        `openRasterPlan: invalid regions recordsEnd=${recordsEnd}, clipTable=${clipTableOffset}..${clipsEnd}, payload=${payloadRegionOffset}..${payloadEnd}, total=${totalBytes}`,
      );
    }
    bytes = new Uint8Array(memory.buffer, plan, totalBytes);
    return reader;
  }

  function ensureCurrentMemory() {
    if (view.buffer !== memory.buffer) refresh();
  }

  function recordOffset(index) {
    ensureCurrentMemory();
    if (!Number.isInteger(index) || index < 0 || index >= recordCount) {
      throw new RangeError(`raster plan record index ${index} is outside 0..${recordCount - 1}`);
    }
    return recordTableOffset + index * RASTER_PLAN_RECORD_SIZE;
  }

  const reader = {
    // The plan's address in its memory.
    get address() {
      return plan;
    },
    get count() {
      ensureCurrentMemory();
      return recordCount;
    },
    kind(index) {
      const offset = recordOffset(index);
      return view.getUint16(offset + RASTER_PLAN_RECORD_OFFSET_KIND, true);
    },
    flags(index) {
      const offset = recordOffset(index);
      return view.getUint16(offset + RASTER_PLAN_RECORD_OFFSET_FLAGS, true);
    },
    sourceOffset(index) {
      const offset = recordOffset(index);
      return view.getUint32(offset + RASTER_PLAN_RECORD_OFFSET_SOURCE, true);
    },
    sourceBytes(index) {
      const offset = recordOffset(index);
      return view.getUint32(offset + RASTER_PLAN_RECORD_OFFSET_SOURCE_BYTES, true);
    },
    clipIndex(index) {
      const offset = recordOffset(index);
      return view.getUint32(offset + RASTER_PLAN_RECORD_OFFSET_CLIP, true);
    },
    clip(index) {
      const offset = recordOffset(index);
      const clipIndex = view.getUint32(offset + RASTER_PLAN_RECORD_OFFSET_CLIP, true);
      if (clipIndex === RASTER_PLAN_NO_CLIP) return null;
      if (clipIndex >= clipCount) {
        throw new RangeError(`raster plan clip index ${clipIndex} exceeds count ${clipCount}`);
      }
      const clipOffset = clipTableOffset + clipIndex * RASTER_PLAN_CLIP_ENTRY_SIZE;
      return new Float32Array(
        memory.buffer,
        plan + clipOffset + CLIP_DATA,
        RASTER_PLAN_CLIP_FLOATS,
      );
    },
    clipEntryCount(index) {
      const clipIndex = reader.clipIndex(index);
      if (clipIndex === RASTER_PLAN_NO_CLIP) return 0;
      if (clipIndex >= clipCount) {
        throw new RangeError(`raster plan clip index ${clipIndex} exceeds count ${clipCount}`);
      }
      return view.getUint32(
        clipTableOffset + clipIndex * RASTER_PLAN_CLIP_ENTRY_SIZE + CLIP_COUNT,
        true,
      );
    },
    clipBounds(index) {
      const clipIndex = reader.clipIndex(index);
      if (clipIndex === RASTER_PLAN_NO_CLIP) return null;
      if (clipIndex >= clipCount) {
        throw new RangeError(`raster plan clip index ${clipIndex} exceeds count ${clipCount}`);
      }
      const offset = clipTableOffset + clipIndex * RASTER_PLAN_CLIP_ENTRY_SIZE +
        CLIP_DATA + (RASTER_PLAN_CLIP_FLOATS + RASTER_PLAN_CLIP_PATH_MASK_FLOATS) * Float32Array.BYTES_PER_ELEMENT;
      const F32 = Float32Array.BYTES_PER_ELEMENT;
      const minX = view.getFloat32(offset, true);
      return Number.isNaN(minX)
        ? null
        : {
          minX,
          minY: view.getFloat32(offset + F32, true),
          maxX: view.getFloat32(offset + 2 * F32, true),
          maxY: view.getFloat32(offset + 3 * F32, true),
        };
    },
    pathMask(index) {
      const clipIndex = reader.clipIndex(index);
      if (clipIndex === RASTER_PLAN_NO_CLIP) return null;
      if (clipIndex >= clipCount) {
        throw new RangeError(`raster plan clip index ${clipIndex} exceeds count ${clipCount}`);
      }
      return new Float32Array(
        memory.buffer,
        plan + clipTableOffset + clipIndex * RASTER_PLAN_CLIP_ENTRY_SIZE +
          CLIP_DATA + RASTER_PLAN_CLIP_FLOATS * 4,
        RASTER_PLAN_CLIP_PATH_MASK_FLOATS,
      );
    },
    clipState(index) {
      const clipIndex = reader.clipIndex(index);
      if (clipIndex === RASTER_PLAN_NO_CLIP) return EMPTY_CLIP_STATE;
      let state = clipStates.get(clipIndex);
      if (state === undefined) {
        const entryCount = reader.clipEntryCount(index);
        let packedFloats = reader.clip(index);
        let pathMaskFloats = reader.pathMask(index);
        state = Object.freeze({
          entries: Object.freeze(Array.from({ length: entryCount }, () => null)),
          // Atlas effects can grow the fused core while a backend holds this
          // clip. Keep native offsets authoritative across memory replacement.
          get packedFloats() {
            if (packedFloats.buffer !== memory.buffer) packedFloats = reader.clip(index);
            return packedFloats;
          },
          get pathMaskFloats() {
            if (pathMaskFloats.buffer !== memory.buffer) pathMaskFloats = reader.pathMask(index);
            return pathMaskFloats;
          },
          entryCount,
          bounds: reader.clipBounds(index),
          clipIndex,
        });
        clipStates.set(clipIndex, state);
      }
      return state;
    },
    payload(index) {
      const offset = recordOffset(index);
      const payloadOffset = view.getUint32(offset + RASTER_PLAN_RECORD_OFFSET_PAYLOAD, true);
      const payloadBytes = view.getUint32(offset + RASTER_PLAN_RECORD_OFFSET_PAYLOAD_BYTES, true);
      if ((payloadOffset & 3) !== 0 || (payloadBytes & 3) !== 0 || payloadOffset + payloadBytes > payloadRegionBytes) {
        throw new RangeError(
          `raster plan payload ${payloadOffset}..${payloadOffset + payloadBytes} exceeds ${payloadRegionBytes}-byte region`,
        );
      }
      return new Float32Array(
        memory.buffer,
        plan + payloadRegionOffset + payloadOffset,
        payloadBytes >>> 2,
      );
    },
    // The instances the records draw (raster_plan_instance_total).
    instanceTotal() {
      return planExports().raster_plan_instance_total(plan) >>> 0;
    },
    // The image resources that the plan's CMD_IMAGE records draw, each once
    // in the order of its first record (raster_plan_image_resources).
    imageResources() {
      const count = planExports().raster_plan_image_resources(plan);
      if (count < 0) throw new RangeError(`raster plan ${plan}: the list of drawn image resources could not grow`);
      return Array.from({ length: count }, (_, index) => exports.raster_plan_image_resource(index) >>> 0);
    },
    // The first `byteLength` bytes of the payload region.
    payloadRegion(byteLength) {
      ensureCurrentMemory();
      if (byteLength > payloadRegionBytes) {
        throw new RangeError(
          `raster plan payload prefix of ${byteLength} bytes exceeds the ${payloadRegionBytes}-byte region`,
        );
      }
      return new Uint8Array(
        memory.buffer,
        plan + payloadRegionOffset,
        byteLength,
      );
    },
    payloadOffset(index) {
      const offset = recordOffset(index);
      return view.getUint32(offset + RASTER_PLAN_RECORD_OFFSET_PAYLOAD, true);
    },
    payloadBytes(index) {
      const offset = recordOffset(index);
      return view.getUint32(offset + RASTER_PLAN_RECORD_OFFSET_PAYLOAD_BYTES, true);
    },
    gradientBytes(index) {
      const offset = recordOffset(index);
      return view.getUint32(offset + RASTER_PLAN_RECORD_OFFSET_GRADIENT_BYTES, true);
    },
    // The payload bytes `start..end` as one view; `drawSequence` names the
    // spans whose bytes are contiguous.
    payloadBytesView(start, end) {
      ensureCurrentMemory();
      if (
        (start & 3) !== 0 || (end & 3) !== 0 || start > end ||
        end > payloadRegionBytes
      ) {
        throw new RangeError(
          `raster plan payload span ${start}..${end} exceeds ${payloadRegionBytes}-byte region`,
        );
      }
      return new Float32Array(
        memory.buffer,
        plan + payloadRegionOffset + start,
        (end - start) >>> 2,
      );
    },
    instanceCount(index) {
      const offset = recordOffset(index);
      return view.getUint32(offset + RASTER_PLAN_RECORD_OFFSET_INSTANCE_COUNT, true);
    },
    resource(index) {
      const offset = recordOffset(index);
      return view.getUint32(offset + RASTER_PLAN_RECORD_OFFSET_RESOURCE, true);
    },
    gradient(index) {
      const offset = recordOffset(index);
      const gradientOffset = view.getUint32(
        offset + RASTER_PLAN_RECORD_OFFSET_GRADIENT,
        true,
      );
      const gradientBytes = view.getUint32(
        offset + RASTER_PLAN_RECORD_OFFSET_GRADIENT_BYTES,
        true,
      );
      if (
        (gradientOffset & 3) !== 0 || (gradientBytes & 3) !== 0 ||
        gradientOffset + gradientBytes > payloadRegionBytes
      ) {
        throw new RangeError(
          `raster plan gradient ${gradientOffset}..${gradientOffset + gradientBytes} exceeds ${payloadRegionBytes}-byte region`,
        );
      }
      return new Uint8Array(
        memory.buffer,
        plan + payloadRegionOffset + gradientOffset,
        gradientBytes,
      );
    },
    gradientParts(index) {
      const gradient = reader.gradient(index);
      if (gradient.byteLength === 0) return null;
      if (gradient.byteLength < GRADIENT_RECORD_STRIDE) {
        throw new Error(
          `raster plan gradient at record ${index} has ${gradient.byteLength} bytes; expected at least ${GRADIENT_RECORD_STRIDE}`,
        );
      }
      const gradientView = new DataView(
        gradient.buffer,
        gradient.byteOffset,
        gradient.byteLength,
      );
      const stopCount = gradientView.getUint32(GRADIENT_STOP_COUNT, true);
      const expectedBytes = GRADIENT_RECORD_STRIDE +
        stopCount * GRADIENT_STOP_STRIDE;
      if (gradient.byteLength !== expectedBytes) {
        throw new Error(
          `raster plan gradient at record ${index} has ${gradient.byteLength} bytes; expected ${expectedBytes}`,
        );
      }
      return {
        record: gradient.subarray(0, GRADIENT_RECORD_STRIDE),
        stops: gradient.subarray(GRADIENT_RECORD_STRIDE),
        stopCount,
      };
    },
    filterPasses(index, listOffset = 0) {
      const payload = reader.payload(index);
      if (payload.byteLength < listOffset + FILTER_HEADER_BYTES) {
        throw new Error(
          `native filter pass list at ${listOffset} exceeds ${payload.byteLength}-byte payload`,
        );
      }
      const passView = new DataView(
        payload.buffer,
        payload.byteOffset + listOffset,
        payload.byteLength - listOffset,
      );
      const count = passView.getUint32(FILTER_COUNT, true);
      const uniformBase = FILTER_HEADER_BYTES + count * RASTER_PLAN_FILTER_DESCRIPTOR_BYTES;
      const requiredBytes = uniformBase +
        count * RASTER_PLAN_FILTER_UNIFORM_SLOT_BYTES;
      if (requiredBytes > passView.byteLength) {
        throw new Error(
          `native filter pass list requires ${requiredBytes} bytes; payload has ${passView.byteLength}`,
        );
      }
      const passes = [];
      for (let passIndex = 0; passIndex < count; passIndex++) {
        const descriptor = FILTER_HEADER_BYTES +
          passIndex * RASTER_PLAN_FILTER_DESCRIPTOR_BYTES;
        const kind = passView.getUint32(descriptor + FILTER_PASS_KIND, true);
        const uniformOffset = passView.getUint32(descriptor + FILTER_PASS_UNIFORM_OFFSET, true);
        const uniformBytes = passView.getUint32(descriptor + FILTER_PASS_UNIFORM_BYTES, true);
        if (
          uniformOffset < uniformBase ||
          uniformOffset + uniformBytes > passView.byteLength ||
          (uniformOffset & 3) !== 0 || (uniformBytes & 3) !== 0
        ) {
          throw new Error(
            `native filter pass ${passIndex} uniform ${uniformOffset}..${uniformOffset + uniformBytes} exceeds ${passView.byteLength}-byte list`,
          );
        }
        const uniformAddress = payload.byteOffset + listOffset + uniformOffset;
        let uniform = new Float32Array(memory.buffer, uniformAddress, uniformBytes >>> 2);
        passes.push({
          kind,
          get uniform() {
            if (uniform.buffer !== memory.buffer) {
              uniform = new Float32Array(memory.buffer, uniformAddress, uniformBytes >>> 2);
            }
            return uniform;
          },
        });
      }
      return passes;
    },
    refresh,
    get bytes() {
      ensureCurrentMemory();
      return bytes;
    },
  };

  return refresh();
}

// The address of record `index`'s filter pass list in the core's memory,
// for raster_plan_filter_reach and raster_plan_filter_padding.
function filterListAddress(reader, index, listOffset) {
  return reader.payload(index).byteOffset + listOffset;
}

// Copies the native draw sequence of `reader`'s plan: per entry the first
// record, instance count, payload span and four device-pixel bounds; the
// instance upload prefix; and whether a visited clip carries a path mask.
function rasterPlanSequence(reader, exports) {
  const state = exports.raster_plan_sequence_create();
  try {
    const count = exports.raster_plan_sequence(state, reader.address);
    if (count < 0) {
      throw new RangeError(
        `raster plan payload of record ${exports.raster_plan_sequence_failure_record(state)} ends at ` +
          `${exports.raster_plan_sequence_failure_value(state)}, outside its region or word alignment`,
      );
    }
    const entryWords = SEQUENCE_ENTRY.SIZE / 4;
    const words = new Uint32Array(count * entryWords);
    words.set(new Uint32Array(exports.memory.buffer, exports.raster_plan_sequence_entries(state), count * entryWords));
    const floats = new Float32Array(words.buffer);
    const field = (offset) => Uint32Array.from({ length: count }, (_, index) => words[index * entryWords + offset / 4]);
    const bounds = new Float32Array(count * 4);
    const boundsWord = SEQUENCE_ENTRY.BOUNDS / 4;
    for (let index = 0; index < count; index++) {
      bounds.set(floats.subarray(index * entryWords + boundsWord, index * entryWords + boundsWord + 4), index * 4);
    }
    return {
      count,
      first: field(SEQUENCE_ENTRY.FIRST),
      instanceCount: field(SEQUENCE_ENTRY.INSTANCES),
      payloadStart: field(SEQUENCE_ENTRY.PAYLOAD_START),
      payloadEnd: field(SEQUENCE_ENTRY.PAYLOAD_END),
      bounds,
      uploadBytes: exports.raster_plan_sequence_upload_bytes(state),
      pathMaskInUse: exports.raster_plan_sequence_path_mask(state) !== 0,
    };
  } finally {
    exports.raster_plan_sequence_destroy(state);
  }
}

// Renderer-core forms the draw sequence (`raster_plan_sequence`,
// core/engine/gpu-frame.watpart), as it does for the GPU command stream;
// `exports` belong to the core whose memory holds the plan.
// One mutable cursor serves the complete frame. It walks the reader's draw
// sequence: selecting an entry changes only numeric indices, and payloads
// remain zero-copy views into the native plan. An entry may cover a SPAN of
// consecutive mergeable records, in which case `instances`, `count` and
// `gradients` describe the whole span and the backend issues one instanced
// draw for it.
export function createRasterPlanCursor(reader, exports, resources = {}) {
  const sequence = rasterPlanSequence(reader, exports);
  let entry = 0;
  let recordIndex = 0;
  let selectionGradients = null;
  let resolvedImages = resources.images ?? null;
  const filterListOffset = () =>
    reader.kind(recordIndex) === CMD_PUSH_OPACITY ? RASTER_PLAN_FILTER_LIST_OFFSET : 0;
  const cursor = {
    // The entries the backend visits, then the payload prefix every draw
    // reads from and whether any clip carries a path mask.
    get entryCount() {
      return sequence.count;
    },
    get uploadBytes() {
      return sequence.uploadBytes;
    },
    get pathMaskInUse() {
      return sequence.pathMaskInUse;
    },
    // Four device-pixel bounds per draw-sequence entry, without a copied view.
    get bounds() {
      return sequence.bounds;
    },
    // Selects entry `index` and returns its first record.
    selectEntry(index) {
      entry = index;
      recordIndex = sequence.first[index];
      selectionGradients = null;
      return recordIndex;
    },
    setImages(images) {
      resolvedImages = images;
    },
    get clipState() {
      return reader.clipState(recordIndex);
    },
    get instances() {
      return reader.payloadBytesView(
        sequence.payloadStart[entry],
        sequence.payloadEnd[entry],
      );
    },
    // The selection's instance bytes within the payload region.
    get payloadByteOffset() {
      return sequence.payloadStart[entry];
    },
    get payloadByteLength() {
      return sequence.payloadEnd[entry] - sequence.payloadStart[entry];
    },
    // Whether the selection's draw can write a pixel of the device-pixel
    // rectangle `x, y, width, height`: its bounds, which hold every pixel
    // centre its quads cover, overlap the rectangle's interior.
    reaches(x, y, width, height) {
      const bounds = sequence.bounds;
      const at = entry * 4;
      return bounds[at] < x + width && bounds[at + 2] > x &&
        bounds[at + 1] < y + height && bounds[at + 3] > y;
    },
    get count() {
      return sequence.instanceCount[entry];
    },
    get resourceIndex() {
      return reader.resource(recordIndex);
    },
    get resourceGeneration() {
      return cursor.atlas?.revision ?? 0;
    },
    get atlas() {
      const identity = reader.resource(recordIndex);
      if (!resources.atlasForIdentity) {
        throw new Error(`Native atlas ${identity} requires the raster plan's graphics resource reader`);
      }
      return resources.atlasForIdentity(identity);
    },
    get image() {
      const imageIndex = reader.resource(recordIndex);
      const image = resolvedImages?.get(imageIndex);
      if (image === undefined) {
        throw new Error(
          `native CMD_IMAGE resource ${imageIndex} is absent from the host image map`,
        );
      }
      return image;
    },
    get pixelated() {
      return (reader.flags(recordIndex) & CMD_IMAGE_FLAG_PIXELATED) !== 0;
    },
    get gradients() {
      if (selectionGradients !== null) return selectionGradients;
      // A span is gradient-free by construction (`drawSequence` refuses to
      // extend across a record that carries gradient bytes), so only the
      // selected record can contribute one.
      const gradient = reader.gradientParts(recordIndex);
      selectionGradients = Object.freeze(Array.from(
        { length: cursor.count },
        (_, index) => index === 0 ? gradient : null,
      ));
      return selectionGradients;
    },
    get gradient() {
      return reader.gradientParts(recordIndex);
    },
    get opacity() {
      return reader.payload(recordIndex)[GROUP_PUSH.OPACITY];
    },
    get blendMode() {
      return reader.kind(recordIndex) === CMD_PUSH_BLEND_LAYER
        ? reader.resource(recordIndex)
        : reader.payload(recordIndex)[GROUP_PUSH.BLEND_MODE];
    },
    get filterPasses() {
      return reader.filterPasses(recordIndex, filterListOffset());
    },
    // The address of the selection's filter pass list (see filterPasses).
    get filterList() {
      return filterListAddress(reader, recordIndex, filterListOffset());
    },
    get hasMask() {
      return (reader.payload(recordIndex)[GROUP_PUSH.FLAGS] & GROUP_FLAG_MASK) !== 0;
    },
    get nativeComposite() {
      const payload = reader.payload(recordIndex);
      return payload.length === RASTER_PLAN_GROUP_POP_FLOATS ? payload : null;
    },
    get needsBackdropCopy() {
      return (reader.flags(recordIndex) &
        RASTER_PLAN_RECORD_FLAG_NEEDS_BACKDROP_COPY) !== 0;
    },
    get mode() {
      return new Uint32Array(
        reader.payload(recordIndex).buffer,
        reader.payload(recordIndex).byteOffset,
        2,
      )[0];
    },
    get composite() {
      return new Uint32Array(
        reader.payload(recordIndex).buffer,
        reader.payload(recordIndex).byteOffset,
        2,
      )[1];
    },
    get ownClipState() {
      return reader.clipState(recordIndex);
    },
    get rects() {
      const payload = reader.payload(recordIndex);
      const rects = [];
      for (let offset = 0; offset < payload.length; offset += RECT.SIZE) {
        rects.push({
          x: payload[offset + RECT.X],
          y: payload[offset + RECT.Y],
          w: payload[offset + RECT.WIDTH],
          h: payload[offset + RECT.HEIGHT],
        });
      }
      return rects;
    },
  };
  return cursor;
}


// The native plan owns every revision. This cache holds only graphics views.
const rasterPlanAtlasViews = new WeakMap();

export function rasterPlanAtlasResources(descriptor) {
  let plans = rasterPlanAtlasViews.get(descriptor.exports);
  if (!plans) {
    plans = new Map();
    rasterPlanAtlasViews.set(descriptor.exports, plans);
  }
  let state = plans.get(descriptor.plan);
  if (!state) {
    const views = new Map();
    const atlasForIdentity = (identity) => {
      let atlas = views.get(identity);
      if (!atlas) {
        const revision = descriptor.exports.raster_plan_atlas_revision(descriptor.plan, identity);
        atlas = nativeAtlasView(descriptor.memory, identity, revision);
        views.set(identity, atlas);
      }
      return atlas;
    };
    state = { atlasForIdentity };
    plans.set(descriptor.plan, state);
  }
  const pathIdentity = new DataView(descriptor.memory.buffer, descriptor.plan, RASTER_PLAN_HEADER_SIZE)
    .getUint32(HEADER.PATH_ATLAS, true);
  return { atlasForIdentity: state.atlasForIdentity,
    svgPathAtlas: pathIdentity ? state.atlasForIdentity(pathIdentity) : null };
}

export function releaseRasterPlan(descriptor) {
  descriptor.exports.raster_plan_release(descriptor.plan);
  rasterPlanAtlasViews.get(descriptor.exports)?.delete(descriptor.plan);
  flushNativeAtlasEffects(descriptor.memory ?? descriptor.exports.memory);
}
