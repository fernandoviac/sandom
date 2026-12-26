import { registerCustomElementReactionRunner, sharedDomCore } from "../dom-wasm/core.js";
import { layoutConstant } from "../wasm/layout-table.js";
import { enterComponentCode } from "./component-code.js";
import {
  createCustomElementRegistryBinding,
  createCustomStateSetBinding,
  createElementInternalsBinding,
} from "./dom-bindings.generated.js";

// The codes that this file passes to or reads from WAT, by the names of
// their WAT globals.
const CUSTOM_ELEMENT_STATES = new Map([
  [layoutConstant("CUSTOM_ELEMENT_PRECUSTOMIZED"), "precustomized"],
  [layoutConstant("CUSTOM_ELEMENT_CUSTOM"), "custom"],
  [layoutConstant("CUSTOM_ELEMENT_FAILED"), "failed"],
]);
const CUSTOM_REACTION_REPORT = layoutConstant("CUSTOM_REACTION_REPORT");
const CUSTOM_REACTION_CONNECTED = layoutConstant("CUSTOM_REACTION_CONNECTED");
const CUSTOM_REACTION_DISCONNECTED = layoutConstant("CUSTOM_REACTION_DISCONNECTED");
const CUSTOM_REACTION_ATTRIBUTE_CHANGED = layoutConstant("CUSTOM_REACTION_ATTRIBUTE_CHANGED");
const CUSTOM_REACTION_ADOPTED = layoutConstant("CUSTOM_REACTION_ADOPTED");
// The callbacks of form-associated custom elements
// (core/dom/constraint-validation.watpart).
const CUSTOM_REACTION_FORM_ASSOCIATED = layoutConstant("CUSTOM_REACTION_FORM_ASSOCIATED");
const CUSTOM_REACTION_FORM_DISABLED = layoutConstant("CUSTOM_REACTION_FORM_DISABLED");
const CUSTOM_REACTION_FORM_ENABLED = layoutConstant("CUSTOM_REACTION_FORM_ENABLED");
const CUSTOM_REACTION_FORM_RESET = layoutConstant("CUSTOM_REACTION_FORM_RESET");
const CUSTOM_REACTION_UPGRADE = layoutConstant("CUSTOM_REACTION_UPGRADE");
const CUSTOM_REACTION_CONNECTED_MOVE = layoutConstant("CUSTOM_REACTION_CONNECTED_MOVE");
const CUSTOM_STATE_CHANGED = layoutConstant("CUSTOM_STATE_CHANGED");
const CUSTOM_INTERNALS_STRING = layoutConstant("CUSTOM_INTERNALS_STRING");
const CUSTOM_INTERNALS_ELEMENTS = layoutConstant("CUSTOM_INTERNALS_ELEMENTS");
const SHADOW_ROOT_AVAILABLE_TO_INTERNALS = layoutConstant("SHADOW_ROOT_AVAILABLE_TO_INTERNALS");
const CUSTOM_CONSTRUCTION_STATES = new Map([
  [layoutConstant("CUSTOM_CONSTRUCTION_UNCLAIMED"), "unclaimed"],
  [layoutConstant("CUSTOM_CONSTRUCTION_CLAIMED"), "claimed"],
  [layoutConstant("CUSTOM_CONSTRUCTION_COMPLETED"), "completed"],
  [layoutConstant("CUSTOM_CONSTRUCTION_ABORTED"), "aborted"],
]);
const CUSTOM_OUTCOME_CONSTRUCTED = layoutConstant("CUSTOM_OUTCOME_CONSTRUCTED");
const CUSTOM_OUTCOME_THREW = layoutConstant("CUSTOM_OUTCOME_THREW");
const CUSTOM_OUTCOME_OTHER_OBJECT = layoutConstant("CUSTOM_OUTCOME_OTHER_OBJECT");
const CUSTOM_CONSTRUCTION_DEFINED = layoutConstant("CUSTOM_CONSTRUCTION_DEFINED");
const CUSTOM_CONSTRUCTION_FAILED_RESET = layoutConstant("CUSTOM_CONSTRUCTION_FAILED_RESET");
const CUSTOM_CONSTRUCTION_NOT_SUPPORTED = layoutConstant("CUSTOM_CONSTRUCTION_NOT_SUPPORTED");
const CUSTOM_CONSTRUCTION_INVALID_ELEMENT = layoutConstant("CUSTOM_CONSTRUCTION_INVALID_ELEMENT");
const CUSTOM_CONSTRUCTION_RESETS = new Set([
  CUSTOM_CONSTRUCTION_FAILED_RESET, CUSTOM_CONSTRUCTION_NOT_SUPPORTED, CUSTOM_CONSTRUCTION_INVALID_ELEMENT,
]);

