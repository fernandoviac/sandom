import { parseCSSEasing, serializeAnimationEasing } from "../dom-wasm/easing.js";
import { concealHostState } from "./host-slots.js";
import {
  animationComputedTiming,
  animationProperty,
  animationPropertyName,
  animationValueFromText,
  deferAnimationBinding,
  arrangeKeyframes,
  keyframePropertyNames,
  isAnimationDependency,
  normalizeAnimationOffsets,
} from "../dom-wasm/animation.js";
import { addEventListener, dispatchEventFromScript, removeEventListener } from "./events.js";
import { getEventHandler, setEventHandler } from "./event-handlers.js";
import {
  installAnimationBindings,
  installCSSAnimationBindings,
  installCSSTransitionBindings,
  createAnimationEffectClass,
  createKeyframeEffectClass,
} from "./dom-bindings.generated.js";
import { layoutConstant } from "../wasm/layout-table.js";
import { defaultFontRegistry } from "../font-registry.js";
import { documentTimeline, isDocumentTimeline } from "./document-clock.js";
import { progressTimeline, ScrollTimeline } from "./scroll-timeline.js";
import { animationTargetOf, isPseudoElementTarget, PSEUDO_ELEMENT_NAMES } from "./pseudo-element-target.js";

// The codes that this file passes to or reads from WAT, by the names of
// their WAT globals.
const ANIMATION_TIMELINE_KIND_DOCUMENT = layoutConstant("ANIMATION_TIMELINE_KIND_DOCUMENT");
const ANIMATION_TIMELINE_KIND_NONE = layoutConstant("ANIMATION_TIMELINE_KIND_NONE");
const ACTION = Object.freeze(Object.fromEntries(["CANCEL_SILENTLY", "DECLARE", "PAUSE", "RESUME", "REJOIN_HOST", "LEAVE_HOST",
  "REJECT_FINISHED", "RESOLVE_FINISHED", "FRAME", "RESET_FINISHED", "CANCEL_THROUGH_ENGINE", "SEEK", "RESOLVE_READY",
  "RESET_READY", "REJECT_READY", "NOTIFY_FINISHED", "PEND_PAUSE"].map((name) => [name, layoutConstant(`ANIMATION_ACTION_${name}`)])));
const SETTLE = Object.freeze(Object.fromEntries(["RESET_READY", "RESET_FINISHED", "PEND_PAUSE", "REJOIN_HOST", "LEAVE_HOST",
  "REJECT_FINISHED", "REJECT_READY", "RESOLVE_FINISHED", "NOTIFY_FINISHED", "FRAME", "RESOLVE_READY"]
  .map((name) => [name, layoutConstant(`ANIMATION_SETTLE_${name}`)])));
const SETTLEMENT = Object.freeze(Object.fromEntries(["SIZE", "KIND", "VALUE"]
  .map((name) => [name, layoutConstant(`ANIMATION_SETTLEMENT_${name}`)])));
const ANIMATION_SETTLEMENTS_EARLY = layoutConstant("ANIMATION_SETTLEMENTS_EARLY");
const ANIMATION_SETTLEMENTS_LATE = layoutConstant("ANIMATION_SETTLEMENTS_LATE");
// The settlements that settle a promise.
const PROMISE_SETTLEMENTS = new Set([SETTLE.RESOLVE_READY, SETTLE.REJECT_READY, SETTLE.RESOLVE_FINISHED,
  SETTLE.REJECT_FINISHED, SETTLE.NOTIFY_FINISHED]);
const TIMING_DEFAULTS = Object.freeze(Object.fromEntries(["SIZE", "DURATION", "FILL"]
  .map((name) => [name, layoutConstant(`ANIMATION_TIMING_DEFAULTS_${name}`)])));
const ORDER = Object.freeze(Object.fromEntries([
  "SIZE", "ELEMENT", "CLASS", "NAME_POSITION", "SEQUENCE", "GENERATION", "PROPERTY_POINTER", "PROPERTY_LENGTH", "PSEUDO",
  "TRANSITION", "CSS_ANIMATION", "SCRIPT",
].map((name) => [name, layoutConstant(`ANIMATION_ORDER_${name}`)])));
const U32 = Uint32Array.BYTES_PER_ELEMENT;
const ANIMATION_ENUMERATION_FILL = layoutConstant("ANIMATION_ENUMERATION_FILL");
const ANIMATION_ENUMERATION_REPLACE_STATE = layoutConstant("ANIMATION_ENUMERATION_REPLACE_STATE");
const ANIMATION_CONTROL_CANCEL = layoutConstant("ANIMATION_CONTROL_CANCEL");
const ANIMATION_CONTROL_CANCEL_GENERATION = layoutConstant("ANIMATION_CONTROL_CANCEL_GENERATION");
const ANIMATION_CONTROL_ITERATION_DURATION = layoutConstant("ANIMATION_CONTROL_ITERATION_DURATION");
const ANIMATION_CONTROL_PERSIST = layoutConstant("ANIMATION_CONTROL_PERSIST");
const ANIMATION_CONTROL_PEND_TIMELINE = layoutConstant("ANIMATION_CONTROL_PEND_TIMELINE");
const FRAME_TIMELINE_NONE = layoutConstant("FRAME_TIMELINE_NONE");
const FRAME_TIMELINE_DOCUMENT = layoutConstant("FRAME_TIMELINE_DOCUMENT");
const ANIMATION_VALUE_CURRENT_TIME = layoutConstant("ANIMATION_VALUE_CURRENT_TIME");
const ANIMATION_VALUE_PLAY_STATE = layoutConstant("ANIMATION_VALUE_PLAY_STATE");
const ANIMATION_VALUE_PROMISE_GENERATION = layoutConstant("ANIMATION_VALUE_PROMISE_GENERATION");
const ANIMATION_VALUE_SCROLL_TIME = layoutConstant("ANIMATION_VALUE_SCROLL_TIME");
const ANIMATION_VALUE_CONTROL_GENERATION = layoutConstant("ANIMATION_VALUE_CONTROL_GENERATION");
const ANIMATION_VALUE_REPLACE_STATE = layoutConstant("ANIMATION_VALUE_REPLACE_STATE");
const ANIMATION_VALUE_TIMELINE_PENDING = layoutConstant("ANIMATION_VALUE_TIMELINE_PENDING");
const ANIMATION_CONTROL_COMMIT_PAUSE = layoutConstant("ANIMATION_CONTROL_COMMIT_PAUSE");
const ANIMATION_PLAY_STATE_RUNNING = layoutConstant("ANIMATION_PLAY_STATE_RUNNING");
const ANIMATION_PLAY_STATE_FINISHED = layoutConstant("ANIMATION_PLAY_STATE_FINISHED");

const MEASUREMENT = Symbol.for("sandom.domCore.measurement");
const animationFinalizer = new FinalizationRegistry(({ core, handle }) => {
  core.status("animation_release", handle);
});

// Animations created by script sort by creation in composite order.
let nextAnimationSequence = 0;

// The CSS text of an effect or keyframe easing, a string or a parsed record.
function easingText(easing) {
  return easing === undefined ? "linear" : serializeAnimationEasing(easing);
}

