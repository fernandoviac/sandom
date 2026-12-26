// The page of a document that several independent owners change: each
// owner (a program with its own listeners and custom element definitions,
// dom_owner_attach) connects with connectPageOwner and calls the core
// operations that it names, with the arguments converted as it says. A node
// travels as its core handle, a number. An operation of the class authoring
// runs as one [CEReactions] step that delivers the core's tree records, as
// the authoring batch runner does (src/dom/document-operations.js). The
// `dom` swarm module (sandom-mothership-capability) is one owner kind; the Rust
// twin is hosts/native/src/page.rs.
import { hostReactionRecord, withCustomElementReactions } from "./custom-elements.js";
import { runDocumentBatch } from "./document-operations.js";
import { activationHost, claimTopLayerTask, executeNotification, readNotification } from "./input-activation.js";
import { clearInputRunDriver, setInputRunDriver } from "./input-run-driver.js";
import { setDroneListenerDelivery } from "./events.js";
import { activationClock, localNow } from "./local-time.js";
import { documentScripts } from "./scripts.js";
import { BatchEncoder } from "../dom-wasm/dom-batch-encoder.js";
import { SDFileList } from "./file-list.js";
import { ComputedStyleDeclaration } from "./stylesheet.js";
import { recordRectangles, SDCaretPosition } from "./selection.js";
import { checkpointRecords, MutationRecord } from "./mutation-observer.js";
import {
  DocumentIntersectionObserver,
  DocumentResizeObserver,
  IntersectionObserverEntry,
  ResizeObserverEntry,
} from "./rendering-observers.js";
import { layoutConstant } from "../wasm/layout-table.js";
import { Animation, animationOfEffect, encodeKeyframesArgument } from "./animation.js";
import { fixDocumentClock, isDocumentTimeline } from "./document-clock.js";
import { CSSUnitValue, ScrollTimeline, ViewTimeline } from "./scroll-timeline.js";
import { pseudoElementCode } from "./pseudo-element-target.js";
import { defaultFontRegistry } from "../font-registry.js";
import { readEffectKeyframes, readEffectTiming } from "./frame-transitions.js";
import { CanvasRenderingContext2D, ImageData, Path2D } from "./canvas-2d.js";
import { CanvasGradient } from "./canvas-2d-gradient.js";
import { CanvasPattern } from "./canvas-2d-pattern.js";
import { TextMetrics } from "./canvas-2d-text.js";

// The member kinds of page.hostMember and page.layout: a read, a write and a
// call.
const MEMBER_GET = 0;
const MEMBER_SET = 1;
const MEMBER_CALL = 2;

// The resource numbers of the module's host resources
// (host-resources.watpart in sandom-mothership-capability); 0 is a node,
// and 1 to 9 are the native resources of dom-module-interface.json.
const RESOURCE_FILE = 10;
const RESOURCE_BLOB = 11;
const RESOURCE_STREAM = 12;
const RESOURCE_READER = 13;
const RESOURCE_COMPUTED_STYLE = 14;
const RESOURCE_CARET_POSITION = 15;
// The module's resources of a core Range or Selection record.
const RESOURCE_RANGE = 16;
const RESOURCE_SELECTION = 17;
// A mutation observer (its node is the page's observer identifier) and a
// MutationRecord, which is a host resource.
const RESOURCE_MUTATION_OBSERVER = 18;
const RESOURCE_MUTATION_RECORD = 19;
// A ResizeObserver and an IntersectionObserver (their nodes are the page's
// observer identifiers), and their entries, which are host resources.
const RESOURCE_RESIZE_OBSERVER = 20;
const RESOURCE_INTERSECTION_OBSERVER = 21;
const RESOURCE_RESIZE_ENTRY = 22;
const RESOURCE_INTERSECTION_ENTRY = 23;
// An Animation and its KeyframeEffect: the page numbers the JavaScript
// DOM's objects, which hold the animation's record.
const RESOURCE_ANIMATION = 24;
const RESOURCE_KEYFRAME_EFFECT = 25;
// The timelines of animations and a progress timeline's current time
// (CSSUnitValue): host resources whose members the JavaScript DOM's
// objects answer.
const RESOURCE_DOCUMENT_TIMELINE = 26;
const RESOURCE_SCROLL_TIMELINE = 27;
const RESOURCE_VIEW_TIMELINE = 28;
const RESOURCE_CSS_UNIT_VALUE = 29;
// A core tree walker record (the module's resource 34).
const RESOURCE_TREE_WALKER = 34;
// A canvas's 2D context and its objects (the module's canvas.watpart).
const RESOURCE_CANVAS_CONTEXT = 37;
const RESOURCE_CANVAS_GRADIENT = 38;
const RESOURCE_CANVAS_PATTERN = 39;
const RESOURCE_PATH2D = 40;
// The fields of a TextMetrics, which a drone gets as a plain record.
const TEXT_METRICS_FIELDS = Object.freeze(["width", "actualBoundingBoxLeft", "actualBoundingBoxRight",
  "fontBoundingBoxAscent", "fontBoundingBoxDescent", "actualBoundingBoxAscent", "actualBoundingBoxDescent",
  "emHeightAscent", "emHeightDescent", "hangingBaseline", "alphabeticBaseline", "ideographicBaseline"]);
const OBSERVER_RESOURCES = new Set([RESOURCE_MUTATION_OBSERVER, RESOURCE_RESIZE_OBSERVER, RESOURCE_INTERSECTION_OBSERVER]);

// A Range record that the module owns (createRange, cloneRange), or the
// document's Selection record (getSelection), which the core owns.
class PageRecord {
  constructor(resource, handle) {
    this.resource = resource;
    this.handle = handle;
  }
}

