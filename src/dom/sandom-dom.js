// createSandomDOM: one Sandom document and the backend object a host drives
// it through. The public facade (dom.js) re-exports it; the document
// session and the component renderer import it from here, so neither
// imports the facade that re-exports them (test/dom-core/module_graph_test.js).
import { validateClosedRecord } from "../closed-record.js";
import { releaseDocument } from "./document-release.js";
import { moveSequentialFocus, SDDocument } from "./node.js";
import { enterDocumentRealm } from "./document-realm.js";
import * as layoutGetters from "./layout-getters.js";
import { DEFAULT_VIEWPORT_HEIGHT, DEFAULT_VIEWPORT_WIDTH } from "./live-geometry.js";
import { documentClockFromOptions } from "./document-clock.js";
import { createSyntheticEvent, eventIntrinsics } from "./events.js";
import { createRenderSurface } from "./render-surface.js";
import { SandomViewport } from "./viewport.js";
import { createInputController, hostDoubleClickInterval, hostEditingPlatform } from "./input-controller.js";
import { setDocumentSpellchecker } from "./spellcheck.js";
import { setDocumentContextMenu } from "./field-menu.js";
import { setDocumentEyeDropper } from "./eyedropper.js";
import { selectFiles, setDocumentPickers } from "./host-picker.js";
import { assertTimeZone } from "./local-time.js";
import { attachDocument } from "./attach.js";
import { openFrameContent } from "./frame-content.js";
import { changeDocumentEnvironment, normalizeComponentEnvironmentOptions } from "./component-environment.js";
import { documentScripts } from "./scripts.js";

// The layout-getter family, keyed by the EXACT property names swarm.js
// routes through getProperty (swarm.js:153-172) — a plain lookup table
// so getProperty's own body doesn't need a long if/else chain.
const LAYOUT_GETTER_PROPERTIES = {
  offsetWidth: layoutGetters.offsetWidth,
  offsetHeight: layoutGetters.offsetHeight,
  offsetTop: layoutGetters.offsetTop,
  offsetLeft: layoutGetters.offsetLeft,
  clientWidth: layoutGetters.clientWidth,
  clientHeight: layoutGetters.clientHeight,
  scrollTop: layoutGetters.scrollTop,
  scrollLeft: layoutGetters.scrollLeft,
  scrollWidth: layoutGetters.scrollWidth,
  scrollHeight: layoutGetters.scrollHeight,
};

// Layout getters require an explicit viewport. The default matches the
// established Sandom oracle viewport and callers can override it.
const DOM_OPTION_NAMES = new Set([
  "viewportW",
  "viewportH",
  "deviceScale",
  "glyphResourceManager",
  "document",
  "sceneRendererRuntime",
  "fontRegistry",
  "editingPlatform",
  "doubleClickInterval",
  "host",
  "url",
  "baseURL",
  "environment",
  "now",
  "requestFrame",
  "cancelFrame",
  "timeOrigin",
  "timeZone",
  "reportException",
  "random",
]);

const FORCED_STATE_NAMES = new Set(["hover", "active", "focus", "focusVisible", "focusWithin"]);
const PREFERENCE_VALUES = Object.freeze({
  colorScheme: ["light", "dark"],
  reducedMotion: ["no-preference", "reduce"],
  forcedColors: ["none", "light", "dark"],
  hover: ["hover", "none"],
  pointer: ["fine", "coarse", "none"],
});
// The fields of the style environment that do not have the preference's name.
const PREFERENCE_FIELDS = Object.freeze({ hover: "hoverCapability", pointer: "pointerAccuracy" });
const PREFERENCE_NAMES = new Set(Object.keys(PREFERENCE_VALUES));