// Web Animations 1, section 6.6.1 "process a keyframes argument": the
// keyframes of an array or of a property-indexed object, each with its
// offset (null when absent), easing, composite and property values.
function processKeyframes(keyframes) {
  if (keyframes === null || keyframes === undefined) return [];
  if (typeof keyframes !== "object") throw new TypeError("keyframes must be an object or an array");
  if (Array.isArray(keyframes)) {
    return keyframes.map(({ offset = null, easing = "linear", composite = "auto", ...values }) =>
      ({ offset, easing, composite, values }));
  }
  const { offset: offsets = [], easing: easings = [], composite: composites = [], ...properties } = keyframes;
  const list = (value) => Array.isArray(value) ? value : [value];
  const pairs = Object.keys(properties).map((name) => [name, list(properties[name])]);
  const offsetList = list(offsets), easingList = list(easings), compositeList = list(composites);
  const { frames, assignments } = arrangeKeyframes(pairs, offsetList.length, easingList.length, compositeList.length);
  const result = frames.map(({ offsetIndex, easingIndex, compositeIndex }) => ({
    offset: offsetIndex < 0 ? null : offsetList[offsetIndex],
    easing: easingIndex < 0 ? "linear" : easingList[easingIndex],
    composite: compositeIndex < 0 ? "auto" : compositeList[compositeIndex],
    values: {},
  }));
  for (const [pairIndex, valueIndex, frameIndex] of assignments) {
    result[frameIndex].values[pairs[pairIndex][0]] = pairs[pairIndex][1][valueIndex];
  }
  return result;
}

// The keyframes of a script animation encoded in the list form of
// frame-script-animations.watpart: u32 0 and the keyframe count, then for
// each keyframe its offset (NaN for null), easing and composite texts and
// its property names and values as texts.
const keyframeTextEncoder = new TextEncoder();
function encodeScriptKeyframes(keyframes) {
  // An offset converts as a Web IDL double: one that is no finite number
  // throws, named as given (NaN is null in the encoding).
  if (keyframes.some(({ offset }) => offset !== null && !Number.isFinite(Number(offset)))) {
    throw new TypeError(`The keyframe offsets [${keyframes.map(({ offset }) => String(offset ?? null)).join(", ")}]: ` +
      "A keyframe offset is not a finite number");
  }
  const parts = [];
  let length = 0;
  const u32 = (value) => { const bytes = new Uint8Array(4); new DataView(bytes.buffer).setUint32(0, value, true); parts.push(bytes); length += 4; };
  const text = (value) => { const bytes = keyframeTextEncoder.encode(value); u32(bytes.length); parts.push(bytes); length += bytes.length; };
  u32(0);
  u32(keyframes.length);
  for (const { offset, easing, composite, values } of keyframes) {
    const bytes = new Uint8Array(8);
    new DataView(bytes.buffer).setFloat64(0, offset === null ? NaN : Number(offset), true);
    parts.push(bytes);
    length += 8;
    text(easing === "linear" ? "" : String(easing));
    text(composite === "auto" ? "" : String(composite));
    const names = Object.keys(values);
    u32(names.length);
    for (const name of names) {
      text(name);
      text(String(values[name]));
    }
  }
  const encoded = new Uint8Array(length);
  let at = 0;
  for (const part of parts) {
    encoded.set(part, at);
    at += part.length;
  }
  return encoded;
}
// The keyframes argument `keyframes` of Element.animate encoded as
// frame_script_animation_create reads it (processKeyframes,
// encodeScriptKeyframes).
export function encodeKeyframesArgument(keyframes) {
  return encodeScriptKeyframes(processKeyframes(keyframes));
}

// Whether the animation-timeline value or timeline option `timeline` names
// a scroll timeline rather than the document timeline.
function isScrollTimeline(core, timeline) {
  return core.exports.animation_timeline_scroll_driven(...core.input(String(timeline))) !== 0;
}

// The Animation of each KeyframeEffect object (animationOfEffect).
const effectAnimations = new WeakMap();
// The Animation whose effect is `effect`, or undefined.
export function animationOfEffect(effect) { return effectAnimations.get(effect); }

// The readers of each KeyframeEffect: its animation's keyframes, timing,
// target, pseudo-element and composite operation.
const effectReaders = new WeakMap();
function readersOf(effect) {
  const readers = effectReaders.get(effect);
  if (readers === undefined) throw new TypeError("Illegal invocation");
  return readers;
}

// The AnimationEffect and KeyframeEffect interface objects of a document's
// window (Web Animations 1, 6.5 and 6.6): the effect of each animation of
// the document is a KeyframeEffect of the same window. The core refuses a
// page's new KeyframeEffect() (frame_keyframe_effect_construct); an
// AnimationEffect has no constructor (Web IDL).
const documentEffectInterfaces = new WeakMap();
export function effectInterfaces(document) {
  let interfaces = documentEffectInterfaces.get(document);
  if (interfaces === undefined) {
    const AnimationEffect = createAnimationEffectClass({
      Base: class {},
      constructAnimationEffect() {
        throw new TypeError("Failed to construct 'AnimationEffect': Illegal constructor");
      },
      reportTiming: (effect) => readersOf(effect).reportTiming(),
      computeTiming: (effect) => readersOf(effect).computeTiming(),
    });
    const KeyframeEffect = createKeyframeEffectClass({
      AnimationEffect,
      constructKeyframeEffect: () => document._domCore.status("frame_keyframe_effect_construct"),
      readTarget: (effect) => readersOf(effect).readTarget(),
      readPseudoElement: (effect) => readersOf(effect).readPseudoElement(),
      readComposite: (effect) => readersOf(effect).readComposite(),
      reportKeyframes: (effect) => readersOf(effect).reportKeyframes(),
    });
    interfaces = Object.freeze({ AnimationEffect, KeyframeEffect });
    documentEffectInterfaces.set(document, interfaces);
  }
  return interfaces;
}

