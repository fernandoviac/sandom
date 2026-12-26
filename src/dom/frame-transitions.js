// The binding of a render surface to the CSS transitions and CSS
// animations of its frame surface (core/dom/frame-transitions.watpart and
// core/dom/frame-css-animations.watpart). The core plans, declares, times
// and ends them and writes their events as notification records; this
// binding delivers the records as DOM events and keeps the page's
// CSSTransition and CSSAnimation objects, each a view of a core record.
import { layoutConstant } from "../wasm/layout-table.js";
import { animationEventName, animationPropertyName } from "../dom-wasm/animation.js";
import { CSSAnimation, CSSTransition, createDOMAnimation } from "./animation.js";
import { createEvent, dispatchEvent } from "./events.js";
import { PSEUDO_ELEMENT_NAMES, pseudoElementTarget } from "./pseudo-element-target.js";
import { recordUnanimatedProperty } from "./style.js";
import { defaultFontRegistry } from "../font-registry.js";
import { withScrollGeometry } from "./scroll-core.js";

// The timelines of frame_animation_timeline.
const FRAME_TIMELINE_NONE = layoutConstant("FRAME_TIMELINE_NONE");
const FRAME_TIMELINE_PROGRESS = layoutConstant("FRAME_TIMELINE_PROGRESS");
const constant = (name) => layoutConstant(name);
const NOTE = Object.freeze(Object.fromEntries(["SIZE", "TYPE", "PSEUDO", "ELEMENT", "ANIMATION", "ELAPSED", "PROPERTY",
  "ACTIONS", "SLOT", "BATCH", "NAME", "NAME_LENGTH", "TRANSITION_RUN", "TRANSITION_START", "TRANSITION_END",
  "TRANSITION_CANCEL", "UNANIMATED", "HOST_ACTIONS", "ENGINE_EVENT", "TRANSITION_LEFT", "ANIMATION_START", "ANIMATION_END",
  "ANIMATION_CANCEL", "ANIMATION_ITERATION", "ANIMATION_LEFT", "ANIMATION_UNANIMATED", "ANIMATION_REMOVE"]
  .map((name) => [name, constant(`FRAME_NOTE_${name}`)])));
const ROW_SIZE = constant("FRAME_TRANSITION_ROW_SIZE");
const CSS_ROW_SIZE = constant("FRAME_CSS_ROW_SIZE");
const CSS_KEYFRAME_ROW_SIZE = constant("FRAME_CSS_KEYFRAME_ROW_SIZE");
const CONTENT_ROW_SIZE = constant("FRAME_CONTENT_ROW_SIZE");
const CONTENT_KEYFRAME_ROW_SIZE = constant("FRAME_CONTENT_KEYFRAME_ROW_SIZE");
const ACTION_FRAME = constant("ANIMATION_ACTION_FRAME");
const ACTION = Object.freeze(Object.fromEntries(["CANCEL_THROUGH_ENGINE", "CANCEL_SILENTLY"]
  .map((name) => [name, constant(`ANIMATION_ACTION_${name}`)])));
// The actions that the core runs on an entry's tracks
// (frame_animation_control).
const TRACK_ACTIONS = constant("FRAME_ANIMATION_TRACK_ACTIONS");
const textDecoder = new TextDecoder();
const PENDING = constant("FRAME_TRANSITION_PENDING");
const TRACK = Object.freeze(Object.fromEntries(["CANCEL", "CANCEL_SILENTLY", "PAUSE", "RESUME", "SEEK", "DECLARE"]
  .map((name) => [name, constant(`FRAME_TRACK_${name}`)])));
export const FRAME_TRANSITIONS_FRAME = constant("FRAME_TRANSITIONS_FRAME");
export const FRAME_TRANSITIONS_READ = constant("FRAME_TRANSITIONS_READ");
const TRANSITION_EVENTS = new Map([
  [NOTE.TRANSITION_START, "transitionstart"],
  [NOTE.TRANSITION_END, "transitionend"],
  [NOTE.TRANSITION_CANCEL, "transitioncancel"],
]);
const ANIMATION_EVENTS = new Map([
  [NOTE.ANIMATION_START, "animationstart"],
  [NOTE.ANIMATION_END, "animationend"],
  [NOTE.ANIMATION_CANCEL, "animationcancel"],
  [NOTE.ANIMATION_ITERATION, "animationiteration"],
]);

// A reader of standard output `view` in order: u32, f64 and texts (u32
// length, then the bytes).
function outputReader(view) {
  let at = 0;
  return {
    u32() {
      const value = view.getUint32(at, true);
      at += 4;
      return value;
    },
    f64() {
      const value = view.getFloat64(at, true);
      at += 8;
      return value;
    },
    text() {
      const length = view.getUint32(at, true);
      const value = view.memoryText(textDecoder, view.pointer + at + 4, length);
      at += 4 + length;
      return value;
    },
  };
}