const constructors = new WeakMap();
const constructorCores = new WeakMap();
const coreStates = new WeakMap();
const constructions = new WeakMap();
let constructionCore = sharedDomCore;
let nextConstructor = 1;

// The custom element definitions of a core by id. A registry holds its own
// definitions (#definitions); this table holds them weakly, so the registry
// of a released document, its definitions and their constructors, with the
// page code those reach, are collected together, and a process that renders
// one document after another keeps none of the earlier ones.
class DefinitionTable {
  #entries = new Map();
  #collected = new FinalizationRegistry((id) => {
    if (this.#entries.get(id)?.deref() === undefined) this.#entries.delete(id);
  });

  get(id) {
    return this.#entries.get(id)?.deref();
  }

  set(id, definition) {
    this.#entries.set(id, new WeakRef(definition));
    this.#collected.register(definition, id);
  }
}

function coreState(core) {
  let state = coreStates.get(core);
  if (!state) {
    state = {
      definitions: new DefinitionTable(),
    };
    coreStates.set(core, state);
  }
  return state;
}

function requireCore(core, owner) {
  if (owner && owner._domCore !== core) {
    throw new DOMException(
      "Custom element objects must belong to the same DOM core",
      "NotSupportedError",
    );
  }
}

function definitionId(core, definition) {
  requireCore(core, definition?.registry);
  return definition?.id ?? 0;
}

function constructionBinding(token, registry) {
  const binding = constructions.get(token);
  requireCore(registry._domCore, binding?.registry);
  return binding;
}

function constructorIdentity(constructor) {
  let id = constructors.get(constructor);
  if (id === undefined) {
    id = nextConstructor++;
    constructors.set(constructor, id);
  }
  return id;
}

function definitionText(core, id, field) {
  return core.string("custom_definition_text", id, field);
}

export function constructHTMLElement(constructor, interfaceConstructor, autonomous = false) {
  const core = constructorCores.get(constructor) ?? constructionCore;
  const definition = core.status(
    "custom_html_constructor_prepare",
    constructors.get(constructor) ?? 0,
    constructorIdentity(interfaceConstructor),
    autonomous ? 1 : 0,
  );
  const requestedPrototype = constructor.prototype;
  const prototype = requestedPrototype !== null &&
      (typeof requestedPrototype === "object" || typeof requestedPrototype === "function")
    ? requestedPrototype : interfaceConstructor.prototype;
  const handle = core.handle("custom_html_constructor_create", definition);
  try {
    const element = core.wrapperFor(handle);
    Object.setPrototypeOf(element, prototype);
    core.status("custom_html_constructor_finish", definition, handle);
    return element;
  } finally {
    core.status("node_release", handle);
  }
}

export function customElementState(element) {
  const core = element._domCore;
  return CUSTOM_ELEMENT_STATES.get(core.status("custom_element_state", element._coreHandle)) ?? null;
}

export function customElementDefinition(element) {
  const core = element?._domCore;
  const definitions = core ? coreState(core).definitions : null;
  return element?._coreHandle === undefined ? null : definitions.get(
    core.status("custom_element_definition", element._coreHandle, false),
  ) ?? null;
}

// The reaction and custom state records of custom-elements.watpart, by WAT
// name without the CUSTOM_ prefix.
const CUSTOM = Object.freeze(Object.fromEntries([
  "REACTION_ELEMENT", "REACTION_DEFINITION", "REACTION_KIND", "REACTION_NAME", "REACTION_OLD_VALUE",
  "REACTION_NEW_VALUE", "REACTION_OLD_DOCUMENT", "REACTION_NEW_DOCUMENT", "STRING_POINTER", "STRING_LENGTH",
  "STATE_LENGTH", "STATE_SERIAL", "STATE_NAME",
].map((name) => [name, layoutConstant(`CUSTOM_${name}`)])));