// The script-visible Animation interface (Web Animations 1, section 6.4).
export class Animation {
  // `target` is an element, or for an animation of a ::before, ::after or
  // ::marker its pseudo-element-target.js identity: the surface finds the
  // target's scene node by it, and the element owns the animation.
  constructor(surface, target, keyframes, timing, engineDeclarationOptions = {}) {
    const pseudo = isPseudoElementTarget(target);
    const element = pseudo ? target.element : target;
    this._surface = surface;
    this._target = target;
    this._element = element;
    this._pseudoElement = pseudo ? target.pseudoElement : "";
    this._core = element._domCore;
    this._sequence = nextAnimationSequence++;
    // Script cleared the timeline (_setTimeline).
    this._timelineCleared = false;
    // A pending animation holds at its current time until a frame of its
    // surface resolves its start time: one created between frames, and one
    // created before any surface claimed the element (a
    // PendingAnimationTimeline is not a timeline). The core keeps the
    // pending state; `ready` settles when it leaves it.
    this._resetReadyPromise();
    this._assignKeyframes(keyframes);
    const scroll = this._assignTiming(timing);
    // A script animation on a render surface is an entry of its frame
    // surface (frame-script-animations.watpart), which runs its tracks;
    // without a surface it has a record alone until a surface adopts it
    // (PendingAnimationTimeline).
    const scriptAnimation = engineDeclarationOptions.coreRecord === undefined;
    this._scriptEntry = scriptAnimation && surface._frameTransitions !== undefined;
    // Without a surface the core computes the keyframes once, so that a
    // rejected argument throws here (frame_script_keyframes_check).
    if (scriptAnimation && !this._scriptEntry) {
      // ownerDocument is a core operation: it comes before the staged input,
      // whose transient memory a second operation start would release.
      const fontCatalog = BigInt((element.ownerDocument?._sandomFontRegistry ?? defaultFontRegistry).fontCatalogHandle);
      const [pointer, length] = this._core.byteInput(encodeScriptKeyframes(this._processedKeyframes));
      this._core.statusRaw("frame_script_keyframes_check", element._coreHandle, pointer, length, surface.currentTime,
        fontCatalog);
    }
    this._engineDeclarationOptions = engineDeclarationOptions;
    const startTime = Number(this._timing.startTime ?? engineDeclarationOptions.startTime ?? surface.currentTime);
    try {
      // A CSS transition's record is its frame surface's
      // (frame-transitions.watpart); its object is a view of it. A script
      // animation that a page made without an object
      // (FrameTransitions._scriptView) has its entry's record.
      this._animationId = engineDeclarationOptions.coreRecord ?? engineDeclarationOptions.scriptRecord ?? (this._scriptEntry
        ? surface._frameTransitions.createScriptAnimation(this, 0n, engineDeclarationOptions.timelinePending === true,
          this._scriptEntryOptions())
        : this._core.statusRaw("animation_create", element._coreHandle,
          this._timing.duration, this._timing.delay, Number(this._timing.iterations), this._timing.endDelay, startTime,
          scroll ? 1 : 0, engineDeclarationOptions.timelinePending === true ? 1 : 0, surface.currentTime));
    } catch (error) {
      if (!(error instanceof TypeError || error instanceof RangeError) || this._scriptEntry) throw error;
      throw new error.constructor(`The animation timing (duration ${this._timing.duration}, delay ${this._timing.delay}, ` +
        `end delay ${this._timing.endDelay}, iterations ${this._timing.iterations}, start time ${startTime}): ${error.message}`,
        { cause: error });
    }
    // The entry of an animation whose timeline option is null keeps it
    // cleared (frame_script_animation_timeline).
    if (this._timelineCleared && this._scriptEntry && engineDeclarationOptions.scriptRecord === undefined) {
      surface._frameTransitions.setScriptTimeline(this, true);
    }
    try {
      this._resetFinishedPromise();
      // An entry of a frame surface has its effect in the core; an
      // animation of a pending timeline (no surface) has its own.
      const frames = () => this._effectEntry ? this._surface._frameTransitions : null;
      const effect = Object.create(effectInterfaces(this._element.ownerDocument).KeyframeEffect.prototype);
      effectReaders.set(effect, {
        reportKeyframes: () => frames()?.effectKeyframes(this) ?? this._reportedKeyframes(),
        reportTiming: () => frames()?.effectTiming(this, false) ?? this._effectTiming(),
        readTarget: () => frames()?.effectTarget(this) ?? this._element,
        readPseudoElement: () => {
          const surface = frames();
          return surface === null ? this._pseudoElement || null : surface.effectPseudoElement(this);
        },
        readComposite: () => frames()?.effectComposite(this) ?? this._effectComposite(),
        computeTiming: () => frames()?.effectTiming(this, true) ?? this._computedTiming(),
      });
      this._effect = Object.freeze(effect);
      effectAnimations.set(this._effect, this);
      this._replaceEngineHandle();
      this._engineHandle.captureSamples(this._surface.currentTime);
    } catch (error) {
      // The frame surface lets the entry and its view go first.
      if (this._scriptEntry) surface._frameTransitions.detachScriptAnimation(this);
      this._core.status("animation_release", this._animationId);
      throw error;
    }
    animationFinalizer.register(this, { core: this._core, handle: this._animationId });
    // The timeline option's scroll or view timeline object.
    if (this._optionTimeline) {
      const timeline = this._optionTimeline;
      this._optionTimeline = null;
      this._setProgressTimeline(timeline);
    }
    concealHostState(this);
  }

  // The processed keyframes of `keyframes` (getKeyframes() reports them).
  _assignKeyframes(keyframes) {
    this._processedKeyframes = processKeyframes(keyframes);
  }
  // The arguments of the animation's frame surface entry
  // (FrameTransitions.createScriptAnimation): the keyframes encoded in the
  // list form of frame-script-animations.watpart, and the effect timing
  // and timeline of the options.
  _scriptEntryOptions() {
    const timing = this._timing;
    return {
      // The core applies the defaults of an auto duration and fill (empty),
      // and getTiming reports them as auto.
      keyframes: encodeScriptKeyframes(this._processedKeyframes),
      duration: this._authoredDuration === "auto" ? 0 : Number(this._authoredDuration),
      durationAuto: this._authoredDuration === "auto", delay: timing.delay,
      iterations: Number(timing.iterations), iterationStart: Number(timing.iterationStart ?? 0), endDelay: timing.endDelay,
      direction: String(timing.direction ?? ""), fill: this._authoredFill === "auto" ? "" : String(this._authoredFill),
      composite: String(timing.composite ?? ""),
      easing: timing.easing === undefined ? "" : easingText(timing.easing),
      timeline: String(this._timelineValue()), rangeStart: String(this._timelineRangeStart()),
      rangeEnd: String(this._timelineRangeEnd()),
    };
  }

  // The effect timing of `timing`, a duration or the options of animate()
  // with their timeline and range members, with its defaults; true when
  // the timeline is a scroll timeline. getTiming() reports the authored
  // duration and fill; "auto" stands for an absent member.
  _assignTiming(timing) {
    this._timing = typeof timing === "number" ? { duration: timing } : { ...timing };
    // The document timeline object names the timeline that "auto" names;
    // a null timeline option clears it (Web Animations 1, 6.4.4 animate()).
    const timeline = this._timing.timeline;
    // A scroll or view timeline object applies once the animation has its
    // entry (_setProgressTimeline).
    const progress = timeline instanceof ScrollTimeline;
    this._timelineOption = isDocumentTimeline(timeline) || timeline === null || progress ? "auto" : timeline;
    if (timeline === null) this._timelineCleared = true;
    if (progress) this._optionTimeline = timeline;
    this._rangeStartOption = this._timing.rangeStart;
    this._rangeEndOption = this._timing.rangeEnd;
    delete this._timing.timeline;
    delete this._timing.rangeStart;
    delete this._timing.rangeEnd;
    this._authoredDuration = this._timing.duration ?? "auto";
    this._authoredFill = this._timing.fill ?? "auto";
    this._timing.duration = this._authoredDuration === "auto" ? 0 : Number(this._authoredDuration);
    this._timing.delay = Number(this._timing.delay ?? 0);
    this._timing.endDelay = Number(this._timing.endDelay ?? 0);
    this._timing.iterations = this._timing.iterations ?? 1;
    const scroll = this._isScrollDriven();
    this._core.status("animation_timing_defaults", this._timing.duration, scroll ? 1 : 0);
    const defaultView = this._core.output("animation_timing_defaults");
    this._timing.duration = defaultView.getFloat64(TIMING_DEFAULTS.DURATION, true);
    const defaultFill = defaultView.getUint32(TIMING_DEFAULTS.FILL, true);
    const measurement = globalThis[MEASUREMENT];
    if (measurement) measurement.record({
      category: "animation", operation: "animation.timing-defaults",
      direction: "core-to-host", bytes: TIMING_DEFAULTS.SIZE, allocations: 1,
    });
    if (defaultFill && this._timing.fill === undefined) {
      this._timing.fill = this._core.string("animation_enumeration_name", ANIMATION_ENUMERATION_FILL, defaultFill);
    }
    return scroll;
  }