// The EffectTiming of the output of frame_animation_timing in `view`, or
// with `computed` the ComputedEffectTiming of the output of
// frame_animation_computed_timing.
export function readEffectTiming(view, computed) {
  const reader = outputReader(view);
  const delay = reader.f64(), endDelay = reader.f64(), iterationStart = reader.f64(), iterations = reader.f64();
  const duration = reader.f64();
  const direction = reader.text(), easing = reader.text(), fill = reader.text();
  const timing = {
    delay, direction, duration: Number.isNaN(duration) ? "auto" : duration, easing, endDelay, fill, iterationStart, iterations,
  };
  if (!computed) return timing;
  const nullable = () => {
    const value = reader.f64();
    return Number.isNaN(value) ? null : value;
  };
  const localTime = nullable(), activeDuration = nullable(), endTime = nullable(), currentIteration = nullable();
  const progress = nullable();
  return { ...timing, activeDuration, currentIteration, endTime, localTime, progress };
}

// The keyframe objects of the output of frame_animation_keyframes in
// `view`.
export function readEffectKeyframes(view) {
  const reader = outputReader(view);
  return Array.from({ length: reader.u32() }, () => {
    const offset = reader.f64();
    const computedOffset = reader.f64();
    const keyframe = { offset: Number.isNaN(offset) ? null : offset, easing: reader.text(), composite: reader.text() };
    const count = reader.u32();
    for (let index = 0; index < count; index++) {
      const name = reader.text();
      keyframe[name] = reader.text();
    }
    keyframe.computedOffset = computedOffset;
    return keyframe;
  });
}

export class FrameTransitions {
  constructor(surface) {
    this._surface = surface;
    // The CSSTransition or CSSAnimation of each live transition or CSS
    // animation that the page has seen, by animation record; the record
    // stays for the object after it leaves (frame_transition_view,
    // frame_css_animation_view).
    this._views = new Map();
    // The objects of the transitions and animations that left, held
    // weakly: the core keeps an ended transition while its object lives,
    // and the object can play it again, which makes it live
    // (frame_transitions_list).
    this._endedViews = new Map();
    this._endedViewsFinalizer = new FinalizationRegistry((animation) => {
      if (this._endedViews.get(animation)?.deref() === undefined) this._endedViews.delete(animation);
    });
    // The receiver of the engine events of script animations, which the
    // frame surface settles with its own (DOMRenderSurface sets it).
    this.onEngineEvent = null;
    // The count of the live CSS animations at the last update, of those
    // that need a later frame at the last frame, of those that run on a
    // scroll or view timeline, and of the ::before and ::after content
    // animations (frame-css-content-animations.watpart).
    this.liveAnimations = 0;
    this.animationFrames = 0;
    this.scrollDrivenAnimations = 0;
    this.contentAnimations = 0;
  }
  get _core() { return this._surface._frameCore; }
  get _handle() { return this._surface._frameOwner; }
  get owner() { return this._core.status("frame_animation_owner", this._handle); }
  get tracks() { return this._core.handle("frame_animation_tracks", this._handle); }
  _rowsOwned() { return this._surface._persistentRenderer?.ownsAnimationRows ? 1 : 0; }