// The objects that the page gives the module's host resources a number
// for: each object keeps its number while the module holds a handle of it.
// The core's Range and Selection records that the module holds take
// numbers too (PageRecord). `nodeOf(number)` answers the node of a node
// number; `releaseRange(handle)` releases a Range record,
// `rangeRectangles(handle, bounding)` reads its rectangles, and
// `releaseTreeWalker(handle)` releases a tree walker record.
function createHostResources(nodeOf, releaseRange, rangeRectangles, releaseTreeWalker) {
  const objects = new Map();
  const numbers = new Map();
  const records = new Map();
  let nextNumber = 1;
  const resourceOf = (value) => {
    if (value instanceof File) return RESOURCE_FILE;
    if (value instanceof Blob) return RESOURCE_BLOB;
    if (value instanceof ReadableStream) return RESOURCE_STREAM;
    if (value instanceof ReadableStreamDefaultReader || value instanceof ReadableStreamBYOBReader) return RESOURCE_READER;
    if (value instanceof ComputedStyleDeclaration) return RESOURCE_COMPUTED_STYLE;
    if (value instanceof SDCaretPosition) return RESOURCE_CARET_POSITION;
    if (value instanceof PageRecord) return value.resource;
    if (value instanceof Animation) return RESOURCE_ANIMATION;
    if (isDocumentTimeline(value)) return RESOURCE_DOCUMENT_TIMELINE;
    if (value instanceof ViewTimeline) return RESOURCE_VIEW_TIMELINE;
    if (value instanceof ScrollTimeline) return RESOURCE_SCROLL_TIMELINE;
    if (value instanceof CSSUnitValue) return RESOURCE_CSS_UNIT_VALUE;
    if (animationOfEffect(value) !== undefined) return RESOURCE_KEYFRAME_EFFECT;
    if (value instanceof MutationRecord) return RESOURCE_MUTATION_RECORD;
    if (value instanceof ResizeObserverEntry) return RESOURCE_RESIZE_ENTRY;
    if (value instanceof IntersectionObserverEntry) return RESOURCE_INTERSECTION_ENTRY;
    if (value instanceof CanvasRenderingContext2D) return RESOURCE_CANVAS_CONTEXT;
    if (value instanceof CanvasGradient) return RESOURCE_CANVAS_GRADIENT;
    if (value instanceof CanvasPattern) return RESOURCE_CANVAS_PATTERN;
    if (value instanceof Path2D) return RESOURCE_PATH2D;
    return 0;
  };
  const numberOf = (value) => {
    let number = numbers.get(value);
    if (number === undefined) {
      number = nextNumber++;
      numbers.set(value, number);
      objects.set(number, value);
    }
    return number;
  };
  // The answer of a member's value: a node and a rectangle (a caret
  // position's offsetNode and getClientRect) as a layout member answers
  // them. A host resource is no node, though a computed style has a core
  // handle.
  const answer = (value) => {
    // A method that answers undefined (fillRect, a reader's releaseLock):
    // code 4, which the module answers as undefined.
    if (value === undefined) return [4, null];
    if (value instanceof ArrayBuffer) return [0, new Uint8Array(value)];
    // An ImageData and a TextMetrics are plain values for a drone: its
    // size and bytes, and its numbers.
    if (value instanceof ImageData) {
      return [0, { width: value.width, height: value.height, data: new Uint8Array(value.data.buffer, value.data.byteOffset, value.data.byteLength) }];
    }
    if (value instanceof TextMetrics) {
      return [0, Object.fromEntries(TEXT_METRICS_FIELDS.filter((field) => value[field] !== undefined).map((field) => [field, value[field]]))];
    }
    const resource = resourceOf(value);
    if (resource !== 0) return [1, [resource, numberOf(value)]];
    if (isNodeValue(value)) return [1, [0, Number(value._coreHandle)]];
    if (isRectangle(value)) return [0, rectangleRecord(value)];
    // Nodes (a MutationRecord's addedNodes and removedNodes).
    if (Array.isArray(value) && value.every(isNodeValue)) return [2, [0, value.map((node) => Number(node._coreHandle))]];
    if (value instanceof SDFileList || (Array.isArray(value) && value.length > 0 && resourceOf(value[0]) !== 0)) {
      const values = [...value];
      const kinds = new Set(values.map(resourceOf));
      if (kinds.size > 1 || kinds.has(0)) throw new TypeError("page.hostMember: an answer mixes host resources of several kinds");
      return [2, [values.length === 0 ? RESOURCE_FILE : resourceOf(values[0]), values.map(numberOf)]];
    }
    // A record (a reader's { done, value }) crosses without its undefined
    // members, which the drone reads as undefined.
    if (value !== null && Object.getPrototypeOf(value) === Object.prototype) {
      return [0, Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined))];
    }
    return [0, value];
  };
  const objectOf = (resource, number) => {
    if (resource === 0) return nodeOf(number);
    const value = objects.get(number);
    if (value === undefined || resourceOf(value) !== resource) {
      throw new Error(`page.hostMember: no host resource ${resource} has the number ${number}`);
    }
    return value;
  };
  return {
    // The answer of a value, as member answers it.
    answer,
    // The module found the member (host-resources.watpart): a read, a
    // write or a call. `descriptors` describes each argument
    // ($write-argument-descriptor): a node's number, [resource, number] of
    // a host resource, 0 for null or undefined, -1 for another value,
    // which the drone's value gives. A plain { width, height, data } of a
    // drone is an ImageData.
    member(resource, number, memberKind, descriptors, name, droneArguments) {
      const object = resource === RESOURCE_PATH2D && number === 0 && name === "constructor" ? null : objectOf(resource, number);
      const memberArguments = droneArguments.map((value, index) => {
        const descriptor = descriptors[index];
        if (Array.isArray(descriptor)) return objectOf(descriptor[0], descriptor[1]);
        if (descriptor > 0) return nodeOf(descriptor);
        if (descriptor === -1 && value !== null && typeof value === "object" && !Array.isArray(value) &&
          value.data instanceof Uint8Array && typeof value.width === "number" && typeof value.height === "number") {
          return new ImageData(new Uint8ClampedArray(value.data), value.width, value.height);
        }
        return value;
      });
      // getClientRects and getBoundingClientRect of a Range (a layout
      // read of the module).
      if (object instanceof PageRecord) {
        if (resource !== RESOURCE_RANGE || (name !== "getClientRects" && name !== "getBoundingClientRect")) {
          throw new TypeError(`page.hostMember: a record of resource ${resource} has no host member ${name}`);
        }
        const rectangles = rangeRectangles(object.handle, name === "getBoundingClientRect");
        return [0, Array.isArray(rectangles) ? rectangles.map(rectangleRecord) : rectangleRecord(rectangles)];
      }
      // `new Path2D(path)` of a drone (the module's root Path2D).
      if (object === null) return answer(new Path2D(...memberArguments));
      if (memberKind === MEMBER_GET) return answer(object[name]);
      if (memberKind === MEMBER_SET) {
        object[name] = memberArguments[0];
        return [4, null];
      }
      if (memberKind === MEMBER_CALL) {
        // A drone's canvas has a 2D context only (no WebGL).
        if (resource === 0 && name === "getContext" && String(memberArguments[0]) !== "2d") return [0, null];
        if (resource === 0 && name === "transferControlToOffscreen") {
          throw new DOMException("Failed to execute 'transferControlToOffscreen' on 'HTMLCanvasElement': a drone's canvas has no OffscreenCanvas.", "NotSupportedError");
        }
        const result = object[name](...memberArguments);
        return result instanceof Promise ? result.then(answer) : answer(result);
      }
      throw new TypeError(`page.hostMember: member kind ${memberKind} is neither a read (0), a write (1) nor a call (2)`);
    },
    // The host object of number `number`, whatever its resource (a
    // timeline that Animation.timeline's setter takes).
    value(number) {
      const value = objects.get(number);
      if (value === undefined) throw new Error(`page.call: no host resource has the number ${number}`);
      return value;
    },
    object(resource, number) {
      if (resource === 0 || resource >= RESOURCE_READER) throw new Error(`page.hostObject: resource ${resource} has no host object`);
      return objectOf(resource, number);
    },
    release(resource, number) {
      const value = objectOf(resource, number);
      objects.delete(number);
      numbers.delete(value);
      if (value instanceof PageRecord) {
        records.delete(value.handle);
        if (value.resource === RESOURCE_RANGE) releaseRange(value.handle);
        if (value.resource === RESOURCE_TREE_WALKER) releaseTreeWalker(value.handle);
      }
    },
    // The number of core record `handle` of resource `resource`
    // (RESOURCE_RANGE or RESOURCE_SELECTION): one number while the module
    // holds a handle of it.
    recordNumber(resource, handle) {
      let record = records.get(handle);
      if (record === undefined) {
        record = new PageRecord(resource, handle);
        records.set(handle, record);
      }
      return numberOf(record);
    },
    // The number of host object `value`.
    number: numberOf,
    // The core record handle of number `number` (the conversion "record"):
    // a Range's or the Selection's, or the record of an Animation or of
    // its KeyframeEffect.
    record(number) {
      const value = objects.get(number);
      if (value instanceof PageRecord) return value.handle;
      if (value instanceof Animation) return value._animationId;
      const animation = value === undefined ? undefined : animationOfEffect(value);
      if (animation !== undefined) return animation._animationId;
      throw new Error(`page.call: no Range, Selection, Animation or KeyframeEffect has the number ${number}`);
    },
    holds(resource, number) {
      objectOf(resource, number);
      return true;
    },
    // The Animation of number `number`.
    animation(number) {
      const value = objects.get(number);
      if (!(value instanceof Animation)) throw new Error(`page.animationPromise: no Animation has the number ${number}`);
      return value;
    },
  };
}

const isNodeValue = (value) => value !== null && typeof value === "object" && typeof value._coreHandle === "bigint";
const isRectangle = (value) => value !== null && typeof value === "object" && "width" in value && "x" in value;
// The fields that the rectangle has: a DOMRect's eight, an SVGRect's four.
const rectangleRecord = (rectangle) => Object.fromEntries(["x", "y", "width", "height", "top", "right", "bottom", "left"]
  .filter((field) => field in rectangle).map((field) => [field, rectangle[field]]));

// The answer of a layout member (page.layout), as hostMember answers: a
// number, a string, a boolean or null as [0, value]; undefined (the
// answer of a scroll method) as [4, null]; a node as [1, [0,
// node]]; nodes (elementsFromPoint) as [2, [0, [node...]]]; a rectangle
// (getBoundingClientRect) as [0, { x, y, width, height, top, right,
// bottom, left }], an SVGRect (getBBox) as [0, { x, y, width, height }]
// and rectangles (getClientRects) as an array of those; a computed style
// declaration and a caret position (caretPositionFromPoint) as the host
// resource that `hostAnswer` answers.
function layoutAnswer(name, value, hostAnswer) {
  if (value instanceof ComputedStyleDeclaration || value instanceof SDCaretPosition) return hostAnswer(value);
  if (value === undefined) return [4, null];
  if (value === null || ["number", "string", "boolean"].includes(typeof value)) return [0, value];
  if (isNodeValue(value)) return [1, [0, Number(value._coreHandle)]];
  if (typeof value[Symbol.iterator] === "function") {
    const items = [...value];
    if (items.length > 0 && items.every(isNodeValue)) return [2, [0, items.map((node) => Number(node._coreHandle))]];
    if (items.every((item) => item !== null && typeof item === "object" && "width" in item)) return [0, items.map(rectangleRecord)];
  } else if (typeof value === "object" && "width" in value && "x" in value) {
    return [0, rectangleRecord(value)];
  }
  throw new TypeError(`page.layout: the read ${name} answered ${value}, which is no number, string, node, rectangle or list of them`);
}