function nextReaction(core, handle, registry) {
  const { definitions } = coreState(core);
  const pointer = core.status("custom_reaction_next", handle, registry);
  if (!pointer) return null;
  const view = core.resultMemory("custom_reaction_next");
  const string = (field) => {
    const length = view.getInt32(pointer + field + CUSTOM.STRING_LENGTH, true);
    if (length === -1) return null;
    return view.memoryText(core.decoder, view.getUint32(pointer + field + CUSTOM.STRING_POINTER, true), length);
  };
  // Decode the complete owned invocation before the next core operation and
  // before crossing into authored code.
  const elementHandle = view.getBigUint64(pointer + CUSTOM.REACTION_ELEMENT, true);
  const definition = definitions.get(view.getUint32(pointer + CUSTOM.REACTION_DEFINITION, true));
  const kind = view.getUint32(pointer + CUSTOM.REACTION_KIND, true);
  const name = string(CUSTOM.REACTION_NAME);
  const oldValue = string(CUSTOM.REACTION_OLD_VALUE);
  const newValue = string(CUSTOM.REACTION_NEW_VALUE);
  const oldDocument = view.getBigUint64(pointer + CUSTOM.REACTION_OLD_DOCUMENT, true);
  const newDocument = view.getBigUint64(pointer + CUSTOM.REACTION_NEW_DOCUMENT, true);
  const token = core.handle("custom_reaction_token", handle, registry);
  const element = core.wrapperFor(elementHandle);
  return {
    token,
    definition,
    element,
    kind,
    argumentsList: kind === CUSTOM_REACTION_ATTRIBUTE_CHANGED
      ? [name, oldValue, newValue]
      : kind === CUSTOM_REACTION_ADOPTED
      ? [core.wrapperFor(oldDocument), core.wrapperFor(newDocument)]
      : kind === CUSTOM_REACTION_FORM_ASSOCIATED
      ? [core.wrapperFor(newDocument)]
      : kind === CUSTOM_REACTION_FORM_DISABLED || kind === CUSTOM_REACTION_FORM_ENABLED
      ? [kind === CUSTOM_REACTION_FORM_DISABLED]
      : [],
  };
}

// The next reaction of host context `handle` of registry `registry` as
// [kind, element, definition, name, oldValue, newValue, oldDocument,
// newDocument, token], with the handles as numbers, or null at the end of
// the queue. The `dom` swarm module drains its host definitions' reactions
// through it (src/dom/page.js): with `owner`, the reactions of
// that owner's definitions (custom_reaction_next_owner).
export function hostReactionRecord(core, handle, registry, owner = null) {
  const operation = owner === null ? "custom_reaction_next" : "custom_reaction_next_owner";
  const pointer = owner === null
    ? core.status(operation, BigInt(handle), registry)
    : core.status(operation, BigInt(handle), registry, owner);
  if (!pointer) return null;
  const view = core.resultMemory(operation);
  const string = (field) => {
    const length = view.getInt32(pointer + field + CUSTOM.STRING_LENGTH, true);
    if (length === -1) return null;
    return view.memoryText(core.decoder, view.getUint32(pointer + field + CUSTOM.STRING_POINTER, true), length);
  };
  const record = [
    view.getUint32(pointer + CUSTOM.REACTION_KIND, true),
    Number(view.getBigUint64(pointer + CUSTOM.REACTION_ELEMENT, true)),
    view.getUint32(pointer + CUSTOM.REACTION_DEFINITION, true),
    string(CUSTOM.REACTION_NAME),
    string(CUSTOM.REACTION_OLD_VALUE),
    string(CUSTOM.REACTION_NEW_VALUE),
    Number(view.getBigUint64(pointer + CUSTOM.REACTION_OLD_DOCUMENT, true)),
    Number(view.getBigUint64(pointer + CUSTOM.REACTION_NEW_DOCUMENT, true)),
  ];
  record.push(Number(core.handle("custom_reaction_token", BigInt(handle), registry)));
  return record;
}

// The lifecycle callback of each callback reaction kind.
const callbackNames = new Map([
  [CUSTOM_REACTION_CONNECTED, "connectedCallback"],
  [CUSTOM_REACTION_DISCONNECTED, "disconnectedCallback"],
  [CUSTOM_REACTION_ATTRIBUTE_CHANGED, "attributeChangedCallback"],
  [CUSTOM_REACTION_ADOPTED, "adoptedCallback"],
  [CUSTOM_REACTION_CONNECTED_MOVE, "connectedMoveCallback"],
  [CUSTOM_REACTION_FORM_ASSOCIATED, "formAssociatedCallback"],
  [CUSTOM_REACTION_FORM_DISABLED, "formDisabledCallback"],
  [CUSTOM_REACTION_FORM_ENABLED, "formDisabledCallback"],
  [CUSTOM_REACTION_FORM_RESET, "formResetCallback"],
]);

