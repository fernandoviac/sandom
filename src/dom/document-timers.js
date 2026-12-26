// The page timers of one document on the document's clock (HTML Standard,
// §8.7 "Timers"; docs/specifications/host-boundary.md, "Classic-script session").
//
// The document owns its timer ids and its map of active timers. A timer's
// due time is on the document clock (src/dom/document-clock.js), the one
// clock the page reads, so an injected clock gives exact due times.
//
// Nothing here polls. Sandom learns that the clock advanced from events:
// - every frame of the surface that drives the document (a loop frame,
//   renderNow, tick, a capture sample) runs the timers due by its time
//   before its rendering steps (DOMRenderSurface._advanceDocumentClock);
// - on an injected clock, while no running surface drives the document, a
//   pending timer keeps a frame of the clock's own frame source requested,
//   and that frame runs the timers due by its time; while one does, the
//   surface keeps its frame requested instead;
// - on the host's real clock, one host timer is armed for the earliest due
//   time.
// A timer that is due enters the document's task queue, after the timers
// due before it and after the timers due at the same time that were set
// before it.
//
// The timer table, the due order, the nesting clamp and the choice of the
// wait are in core/dom/frame-clock.watpart; this binding keeps the
// callbacks and performs the host timer, frame and task queue effects.
import { hostClearTimeout, hostSetTimeout } from "../host-clock.js";
import { sharedDomCore as core } from "../dom-wasm/core.js";
import { layoutConstant } from "../wasm/layout-table.js";
import { timeControlOfClock } from "./time-control.js";

const hostTimers = Object.freeze({ setTimer: hostSetTimeout, clearTimer: hostClearTimeout });

const ARM_DISARM = layoutConstant("FRAME_TIMERS_ARM_DISARM");
const ARM_HOST_TIMER = layoutConstant("FRAME_TIMERS_ARM_HOST_TIMER");
const ARM_DRIVER = layoutConstant("FRAME_TIMERS_ARM_DRIVER");
const ARM_FRAME = layoutConstant("FRAME_TIMERS_ARM_FRAME");
const TIMER_DUE = layoutConstant("FRAME_TIMERS_STATE_DUE");
const TIMER_QUEUED = layoutConstant("FRAME_TIMERS_STATE_QUEUED");
const TIMER_PENDING = layoutConstant("FRAME_TIMERS_STATE_PENDING");
const END_FORGET = layoutConstant("FRAME_TIMERS_END_FORGET");
const END_REPEAT = layoutConstant("FRAME_TIMERS_END_REPEAT");
const CLEAR_REARM = layoutConstant("FRAME_TIMERS_CLEAR_REARM");
const DUE = Object.freeze(Object.fromEntries(["SIZE", "ID", "SEQUENCE"]
  .map((name) => [name, layoutConstant(`FRAME_TIMERS_DUE_${name}`)])));
const PENDING = Object.freeze(Object.fromEntries(["SIZE", "ID", "REPEAT", "DUE", "TIMEOUT"]
  .map((name) => [name, layoutConstant(`FRAME_TIMERS_PENDING_${name}`)])));

// The 4-byte output of $operation: frame_timers_set, frame_timers_repeat
// or frame_timers_clear.
function outputWord(operation) {
  return core.output(operation).getInt32(0, true);
}

export class DocumentTimers {
  // `clock` is the document's clock. `enqueue(task)` appends a task to the
  // document's task queue and returns a promise that settles when the task
  // has run or the queue is dropped. `host` ({ setTimer, clearTimer }) arms
  // the host timer of the real clock.
  constructor(document, clock, enqueue, host = hostTimers) {
    this.document = document;
    this.clock = clock;
    this.enqueue = enqueue;
    this.host = host;
    this.handle = core.status("frame_timers_create");
    // Each active timer's task and its handler as the page gave it (a
    // function, or a string of script source).
    this.callbacks = new Map();
    this.lastQueued = null;
    this.hostTimer = null;
    this.frameRequest = null;
    this.released = false;
    // The time control of the page, when the clock is one's
    // (src/dom/time-control.js). While it holds the timers, a due timer
    // waits; while it holds the clock, no timer becomes due, and the
    // timers ask for no frame. A step's frame runs the due timers: the
    // frame of the surface that drives the document, or without one a frame
    // of the clock (followStep).
    this.timeControl = timeControlOfClock(clock.source.now);
    this.stepping = false;
    this.followTimeControl = () => this.armClock();
    this.followStep = () => this.stepFrame();
    this.timeControl?.addEventListener("change", this.followTimeControl);
    this.timeControl?.addEventListener("step", this.followStep);
  }