export function createSandomDOM(options = {}) {
  validateClosedRecord(options, DOM_OPTION_NAMES, "createSandomDOM options");
  let {
    viewportW = DEFAULT_VIEWPORT_WIDTH,
    viewportH = DEFAULT_VIEWPORT_HEIGHT,
    deviceScale = 1,
    glyphResourceManager,
    document = null,
    sceneRendererRuntime = null,
    fontRegistry = null,
    editingPlatform = hostEditingPlatform(),
    // The longest time in milliseconds between two mouse presses that
    // count as a double click: the host's system setting where the host
    // can read it, else the platform's default (input-controller.js).
    doubleClickInterval = hostDoubleClickInterval(editingPlatform),
    host,
    url,
    // The base URL of an about:blank or about:srcdoc document: the one of
    // the document that made it (HTML, "fallback base URL").
    baseURL,
    // The page's environment, with the fields of renderComponent's
    // (docs/specifications/component-environment.md): `navigation` hears
    // each navigation that the page starts.
    environment,
    // The IANA time zone of the document's local date and time
    // (src/dom/local-time.js), UTC without one; the date and time inputs
    // take today from it.
    timeZone,
    // The host's callback for the new document's page: each uncaught
    // exception, unhandled rejection and failed script load, with the
    // error that names the failed URL, as it happens (SDDocument).
    reportException,
    // The new document's random source: a function that gives a number in
    // [0, 1), which the realm's crypto.getRandomValues() and randomUUID()
    // read (src/dom/realm-host-completions.js). Without it they read the
    // host's random numbers.
    random,
  } = options;
  // `now`, `requestFrame`, `cancelFrame` and `timeOrigin` are the
  // document's clock (src/dom/document-clock.js): of the new document, or
  // of a supplied document whose page has not begun (a `DOMParser`
  // document before `installComponentGlobals`). Without them the
  // document's page takes the clock of its surfaces, or the host's real
  // clock, when it begins. Pass `timeOrigin` with `now`: it is the page's
  // date at time 0, and without it the page's `Date` starts at the Unix
  // epoch.
  const clock = documentClockFromOptions(options, "createSandomDOM options");
  if (document !== null && (host !== undefined || url !== undefined || reportException !== undefined)) {
    throw new TypeError(
      "createSandomDOM: host, url and reportException describe a new document; a supplied document already has its own",
    );
  }
  if (random !== undefined && typeof random !== "function") {
    throw new TypeError(`createSandomDOM: random must be a function; received ${typeof random}`);
  }
  if (environment !== undefined) {
    if (document !== null) {
      throw new TypeError("createSandomDOM: environment describes a new document; a supplied document already has its own");
    }
    normalizeComponentEnvironmentOptions(environment);
    if (environment.fetch !== undefined) {
      throw new TypeError("createSandomDOM: a document fetches through the resource session of its host; give `host`, not environment.fetch");
    }
  }
  if (document !== null && random !== undefined) {
    throw new TypeError("createSandomDOM: random describes a new document; a supplied document already has its own");
  }
  if (reportException !== undefined && typeof reportException !== "function") {
    throw new TypeError(`createSandomDOM: reportException must be a function; received ${typeof reportException}`);
  }
  if (document !== null && clock !== null) {
    if (document._clock) {
      throw new TypeError(
        `createSandomDOM: the supplied document ${document.URL} already has its clock (it was given one, or its page began); give the clock where the document is created`,
      );
    }
    document._clock = clock;
  }
  sceneRendererRuntime ??= document?._sandomSceneRendererRuntime ?? null;
  fontRegistry ??= sceneRendererRuntime?.fontRegistry;
  document ??= new SDDocument({
    core: sceneRendererRuntime?.core,
    fontRegistry,
    enterRealm: enterDocumentRealm,
    clock,
    ...(host === undefined ? {} : { host }),
    ...(url === undefined ? {} : { url }),
    ...(reportException === undefined ? {} : { reportException }),
  });
  if (sceneRendererRuntime && document._domCore !== sceneRendererRuntime.core) {
    throw new TypeError("The document belongs to a different renderer core");
  }
  if (baseURL !== undefined) document._domCore.status("document_set_fallback_base_url", document._coreHandle, ...document._domCore.input(new URL(baseURL).href));
  if (random !== undefined) document._randomSource = random;
  if (environment !== undefined) document._environmentOptions = Object.freeze({ ...environment });
  document._sandomSceneRendererRuntime = sceneRendererRuntime;
  if (fontRegistry) {
    if (fontRegistry.core !== document._domCore) {
      throw new TypeError("The font registry belongs to a different renderer core");
    }
    document._sandomFontRegistry = fontRegistry;
  }
  // The document's media queries, its lengths and its synchronous layout
  // resolve against this viewport, also when another document shares its
  // core.
  document._styleSystem.setEnvironment({ viewportWidth: viewportW, viewportHeight: viewportH, resolution: deviceScale });
  document._setViewport(viewportW, viewportH, deviceScale);
  if (timeZone !== undefined) document._timeZone = assertTimeZone(timeZone, "createSandomDOM options");
  const layoutOptions = { viewportW, viewportH };
  const viewport = new SandomViewport({
    width: viewportW,
    height: viewportH,
    deviceScale,
  });
  // A surface gives its viewport to the document. Before the first one, the
  // document takes it here, so that its scripts and media queries see a size
  // that the host sets while the document loads.
  viewport._resizedWithoutSurface = () => {
    layoutOptions.viewportW = viewport.width;
    layoutOptions.viewportH = viewport.height;
    document._styleSystem.setEnvironment({ viewportWidth: viewport.width, viewportHeight: viewport.height, resolution: viewport.density });
    document._setViewport(viewport.width, viewport.height, viewport.density);
    document._reevaluateMediaQueryLists?.();
  };
  const eventListenerWrappers = new WeakMap();
  const input = createInputController(layoutOptions, editingPlatform, document, doubleClickInterval);
  // The text editor of Document.execCommand (src/dom/editing-commands.js).
  document._editingCommands = input;

  let released = false;
  return {
    ...input,
    viewport,
    document,
    // Releases what the document holds: its scripts and their realm
    // bindings, its fonts, the sessions and resources of its host, its
    // canvas contexts, and the resources that its nodes bind. Shut down the
    // document's surfaces first. A document has no later use.
    async release() {
      if (released) return;
      released = true;
      const errors = await releaseDocument(document);
      if (errors.length > 0) throw new AggregateError(errors, `${errors.length} document resource release(s) failed`);
    },
    createElement(tag) {
      const element = document.createElement(tag);
      element._layoutOptions = layoutOptions;
      return element;
    },
    createElementNS(namespace, tag) {
      const element = document.createElementNS(namespace, tag);
      element._layoutOptions = layoutOptions;
      return element;
    },
    createTextNode(text) {
      return document.createTextNode(text);
    },
    createComment(text) {
      return document.createComment(text);
    },
    createDocumentFragment() {
      return document.createDocumentFragment();
    },

    appendChild(parent, child) {
      parent.appendChild(child);
    },
    removeChild(parent, child) {
      parent.removeChild(child);
    },
    insertBefore(parent, node, ref) {
      parent.insertBefore(node, ref);
    },
    replaceChild(parent, newChild, old) {
      parent.replaceChild(newChild, old);
    },
    cloneNode(node, deep) {
      return node.cloneNode(deep);
    },

    getProperty(node, name) {
      if (name === "children") return Array.from(node.children);
      if (name in LAYOUT_GETTER_PROPERTIES) {
        return LAYOUT_GETTER_PROPERTIES[name](node, layoutOptions);
      }
      return node[name];
    },
    setProperty(node, name, value) {
      node[name] = value;
    },

    // A real handler, not routed through getProperty (swarm.js:309 calls
    // backend.getBoundingClientRect(node) directly) — matches the
    // browser backend's own separate method (frontend-iris.js:91-95): a
    // plain object, which can cross a capability boundary.
    getBoundingClientRect(node) {
      return layoutGetters.getBoundingClientRect(node, layoutOptions).toJSON();
    },

    // The surface draws into the DOM's viewport; its size, raster scale and
    // density options apply to that viewport.
    createRenderSurface(root, options = {}) {
      if (options.viewport === undefined || options.viewport === null) {
        viewport.resizeTo(
          options.viewportWidth ?? viewport.width,
          options.viewportHeight ?? viewport.height,
          options.deviceScale ?? viewport.deviceScale,
          options.density === undefined ? viewport._density : options.density,
        );
      }
      return createRenderSurface(root, {
        ...options,
        viewport: options.viewport ?? viewport,
        ...(glyphResourceManager !== undefined &&
            options.glyphResourceManager === undefined
          ? { glyphResourceManager }
          : {}),
      });
    },

    getAttribute(node, name) {
      return node.getAttribute(name);
    },
    setAttribute(node, name, value) {
      node.setAttribute(name, value);
    },
    removeAttribute(node, name) {
      node.removeAttribute(name);
    },
    hasAttribute(node, name) {
      return node.hasAttribute(name);
    },

    getStyle(node) {
      return node.style;
    },

    getClassList(node) {
      return node.classList;
    },

    // Interactivity — real passthroughs.
    focus(node) {
      node.focus();
    },
    blur(node) {
      node.blur();
    },
    select(node) {
      node.select();
    },
    click(node) {
      node.click();
    },
    scrollIntoView(node, options) {
      node.scrollIntoView(options);
    },
    // Forces the user action pseudo-classes of `element` (hover, active,
    // focus, focusVisible, focusWithin; each a boolean, absent false), as a
    // developer tool's "force element state" does. A forced state adds to
    // the real one; it changes selector matching only, and moves no focus.
    forceElementState(element, states) {
      if (element?.nodeType !== 1 || element.ownerDocument !== document) {
        throw new TypeError(
          `forceElementState: element must be an element of this document, received ${String(element)}`,
        );
      }
      validateClosedRecord(states, FORCED_STATE_NAMES, "forceElementState states");
      for (const [name, value] of Object.entries(states)) {
        if (typeof value !== "boolean") {
          throw new TypeError(`forceElementState: ${name} must be a boolean, received ${String(value)}`);
        }
      }
      if (element._domCore.setForcedState(element._coreHandle, states)) {
        element._notifyMutation("state", "forced");
      }
    },
    // Loads the document from `text`, its complete HTML, as a browser loads a
    // page that arrived: the parser runs in tasks of its own, and the
    // microtasks of each script run before the next script. It replaces the
    // content, or fills a document that document.open() emptied. The document
    // and its window tell of the load with their events.
    load(text) {
      documentScripts(document).loadInput(String(text));
    },
    // The content of an iframe element of the document, a different
    // document that the host lays out and draws: { present(drawing),
    // release() } (src/dom/frame-content.js).
    openFrameContent(element) {
      return openFrameContent(element);
    },
    // Moves the focus as Tab does, without its key: { backward, fromEdge }.
    // Returns false past the last element (src/dom/node.js).
    moveFocus(options) {
      return moveSequentialFocus(document, options);
    },
    // Tells the document that it goes, before release(): pagehide,
    // visibilitychange and unload. A second call has no effect.
    unload() {
      documentScripts(document).unload();
    },
    // Delays the load event of the document until a call of the result, as
    // the document of an iframe does until it loaded.
    delayLoad() {
      return documentScripts(document).delayLoad();
    },
    // Fires `load` at an iframe element, whose document loaded.
    frameLoaded(element) {
      documentScripts(document).fire(element, "load");
    },
    // Changes what the page knows of its user and its machine: the options
    // userAgent, platform, languages, locale, online, maximumTouchPoints and
    // screen of `environment`, and `timeZone`. Absent ones stay. The window
    // hears `online`, `offline` and `languagechange`, and its
    // `screen.orientation` hears `change`.
    setEnvironment(changes) {
      changeDocumentEnvironment(document, changes, (task) => documentScripts(document).queueTask(task));
    },
    // The user's preferences, as the host's media queries report them:
    // colorScheme ("light" or "dark", prefers-color-scheme), reducedMotion
    // ("no-preference" or "reduce", prefers-reduced-motion) and forcedColors
    // ("none", or the palette "light" or "dark" of forced colors mode), and
    // the main input device: hover ("hover" or "none") and pointer ("fine",
    // "coarse" or "none"), which also any-hover and any-pointer report.
    // Absent keys stay. Styles and MediaQueryLists follow; a render surface
    // owes a frame.
    setPreferences(preferences) {
      validateClosedRecord(preferences, PREFERENCE_NAMES, "setPreferences preferences");
      const environment = {};
      for (const [name, value] of Object.entries(preferences)) {
        if (!PREFERENCE_VALUES[name].includes(value)) {
          throw new RangeError(`setPreferences: ${name} is ${JSON.stringify(value)}; expected ${PREFERENCE_VALUES[name].join(" or ")}`);
        }
        environment[PREFERENCE_FIELDS[name] ?? name] = name === "reducedMotion" ? value === "reduce" : value;
      }
      document._styleSystem.setEnvironment(environment);
      document._reevaluateMediaQueryLists?.();
    },
    // The host's spellchecker for the document's text and search fields,
    // or null for none (src/dom/spellcheck.js).
    setSpellchecker(checker) {
      setDocumentSpellchecker(document, checker);
    },
    // The labels and the clipboard of the document's text field context
    // menus (src/dom/field-menu.js).
    setContextMenu(options) {
      setDocumentContextMenu(document, options);
    },
    // Puts the document into one place of the host: its frames there and
    // the host's input in it (src/dom/attach.js). Resolves to the view once
    // its first frame is presented.
    attach(target, options) {
      return attachDocument(this, target, options);
    },
    // The host's screen eyedropper for the colour picker, or null for the
    // page eyedropper only (src/dom/eyedropper.js).
    setEyeDropper(eyeDropper) {
      setDocumentEyeDropper(document, eyeDropper);
    },
    // The host's date and time pickers and colour picker, drawn in place
    // of Sandom's, or null for Sandom's (src/dom/host-picker.js).
    setPickers(pickers) {
      setDocumentPickers(document, pickers);
    },
    // Selects the host's File objects in a file input of the document, as a
    // user's choice without a chooser (src/dom/host-picker.js).
    selectFiles(input, files) {
      selectFiles(input, files);
    },
    // The element under a host pointer: the presented frame's, as the input
    // path hit-tests it.
    elementFromPoint(root, x, y) {
      return layoutGetters.presentedElementFromPoint(root, x, y, layoutOptions);
    },
    inspectScrolling(root, target = root._renderSurface?.viewport) {
      const surface = root._renderSurface;
      if (!surface) {
        throw new Error("inspectScrolling: root has no live render surface");
      }
      return surface.inspectScrolling(target);
    },
    getScrollbars(root) {
      return Object.freeze(
        (root._renderSurface?.scrollbars ?? []).map((scrollbar) =>
          Object.freeze({
            role: "scrollbar",
            orientation: scrollbar.orientation,
            valueMinimum: scrollbar.minimum,
            valueMaximum: scrollbar.maximum,
            valueNow: scrollbar.value,
            controls: scrollbar.element,
            track: Object.freeze({ ...scrollbar.track }),
            thumb: Object.freeze({ ...scrollbar.thumb }),
          })
        ),
      );
    },
    setSelectionRange(node, start, end, direction) {
      node.setSelectionRange(start, end, direction);
    },

    // §3, RULED BUILD NOW — real passthroughs (closest returns the
    // SDElement or null; the cap's ensureElementHandle handles
    // wrapping/null, same as any other node-returning backend call).
    matches(node, selector) {
      return node.matches(selector);
    },
    closest(node, selector) {
      return node.closest(selector);
    },

    addEventListener(node, type, callback) {
      let wrapper = eventListenerWrappers.get(callback);
      if (!wrapper) {
        wrapper = (event) => callback(eventIntrinsics(event));
        eventListenerWrappers.set(callback, wrapper);
      }
      node.addEventListener(type, wrapper);
    },
    removeEventListener(node, type, callback) {
      const wrapper = eventListenerWrappers.get(callback);
      if (wrapper) node.removeEventListener(type, wrapper);
    },
    // A dispatch of the node's dispatchEvent(), as a script's: its event is
    // untrusted (DOM "dispatchEvent(event)").
    dispatchEvent(node, name, detail) {
      return node.dispatchEvent(createSyntheticEvent(name, { detail, bubbles: true }));
    },
  };
}