// Runs a reaction as component code of its element's document.
function invokeReaction(reaction) {
  return enterComponentCode(reaction.element?.ownerDocument, runReaction, null, [reaction]);
}

function runReaction(reaction) {
  const { definition, element, kind, argumentsList } = reaction;
  if (kind === CUSTOM_REACTION_UPGRADE) return definition.registry._upgradeElement(element, definition);
  const name = callbackNames.get(kind);
  const callbackOf = (callbackName) => element[callbackName];
  const call = (callback) => callback.apply(element, argumentsList);
  const callback = callbackOf(name);
  if (typeof callback === "function") return call(callback);
  // HTML "enqueue a custom element callback reaction": without
  // connectedMoveCallback, a move runs disconnectedCallback and then
  // connectedCallback as two reactions; an exception in the first is
  // reported and the second still runs.
  if (kind !== CUSTOM_REACTION_CONNECTED_MOVE) return;
  const disconnected = callbackOf("disconnectedCallback");
  if (typeof disconnected === "function") {
    try {
      call(disconnected);
    } catch (error) {
      definition.registry._reportException(error);
    }
  }
  const connected = callbackOf("connectedCallback");
  if (typeof connected === "function") return call(connected);
}

function completeReaction(core, handle, registry, reaction, error) {
  const result = core.status(
    "custom_reaction_complete",
    handle,
    registry,
    reaction.token,
    error !== undefined,
  );
  if (result === CUSTOM_REACTION_REPORT) reaction.definition.registry._reportException(error.error);
}

export function withCustomElementReactions(operation, core = sharedDomCore) {
  const handle = core.handle("custom_reactions_begin");
  try {
    return operation();
  } finally {
    runCustomElementReactions(core, handle);
  }
}

// Runs the reactions of scope `handle` and ends it: a host scope, or the
// backup element queue (custom_reactions_backup_begin).
export function runCustomElementReactions(core, handle) {
  // custom_reactions_finish ends a scope with no queued reaction.
  if (core.status("custom_reactions_finish", handle) === 0) return;
  try {
    for (let reaction; (reaction = nextReaction(core, handle, 0));) {
      let failure;
      try {
        // A callback's own mutations are [CEReactions] steps of their own:
        // their reactions run when the callback returns.
        withCustomElementReactions(() => invokeReaction(reaction), core);
      } catch (error) {
        failure = { error };
      }
      completeReaction(core, handle, 0, reaction, failure);
    }
  } finally {
    core.status("custom_reactions_end", handle, 0);
  }
}
registerCustomElementReactionRunner(runCustomElementReactions);

class CustomStateSetRuntime extends Set {
  constructor(host) {
    super();
    this._host = host;
  }
  _bindingSize() {
    const core = this._host._domCore;
    return core.status("custom_state_count", this._host._coreHandle);
  }
  _bindingHas(value) {
    const core = this._host._domCore;
    return core.status(
      "custom_state_has",
      this._host._coreHandle,
      ...core.input(value),
    ) !== 0;
  }
  _bindingAdd(state) {
    const core = this._host._domCore;
    const result = core.status(
      "custom_state_set",
      this._host._coreHandle,
      ...core.input(state),
      true,
    );
    if (result === CUSTOM_STATE_CHANGED) {
      this._host._notifyMutation("state", state);
    }
    return this;
  }
  _bindingDelete(state) {
    const core = this._host._domCore;
    const result = core.status(
      "custom_state_set",
      this._host._coreHandle,
      ...core.input(state),
      false,
    );
    if (result !== CUSTOM_STATE_CHANGED) return false;
    this._host._notifyMutation("state", state);
    return true;
  }
  _bindingClear() {
    const core = this._host._domCore;
    const changed = core.status("custom_states_clear", this._host._coreHandle);
    if (changed) this._host._notifyMutation("state");
  }
  *_bindingValues() {
    const core = this._host._domCore;
    let serial = 0n;
    for (;;) {
      const pointer = core.status(
        "custom_state_after",
        this._host._coreHandle,
        serial,
      );
      if (!pointer) return;
      const view = core.resultMemory("custom_state_after");
      serial = view.getBigUint64(pointer + CUSTOM.STATE_SERIAL, true);
      yield view.memoryText(core.decoder, pointer + CUSTOM.STATE_NAME, view.getUint32(pointer + CUSTOM.STATE_LENGTH, true));
    }
  }
  *_bindingEntries() {
    for (const value of this._bindingValues()) yield [value, value];
  }
  _bindingForEach(callback, thisArgument) {
    for (const value of this._bindingValues()) {
      callback.call(thisArgument, value, value, this);
    }
  }
}

