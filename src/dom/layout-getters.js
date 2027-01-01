// The layout-getter family (plans/dom/README.md):
// getBoundingClientRect,
// offsetWidth/offsetHeight/offsetTop/offsetLeft, clientWidth/
// clientHeight, scrollWidth/scrollHeight/scrollTop/scrollLeft. All
// answered by ONE mechanism — the live layout pass (live-geometry.js):
// serializeToScene the live tree, run a real layout pass
// (layoutTreeBoxesSync, examples/render-scene.js), and read back the
// requested node's own computed box — reshaped per property into the
// units/reference-frame each one actually uses.
//
// SYNCHRONOUS by ruling — these must match a real browser's synchronous
// property getters exactly. Registry-backed fonts are either runtime faces
// whose bytes are already present or deterministic local assets that Deno can
// register synchronously. Resources that still require asynchronous work
// (browser font fetches, images, and SVG-path module initialization) throw
// clearly rather than blocking or returning guessed geometry.

import { attachKnownScrollState, elementScrollSource, scrollIntoViewCore } from "./scroll-core.js";
import { buildGeometry, geometryCaretPosition, geometryClientRects, geometryRect, layoutRootOf } from "./geometry.js";
import { DOMRect, rectangleList } from "./geometry-interfaces.js";
import { withLiveGeometry } from "./live-geometry.js";
import { pageOfPoint } from "./page-stack.js";
import { SDCaretPosition } from "./selection.js";
import { hitTestSnapshot } from "./presented-frame.js";
import { flatTreeParent } from "./shadow.js";
import { createLayoutGeometryBindings } from "./dom-bindings.generated.js";
import { layoutConstant } from "../wasm/layout-table.js";
import { nodeMember } from "./node-members.js";
import { setMouseEventOffset } from "./events.js";

// The codes that this file passes to or reads from WAT, by the names of
// their WAT globals.
const GEOMETRY_SCROLL_LEFT = layoutConstant("GEOMETRY_SCROLL_LEFT");
const GEOMETRY_SCROLL_TOP = layoutConstant("GEOMETRY_SCROLL_TOP");
const RENDERED_STATE_NO_BOX = layoutConstant("RENDERED_STATE_NO_BOX");
const RENDERED_STATE_ANCESTOR_SKIPS = layoutConstant("RENDERED_STATE_ANCESTOR_SKIPS");
const RENDERED_STATE_INVISIBLE = layoutConstant("RENDERED_STATE_INVISIBLE");

// An element outside every document and every render surface has no box
// (CSSOM View: an element that is not being rendered): its rectangle is
// zero, it has no client rectangles, its offset, client and scroll values
// are 0 and its offsetParent is null, with no layout.
function unrendered(node) {
  return !nodeMember(node, "isConnected") && !layoutRootOf(node)._renderSurface;
}

// getBoundingClientRect: the viewport-relative border box, a DOMRect. Its
// fields are getters of the prototype, so a host that copies a rectangle or
// sends it across a boundary takes toJSON().
function queryRect(node, options) {
  if (unrendered(node)) return new DOMRect();
  return withLiveGeometry(node, options, ({ core, handle }) =>
    geometryRect(core, handle, node._coreHandle));
}

// getClientRects: a DOMRectList of one viewport-relative rectangle per fragment of a box
// broken across columns or lines (a block box around a spanner, an inline
// box's line boxes, CSSOM View §6), else the border box, each through its
// transforms.
function queryClientRects(node, options) {
  if (unrendered(node)) return rectangleList([]);
  return rectangleList(withLiveGeometry(node, options, ({ core, handle }) =>
    geometryClientRects(core, handle, node._coreHandle)));
}