  // The keyframes with the canonical values of the frame surface's entry
  // (a script or CSS animation); a CSS transition's track has its own.
  get _canonicalKeyframes() {
    if (!this._scriptEntry && !(this instanceof CSSAnimation)) return [];
    return this._coreKeyframes().map(({ offset, easing, composite, values }) => {
      const frame = { offset, easing: parseCSSEasing(easing) };
      if (composite !== 0) frame.composite = KEYFRAME_COMPOSITES[composite - 1];
      for (const { property, text } of values) {
        const name = animationPropertyName(property);
        frame[name] = animationValueFromText({ id: property, name }, text, this._element);
      }
      return frame;
    });
  }
  _coreKeyframes() {
    return this._surface._frameTransitions?.animationKeyframes(this._animationId) ?? [];
  }
  // getKeyframes() of a script animation: the processed keyframes with
  // their specified values and computed offsets (Web Animations 1, 6.6.3).
  _reportedKeyframes() {
    const computedOffsets = [];
    for (const { offset, index } of normalizeAnimationOffsets(
      this._processedKeyframes.map(({ offset }, index) => ({ offset, index })),
    )) computedOffsets[index] = offset;
    return this._processedKeyframes.map(({ offset, easing, composite, values }, index) => {
      const frame = { offset, easing: easingText(easing), composite };
      for (const name of Object.keys(values).sort()) frame[name] = String(values[name]);
      frame.computedOffset = computedOffsets[index];
      return frame;
    });
  }
  // The effect's composite operation (KeyframeEffect.composite).
  _effectComposite() { return this._timing.composite ?? "replace"; }
  // The EffectTiming dictionary of getTiming() (Web Animations 1, section 6.5).
  _effectTiming() {
    const timing = this._timing;
    return {
      delay: timing.delay,
      direction: timing.direction ?? "normal",
      duration: this._authoredDuration,
      easing: easingText(timing.easing),
      endDelay: timing.endDelay,
      fill: this._authoredFill,
      iterationStart: Number(timing.iterationStart ?? 0),
      iterations: timing.iterations,
    };
  }
  // The ComputedEffectTiming dictionary of getComputedTiming(): the effect
  // timing with "auto" resolved, then the core's computed timing.
  _computedTiming() {
    const timing = this._effectTiming();
    timing.duration = timing.duration === "auto" ? 0 : timing.duration;
    timing.fill = timing.fill === "auto" ? "none" : timing.fill;
    const easing = typeof this._timing.easing === "string" ? parseCSSEasing(this._timing.easing) : this._timing.easing;
    return {
      ...timing,
      ...animationComputedTiming(this._core, this._animationId, this._surface.currentTime, { ...timing, easing: easing ?? "linear" }),
    };
  }

