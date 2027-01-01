// Standards-shaped wrappers for the Sandom DOM WebAssembly core. The core owns
// tree, style, and layout state; serialize.js publishes its engine records.

import { installAnchorText, installBaseAddress, installHyperlinkMembers } from "./hyperlink-elements.js";
import { frameElementsChanged } from "./frame-content.js";
import { concealHostState, defineHostSlots } from "./host-slots.js";
import { layoutConstant } from "../wasm/layout-table.js";
import { createStyle } from "./style.js";
import { createAdditionalElementInterfaces, createElementInterface } from "./element-interfaces.js";
import { createFontRegistry, defaultFontRegistry } from "../font-registry.js";
import { createDocumentResourceLoader } from "./document-resources.js";
import { settleInDocumentTask } from "./realm-host-completions.js";
import { noResourceHost } from "../host/contract.js";
import {
  domCoreForWrapper,
  sharedDomCore,
} from "../dom-wasm/core.js";
import {
  createEvent,
  createLegacyEvent,
  dispatchEvent as dispatchNativeEvent,
  registerEventTargetWrapper,
  SDEventTarget,
} from "./events.js";
import { SandomViewport, scrollBindingRuntime } from "./viewport.js";
import { installElementScrollBindings, recordInstalledBinding } from "./dom-bindings.generated.js";
import { documentScrollingElement, elementScrollRead, elementScrollSource, scrollRead, scrollStore, scrollRequest, scrollState } from "./scroll-core.js";
import * as layoutGetters from "./layout-getters.js";
import { svgGeometryRuntime, svgGraphicsRuntime } from "./svg-geometry.js";
import { scheduleMutationObservers } from "./mutation-observer.js";
import {
  parseHTMLDocument,
  parseHTMLFragment,
} from "./html.js";
import {
  documentClose,
  documentScripts,
  documentCurrentScript,
  documentOpen,
  documentReadyState,
  documentWrite,
  markScriptsAlreadyStarted,
  scriptElementAsync,
  setScriptElementAsync,
} from "./scripts.js";
import {
  imageAdopted,
  imageAttributeChanged,
  imageCloned,
  imageComplete,
  imageCurrentSrc,
  imageDecode,
  imageDimension,
  imagesDelayLoadEvent,
  imageNaturalHeight,
  imageNaturalWidth,
  imagesParsed,
  unsignedLongAttributeValue,
} from "./images.js";
import {
  DOCUMENT_EVENT_HANDLER_TYPES,
  GLOBAL_EVENT_HANDLER_TYPES,
  getEventHandler,
  installPrototypeEventHandlers,
  setEventHandler,
} from "./event-handlers.js";
import {
  parseXMLDocument,
  parseXMLFragment,
} from "./xml.js";
import { createDOMParserClass } from "./dom-parser.generated.js";
import {
  createElementFamily,
  installCharacterDataBindings, installDocumentBindings, installDocumentFragmentBindings,
  installDocumentTypeBindings, installElementBindings, installHTMLElementBindings, installNodeBindings,
  installProcessingInstructionBindings, installShadowRootBindings, installSVGElementBindings, installTemplateBindings,
  installElementAnimationBindings, installElementGeometryBindings, installDocumentGeometryBindings, installCanvasResourceBindings,
  installHTMLElementGeometryBindings, installSVGGeometryBindings, installSVGGraphicsBindings,
  installDocumentAnimationBindings,
  installParentNodeBindings, installChildNodeBindings, installElementSiblingBindings, installSlottableBindings,
  installElementInlineStyleBindings,
  installHiddenBindings, installInputDefaultCheckedBindings,
  installElementAttributeBindings, installElementCollectionBindings, installStylesheetElementBindings, installDatasetBindings,
  installStyleElementDisabledBindings,
  installAutofocusBindings, installOpenElementBindings, installRelListBindings, installAttributeReflections,
} from "./dom-bindings.generated.js";
import { documentAnimations, elementAnimationHost } from "./animation.js";
import { documentTimeline } from "./document-clock.js";
import {
  adoptedStyleSheets,
  createDocumentStyleSystem,
  setAdoptedStyleSheets,
} from "./stylesheet.js";
// The constructor of a constructable stylesheet for a document without a
// window (createDocument, DOMParser). A document with a window has it as
// window.CSSStyleSheet.
export { CSSStyleSheet } from "./stylesheet.js";
import {
  CustomElementRegistry,
  customElementState,
  ElementInternals,
  withCustomElementReactions,
} from "./custom-elements.js";
import { installEditingCommands } from "./editing-commands.js";
import { queueSlotChange } from "./shadow.js";
import {
  SandomGPUCanvasContext,
} from "./canvas.js";
import {
  canvasToBlob,
  convertCanvas2DSettings,
  createCanvasRenderingContext2D,
  canvasToDataURL,
} from "./canvas-2d.js";
import { transferControlToOffscreen } from "./offscreen-canvas.js";
import { SDRange, SDSelection } from "./selection.js";
import { cssNamespaceFor } from "./highlights.js";
import { blurBeforeRemoval, focusAttributeChanged, queueTopLayerTask, requestSubmit, runInputActivation, scheduleFocusFixup, withFocusGeometry } from "./input-activation.js";
import { withLiveGeometry } from "./live-geometry.js";
import { lastModifiedText } from "./local-time.js";
import { inputControlRuntime } from "./input-controls.js";
import { installConstraintValidationBindings, installElementInternalsFormBindings } from "./constraint-validation.js";
import { elementLabels, elementWrapper, HTMLCollection, installFormDomBindings, liveCollection, NodeList } from "./form-dom.js";
import { nodeMember } from "./node-members.js";
import { runDocumentBatch } from "./document-operations.js";
import { BatchEncoder } from "../dom-wasm/dom-batch-encoder.js";
import {
  installDialogBindings,
  installMediaElementBindings,
  installPopoverBindings,
  installPopoverTargetBindings,
  installFormSubmissionBindings,
  installFocusBindings,
  installHTMLElementActivationBindings,
  installSelectIndexBindings,
  installControlValueBindings,
  installTextControlDefaultValueBindings,
  installControlDisabledBindings,
  installInputCheckedBindings,
  installOptionSelectedBindings,
  installControlFormBindings,
  installTabIndexBindings,
  installTextControlSelectionBindings,
  installTextControlSelectionStateBindings,
  installInputTypeBindings,
} from "./dom-bindings.generated.js";
import { installMarkupBindings } from "./element-mutations.js";
import { popoverAttributeChanged, topLayerBindingRuntime } from "./top-layer.js";
import { mediaElementRuntime } from "./media-element.js";
import { installShadowBindings } from "./shadow-bindings.js";
import { createTokenList, createDataset, createNamedNodeMap, attributeNodeCore } from "./node-collections.js";
export { SDRange, SDSelection };

const HTML_NS = "http://www.w3.org/1999/xhtml";
const SVG_NS = "http://www.w3.org/2000/svg";
// The codes that this file passes to or reads from WAT, by the names of
// their WAT globals.
// The traversals of a tree walker and its core's answers
// (tree-walker.watpart).
const TREE_WALKER_PARENT_NODE = layoutConstant("TREE_WALKER_PARENT_NODE");
const TREE_WALKER_FIRST_CHILD = layoutConstant("TREE_WALKER_FIRST_CHILD");
const TREE_WALKER_LAST_CHILD = layoutConstant("TREE_WALKER_LAST_CHILD");
const TREE_WALKER_PREVIOUS_SIBLING = layoutConstant("TREE_WALKER_PREVIOUS_SIBLING");
const TREE_WALKER_NEXT_SIBLING = layoutConstant("TREE_WALKER_NEXT_SIBLING");
const TREE_WALKER_PREVIOUS_NODE = layoutConstant("TREE_WALKER_PREVIOUS_NODE");
const TREE_WALKER_NEXT_NODE = layoutConstant("TREE_WALKER_NEXT_NODE");
const TREE_WALKER_FILTER = layoutConstant("TREE_WALKER_FILTER");
const IMAGE_AXIS_WIDTH = layoutConstant("IMAGE_AXIS_WIDTH");
const IMAGE_AXIS_HEIGHT = layoutConstant("IMAGE_AXIS_HEIGHT");
const IMAGE_POSITION_X = layoutConstant("IMAGE_POSITION_X");
const IMAGE_POSITION_Y = layoutConstant("IMAGE_POSITION_Y");
const NODE_FLAG_SHADOW_ROOT = layoutConstant("NODE_FLAG_SHADOW_ROOT");
const NODE_SEQUENCE_APPEND = layoutConstant("NODE_SEQUENCE_APPEND");
const NODE_SEQUENCE_PREPEND = layoutConstant("NODE_SEQUENCE_PREPEND");
const NODE_SEQUENCE_BEFORE = layoutConstant("NODE_SEQUENCE_BEFORE");
const NODE_SEQUENCE_AFTER = layoutConstant("NODE_SEQUENCE_AFTER");
const NODE_SEQUENCE_REPLACE_WITH = layoutConstant("NODE_SEQUENCE_REPLACE_WITH");
const NODE_SEQUENCE_REPLACE_CHILDREN = layoutConstant("NODE_SEQUENCE_REPLACE_CHILDREN");
const NODE_SEQUENCE_REMOVE = layoutConstant("NODE_SEQUENCE_REMOVE");
const INPUT_FOCUS_FOCUSED = layoutConstant("INPUT_FOCUS_FOCUSED");
const ATTRIBUTE_TOGGLE_UNFORCED = layoutConstant("ATTRIBUTE_TOGGLE_UNFORCED");
const CALLBACK_EFFECT_RETAIN = layoutConstant("CALLBACK_EFFECT_RETAIN");
const CALLBACK_EFFECT_CANVAS_ADOPT = layoutConstant("CALLBACK_EFFECT_CANVAS_ADOPT");
const CALLBACK_EFFECT_IMAGE_ADOPT = layoutConstant("CALLBACK_EFFECT_IMAGE_ADOPT");
const CALLBACK_EFFECT_STYLE_ATTRIBUTE = layoutConstant("CALLBACK_EFFECT_STYLE_ATTRIBUTE");
const CALLBACK_EFFECT_CANVAS_BITMAP = layoutConstant("CALLBACK_EFFECT_CANVAS_BITMAP");
const CALLBACK_EFFECT_CLONE = layoutConstant("CALLBACK_EFFECT_CLONE");
const CALLBACK_EFFECT_SURFACE_DISCONNECT = layoutConstant("CALLBACK_EFFECT_SURFACE_DISCONNECT");
const CALLBACK_EFFECT_SURFACE_CONNECT = layoutConstant("CALLBACK_EFFECT_SURFACE_CONNECT");
const CALLBACK_EFFECT_SELECTION = layoutConstant("CALLBACK_EFFECT_SELECTION");
const CALLBACK_EFFECT_RESTYLE = layoutConstant("CALLBACK_EFFECT_RESTYLE");
const CALLBACK_EFFECT_SCRIPT_STEPS = layoutConstant("CALLBACK_EFFECT_SCRIPT_CHILDREN") |
  layoutConstant("CALLBACK_EFFECT_SCRIPT_INSERTED") | layoutConstant("CALLBACK_EFFECT_SCRIPT_SRC") |
  layoutConstant("CALLBACK_EFFECT_EVENT_HANDLER");
const CALLBACK_EFFECT_IMAGE_ATTRIBUTE = layoutConstant("CALLBACK_EFFECT_IMAGE_ATTRIBUTE");
const CALLBACK_EFFECT_FOCUS_ATTRIBUTE = layoutConstant("CALLBACK_EFFECT_FOCUS_ATTRIBUTE");
const CALLBACK_EFFECT_POPOVER_ATTRIBUTE = layoutConstant("CALLBACK_EFFECT_POPOVER_ATTRIBUTE");
const CALLBACK_NOTIFY_NONE = layoutConstant("CALLBACK_NOTIFY_NONE");
const CALLBACK_NOTIFY_STRUCTURE = layoutConstant("CALLBACK_NOTIFY_STRUCTURE");
const CALLBACK_NOTIFY_TEXT = layoutConstant("CALLBACK_NOTIFY_TEXT");
// A control state record (records.watpart CALLBACK_RECORD_CONTROL_STATE):
// a form control's value ("property") or the state that its name gives.
const CALLBACK_NOTIFY_PROPERTY = layoutConstant("CALLBACK_NOTIFY_PROPERTY");
const CALLBACK_NOTIFY_STATE = layoutConstant("CALLBACK_NOTIFY_STATE");
// The mutation kinds of the render surface and the document session gate.
const CALLBACK_NOTIFY_STYLE = layoutConstant("CALLBACK_NOTIFY_STYLE");
const CALLBACK_NOTIFY_KINDS = new Map([
  [CALLBACK_NOTIFY_STRUCTURE, "structure"],
  [layoutConstant("CALLBACK_NOTIFY_ATTRIBUTE"), "attribute"],
  [layoutConstant("CALLBACK_NOTIFY_CLASS"), "class"],
  [CALLBACK_NOTIFY_TEXT, "text"],
]);
const SCROLL_REQUESTED_LEFT = layoutConstant("SCROLL_REQUESTED_LEFT");
const SCROLL_REQUESTED_TOP = layoutConstant("SCROLL_REQUESTED_TOP");
const SCROLL_ACCEPTED_LEFT = layoutConstant("SCROLL_ACCEPTED_LEFT");
const SCROLL_ACCEPTED_TOP = layoutConstant("SCROLL_ACCEPTED_TOP");
const SCROLL_REQUEST_GENERATION = layoutConstant("SCROLL_REQUEST_GENERATION");
const CHARACTER_DATA_END = layoutConstant("CHARACTER_DATA_END");
const MARKUP_FRAGMENT_INNER = layoutConstant("MARKUP_FRAGMENT_INNER");
const MARKUP_FRAGMENT_OUTER = layoutConstant("MARKUP_FRAGMENT_OUTER");
const MARKUP_FRAGMENT_ADJACENT = layoutConstant("MARKUP_FRAGMENT_ADJACENT");
const INPUT_ACTIVATION_FOCUS = layoutConstant("INPUT_ACTIVATION_FOCUS");
const INPUT_ACTIVATION_SELECT = layoutConstant("INPUT_ACTIVATION_SELECT");
const COLLECTION_NAME_STRING = layoutConstant("COLLECTION_NAME_STRING");
const COLLECTION_NAME_NULL = layoutConstant("COLLECTION_NAME_NULL");
const COLLECTION_NAME_OTHER = layoutConstant("COLLECTION_NAME_OTHER");
const COLLECTION_ANY_TAG = layoutConstant("COLLECTION_ANY_TAG");
const COLLECTION_FILTER_NAMESPACE = layoutConstant("COLLECTION_FILTER_NAMESPACE");
const COLLECTION_FILTER_CLASSES = layoutConstant("COLLECTION_FILTER_CLASSES");
const COLLECTION_FILTER_NAME = layoutConstant("COLLECTION_FILTER_NAME");
const COLLECTION_FILTER_HTML = layoutConstant("COLLECTION_FILTER_HTML");
const COLLECTION_FILTER_TABLE_ROWS = layoutConstant("COLLECTION_FILTER_TABLE_ROWS");
const COLLECTION_SCOPE_DESCENDANTS = layoutConstant("COLLECTION_SCOPE_DESCENDANTS");
const COLLECTION_SCOPE_CHILDREN = layoutConstant("COLLECTION_SCOPE_CHILDREN");
const TABLE_PART_CAPTION = layoutConstant("TABLE_PART_CAPTION");
const TABLE_PART_HEAD = layoutConstant("TABLE_PART_HEAD");
const TABLE_PART_FOOT = layoutConstant("TABLE_PART_FOOT");