// Reuses a layout that the caller already produced. Batch renderers must use
// this path instead of triggering one complete layout pass per element.
export function getBoundingClientRectFromLayout(node, layout) {
  const root = layoutRootOf(node);
  const geometry = buildGeometry({ ...layout, root,
    viewport: layout.viewport ?? root._renderSurface?.viewport ?? { ...nodeMember(root, "ownerDocument")._viewport, deviceScale: 1 } });
  try {
    return geometryRect(geometry.core, geometry.handle, node._coreHandle);
  } finally {
    geometry.release();
  }
}

// The offset, client and scroll reads: the core decides each
// (geometry_element_read) from the live layout of the element's document,
// which lays out in its viewport whether a surface presents it or not. A
// surface that presents the document gives its scroll owner, whose
// current scroll positions a scroll position read takes. A scroll
// position read attaches the scroller's known scroll state first.
function liveValue(node, options, field) {
  if (unrendered(node)) return 0;
  if (field === GEOMETRY_SCROLL_LEFT || field === GEOMETRY_SCROLL_TOP) {
    const source = elementScrollSource(node);
    if (source !== null) attachKnownScrollState(source);
  }
  const surface = node._renderSurface;
  return withLiveGeometry(node, options, ({ core, handle }) =>
    core.status("geometry_element_read", handle, node._coreHandle, field, surface?._scrollOwner ?? 0n,
      surface?.viewport.width ?? 0, surface?.viewport.height ?? 0));
}

// window.scrollX and scrollY and the visual viewport's page offsets: the
// scroll position of the viewport of `surface`, which presents `document`,
// after the layout that the document's scrolls and changes wait for
// (geometry_element_read of the document).
export function viewportScrollLeft(surface, document) {
  return viewportScroll(surface, document, GEOMETRY_SCROLL_LEFT);
}
export function viewportScrollTop(surface, document) {
  return viewportScroll(surface, document, GEOMETRY_SCROLL_TOP);
}
function viewportScroll(surface, document, field) {
  attachKnownScrollState(surface.viewport);
  return withLiveGeometry(surface._root, undefined, ({ core, handle }) =>
    core.status("geometry_element_read", handle, document._coreHandle, field, surface._scrollOwner ?? 0n,
      surface.viewport.width, surface.viewport.height));
}

const EVENT_OFFSET_X = layoutConstant("GEOMETRY_EVENT_OFFSET_X");
const EVENT_OFFSET_Y = layoutConstant("GEOMETRY_EVENT_OFFSET_Y");

// A mouse event's offsetX and offsetY (CSSOM View §12.1): the client point
// relative to the padding edge of `node`'s box (geometry_event_offset), or
// null for a node without a box.
export function eventOffset(node, clientX, clientY) {
  if (unrendered(node)) return null;
  return withLiveGeometry(node, {}, ({ core, handle }) => {
    if (core.status("geometry_event_offset", handle, node._coreHandle, clientX, clientY) !== 1) return null;
    const view = core.output("geometry_event_offset");
    return [view.getFloat64(EVENT_OFFSET_X, true), view.getFloat64(EVENT_OFFSET_Y, true)];
  });
}

setMouseEventOffset(eventOffset);

// offsetParent (CSSOM View, as Chrome's LayoutObject::OffsetParent;
// geometry_element_offset_parent).
export function offsetParent(node, options) {
  if (unrendered(node)) return null;
  return withLiveGeometry(node, options, ({ core, handle }) =>
    core.wrapperFor(core.status("geometry_element_offset_parent", handle, node._coreHandle)));
}

// checkVisibility (CSSOM View): false for an element without a box or in
// skipped contents; the options add the visibility and opacity checks.
export function checkVisibility(node, options = {}) {
  const state = node._domCore.status("element_rendered_state", node._coreHandle);
  if (state & (RENDERED_STATE_NO_BOX | RENDERED_STATE_ANCESTOR_SKIPS)) return false;
  if ((options?.checkVisibilityCSS || options?.visibilityProperty) && (state & RENDERED_STATE_INVISIBLE)) return false;
  if (options?.checkOpacity || options?.opacityProperty) {
    const document = nodeMember(node, "ownerDocument");
    for (let element = node; element !== null && nodeMember(element, "nodeType") === 1; element = flatTreeParent(element)) {
      if (Number(document.getComputedStyle(element).opacity) === 0) return false;
    }
  }
  return true;
}

