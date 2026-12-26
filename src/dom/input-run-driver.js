// The driver of a document's input runs and frame events, when another
// driver steps them: the page of src/dom/page.js gives each to a live
// owner, such as a `dom` swarm module, which dispatches the events to a
// drone's listeners. Without a driver, the host dispatches
// them itself (src/dom/input-controller.js, src/dom/render-surface.js).
//
// A driver is { start(run, host), busy(), hold(input), frame(event) }:
// - start(run, host) takes run `run`; `host` performs its notifications
//   (executeNotification) and `host.ended()` finishes it after its last.
// - busy() is true while a run steps or waits; hold(input) runs `input`
//   (a function that begins a run of the host's input) once no run steps,
//   so that the run begins at the state that the runs before it leave.
// - frame(event) takes a frame event { code, target, pseudo, elapsed,
//   name }: INPUT_FRAME_EVENT_* `code` at node handle `target` (0n for the
//   document), `pseudo` 0 the element, 1 ::before, 2 ::after, 7 ::marker.
// - whenIdle(callback) calls `callback` once no run steps, waits or is
//   held: at once when none does.
import { dispatchEvent } from "./events.js";

const drivers = new WeakMap();

const FRAME_EVENT_CODES = new Map([
  ["scroll", 1], ["scrollend", 2], ["transitionrun", 3], ["transitionstart", 4], ["transitionend", 5],
  ["transitioncancel", 6], ["animationstart", 7], ["animationiteration", 8], ["animationend", 9],
  ["animationcancel", 10],
]);
const PSEUDO_CODES = new Map([["", 0], ["::before", 1], ["::after", 2], ["::marker", 7]]);

export function setInputRunDriver(document, driver) {
  if (drivers.has(document)) throw new Error("setInputRunDriver: the document already has a run driver");
  drivers.set(document, driver);
}

// The driver `driver` of `document` ends (its drone terminated): the host
// dispatches the document's runs and frame events, until another driver.
export function clearInputRunDriver(document, driver) {
  if (drivers.get(document) !== driver) throw new Error("clearInputRunDriver: the driver is not the document's");
  drivers.delete(document);
}

export function inputRunDriver(document) {
  return drivers.get(document) ?? null;
}

// Dispatches frame event `event` at `target` of `document`, or gives it to
// the document's run driver.
export function dispatchFrameEvent(document, target, event) {
  const driver = drivers.get(document);
  if (driver === undefined) {
    dispatchEvent(target, event);
    return;
  }
  const code = FRAME_EVENT_CODES.get(event.type);
  if (code === undefined) throw new Error(`dispatchFrameEvent: ${event.type} is not a frame event`);
  const pseudo = PSEUDO_CODES.get(event.pseudoElement ?? "");
  if (pseudo === undefined) throw new Error(`dispatchFrameEvent: pseudo-element ${event.pseudoElement} has no frame event code`);
  driver.frame({
    code,
    target: target === document ? 0n : target._coreHandle,
    pseudo,
    elapsed: event.elapsedTime ?? 0,
    name: event.propertyName || event.animationName || "",
  });
}
