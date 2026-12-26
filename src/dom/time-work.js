// The time-driven work of a document that waits, for a tool that shows it,
// such as a time control's panel (sandom-ui's deck-time-inspector).
//
// It lives apart from time-control.js: it reads the document's log
// (document-operations.js), and the modules that the clock and the frames
// import (document-timers.js, render-surface.js) import time-control.js. An
// import of document-operations.js there closes a static import cycle
// through the scene renderer's top-level await, which a bundle cannot load
// (test/dom-core/module_graph_test.js).
import { documentUnpresentedHistory } from "./document-operations.js";

/**
 * The time-driven work of `document` that waits, for a tool that shows it
 * (a time control's panel):
 *
 * - `timers`: the pending setTimeout and setInterval timers in due order,
 *   each `{ id, repeat, due, timeout, handler }`, `due` on the document's
 *   clock;
 * - `animationFrameCallbacks`: the requestAnimationFrame callbacks that
 *   wait for a frame, each `{ identifier, callback }`;
 * - `animations`: the running and paused animations of
 *   document.getAnimations(), each `{ animation, end }`, `end` the
 *   document time at which a running animation ends, or Infinity for one
 *   that repeats without end, runs backwards or is paused;
 * - `unpresented`: the changes and the input that no frame has shown yet
 *   (documentUnpresentedHistory), such as the DOM changes that wait while
 *   the frames are held. It reads the document's log when it is read.
 */
export function timeWorkOf(document) {
  // A running animation ends after the rest of its active time at its
  // rate, from the timeline's time; one whose play waits for its start
  // time (pending) starts at the next frame, at that time.
  const now = document.timeline.currentTime;
  const animations = document.getAnimations()
    .filter((animation) => animation.playState === "running" || animation.playState === "paused")
    .map((animation) => {
      const timing = animation.effect.getComputedTiming();
      const current = animation.currentTime;
      const runs = animation.playState === "running" && now !== null && current !== null && animation.playbackRate > 0 && Number.isFinite(timing.endTime);
      return Object.freeze({ animation, end: runs ? now + (timing.endTime - current) / animation.playbackRate : Infinity });
    });
  return Object.freeze({
    // A document without page scripts has no timers, and one without a
    // window no animation frame callbacks.
    timers: document._documentTimers?.pending() ?? [],
    animationFrameCallbacks: document._pendingAnimationFrameCallbacks?.() ?? [],
    animations,
    get unpresented() {
      return documentUnpresentedHistory(document);
    },
  });
}