  // The transitions a style change starts: at a frame (FRAME_TRANSITIONS_FRAME)
  // the core declares them; at a read (FRAME_TRANSITIONS_READ) they wait
  // pending. Returns their count.
  update(kind, publication, time, changeTime) {
    const count = this._core.status("frame_transitions_update", this._handle, publication, kind, time, changeTime,
      kind === FRAME_TRANSITIONS_FRAME ? 1 : this._rowsOwned());
    this.deliver(false);
    return count;
  }
  // Whether a read's update can start or keep anything
  // (frame_transitions_read_needed): a row changed since the last update
  // that declares transitions or that the last frame did not render.
  readNeeded() {
    return this._core.status("frame_transitions_read_needed", this._handle, this._surface._root._coreHandle) === 1;
  }
  // The CSS animations of the style change since the last update: a frame
  // starts the new ones and declares their tracks over the rows of
  // `publication` (at its start, without a publication yet, it starts
  // them only); a read leaves the new ones pending.
  updateAnimations(kind, publication, time) {
    const surface = this._surface;
    this.liveAnimations = this._core.status("frame_css_animations_update", this._handle, surface._root._coreHandle,
      BigInt((surface._root.ownerDocument?._sandomFontRegistry ?? defaultFontRegistry).fontCatalogHandle), publication,
      kind, time, kind === FRAME_TRANSITIONS_FRAME && publication !== 0 ? 1 : this._rowsOwned());
    this._readCounts("frame_css_animations_update");
    if (this.liveAnimations > 0) this.animationFrames = Math.max(this.animationFrames, 1);
    this.deliver(false);
    return this.liveAnimations;
  }
  // The counts that `operation` wrote as its output: the live CSS
  // animations that run on a scroll or view timeline, and the content
  // animations.
  _readCounts(operation) {
    const counts = this._core.output(operation);
    this.scrollDrivenAnimations = counts.getUint32(0, true);
    this.contentAnimations = counts.getUint32(4, true);
  }
  // The content animations of the frame at `time`: a running one that a
  // read between frames started, or played on, begins at the frame
  // (frame_css_animations_content_start).
  contentAnimationsFrameStart(time) {
    if (this.contentAnimations > 0) this._core.status("frame_css_animations_content_start", this._handle, time);
  }
  // The content of the animated ::before and ::after at `time`, which the
  // scene builds of the document up to its next publication take
  // (frame_css_animations_content).
  writeAnimatedContent(time) {
    if (this.contentAnimations > 0) this._core.status("frame_css_animations_content", this._handle, time);
  }
  // The count of the content animations that owe frames at `time`.
  contentAnimationsActive(time) {
    return this.contentAnimations === 0 ? 0 : this._core.status("frame_css_animations_content_active", this._handle, time);
  }
  // The content animations as inspection rows, in the surface's order:
  // element, pseudo-element, play state, start time, timing, name,
  // direction, fill and keyframes (offset, easing text, and content, null
  // for a keyframe without content).
  contentAnimationRows() {
    if (this.contentAnimations === 0) return [];
    const core = this._core;
    const count = core.status("frame_css_animations_content_list", this._handle);
    const view = count === 0 ? null : core.output("frame_css_animations_content_list");
    const rows = Array.from({ length: count }, (_, index) => {
      const at = index * CONTENT_ROW_SIZE;
      const text = (field) =>
        view.memoryText(textDecoder, view.getUint32(at + 52 + field * 8, true), view.getUint32(at + 56 + field * 8, true));
      const startTime = view.getFloat64(at + 16, true);
      return {
        element: core.wrapperFor(view.getBigUint64(at, true)),
        pseudoElement: PSEUDO_ELEMENT_NAMES[view.getUint32(at + 8, true)],
        paused: view.getUint32(at + 12, true) !== 0,
        startTime: Number.isNaN(startTime) ? null : startTime,
        duration: view.getFloat64(at + 24, true),
        delay: view.getFloat64(at + 32, true),
        iterations: view.getFloat64(at + 40, true),
        name: text(0),
        direction: text(1),
        fill: text(2),
      };
    });
    return rows.map((row, index) => {
      const keyframeCount = core.status("frame_css_animations_content_keyframes", this._handle, index);
      const keyframes = keyframeCount === 0 ? null : core.output("frame_css_animations_content_keyframes");
      row.keyframes = Array.from({ length: keyframeCount }, (_, keyframe) => {
        const at = keyframe * CONTENT_KEYFRAME_ROW_SIZE;
        const text = (offset) =>
          keyframes.memoryText(textDecoder, keyframes.getUint32(at + offset, true), keyframes.getUint32(at + offset + 4, true));
        return {
          offset: keyframes.getFloat64(at, true),
          easing: text(20),
          content: keyframes.getUint32(at + 8, true) === 0 ? null : text(12),
        };
      });
      return row;
    });
  }
  // The frame's scroll timelines: each CSS animation on a scroll or view
  // timeline takes its progress in the geometry of the frame's `boxes`
  // (frame_css_animations_scroll). Returns the elements whose animations
  // took a new time.
  sampleScrollTimelines(serialized, boxes) {
    if (this.scrollDrivenAnimations === 0) return [];
    const surface = this._surface;
    const core = this._core;
    const handles = withScrollGeometry(surface._root, surface.viewport, boxes, serialized, (geometryCore, snapshot) => {
      if (geometryCore !== core) {
        throw new Error("The frame geometry is not in the core of the frame surface's document: build the geometry " +
          "of the surface's root in its document's core");
      }
      const count = core.status("frame_css_animations_scroll", this._handle, snapshot, surface._root._coreHandle,
        surface.currentTime, this._rowsOwned());
      const view = count === 0 ? null : core.output("frame_css_animations_scroll");
      return Array.from({ length: count }, (_, index) => view.getBigUint64(index * 8, true));
    });
    const elements = handles.map((handle) => core.wrapperFor(handle));
    this.deliver(false);
    return elements;
  }
  // The pause that each CSS animation's animation-play-state requested
  // commits, and the finished state of each follows the frame's time.
  animationsFinished(time) {
    if (this.liveAnimations === 0) return;
    this._core.status("frame_css_animations_finished", this._handle, time, this._rowsOwned());
    this.deliver(false);
  }
  // The frame after the tick: the animationiteration records of its time.
  // Returns the count of the CSS animations that need a later frame.
  animationsFrame(time) {
    if (this.liveAnimations === 0) return this.animationFrames = 0;
    this.animationFrames = this._core.status("frame_css_animations_frame", this._handle, time);
    this.deliver(false);
    return this.animationFrames;
  }
  // Cancels the CSS animations of `element` (all of them for null).
  cancelAnimations(element, time) {
    this._core.status("frame_css_animations_cancel_element", this._handle, element?._coreHandle ?? 0n, time, this._rowsOwned());
    this._readCounts("frame_css_animations_cancel_element");
    this.deliver(false);
  }
  layout(publication) { this._core.status("frame_transitions_layout", this._handle, publication); }
  finished(time) {
    this._core.status("frame_transitions_finished", this._handle, time);
    this.deliver(false);
  }
  // The count of running transitions whose frames are owed, or with `all`
  // of every pending and running one.
  active(time, all = false) { return this._core.status("frame_transitions_active", this._handle, time, all ? 1 : 0); }
  dependency() { return this._core.status("frame_transitions_dependency", this._handle) !== 0; }
  // Cancels the transitions of `element` (all of them for null).
  cancelElement(element, time) {
    this._core.status("frame_transitions_cancel_element", this._handle, element?._coreHandle ?? 0n, time, this._rowsOwned());
    this.deliver(false);
  }
  // The count of the pending transitions of elements that the last frame
  // did not render.
  unrendered() { return this._core.status("frame_transitions_unrendered", this._handle); }
  // The rows of publication `publication` (a synchronous layout's) over
  // which those transitions took their provisional tracks.
  // The count of the CSS animations of elements that the last frame did
  // not render.
  animationsUnrendered() {
    return this.liveAnimations === 0 ? 0 : this._core.status("frame_css_animations_unrendered", this._handle);
  }
  declareUnrendered(publication, time) {
    return [...this._declareUnrendered("frame_transitions_unrendered_declare", publication, time),
      ...(this.liveAnimations === 0 ? [] : this._declareUnrendered("frame_css_animations_unrendered_declare", publication, time))];
  }
  _declareUnrendered(exportName, publication, time) {
    const count = this._core.status(exportName, this._handle, publication, time, this._rowsOwned());
    const view = count === 0 ? null : this._core.output(exportName);
    const rows = Array.from({ length: count }, (_, index) => view.getUint32(index * 4, true));
    this.deliver(false);
    return rows;
  }
  // The settlement of the owner's engine events (the animation
  // controller's), then their delivery.
  settle(sampled, deliver, rowsOwned) {
    this._core.status("frame_animation_settle", this._handle, sampled ? 1 : 0, deliver ? 1 : 0,
      this._surface.currentTime, rowsOwned ? 1 : 0);
    this.deliver(deliver);
  }
  // The live transitions as CSSTransition objects, in creation order.
  views() { return this._rows().map((row) => this._view(row)); }
  // The live CSS animations as CSSAnimation objects, each element's in the
  // order of its animation-name list.
  animationViews() {
    if (this.liveAnimations === 0) return [];
    return this._animationRows().map((row) => this._animationView(row));
  }
  // The rows of the live CSS animations (frame_css_animations_list).
  _animationRows() {
    const core = this._core;
    const count = core.status("frame_css_animations_list", this._handle);
    if (count === 0) return [];
    const view = core.output("frame_css_animations_list");
    return Array.from({ length: count }, (_, index) => ({
      animation: view.getBigUint64(index * CSS_ROW_SIZE, true),
      element: view.getBigUint64(index * CSS_ROW_SIZE + 8, true),
      listIndex: view.getInt32(index * CSS_ROW_SIZE + 16, true),
      script: view.getUint32(index * CSS_ROW_SIZE + 20, true) !== 0,
    }));
  }
  // The elements of the live transitions.
  elements() { return this._rows().map((row) => this._core.wrapperFor(row.element)); }
  _rows() {
    const core = this._core;
    const count = core.status("frame_transitions_list", this._handle);
    if (count === 0) return [];
    const view = core.output("frame_transitions_list");
    return Array.from({ length: count }, (_, index) => ({
      animation: view.getBigUint64(index * ROW_SIZE, true),
      element: view.getBigUint64(index * ROW_SIZE + 8, true),
      pseudo: view.getUint32(index * ROW_SIZE + 16, true),
      property: view.getUint32(index * ROW_SIZE + 20, true),
      state: view.getUint32(index * ROW_SIZE + 24, true),
      generation: view.getUint32(index * ROW_SIZE + 28, true),
    }));
  }
  _known(animation) {
    const known = this._views.get(animation);
    if (known !== undefined) return known;
    const ended = this._endedViews.get(animation)?.deref();
    if (ended === undefined) return undefined;
    this._endedViews.delete(animation);
    this._views.set(animation, ended);
    return ended;
  }
  _view(row) {
    const known = this._known(row.animation);
    if (known !== undefined) return known;
    const core = this._core;
    const element = core.wrapperFor(row.element);
    const propertyName = animationPropertyName(row.property);
    core.status("frame_transition_timing", this._handle, row.animation);
    const timing = core.output("frame_transition_timing");
    const easing = timing.memoryText(textDecoder, timing.getUint32(16, true), timing.getUint32(20, true));
    const record = {
      delay: timing.getFloat64(8, true),
      direction: "normal",
      duration: timing.getFloat64(0, true),
      easing,
      endDelay: 0,
      fill: "backwards",
      iterationStart: 0,
      iterations: 1,
    };
    core.status("frame_transition_view", this._handle, row.animation);
    const transition = new CSSTransition(this._surface, {
      animation: row.animation,
      target: row.pseudo === 0 ? element : pseudoElementTarget(element, PSEUDO_ELEMENT_NAMES[row.pseudo]),
      propertyName, generation: row.generation, pending: row.state === PENDING,
    }, record);
    this._views.set(row.animation, transition);
    this._endedViewsFinalizer.register(transition, row.animation);
    return transition;
  }
  // The name and the timing of the current definition of CSS animation
  // `animation` (frame_css_animation_view), or null for one that left the
  // surface's animations.
  animationDefinition(animation) {
    const core = this._core;
    if (core.status("frame_css_animation_view", this._handle, animation) === 0) return null;
    const view = core.output("frame_css_animation_view");
    const text = (index) => view.memoryText(textDecoder, view.getUint32(24 + index * 8, true), view.getUint32(28 + index * 8, true));
    const [name, direction, fill, , composition, timeline] = [0, 1, 2, 3, 4, 5].map(text);
    return {
      name,
      timing: {
        duration: view.getFloat64(0, true),
        delay: view.getFloat64(8, true),
        iterations: view.getFloat64(16, true),
        direction, fill, composite: composition, easing: "linear", timeline,
      },
    };
  }
  // The CSSAnimation of a live CSS animation's row, with the position of
  // its name in the element's animation-name list; the Animation of a
  // script animation's row.
  _animationView(row) {
    const known = this._known(row.animation);
    if (known !== undefined) {
      if (!row.script) known._cssListIndex = row.listIndex;
      return known;
    }
    if (row.script) return this._scriptView(row.animation);
    const { name, timing } = this.animationDefinition(row.animation);
    const animation = new CSSAnimation(this._surface, {
      animation: row.animation, element: this._core.wrapperFor(row.element), name,
    }, timing);
    animation._cssListIndex = row.listIndex;
    this._views.set(row.animation, animation);
    this._endedViewsFinalizer.register(animation, row.animation);
    return animation;
  }
  // The Animation of script animation record `record`, which a page made
  // without an object (Element.animate as a native of the dom module): its
  // target and timing are its entry's (frame_animation_target,
  // frame_animation_pseudo_element, frame_animation_timing), and it holds
  // the record from then on.
  _scriptView(record) {
    const core = this._core;
    const element = core.wrapperFor(core.handle("frame_animation_target", this._handle, record));
    const pseudo = core.status("frame_animation_pseudo_element", this._handle, record) === 0
      ? "" : core.outputString("frame_animation_pseudo_element");
    core.status("frame_animation_timing", this._handle, record);
    const timing = readEffectTiming(core.output("frame_animation_timing"), false);
    // Its timeline: cleared (none), the document timeline, or the progress
    // timeline of its value.
    const timelineKind = core.status("frame_animation_timeline", this._handle, record);
    if (timelineKind === FRAME_TIMELINE_PROGRESS) timing.timeline = core.string("frame_animation_timeline_value", this._handle, record);
    const target = pseudo === "" ? element : pseudoElementTarget(element, pseudo);
    const animation = createDOMAnimation(this._surface, target, [], timing, { scriptRecord: record });
    if (timelineKind === FRAME_TIMELINE_NONE) animation._timelineCleared = true;
    this._views.set(record, animation);
    this.liveAnimations = core.status("frame_css_animations_counts", this._handle);
    this._readCounts("frame_css_animations_counts");
    return animation;
  }
  // The keyframes of CSS animation `animation` (frame_css_animation_keyframes):
  // each keyframe's offset, index, easing text and composite code, and its
  // values by property id as canonical text; a keyframe of properties
  // that Sandom does not animate has no values.
  animationKeyframes(animation) {
    const core = this._core;
    const count = core.status("frame_css_animation_keyframes", this._handle, animation);
    const view = count === 0 ? null : core.output("frame_css_animation_keyframes");
    const keyframes = [];
    let last = null;
    for (let index = 0; index < count; index++) {
      const at = index * CSS_KEYFRAME_ROW_SIZE;
      const keyframe = view.getInt32(at + 8, true);
      if (last === null || last.index !== keyframe) {
        last = {
          index: keyframe, offset: view.getFloat64(at, true), composite: view.getUint32(at + 16, true),
          easing: view.memoryText(textDecoder, view.getUint32(at + 28, true), view.getUint32(at + 32, true)), values: [],
        };
        keyframes.push(last);
      }
      const property = view.getUint32(at + 12, true);
      if (property !== 0) {
        last.values.push({ property, text: view.memoryText(textDecoder, view.getUint32(at + 20, true), view.getUint32(at + 24, true)) });
      }
    }
    return keyframes;
  }
  // The script animation `animation` (Animation) becomes an entry of the
  // frame surface (frame_script_animation_create): with `record` 0n a new
  // record, pending when `pending`, else the record the animation has (a
  // surface adopts it). `options` holds the arguments of the entry: the
  // encoded keyframes and the effect timing. The animation becomes the
  // entry's view. Returns the record.
  createScriptAnimation(animation, record, pending, options) {
    const core = this._core;
    // ownerDocument is a core operation: its start would rotate the
    // transient memory that holds the staged inputs, and the create's own
    // start would release them. Each argument that calls the core comes
    // before the first input.
    const fontCatalog = BigInt((this._surface._root.ownerDocument?._sandomFontRegistry ?? defaultFontRegistry).fontCatalogHandle);
    const [keyframesPointer, keyframesLength] = core.byteInput(options.keyframes);
    // The core's error names the timing, the offsets or the value.
    const created = core.statusRaw("frame_script_animation_create", this._handle, record, pending ? 1 : 0,
      animation._element._coreHandle, PSEUDO_ELEMENT_NAMES.indexOf(animation._pseudoElement), keyframesPointer, keyframesLength,
      options.duration, options.durationAuto ? 1 : 0, options.delay, options.iterations, options.iterationStart,
      options.endDelay,
      ...core.input(options.direction), ...core.input(options.fill), ...core.input(options.composite),
      ...core.input(options.easing), ...core.input(options.timeline), ...core.input(options.rangeStart),
      ...core.input(options.rangeEnd), this._surface.currentTime, this._rowsOwned(), fontCatalog);
    this._views.set(created, animation);
    this.liveAnimations += 1;
    this.deliver(false);
    return created;
  }
  // The script animation `animation` leaves the frame surface: its tracks
  // end without events and its entry goes; the animation keeps its record.
  detachScriptAnimation(animation) {
    this._core.status("frame_script_animation_detach", this._handle, animation._animationId, this._surface.currentTime,
      this._rowsOwned());
    this._views.delete(animation._animationId);
    this._endedViews.delete(animation._animationId);
    this.deliver(false);
  }
  // The members of the effect of `animation`, a transition, CSS animation
  // or script animation of the frame surface (KeyframeEffect: target,
  // pseudoElement, composite, getTiming, getComputedTiming, getKeyframes).
  effectTarget(animation) {
    return this._core.wrapperFor(this._core.handle("frame_animation_target", this._handle, animation._animationId));
  }
  effectPseudoElement(animation) {
    if (this._core.status("frame_animation_pseudo_element", this._handle, animation._animationId) === 0) return null;
    return this._core.outputString("frame_animation_pseudo_element");
  }
  effectComposite(animation) {
    return this._core.string("frame_animation_composite", this._handle, animation._animationId);
  }
  // The EffectTiming of getTiming() (frame_animation_timing), or with
  // `computed` the ComputedEffectTiming of getComputedTiming()
  // (frame_animation_computed_timing).
  effectTiming(animation, computed) {
    const core = this._core;
    const operation = computed ? "frame_animation_computed_timing" : "frame_animation_timing";
    if (computed) core.status(operation, this._handle, animation._animationId, this._surface.currentTime);
    else core.status(operation, this._handle, animation._animationId);
    return readEffectTiming(core.output(operation), computed);
  }
  // The keyframes of getKeyframes() (frame_animation_keyframes).
  effectKeyframes(animation) {
    this._core.status("frame_animation_keyframes", this._handle, animation._animationId);
    return readEffectKeyframes(this._core.output("frame_animation_keyframes"));
  }
  // The animations that getAnimations() of `element` (null: of the
  // document; with `subtree` also of its ::before, ::after and
  // descendants) reports from this surface, in composite order
  // (frame_animations_report).
  reportAnimations(element, subtree) {
    const core = this._core;
    const count = core.status("frame_animations_report", this._handle, element === null ? 0n : element._coreHandle,
      subtree ? 1 : 0, this._surface.currentTime);
    if (count === 0) return [];
    const view = core.output("frame_animations_report");
    return this.objectsOfRecords(Array.from({ length: count }, (_, index) => view.getBigUint64(index * 8, true)));
  }
  // The Animation objects of animation records `records` of the surface:
  // a transition or CSS animation without an object yet takes one of its
  // row.
  objectsOfRecords(records) {
    let transitions = null;
    let animations = null;
    return records.map((record) => {
      const known = this._known(record);
      if (known !== undefined) return known;
      transitions ??= new Map(this._rows().map((row) => [row.animation, row]));
      const transition = transitions.get(record);
      if (transition !== undefined) return this._view(transition);
      animations ??= new Map(this._animationRows().map((row) => [row.animation, row]));
      const row = animations.get(record);
      if (row === undefined) {
        throw new Error(`The animation record ${record} is no transition, CSS animation or script animation of the surface`);
      }
      return this._animationView(row);
    });
  }
  // A control operation of script on `animation` (frame_animation_control),
  // which the core runs on its record and, when the animation is an entry,
  // on the tracks of its entry. Returns the record's actions.
  controlAnimation(animation, operation, value) {
    // The core's message is whole (statusRaw).
    return this._core.statusRaw("frame_animation_control", this._handle, animation._animationId, operation, value,
      this._surface.currentTime, this._rowsOwned());
  }
  // The host side of the track actions that the core ran on the entry of
  // `animation` (controlAnimation): the notes of its tracks, the counts of
  // the live animations, and the next frame.
  settleControl(animation, actions) {
    // The engine events of a cancel through the engine belong to the
    // animation.
    const cancelling = (actions & ACTION.CANCEL_THROUGH_ENGINE) !== 0;
    if (cancelling) this._surface._animationCancelingThroughEngine = animation;
    try {
      this.deliver(false);
    } finally {
      if (cancelling) this._surface._animationCancelingThroughEngine = null;
    }
    if ((actions & TRACK_ACTIONS) === 0) return;
    // A declaration plays an animation that left again, free.
    this.liveAnimations = this._core.status("frame_css_animations_counts", this._handle);
    this._readCounts("frame_css_animations_counts");
    // A cancel wrote the element's base back into its row, which its style
    // did not change: the next frame lays it out again.
    if ((actions & (ACTION.CANCEL_THROUGH_ENGINE | ACTION.CANCEL_SILENTLY)) !== 0) {
      this._surface._forcedGenerationNodes.add(animation._element);
    }
    this._surface._scheduleAnimationFrame(animation._element);
  }
  // Script set the timeline of script animation `animation`: null
  // (`cleared`) or the document timeline.
  setScriptTimeline(animation, cleared) {
    this._core.status("frame_script_animation_timeline", this._handle, animation._animationId, cleared ? 1 : 0);
  }
  // The declarations that commitStyles() of the entry of `animation` (a
  // script or CSS animation) writes (frame_script_animation_committed):
  // each property's CSS name and value.
  committedStyles(animation) {
    const core = this._core;
    // The core's message is whole (statusRaw).
    const count = core.statusRaw("frame_script_animation_committed", this._handle, animation, this._surface.currentTime,
      this._rowsOwned());
    const reader = outputReader(core.output("frame_script_animation_committed"));
    reader.u32();
    return Array.from({ length: count }, () => ({ propertyName: reader.text(), value: reader.text() }));
  }
  // The script animations of the frame surface's entries that the page
  // holds, live or ended.
  scriptAnimations() {
    const animations = [];
    for (const view of this._views.values()) if (view._scriptEntry) animations.push(view);
    for (const reference of this._endedViews.values()) {
      const view = reference.deref();
      if (view?._scriptEntry) animations.push(view);
    }
    return animations;
  }
  // The engine handle of a transition's CSSTransition: its operations run
  // on the frame surface's track of the transition.
  trackHandle(animation) {
    const run = (operation, value, sample) => {
      this._core.status("frame_transition_track", this._handle, animation, operation, value, sample, this._rowsOwned());
      this.deliver(false);
    };
    const slot = () => this._core.status("frame_transition_slot", this._handle, animation);
    return this._handleOf(animation, run, () => {
      const index = slot();
      return index < 0 ? [] : [index];
    });
  }
  // The engine handle of a CSS animation's CSSAnimation: its operations
  // run on the frame surface's tracks of the animation, and give the count
  // of the live CSS animations, which a free animation's play changes.
  animationTrackHandle(animation) {
    const run = (operation, value, sample) => {
      // A declaration plays an animation that left again, free.
      this.liveAnimations = this._core.status("frame_css_animation_track", this._handle, animation, operation, value, sample,
        this._rowsOwned());
      this._readCounts("frame_css_animation_track");
      this.deliver(false);
      // A cancel wrote the element's base back into its row, which its
      // style did not change: the next frame lays it out again.
      const element = (this._views.get(animation) ?? this._endedViews.get(animation)?.deref())?._element;
      if (element && operation === TRACK.CANCEL) this._surface._forcedGenerationNodes.add(element);
      if (element) this._surface._scheduleAnimationFrame(element);
    };
    // The core captures the samples of the tracks it declares, pauses,
    // resumes and seeks (frame_css_animation_track).
    return this._handleOf(animation, run, () => {
      const count = this._core.status("frame_css_animation_slots", this._handle, animation);
      const view = count === 0 ? null : this._core.output("frame_css_animation_slots");
      return Array.from({ length: count }, (_, index) => view.getUint32(index * 4, true));
    }, false);
  }
  _handleOf(animation, run, slots, captureInHost = true) {
    return Object.freeze({
      get trackIndices() { return slots(); },
      cancel: () => run(TRACK.CANCEL, 0, this._surface.currentTime),
      cancelSilently: () => run(TRACK.CANCEL_SILENTLY, 0, this._surface.currentTime),
      pause: (time) => run(TRACK.PAUSE, time, time),
      resume: (time) => run(TRACK.RESUME, time, time),
      seek: (local, sample) => run(TRACK.SEEK, local, sample),
      // An ended transition that plays again is live again.
      declare: (time) => {
        this._known(animation);
        run(TRACK.DECLARE, 0, time);
      },
      captureSamples: (time) => {
        const renderer = this._surface._persistentRenderer;
        if (!renderer || !captureInHost) return;
        for (const index of slots()) renderer.captureTrackSamples(index, time);
      },
    });
  }

