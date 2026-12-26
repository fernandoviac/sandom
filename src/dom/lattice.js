// The Lattice writer of a document (core/dom/lattice-writer.watpart): the
// structure of the document over time in the Lattice format
// (sandom-lattice docs/specification.md): its node tree, its computed
// styles, its cascade, its style sheets, its box tree and its
// accessibility tree. The core writes
// every byte; this module gives it the handles of one layout of the
// document and returns the bytes.
import { defaultFontRegistry } from "../font-registry.js";
import { withLiveGeometry } from "./live-geometry.js";
import { accessibilityStates } from "./accessibility.js";

// A writer of one Lattice clip of `document`, or of the subtrees of `roots`,
// elements of `document` in tree order, none inside another. Each write()
// gives the records of one state: a keyframe, or with `keyframe: false`
// after the first state a delta against the state before it. The
// concatenation of the records of every write() is the clip; the first
// write() starts with the clip's Header.
//
// The state of subtrees has `roots` as the roots of its node tree, the
// boxes of the subtrees' nodes (each box whose parent box is outside the
// subtrees is a root box, at its place in the layout of the document) and
// the records of the document's accessibility tree that belong to the
// subtrees. The layout is the document's: the subtrees keep the sizes and
// the places that their ancestors give them. Each record of the subtrees
// whose parent is outside them is a root of the state's accessibility tree,
// such as the records under a root element that the tree ignores (Lattice
// version 5).
//
//   write({ time, viewport, keyframe }) -> Uint8Array
//     time      milliseconds from the start of the clip (default 0)
//     viewport  { x, y, width, height } in CSS pixels (default: the
//               document's viewport at 0, 0)
//     keyframe  true for a keyframe (default: a delta after the first state)
//   playError({ time, name, message, stack }) -> Uint8Array
//     the Event record of a play error ("Events" of the specification)
//     after the last state: time in milliseconds from the start of the
//     clip, not less than the time of that state; name, message and stack
//     texts ("" for a field that the thrown value does not have)
//   timerSet({ time, timer, interval, delay, due, setBeforeClip, source }) -> Uint8Array
//     the Event record of a Timer set: the number that the document gave
//     the timer, an interval or a timeout, its delay and the page time of
//     its first run in milliseconds (`due` from the start of the clip),
//     whether the script set it before the first state, and where
//     ("url:line:column", or "")
//   timerRun({ time, timer }) -> Uint8Array
//   timerCleared({ time, timer }) -> Uint8Array
//     the Event record of a run of a pending timer's callback, and of its
//     cancellation
//   release()   frees the writer's tables in the core
//
// Font families are host state, as for getComputedStyle (stylesheet.js): a
// style that the render did not resolve (an element that is not rendered, a
// pseudo-element without content) can wait on a font-family answer. The
// write then fails in the core with the document's requests listed; the
// writer answers them and writes the state again, from a fresh layout. A
// failure without requests is no such wait, and throws.
export function createLatticeWriter(document, { roots = null } = {}) {
  if (roots !== null) {
    if (!Array.isArray(roots) || roots.length === 0) throw new TypeError(`A Lattice writer's roots are a list of one or more elements; received ${roots}`);
    for (const [index, root] of roots.entries()) {
      if (root?.nodeType !== 1 || root.ownerDocument !== document) {
        throw new TypeError(`A Lattice writer's root ${index + 1} of ${roots.length} is not an element of its document; received ${root?.nodeName ?? root}`);
      }
      // DOCUMENT_POSITION_FOLLOWING (4) and not CONTAINED_BY (16).
      const next = roots[index + 1];
      if (next !== undefined && (root.compareDocumentPosition(next) & 20) !== 4) {
        throw new TypeError(`A Lattice writer's roots are in tree order and none inside another; <${next.localName}> (root ${index + 2}) does not follow <${root.localName}> (root ${index + 1}) outside it`);
      }
    }
  }
  const subtrees = roots === null ? null : Object.freeze([...roots]);
  const core = document._domCore;
  let handle = core.status("lattice_writer_create");
  const microseconds = (milliseconds) => BigInt(Math.round(milliseconds * 1000));
  const timerEvent = (kind, time, timer, interval, delay, due, setBeforeClip, source) => {
    if (handle === 0) throw new Error("This Lattice writer is released");
    core.status(
      "lattice_writer_timer_event", handle, microseconds(time), kind, BigInt(timer),
      interval, microseconds(delay), microseconds(due), setBeforeClip, ...core.input(source),
    );
    return core.outputBytes("lattice_writer_timer_event");
  };
  return Object.freeze({
    write({ time = 0, viewport = null, keyframe = false } = {}) {
      if (handle === 0) throw new Error("This Lattice writer is released");
      const root = document.documentElement;
      if (root === null) throw new Error("A Lattice state needs a document element");
      const detached = subtrees?.find((subtree) => !root.contains(subtree));
      if (detached !== undefined) {
        throw new Error(`The root <${detached.localName}> of this Lattice writer is not in its document: a state of its subtree needs a layout of it`);
      }
      const registry = document._sandomFontRegistry ?? defaultFontRegistry;
      const surface = root._renderSurface ?? null;
      const area = viewport ?? { x: 0, y: 0, ...(surface?.viewport ?? document._viewport) };
      const writeState = () => withLiveGeometry(root, {}, (geometry, layout) => {
        // The host's element states of the accessibility tree, then the
        // handles of the roots (i64 each), last: the core reads both from
        // transient memory, which the operations of accessibilityStates
        // recycle.
        const states = accessibilityStates(core, geometry.handle, root);
        const handles = subtrees === null ? [0, 0] : core.byteInput(new Uint8Array(BigInt64Array.from(subtrees, (subtree) => BigInt(subtree._coreHandle)).buffer));
        core.status(
          "lattice_writer_state", handle, document._coreHandle, geometry.handle, layout.publication ?? 0,
          registry.fontCatalogHandle, surface?._computedSamples ?? 0, BigInt(Math.round(time * 1000)),
          area.x, area.y, area.width, area.height, keyframe ? 1 : 0,
          root._coreHandle, states.pointer, states.count, ...handles,
        );
        return core.outputBytes("lattice_writer_state");
      });
      for (;;) {
        try {
          return writeState();
        } catch (error) {
          const styleSystem = document._styleSystem;
          if (!styleSystem || core.fontFamilyRequests(document).length === 0) throw error;
          styleSystem.answerFontFamilyRequests();
        }
      }
    },
    playError({ time, name, message, stack }) {
      if (handle === 0) throw new Error("This Lattice writer is released");
      core.status(
        "lattice_writer_event", handle, BigInt(Math.round(time * 1000)), 1,
        ...core.input(name), ...core.input(message), ...core.input(stack),
      );
      return core.outputBytes("lattice_writer_event");
    },
    timerSet({ time, timer, interval, delay, due, setBeforeClip, source }) {
      return timerEvent(2, time, timer, interval ? 1 : 0, delay, due, setBeforeClip ? 1 : 0, source);
    },
    timerRun({ time, timer }) {
      return timerEvent(3, time, timer, 0, 0, 0, 0, "");
    },
    timerCleared({ time, timer }) {
      return timerEvent(4, time, timer, 0, 0, 0, 0, "");
    },
    release() {
      if (handle === 0) return;
      core.status("lattice_writer_release", handle);
      handle = 0;
    },
  });
}