  _value(field) {
    return this._core.status("animation_value", this._animationId, field, this._surface.currentTime);
  }
  _resetFinishedPromise() {
    this._promiseGeneration = this._value(ANIMATION_VALUE_PROMISE_GENERATION);
    this._finishedPromise = new Promise((resolve, reject) => {
      this._resolveFinished = resolve;
      this._rejectFinished = reject;
    });
    // Cancelling rejects `finished` whether or not anyone awaits it (a CSS
    // animation whose declaration goes away is cancelled by the surface);
    // an unobserved rejection must not become a host-level failure.
    this._finishedPromise.catch(() => {});
  }
  // The core of the animation's record, whose event target its listeners
  // use (events.js targetBinding).
  get _domCore() { return this._core; }
  get _eventDocument() { return this._element?.ownerDocument ?? null; }
  _acquireEventTarget() { return this._core.handle("animation_event_target", this._animationId); }
  // Web Animations 1, section 5.5: the replace state, which the frame
  // that removes a replaced animation sets (removeReplacedAnimations).
  get replaceState() {
    return this._core.string("animation_enumeration_name", ANIMATION_ENUMERATION_REPLACE_STATE, this._value(ANIMATION_VALUE_REPLACE_STATE));
  }
  persist() { this._control(ANIMATION_CONTROL_PERSIST); }
  addEventListener(type, callback, options) { addEventListener(this, type, callback, options); }
  removeEventListener(type, callback, options) { removeEventListener(this, type, callback, options); }
  dispatchEvent(event) { return dispatchEventFromScript(this, event); }
  // For each target property, its canonical name and the value of the
  // effect stack composed through this animation at `now`: the engine's
  // tracks, and the core's effects on the dependency properties
  // (animation_dependency_commit); null when no renderer lays out the
  // target.
  _committedValues(now) {
    const surface = this._surface;
    const renderer = surface._persistentRenderer;
    if (!renderer || surface._shutdown || surface._targetIndex(this._target) === undefined) return null;
    const values = this._engineHandle.trackIndices.map((track) => renderer.sampleAnimationThrough(track, now))
      .filter(({ propertyName }) => !isAnimationDependency(animationProperty(propertyName).id));
    for (const property of this._dependencyProperties(this._canonicalKeyframes)) {
      const value = this._core.statusRaw("animation_dependency_commit", this._animationId, property.id);
      if (Number.isFinite(value)) values.push({ propertyName: property.name, value: `${value}px` });
    }
    return values;
  }
  // Web Animations 1, section 6.4: the animation's value of each target
  // property goes into the target's inline style.
  commitStyles() {
    // Web Animations 1 §6.4: a pseudo-element target has no inline style.
    if (this._pseudoElement) {
      throw new DOMException(`commitStyles() cannot write the style of ${this._pseudoElement}`, "NoModificationAllowedError");
    }
    // A script or CSS animation's entry gives the values
    // (frame_script_animation_committed), a removed one's those of its
    // removal; a transition's track its own.
    const values = this._scriptEntry || this instanceof CSSAnimation
      ? this._surface._frameTransitions.committedStyles(this._animationId)
      : this._committedValues(this._surface.currentTime);
    if (values === null) {
      throw new DOMException("commitStyles() needs a rendered target element", "InvalidStateError");
    }
    for (const { propertyName, value } of values) {
      this._element.style.setProperty(propertyName, String(value));
    }
  }
  // The engine handle: the frame surface's tracks of the entry, whose first
  // declaration is the entry's (declaration due); without an entry, a
  // deferred binding until a surface adopts the animation.
  _replaceEngineHandle() {
    if (!this._scriptEntry) {
      this._engineHandle = deferAnimationBinding(declareWithoutRenderer).handle;
      return;
    }
    if (this._entryHandle) {
      this._engineHandle.declare(this._surface.currentTime);
      return;
    }
    this._entryHandle = true;
    this._engineHandle = this._surface._frameTransitions.animationTrackHandle(this._animationId);
  }
  // The properties of the keyframes whose values other values of the
  // element depend on (font-size), whose effects computed resolution
  // applies (a transition's, animation_dependency_commit).
  _dependencyProperties(keyframes) {
    const names = new Set(keyframes.flatMap(keyframePropertyNames));
    return [...names].map((name) => ({ name, id: animationProperty(name)?.id }))
      .filter(({ id }) => id !== undefined && isAnimationDependency(id));
  }
  // The finish notification steps (Web Animations 1, section 4.4.15): the
  // finished promise resolves and the `finish` event, with the animation's
  // current time `currentTime` (NaN for null), waits for the next frame's
  // update.
  _notifyFinished(resolve, currentTime) {
    resolve(this);
    this._surface._queuePlaybackEvent(this, "finish", Number.isNaN(currentTime) ? null : currentTime);
  }
  // The track operations of `actions` on the animation's engine handle.
  _runTrackActions(actions) {
    if (actions & ACTION.CANCEL_THROUGH_ENGINE) {
      const generation = this._value(ANIMATION_VALUE_CONTROL_GENERATION);
      this._surface._animationCancelingThroughEngine = this;
      try { this._engineHandle.cancel(); }
      finally { this._surface._animationCancelingThroughEngine = null; }
      this._applyActions(this._core.statusRaw("animation_control", this._animationId, ANIMATION_CONTROL_CANCEL_GENERATION,
        generation, this._surface.currentTime));
    }
    if (actions & ACTION.CANCEL_SILENTLY) this._engineHandle.cancelSilently();
    if (actions & ACTION.REJOIN_HOST) this._rejoinHost();
    if (actions & ACTION.DECLARE) this._replaceEngineHandle();
    if (actions & ACTION.PAUSE) this._engineHandle.pause(this._surface.currentTime);
    if (actions & ACTION.RESUME) this._engineHandle.resume(this._surface.currentTime);
    if (actions & ACTION.SEEK) this._engineHandle.seek(this._value(ANIMATION_VALUE_SCROLL_TIME), this._surface.currentTime);
    // The computed style follows a declared, paused, resumed or seeked
    // track at once, before the next frame (CSSOM getComputedStyle
    // updates the style of the element it reads).
    if (actions & (ACTION.DECLARE | ACTION.PAUSE | ACTION.RESUME | ACTION.SEEK)) {
      this._engineHandle.captureSamples(this._surface.currentTime);
    }
  }
  // Applies the actions of the animation's record. `tracksRan`, when given,
  // takes the place of the track operations: the core ran them on the
  // animation's entry (FrameTransitions.settleControl).
  _applyActions(actions, tracksRan = null) {
    this._settle(actions, ANIMATION_SETTLEMENTS_EARLY);
    if (tracksRan !== null) tracksRan();
    else this._runTrackActions(actions);
    this._settle(actions, ANIMATION_SETTLEMENTS_LATE);
    return actions !== 0;
  }
  // The settlements of `actions` in `phase` (animation_settlements): the
  // core orders the promises and playback events of the actions.
  _settle(actions, phase) {
    if (actions === 0) return;
    const count = this._core.status("animation_settlements", this._animationId, actions, this._surface.currentTime, phase);
    if (count === 0) return;
    const view = this._core.output("animation_settlements");
    const rows = Array.from({ length: count }, (_, index) => ({
      kind: view.getUint32(index * SETTLEMENT.SIZE + SETTLEMENT.KIND, true),
      value: view.getFloat64(index * SETTLEMENT.SIZE + SETTLEMENT.VALUE, true),
    }));
    for (const { kind, value } of rows) this._applySettlement(kind, value);
  }
  _applySettlement(kind, value) {
    // A settled promise gives the frame's animation update a microtask
    // checkpoint to run its reactions in (RenderSurface._render).
    if (PROMISE_SETTLEMENTS.has(kind)) this._surface._animationPromisesSettled = true;
    switch (kind) {
      case SETTLE.RESET_READY: this._resetReadyPromise(); return;
      case SETTLE.RESET_FINISHED: this._resetFinishedPromise(); return;
      case SETTLE.PEND_PAUSE: this._surface._animationsPausePending.add(this); return;
      case SETTLE.REJOIN_HOST: this._rejoinHost(); return;
      case SETTLE.LEAVE_HOST: this._leaveHost(); return;
      case SETTLE.REJECT_FINISHED:
        this._rejectFinished(new DOMException("Animation canceled", "AbortError"));
        this._surface._queuePlaybackEvent(this, "cancel", null);
        return;
      case SETTLE.REJECT_READY:
        this._rejectReady(new DOMException("Animation canceled", "AbortError"));
        this._ready = Promise.resolve(this);
        return;
      case SETTLE.RESOLVE_FINISHED: this._notifyFinished(this._resolveFinished, value); return;
      case SETTLE.NOTIFY_FINISHED: {
        // The core decides in a microtask whether the promise of this
        // generation still resolves (animation_finish_notify).
        const resolve = this._resolveFinished;
        queueMicrotask(() => {
          if (this._core.status("animation_finish_notify", this._animationId, value) !== 0) {
            this._notifyFinished(resolve, this._core.status("animation_current_time", this._animationId, this._surface.currentTime));
          }
        });
        return;
      }
      case SETTLE.FRAME: this._surface._scheduleAnimationFrame(this._element); return;
      case SETTLE.RESOLVE_READY:
        // A frame resolves the ready promise of a pending animation after
        // its microtask checkpoint, while its rendering continues: the
        // reactions run when the frame ends (RenderSurface._settleReadyAfterFrame),
        // so that a read in them updates the style as a read between frames does.
        if (this._surface._rendering === true && this._surface._animationCheckpoint === false) {
          this._surface._readyAfterFrame.push({ resolve: this._resolveReady, animation: this });
          return;
        }
        this._resolveReady(this);
        return;
      default: throw new Error(`animation_settlements gave settlement kind ${kind}, which the JavaScript DOM does not know`);
    }
  }
  // Runs control operation `operation` with `value` through the core
  // export `exportName` (animation_control, or animation_script_control
  // for script's operations on a CSS animation) and applies its actions.
  _control(operation, value = 0, exportName = "animation_control") {
    let actions;
    try {
      actions = this._core.statusRaw(exportName, this._animationId, operation, value, this._surface.currentTime);
    } catch (error) {
      if (!(error instanceof TypeError || error instanceof RangeError)) throw error;
      throw new error.constructor(`Animation control operation ${operation} with value ${value}: ${error.message}`, { cause: error });
    }
    return this._applyActions(actions);
  }
  // An operation of the programming interface: play(), pause(), cancel(),
  // finish(), reverse() and the currentTime, startTime and playbackRate
  // setters. Its result takes the pending style changes into account. On
  // a render surface the core runs it on the record and on the tracks of
  // its entry (frame_animation_control); a record alone takes it from
  // animation_control.
  _scriptControl(operation, value = 0) {
    this._applyPendingStyleChanges();
    const frames = this._surface._frameTransitions;
    if (frames === undefined) return this._control(operation, value);
    const actions = frames.controlAnimation(this, operation, value);
    return this._applyActions(actions, this._hasEntry ? () => frames.settleControl(this, actions) : null);
  }
  // Whether the animation is an entry of its frame surface, whose tracks
  // the core runs.
  get _hasEntry() { return this._scriptEntry; }
  // Whether the animation's effect is in its frame surface: a script
  // animation's entry, a CSS animation's, or a transition's.
  get _effectEntry() { return this._scriptEntry; }
  // The style changes since the last style update that this animation's
  // state depends on. A script animation's state does not follow style; a
  // CSS animation's does (CSSAnimation._applyPendingStyleChanges).
  _applyPendingStyleChanges() {}
  // The user agent cancels the animation: the CSS animation of an element
  // that leaves the document or the rendering, or of an animation-name that
  // goes away. It is part of a style update, so no pending style change
  // applies first, as it does for script's cancel().
  _cancelByUserAgent() { this._control(ANIMATION_CONTROL_CANCEL); }
  // An entry stays in its frame surface while the page holds its record;
  // a record without a surface stays on its pending timeline.
  _leaveHost() { if (!this._scriptEntry) this._surface._removeAnimation(this); }
  _rejoinHost() { if (!this._scriptEntry) this._surface._restoreAnimation(this); }
  // Whether an engine event with this animation id is one of this
  // animation's tracks.
  _ownsEngineAnimationId(animationId) { return animationId === this._animationId; }
  _commitPendingPause() { this._control(ANIMATION_CONTROL_COMMIT_PAUSE); }
  get _timelinePending() { return this._value(ANIMATION_VALUE_TIMELINE_PENDING) !== 0; }
  // The surface that adopted this animation has reached a frame, so its
  // timeline finally has a time.
  // Detachment drops rendering resources, not the document timeline. The
  // weakly held per-element host keeps the clock without retaining removed
  // targets from the live surface.
  // Script cleared or set the animation's timeline. Without a timeline it
  // holds its current time and stays pending (ANIMATION_CONTROL_PEND_TIMELINE),
  // and no frame starts it; the document timeline again lets the next
  // frame of its surface start it.
  _setTimeline(timeline) {
    // From a constructed or another animation's progress timeline: the
    // core switches the entry and the record back (frame_animation_set_timeline).
    if (this._timelineObject) {
      const frames = this._surface._frameTransitions;
      const actions = this._core.statusRaw("frame_animation_set_timeline", frames._handle, this._animationId,
        timeline === null ? FRAME_TIMELINE_NONE : FRAME_TIMELINE_DOCUMENT, this._surface.currentTime, frames._rowsOwned());
      this._timelineObject = null;
      this._timelineOption = "auto";
      this._timelineCleared = timeline === null;
      this._applyActions(actions, () => frames.settleControl(this, actions));
      return;
    }
    const cleared = timeline === null;
    if (cleared === this._timelineCleared) return;
    this._timelineCleared = cleared;
    if (this._scriptEntry) this._surface._frameTransitions.setScriptTimeline(this, cleared);
    if (!cleared) {
      this._surface._resumeTimeline(this);
      return;
    }
    this._surface._suspendTimeline(this);
    if (!this._timelinePending) {
      this._engineHandle.cancelSilently();
      this._control(ANIMATION_CONTROL_PEND_TIMELINE, this._surface.currentTime);
    }
  }
  // Setting the timeline to a scroll or view progress timeline object
  // (Web Animations 2, 2.3.1): the entry samples its timeline value of its
  // element, and the record's times follow
  // (frame_animation_set_progress_timeline). An animation that no surface
  // renders takes it when a surface adopts it.
  _setProgressTimeline(timeline) {
    if (timeline === this._timelineObject) return;
    const target = timeline._timelineFor(this);
    if (target === null) {
      throw new DOMException("Animation.timeline: Sandom animates on a timeline without a source or subject only as null",
        "NotSupportedError");
    }
    timeline._bind(target.element);
    this._timelineObject = timeline;
    this._timelineOption = target.value;
    this._timelineCleared = false;
    const frames = this._surface._frameTransitions;
    if (frames === undefined || !this._effectEntry) return;
    const actions = this._core.statusRaw("frame_animation_set_progress_timeline", frames._handle, this._animationId,
      target.element._coreHandle, ...this._core.input(target.value), this._surface.currentTime, frames._rowsOwned());
    this._applyActions(actions, () => frames.settleControl(this, actions));
  }
  _detachFromSurface() {
    if (this._scriptEntry) this._surface._frameTransitions.detachScriptAnimation(this);
    else this._engineHandle.cancelSilently();
    this._scriptEntry = false;
    this._entryHandle = false;
    let timeline = detachedAnimationTimelines.get(this._element);
    if (timeline === undefined) {
      timeline = new PendingAnimationTimeline(this._surface);
      detachedAnimationTimelines.set(this._element, timeline);
    }
    this._surface = timeline;
    timeline._adoptAnimation(this);
    this._engineHandle = deferAnimationBinding(declareWithoutRenderer).handle;
  }
  // A surface adopts the animation: it becomes an entry of the surface's
  // frame surface with its record, which declares its tracks at its state.
  _adoptIntoSurface(surface) {
    this._surface = surface;
    this._scriptEntry = true;
    surface._frameTransitions.createScriptAnimation(this, this._animationId, false, this._scriptEntryOptions());
    if (this._timelineCleared) surface._frameTransitions.setScriptTimeline(this, true);
    this._replaceEngineHandle();
    // A timeline object that script set before a surface rendered the
    // element.
    if (this._timelineObject) {
      const timeline = this._timelineObject;
      this._timelineObject = null;
      this._setProgressTimeline(timeline);
    }
  }
  // The surface shut down. The animation moves to its document's pending
  // timeline, where the next surface that claims its element adopts it.
  _moveToPendingTimeline() {
    const previousTime = this._surface.currentTime;
    // The entry leaves the surface's frame surface; the record stays.
    if (this._scriptEntry) this._surface._frameTransitions.detachScriptAnimation(this);
    this._scriptEntry = false;
    this._entryHandle = false;
    const timeline = elementAnimationHost(this._element, null);
    this._surface = timeline;
    timeline._adoptAnimation(this);
    this._engineHandle = deferAnimationBinding(declareWithoutRenderer).handle;
    this._control(ANIMATION_CONTROL_PEND_TIMELINE, previousTime);
  }
  _resetReadyPromise() {
    this._ready = new Promise((resolve, reject) => {
      this._resolveReady = resolve;
      this._rejectReady = reject;
    });
    // As with `finished`, an unobserved rejection is not a host failure.
    this._ready.catch(() => {});
  }
  // A script animation's timeline and range come from its options alone:
  // the document timeline and the range normal without them (Web
  // Animations 1 §4.4, Web Animations 2 §6.4). A CSS animation takes the
  // element's (CSSAnimation).
  _timelineValue() {
    return this._timelineOption ?? "auto";
  }
  _timelineRangeStart() {
    return this._rangeStartOption ?? "normal";
  }
  _timelineRangeEnd() {
    return this._rangeEndOption ?? "normal";
  }
  _isScrollDriven() { return isScrollTimeline(this._core, this._timelineValue()); }
  _beginEngineLifecycle(record) {
    const handle = this._core.handle("animation_feedback_begin", this._animationId,
      record.trackGeneration, this._lifecycleKind(record.type), this._surface.currentTime);
    if (!handle) return null;
    return { handle, token: this._core.handle("animation_feedback_next", handle) };
  }
  _completeEngineLifecycle(feedback) {
    try {
      this._applyActions(this._core.status("animation_feedback_complete", feedback.handle, feedback.token, this._surface.currentTime));
    } finally { this._core.status("animation_feedback_release", feedback.handle); }
  }
  _lifecycleKind(type) {
    return this._core.exports.animation_lifecycle_kind(...this._core.input(String(type)));
  }
}
// The getters of the animation's times, play state, pending state and
// promises answer after the pending style changes apply (CSS Animations 2
// §6.2).
installAnimationBindings({
  // An animation is the event target of its playback events (finish,
  // cancel, remove), with an event handler attribute for each.
  getEventHandler,
  setEventHandler,
  // currentTime (animation_current_time) or startTime
  // (animation_start_time): null for NaN.
  readTime(animation, field) {
    animation._applyPendingStyleChanges();
    const value = field === ANIMATION_VALUE_CURRENT_TIME
      ? animation._core.status("animation_current_time", animation._animationId, animation._surface.currentTime)
      : animation._core.status("animation_start_time", animation._animationId);
    return Number.isNaN(value) ? null : value;
  },
  readRate(animation) { return animation._core.status("animation_playback_rate", animation._animationId); },
  readState(animation) {
    animation._applyPendingStyleChanges();
    return animation._core.string("animation_play_state", animation._animationId, animation._surface.currentTime);
  },
  // An animation is pending until the frame that resolves its start time.
  readPending(animation) {
    animation._applyPendingStyleChanges();
    return animation._core.status("animation_pending", animation._animationId, animation._surface.currentTime) !== 0;
  },
  // A style change that plays or pauses a CSS animation replaces its ready
  // promise.
  readReady(animation) {
    animation._applyPendingStyleChanges();
    return animation._ready;
  },
  readFinished(animation) {
    animation._applyPendingStyleChanges();
    return animation._finishedPromise;
  },
  // The animation's timeline (animation_timeline_kind): the document
  // timeline, none, or a ScrollTimeline or ViewTimeline object.
  readEffect(animation) { return animation._effect; },
  // Sandom keeps each animation's own effect (Web Animations 1, "Setting
  // the associated effect of an animation" is not supported).
  writeEffect(animation, value) {
    if (value === animation._effect) return;
    throw new DOMException(`Animation.effect cannot change to ${value === null ? "null" : Object.prototype.toString.call(value)}: ` +
      "Sandom keeps each animation's own KeyframeEffect", "NotSupportedError");
  },
  readTimeline(animation) {
    animation._applyPendingStyleChanges();
    if (animation._timelineObject) return animation._timelineObject;
    if (animation._timelineCleared) return null;
    const value = String(animation._timelineValue());
    const kind = animation._core.exports.animation_timeline_kind(...animation._core.input(value));
    if (kind === ANIMATION_TIMELINE_KIND_DOCUMENT) return documentTimeline(animation._element.ownerDocument);
    if (kind === ANIMATION_TIMELINE_KIND_NONE) return null;
    return progressTimeline(animation, value);
  },
  // Setting the timeline (Web Animations 1, "Setting the timeline of an
  // animation"): a document timeline or null.
  writeTimeline(animation, value) {
    if (value instanceof ScrollTimeline) {
      animation._applyPendingStyleChanges();
      animation._setProgressTimeline(value);
      return;
    }
    if (value !== null && !isDocumentTimeline(value)) {
      throw new TypeError(`Animation.timeline: ${Object.prototype.toString.call(value)} is not an AnimationTimeline`);
    }
    animation._applyPendingStyleChanges();
    animation._setTimeline(value);
  },
  currentTimeInput(value) {
    if (value === null) throw new TypeError("currentTime cannot be null");
    const time = Number(value);
    if (!Number.isFinite(time)) throw new TypeError("currentTime must be finite");
    return time;
  },
  startTimeInput(value) {
    const time = value === null ? NaN : Number(value);
    if (value !== null && !Number.isFinite(time)) throw new TypeError("startTime must be finite or null");
    return time;
  },
  rateInput(value) {
    const rate = Number(value);
    if (!Number.isFinite(rate)) throw new TypeError("playbackRate must be finite");
    return rate;
  },
}, Animation.prototype);