// The argument conversions of the member table, by code
// (ARGUMENT_CONVERSIONS in build.js; 7 to 9 are the conversions of `batch`),
// and the flags of an operation.
const CONVERSIONS = ["node", "nullable-node", "string", "nullable-string", "null-empty-string", "i32", "f64",
  "items", "item-node", "item-string", "boolean", "optional-boolean", "tokens", "presence", "node-list", "truth",
  "sheet-list", "uint32", "present", "optional-string", "local-now", "activation-clock", "date", "record",
  "animation-surface", "animation-clock", "animation-rows-owned", "nullable-f64", "i64", "animation-keyframes",
  "animation-options", "animation-pseudo", "font-catalog", "timeline", "animation-timeline", "node-filter-what-to-show", "defined",
  "optional-node", "optional-index"];
const FLAG_AUTHORING = 2;
// The operation's standard output is text (4) or u64 node handles (8), or
// its result counts the handles that selector_result_handle reads (16).
const FLAG_OUTPUT = 4;
const FLAG_OUTPUT_HANDLES = 8;
const FLAG_RESULT_HANDLES = 16;
// The operation's standard output is u32 identifiers (style sheets').
const FLAG_OUTPUT_IDENTIFIERS = 128;
// The result is a Range record that the module then owns, or the
// document's Selection record: the answer is the page's number for it.
const FLAG_RESULT_RANGE = 256;
const FLAG_RESULT_SELECTION = 512;
// range_mutation_begin, whose mutation the page keeps (rangeMutations); and
// range_mutation_next, range_mutation_resume, range_mutation_result and
// range_mutation_release of the latest kept mutation, which the page passes
// first (and its step's token to range_mutation_resume).
const FLAG_MUTATION_BEGIN = 1024;
const FLAG_MUTATION = 2048;
// mutation_observer_take_records: the page reads and releases the records
// and answers them as host resources.
const FLAG_RESULT_RECORDS = 4096;
// The standard output holds f64 values, which the page answers as an array
// (the result "numbers").
const FLAG_OUTPUT_NUMBERS = 8192;
// The animation results: the standard output's u64 animation records,
// whose Animation objects the page numbers (the result "animations"); the
// EffectTiming, ComputedEffectTiming or keyframes that the page reads of
// the standard output; and an animation record, whose KeyframeEffect the
// page numbers (the result "keyframe-effect").
const FLAG_RESULT_ANIMATIONS = 16384;
const FLAG_RESULT_EFFECT_TIMING = 32768;
const FLAG_RESULT_COMPUTED_TIMING = 65536;
const FLAG_RESULT_KEYFRAMES = 131072;
const FLAG_RESULT_EFFECT = 262144;
// The record of a new script animation (Element.animate), whose Animation
// object the page numbers (the result "animation").
const FLAG_RESULT_ANIMATION = 524288;
// A new tree walker record (createTreeWalker), which the module then owns:
// the answer is the page's number for it.
const FLAG_RESULT_TREE_WALKER = 1048576;
// The conversions of `batch`: a node, a string (or the empty string for
// null and undefined), a word, the items marker with their count, and an
// item that is a node or a string.
const BATCH_NODE = 0;
const BATCH_STRING = 2;
const BATCH_NULL_EMPTY_STRING = 4;
const BATCH_WORD = 5;
const BATCH_ITEMS = 7;
const BATCH_ITEM_NODE = 8;
const BATCH_ITEM_STRING = 9;
// toggle()'s omitted force (token_list_toggle_apply).
const TOKEN_FORCE_OMITTED = -1;

// The events that the page delivers to a module (input-runs.watpart): a
// run of the host's input, a top layer task, a frame event, the blur of a
// focused element that a removal took out of its document, the custom
// element reactions that wait for the module, and the invocation of one of
// its listeners in a dispatch that another dispatcher drives
// (events.watpart).
const EVENT_KIND_INPUT_RUN = 1;
const EVENT_KIND_TOP_LAYER_TASK = 2;
const EVENT_KIND_FRAME_EVENT = 3;
const EVENT_KIND_REMOVAL_BLUR = 4;
const EVENT_KIND_CUSTOM_REACTIONS = 5;
const EVENT_KIND_LISTENER = 6;
const EVENT_KIND_MUTATION_RECORDS = 10;
// The Blob of a drone's canvas.toBlob: [token, resource, number].
const EVENT_KIND_CANVAS_BLOB = 11;
const OBSERVER_MUTATION = layoutConstant("OBSERVER_MUTATION");
const OBSERVER_RESIZE = layoutConstant("OBSERVER_RESIZE");
const OBSERVER_INTERSECTION = layoutConstant("OBSERVER_INTERSECTION");
const INPUT_FRAME_EVENT_SELECT = layoutConstant("INPUT_FRAME_EVENT_SELECT");
const RANGE_MUTATION_EXTRACT = layoutConstant("RANGE_MUTATION_EXTRACT");
const RANGE_MUTATION_STEP_TOKEN = layoutConstant("RANGE_MUTATION_STEP_TOKEN");
const RANGE_MUTATION_STEP_RUN = layoutConstant("RANGE_MUTATION_STEP_RUN");
// The field of custom_host_inspect that counts the reactions that wait
// for a host operation.
const CUSTOM_HOST_PENDING_REACTIONS = 2;
// A live owner (dom_owner_state), and the outcome of a listener that
// returned (event_dispatch_resume).
const DOM_OWNER_LIVE = 1;
const EVENT_LISTENER_RETURNED = 0;

