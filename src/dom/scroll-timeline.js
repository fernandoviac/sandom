import { layoutRootOf } from "./geometry.js";
// The axis codes of scroll_timeline_facts.
const TIMELINE_AXES = Object.freeze(["block", "inline", "x", "y"]);
const TIMELINE_KIND_VIEW = 2;
const TIMELINE_CONSTRUCTION = Symbol("ScrollTimeline construction");

// The facts of the timeline that `value` (an animation-timeline item or a
// timeline option) names for `element`, in the element's live geometry
// (scroll_timeline_facts): its kind, axis, source, subject and progress.
function timelineFacts(element, value) {
  const core = element._domCore;
  const descriptor = core.status("scroll_timeline_parse", element._coreHandle, ...core.input(value), 1);
  if (!descriptor) return null;
  try {
    // The kind of the value, and its facts in the geometry of the last
    // frame that the element's surface presented: a progress timeline
    // takes its scroll position at the frame's update of the timelines
    // (Scroll-driven Animations 1, 2.1), and is inactive before a frame.
    const named = core.status("scroll_timeline_kind", descriptor);
    const owner = element._renderSurface?._scrollOwner;
    const geometry = owner === undefined ? 0n : core.handle("scroll_owner_presented", owner);
    if (geometry === 0n) {
      return { kind: named === TIMELINE_KIND_VIEW ? TIMELINE_KIND_VIEW : 1, axis: TIMELINE_AXES[0], source: null, subject: null,
        progress: null, startOffset: null, endOffset: null };
    }
    core.status("scroll_timeline_facts", descriptor, geometry, layoutRootOf(element)._coreHandle);
    const view = core.output("scroll_timeline_facts");
    const node = (offset) => {
      const nodeHandle = view.getBigUint64(offset, true);
      return nodeHandle === 0n ? null : core.wrapperFor(nodeHandle);
    };
    const number = (at) => {
      const value = view.getFloat64(at, true);
      return Number.isNaN(value) ? null : value;
    };
    return {
      kind: view.getUint32(0, true),
      axis: TIMELINE_AXES[view.getUint32(4, true)],
      source: node(8),
      subject: node(16),
      progress: number(24),
      startOffset: number(32),
      endOffset: number(40),
    };
  } finally {
    core.status("scroll_timeline_release", descriptor);
  }
}