// The composite operations of a CSS animation keyframe's composite code
// (frame_css_animation_keyframes): 0 is the effect's.
const KEYFRAME_COMPOSITES = Object.freeze(["replace", "add", "accumulate"]);

// A CSS animation (css-animations-2 §4.1): the Web Animations object of an
// animation of the render surface's frame surface
// (frame-css-animations.watpart), which creates its animation record from
// the element's animation-* lists and @keyframes rule, and declares,
// controls and ends its engine tracks. `row` holds the record, the element
// and the animation name; `timing` the timing of its definition.
export class CSSAnimation extends Animation {
  constructor(surface, row, timing) {
    super(surface, row.element, [], timing, { coreRecord: row.animation, cssAnimationRow: row });
    this._cssAnimationName = row.name;
    // The animation's place in its element's animation-name list, which
    // the composite order reads (FrameTransitions.animationViews).
    this._cssListIndex = -1;
    if (!this._timelinePending) this._resolveReady(this);
    if (this._value(ANIMATION_VALUE_PLAY_STATE) === ANIMATION_PLAY_STATE_FINISHED) this._resolveFinished(this);
  }
  // The element's first animation-timeline, animation-range-start and
  // animation-range-end items (computed_field_list_text).
  _firstListText(field, fallback) {
    return this._element._domCore.string("computed_field_list_text", this._element._coreHandle, ...this._element._domCore.input(field), 0) ?? fallback;
  }
  _timelineValue() {
    return this._timelineOption ?? this._firstListText("animationTimeline", "auto");
  }
  _timelineRangeStart() {
    return this._rangeStartOption ?? this._firstListText("animationRangeStart", "normal");
  }
  _timelineRangeEnd() {
    return this._rangeEndOption ?? this._firstListText("animationRangeEnd", "normal");
  }
  // The style update that the read or operation of script needs (CSS
  // Animations 2 §6.2): it starts, updates and cancels the element's CSS
  // animations, this one among them.
  _applyPendingStyleChanges() { this._surface._applyStyleChange(); }
  get _hasEntry() { return true; }
  get _effectEntry() { return true; }
  // The frame surface applies the effects of the properties that computed
  // resolution owns, records whether the keyframes follow the element,
  // keeps the animation while it runs, and runs its tracks: the first
  // handle is its; a change of time, rate or direction declares the
  // tracks again there.
  _leaveHost() {}
  _rejoinHost() {}
  _replaceEngineHandle() {
    const row = this._engineDeclarationOptions.cssAnimationRow;
    if (row !== undefined) {
      this._engineDeclarationOptions = {};
      this._engineHandle = this._surface._frameTransitions.animationTrackHandle(row.animation);
      return;
    }
    this._engineHandle.declare(this._surface.currentTime);
  }
}
installCSSAnimationBindings({}, CSSAnimation.prototype);