// An element that an element reference of `host` may name (WAI-ARIA, "ARIA
// reflection"; HTML, "attr-associated element"): one in the tree of `host`
// or in the tree of one of its shadow-including ancestors.
function referenceVisible(host, candidate) {
  const candidateRoot = candidate.getRootNode();
  for (let root = host.getRootNode(); root; root = root.host?.getRootNode() ?? null) {
    if (root === candidateRoot) return true;
  }
  return false;
}

function requireElement(core, value, member) {
  if (value?.nodeType !== 1) {
    throw new TypeError(`ElementInternals ${member} takes Element values, not ${value === null ? "null" : typeof value}`);
  }
  requireCore(core, value);
  return value;
}

// ElementInternals (HTML) with the ARIA reflection members of WAI-ARIA.
// Each value is the element's default ARIA semantics: the DOM core keeps it
// under the content attribute it stands below ("role", "aria-checked"),
// and the accessibility snapshot reads it when the element has no such
// attribute (geometry-accessibility.watpart $a11yAttribute).
class ElementInternalsRuntime {
  constructor(host) {
    host._domCore.status("custom_internals_attach", host._coreHandle);
    this._host = host;
    this._elementLists = new Map();
    this.states = new CustomStateSet(host);
  }
  _reflectionRead(name) {
    const core = this._host._domCore;
    const type = core.status("custom_internals_get", this._host._coreHandle, ...core.input(name));
    if (type === CUSTOM_INTERNALS_STRING) return core.outputString("custom_internals_get");
    if (type !== CUSTOM_INTERNALS_ELEMENTS) return null;
    return core.outputNodes("custom_internals_get", core.output("custom_internals_get").byteLength / BigUint64Array.BYTES_PER_ELEMENT);
  }
  _reflectionWrite(name, value, type) {
    const host = this._host;
    const core = host._domCore;
    if (type === CUSTOM_INTERNALS_ELEMENTS) {
      // abi_allocate input is transient: the next operations release it.
      const length = value.length * BigUint64Array.BYTES_PER_ELEMENT;
      const pointer = core.exports.abi_allocate(length);
      const view = new DataView(core.refreshBytes().buffer);
      value.forEach((element, index) =>
        view.setBigUint64(pointer + index * BigUint64Array.BYTES_PER_ELEMENT, element._coreHandle, true));
      core.status("custom_internals_set", host._coreHandle, ...core.input(name), pointer, length, type);
    } else {
      core.status("custom_internals_set", host._coreHandle, ...core.input(name), ...core.input(value ?? ""), type);
    }
    host._notifyMutation("state", name);
  }
  _reflectionGet(name) {
    return this._reflectionRead(name);
  }
  _reflectionSet(name, value) {
    this._reflectionWrite(name, value, value === null ? 0 : CUSTOM_INTERNALS_STRING);
  }
  _reflectionElementGet(name) {
    const [element = null] = this._reflectionRead(name) ?? [];
    return element !== null && referenceVisible(this._host, element) ? element : null;
  }
  _reflectionElementSet(name, value) {
    if (value === null || value === undefined) {
      this._reflectionWrite(name, null, 0);
      return;
    }
    this._reflectionWrite(name, [requireElement(this._host._domCore, value, name)], CUSTOM_INTERNALS_ELEMENTS);
  }
  // A FrozenArray that stays the same object while its elements do not
  // change ("cached attr-associated elements").
  _reflectionElementsGet(name) {
    const stored = this._reflectionRead(name);
    if (stored === null) {
      this._elementLists.delete(name);
      return null;
    }
    const elements = stored.filter((element) => referenceVisible(this._host, element));
    const cached = this._elementLists.get(name);
    if (cached?.length === elements.length && cached.every((element, index) => element === elements[index])) return cached;
    const frozen = Object.freeze(elements);
    this._elementLists.set(name, frozen);
    return frozen;
  }
  _reflectionElementsSet(name, value) {
    if (value === null || value === undefined) {
      this._reflectionWrite(name, null, 0);
      return;
    }
    if (typeof value?.[Symbol.iterator] !== "function") {
      throw new TypeError(`ElementInternals ${name} takes a sequence of Element values`);
    }
    const core = this._host._domCore;
    this._reflectionWrite(name, [...value].map((element) => requireElement(core, element, name)), CUSTOM_INTERNALS_ELEMENTS);
  }
  // HTML: the host's shadow root when it is available to element internals
  // (DOM): attachShadow() while the host is precustomized or custom, or a
  // declarative shadow root.
  _shadowRoot() {
    const shadow = this._host._shadowRoot;
    if (!shadow) return null;
    const flags = shadow._domCore.status("node_flags", shadow._coreHandle);
    return (flags & SHADOW_ROOT_AVAILABLE_TO_INTERNALS) !== 0 ? shadow : null;
  }
}

