// The time control of the live documents of a page (plans/PLAN-freeze-time.md).
//
// A page that creates its documents and their surfaces on `control.clock`
// can hold and release the kinds of time-driven work of those documents,
// one kind at a time, and step them one frame at a time:
//
//   clock             the document clock: performance.now(), Date, event
//                     time stamps, document.timeline, and with them every
//                     animation, transition, caret blink and smooth scroll,
//                     which Sandom computes from the clock's time
//   timers            setTimeout and setInterval callbacks
//   animation-frames  requestAnimationFrame callbacks
//   frames            the rendering update and the presentation of a frame
//
// Input is no kind: event dispatch, event handlers, DOM changes, mutation
// observers and microtasks run while every kind is held.
//
// While held, a kind's work waits, and its release does the waiting work:
// the timers that became due run in the order of their due times, the
// waiting animation frame callbacks run at the next frame, and the next
// frame presents every DOM change made while frames were held. A held clock
// gives the time of its hold; its release continues from that time, so the
// held interval does not exist for the document.
//
// The document and its render surfaces find the control through the
// clock's `now` (timeControlOfClock), so a page gives the clock as it gives
// any injected clock: `{ ...control.clock }` in the options of
// createSandomDOM, renderComponent or createRenderSurface.
//
// The rules (which frame holds a kind, the frame work that held kinds keep
// from requesting a frame, the clock's time) are in
// core/dom/time-control.watpart; this binding keeps the held set and the
// clock's numbers, the host's frame requests, and the events.
import { hostTimeOrigin } from "../host-clock.js";
import { sharedDomCore as core } from "../dom-wasm/core.js";
import { layoutConstant } from "../wasm/layout-table.js";
import { realClockSource } from "./document-clock.js";

// The host's Event, taken when the module loads: a component session
// installs the page's DOM globals in the realm that runs it, such as a
// worker, and the control's listeners belong to the host.
const HostEvent = globalThis.Event;

// The kinds by their names, and their bits in the core's held set.
const KIND_CODES = Object.freeze({
  clock: layoutConstant("TIME_KIND_CLOCK"),
  timers: layoutConstant("TIME_KIND_TIMERS"),
  "animation-frames": layoutConstant("TIME_KIND_ANIMATION_FRAMES"),
  frames: layoutConstant("TIME_KIND_FRAMES"),
});
export const TIME_KINDS = Object.freeze(Object.keys(KIND_CODES));

const controlsByNow = new WeakMap();

// The time control whose clock `now` is, or null.
export function timeControlOfClock(now) {
  return controlsByNow.get(now) ?? null;
}

// The code of one kind name (an enum conversion of the API's argument).
const kindCode = (kind, method) => {
  const code = Object.hasOwn(KIND_CODES, kind) ? KIND_CODES[kind] : undefined;
  if (code === undefined) throw new RangeError(`TimeControl.${method}: ${JSON.stringify(kind)} is no kind; the kinds are ${TIME_KINDS.join(", ")}.`);
  return code;
};

const kindsCode = (kinds, method) => {
  if (!Array.isArray(kinds) || kinds.length === 0) {
    throw new RangeError(`TimeControl.${method}: ${JSON.stringify(kinds)} is not a list of kinds; give one or more of ${TIME_KINDS.join(", ")}.`);
  }
  return kinds.reduce((code, kind) => code | kindCode(kind, method), 0);
};

class TimeControl extends EventTarget {
  // The held set, as the core's bits.
  #held = 0;
  #frameInterval;
  #source;
  // The clock's numbers: the time of its hold, the host time less the held
  // intervals, and the last time it gave.
  #heldTime = 0;
  #offset = 0;
  #lastTime = -Infinity;
  #stepSequence = 0;
  // The frames of the document: each frame the clock delivered at a later
  // time than the one before (time_control_frame_count).
  #frameCount = 0;
  #lastFrameTime = -Infinity;
  #frameRequests = new Map();
  #nextFrameRequest = 1;

  constructor(frameInterval, source) {
    super();
    if (!(frameInterval > 0) || !Number.isFinite(frameInterval)) {
      throw new RangeError(`createTimeControl: frameInterval is ${frameInterval}; give a number of milliseconds above 0.`);
    }
    if (typeof source?.now !== "function" || typeof source.requestFrame !== "function" || typeof source.cancelFrame !== "function") {
      throw new TypeError("createTimeControl: source takes { now, requestFrame, cancelFrame }, the host's clock and display frames.");
    }
    this.#frameInterval = frameInterval;
    this.#source = source;
    const now = () => this.#now(this.#source.now());
    this.clock = Object.freeze({
      now,
      requestFrame: (callback) => this.#requestFrame(callback),
      cancelFrame: (request) => this.#cancelFrame(request),
      timeOrigin: source.timeOrigin ?? hostTimeOrigin,
    });
    controlsByNow.set(now, this);
  }

  /** The held kinds, a frozen list in the order of TIME_KINDS. */
  get held() {
    return Object.freeze(TIME_KINDS.filter((kind) => this.holds(KIND_CODES[kind])));
  }

  /** The core's bits of the held kinds, for the document and its surfaces. */
  get heldCode() {
    return this.#held;
  }

  /** The milliseconds that a step moves a held clock. */
  get frameInterval() {
    return this.#frameInterval;
  }

  /** The frames of the documents so far: the frames the clock delivered, each at a later time. */
  get frameCount() {
    return this.#frameCount;
  }