// A live NodeList over `items()`, or an HTMLCollection when it has `named`
// (the DOM Standard's collection types). `count` and `at` answer length and
// index reads without materializing every item when the source can (the
// core's child lists), so `children.length` or `childNodes[0]` on a wide
// parent costs one core call instead of one wrapper per child.
function collection(items, { named = null, count = null, at = null } = {}) {
  const state = { items };
  if (count) state.count = count;
  if (at) state.at = at;
  if (named) state.named = (name) => named(name) ?? null;
  return liveCollection(named ? HTMLCollection.prototype : NodeList.prototype, state);
}

// A static NodeList of `nodes` (querySelectorAll, getElementsByName).
function staticNodeList(nodes) {
  return liveCollection(NodeList.prototype, { items: () => nodes });
}

function collectionNamed(root, tagName, name) {
  const core = root._domCore;
  const tag = tagName === null ? [0, COLLECTION_ANY_TAG] : core.input(tagName);
  const kind = typeof name === "string" ? COLLECTION_NAME_STRING : name === null ? COLLECTION_NAME_NULL : COLLECTION_NAME_OTHER;
  const requested = kind === COLLECTION_NAME_STRING ? core.input(name) : [0, 0];
  return core.nodeHandle("node_collection_named", root._coreHandle, ...tag, kind, ...requested);
}

export function processDocumentAutofocus(document) {
  if (!(document instanceof SDDocument)) {
    throw new TypeError("Autofocus processing requires a Sandom Document");
  }
  const element = document._domCore.wrapperFor(document._domCore.handle(
    "input_focus_autofocus",
    document._coreHandle,
  ));
  if (element === null) return null;
  element.focus();
  return element;
}

// Moves the focus of `document` as Tab does, or as Shift+Tab with
// `backward`: from the focused element, or with `fromEdge` from the start or
// the end of the document. Returns whether an element took the focus; none
// does past the last one.
export function moveSequentialFocus(document, { backward = false, fromEdge = false } = {}) {
  if (document.documentElement === null) return false;
  const element = withLiveGeometry(document.documentElement, undefined, ({ core, handle }) =>
    withFocusGeometry(core, handle, () =>
      core.wrapperFor(core.handle("input_focus_sequential", document._coreHandle, backward ? 1 : 0, fromEdge ? 1 : 0))));
  element?.focus();
  return element !== null;
}

function elementsByTagName(root, qualifiedName) {
  const name = String(qualifiedName);
  return collection(
    () => root._domCore.elementsByTagName(root._coreHandle, name),
    {
      named: (requested) => collectionNamed(root, name, requested),
    },
  );
}

// A live collection of the nodes of `root` that a core collection filter
// accepts (node_collection_list): `a` and `b` are its text arguments. An
// HTMLCollection has the core's named item; `named: false` makes a
// NodeList.
function filteredCollection(root, scope, filter, a = "", b = "", { named = true } = {}) {
  const core = root._domCore;
  return collection(() => core.collectionList(root._coreHandle, scope, filter, a, b), {
    named: named ? (name) => core.collectionListNamed(root._coreHandle, scope, filter, a, b, String(name)) : null,
  });
}

// The HTML descendants of `root` named in the comma-separated `names`
// that carry the attribute `attribute`, if given.
function descendantCollection(root, names, attribute = "") {
  return filteredCollection(root, COLLECTION_SCOPE_DESCENDANTS, COLLECTION_FILTER_HTML, names, attribute);
}

function querySelectorAll(root, selector) {
  return staticNodeList(root._domCore.selectorQueryAll(root._coreHandle, selector));
}

// getElementsByTagNameNS (DOM). The namespace is a nullable DOMString;
// the core reads null as the empty string, no namespace.
function elementsByTagNameNS(root, namespace, localName) {
  return filteredCollection(root, COLLECTION_SCOPE_DESCENDANTS, COLLECTION_FILTER_NAMESPACE,
    namespace === null || namespace === undefined ? "" : String(namespace), String(localName));
}

// getElementsByClassName (DOM).
function elementsByClassName(root, classNames) {
  return filteredCollection(root, COLLECTION_SCOPE_DESCENDANTS, COLLECTION_FILTER_CLASSES, String(classNames));
}

// getElementsByName (HTML): a live NodeList.
function elementsByName(document, elementName) {
  return filteredCollection(document, COLLECTION_SCOPE_DESCENDANTS, COLLECTION_FILTER_NAME, String(elementName), "",
    { named: false });
}

// A live HTMLCollection of the HTML children of `parent` named in the
// comma-separated `names`.
function childCollection(parent, names) {
  return filteredCollection(parent, COLLECTION_SCOPE_CHILDREN, COLLECTION_FILTER_HTML, names);
}

function ensureNode(value) {
  if (!(value instanceof SDNode)) {
    throw new TypeError("The value is not a Sandom Node");
  }
  return value;
}

// The mutation record a callback record notifies, in the shape of a
// MutationRecord (src/dom/scripts.js reads it), with `hadValue` in place of
// the old value.
function mutationRecordOf(record, target, relatedA, relatedB) {
  if (record.notify === CALLBACK_NOTIFY_STRUCTURE) {
    return {
      type: "childList",
      target,
      addedNodes: relatedA ? [relatedA] : [],
      removedNodes: relatedB ? [relatedB] : [],
      previousSibling: record.previousNode,
      nextSibling: record.nextNode,
    };
  }
  if (record.notify === CALLBACK_NOTIFY_TEXT) return { type: "characterData", target };
  return {
    type: "attributes",
    target,
    attributeName: record.name,
    attributeNamespace: relatedA?.namespaceURI ?? null,
    hadValue: record.hadValue,
  };
}

// A stable order of DOM cores, for comparing nodes that share no tree.
const coreOrders = new WeakMap();
let nextCoreOrder = 0;
function coreOrder(core) {
  let order = coreOrders.get(core);
  if (order === undefined) {
    order = nextCoreOrder++;
    coreOrders.set(core, order);
  }
  return order;
}

function initializeNodeHostState(
  node,
  core,
  handle,
  ownerDocument,
  { register = true } = {},
) {
  defineHostSlots(node, {
    _domCore: core,
    _coreHandle: handle,
    // The core owns the document relationship; wrappers query it by handle.
    // The wrapper keeps its document wrapper reachable: document wrappers
    // are cached weakly, and a node must never outlive the object its
    // ownerDocument getter resolves to.
    _documentRetention: ownerDocument ?? null,
    _childNodesCollection: collection(() => core.childHandles(handle), {
      count: () => core.childCount(handle),
      at: (index) => core.childAt(handle, index),
    }),
    _childrenCollection: undefined,
    _renderSurface: null,
    _ownerDocument: undefined,
    _ownerDocumentEpoch: undefined,
  });
  if (register) {
    core.registerWrapper(node, handle, true,
      ownerDocument === null ? core.handle("node_owner_document", handle) : ownerDocument._coreHandle);
  }
}

function initializeElementHostState(element) {
  defineHostSlots(element, {
    _attributes: createNamedNodeMap(element),
    _style: createStyle(element),
    _classList: createTokenList(element, "class"),
    _part: createTokenList(element, "part"),
    _dataset: null,
    _layoutOptions: undefined,
  });
  // Accessors of the element prototype that store in the core's scroll
  // state, not own properties.
  element._requestedScrollLeft = 0;
  element._requestedScrollTop = 0;
  element._scrollLeft = 0;
  element._scrollTop = 0;
  if (
    element.localName === "canvas" &&
    element.namespaceURI === HTML_NS
  ) {
    defineHostSlots(element, { _canvasContextType: null, _canvasContext: new SandomGPUCanvasContext(element) });
    element.ownerDocument?._canvasContexts?.add(element._canvasContext);
  }
}


function wrapExistingNode(core, handle, document) {
  const nodeType = core.nodeType(handle);
  let prototype;
  if (nodeType === 1) {
    prototype = elementFamily.prototypeAt(core.status("element_interface", handle));
  } else if (nodeType === 2) {
    prototype = Attr.prototype;
  } else if (nodeType === 3) {
    prototype = SDTextNode.prototype;
  } else if (nodeType === 4) {
    prototype = SDCDATASection.prototype;
  } else if (nodeType === 7) {
    prototype = SDProcessingInstruction.prototype;
  } else if (nodeType === 8) {
    prototype = SDComment.prototype;
  } else if (nodeType === 10) {
    prototype = SDDocumentType.prototype;
  } else if (nodeType === 11) {
    const flags = core.status("node_flags", handle);
    prototype = (flags & NODE_FLAG_SHADOW_ROOT) !== 0
      ? SDShadowRoot.prototype
      : SDDocumentFragment.prototype;
  } else {
    throw new Error(`Unsupported DOM core node type ${nodeType}`);
  }
  // A form's wrapper is a proxy for its named properties (form-dom.js).
  const node = elementWrapper(Object.create(prototype));
  registerEventTargetWrapper(node);
  initializeNodeHostState(node, core, handle, document, { register: false });
  // Named-property access during host-state setup can ask the core for this
  // same wrapper. Publish its identity before those accesses; the caller
  // attaches the one retained-reference finalizer after materialization.
  core.registerWrapper(node, handle, false, document._coreHandle);
  if (nodeType === 1) {
    initializeElementHostState(node);
  } else if (
    nodeType === 11 && (core.status("node_flags", handle) & 0x100) !== 0
  ) {
    defineHostSlots(node, { _adoptedStyleSheets: [] });
  }
  return node;
}

function copyClonedHostState(source, clone, deep) {
  if (source.nodeType === 1) {
    imageCloned(clone);
  }
  if (!deep) return;
  for (let index = 0; index < source.childNodes.length; index += 1) {
    copyClonedHostState(
      source.childNodes[index],
      clone.childNodes[index],
      true,
    );
  }
  if (source._shadowRoot?.clonable && clone._shadowRoot) {
    copyClonedHostState(source._shadowRoot, clone._shadowRoot, true);
  }
}

// DOM "clone a node" creates each copy with "create an element" without
// the synchronous custom elements flag: a copy that has a definition gets
// an upgrade reaction (custom_upgrade), which runs before cloneNode or
// importNode returns, after the whole copy exists.
function cloneNodeInto(source, document, deep) {
  const core = source._domCore;
  return withCustomElementReactions(() => {
    const clone = core.wrapperFor(core.handle("node_clone_upgrade", source._coreHandle, document._coreHandle, deep ? 1 : 0));
    copyClonedHostState(source, clone, deep);
    return clone;
  }, core);
}

export class SDNode extends SDEventTarget {
  constructor(_nodeType, _nodeName, ownerDocument, coreState) {
    if (!coreState?.core || typeof coreState.handle !== "bigint") {
      throw new TypeError("A DOM core handle is required");
    }
    super();
    initializeNodeHostState(
      this,
      coreState.core,
      coreState.handle,
      ownerDocument,
    );
  }

  // The owner document (node_owner_document), kept until the core's owner
  // epoch changes (an adoption or a document disposal).
  _bindingOwnerDocument() {
    const epoch = this._domCore.ownerEpochRegister.value;
    if (this._ownerDocumentEpoch !== epoch) {
      this._ownerDocument = this._domCore.nodeHandle("node_owner_document", this._coreHandle);
      this._ownerDocumentEpoch = epoch;
    }
    return this._ownerDocument;
  }

  _bindingChildren() {
    if (this._childrenCollection !== undefined) return this._childrenCollection;
    const core = this._domCore;
    const handle = this._coreHandle;
    return this._childrenCollection = collection(() => core.childElementHandles(handle), {
      named: (name) => collectionNamed(this, null, name),
      count: () => core.childElementCount(handle),
      at: (index) => core.childElementAt(handle, index),
    });
  }

  // The Node members of the DOM Standard that read the tree.
  get baseURI() {
    return nodeMember(this, "ownerDocument").baseURI;
  }
  get nodeValue() {
    return this._domCore.string("node_value", this._coreHandle);
  }
  set nodeValue(value) { this._transportNodeValue(`${value ?? ""}`); }
  get textContent() { return this._domCore.string("node_value", this._coreHandle); }
  set textContent(value) { this._transportNodeValue(`${value ?? ""}`); }
  _transportNodeValue(value) {
    withCustomElementReactions(() => {
      this._domCore.status("node_value_set", this._coreHandle, ...this._domCore.input(value));
      this._deliverCoreTreeRecords();
    }, this._domCore);
  }
  // The Attr that core operation `operation` of this node answers
  // (attribute_node_*, document_create_attribute*), after the custom
  // element reactions and the tree records of its change. `stageArguments`
  // returns the operation's arguments after this node's handle; it runs
  // inside the reactions' scope, whose start would release inputs staged
  // before it.
  _transportAttributeNode(operation, stageArguments) {
    return withCustomElementReactions(() => {
      const attribute = this._domCore.nodeHandle(operation, this._coreHandle, ...stageArguments());
      this._deliverCoreTreeRecords();
      return attribute;
    }, this._domCore);
  }
  hasChildNodes() {
    return nodeMember(this, "firstChild") !== null;
  }
  isSameNode(otherNode) {
    return this === otherNode;
  }
  // normalize (DOM) runs in the core (nodes.watpart).
  normalize() {
    this._runTreeOperation(() => this._domCore.status("node_normalize", this._coreHandle));
  }
  // lookupPrefix, lookupNamespaceURI and isDefaultNamespace (DOM) locate
  // in the core (attributes.watpart); the empty string is null.
  lookupPrefix(namespace) {
    const space = namespace === null || namespace === undefined ? "" : String(namespace);
    return this._domCore.string("node_lookup_prefix", this._coreHandle, ...this._domCore.input(space));
  }
  lookupNamespaceURI(prefix) {
    const name = prefix === null || prefix === undefined ? "" : String(prefix);
    return this._domCore.string("node_lookup_namespace", this._coreHandle, ...this._domCore.input(name));
  }
  isDefaultNamespace(namespace) {
    const space = namespace === null || namespace === undefined || namespace === "" ? null : String(namespace);
    return this._domCore.string("node_lookup_namespace", this._coreHandle, ...this._domCore.input("")) === space;
  }

  get _focusedElement() {
    return this._domCore.wrapperFor(this._domCore.handle("input_focus_get", this._coreHandle, INPUT_FOCUS_FOCUSED));
  }
  get _activeElement() {
    return this._domCore.wrapperFor(this._domCore.handle("input_active_element", this._coreHandle));
  }

  get _childNodes() {
    return [...nodeMember(this, "childNodes")];
  }