// A CSS transition (css-transitions-2 §6.1): the Web Animations object of a
// transition of the render surface's frame surface
// (frame-transitions.watpart), which created its animation record and
// declares, controls and ends its engine track. `row` is the transition's
// row of frame_transitions_list with its target, property name, start and
// end values; `timing` its record's timing.
export class CSSTransition extends Animation {
  constructor(surface, row, timing) {
    super(surface, row.target, [], timing, { coreRecord: row.animation, transitionRow: row });
    this._transitionProperty = row.propertyName;
    this._transitionGeneration = row.generation;
    // A declared transition has started; a pending one starts at the
    // frame that declares it.
    if (!this._timelinePending) this._resolveReady(this);
    if (this._value(ANIMATION_VALUE_PLAY_STATE) === ANIMATION_PLAY_STATE_FINISHED) this._resolveFinished(this);
  }
  // The frame surface applies a transition of a property that computed
  // resolution owns (font-size) itself.
  _setDependencyEffects() {}
  // Its effect is the frame surface's transition entry.
  get _effectEntry() { return true; }
  _timelineValue() { return "auto"; }
  // The frame surface runs the track: the first handle is its; a change of
  // time, rate or direction declares the track again there.
  _replaceEngineHandle() {
    const row = this._engineDeclarationOptions.transitionRow;
    if (row !== undefined) {
      this._engineDeclarationOptions = {};
      this._engineHandle = this._surface._frameTransitions.trackHandle(row.animation);
      return;
    }
    this._engineHandle.declare(this._surface.currentTime);
  }
  // The frame surface keeps the transition while it runs.
  _leaveHost() {}
  _rejoinHost() {}
}
installCSSTransitionBindings({}, CSSTransition.prototype);
// Each interface prototype's class string (Web IDL §3.7.3).
for (const [name, Interface] of Object.entries({ Animation, CSSAnimation, CSSTransition })) {
  Object.defineProperty(Interface.prototype, Symbol.toStringTag, { value: name, configurable: true });
}

// `target` is an element or a pseudo-element-target.js identity.
export function createDOMAnimation(surface, target, keyframes, timing, engineDeclarationOptions = {}) {
  return new Animation(surface, target, keyframes, timing, engineDeclarationOptions);
}

function compositeClass(animation) {
  return animation instanceof CSSTransition ? ORDER.TRANSITION : animation instanceof CSSAnimation ? ORDER.CSS_ANIMATION : ORDER.SCRIPT;
}
// Web Animations composite order as Chrome orders getAnimations()
// (animation_composite_order).
function sortInCompositeOrder(animations) {
  if (animations.length < 2) return animations;
  const native = animations[0]._element._domCore;
  const properties = animations.map((animation) => native.input(String(animation._transitionProperty ?? "")));
  const rows = native.exports.abi_allocate(animations.length * ORDER.SIZE);
  const view = new DataView(native.refreshBytes().buffer);
  for (let index = 0; index < animations.length; index++) {
    const animation = animations[index];
    const row = rows + index * ORDER.SIZE;
    view.setBigUint64(row + ORDER.ELEMENT, BigInt(animation._element._coreHandle ?? 0n), true);
    view.setUint32(row + ORDER.PSEUDO, PSEUDO_ELEMENT_NAMES.indexOf(animation._pseudoElement), true);
    view.setUint32(row + ORDER.CLASS, compositeClass(animation), true);
    view.setInt32(row + ORDER.NAME_POSITION, animation._cssListIndex ?? -1, true);
    view.setFloat64(row + ORDER.SEQUENCE, Number(animation._sequence), true);
    view.setFloat64(row + ORDER.GENERATION, Number(animation._transitionGeneration), true);
    view.setUint32(row + ORDER.PROPERTY_POINTER, properties[index][0], true);
    view.setUint32(row + ORDER.PROPERTY_LENGTH, properties[index][1], true);
  }
  const count = native.status("animation_composite_order", rows, animations.length);
  const order = count === 0 ? null : native.output("animation_composite_order");
  const sorted = Array.from({ length: count }, (_, index) => animations[order.getUint32(index * U32, true)]);
  for (let index = 0; index < count; index++) animations[index] = sorted[index];
  return animations;
}