// The page of `document`, which every owner that changes the document
// shares and which outlives one owner (connectPageOwner): the registry of
// the owners' custom element definitions, which the document's elements
// take at their creation; the host resources; the live owners
// (dom_owner_attach); the document's input runs, which the page's run
// driver gives to a live owner; and the invocations that an owner or the
// host handed to another owner, until that owner resumes their dispatch.
// Each call for one document answers the same page.
const pages = new WeakMap();
export function createPage(document) {
  let page = pages.get(document);
  if (page !== undefined) return page;
  // The page begins: a document without a clock of its host takes the
  // clock of the surface that drives it, else the real clock
  // (fixDocumentClock), which its timers, events and document timeline
  // read.
  fixDocumentClock(document);
  const core = document._domCore;
  const customRegistry = core.status("custom_registry_create");
  core.status("document_custom_registry_set", document._coreHandle, customRegistry);
  // owner -> deliver(eventKind, argument) of its module, in attachment
  // order: the first serves the document's runs and tasks.
  const modules = new Map();
  const serving = () => modules.values().next().value;
  // Delivers event `kind` with `argument` on the document's task queue to
  // the serving module. The swarm capability reports a delivery that fails
  // (reportError).
  const deliverTask = (kind, argument) => documentScripts(document).queueTask(() => {
    const deliver = serving();
    if (deliver === undefined) {
      reportError(new Error(`dom page: event ${kind} ${JSON.stringify(argument)} has no live module to reach`));
      return;
    }
    deliver(kind, argument);
  });
  // The notification of each input run that a module drives, from
  // inputNext until inputNotify performs it.
  const pendingNotifications = new Map();
  // The host of each run of the host's input that a module steps, until its
  // end; the run that steps; the runs that wait for it; the inputs that
  // wait to begin their runs; the callbacks of whenIdle.
  const runHosts = new Map();
  let activeRun = null;
  const waitingRuns = [];
  const heldInputs = [];
  const idleCallbacks = [];
  // The Blobs of a drone's toBlob that the page still owes the module
  // (EVENT_KIND_CANVAS_BLOB): the page is busy until each is delivered.
  let pendingBlobs = 0;
  const busy = () => activeRun !== null || waitingRuns.length > 0 || pendingBlobs > 0;
  // A held input that throws when its run begins (a pointer up whose
  // pointer down failed) has no caller left: its error goes to
  // reportError, as a failed delivery's does.
  const startNextRun = () => {
    while (activeRun === null && waitingRuns.length === 0 && heldInputs.length > 0) {
      try {
        heldInputs.shift()();
      } catch (error) {
        reportError(error);
      }
    }
    if (activeRun !== null) return;
    if (waitingRuns.length === 0) {
      if (pendingBlobs === 0) for (const idle of idleCallbacks.splice(0)) idle();
      return;
    }
    activeRun = waitingRuns.shift();
    deliverTask(EVENT_KIND_INPUT_RUN, [Number(activeRun)]);
  };
  // The page's run driver serves every live module: each run, frame event
  // and task goes to one of them, whose dispatch hands each other module's
  // listener to that module (deliverListener). While no module is live,
  // the host dispatches the document's runs.
  const runDriver = {
    start(run, host) {
      runHosts.set(Number(run), host);
      waitingRuns.push(run);
      startNextRun();
    },
    busy,
    hold(input) {
      heldInputs.push(input);
    },
    frame({ code, target, pseudo, elapsed, name }) {
      deliverTask(EVENT_KIND_FRAME_EVENT, [code, Number(target), pseudo, elapsed, name]);
    },
    whenIdle(callback) {
      if (busy()) idleCallbacks.push(callback);
      else callback();
    },
  };
  // The invocation that each dispatch handed to a module, by dispatch:
  // { owner, token, resolve }.
  const handed = new Map();
  // The error of an invocation of `dispatch` that the module of `owner`
  // failed to finish: it names the owner (`ownerName`, the name that the
  // owner's deliver gives, or null for an owner that the page knows only by
  // its number) and the dispatch's event type.
  const listenerFailure = (owner, ownerName, dispatch, error) => {
    core.status("event_dispatch_type", BigInt(dispatch));
    const type = core.outputString("event_dispatch_type");
    const name = ownerName === null || ownerName === undefined ? `of dom module owner ${owner}` : ownerName;
    return new Error(`dom: the listener of drone ${name} for "${type}" failed: ${error?.message ?? error}`,
      { cause: error });
  };
  // Gives the pending invocation of `dispatch` to the module of `owner`:
  // a promise that settles once that module resumed the dispatch
  // (listenerDone), or rejects with the error that names the drone and
  // the event when the module's delivery fails before it (the swarm
  // capability's failure signal). The listener of an owner without a live
  // module (its drone terminated) is skipped: the page resumes the
  // dispatch and answers null.
  const deliverListener = (owner, dispatch, token, eventState) => {
    const deliver = modules.get(owner);
    if (deliver === undefined) {
      core.status("event_dispatch_resume", BigInt(dispatch), BigInt(token), EVENT_LISTENER_RETURNED);
      return null;
    }
    return new Promise((resolve, reject) => {
      handed.set(dispatch, { owner, token, resolve });
      // The module runs after the caller's turn: the caller may be a
      // module that is still draining its outputs. A drone that terminated
      // meanwhile skipped the invocation (terminate).
      queueMicrotask(() => {
        if (handed.get(dispatch)?.token !== token) return;
        deliver(EVENT_KIND_LISTENER, [dispatch, token, eventState], [], (error, ownerName) => {
          if (handed.get(dispatch)?.token !== token) return;
          handed.delete(dispatch);
          reject(listenerFailure(owner, ownerName, dispatch, error));
        });
      });
    });
  };
  setDroneListenerDelivery(document, deliverListener);
  // The mutation observers of the modules, by identifier: each is an
  // observer of the document's checkpoints (DomCore.observersById) whose
  // callback gives its records, as host resources, to its owner's module
  // on the document's task queue (event 10 [observer, [record...]]).
  const moduleObservers = new Map();
  // Hands the records or entries of observer `id` (host objects) to the
  // module of `owner` on the document's task queue (event 10 [observer,
  // [record...], resource]).
  const deliverObserved = (owner, id, kind, values, resource) => {
    const numbers = values.map((value) => page.hostResources.number(value));
    documentScripts(document).queueTask(() => {
      const deliver = modules.get(owner);
      if (deliver === undefined) {
        for (const number of numbers) page.hostResources.release(resource, number);
        return;
      }
      deliver(EVENT_KIND_MUTATION_RECORDS, [id, numbers, resource], [], (error, ownerName) => {
        reportError(new Error(`dom: the ${kind} of drone ${ownerName ?? `of dom module owner ${owner}`} failed: ${error?.message ?? error}`,
          { cause: error }));
      });
    });
  };
  // An observer of the module of `owner` (OBSERVER_MUTATION,
  // OBSERVER_RESIZE, OBSERVER_INTERSECTION): its identifier. A mutation
  // observer takes part in the document's mutation checkpoints
  // (DomCore.observersById); a ResizeObserver or an IntersectionObserver
  // of the JavaScript document, whose callback hands its entries on, in
  // the rendering checkpoints of its frames. An IntersectionObserver takes
  // its root (a node number, 0 for null) and the rootMargin and threshold
  // of `options`.
  const createModuleObserver = (owner, kind, root, options) => {
    if (kind === OBSERVER_MUTATION) {
      const observer = {
        _document: document,
        _callback(records) {
          deliverObserved(owner, observer._id, "mutation observer", records, RESOURCE_MUTATION_RECORD);
        },
      };
      observer._id = core.registerObserver(observer);
      core.status("observer_create", observer._id, document._coreHandle, OBSERVER_MUTATION);
      core.retainObserver(observer);
      moduleObservers.set(observer._id, { kind, observer });
      return observer._id;
    }
    let observer;
    if (kind === OBSERVER_RESIZE) {
      observer = new DocumentResizeObserver(document, (entries) =>
        deliverObserved(owner, observer._id, "ResizeObserver", entries, RESOURCE_RESIZE_ENTRY));
    } else if (kind === OBSERVER_INTERSECTION) {
      observer = new DocumentIntersectionObserver(document, (entries) =>
        deliverObserved(owner, observer._id, "IntersectionObserver", entries, RESOURCE_INTERSECTION_ENTRY),
        { root: root === 0 ? null : core.wrapperFor(BigInt(root)), rootMargin: options?.rootMargin, threshold: options?.threshold });
    } else {
      throw new TypeError(`page.observerCreate: kind ${kind} names no observer`);
    }
    // The checkpoints of the frames find it while the module holds it.
    observer._observed();
    moduleObservers.set(observer._id, { kind, observer });
    return observer._id;
  };
  const releaseModuleObserver = (id) => {
    const kept = moduleObservers.get(id);
    if (kept === undefined) throw new Error(`page.hostRelease: no observer has the number ${id}`);
    moduleObservers.delete(id);
    if (kept.kind === OBSERVER_MUTATION) {
      core.observersById.delete(id);
      core.observingObserversByDocument.get(document)?.delete(kept.observer);
    } else {
      kept.observer._transportDisconnect();
    }
    core.status("observer_release", id);
  };
  const listenerDone = (dispatch) => {
    const invocation = handed.get(dispatch);
    if (invocation === undefined) throw new Error(`page.listenerDone: dispatch ${dispatch} handed no invocation`);
    handed.delete(dispatch);
    invocation.resolve(null);
  };
  // The reactions that wait in the registry's backup queue go to their
  // owner's module on the document's task queue (event 5); those of an
  // owner whose drone terminated complete as failed here, each reported as
  // a reaction of a terminated owner.
  const reactionsPending = () =>
    Number(core.status("custom_host_active", customRegistry)) === 0 &&
    core.status("custom_host_inspect", customRegistry, CUSTOM_HOST_PENDING_REACTIONS) > 0;
  const drainOwnerReactions = (owner) => {
    const context = core.handle("custom_host_reserve", customRegistry);
    core.status("custom_host_begin", customRegistry, context);
    for (let reaction; (reaction = hostReactionRecord(core, Number(context), customRegistry, owner)) !== null;) {
      core.status("custom_definition_text", reaction[2], 0);
      const name = core.outputString("custom_definition_text");
      documentScripts(document).reportException(new Error(`dom custom element owner terminated for ${name}`),
        document.URL);
      core.status("custom_reaction_complete", context, customRegistry, BigInt(reaction[8]), 1);
    }
    core.status("custom_reactions_end", context, customRegistry);
  };
  // Drains the waiting reactions of terminated owners, up to the first
  // reactions of a live owner; answers that owner, or 0.
  const drainTerminatedReactions = () => {
    for (;;) {
      if (!reactionsPending()) return 0;
      const owner = core.status("custom_host_waiting_owner", customRegistry);
      if (owner === 0) return 0;
      if (modules.has(owner)) return owner;
      drainOwnerReactions(owner);
    }
  };
  let reactionsQueued = false;
  const queueCustomReactions = () => {
    if (drainTerminatedReactions() === 0 || reactionsQueued) return;
    reactionsQueued = true;
    documentScripts(document).queueTask(() => {
      reactionsQueued = false;
      const owner = drainTerminatedReactions();
      if (owner !== 0) modules.get(owner)(EVENT_KIND_CUSTOM_REACTIONS, []);
    });
  };
  page = {
    core,
    customRegistry,
    // An identity that no other page has had (a random integer below
    // 2^53): a drone restored on a page of another identity keeps none of
    // its handles of its earlier page.
    identity: Number(crypto.getRandomValues(new BigUint64Array(1))[0] >> 11n) || 1,
    hostResources: createHostResources((number) => core.wrapperFor(BigInt(number)),
      (handle) => core.selectionStatus("selection_release", handle),
      (handle, bounding) => recordRectangles(document, handle, bounding),
      (handle) => core.status("tree_walker_release", handle)),
    deliverTask,
    pendingNotifications,
    runHosts,
    // Run `run` ended: the next run starts.
    runEnded(run) {
      const host = runHosts.get(run);
      if (host === undefined) return;
      runHosts.delete(run);
      if (Number(activeRun) !== run) throw new Error(`page.inputEnd: run ${run} ended while run ${activeRun} steps`);
      activeRun = null;
      host.ended();
      startNextRun();
    },
    deliverListener,
    listenerDone,
    moduleObservers,
    createModuleObserver,
    releaseModuleObserver,
    // The waiters of customElements.whenDefined of every module, by name.
    definitionWaiters: new Map(),
    // The latest table sizes that each owner's module reported
    // (moduleTables), for a host's test.
    moduleTables: new Map(),
    reactionsPending,
    drainTerminatedReactions,
    queueCustomReactions,
    // A drone's canvas.toBlob with its callback's token and the type and
    // quality arguments: the page delivers the Blob in a task of its own
    // (EVENT_KIND_CANVAS_BLOB), and is busy until it has.
    canvasToBlob(canvas, token, rest) {
      pendingBlobs++;
      canvas.toBlob((blob) => {
        deliverTask(EVENT_KIND_CANVAS_BLOB, [token, ...page.hostResources.answer(blob)[1]]);
        pendingBlobs--;
        startNextRun();
      }, ...rest);
    },
    // The module of `owner` delivers with `deliver` and is live; the first
    // live module installs the run driver.
    attach(owner, deliver) {
      const attached = core.status("dom_owner_attach", owner);
      if (attached === 0) throw new Error(`page.ownerAttach: the core never gave owner ${owner}`);
      if (modules.size === 0) setInputRunDriver(document, runDriver);
      modules.set(attached, deliver);
      return attached;
    },
    // Whether `deliver` is the live module of `owner`: a module whose
    // restored drone's module attached its owner meanwhile is not.
    serves(owner, deliver) {
      return modules.get(owner) === deliver;
    },
    // The drone of `owner`, whose module delivers with `deliver`,
    // terminated: its listeners are skipped and its definitions' reactions
    // complete as failed; an invocation that it did not finish resumes its
    // dispatch. After the last live module, the host dispatches the
    // document's runs, until a module attaches. The termination of a module
    // that no longer serves its owner changes nothing.
    terminate(owner, deliver) {
      if (modules.get(owner) !== deliver) return;
      modules.delete(owner);
      core.status("dom_owner_terminate", owner);
      if (modules.size === 0) clearInputRunDriver(document, runDriver);
      for (const [dispatch, invocation] of handed) {
        if (invocation.owner !== owner) continue;
        handed.delete(dispatch);
        core.status("event_dispatch_resume", BigInt(dispatch), BigInt(invocation.token), EVENT_LISTENER_RETURNED);
        invocation.resolve(null);
      }
      queueCustomReactions();
    },
  };
  pages.set(document, page);
  return page;
}

