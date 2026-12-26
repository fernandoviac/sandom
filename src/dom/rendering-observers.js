import { buildGeometry } from "./geometry.js";
import {
  createIntersectionObserverClass,
  createResizeObserverClass,
} from "./dom-bindings.generated.js";
import { enterComponentCode, reportComponentException } from "./component-code.js";
import { layoutConstant } from "../wasm/layout-table.js";

const OBSERVER_RESIZE = layoutConstant("OBSERVER_RESIZE");
const OBSERVER_INTERSECTION = layoutConstant("OBSERVER_INTERSECTION");

// The geometry of a delivery checkpoint, built once and read by every
// observer: each observer reads the checkpoint's frozen layout across
// callback mutations, not a fresh live query or the preceding published
// frame. The caller owns it and releases it.
export function observerLayout(serialized, boxes, viewport) {
  return buildGeometry({ root: serialized.root, boxes, publication: serialized.publication,
    sourceRevisions: serialized.sourceRevisions,
    viewportIndex: serialized.viewportIndex, viewport, presented: true });
}

const F64 = Float64Array.BYTES_PER_ELEMENT;

// The first $count f64 values of the core's output.
function outputNumbers(core, operation, count) {
  if (count === 0) return [];
  const view = core.output(operation);
  return Array.from({ length: count }, (_, index) => view.getFloat64(index * F64, true));
}


function logicalSize(inlineSize, blockSize) {
  return Object.freeze([Object.freeze({ inlineSize, blockSize })]);
}
function rectangle(x, y, width, height) {
  return Object.freeze({
    x,
    y,
    width,
    height,
    top: y,
    right: x + width,
    bottom: y + height,
    left: x,
  });
}


// The entries of a rendering checkpoint, as the core gathers them
// (rendering_observer_gather): RENDERING_GATHER_* and RENDERING_*_ENTRY_*.
const GATHER = Object.freeze(Object.fromEntries(["GATHER_HEADER_SIZE", "GATHER_SKIPPED", "GATHER_DEPTH",
  "RESIZE_ENTRY_SIZE", "INTERSECTION_ENTRY_SIZE", "ENTRY_TARGET", "ENTRY_VALUES", "INTERSECTION_ENTRY_INTERSECTING"]
  .map((name) => [name, layoutConstant(`RENDERING_${name}`)])));

export class ResizeObserverEntry {
  constructor(fields) {
    Object.assign(this, fields);
    Object.freeze(this);
  }
}
export class IntersectionObserverEntry {
  constructor(fields) {
    Object.assign(this, fields);
    Object.freeze(this);
  }
}
Object.defineProperty(ResizeObserverEntry.prototype, Symbol.toStringTag, { value: "ResizeObserverEntry", configurable: true });
Object.defineProperty(IntersectionObserverEntry.prototype, Symbol.toStringTag,
  { value: "IntersectionObserverEntry", configurable: true });

// The core keeps the targets and options of each observer
// (rendering-observer-registry.watpart); the observer keeps its callback,
// and the document's registry keeps observers that observe alive.
class RenderingObserver {
  constructor(document, callback, registryName) {
    this._document = document;
    this._callback = callback;
    this._registryName = registryName;
    this._core = document._domCore;
    this._ownerHandle = document._coreHandle;
    this._id = this._core.registerObserver(this);
    this._core.status(
      "observer_create",
      this._id,
      this._ownerHandle,
      registryName === "_resizeObservers" ? OBSERVER_RESIZE : OBSERVER_INTERSECTION,
    );
    this._core.renderingObserversById ??= new Map();
  }
  _transportUnobserve(target) {
    this._core.status("rendering_observer_unobserve", this._id, target._coreHandle);
  }
  _transportDisconnect() {
    this._core.status("rendering_observer_disconnect", this._id);
    this._document[this._registryName]?.delete(this);
    this._core.renderingObserversById.delete(this._id);
  }
  _requireTarget(target) {
    if (!target || typeof target.nodeType !== "number") {
      throw new TypeError("Observer target must be an Element");
    }
    return target;
  }
  _observed() {
    this._document[this._registryName] ??= new Set();
    this._document[this._registryName].add(this);
    // The document's registry keeps the observer alive; the core's lookup
    // is weak, so it never keeps the document.
    this._core.renderingObserversById.set(this._id, new WeakRef(this));
    this._document._componentRenderSurface?._scheduleObserverFrame();
  }
  // The entries of this observer in the checkpoint's geometry, and the
  // header's skipped flag and shallowest depth.
  _gather(geometry, minimumDepth, time) {
    const count = this._core.status("rendering_observer_gather", this._id, geometry.handle, minimumDepth);
    const view = this._core.output("rendering_observer_gather");
    const resize = this instanceof DocumentResizeObserver;
    const size = resize ? GATHER.RESIZE_ENTRY_SIZE : GATHER.INTERSECTION_ENTRY_SIZE;
    const read = [];
    for (let index = 0; index < count; index++) {
      const at = GATHER.GATHER_HEADER_SIZE + index * size;
      const values = Array.from({ length: resize ? 10 : 13 },
        (_, value) => view.getFloat64(at + GATHER.ENTRY_VALUES + value * F64, true));
      read.push({ target: view.getBigUint64(at + GATHER.ENTRY_TARGET, true), values,
        intersecting: resize ? false : view.getUint32(at + GATHER.INTERSECTION_ENTRY_INTERSECTING, true) !== 0 });
    }
    const skipped = view.getUint32(GATHER.GATHER_SKIPPED, true) !== 0;
    const depth = view.getInt32(GATHER.GATHER_DEPTH, true);
    const entries = read.map(({ target, values, intersecting }) => resize
      ? new ResizeObserverEntry({ target: this._core.wrapperFor(target), contentRect: rectangle(...values.slice(0, 4)),
        borderBoxSize: logicalSize(values[4], values[5]),
        contentBoxSize: logicalSize(values[6], values[7]),
        devicePixelContentBoxSize: logicalSize(values[8], values[9]) })
      : new IntersectionObserverEntry({ time, target: this._core.wrapperFor(target),
        rootBounds: rectangle(...values.slice(0, 4)),
        boundingClientRect: rectangle(...values.slice(4, 8)),
        intersectionRect: rectangle(...values.slice(8, 12)),
        intersectionRatio: values[12], isIntersecting: intersecting }));
    return { entries, shallowestDepth: depth < 0 ? Infinity : depth, skipped };
  }
}