// An animation getAnimations() reports (animation_reported). A transition
// fills backwards, so its end leaves it out.
function reportedAnimation(animation) {
  return animation._core.status("animation_reported", animation._animationId,
    ...animation._core.input(String(animation._timing.fill))) !== 0;
}

// The animations of `element`; with `subtree` also those of its ::before
// and ::after and of its descendants and theirs (Web Animations 1 §6.6).
function animationsForElement(animations, element, subtree) {
  return sortInCompositeOrder(animations.filter((animation) => {
    if (!reportedAnimation(animation)) return false;
    if (animation._element === element) return subtree || !animation._pseudoElement;
    if (!subtree) return false;
    for (
      let node = animation._element.parentElement;
      node;
      node = node.parentElement
    ) {
      if (node === element) return true;
    }
    return false;
  }));
}

// document.getAnimations(): the animations of every element of the
// document, from the surface that owns each element (the primary surface
// of its root) or the document's pending timeline. Each surface updates
// its style first, as the element form does.
export function documentAnimations(document) {
  const lists = [];
  for (const surface of document._liveRenderSurfaces ?? []) {
    if (surface._shutdown || surface._root._renderSurface !== surface) continue;
    surface._applyStyleChange();
    lists.push(surface._frameTransitions.reportAnimations(null, false));
  }
  const pending = pendingAnimationTimelines.get(document);
  if (pending !== undefined) {
    lists.push(pending._animations.filter((animation) =>
      reportedAnimation(animation) && animation._element.isConnected && animation._element.ownerDocument === document));
  }
  // Each surface lists its animations in composite order; the lists of
  // several sources take that order together.
  const sources = lists.filter((list) => list.length > 0);
  return sources.length <= 1 ? sources[0] ?? [] : sortInCompositeOrder(sources.flat());
}


// `element.animate()` does not require a render surface: the Web Animations
// API has none of that, and a host that builds a whole animating document
// before rendering it must not lose the document to an exception. Until a
// surface claims the element, its animations live on this per-document
// timeline, which has no clock: each one holds at its current time the way a
// play-pending animation does in Chrome, and the surface that adopts the
// element resolves their start times on its next frame
// (DOMRenderSurface._adoptPendingAnimations and frame_css_animations_finished).
const pendingAnimationTimelines = new WeakMap();
const detachedAnimationTimelines = new WeakMap();

// An animation on a timeline without a renderer, or a removed one, has a
// deferred binding as its engine handle, which queues the host's commands
// natively; the frame that resolves a pending animation's start time, and
// persist() on a removed one, declare the real track from the core's own
// state, so this is never reached.
function declareWithoutRenderer() {
  throw new Error("a pending animation has no renderer to declare against");
}

class PendingAnimationTimeline {
  constructor(clock = null) {
    this._clock = clock;
    this._animations = [];
    this._animationsByElement = new Map();
    // _applyActions writes this slot while cancelling through the engine.
    this._animationCancelingThroughEngine = null;
  }
  get currentTime() {
    return this._clock?.currentTime ?? 0;
  }
  _createAnimation(element, keyframes, options) {
    const target = animationTargetOf(element, options !== null && typeof options === "object" ? options.pseudoElement : undefined);
    const animation = createDOMAnimation(this, target, keyframes, options, { timelinePending: true });
    this._adoptAnimation(animation);
    return animation;
  }
  _adoptAnimation(animation) {
    this._animations.push(animation);
    const forElement = this._animationsByElement.get(animation._element);
    if (forElement === undefined) {
      this._animationsByElement.set(animation._element, [animation]);
    } else {
      forElement.push(animation);
    }
  }
  _animationsForElement(element, subtree) {
    return animationsForElement(this._animations, element, subtree);
  }
  // No style update runs on a timeline without a renderer: the surface
  // that adopts the element brings its CSS animations up to date.
  _applyStyleChange() {}
  // A timeline without a renderer has no frame to send events in: an
  // animation's finish and cancel events wait on it for the surface that
  // adopts its element (DOMRenderSurface._adoptPendingAnimations).
  _queuePlaybackEvent(animation, type, currentTime) {
    (animation._heldPlaybackEvents ??= []).push({ type, currentTime });
  }
  _removeAnimation(animation) {
    const index = this._animations.indexOf(animation);
    if (index >= 0) this._animations.splice(index, 1);
    const forElement = this._animationsByElement.get(animation._element);
    const elementIndex = forElement?.indexOf(animation) ?? -1;
    if (elementIndex >= 0) forElement.splice(elementIndex, 1);
    if (forElement?.length === 0) {
      this._animationsByElement.delete(animation._element);
    }
  }
  _restoreAnimation(animation) {
    if (!this._animations.includes(animation)) this._adoptAnimation(animation);
  }
  // Nothing renders yet; the adopting surface schedules the first frame.
  _scheduleAnimationFrame() {}
  // An animation on this timeline waits for the surface that adopts its
  // element, with a timeline or without one.
  _suspendTimeline() {}
  _resumeTimeline() {}
  // Without a renderer, an animation's effect has no track to declare yet,
  // nor a provisional one.
  _declareAnimation() { return deferAnimationBinding(declareWithoutRenderer).handle; }
  _takeAnimationsFor(element) {
    const taken = this._animationsByElement.get(element);
    if (taken === undefined) return null;
    this._animationsByElement.delete(element);
    for (const animation of taken) {
      const index = this._animations.indexOf(animation);
      if (index >= 0) this._animations.splice(index, 1);
    }
    return taken;
  }
}

// The `animate`/`getAnimations` binding hook: the element's live surface owns
// its animations, and its document's pending timeline holds them until one
// does.
export function elementAnimationHost(element, surface) {
  if (surface) return surface;
  const detached = detachedAnimationTimelines.get(element);
  if (detached !== undefined) return detached;
  const owner = element.ownerDocument ?? element;
  let timeline = pendingAnimationTimelines.get(owner);
  if (timeline === undefined) {
    timeline = new PendingAnimationTimeline();
    pendingAnimationTimelines.set(owner, timeline);
  }
  return timeline;
}

// The animations a surface must adopt as it claims `node`, or null.
export function takePendingAnimations(node) {
  const detached = detachedAnimationTimelines.get(node);
  const detachedAnimations = detached?._takeAnimationsFor(node) ?? null;
  detachedAnimationTimelines.delete(node);
  const timeline = pendingAnimationTimelines.get(node.ownerDocument ?? node);
  const pending = timeline?._takeAnimationsFor(node) ?? null;
  if (detachedAnimations === null) return pending;
  if (pending === null) return detachedAnimations.sort((first, second) => first._sequence - second._sequence);
  return [...pending, ...detachedAnimations].sort((first, second) => first._sequence - second._sequence);
}