  // Whether a due timer waits for the time control's release or step
  // (time_control_timers_wait, stage 0).
  timersHeld() {
    return this.timeControl !== null && core.exports.time_control_timers_wait(this.timeControl.heldCode, 0, this.stepping ? 1 : 0) === 1;
  }

  // Whether the timers ask for no frame (stage 1).
  waitsForTimeControl() {
    return this.timeControl !== null && core.exports.time_control_timers_wait(this.timeControl.heldCode, 1, this.stepping ? 1 : 0) === 1;
  }

  // The document's time now.
  now() {
    return this.clock.now();
  }

  // The surface that drives the document, its frames running or its
  // capture sampling, or null.
  framingDriver() {
    const driver = this.document._componentRenderSurface ?? null;
    return driver !== null && driver._drivesDocumentClock() && driver._framesAdvanceDocumentClock()
      ? driver
      : null;
  }

  // The driving surface started, stopped, changed or captures: the pending
  // timers wait for the frames that now advance the clock.
  driverChanged() {
    this.disarm();
    this.armClock();
  }

  get hasPending() {
    return !this.released && (this.state() & TIMER_PENDING) !== 0;
  }

  // The document time at which the earliest pending timeout is due, or
  // Infinity (frame_timers_next_timeout_due). Intervals never end, so they
  // do not count.
  get nextTimeoutTime() {
    return this.released ? Infinity : core.status("frame_timers_next_timeout_due", this.handle);
  }

  // The pending timers in due order (frame_timers_pending), for a tool
  // that shows them: `{ id, repeat, due, timeout, handler }`, `due` on the
  // document's clock, `handler` the function or the script source that the
  // page gave.
  pending() {
    if (this.released) return [];
    const count = core.status("frame_timers_pending", this.handle);
    const view = count === 0 ? null : core.output("frame_timers_pending");
    return Array.from({ length: count }, (_, index) => {
      const at = index * PENDING.SIZE;
      const id = view.getInt32(at + PENDING.ID, true);
      return Object.freeze({
        id,
        repeat: view.getInt32(at + PENDING.REPEAT, true) === 1,
        due: view.getFloat64(at + PENDING.DUE, true),
        timeout: view.getFloat64(at + PENDING.TIMEOUT, true),
        handler: this.callbacks.get(id).handler,
      });
    });
  }

  // The timer table's state (frame_timers_state); `now`, when given, also
  // asks whether the next pending timer is due.
  state(now = -Infinity) {
    return core.status("frame_timers_state", this.handle, now);
  }

  hasDue() {
    return (this.state() & TIMER_PENDING) !== 0 && (this.state(this.now()) & TIMER_DUE) !== 0;
  }

  // The document's clock advanced: the timers due by now run, those already
  // in the task queue included, and so do the timers they set that are due
  // by then. Null when there is none; otherwise a promise that settles after
  // they ran.
  // A step of the time control (`step`) runs the due timers while they
  // are held.
  advance(step = false) {
    if (this.released) return null;
    if (!step && this.timersHeld()) return null;
    if ((this.state() & TIMER_QUEUED) === 0 && !this.hasDue()) return null;
    return this.runDue(step);
  }

  async runDue(step = false) {
    this.stepping = step;
    try {
      while (!this.released) {
        if (this.hasDue()) this.releaseDue();
        if ((this.state() & TIMER_QUEUED) === 0) return;
        await this.lastQueued;
      }
    } finally {
      this.stepping = false;
    }
  }

  // Moves every timer due by now into the document's task queue, in order.
  releaseDue() {
    if (this.released) return;
    // Held timers wait: their release asks for a frame (armClock), and the
    // frame's advance runs them in the order of their due times.
    if (this.timersHeld()) return;
    const count = core.status("frame_timers_take_due", this.handle, this.now());
    const view = count === 0 ? null : core.output("frame_timers_take_due");
    const due = Array.from({ length: count }, (_, index) =>
      [view.getInt32(index * DUE.SIZE + DUE.ID, true), view.getInt32(index * DUE.SIZE + DUE.SEQUENCE, true)]);
    for (const [id, sequence] of due) {
      this.lastQueued = this.enqueue(() => this.run(id, sequence)).then(() => {
        if (!this.released) core.status("frame_timers_task_done", this.handle);
      });
    }
    this.armClock();
  }

  // The timer's id was set: its task enters the queue now when it is due
  // now (a zero delay, after the timers due before it, as Chrome posts it),
  // else the clock waits for it.
  initialized(id, operation) {
    const dueNow = outputWord(operation) === 1;
    if (dueNow) this.releaseDue();
    else this.armClock();
    return id;
  }