  _transportContains(other) {
    if (other === null) return false;
    const candidate = ensureNode(other);
    if (candidate._domCore !== this._domCore) return false;
    return this._domCore.status(
      "node_contains",
      this._coreHandle,
      candidate._coreHandle,
    ) === 1;
  }

  _transportCompareDocumentPosition(other) {
    const candidate = ensureNode(other);
    if (candidate === this) return 0;
    // Nodes of different cores share no tree: DISCONNECTED | IMPLEMENTATION_SPECIFIC,
    // ordered by core so that both directions agree.
    if (candidate._domCore !== this._domCore) {
      return 33 | (coreOrder(candidate._domCore) < coreOrder(this._domCore) ? 2 : 4);
    }
    return this._domCore.status(
      "node_compare_document_position",
      this._coreHandle,
      candidate._coreHandle,
    );
  }

  _transportIsEqualNode(otherNode) {
    if (otherNode === null) return false;
    const other = ensureNode(otherNode);
    if (this === other) return true;
    if (this._domCore !== other._domCore) return false;
    return this._domCore.nodesEqual(this._coreHandle, other._coreHandle);
  }

  _transportCloneNode(deep = false) {
    const nodeType = nodeMember(this, "nodeType");
    sharedDomCore.status("node_clone_guard",
      typeof nodeType === "number" ? nodeType : NaN);
    return cloneNodeInto(this, nodeMember(this, "ownerDocument"), Boolean(deep));
  }

  // The document whose session gate and style system see this node's
  // mutations: the node itself for a document. A form's controls can shadow
  // its members (node-members.js).
  _mutationDocument() {
    return nodeMember(this, "nodeType") === 9 ? this : nodeMember(this, "ownerDocument");
  }

  // A mutation notification: the render surface, the mutation observer
  // checkpoint, and the host effects the core requested for it
  // (CALLBACK_EFFECT_* bits of its callback record). The core gates and
  // logs the change itself (core/dom/document-log.watpart).
  _notifyMutation(kind, detail, record = null, effects = 0) {
    const document = this._mutationDocument();
    this._renderSurface?._broadcastMutation(kind, this, detail);
    if (effects & CALLBACK_EFFECT_RESTYLE) document?._styleSystem?.reconcileSoon();
    scheduleMutationObservers(this._domCore);
    if (effects & CALLBACK_EFFECT_SCRIPT_STEPS) document?._scriptProcessing?.mutation(this, effects, record);
    const frames = document?._environmentOptions?.frames;
    if (frames !== undefined && record !== null) frameElementsChanged(frames, this, record);
    if (effects & CALLBACK_EFFECT_IMAGE_ATTRIBUTE) imageAttributeChanged(this, record.attributeName);
    if (effects & CALLBACK_EFFECT_FOCUS_ATTRIBUTE) focusAttributeChanged(this, record.attributeName);
    if (effects & CALLBACK_EFFECT_POPOVER_ATTRIBUTE) popoverAttributeChanged(this);
  }

  _adoptSubtree(document) {
    if (document._domCore !== this._domCore) {
      throw new DOMException(
        "The nodes belong to different DOM core instances",
        "WrongDocumentError",
      );
    }
    if (nodeMember(this, "parentNode")) blurBeforeRemoval(this);
    this._runTreeOperation(() => this._domCore.adopt(document._coreHandle, this._coreHandle));
  }

  _validateInsertion(node, referenceNode = null) {
    const candidate = ensureNode(node);
    if (candidate._domCore !== this._domCore) {
      throw new DOMException(
        "The nodes belong to different DOM core instances",
        "WrongDocumentError",
      );
    }
    this._domCore.validateInsertion(
      this._coreHandle,
      candidate._coreHandle,
      referenceNode?._coreHandle ?? 0n,
    );
  }

  // Delivers the core's tree records: adoption and structure. A structure
  // change is a [CEReactions] operation: the lifecycle callbacks it enqueues
  // run when delivery returns.
  _dispatchCoreTreeRecords() {
    withCustomElementReactions(() => this._deliverCoreTreeRecords(), this._domCore);
  }

  // A [CEReactions] tree operation: the core enqueues its reactions into a
  // scope opened before it runs, and they run once its records are
  // delivered, before the operation returns.
  _runTreeOperation(operation) {
    return withCustomElementReactions(() => {
      try {
        return operation();
      } finally {
        this._deliverCoreTreeRecords();
      }
    }, this._domCore);
  }

  // Performs the host effects of the core's callback records
  // (CALLBACK_EFFECT_* bits) and delivers their mutation notifications.
  // Without a node at hand, a caller passes the core (the selectedcontent
  // handler of SDDocument).
  _deliverCoreTreeRecords(core = this._domCore) {
    for (const record of core.callbackRecords()) {
      const { effects } = record;
      if (effects === 0 && record.notify === CALLBACK_NOTIFY_NONE) continue;
      const target = record.targetNode;
      const relatedA = record.relatedANode;
      const relatedB = record.relatedBNode;
      if (effects & CALLBACK_EFFECT_RETAIN) {
        target._documentRetention = relatedB;
      }
      if (effects & CALLBACK_EFFECT_CANVAS_ADOPT) {
        relatedA?._canvasContexts?.delete(target._canvasContext);
        relatedB?._canvasContexts?.add(target._canvasContext);
      }
      if (effects & CALLBACK_EFFECT_IMAGE_ADOPT) imageAdopted(target);
      if (effects & CALLBACK_EFFECT_CLONE) copyClonedHostState(relatedA, target, record.previous === 1n);
      if (effects & CALLBACK_EFFECT_STYLE_ATTRIBUTE) target._style._parseAttribute(target.getAttributeNS(null, "style") ?? "");
      if (effects & CALLBACK_EFFECT_CANVAS_BITMAP) {
        target._canvasContext.attributeChanged(record.name, null, !target.hasAttribute(record.name), true);
      }
      // A moved node stays connected to the same surface with its state;
      // the core queued its connectedMoveCallback reactions.
      if (effects & CALLBACK_EFFECT_SURFACE_DISCONNECT) target._renderSurface?._broadcastDisconnectSubtree(relatedB);
      // The live range steps of a removal can move the Selection.
      if (effects & CALLBACK_EFFECT_SELECTION) target._mutationDocument()?.getSelection()?._takeChange();
      if (effects & CALLBACK_EFFECT_SURFACE_CONNECT) target._renderSurface?._connectSubtree(relatedA);
      if (record.notify === CALLBACK_NOTIFY_NONE) continue;
      if (record.notify === CALLBACK_NOTIFY_STYLE) {
        target._notifyMutation("style");
        continue;
      }
      if (record.notify === CALLBACK_NOTIFY_PROPERTY) {
        target._notifyMutation("property");
        continue;
      }
      if (record.notify === CALLBACK_NOTIFY_STATE) {
        target._notifyMutation("state", record.name);
        continue;
      }
      const mutation = mutationRecordOf(record, target, relatedA, relatedB);
      target._notifyMutation(CALLBACK_NOTIFY_KINDS.get(record.notify), mutation.attributeName, mutation, effects);
    }
  }


  _transportInsertBefore(node, referenceNode) {
    const candidate = ensureNode(node);
    this._validateInsertion(candidate, referenceNode);
    if (referenceNode !== null) ensureNode(referenceNode);
    if (candidate.parentNode) blurBeforeRemoval(candidate);
    this._runTreeOperation(() => this._domCore.insertBefore(this._coreHandle, candidate._coreHandle, referenceNode?._coreHandle ?? 0n));
    return candidate;
  }

  // moveBefore (ParentNode): the core validates and moves; the move keeps
  // focus, so no blur runs.
  _transportMoveBefore(node, child) {
    const candidate = ensureNode(node);
    if (child !== null) ensureNode(child);
    if (candidate._domCore !== this._domCore) {
      throw new DOMException("move crosses shadow-including roots", "HierarchyRequestError");
    }
    this._runTreeOperation(() => this._domCore.moveBefore(this._coreHandle, candidate._coreHandle, child?._coreHandle ?? 0n));
  }

  _transportRemoveChild(node) {
    const candidate = ensureNode(node);
    if (candidate.parentNode === this) blurBeforeRemoval(candidate);
    this._runTreeOperation(() => this._domCore.removeChild(this._coreHandle, candidate._coreHandle));
    return candidate;
  }

  _transportReplaceChild(newChild, oldChild) {
    const replacement = ensureNode(newChild);
    const replaced = ensureNode(oldChild);
    if (replacement._domCore !== this._domCore) {
      throw new DOMException(
        "The nodes belong to different DOM core instances",
        "WrongDocumentError",
      );
    }
    if (replaced.parentNode === this) blurBeforeRemoval(replaced);
    if (replacement.parentNode) blurBeforeRemoval(replacement);
    this._runTreeOperation(() => this._domCore.replaceChild(this._coreHandle, replacement._coreHandle, replaced._coreHandle));
    return replaced;
  }

  // The innerText and outerText setters (HTML) run in the core
  // (dom-text.watpart): $exportName replaces the children ($replacesSelf
  // false) or the element itself.
  _transportSetText(exportName, value, replacesSelf) {
    if (!replacesSelf) blurBeforeRemoval(this, true);
    else if (nodeMember(this, "parentNode") !== null) blurBeforeRemoval(this);
    this._runTreeOperation(() => this._domCore.status(exportName, this._coreHandle, ...this._domCore.input(value)));
  }
  // innerText and outerText ([LegacyNullToEmptyString]).
  _transportSetInnerText(value) {
    this._transportSetText("element_set_inner_text", value === null ? "" : String(value), false);
  }
  _transportSetOuterText(value) {
    this._transportSetText("element_set_outer_text", value === null ? "" : String(value), true);
  }
  // The innerText and outerText getters (HTML): the core runs the rendered
  // text collection steps. They update layout in Chrome, so they run the
  // focus check.
  _transportRenderedText() {
    scheduleFocusFixup(this);
    return this._domCore.string("element_rendered_text", this._coreHandle);
  }

  _transportTextContent() {
    return this._domCore.textContent(this._coreHandle);
  }
  // textContent (DOMString?: null is the empty string): the core replaces
  // all the children with one Text node.
  _transportSetTextContent(value) {
    const text = value === null ? "" : String(value);
    blurBeforeRemoval(this, true);
    this._runTreeOperation(() => this._domCore.status("node_set_text_content", this._coreHandle, ...this._domCore.input(text)));
  }

  // innerHTML and outerHTML getters: the XML serialization in an XML
  // document, else the HTML serialization.
  _transportInnerHTML() {
    return this._domCore.string("markup_serialize", this._coreHandle, 0);
  }
  _transportOuterHTML() {
    return this._domCore.string("markup_serialize", this._coreHandle, 1);
  }
  // The innerHTML and outerHTML setters ([LegacyNullToEmptyString]) and
  // insertAdjacentHTML: the core chooses the context element of the parse
  // and puts the parsed fragment in place.
  _transportSetInnerHTML(value) {
    this._setFragmentMarkup(MARKUP_FRAGMENT_INNER, "", value === null ? "" : String(value));
  }
  _transportSetOuterHTML(value) {
    this._setFragmentMarkup(MARKUP_FRAGMENT_OUTER, "", value === null ? "" : String(value));
  }
  _transportInsertAdjacentHTML(position, text) {
    this._setFragmentMarkup(MARKUP_FRAGMENT_ADJACENT, String(position), String(text));
  }
  _setFragmentMarkup(mode, position, markup) {
    const core = this._domCore;
    withCustomElementReactions(() => {
      const context = core.wrapperFor(core.statusRaw("markup_fragment_context", this._coreHandle, mode, ...core.input(position)));
      if (context === null) return;
      const fragment = parseMarkupFragment(context, markup);
      if (mode === MARKUP_FRAGMENT_INNER) blurBeforeRemoval(this, true);
      else if (mode === MARKUP_FRAGMENT_OUTER) blurBeforeRemoval(this);
      this._runTreeOperation(() =>
        core.status("markup_fragment_insert", this._coreHandle, mode, ...core.input(position), fragment._coreHandle));
    }, core);
  }
  _transportInsertAdjacentElement(position, element) {
    const where = String(position);
    const core = this._domCore;
    if (domCoreForWrapper(element) !== core) throw new TypeError("insertAdjacentElement requires an Element");
    if (element.parentNode) blurBeforeRemoval(element);
    return core.wrapperFor(this._runTreeOperation(() =>
      core.statusRaw("element_insert_adjacent", this._coreHandle, ...core.input(where), element._coreHandle)));
  }

  // append, prepend, before, after, replaceWith, replaceChildren and
  // remove (DOM ParentNode and ChildNode): one NODE_SEQUENCE batch
  // operation, which converts the nodes and strings and changes the tree
  // in the core. A node of another document of the same core is adopted
  // first; a focused node that leaves the tree is blurred first, as the
  // other removals do.
  _bindingNodeSequence(mode, values) {
    const core = this._domCore;
    const document = this.nodeType === 9 ? this : this.ownerDocument;
    const batch = new BatchEncoder();
    // The owner is compared by core handle: a read of the node's
    // ownerDocument would keep the document wrapper that the node leaves.
    const documentHandle = document._coreHandle;
    const items = [...values].map((value) => {
      if (!(value instanceof SDNode)) return String(value);
      if (value._domCore !== core) {
        throw new DOMException("The nodes belong to different DOM core instances", "WrongDocumentError");
      }
      if (value.nodeType !== 9 && core.handle("node_owner_document", value._coreHandle) !== documentHandle) {
        document.adoptNode(value);
      }
      if (value.parentNode) blurBeforeRemoval(value);
      return { node: batch.existing(value._coreHandle) };
    });
    if ((mode === NODE_SEQUENCE_REPLACE_WITH || mode === NODE_SEQUENCE_REMOVE) && this.parentNode) {
      blurBeforeRemoval(this);
    }
    if (mode === NODE_SEQUENCE_REPLACE_CHILDREN) {
      for (let child = this.firstChild; child !== null; child = child.nextSibling) blurBeforeRemoval(child);
    }
    batch.operation("NODE_SEQUENCE", batch.existing(this._coreHandle), mode, items);
    runDocumentBatch(document, batch);
  }

  _transportReplaceChildren(replacement) {
    if (replacement && replacement._domCore !== this._domCore) {
      throw new DOMException(
        "The nodes belong to different DOM core instances",
        "WrongDocumentError",
      );
    }
    if (replacement?.parentNode) blurBeforeRemoval(replacement);
    blurBeforeRemoval(this, true);
    this._runTreeOperation(() => this._domCore.replaceChildren(this._coreHandle, replacement?._coreHandle ?? 0n));
  }

}

export const Attr = createElementInterface(class SDAttr extends SDNode {
  get namespaceURI() { return attributeNodeCore(this).nodeString("node_namespace", this._coreHandle); }
  get prefix() { return attributeNodeCore(this).nodeString("node_prefix", this._coreHandle); }
  get localName() { return attributeNodeCore(this).nodeString("node_local_name", this._coreHandle); }
  get name() { return attributeNodeCore(this).nodeString("node_name", this._coreHandle); }
  get value() { return attributeNodeCore(this).string("node_value", this._coreHandle); }
  set value(value) {
    attributeNodeCore(this);
    this._transportNodeValue(`${value}`);
  }
  get ownerElement() { return attributeNodeCore(this).nodeHandle("attribute_node_owner", this._coreHandle); }
  get specified() { return attributeNodeCore(this).status("attribute_node_specified", this._coreHandle) === 1; }
});

