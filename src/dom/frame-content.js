// The content of an iframe element: the drawing of a different document,
// which the host of the page makes, in the box of the element (HTML, "The
// iframe element"). The host lays the two documents out apart from each
// other, each in its own viewport, and gives the pixels of the inner one.
//
// The element paints its content as a canvas paints its bitmap: through a
// resource whose content changes with each drawing. The size of a drawing
// never sizes the element, which is replaced content without natural
// dimensions (300 by 150).
import { layoutConstant } from "../wasm/layout-table.js";
import { defineHostSlots } from "./host-slots.js";

const RESOURCE_TYPE_CANVAS = layoutConstant("RESOURCE_TYPE_CANVAS");
const RESOURCE_READY = layoutConstant("RESOURCE_READY");

// The iframe elements in the tree of `node`, itself included.
const frameElementsIn = (node) => node.localName === "iframe" ? [node] : node.nodeType === 1 || node.nodeType === 11 ? [...node.querySelectorAll("iframe")] : [];

const FRAME_ATTRIBUTES = Object.freeze(["src", "srcdoc", "name"]);

// Tells the host of the documents in frames (component-environment.md,
// `frames`) of a change of the tree or of an attribute, inside the operation
// that made it: a script reads the window of a frame right after it inserts
// the element.
export function frameElementsChanged(frames, target, { type, addedNodes, removedNodes, attributeName }) {
  if (type === "attributes") {
    if (target.localName === "iframe" && FRAME_ATTRIBUTES.includes(attributeName)) frames.changed(target, attributeName);
    return;
  }
  if (!target.isConnected) return;
  for (const node of removedNodes ?? []) frameElementsIn(node).forEach((element) => frames.removed(element));
  // A host can take a node away again while it hears of the one before.
  for (const node of addedNodes ?? []) if (node.isConnected) frameElementsIn(node).forEach((element) => frames.inserted(element));
}

// The parser of `document` ran: the host hears of each iframe element, also
// of one that it has.
export function frameElementsParsed(document) {
  const frames = document._environmentOptions?.frames;
  if (frames !== undefined) frameElementsIn(document.documentElement ?? document).forEach((element) => frames.inserted(element));
}

// Opens the content of `element`: { present(drawing), release() }.
//
// `drawing` is { width, height, capture(device), recorded }: the size in
// pixels, and a function that resolves to the pixels as an image descriptor
// or as a texture of `device`, or to null when it has none. The box shows the
// last drawing, stretched to its content box. `recorded` is the drawing for a
// frame recorder (onRasterPlan), which gets it in the `drawings` of a frame:
// what a recorder made of a frame of the inner document. A recorded frame has
// an empty box without it.
export function openFrameContent(element) {
  if (element?.localName !== "iframe") throw new TypeError(`The content of a frame needs an iframe element; received ${String(element)}`);
  if (element._frameContent) throw new Error("The iframe element has its content already");
  const core = element._domCore;
  const resourceHandle = core.resourceRegister(RESOURCE_TYPE_CANVAS, `frame:${element._coreHandle}`);
  core.resourceBind(element._coreHandle, resourceHandle);
  let drawing = null;
  let released = false;
  // The metrics of the resource stay the same, so a drawing of a different
  // size asks for no layout.
  const update = (isNew) => core.resourceUpdate(resourceHandle, RESOURCE_READY, 1, 1, isNew);
  update(false);
  // The box of the element has a new content: its row goes into the scene
  // again.
  const contentChanged = () => core.status("resource_metrics_changed", resourceHandle);
  contentChanged();
  const content = Object.freeze({
    paintSource: Object.freeze({
      kind: "canvas",
      sourceIdentifier: core.resourceId(resourceHandle),
      resourceHandle,
      defaultSized: true,
      get width() {
        return drawing?.width ?? 1;
      },
      get height() {
        return drawing?.height ?? 1;
      },
      get revision() {
        return core.resourceContentGeneration(resourceHandle);
      },
      get recorded() {
        return drawing?.recorded ?? null;
      },
      // A recorder takes `recorded`. The content has no command list.
      recordCommands: () => null,
      readbackCount: 0,
      preferredDevice: null,
      captureForRender(device) {
        const captured = drawing;
        return Object.freeze({
          readiness: captured === null ? "absent" : "ready",
          owner: null,
          width: captured?.width ?? 1,
          height: captured?.height ?? 1,
          resolve: async () => await captured?.capture(device) ?? null,
          release() {},
        });
      },
    }),
    present(next) {
      if (released) throw new Error("The content of the iframe element is released");
      drawing = next;
      update(true);
      element._renderSurface?._broadcastMutation("canvas-paint", element);
    },
    release() {
      if (released) return;
      released = true;
      drawing = null;
      element._frameContent = null;
      // The next frame draws an empty box.
      contentChanged();
      core.resourceNodeDetach(element._coreHandle);
      core.resourceRelease(resourceHandle);
    },
  });
  defineHostSlots(element, { _frameContent: content });
  return content;
}