  /** The number of steps so far: a surface runs one frame for each. */
  get stepSequence() {
    return this.#stepSequence;
  }

  /** Whether `kind` is held. */
  isHeld(kind) {
    return this.holds(kindCode(kind, "isHeld"));
  }

  /** Whether a frame holds the kind of core bit `code`; a step's frame (`step`) holds none. */
  holds(code, step = false) {
    return core.exports.time_control_holds(this.#held, code, step ? 1 : 0) === 1;
  }

  /** Holds `kinds`; a kind already held stays held. */
  hold(kinds) {
    const code = kindsCode(kinds, "hold");
    if (!this.holds(KIND_CODES.clock) && (code & KIND_CODES.clock) !== 0) this.#heldTime = this.#now(this.#source.now());
    this.#held |= code;
    this.dispatchEvent(new HostEvent("change"));
  }

  /** Releases `kinds`; a kind not held stays released. */
  release(kinds) {
    const code = kindsCode(kinds, "release");
    if (this.holds(KIND_CODES.clock) && (code & KIND_CODES.clock) !== 0) {
      this.#offset = core.exports.time_control_release_offset(this.#source.now(), this.#heldTime);
      this.#lastTime = this.#heldTime;
    }
    this.#held &= ~code;
    this.dispatchEvent(new HostEvent("change"));
  }

  /** Holds every kind. */
  freeze() {
    this.hold([...TIME_KINDS]);
  }

  /** Releases every kind. */
  continue() {
    this.release([...TIME_KINDS]);
  }

  /**
   * One frame of the held kinds: a held clock moves by `frameInterval`, and
   * each surface on the clock runs one frame with every kind released.
   */
  step() {
    const time = core.exports.time_control_step(this.#held, this.holds(KIND_CODES.clock) ? 1 : 0, this.#heldTime, this.#frameInterval);
    if (Number.isNaN(time)) throw new Error("TimeControl.step: no kind is held; hold one or more kinds first.");
    this.#heldTime = time;
    this.#stepSequence += 1;
    this.dispatchEvent(new HostEvent("step"));
  }

  /**
   * One frame at document time `time`, such as a timer's due time or the
   * end of an animation: a held clock moves to `time` (or stays when
   * `time` is not after its time), and each surface on the clock runs one
   * frame with every kind released, so the work due by then runs.
   */
  stepTo(time) {
    if (!Number.isFinite(time)) throw new RangeError(`TimeControl.stepTo: ${time} is no document time; give a finite number of milliseconds.`);
    const clockHeld = this.holds(KIND_CODES.clock);
    const now = clockHeld ? this.#heldTime : this.#now(this.#source.now());
    const stepTime = core.exports.time_control_step_to(this.#held, clockHeld ? 1 : 0, now, time);
    if (Number.isNaN(stepTime)) {
      throw new Error(this.#held === 0
        ? "TimeControl.stepTo: no kind is held; hold one or more kinds first."
        : `TimeControl.stepTo: the clock runs at ${now} ms and reaches ${time} ms on its own; hold the clock to step to a later time.`);
    }
    if (clockHeld) this.#heldTime = stepTime;
    this.#stepSequence += 1;
    this.dispatchEvent(new HostEvent("step"));
  }

  #now(hostTime) {
    const clockHeld = this.holds(KIND_CODES.clock) ? 1 : 0;
    this.#lastTime = core.exports.time_control_now(clockHeld, this.#heldTime, hostTime, this.#offset, this.#lastTime);
    return this.#lastTime;
  }

  // The host's display frames, at the document time of the frame.
  #requestFrame(callback) {
    const request = this.#nextFrameRequest++;
    const host = this.#source.requestFrame((hostTime) => {
      this.#frameRequests.delete(request);
      const time = this.#now(hostTime);
      const counted = this.#frameCount;
      this.#frameCount = core.exports.time_control_frame_count(counted, this.#lastFrameTime, time);
      this.#lastFrameTime = time;
      const result = callback(time);
      if (this.#frameCount === counted) return result;
      // `frame` follows the frame's work, so a listener reads the frame
      // as it ran, such as the changes that it presented.
      const dispatchFrame = () => this.dispatchEvent(new HostEvent("frame"));
      if (typeof result?.then === "function") result.then(dispatchFrame, dispatchFrame);
      else dispatchFrame();
      return result;
    });
    this.#frameRequests.set(request, host);
    return request;
  }

  #cancelFrame(request) {
    const host = this.#frameRequests.get(request);
    if (host === undefined) return;
    this.#frameRequests.delete(request);
    this.#source.cancelFrame(host);
  }
}

/** The core bit of `kind`, for the document and its surfaces. */
export function timeKindCode(kind) {
  return kindCode(kind, "timeKindCode");
}

/**
 * A time control: `{ clock, held, isHeld(kind), hold(kinds), release(kinds),
 * freeze(), continue(), step(), stepTo(time), frameInterval, stepSequence,
 * frameCount }`, an
 * EventTarget that dispatches `change` after hold and release, `step`
 * after a step, and `frame` after the work of a frame that moved
 * `frameCount`. `frameInterval` is the milliseconds of one step (default a
 * 60 Hz frame). `source`, `{ now, requestFrame, cancelFrame, timeOrigin }`,
 * is the host's clock and display frames that the control's clock follows
 * (default the host's real clock and animation frames).
 */
export function createTimeControl({ frameInterval = 1000 / 60, source = { ...realClockSource, timeOrigin: hostTimeOrigin } } = {}) {
  return new TimeControl(frameInterval, source);
}