export const SDElement = createElementInterface(class SDElement extends SDNode {
  _transportSetAttributeNode(attribute) {
    return withCustomElementReactions(() => {
      const previous = this._domCore.nodeHandle("attribute_node_attach", this._coreHandle, attribute._coreHandle);
      this._deliverCoreTreeRecords();
      return previous;
    }, this._domCore);
  }
  // The Attr methods of Element (attribute_node_*); the core keeps Attr
  // identity. React releases a singleton (<html>, <head>, <body>) with
  // removeAttributeNode.
  getAttributeNode(qualifiedName) {
    return this._domCore.nodeHandle("attribute_node_named", this._coreHandle, ...this._domCore.input(String(qualifiedName)));
  }
  getAttributeNodeNS(namespace, localName) {
    const core = this._domCore;
    return core.nodeHandle("attribute_node_named_ns", this._coreHandle,
      ...core.input(namespace === null || namespace === undefined ? "" : String(namespace)), ...core.input(String(localName)));
  }
  setAttributeNode(attribute) {
    return this.attributes.setNamedItem(attribute);
  }
  setAttributeNodeNS(attribute) {
    return this.attributes.setNamedItemNS(attribute);
  }
  removeAttributeNode(attribute) {
    attributeNodeCore(attribute);
    return this._transportAttributeNode("attribute_node_remove", () => [attribute._coreHandle]);
  }
  get _shadowRoot() {
    return this._domCore.nodeHandle("node_shadow_root", this._coreHandle);
  }
  get _customElementState() {
    return customElementState(this);
  }

  get _requestedScrollLeft() { return scrollRead(this, SCROLL_REQUESTED_LEFT); }
  set _requestedScrollLeft(value) { scrollStore(this, SCROLL_REQUESTED_LEFT, value); }
  get _requestedScrollTop() { return scrollRead(this, SCROLL_REQUESTED_TOP); }
  set _requestedScrollTop(value) { scrollStore(this, SCROLL_REQUESTED_TOP, value); }
  get _scrollLeft() { return scrollRead(this, SCROLL_ACCEPTED_LEFT); }
  set _scrollLeft(value) { scrollStore(this, SCROLL_ACCEPTED_LEFT, value); }
  get _scrollTop() { return scrollRead(this, SCROLL_ACCEPTED_TOP); }
  set _scrollTop(value) { scrollStore(this, SCROLL_ACCEPTED_TOP, value); }
  // The public scroll bindings read these: the offsets of the scroller the
  // element's scroll position belongs to (elementScrollSource), which is the
  // viewport for the scrolling element. Each public scroll read and write
  // passes through one of them; it updates layout in Chrome, so it runs the
  // focus check (scheduleFocusFixup).
  get _cssomRequestedScrollLeft() { scheduleFocusFixup(this); return elementScrollRead(this, SCROLL_REQUESTED_LEFT); }
  get _cssomRequestedScrollTop() { scheduleFocusFixup(this); return elementScrollRead(this, SCROLL_REQUESTED_TOP); }
  get _cssomScrollLeft() { scheduleFocusFixup(this); return layoutGetters.scrollLeft(this); }
  get _cssomScrollTop() { scheduleFocusFixup(this); return layoutGetters.scrollTop(this); }

  _transportSetAttribute(name, value) {
    withCustomElementReactions(() => {
      this._domCore.setAttribute(this._coreHandle, String(name), String(value));
      this._deliverCoreTreeRecords();
    }, this._domCore);
  }
  _transportRemoveAttribute(name) {
    withCustomElementReactions(() => {
      this._domCore.removeAttribute(this._coreHandle, String(name));
      this._deliverCoreTreeRecords();
    }, this._domCore);
  }
  // The setter of a reflection whose setter does more than set the value it
  // gets (element_reflect_set): `number` is the ToBoolean or ToNumber of a
  // boolean, state or integer value, `value` the string or null of a
  // nullable enumerated value.
  _reflectSet(id, number, value = null) {
    const core = this._domCore;
    withCustomElementReactions(() => {
      core.status("element_reflect_set", this._coreHandle, id, number, ...core.nullableInput(value));
      this._deliverCoreTreeRecords();
    }, core);
  }
  _transportRemoveAttributeNS(namespaceURI, localName) {
    withCustomElementReactions(() => {
      this._domCore.removeAttributeNS(this._coreHandle, namespaceURI ?? null, String(localName));
      this._deliverCoreTreeRecords();
    }, this._domCore);
  }
  _transportSetAttributeNS(namespaceURI, qualifiedName, value) {
    const namespace = namespaceURI === null || namespaceURI === undefined ? null : String(namespaceURI);
    const name = String(qualifiedName);
    withCustomElementReactions(() => {
      this._domCore.setAttributeNS(this._coreHandle, namespace, name, String(value));
      this._deliverCoreTreeRecords();
    }, this._domCore);
  }
  _bindingToggleAttribute(name, force) {
    const core = this._domCore;
    let present = false;
    withCustomElementReactions(() => {
      present = core.status("attribute_toggle_member", this._coreHandle, ...core.input(String(name)),
        force === undefined ? ATTRIBUTE_TOGGLE_UNFORCED : force ? 1 : 0) === 1;
      this._deliverCoreTreeRecords();
    }, core);
    return present;
  }
  // An input run toggled this element's boolean attribute in the core (the
  // details disclosure, core/dom/input-run.watpart): its callback
  // records reach the facade as setAttribute's and removeAttribute's do.
  _deliverToggledAttribute() {
    this._dispatchCoreTreeRecords();
  }

  _bindingSheet() {
    return nodeMember(this, "ownerDocument")?._styleSystem?.sheetForElement(this) ?? null;
  }


  _setScrollPosition(left, top, source, behavior = "instant") {
    const target = elementScrollSource(this);
    if (target === null) return;
    if (target instanceof SandomViewport) {
      target._surface._requestViewportScroll(left, top, source, behavior);
      return;
    }
    target._setOwnScrollPosition(left, top, source, behavior);
  }

  _setOwnScrollPosition(left, top, source, behavior) {
    if (this._renderSurface) {
      this._renderSurface._requestElementScroll(this, left, top, source, behavior);
      return;
    }
    if (!scrollRequest(this, left, top, behavior, source)) return;
    if (this._domCore.status("scroll_accept", scrollState(this), scrollRead(this, SCROLL_REQUEST_GENERATION), left, top)) {
      dispatchNativeEvent(this, createEvent("scroll"));
      dispatchNativeEvent(this, createEvent("scrollend"));
    }
  }

  _treeRoot() {
    return nodeMember(this, "getRootNode").call(this);
  }


  // Pointer Events 3 §10.1, §10.2 and hasPointerCapture: the core decides
  // (input_pointer_capture), through the input controller of the
  // element's document (src/dom/input-controller.js); a document without
  // one has no host pointer, and state 0 answers for its mouse.
  setPointerCapture(pointerId) {
    if (arguments.length < 1) throw new TypeError("Failed to execute 'setPointerCapture' on 'Element': 1 argument required, but only 0 present.");
    pointerCapture(this, webIDLLong(pointerId), false);
  }
  releasePointerCapture(pointerId) {
    if (arguments.length < 1) throw new TypeError("Failed to execute 'releasePointerCapture' on 'Element': 1 argument required, but only 0 present.");
    pointerCapture(this, webIDLLong(pointerId), true);
  }
  hasPointerCapture(pointerId) {
    if (arguments.length < 1) throw new TypeError("Failed to execute 'hasPointerCapture' on 'Element': 1 argument required, but only 0 present.");
    const id = webIDLLong(pointerId);
    const controller = nodeMember(this, "ownerDocument")._pointerController;
    if (controller) return controller.has(this, id);
    return this._domCore.status("input_pointer_has_capture", 0n, this._coreHandle, id) !== 0;
  }

  // The layout options a measurement resolves against. An element carries
  // its own options when a host built it through createSandomDOM's
  // factories; every other element falls back to its document's options,
  // so an embedder that sizes the document (mothership-backend's
  // viewportW/viewportH) is answered by drone-side measurement too.
  // Without the fallback every read resolved through the 1280x720
  // default while the render path laid out against the real viewport
  // (BUG-drone-cannot-measure-its-viewport, resolved; see
  // activity/reports/REPORT-2026-10-09-resolved-bug-records.md).
  get _resolvedLayoutOptions() {
    return this._layoutOptions ?? nodeMember(this, "ownerDocument")?._layoutOptions;
  }
  // scrollIntoView(optional arg): length 0.
  scrollIntoView(options = undefined) {
    if (this._scrollIntoView) this._scrollIntoView(options);
    else {layoutGetters.scrollIntoView(
        this,
        options,
        this._resolvedLayoutOptions,
      );}
  }
  // scrollIntoViewIfNeeded(optional boolean centerIfNeeded = true) (Blink):
  // no scroll when the element is in view; else it is centered, or
  // brought to the nearest edge when centerIfNeeded is false.
  scrollIntoViewIfNeeded(centerIfNeeded = true) {
    if (!centerIfNeeded) {
      this.scrollIntoView({ block: "nearest", inline: "nearest" });
      return;
    }
    const inView = withLiveGeometry(this, this._resolvedLayoutOptions, ({ core, handle }) =>
      core.status("geometry_in_root_client", handle, this._coreHandle));
    if (inView === 1) return;
    this.scrollIntoView({ block: "center", inline: "center" });
  }
});
// HTMLImageElement x and y (geometry_image_position).
function imagePosition(image, axis) {
  const surface = image._renderSurface;
  return withLiveGeometry(image, image._resolvedLayoutOptions, ({ core, handle }) =>
    core.status("geometry_image_position", handle, image._coreHandle, axis, surface?._scrollOwner ?? 0n,
      surface?.viewport.width ?? 0, surface?.viewport.height ?? 0));
}
installElementScrollBindings(scrollBindingRuntime, SDElement.prototype);
// scrollIntoView and scrollIntoViewIfNeeded, methods of the class above, as
// the catalog ElementScrollIntoView describes them to hosts that serve them.
recordInstalledBinding(SDElement.prototype, "ElementScrollIntoView");
// The Attr members of Element, Attr's own and those of a NamedNodeMap are
// methods of the classes above (node-collections.js); their catalogs
// describe them to hosts that serve them.
recordInstalledBinding(SDElement.prototype, "ElementAttributeNodeFields");
recordInstalledBinding(Attr.prototype, "AttrFields");
// The Node constants and SDNode's own members (DOM): methods and getters
// of the class above.
recordInstalledBinding(SDNode.prototype, "NodeFields");
// focus() of an element that no other focusable kind covers updates layout
// in Chrome: its focus check tests for a keyboard-focusable scroll container
// over a synchronous layout (input_focus_scroller_candidate).
function runElementActivation(element, operation) {
  if (operation === INPUT_ACTIVATION_FOCUS && element._domCore.status("input_focus_scroller_candidate", element._coreHandle)) {
    withLiveGeometry(element, undefined, ({ core, handle }) =>
      withFocusGeometry(core, handle, () => runInputActivation(element, operation)));
    return;
  }
  runInputActivation(element, operation);
}

export const SDHTMLElement = createElementInterface(class SDHTMLElement extends SDElement {
  // contentEditable (HTML): the keyword of the contenteditable state.
  get contentEditable() {
    return this._domCore.string("element_content_editable", this._coreHandle);
  }
  set contentEditable(value) {
    const text = String(value);
    this._runTreeOperation(() => this._domCore.status("element_content_editable_set", this._coreHandle, ...this._domCore.input(text)));
  }
  // isContentEditable (HTML), from the core (input-activation.watpart).
  get isContentEditable() {
    return this._domCore.status("element_is_content_editable", this._coreHandle) === 1;
  }
}, "autonomous");

export const SDSVGElement = createElementInterface(class SDSVGElement extends SDElement {});

export const SDHTMLTemplateElement = createElementInterface(class SDHTMLTemplateElement extends SDHTMLElement {}, "html");

export class SDCharacterData extends SDNode {
  constructor(nodeType, nodeName, data, ownerDocument) {
    const document = ownerDocument ?? defaultDocument;
    let handle;
    if (nodeType === 3) {
      handle = document._domCore.createText(document._coreHandle, String(data));
    } else if (nodeType === 4) {
      handle = document._domCore.createCdata(
        document._coreHandle,
        String(data),
      );
    } else if (nodeType === 7) {
      handle = document._domCore.createProcessingInstruction(
        document._coreHandle,
        String(nodeName),
        String(data),
      );
    } else if (nodeType === 8) {
      handle = document._domCore.createComment(
        document._coreHandle,
        String(data),
      );
    } else {
      throw new TypeError(`Unsupported character node type ${nodeType}`);
    }
    super(nodeType, nodeName, document, { core: document._domCore, handle });
  }
  _bindingSetData(normalized) {
    this._domCore.status("node_set_data", this._coreHandle, ...this._domCore.input(normalized));
    this._deliverCoreTreeRecords();
  }
  // substringData, replaceData and its forms, and splitText run in the
  // core (nodes.watpart), with the live range steps.
  _bindingSubstringData(offset, count) {
    return this._domCore.string("node_substring_data", this._coreHandle, offset, count);
  }
  _bindingReplaceDataAtEnd(text) {
    this._replaceData(CHARACTER_DATA_END, 0, text);
  }
  _bindingReplaceData(offset, count, text) {
    this._replaceData(offset, count, text);
  }
  _replaceData(offset, count, text) {
    this._runTreeOperation(() =>
      this._domCore.status("node_replace_data", this._coreHandle, offset, count, ...this._domCore.input(text)));
  }
}

export class SDTextNode extends SDCharacterData {
  constructor(data = "", ownerDocument = null) {
    super(3, "#text", data, ownerDocument);
  }
  // splitText(unsigned long offset) (DOM, "split a Text node").
  splitText(offset) {
    const handle = this._runTreeOperation(() => this._domCore.handle("text_split", this._coreHandle, Number(offset) >>> 0));
    const node = this._domCore.wrapperFor(handle);
    this._domCore.status("node_release", handle);
    return node;
  }
  // wholeText (DOM): the data of the contiguous Text nodes.
  get wholeText() {
    return this._domCore.string("text_whole_text", this._coreHandle);
  }
}

export class SDComment extends SDCharacterData {
  constructor(data, ownerDocument = null) {
    super(8, "#comment", data, ownerDocument);
  }
}

export class SDCDATASection extends SDTextNode {
  constructor(data, ownerDocument = null) {
    return Reflect.construct(SDCharacterData, [4, "#cdata-section", data, ownerDocument], new.target);
  }
}

export class SDProcessingInstruction extends SDCharacterData {
  constructor(target, data, ownerDocument = null) {
    super(7, String(target), data, ownerDocument);
  }
}