class ResizeObserverRuntime extends RenderingObserver {
  constructor(document, callback) {
    super(document, callback, "_resizeObservers");
  }
  _transportObserve(target, box) {
    this._core.status("resize_observer_observe", this._id, target._coreHandle,
      box === undefined ? 0 : 1, ...this._core.nullableInput(box === undefined ? null : String(box)));
    this._observed();
  }
}

// The box member of the options, which the core reads
// (resize_observer_observe).
function normalizeResizeOptions(options) {
  return options?.box;
}

export const DocumentResizeObserver = createResizeObserverClass({
  Base: ResizeObserverRuntime,
  normalizeResizeOptions,
});

class IntersectionObserverRuntime extends RenderingObserver {
  constructor(document, callback, options) {
    super(document, callback, "_intersectionObservers");
    const margin = options.rootMargin;
    const threshold = options.threshold;
    const thresholds = threshold === undefined ? [] : (Array.isArray(threshold) ? threshold : [threshold]).map(Number);
    const [thresholdsPointer, thresholdsLength] = this._core.byteInput(new Uint8Array(new Float64Array(thresholds).buffer));
    this._core.status("intersection_observer_configure", this._id, options.root?._coreHandle ?? 0n,
      margin === undefined ? 0 : 1, ...this._core.nullableInput(margin === undefined ? null : String(margin)),
      threshold === undefined ? 0 : 1, thresholdsPointer, thresholdsLength, thresholds.length);
  }
  _transportObserve(target) {
    this._core.status("intersection_observer_observe", this._id, target._coreHandle);
    this._observed();
  }
  _transportTakeRecords() {
    return [];
  }
  _bindingRoot() {
    return this._core.wrapperFor(this._core.handle("intersection_observer_root", this._id));
  }
  _bindingRootMargin() {
    return this._core.string("intersection_observer_root_margin", this._id);
  }
  _bindingThresholds() {
    this._thresholds ??= Object.freeze(outputNumbers(this._core, "intersection_observer_thresholds",
      this._core.status("intersection_observer_thresholds", this._id)));
    return this._thresholds;
  }
}

export const DocumentIntersectionObserver = createIntersectionObserverClass({
  Base: IntersectionObserverRuntime,
});

// `layout()` answers the checkpoint's geometry (observerLayout of the
// frame's boxes), which the caller owns: the frame reads it again for its
// scrollbars when it presents these boxes.
export function deliverRenderingObservers(
  document,
  time,
  minimumResizeDepth,
  layout,
) {
  let delivered = 0;
  let resizeDelivered = 0;
  let shallowestResizeDepth = Infinity;
  let skippedResize = false;
  if (!document) return { delivered, resizeDelivered, shallowestResizeDepth, skippedResize };
  const core = document._domCore;
  const owner = document._coreHandle;
  const checkpoint = core.status("rendering_checkpoint_begin", owner);
  let token = 0n;
  // Asked for before the first observer's callback runs.
  let geometry = null;
  try {
    for (;;) {
      const id = core.status("rendering_checkpoint_next", checkpoint, owner);
      if (!id) break;
      token = core.status("rendering_checkpoint_token", checkpoint, owner);
      const observer = core.renderingObserversById.get(id)?.deref();
      let outcome = 0;
      try {
        if (observer) {
          geometry ??= layout();
          const result = observer._gather(geometry, minimumResizeDepth, time);
          const entries = result.entries;
          if (observer instanceof DocumentResizeObserver) {
            shallowestResizeDepth = Math.min(shallowestResizeDepth, result.shallowestDepth);
            skippedResize ||= result.skipped;
            resizeDelivered += entries.length;
          }
          if (entries.length) {
            enterComponentCode(observer._document, invokeRenderingObserver, observer, [entries]);
          }
          delivered += entries.length;
        }
      } catch (error) {
        outcome = 1;
        throw error;
      } finally {
        core.status(
          "rendering_checkpoint_resume",
          checkpoint,
          owner,
          token,
          outcome,
        );
        token = 0n;
      }
    }
  } finally {
    core.status("rendering_checkpoint_abort", checkpoint, owner, token);
  }
  return { delivered, resizeDelivered, shallowestResizeDepth, skippedResize };
}

// Calls the observer's callback with `entries` as component code of its
// document. Resize Observer "broadcast active resize observations" and
// Intersection Observer "notify intersection observers" invoke it with
// Web IDL's "report": an exception it throws is reported for its document,
// and the other observers still run.
function invokeRenderingObserver(entries) {
  try {
    this._callback(entries, this);
  } catch (error) {
    reportComponentException(this._document, error);
  }
}

export function documentHasRenderingObservers(document) {
  return Boolean(
    document?._resizeObservers?.size || document?._intersectionObservers?.size,
  );
}