function tokenState(token) {
  const binding = constructions.get(token);
  const core = binding.registry._domCore;
  if (binding.terminal !== undefined) return binding.terminal;
  return CUSTOM_CONSTRUCTION_STATES.get(core.status(
    "custom_construction_state",
    binding.handle,
    binding.registry._coreRegistry,
    0n,
  ));
}

// A failed construction that restores the element's original prototype
// (CUSTOM_CONSTRUCTION_RESETS) drops its internals.
function applyConstructionResult(binding, result) {
  if (CUSTOM_CONSTRUCTION_RESETS.has(result)) {
    binding.element._internals = null;
    Object.setPrototypeOf(binding.element, binding.originalPrototype);
  }
  binding.element._dispatchCoreTreeRecords();
  binding.element._notifyMutation("state", "defined");
}

// A collected registry releases its native registry. The registry and its
// definitions, which hold it, are collected together.
const nativeRegistryFinalizer = new FinalizationRegistry(({ coreReference, id }) => {
  coreReference.deref()?.status("custom_registry_release", id);
});

class CustomElementRegistryRuntime {
  // Private: a script that reads a registry's own properties (a structured
  // walk of window.customElements) finds none, as in a browser.
  #domCore;
  #nativeRegistry;
  // The registry's definitions, which the core's table holds weakly.
  #definitions = new Set();
  #supportedBuiltIns;
  #waiting;
  #reportException;
  constructor({
    core = sharedDomCore,
    supportedBuiltIns = new Map(),
    reportException = globalThis.reportError?.bind(globalThis),
  } = {}) {
    this.#domCore = core;
    // The native registry, made on first use (`_coreRegistry`): a document
    // without a browsing context finds no definition and needs none.
    this.#nativeRegistry = 0;
    this.#supportedBuiltIns = supportedBuiltIns;
    this.#waiting = new Map();
    this.#reportException = reportException ??
      ((error) =>
        queueMicrotask(() => {
          throw error;
        }));
  }

  get _domCore() {
    return this.#domCore;
  }

  // The native registry's id, 0 before the first use.
  get _nativeRegistry() {
    return this.#nativeRegistry;
  }

  _reportException(error) {
    this.#reportException(error);
  }