export class SDDocumentFragment extends SDNode {
  constructor(ownerDocument = null) {
    const document = ownerDocument ?? defaultDocument;
    const handle = document._domCore.createFragment(document._coreHandle);
    super(11, "#document-fragment", document, {
      core: document._domCore,
      handle,
    });
  }
}
export class SDShadowRoot extends SDDocumentFragment {
  // An illegal constructor (WebIDL): a shadow root is made from the
  // prototype by attachShadow, so no path reaches super().
  // deno-lint-ignore constructor-super
  constructor() {
    throw new TypeError("Illegal constructor");
  }
  get activeElement() {
    return this._activeElement;
  }
  _invalidateStyles() {
    this.ownerDocument?._invalidateStyles();
  }
  _notifyMutation(kind, detail, record = null, effects = 0) {
    this._renderSurface?._broadcastMutation(kind, this.host, detail);
    if (effects & CALLBACK_EFFECT_RESTYLE) this.ownerDocument?._styleSystem?.reconcileSoon();
    scheduleMutationObservers(this._domCore);
  }
}
export class SDDocumentType extends SDNode {
  constructor(name, publicId = "", systemId = "", ownerDocument = null) {
    const document = ownerDocument ?? defaultDocument;
    const handle = document._domCore.createDoctype(
      document._coreHandle,
      String(name),
      String(publicId),
      String(systemId),
    );
    super(10, String(name), document, { core: document._domCore, handle });
  }
}
export const SDHTMLInputElement = createElementInterface(class SDHTMLInputElement extends SDHTMLElement {
  get value() {
    return super.value;
  }
  set value(value) {
    super.value = value;
  }
  // width and height (HTML §4.10.5.1.20): an image button's rendered
  // image size, else its dimension attribute, else its image's natural
  // size, as an img's; 0 for another type, which has no image. Setting
  // reflects the attribute.
  get width() {
    return this.type === "image" ? imageDimension(this, IMAGE_AXIS_WIDTH) : 0;
  }
  set width(value) {
    this.setAttribute("width", unsignedLongAttributeValue(this._domCore, value));
  }
  get height() {
    return this.type === "image" ? imageDimension(this, IMAGE_AXIS_HEIGHT) : 0;
  }
  set height(value) {
    this.setAttribute("height", unsignedLongAttributeValue(this._domCore, value));
  }
}, "html");
installInputTypeBindings(inputControlRuntime, SDHTMLInputElement.prototype);

export const SDHTMLSelectElement = createElementInterface(class SDHTMLSelectElement extends SDHTMLElement {
  // Own-property accessors, matching SDHTMLInputElement: libraries drive
  // controlled native selects through
  // Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set
  // (Radix Select, React's input value tracking), which requires the
  // accessor to live on THIS prototype, not the SDElement base.
  get value() {
    return super.value;
  }
  set value(value) {
    super.value = value;
  }
  get selectedIndex() {
    return super.selectedIndex;
  }
  set selectedIndex(value) {
    super.selectedIndex = value;
  }
}, "html");

export const SDHTMLButtonElement = createElementInterface(class SDHTMLButtonElement extends SDHTMLElement {}, "html");
export const SDHTMLFormElement = createElementInterface(class SDHTMLFormElement extends SDHTMLElement {}, "html");
installFormSubmissionBindings({ requestSubmit, runInputActivation }, SDHTMLFormElement.prototype);
// Form controls whose members src/dom/form-dom.js installs.
export const SDHTMLTextAreaElement = createElementInterface(class SDHTMLTextAreaElement extends SDHTMLElement {}, "html");
export const SDHTMLOptionElement = createElementInterface(class SDHTMLOptionElement extends SDHTMLElement {}, "html");
export const SDHTMLFieldSetElement = createElementInterface(class SDHTMLFieldSetElement extends SDHTMLElement {}, "html");
export const SDHTMLOutputElement = createElementInterface(class SDHTMLOutputElement extends SDHTMLElement {}, "html");
export const SDHTMLLabelElement = createElementInterface(class SDHTMLLabelElement extends SDHTMLElement {}, "html");
// datalist.options (HTML): the option descendants.
export const SDHTMLDataListElement = createElementInterface(class SDHTMLDataListElement extends SDHTMLElement {
  get options() {
    return this._optionsCollection ??= descendantCollection(this, "option");
  }
}, "html");
// table.rows and table.tBodies (HTML): the rows of its thead children
// first, then its own and its tbody children's rows, then its tfoot
// children's rows, each in tree order.
// The caption, tHead and tFoot members and the create, delete and insert
// methods follow HTML, "The table element": the core makes their changes
// (table-elements.watpart).
export const SDHTMLTableElement = createElementInterface(class SDHTMLTableElement extends SDHTMLElement {
  get rows() {
    return this._rowsCollection ??= filteredCollection(this, COLLECTION_SCOPE_CHILDREN, COLLECTION_FILTER_TABLE_ROWS);
  }
  get tBodies() {
    return this._bodiesCollection ??= childCollection(this, "tbody");
  }
  get caption() {
    return tablePart(this, TABLE_PART_CAPTION);
  }
  set caption(value) {
    if (value != null && !(value instanceof additionalElementInterfaces.HTMLTableCaptionElement)) {
      throw new TypeError("Failed to set the 'caption' property on 'HTMLTableElement': Failed to convert value to 'HTMLTableCaptionElement'.");
    }
    tableChange(this, "table_part_set", TABLE_PART_CAPTION, value?._coreHandle ?? 0n);
  }
  createCaption() {
    return tableCreate(this, "table_create_caption");
  }
  deleteCaption() {
    tableChange(this, "table_delete_part", TABLE_PART_CAPTION);
  }
  get tHead() {
    return tablePart(this, TABLE_PART_HEAD);
  }
  set tHead(value) {
    tableSectionValue(value, "tHead");
    tableChange(this, "table_part_set", TABLE_PART_HEAD, value?._coreHandle ?? 0n);
  }
  createTHead() {
    return tableCreate(this, "table_create_head");
  }
  deleteTHead() {
    tableChange(this, "table_delete_part", TABLE_PART_HEAD);
  }
  get tFoot() {
    return tablePart(this, TABLE_PART_FOOT);
  }
  set tFoot(value) {
    tableSectionValue(value, "tFoot");
    tableChange(this, "table_part_set", TABLE_PART_FOOT, value?._coreHandle ?? 0n);
  }
  createTFoot() {
    return tableCreate(this, "table_create_foot");
  }
  deleteTFoot() {
    tableChange(this, "table_delete_part", TABLE_PART_FOOT);
  }
  createTBody() {
    return tableCreate(this, "table_create_body");
  }
  insertRow(index = undefined) {
    return tableCreate(this, "table_insert_row", toLong(index), index === undefined ? 0 : 1);
  }
  deleteRow(index) {
    tableChange(this, "table_delete_row", toLong(index), arguments.length === 0 ? 0 : 1);
  }
}, "html");
// A table change of the core (table-elements.watpart), with its records
// and reactions.
function tableChange(table, exportName, ...args) {
  table._runTreeOperation(() => table._domCore.status(exportName, table._coreHandle, ...args));
}
// A table change that answers the element it creates or finds.
function tableCreate(table, exportName, ...args) {
  const core = table._domCore;
  let handle;
  table._runTreeOperation(() => {
    handle = core.handle(exportName, table._coreHandle, ...args);
  });
  return core.wrapperFor(handle);
}
// A node that a table_* export answers for `table`.
function tableAnswer(table, exportName, ...args) {
  const core = table._domCore;
  return core.wrapperFor(core.handle(exportName, table._coreHandle, ...args));
}
function tablePart(table, part) {
  return tableAnswer(table, "table_part", part);
}
// The tHead and tFoot setters: the IDL type HTMLTableSectionElement; the
// core checks the part (table_part_set).
function tableSectionValue(value, member) {
  if (value == null) return;
  if (!(value instanceof additionalElementInterfaces.HTMLTableSectionElement)) {
    throw new TypeError(`Failed to set the '${member}' property on 'HTMLTableElement': Failed to convert value to 'HTMLTableSectionElement'.`);
  }
}
// WebIDL `long`: ToNumber, then ToInt32.
function toLong(value) {
  return Number(value) | 0;
}
// tr.cells (HTML): its td and th children. A row's cells, a section's
// rows and their indexes follow HTML 4.9.5, 4.9.8 and 4.9.9; the core
// makes the changes (table-elements.watpart, kind 1 rows, kind 2 cells).
export const SDHTMLTableRowElement = createElementInterface(class SDHTMLTableRowElement extends SDHTMLElement {
  get cells() {
    return this._cellsCollection ??= childCollection(this, "td,th");
  }
  get rowIndex() {
    return this._domCore.status("table_child_index", this._coreHandle, 1);
  }
  get sectionRowIndex() {
    return this._domCore.status("table_child_index", this._coreHandle, 2);
  }
  insertCell(index = undefined) {
    return tableCreate(this, "table_child_insert", 2, toLong(index), index === undefined ? 0 : 1);
  }
  deleteCell(index) {
    tableChange(this, "table_child_delete", 2, toLong(index), arguments.length === 0 ? 0 : 1);
  }
}, "html");
// map.areas (HTML): the area descendants.
export const SDHTMLMapElement = createElementInterface(class SDHTMLMapElement extends SDHTMLElement {
  get areas() {
    return this._areasCollection ??= descendantCollection(this, "area");
  }
}, "html");
// The a element (HTML, HTMLAnchorElement).
export const SDHTMLAnchorElement = createElementInterface(class SDHTMLAnchorElement extends SDHTMLElement {}, "html");
export const SDHTMLCanvasElement = createElementInterface(class SDHTMLCanvasElement extends SDHTMLElement {
  _getContextFromString(contextIdentifier, options) {
    if (this._canvasContextType === "placeholder") {
      throw new DOMException(
        "HTMLCanvasElement.getContext: Cannot get context from a canvas that has transferred its control to offscreen.",
        "InvalidStateError",
      );
    }
    if (contextIdentifier === "2d") {
      const settings = convertCanvas2DSettings(options);
      if (this._canvasContextType === "2d") return this._canvasContext;
      if (this._canvasContextType !== null) return null;
      // The 2D context takes over the canvas resource that the element
      // registered, so paint reaches its bitmap through the same source.
      const resourceHandle = this._canvasContext._resourceHandle;
      const context = createCanvasRenderingContext2D(this, settings, resourceHandle);
      this.ownerDocument?._canvasContexts?.delete(this._canvasContext);
      this.ownerDocument?._canvasContexts?.add(context);
      this._canvasContext = context;
      this._canvasContextType = "2d";
      return context;
    }
    const identifier = contextIdentifier.toLowerCase();
    if (identifier !== "webgpu") return null;
    if (
      this._canvasContextType !== null && this._canvasContextType !== identifier
    ) {
      return null;
    }
    const graphicsCapability = this.ownerDocument?._componentEnvironment?.gpu ??
      globalThis.navigator?.gpu;
    if (!graphicsCapability) return null;
    this._canvasContextType = identifier;
    return this._canvasContext;
  }
  toBlob(callback, type = undefined, quality = undefined) {
    canvasToBlob(this, arguments.length, callback, type, quality);
  }
  toDataURL(type = undefined, quality = undefined) {
    return canvasToDataURL(this, type, quality);
  }
  transferControlToOffscreen() {
    return transferControlToOffscreen(this);
  }
  _notifyCanvasPaint() {
    this._renderSurface?._broadcastMutation("canvas-paint", this);
  }
  _notifyCanvasSize() {
    this._renderSurface?._broadcastMutation("canvas-size", this);
  }
}, "html");

export const SDHTMLScriptElement = createElementInterface(class SDHTMLScriptElement extends SDHTMLElement {
  get async() {
    return scriptElementAsync(this);
  }
  set async(value) {
    setScriptElementAsync(this, Boolean(value));
  }
  get text() {
    return this._domCore.string("node_child_text", this._coreHandle);
  }
  set text(value) {
    this.textContent = String(value);
  }
}, "html");

function webIDLLong(value) {
  return +value | 0;
}

// setPointerCapture, or releasePointerCapture with `release`, of `element`
// for pointer `pointerId`.
function pointerCapture(element, pointerId, release) {
  const controller = nodeMember(element, "ownerDocument")._pointerController;
  if (controller) {
    controller.capture(element, pointerId, release);
    return;
  }
  // Without host input the steps terminate or throw.
  element._domCore.status("input_pointer_capture", 0n, element._coreHandle, pointerId, release ? 1 : 0);
}

function webIDLDouble(value) {
  const number = +value;
  if (!Number.isFinite(number)) throw new TypeError(`Expected a finite double; received ${number}`);
  return number;
}

function reflectNumericValue(kind, convert) {
  return {
    get() {
      return this._domCore.status("element_numeric_value", this._coreHandle, kind, 0, 0);
    },
    set(value) {
      const number = convert(value);
      const normalized = this._domCore.status("element_numeric_value", this._coreHandle, kind, 1, number);
      this.setAttribute("value", String(normalized));
    },
    enumerable: true,
    configurable: true,
  };
}

export const SDHTMLImageElement = createElementInterface(class SDHTMLImageElement extends SDHTMLElement {
  // x and y (CSSOM View, HTMLImageElement): the box's position in the
  // document, truncated; 0 without a box.
  get x() {
    return imagePosition(this, IMAGE_POSITION_X);
  }
  get y() {
    return imagePosition(this, IMAGE_POSITION_Y);
  }
  get width() {
    return imageDimension(this, IMAGE_AXIS_WIDTH);
  }
  set width(value) {
    this.setAttribute("width", unsignedLongAttributeValue(this._domCore, value));
  }
  get height() {
    return imageDimension(this, IMAGE_AXIS_HEIGHT);
  }
  set height(value) {
    this.setAttribute("height", unsignedLongAttributeValue(this._domCore, value));
  }
  get naturalWidth() {
    return imageNaturalWidth(this);
  }
  get naturalHeight() {
    return imageNaturalHeight(this);
  }
  get complete() {
    return imageComplete(this);
  }
  get currentSrc() {
    return imageCurrentSrc(this);
  }
  decode() {
    return imageDecode(this);
  }
}, "html");

export const SDHTMLSourceElement = createElementInterface(class SDHTMLSourceElement extends SDHTMLElement {}, "html");

// The host makes the document of an iframe (docs/specifications/
// component-environment.md, `frames`).
export const SDHTMLIFrameElement = createElementInterface(class SDHTMLIFrameElement extends SDHTMLElement {
  get contentDocument() {
    return this.ownerDocument._environmentOptions?.frames?.contentDocument(this) ?? null;
  }
  get contentWindow() {
    return this.ownerDocument._environmentOptions?.frames?.contentWindow(this) ?? null;
  }
}, "html");