export const {
  getBoundingClientRect, getClientRects, elementFromPoint, elementsFromPoint, offsetWidth, offsetHeight,
  offsetTop, offsetLeft, clientTop, clientLeft, clientWidth, clientHeight,
  scrollTop, scrollLeft, scrollWidth, scrollHeight,
} = createLayoutGeometryBindings({ queryValue: liveValue, queryRect, queryClientRects, queryHit, queryHits });

export function scrollIntoView(node, options = {}, layoutOptions) {
  return scrollIntoViewCore(node, options, layoutOptions);
}

// A script's elementFromPoint and elementsFromPoint (CSSOM View) hit-test
// the document as it is: the live layout of the current tree, as
// getBoundingClientRect measures it, so a script finds an element that it
// inserted in the same task. A hit test needs the text geometry only where
// the boxes do not decide (geometry_hit_needs_text): there it takes the
// text layout that the retained layout keeps (computeTextLayout). An element of a
// shadow tree retargets to the document tree (node_retarget), so a
// control's user-agent parts answer as the control.
function queryHit(root, x, y, options) {
  const elementAt = ({ core, handle }) => core.wrapperFor(core.status("geometry_element_at_point", handle, x, y));
  let needsText = false;
  const element = withLiveGeometry(root, options, (geometry) => {
    needsText = geometry.core.status("geometry_hit_needs_text", geometry.handle, x, y) === 1;
    return needsText ? null : elementAt(geometry);
  });
  return needsText ? withLiveGeometry(root, options, elementAt, true) : element;
}

// elementsFromPoint: the same geometry as elementFromPoint, every element
// at the point, topmost first, the root element last; each retargets to
// the document tree, once (geometry_elements_at_point).
function queryHits(root, x, y, options) {
  return withLiveGeometry(root, options, ({ core, handle }) => {
    const count = core.status("geometry_elements_at_point", handle, x, y);
    if (count === 0) return [];
    // The handles are copied out before any wrapper is made, since making
    // one can run another core operation.
    const view = core.output("geometry_elements_at_point");
    const handles = Array.from({ length: count }, (_, index) => view.getBigUint64(index * 8, true));
    return handles.map((element) => core.wrapperFor(element));
  });
}

// The element that a host's pointer at (x, y) addresses: the topmost
// element of the frame the user sees (the presented frame), as the input
// path targets it (design/interaction.md); with no presented frame for the
// point, the live layout's.
export function presentedElementFromPoint(root, x, y, options) {
  const presented = presentedFrameAt(root, x, y);
  if (presented === null) return elementFromPoint(root, x, y, options);
  return hitTestSnapshot(presented, x, y);
}

// The presented frame of `root`'s surface when it shows the point (x, y):
// a continuous frame shows every point, a page frame those of its page.
function presentedFrameAt(root, x, y) {
  const surface = root._renderSurface;
  const presented = surface?.presentedFrame ?? null;
  if (presented === null) return null;
  const page = surface.page;
  if (page === null) return presented;
  return surface.pagePoint(x, y).page === page.index ? presented : null;
}

// caretPositionFromPoint (CSSOM View): a synchronous layout with the text
// geometry of every laid-out text node, as Chrome lays the document out
// for it, then the caret position at the point
// (core/dom/geometry-range.watpart), or null without an element there.
// On a paged surface the layout holds the text of the point's page.
export function caretPositionFromPoint(root, x, y, options) {
  const position = withLiveGeometry(root, options, ({ core, handle }) =>
    geometryCaretPosition(core, handle, x, y), (paging) => [pageOfPoint(paging.pages, paging.index, x, y).page]);
  return position === null ? null : new SDCaretPosition(nodeMember(root, "ownerDocument"), position.node, position.offset);
}