  // Delivers the notes the core wrote. With `batchOpen`, the delivery batch
  // of the settlement closes after them, and an engine event of another
  // track is delivered while no host code ended its track since.
  deliver(batchOpen) {
    const core = this._core;
    const count = core.status("frame_animation_notes", this._handle);
    if (count === 0) {
      if (batchOpen) core.status("animation_tracks_batch_end", this.tracks);
      return;
    }
    const view = core.output("frame_animation_notes");
    const notes = Array.from({ length: count }, (_, index) => {
      const at = index * NOTE.SIZE;
      const nameAt = view.getUint32(at + NOTE.NAME, true);
      return {
        type: view.getUint32(at + NOTE.TYPE, true), pseudo: view.getUint32(at + NOTE.PSEUDO, true),
        element: view.getBigUint64(at + NOTE.ELEMENT, true), animation: view.getBigUint64(at + NOTE.ANIMATION, true),
        elapsed: view.getFloat64(at + NOTE.ELAPSED, true), property: view.getUint32(at + NOTE.PROPERTY, true),
        actions: view.getUint32(at + NOTE.ACTIONS, true), slot: view.getUint32(at + NOTE.SLOT, true),
        batch: view.getInt32(at + NOTE.BATCH, true),
        name: view.text(textDecoder, nameAt, nameAt + view.getUint32(at + NOTE.NAME_LENGTH, true)),
      };
    });
    const tracks = batchOpen ? this.tracks : 0n;
    try {
      for (const note of notes) this._deliverNote(note, tracks);
    } finally {
      if (batchOpen) core.status("animation_tracks_batch_end", tracks);
    }
  }
  _deliverNote(note, tracks) {
    const surface = this._surface;
    const core = this._core;
    const view = this._views.get(note.animation) ?? this._endedViews.get(note.animation)?.deref();
    if (note.type === NOTE.TRANSITION_LEFT || note.type === NOTE.ANIMATION_LEFT) {
      // The transition or animation left: the core keeps its record while
      // its object lives.
      if (this._views.delete(note.animation)) this._endedViews.set(note.animation, new WeakRef(view));
      return;
    }
    if (note.batch >= 0 && tracks !== 0n && core.status("animation_tracks_batch_live", tracks, note.batch) === 0) return;
    if (note.type === NOTE.ENGINE_EVENT) {
      this.onEngineEvent?.({
        nodeIndex: note.pseudo, propertyId: note.property, propertyName: animationPropertyName(note.property),
        trackIndex: note.slot, type: animationEventName(note.actions), identity: note.element,
        animationId: note.animation, trackGeneration: note.elapsed,
      });
      return;
    }
    const element = core.wrapperFor(note.element);
    if (note.type === NOTE.ANIMATION_REMOVE) {
      // Web Animations 1, 5.5: a replaced script animation left the effect
      // stack; its remove event waits for the frame's event send.
      if (view !== undefined) surface._queueRemoveEvent(view);
      return;
    }
    if (note.type === NOTE.ANIMATION_UNANIMATED) {
      recordUnanimatedProperty(element, core.string("frame_css_animation_unanimated", this._handle, note.animation, note.property),
        "keyframes");
      return;
    }
    if (note.type === NOTE.UNANIMATED) {
      const name = note.actions === 0xFFFFFFFF
        ? animationPropertyName(note.property)
        : core.string("computed_field_list_text", note.element, ...core.input("transitionProperty"), note.actions);
      recordUnanimatedProperty(element, name, "transition-property");
      return;
    }
    const pseudoElement = note.pseudo === 0 ? "" : PSEUDO_ELEMENT_NAMES[note.pseudo];
    if (note.type === NOTE.TRANSITION_RUN) {
      // css-transitions-1 6.1: a created transition reports transitionrun.
      dispatchEvent(element, createEvent("transitionrun", {
        bubbles: true, propertyName: animationPropertyName(note.property), elapsedTime: note.elapsed, pseudoElement,
      }));
    } else if (TRANSITION_EVENTS.has(note.type)) {
      surface._queueAnimationEvent(element, createEvent(TRANSITION_EVENTS.get(note.type), {
        bubbles: true, propertyName: animationPropertyName(note.property), animationName: "",
        elapsedTime: note.elapsed, pseudoElement,
      }));
    } else if (ANIMATION_EVENTS.has(note.type)) {
      // css-animations-1 4.2: the events of a CSS animation, at its element.
      surface._queueAnimationEvent(element, createEvent(ANIMATION_EVENTS.get(note.type), {
        bubbles: true, animationName: note.name, elapsedTime: note.elapsed, pseudoElement,
      }));
    }
    if (note.actions === 0 || note.type === NOTE.UNANIMATED) return;
    if (view !== undefined) view._applyActions(note.actions);
    else if (note.actions & ACTION_FRAME) surface._scheduleAnimationFrame(element);
  }
  // Each CSSTransition and CSSAnimation leaves; the core keeps none of the
  // surface's.
  clear() {
    this._views.clear();
    this._endedViews.clear();
    this.liveAnimations = 0;
    this.animationFrames = 0;
    this.scrollDrivenAnimations = 0;
    this.contentAnimations = 0;
  }
}