// A walker's core record lives as long as the walker, or until a disposal
// frees the document of its root or its current node, whose references the
// record holds: the record goes first (releaseDisposedTreeWalkers), and the
// walker answers no more.
const liveTreeWalkers = new Set();
const treeWalkerFinalizer = new FinalizationRegistry((state) => {
  liveTreeWalkers.delete(state);
  state.core.status("tree_walker_release", state.handle);
});
const treeWalkerState = new WeakMap();
const treeWalkerCores = new WeakSet();
function releaseDisposedTreeWalkers(core, documentHandle) {
  const inDocument = (node) => node === documentHandle || core.handle("node_owner_document", node) === documentHandle;
  for (const state of liveTreeWalkers) {
    if (state.core !== core) continue;
    if (!inDocument(core.handle("tree_walker_root", state.handle)) &&
      !inDocument(core.handle("tree_walker_current", state.handle))) continue;
    liveTreeWalkers.delete(state);
    treeWalkerFinalizer.unregister(state);
    core.status("tree_walker_release", state.handle);
  }
}

// TreeWalker (DOM 6.2): the core keeps the root, the current node and
// whatToShow and runs each traversal (tree-walker.watpart); the walker
// calls its filter when a traversal waits for it.
export class SDTreeWalker {
  constructor(root, whatToShow = 0xFFFFFFFF, filter = null) {
    const core = domCoreForWrapper(root) ?? sharedDomCore;
    const handle = core.handle("tree_walker_create", root._coreHandle, Number(whatToShow) >>> 0);
    const state = { core, handle };
    treeWalkerState.set(this, { core, handle, filter });
    liveTreeWalkers.add(state);
    treeWalkerFinalizer.register(this, state, state);
    if (!treeWalkerCores.has(core)) {
      treeWalkerCores.add(core);
      core.documentPredisposalListeners.add((documentHandle) => releaseDisposedTreeWalkers(core, documentHandle));
    }
  }
  get root() {
    const { core, handle } = treeWalkerState.get(this);
    return core.wrapperFor(core.handle("tree_walker_root", handle));
  }
  get whatToShow() {
    const { core, handle } = treeWalkerState.get(this);
    return core.status("tree_walker_what_to_show", handle) >>> 0;
  }
  get filter() {
    return treeWalkerState.get(this).filter;
  }
  get currentNode() {
    const { core, handle } = treeWalkerState.get(this);
    return core.wrapperFor(core.handle("tree_walker_current", handle));
  }
  set currentNode(node) {
    const { core, handle } = treeWalkerState.get(this);
    core.status("tree_walker_current_set", handle, ensureNode(node)._coreHandle);
  }
  parentNode() { return this._traverse(TREE_WALKER_PARENT_NODE); }
  firstChild() { return this._traverse(TREE_WALKER_FIRST_CHILD); }
  lastChild() { return this._traverse(TREE_WALKER_LAST_CHILD); }
  previousSibling() { return this._traverse(TREE_WALKER_PREVIOUS_SIBLING); }
  nextSibling() { return this._traverse(TREE_WALKER_NEXT_SIBLING); }
  previousNode() { return this._traverse(TREE_WALKER_PREVIOUS_NODE); }
  nextNode() { return this._traverse(TREE_WALKER_NEXT_NODE); }
  // One traversal: each node that it waits to filter goes to the filter (a
  // NodeFilter callback interface, WebIDL), whose answer, an unsigned
  // short, the core takes. A filter that throws ends the traversal.
  _traverse(operation) {
    const { core, handle, filter } = treeWalkerState.get(this);
    let status = core.status("tree_walker_begin", handle, operation);
    while (status === TREE_WALKER_FILTER) {
      const node = core.wrapperFor(core.handle("tree_walker_candidate", handle));
      let decision;
      try {
        decision = callNodeFilter(filter, node);
      } catch (error) {
        core.status("tree_walker_abort", handle);
        throw error;
      }
      status = core.status("tree_walker_decide", handle, decision);
    }
    return core.wrapperFor(core.handle("tree_walker_answer", handle));
  }
}

// The answer of NodeFilter `filter` for `node` (WebIDL "call a user
// object's operation"): a callable filter is called with an undefined
// this, another object's acceptNode with the object as this. Null accepts.
function callNodeFilter(filter, node) {
  if (filter === null || filter === undefined) return 1;
  let result;
  if (typeof filter === "function") {
    result = Reflect.apply(filter, undefined, [node]);
  } else {
    const acceptNode = filter.acceptNode;
    if (typeof acceptNode !== "function") {
      throw new TypeError(`NodeFilter: acceptNode is ${typeof acceptNode}, not a function`);
    }
    result = Reflect.apply(acceptNode, filter, [node]);
  }
  return (Number(result) >>> 0) & 0xFFFF;
}

// Delivers the records of the selectedcontent updates of `core`, in a
// custom element reaction scope as _dispatchCoreTreeRecords does.
function dispatchSelectedContentRecords(core) {
  withCustomElementReactions(() => SDNode.prototype._deliverCoreTreeRecords.call(null, core), core);
}

// The wrapper of a node of document `ownerHandle` (node_owner_document).
function wrapOwnedNode(core, nodeHandle, ownerHandle) {
  if (ownerHandle === 0n) {
    // A document that the core made, which no wrapper made (a drone's
    // DOMImplementation): its wrapper, without a browsing context.
    if (core.status("node_type", nodeHandle) === 9) {
      return new SDDocument({
        core, handle: nodeHandle, url: core.string("document_url", nodeHandle),
        xmlDocument: core.status("document_is_xml", nodeHandle) === 1, browsingContext: false,
      });
    }
    throw new Error(`Missing document wrapper for handle ${nodeHandle}`);
  }
  const node = wrapExistingNode(core, nodeHandle, core.wrapperFor(ownerHandle));
  // A render surface connects every node of its subtree, but the link lives
  // on the wrapper. Under a surface root outside a document's tree, a node
  // without a box (an SVG `<stop>`) has no other holder, so its wrapper can
  // be collected and recreated here. The surface root is retained by its
  // surface, so the nearest parent (or shadow host) carries the surface this
  // node belongs to.
  const parent = nodeMember(node, "parentNode") ?? (node.nodeType === 11 ? node.host : null);
  node._renderSurface = parent?._renderSurface ?? null;
  return node;
}

export class SDDocument extends SDNode {
  // The document URL, which session history replaces (document_set_url).
  get URL() {
    return this._domCore.string("document_url", this._coreHandle);
  }
  get documentURI() {
    return this._domCore.string("document_url", this._coreHandle);
  }
  constructor({
    url = "about:blank",
    xmlDocument = false,
    host = noResourceHost,
    environment = {},
    customElements = null,
    reportException = null,
    core = sharedDomCore,
    fontRegistry,
    enterRealm = null,
    clock = null,
    browsingContext = true,
    handle: existingHandle = null,
  } = {}) {
    const normalizedURL = new URL(url).href;
    if (fontRegistry && fontRegistry.core !== core) {
      throw new TypeError("The font registry belongs to a different renderer core");
    }
    // A document that the core made (a drone's DOMImplementation) gets its
    // wrapper when the page first meets it; whoever made it keeps it, so its
    // wrapper's end does not dispose of it.
    const handle = existingHandle ?? core.createDocument(normalizedURL, Boolean(xmlDocument));
    super(9, "#document", null, { core, handle });
    if (existingHandle === null) core.registerDocumentWrapper(this, handle);
    // A core-owned callback must not capture this constructor's context:
    // its selection callback retains the document in that same context.
    core.wrapperFactory ??= wrapOwnedNode.bind(null, core);
    core.slotChangeHandler ??= queueSlotChange;
    core.detailsToggleHandler ??= queueTopLayerTask;
    // A select's selectedcontent changed by a step without tree records of
    // its own (core/dom/selected-content.watpart): its records reach the
    // facade as a tree operation's do.
    core.selectedContentHandler ??= dispatchSelectedContentRecords;
    // Each change invalidates the selection at once; the event is
    // scheduled (Selection API, "schedule a selectionchange event"): a
    // change while one is scheduled queues none, and the queued task fires
    // one event that does not bubble at the document.
    this._selectionChangeScheduled = false;
    this._selection = new SDSelection(this, (changedNode) => {
      changedNode?._notifyMutation("selection");
      if (this._selectionChangeScheduled) return;
      this._selectionChangeScheduled = true;
      documentScripts(this).queueTask(() => {
        this._selectionChangeScheduled = false;
        dispatchNativeEvent(this, createEvent("selectionchange"));
      });
    });
    this._defaultView = null;
    // Every resource demand of this document goes to the host resource
    // session; a document without a host refuses its first demand. A demand
    // that names no base resolves against the document base URL at the time
    // of the demand, so a <base> element applies.
    this._resources = createDocumentResourceLoader({ host, documentURL: normalizedURL, settleInTask: (promise) => settleInDocumentTask(this, promise) });
    this._resolveResource = (demand) =>
      this._resources.resolveResource(
        demand.baseURL === undefined ? { ...demand, baseURL: this.baseURI } : demand,
      );
    this._sandomFontRegistry = fontRegistry ?? core.defaultFontRegistry ??
      (core.defaultFontRegistry = core === defaultFontRegistry.core
        ? defaultFontRegistry
        : createFontRegistry({ core }));
    this._styleSystem = createDocumentStyleSystem(this, environment);
    // The viewport that vw, vh, vmin and vmax of this document and its
    // synchronous layout resolve against. Each document has its own, also
    // when documents share a core: a render surface, a layout of the
    // document or its host sets it (_setViewport).
    this._setViewport(this._styleSystem.environment.viewportWidth, this._styleSystem.environment.viewportHeight);
    // Diagnostics of images that failed to load or decode: render surfaces
    // record them, a prepared document gives them to the host.
    this._brokenImageDiagnostics = new Map();
    // The file inputs activated without the host's file chooser
    // (src/dom/host-picker.js), one diagnostic each.
    this._fileChooserDiagnostics = new Map();
    // Diagnostics of properties a transition or an animation names that the
    // core does not animate, per element (src/dom/style.js).
    this._unanimatedPropertyDiagnostics = new Map();
    // Background exception sink for this document's realm. A component
    // session routes lifecycle, animation-frame, and background render
    // failures here so they fail the session loudly instead of escaping
    // as an unobserved worker error (silence in a browser worker).
    this._reportException = reportException;
    // The host's callback: a document with scripts reports each uncaught
    // exception, unhandled rejection and failed script load of its page to
    // it, after the page's own listeners (src/dom/scripts.js).
    this._hostReportException = reportException;
    // The entry into the realm of this document's classic scripts
    // (`enterDocumentRealm` in src/dom/document-realm.js), given by the code
    // that makes a document with a window. A document without one, such as
    // one from DOMParser, has scripting disabled, as a document without a
    // browsing context has in a browser.
    this._enterRealm = enterRealm;
    // The document's clock (src/dom/document-clock.js): the clock its host
    // injected, or null until the page begins and fixes one.
    this._clock = clock;
    // The document's registry, which its window's customElements gives
    // (component-globals.js).
    this._customElements = customElements ?? new CustomElementRegistry({
      core,
      supportedBuiltIns: new Map([["button", SDHTMLButtonElement]]),
      // A reaction's exception goes to the document's current reporter,
      // which its scripts replace (src/dom/scripts.js).
      ...(reportException ? { reportException: (error) => this._reportException(error) } : {}),
    });
    this._canvasContexts = new Set();
    // HTML, "look up a custom element definition": a document without a
    // browsing context (from DOMParser or DOMImplementation) finds no
    // definition, so the core keeps no registry for it.
    if (browsingContext) this.customElements._registerDocument(this);
    concealHostState(this);
    // The host state that the document's surfaces, input, scripts and
    // page globals give it later (sandom-dom.js, input-controller.js,
    // render-surface.js, attach.js, scripts.js, document-realm.js,
    // component-environment.js, component-globals.js, highlights.js,
    // offscreen-canvas.js).
    defineHostSlots(this, {
      _sandomSceneRendererRuntime: undefined,
      _pointerController: undefined,
      _editingCommands: undefined,
      _liveRenderSurfaces: undefined,
      _preferredCanvasDevicePending: undefined,
      _scriptProcessing: undefined,
      _componentEnvironment: undefined,
      _offscreenCanvasConstructor: undefined,
      _reevaluateMediaQueryLists: undefined,
      _documentTimers: undefined,
      _pendingAnimationFrameCallbacks: undefined,
      _cssNamespace: undefined,
      _realm: undefined,
      _rasterPlanRecorders: undefined,
      _componentRenderSurface: undefined,
      _resizeObservers: undefined,
      _intersectionObservers: undefined,
    });
    if (new.target === SDDocument) {
      Object.setPrototypeOf(this, xmlDocument ? SDXMLDocument.prototype : SDHTMLDocument.prototype);
    }
  }
  // A new event of the interface that `interfaceName` names, which
  // initEvent() initializes (DOM "createEvent(interface)").
  createEvent(interfaceName) {
    return arguments.length < 1 ? createLegacyEvent() : createLegacyEvent(interfaceName);
  }
  // A new Attr of this document, owned by no element
  // (document_create_attribute, document_create_attribute_ns).
  createAttribute(localName) {
    const name = String(localName);
    return this._transportAttributeNode("document_create_attribute", () => this._domCore.input(name));
  }
  createAttributeNS(namespace, qualifiedName) {
    const core = this._domCore;
    const namespaceText = namespace === null || namespace === undefined ? "" : String(namespace);
    const name = String(qualifiedName);
    return this._transportAttributeNode("document_create_attribute_ns",
      () => [...core.input(namespaceText), ...core.input(name)]);
  }
  get _xmlDocument() {
    return this._domCore.isXmlDocument(this._coreHandle);
  }
  set _xmlDocument(value) {
    this._domCore.setXmlDocument(this._coreHandle, Boolean(value));
    const prototype = Object.getPrototypeOf(this);
    if (prototype === SDHTMLDocument.prototype || prototype === SDXMLDocument.prototype) {
      Object.setPrototypeOf(this, this._xmlDocument ? SDXMLDocument.prototype : SDHTMLDocument.prototype);
    }
  }
  // A change of a registered highlight or of its ranges repaints the
  // document's text as a selection change does (CSS Custom Highlight API 1
  // §5.1).
  _repaintHighlights() {
    this.documentElement?._notifyMutation("selection");
  }
  _bindingDefaultView(value) {
    this._defaultView = value;
    if (value) {
      value.getComputedStyle = (element, pseudoElement = null) =>
        this.getComputedStyle(element, pseudoElement);
      value.getSelection = () => this.getSelection();
      value.CSS = cssNamespaceFor(this);
      value.customElements = this.customElements;
    }
  }
  // The document's custom element registry (host state, which the window's
  // customElements exposes).
  get customElements() { return this._customElements; }
  get readyState() {
    return documentReadyState(this);
  }
  // Page visibility (HTML "update the visibility state"): the host that
  // shows the document sets it; a document is visible until then.
  get visibilityState() {
    return this.hidden ? "hidden" : "visible";
  }
  get hidden() {
    return this._domCore.status("document_hidden", this._coreHandle) === 1;
  }
  _setVisibilityState(state) {
    if (state !== "visible" && state !== "hidden") {
      throw new TypeError(`Unknown visibility state ${JSON.stringify(state)}; expected "visible" or "hidden"`);
    }
    if (this._domCore.status("document_visibility_set", this._coreHandle, Number(state === "hidden")) === 0) return;
    dispatchNativeEvent(this, createEvent("visibilitychange", { bubbles: true }));
  }
  // The cookies of the document's address, which its host keeps
  // (environment.cookies). A document without them is cookie-averse (HTML,
  // "document.cookie"): it has no cookie and stores none.
  get cookie() {
    return this._environmentOptions?.cookies?.read() ?? "";
  }
  set cookie(value) {
    this._environmentOptions?.cookies?.store(String(value).toWellFormed());
  }
  // The address of the document that led to this one (environment.referrer).
  get referrer() {
    return this._environmentOptions?.referrer ?? "";
  }
  // The date of the document's file (environment.lastModified), or the date
  // now for a document whose host knows none.
  get lastModified() {
    return lastModifiedText(this, this._environmentOptions?.lastModified);
  }
  get currentScript() {
    return documentCurrentScript(this);
  }
  get images() {
    this._imageCollection ??= this.getElementsByTagName("img");
    return this._imageCollection;
  }
  // The document collections of HTML: links (a and area with href),
  // anchors (a with name), scripts, embeds and plugins (embed).
  get links() {
    return this._linksCollection ??= descendantCollection(this, "a,area", "href");
  }
  get anchors() {
    return this._anchorsCollection ??= descendantCollection(this, "a", "name");
  }
  get scripts() {
    return this._scriptsCollection ??= descendantCollection(this, "script");
  }
  get embeds() {
    return this._embedsCollection ??= descendantCollection(this, "embed");
  }
  get plugins() {
    return this.embeds;
  }
  // The parser made images (src/dom/scripts.js, input-preprocessors.js):
  // they start to load.
  _imagesParsed() {
    imagesParsed(this);
  }
  // Whether an image request delays the window load event.
  get _imagesDelayLoadEvent() {
    return imagesDelayLoadEvent(this);
  }
  // Resolves when no image request delays the load event: the task that
  // fires each image's load or error event has run.
  async _imagesLoaded() {
    if (!this._imagesDelayLoadEvent) return;
    await documentScripts(this).until(() => !this._imagesDelayLoadEvent);
  }
  write(...text) {
    documentWrite(this, text, false);
  }
  writeln(...text) {
    documentWrite(this, text, true);
  }
  open() {
    return documentOpen(this);
  }
  close() {
    documentClose(this);
  }
  _readyForRendering() {
    return this._styleSystem.ready();
  }
  // Every CSSOM mutation of an adopted or owned sheet lands here
  // (replaceSync/replace, insertRule/deleteRule, a live rule's own
  // declarations), as does an adoptedStyleSheets assignment. The cascade
  // changed for the whole document and no node carries the change, so a
  // live render loop has nothing to wake it: report it to every live
  // surface over a tree of this document, attached to it or not
  // (render-surface.js keeps the set), which marks each dirty and schedules
  // a frame. No node enters the mutated set - the core's own style
  // invalidation above already classifies how wide the damage is, and the
  // frame decides scene reuse from the style generation, so this costs no
  // more than the restyle already does.
  _invalidateStyles() {
    this._styleSystem.invalidate();
    for (const surface of this._liveRenderSurfaces ?? []) {
      surface._recordMutation("stylesheet", null, undefined);
    }
  }
  // Sets the viewport of the document (`_viewport`) in the document and in
  // its core record (document_viewport_set). A change of the size makes
  // every computed record of the document resolve again; a change of the
  // scale alone snaps the records' line widths again. Without a scale it
  // keeps the document's scale, else the host's devicePixelRatio, else 1.
  _setViewport(width, height, deviceScale = this._viewport?.deviceScale ?? globalThis.devicePixelRatio ?? 1) {
    if (this._viewport?.width === width && this._viewport?.height === height && this._viewport?.deviceScale === deviceScale) return;
    this._viewport = { width, height, deviceScale };
    this._domCore.documentViewport(this._coreHandle, width, height, deviceScale);
  }
  _createUncustomizedElement(tag, namespaceURI = HTML_NS) {
    const core = this._domCore;
    const handle = core.createElement(this._coreHandle, namespaceURI, String(tag));
    const element = wrapExistingNode(core, handle, this);
    core.registerWrapper(element, handle, true, this._coreHandle);
    return element;
  }
  _createPublicElement(namespaceURI, name, namespaceAware) {
    const core = this._domCore;
    const handle = core.createPublicElement(this._coreHandle, namespaceURI, name,
      this.contentType ?? "", namespaceAware);
    const element = wrapExistingNode(core, handle, this);
    core.registerWrapper(element, handle, true, this._coreHandle);
    return element;
  }
  // createElement and createElementNS: the core validates the name and
  // creates the element; the registry constructs it with the is option.
  _transportCreateElement(tag, options) {
    const name = String(tag);
    const is = elementCreationIs(options);
    return withCustomElementReactions(
      () => this.customElements._construct(this._createPublicElement(null, name, false), is), this._domCore);
  }
  _transportCreateElementNS(namespaceURI, tag, options) {
    const namespace = namespaceURI === null || namespaceURI === undefined ? null : String(namespaceURI);
    const name = String(tag);
    const is = elementCreationIs(options);
    return withCustomElementReactions(
      () => this.customElements._construct(this._createPublicElement(namespace, name, true), is), this._domCore);
  }
  async _shutdownCanvasContexts() {
    const contexts = [...this._canvasContexts];
    this._canvasContexts.clear();
    await Promise.all(contexts.map((context) => context.shutdown()));
  }
  _transportImportNode(node, deep = false) {
    const source = ensureNode(node);
    if (source._domCore !== this._domCore) {
      throw new DOMException(
        "The node belongs to a different DOM core instance",
        "WrongDocumentError",
      );
    }
    return cloneNodeInto(source, this, Boolean(deep));
  }
  _transportAdoptNode(node) {
    const adopted = ensureNode(node);
    adopted._adoptSubtree(this);
    return adopted;
  }
}

