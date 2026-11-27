import { createRenderSurface as createDOMRenderSurface } from "./render-surface.js";
import { CustomElementRegistry } from "./custom-elements.js";
import { SDDocument } from "./node.js";

// The page of a Mothership embedder: one complete document, its render root
// and its render surfaces at the embedder's viewport. The `dom` swarm module
// (sandom-mothership-capability) changes the document through its page
// collaborator (sandom-mothership-capability/src/page.js, over src/dom/page.js).
export function createMothershipBackend({
  reportException,
  document: suppliedDocument = null,
  viewportW = 1280,
  viewportH = 720,
  glyphResourceManager,
} = {}) {
  if (typeof reportException !== "function") {
    throw new TypeError("createMothershipBackend requires reportException");
  }
  const customElements = suppliedDocument?.customElements ??
    new CustomElementRegistry({ reportException });
  const document = suppliedDocument ?? new SDDocument({ customElements });
  if (document.customElements !== customElements) {
    throw new TypeError("The supplied document uses another custom-element registry");
  }
  // Drone-side measurement (clientWidth, getBoundingClientRect, ...)
  // resolves through the document's layout options, at the embedder's
  // viewport. A supplied document keeps the options its own host installed.
  document._layoutOptions ??= { viewportW, viewportH };
  // A page that the backend builds is <!DOCTYPE html><html><head></head>
  // <body></body></html>, as a served page.
  if (!document.documentElement) {
    const documentElement = document.createElement("html");
    const head = document.createElement("head");
    const body = document.createElement("body");
    document.appendChild(document.implementation.createDocumentType("html", "", ""));
    document.appendChild(documentElement);
    documentElement.append(head, body);
  }

  // The render entry: one retained surface per viewport environment. The
  // embedder renders with surface.renderNow() (GPU texture frame) or
  // surface.renderNow({ pixels: true }) (CPU readback) and keeps the
  // surface across mutations; every later frame costs what changed.
  function createRenderSurface(root, options = {}) {
    return createDOMRenderSurface(root, {
      viewportWidth: viewportW,
      viewportHeight: viewportH,
      ...(glyphResourceManager === undefined ? {} : { glyphResourceManager }),
      ...options,
    });
  }

  return {
    // The embedder's exception surface: a lifecycle reaction's or a
    // drone's uncaught exception reaches it.
    reportException,
    getDocument() {
      return document;
    },
    getRenderRoot() {
      if (document.documentElement?.ownerDocument !== document) {
        throw new Error("Sandom document has no valid document element");
      }
      return document.documentElement;
    },
    createRenderSurface,
  };
}