// A percentage (CSS Typed OM 1, CSSUnitValue): the current time of a
// progress-based timeline. Sandom has no other part of the Typed OM: the
// object carries its value and unit only.
export class CSSUnitValue {
  #value;
  #unit;
  constructor(token, value, unit) {
    if (token !== TIMELINE_CONSTRUCTION) throw new TypeError("Illegal constructor");
    this.#value = value;
    this.#unit = unit;
  }
  get value() { return this.#value; }
  get unit() { return this.#unit; }
  static {
    Object.defineProperty(this.prototype, Symbol.toStringTag, { value: "CSSUnitValue", configurable: true });
  }
}

const TIMELINE_OPTION_AXES = new Set(TIMELINE_AXES);
// The axis option of a timeline's constructor, block by default.
function axisOption(Interface, axis) {
  if (axis === undefined) return "block";
  const text = String(axis);
  if (!TIMELINE_OPTION_AXES.has(text)) {
    throw new TypeError(`${Interface}: the axis ${JSON.stringify(text)} is not block, inline, x or y`);
  }
  return text;
}
// An element option of a timeline's constructor: an element, or null.
function elementOption(Interface, member, value) {
  if (value === null || value === undefined) return value ?? null;
  if (value?.nodeType !== 1) throw new TypeError(`${Interface}: the ${member} ${Object.prototype.toString.call(value)} is not an Element`);
  return value;
}

// The scroll progress timeline of an animation on scroll() or on a name
// that scroll-timeline-name declares (Scroll-driven Animations 1, 2.2.2),
// or of `new ScrollTimeline({ source, axis })` (2.2.1): a timeline value
// of its element, whose source, axis and current time follow the last
// frame's geometry. A constructed one is `scroll(self <axis>)` of its
// source; without a source member it is the document's scroller,
// `scroll(root <axis>)` of the element of the animation that takes it,
// and its source is null until then.
export class ScrollTimeline {
  #element;
  #value;
  constructor(options = {}, element = null, value = "") {
    if (options === TIMELINE_CONSTRUCTION) {
      this.#element = element;
      this.#value = value;
      return;
    }
    const axis = axisOption("ScrollTimeline", options?.axis);
    const source = options?.source;
    this.#element = elementOption("ScrollTimeline", "source", source);
    this.#value = source === undefined ? `scroll(root ${axis})` : `scroll(self ${axis})`;
    this._withoutSource = source === null;
  }
  // The timeline value and its element for animation `animation` that
  // takes this timeline: null without an element (a source of null).
  _timelineFor(animation) {
    if (this._withoutSource) return null;
    return { element: this.#element ?? animation._element, value: this.#value };
  }
  // An animation took the timeline: a timeline of the document's scroller
  // reads its facts with that animation's element.
  _bind(element) {
    this.#element ??= element;
  }
  _facts() {
    const element = this._withoutSource ? null : this.#element;
    return (element === null ? null : timelineFacts(element, this.#value)) ??
      { kind: 0, axis: TIMELINE_AXES[0], source: null, subject: null, progress: null, startOffset: null, endOffset: null };
  }
  get source() { return this._facts().source; }
  get axis() { return this._facts().axis; }
  // The scroll progress as a percentage, null while the timeline is
  // inactive (Scroll-driven Animations 1, 2.1).
  get currentTime() {
    const { progress } = this._facts();
    return progress === null ? null : new CSSUnitValue(TIMELINE_CONSTRUCTION, progress * 100, "percent");
  }
  static {
    Object.defineProperty(this.prototype, Symbol.toStringTag, { value: "ScrollTimeline", configurable: true });
  }
}

// The view progress timeline of an animation on view() or on a name that
// view-timeline-name declares (Scroll-driven Animations 1, 3.3.2), or of
// `new ViewTimeline({ subject, axis, inset })` (3.3.1): `view(<axis>
// <inset>)` of its subject.
export class ViewTimeline extends ScrollTimeline {
  constructor(options = {}, element = null, value = "") {
    if (options === TIMELINE_CONSTRUCTION) {
      super(TIMELINE_CONSTRUCTION, element, value);
      return;
    }
    const axis = axisOption("ViewTimeline", options?.axis);
    const subject = elementOption("ViewTimeline", "subject", options?.subject);
    const inset = options?.inset === undefined ? "auto"
      : Array.isArray(options.inset) ? options.inset.map(String).join(" ") : String(options.inset);
    super(TIMELINE_CONSTRUCTION, subject, `view(${axis} ${inset})`);
    this._withoutSource = subject === null;
  }
  get subject() { return this._facts().subject; }
  // The scroll positions at 0% and 100% progress as lengths in px from the
  // scroll origin (Scroll-driven Animations 1, 3.3.2), null while the
  // timeline is inactive.
  get startOffset() { return pixels(this._facts().startOffset); }
  get endOffset() { return pixels(this._facts().endOffset); }
  static {
    Object.defineProperty(this.prototype, Symbol.toStringTag, { value: "ViewTimeline", configurable: true });
  }
}

// A length in px as a CSSUnitValue, null for none.
function pixels(value) {
  return value === null ? null : new CSSUnitValue(TIMELINE_CONSTRUCTION, value, "px");
}

const progressTimelines = new WeakMap();

// The timeline object of `animation`, whose timeline value `value` names a
// scroll or view progress timeline: one object while the value holds, a
// ViewTimeline when the value names a view progress timeline.
export function progressTimeline(animation, value) {
  const held = progressTimelines.get(animation);
  if (held !== undefined && held.value === value) return held.timeline;
  const element = animation._element;
  const kind = timelineFacts(element, value)?.kind ?? 0;
  const Timeline = kind === TIMELINE_KIND_VIEW ? ViewTimeline : ScrollTimeline;
  const timeline = new Timeline(TIMELINE_CONSTRUCTION, element, value);
  progressTimelines.set(animation, { value, timeline });
  return timeline;
}