// The is member of an ElementCreationOptions dictionary; a string option
// (the legacy form) gives none.
function elementCreationIs(options) {
  if (options === null || (typeof options !== "object" && typeof options !== "function")) return null;
  const is = options.is;
  return is === undefined ? null : String(is);
}

// Document.createAttribute and createAttributeNS (its catalog), and the
// own members of Text and ShadowRoot.
recordInstalledBinding(SDDocument.prototype, "DocumentAttributeFields");
recordInstalledBinding(SDTextNode.prototype, "TextFields");
recordInstalledBinding(SDDocument.prototype, "DocumentStateFields");
recordInstalledBinding(SDTreeWalker.prototype, "TreeWalkerFields");
recordInstalledBinding(SDShadowRoot.prototype, "ShadowRootFields");
export class SDHTMLDocument extends SDDocument {}
export class SDXMLDocument extends SDDocument {}

export const DOMParser = createDOMParserClass({
  createDocument: () => new SDDocument({ browsingContext: false }),
  parseHTMLDocument,
  parseXMLDocument,
});
Object.defineProperty(DOMParser.prototype, Symbol.toStringTag, { value: "DOMParser", configurable: true });

export const additionalElementInterfaces = createAdditionalElementInterfaces(SDElement, SDHTMLElement, SDSVGElement);
installSVGGraphicsBindings(svgGraphicsRuntime, additionalElementInterfaces.SVGGraphicsElement.prototype);
installSVGGeometryBindings(svgGeometryRuntime, additionalElementInterfaces.SVGGeometryElement.prototype);
Object.defineProperty(additionalElementInterfaces.HTMLLIElement.prototype, "value",
  reflectNumericValue(layoutConstant("NUMERIC_VALUE_LIST_ITEM"), webIDLLong));
Object.defineProperty(additionalElementInterfaces.HTMLMeterElement.prototype, "value",
  reflectNumericValue(layoutConstant("NUMERIC_VALUE_METER"), webIDLDouble));
Object.defineProperty(additionalElementInterfaces.HTMLProgressElement.prototype, "value",
  reflectNumericValue(layoutConstant("NUMERIC_VALUE_PROGRESS"), webIDLDouble));
// The values of a progress or meter (core/dom/gauge.watpart gauge_value,
// design/interaction.md Q6) by field: 1 minimum, 2 maximum, 3 low boundary,
// 4 high boundary, 5 optimum point, 6 position. Setting writes the
// attribute as the shortest number text; a setter with `positive` ignores
// a value of 0 or less, as progress.max does.
function reflectGauge(field, attribute, { positive = false } = {}) {
  return {
    get() {
      return this._domCore.status("gauge_value", this._coreHandle, field);
    },
    set(value) {
      const number = webIDLDouble(value);
      if (positive && !(number > 0)) return;
      this.setAttribute(attribute, String(number));
    },
    enumerable: true,
    configurable: true,
  };
}
const gaugeLabels = {
  get() {
    return elementLabels(this);
  },
  enumerable: true,
  configurable: true,
};
Object.defineProperties(additionalElementInterfaces.HTMLMeterElement.prototype, {
  min: reflectGauge(1, "min"),
  max: reflectGauge(2, "max"),
  low: reflectGauge(3, "low"),
  high: reflectGauge(4, "high"),
  optimum: reflectGauge(5, "optimum"),
  labels: gaugeLabels,
});
Object.defineProperties(additionalElementInterfaces.HTMLProgressElement.prototype, {
  max: reflectGauge(2, "max", { positive: true }),
  position: {
    get() {
      return this._domCore.status("gauge_value", this._coreHandle, 6);
    },
    enumerable: true,
    configurable: true,
  },
  labels: gaugeLabels,
});
// A table section's rows and a cell's index (HTML 4.9.5, 4.9.9), as the
// row's members above.
Object.defineProperties(additionalElementInterfaces.HTMLTableSectionElement.prototype, {
  rows: {
    get() {
      return this._rowsCollection ??= childCollection(this, "tr");
    },
    enumerable: true,
    configurable: true,
  },
  insertRow: {
    value: function insertRow(index = undefined) {
      return tableCreate(this, "table_child_insert", 1, toLong(index), index === undefined ? 0 : 1);
    },
    writable: true,
    enumerable: true,
    configurable: true,
  },
  deleteRow: {
    value: function deleteRow(index) {
      tableChange(this, "table_child_delete", 1, toLong(index), arguments.length === 0 ? 0 : 1);
    },
    writable: true,
    enumerable: true,
    configurable: true,
  },
});
Object.defineProperty(additionalElementInterfaces.HTMLTableCellElement.prototype, "cellIndex", {
  get() {
    return this._domCore.status("table_child_index", this._coreHandle, 3);
  },
  enumerable: true,
  configurable: true,
});
// The form controls' and tables' members that this file and form-dom.js
// install outside the bindings, as the core serves them (their catalogs).
for (const [prototype, catalog] of [
  [SDHTMLButtonElement.prototype, "HTMLButtonElementFormFields"],
  [SDHTMLInputElement.prototype, "HTMLInputElementFormFields"],
  [SDHTMLSelectElement.prototype, "HTMLSelectElementFormFields"],
  [SDHTMLTextAreaElement.prototype, "HTMLTextAreaElementFormFields"],
  [SDHTMLFieldSetElement.prototype, "HTMLFieldSetElementFormFields"],
  [SDHTMLOutputElement.prototype, "HTMLOutputElementFormFields"],
  [SDHTMLFormElement.prototype, "HTMLFormElementFormFields"],
  [SDHTMLLabelElement.prototype, "HTMLLabelElementFormFields"],
  [SDHTMLOptionElement.prototype, "HTMLOptionElementFormFields"],
  [SDHTMLDataListElement.prototype, "HTMLDataListElementFormFields"],
  [SDHTMLMapElement.prototype, "HTMLMapElementFormFields"],
  [additionalElementInterfaces.HTMLMeterElement.prototype, "HTMLMeterElementFormFields"],
  [additionalElementInterfaces.HTMLProgressElement.prototype, "HTMLProgressElementFormFields"],
  [additionalElementInterfaces.HTMLLIElement.prototype, "HTMLLIElementFormFields"],
  [SDHTMLScriptElement.prototype, "HTMLScriptElementFormFields"],
  [SDHTMLTableElement.prototype, "HTMLTableElementTableFields"],
  [SDHTMLElement.prototype, "HTMLElementEditingFields"],
  [SDHTMLCanvasElement.prototype, "HTMLCanvasElementFields"],
  [SDHTMLTableRowElement.prototype, "HTMLTableRowElementTableFields"],
  [additionalElementInterfaces.HTMLTableSectionElement.prototype, "HTMLTableSectionElementTableFields"],
  [additionalElementInterfaces.HTMLTableCellElement.prototype, "HTMLTableCellElementTableFields"],
]) {
  recordInstalledBinding(prototype, catalog);
}
for (const constructor of [additionalElementInterfaces.HTMLStyleElement, additionalElementInterfaces.SVGStyleElement]) {
  installStyleElementDisabledBindings({}, constructor.prototype);
}
Object.defineProperty(SDHTMLSelectElement.prototype, "remove", {
  value: function remove(index) {
    const hasIndex = arguments.length !== 0;
    const normalized = hasIndex ? webIDLLong(index) : 0;
    const target = this._domCore.nodeHandle("input_select_remove_target", this._coreHandle, hasIndex ? 1 : 0, normalized);
    target?._bindingNodeSequence(NODE_SEQUENCE_REMOVE, []);
  },
  enumerable: true,
  configurable: true,
  writable: true,
});
for (const [name, interfaceObject] of Object.entries({
  Node: SDNode, Attr, Element: SDElement, HTMLElement: SDHTMLElement, SVGElement: SDSVGElement,
  TreeWalker: SDTreeWalker, Document: SDDocument, HTMLDocument: SDHTMLDocument, XMLDocument: SDXMLDocument,
  CharacterData: SDCharacterData, Text: SDTextNode, Comment: SDComment, CDATASection: SDCDATASection,
  ProcessingInstruction: SDProcessingInstruction, DocumentType: SDDocumentType,
  DocumentFragment: SDDocumentFragment, ShadowRoot: SDShadowRoot,
  HTMLTemplateElement: SDHTMLTemplateElement, HTMLButtonElement: SDHTMLButtonElement,
  HTMLCanvasElement: SDHTMLCanvasElement, HTMLFormElement: SDHTMLFormElement,
  HTMLInputElement: SDHTMLInputElement, HTMLSelectElement: SDHTMLSelectElement,
  HTMLScriptElement: SDHTMLScriptElement, HTMLIFrameElement: SDHTMLIFrameElement,
  HTMLImageElement: SDHTMLImageElement, HTMLSourceElement: SDHTMLSourceElement,
  HTMLTextAreaElement: SDHTMLTextAreaElement, HTMLOptionElement: SDHTMLOptionElement,
  HTMLFieldSetElement: SDHTMLFieldSetElement, HTMLOutputElement: SDHTMLOutputElement,
  HTMLLabelElement: SDHTMLLabelElement, HTMLDataListElement: SDHTMLDataListElement,
  HTMLTableElement: SDHTMLTableElement, HTMLTableRowElement: SDHTMLTableRowElement,
  HTMLMapElement: SDHTMLMapElement, HTMLAnchorElement: SDHTMLAnchorElement,
})) {
  // An interface object's name is the interface's identifier (Web IDL
  // §3.7): libraries tell nodes apart by `constructor.name` (pretty-format
  // prints a "Text" node as text, and any other object property by
  // property).
  Object.defineProperty(interfaceObject, "name", { value: name, configurable: true });
  Object.defineProperty(interfaceObject.prototype, Symbol.toStringTag, { value: name, configurable: true });
}