// The table sizes that each owner of `document` reported last, after the
// releases that follow a compaction (releases.watpart): a Map from the
// owner to { nodes, events, listenerClosures, receivers, frozenArrays,
// heldTargets, releases }. A test reads it; an owner does not see it.
export function pageOwnerTables(document) {
  return new Map(createPage(document).moduleTables);
}

// Connects one owner to the page of `document` and answers its page
// operations. `deliver(eventKind, argument, liveArguments, onFailure)` runs
// an event of the owner. For an event that hands the owner a listener
// invocation (kind 6), the owner calls `onFailure(error, ownerName)` when it
// fails before it resumes the dispatch; `ownerName` names the owner in the
// error, or is null. The page drives the document's input runs and frame
// events (src/dom/input-run-driver.js): its owners dispatch their events.
export function connectPageOwner(document, deliver) {
  const page = createPage(document);
  const { core, customRegistry, deliverTask, pendingNotifications, runHosts } = page;
  // This module's owner, once its setup attached it (ownerAttach).
  let owner = 0;
  // The host of the notifications that the module does not dispatch: a top
  // layer task runs on the document's task queue as an event of a module,
  // which dispatches the task's event (taskClaim).
  const notificationHost = {
    ...activationHost,
    topLayerTask(notification) {
      deliverTask(EVENT_KIND_TOP_LAYER_TASK, [notification.a]);
    },
  };
  // The focused element that an authoring operation removed without a
  // blur (input_focus_removed_take): a module fires its blur and focusout
  // on the document's task queue.
  const queueRemovalBlur = () => {
    const removed = core.handle("input_focus_removed_take");
    if (removed !== 0n) deliverTask(EVENT_KIND_REMOVAL_BLUR, [Number(removed)]);
  };
  // The select events that an authoring operation's selection setters
  // queued (select_event_take): a module fires each at its control on the
  // document's task queue, as a frame event (INPUT_FRAME_EVENT_SELECT).
  // The range mutations that a module steps (FLAG_MUTATION_BEGIN), latest
  // last. A step that fails, the result and the release release the
  // mutation (range_mutation_release).
  const rangeMutations = [];
  const releaseRangeMutation = () => core.exports.range_mutation_release(rangeMutations.pop().mutation);
  const rangeMutationStep = (operation, parameters) => {
    const kept = rangeMutations.at(-1);
    if (kept === undefined) throw new Error(`page.call ${operation}: no range mutation is kept`);
    if (operation === "range_mutation_release") {
      releaseRangeMutation();
      return [1, null];
    }
    let status;
    try {
      status = core.selectionStatus(operation, kept.mutation,
        ...(operation === "range_mutation_resume" ? [kept.token] : []), ...parameters);
    } catch (error) {
      releaseRangeMutation();
      throw error;
    }
    // The step's input run, which the module drives, and its token.
    if (operation === "range_mutation_next") {
      if (status === 0) return [0, null];
      const view = core.output("range_mutation_next");
      kept.token = view.getBigUint64(RANGE_MUTATION_STEP_TOKEN, true);
      return [Number(view.getBigUint64(RANGE_MUTATION_STEP_RUN, true)), null];
    }
    // The extracted fragment, whose reference the module takes; 0 for the
    // other mutations.
    if (operation === "range_mutation_result") {
      releaseRangeMutation();
      return [kept.extract ? Number(status) : 0, null];
    }
    return [Number(status), null];
  };
  const queueSelectEvents = () => {
    const count = core.status("select_event_take");
    if (count === 0) return;
    const view = core.output("select_event_take");
    for (let index = 0; index < count; index++) {
      deliverTask(EVENT_KIND_FRAME_EVENT, [INPUT_FRAME_EVENT_SELECT, Number(view.getBigUint64(index * 8, true)), 0, 0, ""]);
    }
  };
  // Whether reactions wait for this module ($called-reactions): the
  // module drains its own; another owner's go to that owner afterwards.
  const reactionsForModule = () => page.drainTerminatedReactions() !== 0;
  // The render surface whose frame surface runs the document's animations:
  // the primary surface of its root.
  // The operations that read the animations: each takes the style change
  // since the last frame first, with the transitions that it starts
  // (DOMRenderSurface._applyStyleChange).
  const animationReads = new Set(["frame_animation_value", "frame_animation_pending", "frame_animation_play_state",
    "frame_animations_report"]);
  const animationSurface = (operation) => {
    for (const surface of document._liveRenderSurfaces ?? []) {
      if (!surface._shutdown && surface._root._renderSurface === surface) return surface;
    }
    throw new Error(`page.call ${operation}: the document has no render surface, whose frame surface runs its animations`);
  };
  // The options of Element.animate (a duration, or an object) as the
  // arguments of frame_script_animation_create, with the defaults of
  // KeyframeAnimationOptions: the duration and whether it is auto, the
  // delay, iterations, iteration start and end delay, then the direction,
  // fill, composite, easing, timeline, range start and range end texts
  // (empty for the default).
  // The timeline option that the module read of the options (the
  // conversion animation-timeline): -1 for none, 0 for null, else the
  // number of a timeline host resource.
  let optionTimeline = -1;
  // A scroll or view timeline object of the options, which the created
  // Animation takes (Element.animate's result).
  let optionTimelineObject = null;
  const optionTimelineText = () => {
    const number = optionTimeline;
    optionTimeline = -1;
    if (number === -1) return null;
    if (number === 0) return "none";
    const timeline = hostResources.value(number);
    if (!isDocumentTimeline(timeline)) optionTimelineObject = timeline;
    return "auto";
  };
  const animationOptions = (operation, value) => {
    const timelineText = optionTimelineText();
    const options = value !== null && typeof value === "object" ? value : { duration: value };
    const duration = options.duration;
    if (typeof duration === "string" && duration !== "auto") {
      throw new TypeError(`page.call ${operation}: the duration ${JSON.stringify(duration)} is neither a number nor "auto"`);
    }
    const auto = duration === undefined || duration === "auto";
    const number = (member, fallback) => options[member] === undefined ? fallback : Number(options[member]);
    const text = (member) => core.input(options[member] === undefined ? "" : String(options[member]));
    return [auto ? 0 : Number(duration), auto ? 1 : 0, number("delay", 0), number("iterations", 1),
      number("iterationStart", 0), number("endDelay", 0), ...text("direction"), ...text("fill"), ...text("composite"),
      ...text("easing"), ...(timelineText === null ? text("timeline") : core.input(timelineText)), ...text("rangeStart"),
      ...text("rangeEnd")];
  };
  const parameter = (operation, conversion, value) => {
    switch (CONVERSIONS[conversion]) {
      // A nullable node passes null and undefined as no node (0).
      case "nullable-node":
        if (value === null || value === undefined) return [0n];
        if (typeof value !== "number") throw new TypeError(`page.call ${operation}: the node ${value} is not a number`);
        return [BigInt(value)];
      case "node":
        if (typeof value !== "number") throw new TypeError(`page.call ${operation}: the node ${value} is not a number`);
        return [BigInt(value)];
      case "string":
        return core.input(String(value));
      case "nullable-string":
        return value === null || value === undefined ? [0, 0] : core.input(String(value));
      case "null-empty-string":
        return core.input(value === null || value === undefined ? "" : String(value));
      case "i32":
        return [value | 0];
      case "f64":
        return [Number(value)];
      // A nullable double: null and undefined as NaN.
      case "nullable-f64":
        return [value === null || value === undefined ? NaN : Number(value)];
      case "i64":
        return [BigInt(value)];
      // Element.animate's keyframes, encoded (encodeKeyframesArgument).
      case "animation-keyframes":
        return core.byteInput(encodeKeyframesArgument(value));
      case "animation-timeline":
        optionTimeline = Number(value);
        return [];
      case "animation-options":
        return animationOptions(operation, value);
      // The pseudoElement option: its core code (pseudoElementCode).
      case "animation-pseudo": {
        const pseudo = value !== null && typeof value === "object" ? value.pseudoElement : undefined;
        if (pseudo === null || pseudo === undefined) return [0];
        return [pseudoElementCode(core, pseudo)];
      }
      case "font-catalog":
        return [BigInt((document._sandomFontRegistry ?? defaultFontRegistry).fontCatalogHandle)];
      case "boolean":
        return [value ? 1 : 0];
      case "optional-boolean":
        return [value === undefined ? TOKEN_FORCE_OMITTED : value ? 1 : 0];
      case "presence":
        return [value === null || value === undefined ? 0 : 1];
      case "node-list": {
        // u64 handles of the node numbers, their byte length and 1; or 0, 0,
        // 0 for null.
        if (value === null || value === undefined) return [0, 0, 0];
        const bytes = new Uint8Array(value.length * 8);
        const view = new DataView(bytes.buffer);
        value.forEach((node, index) => view.setBigUint64(index * 8, BigInt(node), true));
        return [...core.byteInput(bytes), 1];
      }
      case "truth":
        return [value ? 1 : 0];
      case "uint32":
        return [Number(value) >>> 0];
      case "node-filter-what-to-show":
        return [value === undefined ? -1 : Number(value) | 0];
      case "defined":
        return [value === undefined ? 0 : 1];
      // The module passes the node, or 0 for another value.
      case "optional-node":
        return [BigInt(value)];
      case "optional-index":
        return value === null || value === undefined || typeof value === "object" ? [0, 0] : [1, Number(value) | 0];
      // The module passes whether the call passed the argument, 1 or 0.
      case "present":
        return [value ? 1 : 0];
      case "optional-string":
        return value === undefined ? [0, 0] : core.input(String(value));
      // The host's clocks (an argument { host }): the module passes no value.
      case "local-now":
        return [localNow(document)];
      case "activation-clock":
        return [activationClock(document)];
      // The module read the value (EFFECT_SWARM_DATE_VALUE): a time value
      // for a Date, null for null or undefined, false for another value.
      case "date":
        return typeof value === "number" ? [value, 1] : value === false ? [NaN, 2] : [NaN, 0];
      // A Range or Selection record, or an Animation's: the page's number
      // for it.
      case "record":
        return [page.hostResources.record(value)];
      // The page's animation host values (an argument { host }): the frame
      // surface of the document's render surface, its timeline's current
      // time, and whether the engine's rows fill its buffer.
      case "animation-surface":
        return [animationSurface(operation)._frameOwner];
      case "animation-clock":
        return [animationSurface(operation).currentTime];
      case "animation-rows-owned":
        return [animationSurface(operation)._frameTransitions._rowsOwned()];
      // A timeline: the module passes the page's number of its host
      // resource, 0 for null (frame_animation_set_timeline, which the page
      // runs on the JavaScript DOM's Animation).
      case "timeline":
        return [Number(value)];
      case "sheet-list": {
        // The u32 identifiers of the sheet numbers, and their count.
        if (!Array.isArray(value)) throw new TypeError(`page.call ${operation}: the sheets ${value} are not an array`);
        const bytes = new Uint8Array(value.length * 4);
        const view = new DataView(bytes.buffer);
        value.forEach((sheet, index) => view.setUint32(index * 4, sheet, true));
        return [core.byteInput(bytes)[0], value.length];
      }
      case "tokens": {
        // Each value as a string followed by byte FF, and their count; a
        // null or undefined dictionary member has none.
        if (value === null || value === undefined) return [0, 0, 0];
        if (!Array.isArray(value)) throw new TypeError(`page.call ${operation}: the tokens ${value} are not an array`);
        const encoder = new TextEncoder();
        const parts = value.map((token) => encoder.encode(String(token)));
        const bytes = new Uint8Array(parts.reduce((total, part) => total + part.length + 1, 0));
        let at = 0;
        for (const part of parts) {
          bytes.set(part, at);
          bytes[at + part.length] = 0xff;
          at += part.length + 1;
        }
        return [...core.byteInput(bytes), parts.length];
      }
      default:
        throw new TypeError(`page.call ${operation}: unknown conversion ${conversion}`);
    }
  };
  const hostResources = page.hostResources;
  return {
    document: () => Number(document._coreHandle),
    // The document's registry of the modules' custom element definitions.
    customRegistry: () => customRegistry,
    // The module's owner of its listeners and definitions: a new one for
    // 0 (a new drone), else the one that its restored drone kept. The
    // module is live: the page hands it its listeners' invocations and
    // its definitions' reactions, and its runs serve the page.
    ownerAttach(kept) {
      owner = page.attach(Number(kept), deliver);
      return owner;
    },
    // The drone terminated: the page skips its listeners and serves the
    // reactions of its definitions (drainTerminatedReactions); after the
    // last live module the host dispatches the document's runs, until a
    // module attaches again.
    customOwnerTerminated() {
      page.terminate(owner, deliver);
    },
    // Whether this module still serves its owner: a terminating module
    // whose restored drone's module attached the owner meanwhile releases
    // nothing (releases.watpart $release-terminate).
    ownerLive() {
      return page.serves(owner, deliver);
    },
    // The page's identity (page.identity).
    pageIdentity() {
      return page.identity;
    },
    // Hands the pending invocation of `dispatch` to `listenerOwner`'s
    // module: answers once that module resumed the dispatch, or null at
    // once for an owner whose drone terminated. A failure of that module's
    // delivery rejects with the error that names its drone and the event:
    // this module's dispatch ends with it.
    listenerDeliver(listenerOwner, dispatch, token, eventState) {
      return page.deliverListener(listenerOwner, dispatch, token, eventState);
    },
    // The module resumed the dispatch of an invocation that the page
    // delivered to it: its dispatcher goes on.
    listenerDone(dispatch) {
      page.listenerDone(dispatch);
      return null;
    },
    // Whether the page holds host resource `number` (a restore checks it);
    // throws for one that it does not hold.
    hostHolds(resource, number) {
      if (OBSERVER_RESOURCES.has(resource)) {
        if (!page.moduleObservers.has(number)) throw new Error(`page.hostHolds: no observer has the number ${number}`);
        return true;
      }
      return hostResources.holds(resource, number);
    },
    // `new ScrollTimeline(options)` (kind 0) or `new ViewTimeline(options)`
    // (1) of a module: its source or subject node `node` (-1 without one:
    // a scroll timeline's source is then the document's scrolling element;
    // 0 for null) and the options' axis and inset. Answers the timeline's
    // number.
    timelineCreate(kind, node, options) {
      const members = options !== null && typeof options === "object" ? options : {};
      const element = node === -1 ? undefined : node === 0 ? null : core.wrapperFor(BigInt(node));
      if (element !== undefined && element !== null && element.nodeType !== 1) {
        throw new TypeError(`page.timelineCreate: the node ${node} is not an element`);
      }
      const timeline = kind === 1
        ? new ViewTimeline({ subject: element ?? null, axis: members.axis, inset: members.inset })
        : new ScrollTimeline({ source: element === undefined ? document.scrollingElement : element, axis: members.axis });
      return hostResources.number(timeline);
    },
    // An observer of the module of `owner` (createModuleObserver).
    observerCreate(owner, kind, root, options) {
      return page.createModuleObserver(owner, kind, root, options);
    },
    // The module reports its table sizes after the releases that follow a
    // compaction: node entries, event entries in use, kept listener
    // closures, custom element receivers, FrozenArray entries, held
    // targets and queued releases (pageOwnerTables).
    moduleTables(nodes, events, listenerClosures, receivers, frozenArrays, heldTargets, releases) {
      page.moduleTables.set(owner, { nodes, events, listenerClosures, receivers, frozenArrays, heldTargets, releases });
      return null;
    },
    // An exception that no code of the drone caught: the document reports
    // it (an error event at the window, else a diagnostic).
    reportException(errorName, message) {
      const error = new Error(String(message));
      error.name = String(errorName);
      documentScripts(document).reportException(error, document.URL);
    },
    // A member of a host resource or of a node (host-resources.watpart):
    // [0, value], [1, [resource, number]], [2, [resource, [number...]]] or
    // [3, null] for no such member.
    hostMember(resource, number, memberKind, descriptors, name, ...memberArguments) {
      // canvas.toBlob(token, type, quality) of a drone (canvas.watpart):
      // the call answers at once, and the Blob goes to the module later,
      // in a task of its own, with the token of the drone's callback.
      if (resource === 0 && String(name) === "toBlob") {
        const [token, ...rest] = memberArguments;
        page.canvasToBlob(core.wrapperFor(BigInt(number)), token, rest);
        return [4, null];
      }
      return hostResources.member(resource, number, memberKind, descriptors, String(name), memberArguments);
    },
    // A member that reads or scrolls the document's layout (a native
    // { layout } of the member table): the node's member as the JavaScript
    // DOM reads, writes or calls it. The
    // DOM lays the document out synchronously: over the render surface's
    // layout when the page presents frames, and on its own when no
    // surface presents it (a headless page). An argument whose entry of
    // argumentNodes is a node (above 0) is that node of the page; the
    // drone's value of it is never one. Answers as hostMember.
    layout(node, memberKind, argumentNodes, name, ...memberArguments) {
      const target = core.wrapperFor(BigInt(node));
      if (target === null) throw new TypeError(`page.layout: the node ${node} is not a node of this page`);
      const member = String(name);
      const values = memberArguments.map((value, index) =>
        argumentNodes[index] > 0 ? core.wrapperFor(BigInt(argumentNodes[index])) : value);
      if (memberKind === MEMBER_GET) return layoutAnswer(member, target[member], hostResources.answer);
      if (memberKind === MEMBER_SET) {
        target[member] = values[0];
        return [4, null];
      }
      if (memberKind === MEMBER_CALL) return layoutAnswer(member, target[member](...values), hostResources.answer);
      throw new TypeError(`page.layout: member kind ${memberKind} is neither a read (0), a write (1) nor a call (2)`);
    },
    // The host object of a file, a blob or a stream, which the module's
    // handle keeps as its value for a fetch body.
    hostObject(resource, number) {
      return hostResources.object(resource, number);
    },
    // The module dropped its handle of a host resource.
    hostRelease(resource, number) {
      if (OBSERVER_RESOURCES.has(resource)) page.releaseModuleObserver(number);
      else hostResources.release(resource, number);
    },
    // The next reaction of this module's definitions in host context
    // `context` (hostReactionRecord); another owner's wait for that owner,
    // who gets them once the host operation ends (call).
    customReactionNext(context, registry) {
      return hostReactionRecord(core, context, registry, owner);
    },
    // A promise that settles once the module defines `name`
    // (customElements.whenDefined), and the define that settles it.
    customWhenDefined(name) {
      const key = String(name);
      let waiter = page.definitionWaiters.get(key);
      if (waiter === undefined) {
        waiter = Promise.withResolvers();
        page.definitionWaiters.set(key, waiter);
      }
      return waiter.promise;
    },
    customDefined(name) {
      const key = String(name);
      page.definitionWaiters.get(key)?.resolve(null);
      page.definitionWaiters.delete(key);
      return null;
    },
    // The activation clock of an input run (input_run_activation_begin).
    activationClock: () => activationClock(document),
    // The next notification of run `run` as [kind, code, flags, aux,
    // target, related, a, source, token], or null at its end. A step that
    // changed a select's selection updated its selectedcontent; its records
    // reach the facade first (executeInputRun).
    inputNext(run) {
      core.deliverSelectedContent();
      if (!core.status("input_run_next", BigInt(run))) {
        pendingNotifications.delete(run);
        return null;
      }
      const notification = readNotification(core);
      pendingNotifications.set(run, notification);
      return [notification.kind, notification.code, notification.flags, notification.aux, Number(notification.target),
        Number(notification.related), notification.a, notification.source, Number(notification.token)];
    },
    // Performs the notification of run `run` that is not an activation
    // event: a run of the host's input through its host, else through the
    // page's; answers its INPUT_OUTCOME.
    inputNotify(run) {
      const notification = pendingNotifications.get(run);
      if (notification === undefined) throw new Error(`page.inputNotify: run ${run} has no notification`);
      pendingNotifications.delete(run);
      const host = runHosts.get(run);
      return executeNotification(core, notification,
        host === undefined ? notificationHost : { ...host, topLayerTask: notificationHost.topLayerTask });
    },
    // Releases run `run` after its last notification. A run of the host's
    // input finishes its host's steps, and the next run starts.
    inputEnd(run) {
      core.deliverSelectedContent();
      pendingNotifications.delete(run);
      core.exports.input_run_release(BigInt(run));
      page.queueCustomReactions();
      page.runEnded(run);
      return null;
    },
    // Claims top layer task `token`: null when a later change replaced it,
    // else [kind, element, source, oldState, newState].
    taskClaim(token) {
      const claim = claimTopLayerTask(core, BigInt(token));
      return claim && [claim.kind, Number(claim.element), Number(claim.source), claim.oldState, claim.newState];
    },
    // One authoring batch operation with its operands in the opcode's
    // order, as a script change of the document.
    batch(opcode, conversions, ...values) {
      if (conversions.length !== values.length) {
        throw new TypeError(`page.batch ${opcode}: ${conversions.length} conversions for ${values.length} values`);
      }
      const encoder = new BatchEncoder();
      const node = (value) => {
        if (typeof value !== "number") throw new TypeError(`page.batch ${opcode}: the node ${value} is not a number`);
        return encoder.existing(BigInt(value));
      };
      const operands = [];
      for (let index = 0; index < values.length; index++) {
        const conversion = conversions[index];
        if (conversion === BATCH_NODE) {
          operands.push(node(values[index]));
        } else if (conversion === BATCH_WORD) {
          operands.push(values[index] >>> 0);
        } else if (conversion === BATCH_STRING) {
          operands.push(String(values[index]));
        } else if (conversion === BATCH_NULL_EMPTY_STRING) {
          operands.push(values[index] === null || values[index] === undefined ? "" : String(values[index]));
        } else if (conversion === BATCH_ITEMS) {
          const count = values[index];
          operands.push(Array.from({ length: count }, (_, item) => {
            const at = index + 1 + item;
            if (conversions[at] === BATCH_ITEM_NODE) return { node: node(values[at]) };
            if (conversions[at] === BATCH_ITEM_STRING) return String(values[at]);
            throw new TypeError(`page.batch ${opcode}: item conversion ${conversions[at]} is not a node or a string`);
          }));
          index += count;
        } else {
          throw new TypeError(`page.batch ${opcode}: unknown conversion ${conversion}`);
        }
      }
      encoder.operation(opcode, ...operands);
      runDocumentBatch(document, encoder);
      queueRemovalBlur();
      // [0, null, reactions waiting] ($called-reactions in the module).
      return [0, null, reactionsForModule()];
    },
    // An Animation's ready (kind 0) or finished (kind 1): answers the
    // Animation once the promise resolves, and rejects as it rejects (an
    // AbortError of a cancel).
    animationPromise(number, kind) {
      const animation = hostResources.animation(number);
      const promise = kind === 0 ? animation.ready : animation.finished;
      return promise.then(() => hostResources.answer(animation));
    },
    call(operation, flags, conversions, ...values) {
      if (conversions.length !== values.length) {
        throw new TypeError(`page.call ${operation}: ${conversions.length} conversions for ${values.length} values`);
      }
      const call = () => {
        const parameters = conversions.flatMap((conversion, index) => parameter(operation, conversion, values[index]));
        if (flags & FLAG_MUTATION) return rangeMutationStep(operation, parameters);
        if (flags & FLAG_RESULT_RECORDS) {
          const records = core.status(operation, ...parameters);
          try {
            const numbers = checkpointRecords(core, records, document._coreHandle).map((record) => hostResources.number(record));
            return [numbers.length, numbers];
          } finally {
            core.status("observer_checkpoint_abort", records, document._coreHandle, 0n);
          }
        }
        if (animationReads.has(operation)) animationSurface(operation)._applyStyleChange();
        // The timeline of an Animation and of the document: the JavaScript
        // DOM's objects answer and take them (Web Animations 1, 4.4 and
        // 6.3), as host resources.
        if (operation === "frame_animation_timeline" || operation === "frame_animation_set_timeline") {
          const [animation] = animationSurface(operation)._frameTransitions.objectsOfRecords([parameters[1]]);
          if (operation === "frame_animation_timeline") return hostResources.answer(animation.timeline);
          animation.timeline = parameters[2] === 0 ? null : hostResources.value(parameters[2]);
          return [0, null];
        }
        if (operation === "frame_document_timeline") return hostResources.answer(document.timeline);
        const status = core.status(operation, ...parameters) ?? 0;
        // A control operation of an animation: the record's actions settle
        // the JavaScript DOM's Animation, its promises and events, as its
        // own operations do (Animation._applyActions); the core ran the
        // track operations.
        if (operation === "frame_animation_control") {
          const frames = animationSurface(operation)._frameTransitions;
          const [animation] = frames.objectsOfRecords([parameters[1]]);
          animation._applyActions(status, animation._hasEntry ? () => frames.settleControl(animation, status) : null);
          return [0, null];
        }
        // A mutation to step: the page keeps it, latest last, as the core
        // nests them.
        if (flags & FLAG_MUTATION_BEGIN) {
          if (status === 0n) return [0, null];
          rangeMutations.push({ mutation: status, token: 0n, extract: parameters[1] === RANGE_MUTATION_EXTRACT });
          return [1, null];
        }
        if (flags & FLAG_RESULT_ANIMATION) {
          const frames = animationSurface(operation)._frameTransitions;
          frames.deliver(false);
          const [animation] = frames.objectsOfRecords([BigInt(status)]);
          if (optionTimelineObject !== null) {
            const timeline = optionTimelineObject;
            optionTimelineObject = null;
            animation.timeline = timeline;
          }
          return [hostResources.number(animation), null];
        }
        if (flags & FLAG_RESULT_EFFECT) {
          const [animation] = animationSurface(operation)._frameTransitions.objectsOfRecords([BigInt(status)]);
          return [hostResources.number(animation.effect), null];
        }
        if (flags & FLAG_RESULT_ANIMATIONS) {
          const bytes = core.outputBytes(operation);
          const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
          const records = Array.from({ length: Number(status) }, (_, index) => view.getBigUint64(index * 8, true));
          const animations = animationSurface(operation)._frameTransitions.objectsOfRecords(records);
          return [animations.length, animations.map((animation) => hostResources.number(animation))];
        }
        if (flags & (FLAG_RESULT_EFFECT_TIMING | FLAG_RESULT_COMPUTED_TIMING)) {
          return [Number(status), readEffectTiming(core.output(operation), (flags & FLAG_RESULT_COMPUTED_TIMING) !== 0)];
        }
        if (flags & FLAG_RESULT_KEYFRAMES) return [Number(status), readEffectKeyframes(core.output(operation))];
        if (flags & (FLAG_RESULT_RANGE | FLAG_RESULT_SELECTION | FLAG_RESULT_TREE_WALKER)) {
          const resource = flags & FLAG_RESULT_RANGE ? RESOURCE_RANGE
            : flags & FLAG_RESULT_SELECTION ? RESOURCE_SELECTION : RESOURCE_TREE_WALKER;
          return [BigInt(status) === 0n ? 0 : page.hostResources.recordNumber(resource, BigInt(status)), null];
        }
        const result = Number(status);
        if (flags & FLAG_RESULT_HANDLES) {
          return [result, Array.from({ length: result },
            (_, index) => Number(core.handle("selector_result_handle", index)))];
        }
        // An operation with the standard output writes it only when its
        // result is not 0 (DomCore.string), and a negative count of handles
        // (nodes-or-null's null) writes none.
        if (result < 0 && (flags & FLAG_OUTPUT_HANDLES)) return [result, []];
        if (result === 0) return [result, flags & (FLAG_OUTPUT_HANDLES | FLAG_OUTPUT_IDENTIFIERS | FLAG_OUTPUT_NUMBERS) ? [] : null];
        // The output's u64 handles: their count is its length over 8 (the
        // result counts them, or is 1 for a list, nodes-or-null).
        if (flags & FLAG_OUTPUT_HANDLES) {
          const bytes = core.outputBytes(operation);
          const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
          return [result, Array.from({ length: bytes.byteLength / 8 }, (_, index) => Number(view.getBigUint64(index * 8, true)))];
        }
        // The output's u32 identifiers (style sheets').
        if (flags & FLAG_OUTPUT_IDENTIFIERS) {
          const bytes = core.outputBytes(operation);
          const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
          return [result, Array.from({ length: bytes.byteLength / 4 }, (_, index) => view.getUint32(index * 4, true))];
        }
        if (flags & FLAG_OUTPUT_NUMBERS) {
          const bytes = core.outputBytes(operation);
          const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
          return [result, Array.from({ length: bytes.byteLength / 8 }, (_, index) => view.getFloat64(index * 8, true))];
        }
        return [result, flags & FLAG_OUTPUT ? core.outputString(operation) : null];
      };
      // The end of a module's host operation: the reactions that it left to
      // other owners go to them.
      if (operation === "custom_reactions_end") {
        const answer = call();
        page.queueCustomReactions();
        return answer;
      }
      if (!(flags & FLAG_AUTHORING)) return call();
      return withCustomElementReactions(() => {
        const answer = call();
        document._deliverCoreTreeRecords();
        queueRemovalBlur();
        queueSelectEvents();
        // A change of the document's Selection (selection_change_take):
        // the document queues one selectionchange event for the changes
        // before it runs.
        document.getSelection()._takeChange();
        // [result, output, reactions waiting].
        return [...answer, reactionsForModule()];
      }, core);
    },
  };
}