  // The task of a timer. Its nesting level holds until the task's
  // microtask checkpoint has run (HTML, "clean up after running a
  // callback": the checkpoint is part of the timer's task), so a timer that
  // a promise continuation of the callback sets is nested too, as
  // `await new Promise((resolve) => setTimeout(resolve, 0))` in a loop.
  // Returns the task's end, which the task queue runs after that
  // checkpoint (scripts.js, runTasks).
  run(id, sequence) {
    if (this.released) return null;
    const outerLevel = core.status("frame_timers_run_begin", this.handle, id, sequence);
    if (outerLevel < 0) return null;
    const end = () => {
      if (this.released) return;
      const ending = core.status("frame_timers_run_end", this.handle, id, sequence, outerLevel);
      if (ending === END_FORGET) this.callbacks.delete(id);
      if (ending === END_REPEAT) {
        this.initialized(core.status("frame_timers_repeat", this.handle, id, outerLevel, this.now()), "frame_timers_repeat");
      }
    };
    try {
      this.callbacks.get(id).run();
    } catch (error) {
      end();
      throw error;
    }
    return end;
  }

  // A released table keeps giving ids; its timers never run.
  // `handler`, the function or the script source that the page gave, is
  // for pending().
  setTimer(callback, timeout, repeat, handler = callback) {
    if (this.released) {
      +timeout;
      return this.nextIdAfterRelease++;
    }
    const id = core.status("frame_timers_set", this.handle, +timeout, repeat ? 1 : 0, this.now());
    this.callbacks.set(id, { run: callback, handler });
    return this.initialized(id, "frame_timers_set");
  }

  // clearTimeout and clearInterval.
  clear(id) {
    if (this.released) return;
    const cleared = core.status("frame_timers_clear", this.handle, +id);
    if (cleared === 0) return;
    this.callbacks.delete(outputWord("frame_timers_clear"));
    if (cleared & CLEAR_REARM) this.armClock();
  }

  // Waits for the next event that advances the clock while a timer is
  // pending: a host timer for the real clock's earliest due time; for an
  // injected clock, a frame of the driving surface or of the clock itself.
  armClock() {
    if (this.released || this.waitsForTimeControl()) {
      this.disarm();
      return;
    }
    const real = this.clock.real;
    const driver = real ? null : this.framingDriver();
    const action = core.status(
      "frame_timers_arm",
      this.handle,
      real ? 1 : 0,
      this.hostTimer !== null ? 1 : 0,
      driver !== null ? 1 : 0,
      this.frameRequest !== null ? 1 : 0,
    );
    if (action === ARM_DISARM) {
      this.disarm();
    } else if (action === ARM_HOST_TIMER) {
      this.disarm();
      this.hostTimer = this.host.setTimer(() => {
        this.hostTimer = null;
        if (this.released) return;
        core.status("frame_timers_host_timer_ended", this.handle);
        this.releaseDue();
      }, core.status("frame_timers_host_delay", this.handle, this.now()));
    } else if (action === ARM_DRIVER) {
      this.disarm();
      driver._schedule();
    } else if (action === ARM_FRAME) {
      // The frame's callback returns the promise of the timers it runs, as a
      // surface's frame callback returns its frame's.
      this.frameRequest = this.clock.requestFrame((time) => {
        this.frameRequest = null;
        this.clock.hold(time);
        const running = this.advance();
        this.armClock();
        return running;
      });
    }
  }

  // A step of the time control while no surface drives the document: a
  // frame of the clock at the step's time runs the timers due by then.
  stepFrame() {
    if (this.released || this.framingDriver() !== null || !this.hasPending) return;
    this.disarm();
    this.frameRequest = this.clock.requestFrame((time) => {
      this.frameRequest = null;
      this.clock.hold(time);
      const running = this.advance(true);
      this.armClock();
      return running;
    });
  }

  disarm() {
    if (this.hostTimer !== null) {
      this.host.clearTimer(this.hostTimer);
      this.hostTimer = null;
      if (!this.released) core.status("frame_timers_host_timer_ended", this.handle);
    }
    if (this.frameRequest !== null) {
      this.clock.cancelFrame(this.frameRequest);
      this.frameRequest = null;
    }
  }

  release() {
    if (this.released) return;
    this.disarm();
    this.released = true;
    this.timeControl?.removeEventListener("change", this.followTimeControl);
    this.timeControl?.removeEventListener("step", this.followStep);
    this.nextIdAfterRelease = core.status("frame_timers_release", this.handle);
    this.callbacks.clear();
  }
}