// The prototype of element interface `index` (element_interface): the
// element wrappers take it, and tools/write-dom-module-interface.js reads the
// interfaces of each element from its prototype chain.
export function elementInterfacePrototype(index) {
  return elementFamily.prototypeAt(index);
}
const elementFamily = createElementFamily({
  ...additionalElementInterfaces,
  SDElement, SDHTMLElement, SDSVGElement, SDHTMLTemplateElement,
  SDHTMLButtonElement, SDHTMLCanvasElement, SDHTMLFormElement, SDHTMLInputElement,
  SDHTMLSelectElement, SDHTMLScriptElement, SDHTMLIFrameElement, SDHTMLImageElement, SDHTMLSourceElement,
  SDHTMLTextAreaElement, SDHTMLOptionElement, SDHTMLFieldSetElement, SDHTMLOutputElement, SDHTMLLabelElement,
  SDHTMLDataListElement, SDHTMLTableElement, SDHTMLTableRowElement, SDHTMLMapElement, SDHTMLAnchorElement,
});
const textControlRuntime = {
  ...inputControlRuntime,
  select(node) { runInputActivation(node, INPUT_ACTIVATION_SELECT); },
};
for (const constructor of [SDHTMLInputElement, SDHTMLTextAreaElement, SDHTMLSelectElement]) {
  installControlValueBindings(inputControlRuntime, constructor.prototype);
}
for (const constructor of [SDHTMLInputElement, SDHTMLTextAreaElement]) {
  installTextControlDefaultValueBindings(inputControlRuntime, constructor.prototype);
  installTextControlSelectionBindings(textControlRuntime, constructor.prototype);
  installTextControlSelectionStateBindings(inputControlRuntime, constructor.prototype);
}
for (const constructor of [
  SDHTMLButtonElement, SDHTMLInputElement, SDHTMLSelectElement, SDHTMLTextAreaElement, SDHTMLOptionElement,
  additionalElementInterfaces.HTMLOptGroupElement, additionalElementInterfaces.HTMLLinkElement,
]) {
  installControlDisabledBindings(inputControlRuntime, constructor.prototype);
}
for (const constructor of [
  SDHTMLButtonElement, SDHTMLFieldSetElement, SDHTMLInputElement, SDHTMLOptionElement,
  SDHTMLOutputElement, SDHTMLSelectElement, SDHTMLTextAreaElement,
  additionalElementInterfaces.HTMLLegendElement, additionalElementInterfaces.HTMLObjectElement,
]) {
  installControlFormBindings(inputControlRuntime, constructor.prototype);
}
installInputCheckedBindings(inputControlRuntime, SDHTMLInputElement.prototype);
installOptionSelectedBindings(inputControlRuntime, SDHTMLOptionElement.prototype);
// A select's showPicker() places its picker over the current layout.
installSelectIndexBindings({
  ...inputControlRuntime,
  showPicker: (node) => withLiveGeometry(node, undefined, (geometry) => inputControlRuntime.showPicker(node, geometry.handle)),
}, SDHTMLSelectElement.prototype);
installFormDomBindings({
  SDDocument, SDHTMLFormElement, SDHTMLInputElement, SDHTMLSelectElement, SDHTMLButtonElement,
  SDHTMLTextAreaElement, SDHTMLOptionElement, SDHTMLFieldSetElement, SDHTMLOutputElement, SDHTMLLabelElement,
});
installConstraintValidationBindings([
  SDHTMLButtonElement.prototype, SDHTMLFieldSetElement.prototype, SDHTMLInputElement.prototype,
  SDHTMLOutputElement.prototype, SDHTMLSelectElement.prototype, SDHTMLTextAreaElement.prototype,
  additionalElementInterfaces.HTMLObjectElement.prototype,
], SDHTMLFormElement.prototype);
installElementInternalsFormBindings(ElementInternals.prototype);

installNodeBindings({}, SDNode.prototype);
for (const constructor of [SDElement, SDDocument, SDDocumentFragment]) {
  installParentNodeBindings({}, constructor.prototype);
}
for (const constructor of [SDElement, SDCharacterData, SDDocumentType]) {
  installChildNodeBindings({}, constructor.prototype);
}
for (const constructor of [SDElement, SDCharacterData]) {
  installElementSiblingBindings({}, constructor.prototype);
}
for (const constructor of [SDElement, SDTextNode]) {
  installSlottableBindings({}, constructor.prototype);
}
installElementAnimationBindings({ animationHost: elementAnimationHost }, SDElement.prototype);
installElementGeometryBindings(layoutGetters, SDElement.prototype);
installHTMLElementGeometryBindings(layoutGetters, SDHTMLElement.prototype);
const elementBindingRuntime = {
  elementsByTagName, elementsByTagNameNS, elementsByClassName, querySelectorAll,
  // getAttributeNames (DOM): the qualified names in order.
  attributeNames(element) {
    const core = element._domCore;
    const count = core.attributeCount(element._coreHandle);
    return Array.from({ length: count }, (_, index) =>
      core.attributeStringAt("attribute_name_at", element._coreHandle, index));
  },
  dataset(instance) {
    if (!instance._dataset) instance._dataset = createDataset(instance);
    return instance._dataset;
  },
  nonNull(value) {
    return value !== null;
  },
};
installElementBindings(elementBindingRuntime, SDElement.prototype);
installElementAttributeBindings(elementBindingRuntime, SDElement.prototype);
installElementCollectionBindings(elementBindingRuntime, SDElement.prototype);
installHiddenBindings({}, SDHTMLElement.prototype);
installInputDefaultCheckedBindings({}, SDHTMLInputElement.prototype);
for (const constructor of [
  additionalElementInterfaces.HTMLLinkElement, additionalElementInterfaces.HTMLStyleElement,
  additionalElementInterfaces.SVGStyleElement,
]) {
  installStylesheetElementBindings({}, constructor.prototype);
}
const activationRuntime = { runInputActivation: runElementActivation };
for (const constructor of [SDHTMLElement, SDSVGElement, additionalElementInterfaces.MathMLElement]) {
  installElementInlineStyleBindings({}, constructor.prototype);
  installDatasetBindings(elementBindingRuntime, constructor.prototype);
  installFocusBindings(activationRuntime, constructor.prototype);
  installTabIndexBindings(inputControlRuntime, constructor.prototype);
  installAutofocusBindings({}, constructor.prototype);
}
for (const constructor of [additionalElementInterfaces.HTMLDetailsElement, additionalElementInterfaces.HTMLDialogElement]) {
  installOpenElementBindings({}, constructor.prototype);
}
installDialogBindings(topLayerBindingRuntime, additionalElementInterfaces.HTMLDialogElement.prototype);
installMediaElementBindings(mediaElementRuntime, additionalElementInterfaces.HTMLMediaElement.prototype);
installPopoverBindings(topLayerBindingRuntime, SDHTMLElement.prototype);
for (const constructor of [SDHTMLButtonElement, SDHTMLInputElement]) {
  installPopoverTargetBindings(topLayerBindingRuntime, constructor.prototype);
}
// relList (HTML) of a, area, form and link: one native token list per
// element over rel.
const relLists = new WeakMap();
const relListRuntime = {
  relList(element) {
    let list = relLists.get(element);
    if (list === undefined) relLists.set(element, list = createTokenList(element, "rel"));
    return list;
  },
  setRelList(element, value) {
    relListRuntime.relList(element).value = value;
  },
};
for (const constructor of [SDHTMLAnchorElement, additionalElementInterfaces.HTMLAreaElement, SDHTMLFormElement,
  additionalElementInterfaces.HTMLLinkElement]) {
  installRelListBindings(relListRuntime, constructor.prototype);
}
// The address of a hyperlink and of a base (hyperlink-elements.js).
installHyperlinkMembers(SDHTMLAnchorElement.prototype);
installHyperlinkMembers(additionalElementInterfaces.HTMLAreaElement.prototype);
installAnchorText(SDHTMLAnchorElement.prototype);
installBaseAddress(additionalElementInterfaces.HTMLBaseElement.prototype);
// The reflected IDL attributes of the "reflections" binding
// (dom-interfaces.json).
installAttributeReflections({
  ...additionalElementInterfaces,
  Element: SDElement, HTMLElement: SDHTMLElement, HTMLAnchorElement: SDHTMLAnchorElement, HTMLButtonElement: SDHTMLButtonElement,
  HTMLFieldSetElement: SDHTMLFieldSetElement, HTMLMapElement: SDHTMLMapElement, HTMLOutputElement: SDHTMLOutputElement,
  HTMLFormElement: SDHTMLFormElement, HTMLIFrameElement: SDHTMLIFrameElement, HTMLImageElement: SDHTMLImageElement,
  HTMLInputElement: SDHTMLInputElement, HTMLLabelElement: SDHTMLLabelElement, HTMLOptionElement: SDHTMLOptionElement,
  HTMLScriptElement: SDHTMLScriptElement, HTMLSelectElement: SDHTMLSelectElement,
  HTMLSourceElement: SDHTMLSourceElement, HTMLTemplateElement: SDHTMLTemplateElement,
  HTMLTableElement: SDHTMLTableElement, HTMLTableRowElement: SDHTMLTableRowElement, HTMLTextAreaElement: SDHTMLTextAreaElement,
});
installHTMLElementActivationBindings(activationRuntime, SDHTMLElement.prototype);
installHTMLElementBindings({ getEventHandler, setEventHandler }, SDHTMLElement.prototype);
installSVGElementBindings({ getEventHandler, setEventHandler }, SDSVGElement.prototype);
// After the bindings above, whose handler members these replace: the
// handlers of every type, from one list (event-handlers.js).
installPrototypeEventHandlers(SDHTMLElement.prototype, GLOBAL_EVENT_HANDLER_TYPES, "GlobalEventHandlers");
installPrototypeEventHandlers(SDSVGElement.prototype, GLOBAL_EVENT_HANDLER_TYPES, "GlobalEventHandlers");
installCharacterDataBindings({}, SDCharacterData.prototype);
installTemplateBindings({}, SDHTMLTemplateElement.prototype);
installProcessingInstructionBindings({}, SDProcessingInstruction.prototype);
installDocumentFragmentBindings({ querySelectorAll }, SDDocumentFragment.prototype);
installDocumentTypeBindings({}, SDDocumentType.prototype);
installShadowRootBindings({ adoptedStyleSheets, setAdoptedStyleSheets }, SDShadowRoot.prototype);
// HTML `Document.title`: the core finds the title element, reads its text
// and chooses where a write goes (document-title.watpart). An existing
// title element keeps its identity and receives the value as its only
// child.
function documentTitleText(document) {
  return document._domCore.string("document_title_text", document._coreHandle);
}

function setDocumentTitleText(document, value) {
  document._domCore.status("document_set_title", document._coreHandle, ...document._domCore.input(value));
}

installPrototypeEventHandlers(SDDocument.prototype, DOCUMENT_EVENT_HANDLER_TYPES, "DocumentEventHandlers");
const documentImplementations = new WeakMap();
installDocumentBindings({
  SDTextNode, SDComment, SDDocumentFragment, SDCDATASection,
  SDProcessingInstruction,
  SDRange, SDTreeWalker, ensureNode, adoptedStyleSheets, setAdoptedStyleSheets,
  elementsByTagName, elementsByTagNameNS, elementsByClassName, elementsByName, querySelectorAll, sharedDomCore,
  // HTML "has focus steps": a document with a host environment while its
  // host gives it system focus (input_document_system_focused).
  documentHasFocus(document) {
    return document._componentEnvironment != null &&
      document._domCore.status("input_document_system_focused", document._coreHandle) === 1;
  },
  documentTitleText,
  setDocumentTitleText,
  documentScrollingElement,
  // Document.implementation is [SameObject].
  implementation(document) {
    let implementation = documentImplementations.get(document);
    if (implementation === undefined) {
      implementation = createDOMImplementation(document);
      documentImplementations.set(document, implementation);
    }
    return implementation;
  },
}, SDDocument.prototype);
installDocumentGeometryBindings(layoutGetters, SDDocument.prototype);
installDocumentAnimationBindings({ documentAnimations, documentTimeline }, SDDocument.prototype);
installEditingCommands(SDDocument.prototype);
installCanvasResourceBindings({}, SDHTMLCanvasElement.prototype);
// A placeholder canvas (transferControlToOffscreen()) cannot be resized
// through its width and height attributes, as in Chrome; setAttribute()
// still changes the attribute.
for (const name of ["width", "height"]) {
  const descriptor = Object.getOwnPropertyDescriptor(SDHTMLCanvasElement.prototype, name);
  const set = descriptor.set;
  Object.defineProperty(SDHTMLCanvasElement.prototype, name, {
    ...descriptor,
    set(value) {
      if (this._canvasContextType === "placeholder") {
        throw new DOMException(
          `HTMLCanvasElement.${name}: Cannot resize canvas after call to transferControlToOffscreen().`,
          "InvalidStateError",
        );
      }
      set.call(this, value);
    },
  });
}
// Fragment parsing marks its scripts "already started": inserting the
// fragment runs none of them. Its content attributes set handlers.
function parseHTMLFragmentWithEffects(context, source) {
  const fragment = parseHTMLFragment(context, source);
  context.ownerDocument?._scriptProcessing?.activateParsedHandlers(fragment);
  imagesParsed(fragment);
  markScriptsAlreadyStarted(fragment);
  return fragment;
}
// The fragment of markup parsed in the context element: XML in an XML
// document, else HTML.
function parseMarkupFragment(context, source) {
  return context.ownerDocument?._xmlDocument ? parseXMLFragment(context, source) : parseHTMLFragmentWithEffects(context, source);
}

const createDOMImplementation = installMarkupBindings({
  element: SDElement.prototype,
  htmlElement: SDHTMLElement.prototype,
  fragment: SDDocumentFragment.prototype,
  shadow: SDShadowRoot.prototype,
  document: SDDocument.prototype,
  script: SDHTMLScriptElement.prototype,
}, { SDDocument, SDDocumentType });
installShadowBindings({
  element: SDElement.prototype,
  htmlElement: SDHTMLElement.prototype,
  slot: additionalElementInterfaces.HTMLSlotElement.prototype,
}, { HTML_NS, ElementInternals, ensureNode });

const defaultDocument = new SDDocument();

export function createDocument(options = {}) {
  return new SDDocument(options);
}
export function createElement(tag) {
  return defaultDocument.createElement(tag);
}
export function createElementNS(namespaceURI, tag) {
  return defaultDocument.createElementNS(namespaceURI, tag);
}
export function createTextNode(data) {
  return defaultDocument.createTextNode(data);
}
export function createComment(data) {
  return defaultDocument.createComment(data);
}
export function createDocumentFragment() {
  return defaultDocument.createDocumentFragment();
}
export { HTML_NS, SVG_NS };

export function createRoot() {
  const document = new SDDocument();
  const root = document.createElement("root");
  document.appendChild(root);
  return root;
}