  get _coreRegistry() {
    if (this.#nativeRegistry !== 0) return this.#nativeRegistry;
    const core = this.#domCore;
    const id = core.status("custom_registry_create");
    nativeRegistryFinalizer.register(this, { coreReference: new WeakRef(core), id });
    this.#nativeRegistry = id;
    for (const [name, interfaceConstructor] of this.#supportedBuiltIns) {
      core.status("custom_registry_builtin", id, ...core.input(name), constructorIdentity(interfaceConstructor));
    }
    return id;
  }

  _registerDocument(document) {
    const core = this.#domCore;
    requireCore(core, document);
    core.status(
      "document_custom_registry_set",
      document._coreHandle,
      this._coreRegistry,
    );
  }

  *_documents() {
    const core = this.#domCore;
    for (let index = 0;; index++) {
      const handle = core.handle(
        "custom_registry_document",
        this._coreRegistry,
        index,
      );
      if (!handle) return;
      yield core.wrapperFor(handle);
    }
  }

  _installDefinition(name, constructor, extendedTag, observedAttributes) {
    const core = this.#domCore;
    const { definitions } = coreState(core);
    const id = core.status(
      "custom_registry_define",
      this._coreRegistry,
      ...core.input(name),
      ...core.nullableInput(extendedTag),
      constructorIdentity(constructor),
      0,
    );
    constructorCores.set(constructor, core);
    for (const attribute of observedAttributes) {
      core.status("custom_definition_observe", id, ...core.input(attribute));
    }
    const definition = {
      id,
      constructor,
      registry: this,
      get name() {
        return definitionText(core, id, false);
      },
      get extendedTag() {
        return definitionText(core, id, true);
      },
    };
    definitions.set(id, definition);
    this.#definitions.add(definition);
    const waiting = this.#waiting.get(name);
    if (waiting) {
      waiting.resolve(constructor);
      this.#waiting.delete(name);
    }
    return definition;
  }

  _beginConstruction(element, definition, mode) {
    const core = this.#domCore;
    requireCore(core, element);
    const handle = core.handle(
      "custom_construction_begin",
      this._coreRegistry,
      definitionId(core, definition),
      element._coreHandle,
      0n,
      mode,
    );
    if (!handle) return null;
    const binding = {
      handle,
      registry: this,
      definition,
      element,
      claim: 0n,
      originalPrototype: Object.getPrototypeOf(element),
    };
    const token = Object.freeze({
      get state() {
        return tokenState(token);
      },
    });
    constructions.set(token, binding);
    element._notifyMutation("state", "defined");
    return token;
  }

  _releaseConstruction(token) {
    const core = this.#domCore;
    const binding = constructionBinding(token, this);
    binding.terminal = tokenState(token);
    core.status(
      "custom_construction_release",
      binding.handle,
      this._coreRegistry,
      0n,
    );
  }

  _bindingDefine(normalizedName, constructor, options) {
    const extendedTag = options.extends === undefined
      ? null
      : String(options.extends);
    const observed = constructor.observedAttributes;
    // HTML "define": formAssociated is the conversion of the constructor's
    // formAssociated property to a boolean.
    const formAssociated = Boolean(constructor.formAssociated);
    const definition = this._installDefinition(
      normalizedName,
      constructor,
      extendedTag,
      Array.isArray(observed) ? observed.map(String) : [],
    );
    if (formAssociated) this.#domCore.status("custom_definition_form_associated", definition.id);
    for (const document of this._documents()) this.upgrade(document);
  }

  _bindingGet(name) {
    const core = this.#domCore;
    const { definitions } = coreState(core);
    return definitions.get(
      core.status(
        "custom_registry_get",
        this._coreRegistry,
        ...core.input(name),
      ),
    )?.constructor;
  }

  _bindingSnapshotDefinitions() {
    const core = this.#domCore;
    const { definitions } = coreState(core);
    const snapshot = [];
    for (let index = 0;; index++) {
      const id = core.status(
        "custom_registry_definition_at",
        this._coreRegistry,
        index,
      );
      if (!id) return snapshot;
      const definition = definitions.get(id);
      snapshot.push({
        name: definition.name,
        constructor: definition.constructor,
        extendedTag: definition.extendedTag,
      });
    }
  }

  _bindingGetName(constructor) {
    const core = this.#domCore;
    const identity = constructors.get(constructor);
    if (identity === undefined) return null;
    const id = core.status(
      "custom_registry_constructor",
      this._coreRegistry,
      identity,
    );
    return id ? definitionText(core, id, false) : null;
  }

  _bindingWhenDefined(normalizedName) {
    const core = this.#domCore;
    const { definitions } = coreState(core);
    core.status("custom_name_validate", ...core.input(normalizedName));
    const id = core.status(
      "custom_registry_get",
      this._coreRegistry,
      ...core.input(normalizedName),
    );
    if (id) {
      const definition = definitions.get(id);
      return Promise.resolve(
        definition.constructor,
      );
    }
    let waiting = this.#waiting.get(normalizedName);
    if (!waiting) {
      let resolve;
      const promise = new Promise((complete) => resolve = complete);
      waiting = { promise, resolve };
      this.#waiting.set(normalizedName, waiting);
    }
    return waiting.promise;
  }

  _definitionForElement(element) {
    const core = this.#domCore;
    const { definitions } = coreState(core);
    requireCore(core, element);
    return definitions.get(
      core.status("custom_element_definition", element._coreHandle, true),
    ) ?? null;
  }

  _upgradeElement(
    element,
    definition = this._definitionForElement(element),
    construction = false,
  ) {
    const core = this.#domCore;
    if (!definition) return element;
    return withCustomElementReactions(() => {
      const token = this._beginConstruction(
        element,
        definition,
        construction ? 1 : 0,
      );
      if (!token) return element;
      const binding = constructions.get(token);
      let failure;
      let outcome = CUSTOM_OUTCOME_CONSTRUCTED;
      let result;
      let returned;
      let constructed = element;
      try {
        binding.claim = core.handle(
          "custom_construction_claim",
          binding.handle,
          this._coreRegistry,
          definition.id,
          0n,
        );
        const previousCore = constructionCore;
        try {
          constructionCore = core;
          returned = Reflect.construct(definition.constructor, []);
        } finally {
          constructionCore = previousCore;
        }
        if (!construction && returned !== element) {
          outcome = CUSTOM_OUTCOME_OTHER_OBJECT;
          failure = new TypeError(
            "Custom element constructor returned a different object",
          );
        }
      } catch (error) {
        outcome = CUSTOM_OUTCOME_THREW;
        failure = error;
      }
      try {
        if (construction) {
          result = core.status(
            "custom_creation_complete",
            binding.handle,
            this._coreRegistry,
            binding.claim,
            core.handleForWrapper(returned),
            outcome,
          );
          constructed = core.wrapperFor(core.handle(
            "custom_creation_result", binding.handle, this._coreRegistry,
          ));
          constructed._dispatchCoreTreeRecords();
          constructed._notifyMutation("state", "defined");
        } else {
          result = core.status(
            "custom_construction_complete",
            binding.handle,
            this._coreRegistry,
            0n,
            binding.claim,
            outcome,
          );
          applyConstructionResult(binding, result);
        }
      } finally {
        this._releaseConstruction(token);
      }
      if (result === CUSTOM_CONSTRUCTION_NOT_SUPPORTED) {
        failure = new DOMException(
          "Custom element creation requires an empty, detached element with the requested document and local name",
          "NotSupportedError",
        );
      }
      if (result === CUSTOM_CONSTRUCTION_INVALID_ELEMENT) failure = new TypeError("Custom element constructor returned an invalid element");
      if (result !== CUSTOM_CONSTRUCTION_DEFINED) this.#reportException(failure);
      return constructed;
    }, core);
  }

  _bindingUpgrade(root) {
    const core = this.#domCore;
    requireCore(core, root);
    withCustomElementReactions(
      () => core.status("custom_upgrade", root._coreHandle),
      core,
    );
  }

  _construct(element, is = null) {
    const core = this.#domCore;
    const { definitions } = coreState(core);
    requireCore(core, element);
    // The core sets the element's is value and finds its definition; a
    // registry without a native registry yet has no definition (0).
    const id = core.status(
      "custom_element_create",
      this.#nativeRegistry,
      element._coreHandle,
      ...core.nullableInput(is),
      is === null || is === undefined ? 0 : 1,
    );
    const definition = definitions.get(id);
    if (!definition) return element;
    return this._upgradeElement(element, definition, true);
  }
}

export function definitionForConstructor(constructor, core = sharedDomCore) {
  const { definitions } = coreState(core);
  const identity = constructors.get(constructor);
  if (identity === undefined) return null;
  return definitions.get(
    core.status("custom_constructor_definition", identity),
  ) ?? null;
}

export const CustomStateSet = createCustomStateSetBinding({
  Base: CustomStateSetRuntime,
});
export const ElementInternals = createElementInternalsBinding({
  Base: ElementInternalsRuntime,
});
export const CustomElementRegistry = createCustomElementRegistryBinding({
  Base: CustomElementRegistryRuntime,
  validateName(name) {
    const core = sharedDomCore;
    core.status("custom_name_validate", ...core.input(name));
    return name;
  },
});
// Each interface prototype's class string (Web IDL §3.7.3).
for (const [name, Interface] of Object.entries({ CustomStateSet, ElementInternals, CustomElementRegistry })) {
  Object.defineProperty(Interface.prototype, Symbol.toStringTag, { value: name, configurable: true });
}
