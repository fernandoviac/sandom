// The default classic-script session of the local, supplied-resource and
// browser hosts. It is a scope, not an isolation layer: scripts run on the
// caller's thread, and the DOM objects they reach belong to the caller's
// realm. A host that renders untrusted documents supplies a session of its
// own whose `globalObject` belongs to a realm it created
// (design/classic-scripts.md, "Document realm").
//
// Where `node:vm` is available (Deno), each document gets a context of its
// own, created when the document's first script runs. Its global object
// starts with the caller's global bindings that the inventory classes
// `copy` (host-global-inventory.js: `URL`, `TextEncoder`, `structuredClone`
// and the other synchronous ones that read no host state), Sandom
// installs the document's window bindings on it, and the document's scripts
// share its global scope: a top-level `let` of one script is visible to the
// next, and a later document starts with none of them. The module scripts
// of the document evaluate in the same context, through the host module
// session (`scriptRealm` in src/host/module-graph-session.js).
//
// The caller's own global object is never written. In Deno it would answer
// `setTimeout`, `setInterval`, `clearTimeout`, `clearInterval`, `process`
// and `window` from one of two stores, chosen by the code that asks: code
// that `node:vm` compiles in the main context reads Node's, all other code
// reads Deno's (`ext/node/global.rs`, v2.7.7). A context's global object is
// an ordinary V8 global with one store, so a page script reads the timers
// that Sandom installs on it.
//
// Elsewhere (a browser window or worker) scripts evaluate in the caller's
// realm through indirect eval, and a top-level `let`, `const` or `class` is
// local to its script.
import { structuredCloneWithGeometry } from "../dom/structured-clone.js";
import { normalCompletion, throwCompletion } from "./contract.js";
import { hostGlobalClass } from "./host-global-inventory.js";
import { inheritHostGpu } from "./realm-capabilities.js";

// The function a handler body compiles to: its scope chain is the element,
// its form owner and its document, in that order from the innermost, then
// the global environment (HTML Standard, "getting the current value of the
// event handler"). Each `with` takes its object when the enclosing function
// is called, so the source holds no object. The body starts on the head's
// line, so a location in it counts from the handler's source position.
function handlerHead(name, parameters) {
  return "(function () { with (arguments[0]) { return function () { with (arguments[0]) {" +
    " return function () { with (arguments[0]) { return function " + name + "(" +
    parameters.join(", ") + ") {";
}

const HANDLER_TAIL = "\n}; } }; } }; } })";

const emptyScope = Object.freeze(Object.create(null));

function createSession(globalObject, evaluate, trackers, releaseRealm) {
  let released = false;
  const requireOpen = (operation) => {
    if (released) {
      throw new TypeError(`The classic-script session has been released; ${operation} cannot run`);
    }
  };
  return Object.freeze({
    globalObject,
    evaluateScript({ source, url, line = 1, column = 0 }) {
      requireOpen("evaluateScript");
      try {
        return normalCompletion(evaluate(String(source), url, line, column));
      } catch (error) {
        return throwCompletion(error);
      }
    },
    compileEventHandler({ name, parameters, body, scopes, url, line = 1, column = 0 }) {
      requireOpen("compileEventHandler");
      const [element, form, document] = scopes;
      try {
        const head = handlerHead(name, parameters);
        const factory = evaluate(head + String(body) + HANDLER_TAIL, url, line, column - head.length);
        return normalCompletion(factory(document ?? emptyScope)(form ?? emptyScope)(element ?? emptyScope));
      } catch (error) {
        return throwCompletion(error);
      }
    },
    ...trackers,
    release() {
      if (released) return;
      released = true;
      releaseRealm();
    },
  });
}

// The documents whose contexts are open, in the order their realms began
// tracking rejections. The isolate has one rejection tracker, and Deno
// dispatches every unhandled rejection at the caller's global object, in
// the async context of the code that rejected the promise. A promise of a
// document's context goes to that document. A promise of the caller's realm
// (a DOM operation such as `fetch`) goes to the document whose code
// rejected it (`owns`); any other is the caller's own, and keeps Deno's
// default.
const rejectionTrackers = [];

function onCallerUnhandledRejection(event) {
  const promise = event.promise;
  let tracker = null;
  for (let index = rejectionTrackers.length - 1; index >= 0; index -= 1) {
    if (promise instanceof rejectionTrackers[index].Promise) {
      tracker = rejectionTrackers[index];
      break;
    }
  }
  tracker ??= rejectionTrackers.findLast((candidate) => candidate.owns?.() === true);
  if (tracker === undefined) return;
  event.preventDefault();
  tracker.report(event.reason, promise);
}

function addRejectionTracker(tracker) {
  if (typeof globalThis.addEventListener !== "function") return () => {};
  if (rejectionTrackers.length === 0) {
    globalThis.addEventListener("unhandledrejection", onCallerUnhandledRejection);
  }
  rejectionTrackers.push(tracker);
  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    rejectionTrackers.splice(rejectionTrackers.indexOf(tracker), 1);
    if (rejectionTrackers.length === 0) {
      globalThis.removeEventListener("unhandledrejection", onCallerUnhandledRejection);
    }
  };
}

// The documents whose contexts are open, in the order their realms began
// tracking exceptions. Deno reports an exception that its own code caught
// from a page's callback (the listener of one of its EventTargets, such as
// an AbortSignal, the message handler of a MessagePort) and an exception
// that a task of the caller's realm threw as an `error` event at the
// caller's global object, in the async context of the code that ran: one of
// a document's code goes to that document (`owns`). Any other is the
// caller's own, and keeps Deno's default.
const exceptionTrackers = [];

function onCallerError(event) {
  const tracker = exceptionTrackers.findLast((candidate) => candidate.owns());
  if (tracker === undefined) return;
  event.preventDefault();
  tracker.report(event.error);
}

function addExceptionTracker(tracker) {
  if (typeof globalThis.addEventListener !== "function") return () => {};
  if (exceptionTrackers.length === 0) globalThis.addEventListener("error", onCallerError);
  exceptionTrackers.push(tracker);
  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    exceptionTrackers.splice(exceptionTrackers.indexOf(tracker), 1);
    if (exceptionTrackers.length === 0) globalThis.removeEventListener("error", onCallerError);
  };
}

// The caller's binding `name` as a binding of a context's global object
// `globalObject`. An accessor reads the caller's value until the page
// writes it; a write gives the context's global object a data property of
// its own and leaves the caller's binding as it was. Deno 2.9's `process`
// is such an accessor: a page's `window.process = { env }` replaced the
// caller's process, and the next document had no node:vm. A binding that
// names the caller's global object itself (Deno's `global`, and its `self`
// accessor) is not copied, so a page script cannot write the caller's
// globals through it, and the document's window bindings give `self`.
// Only the globals that the inventory (host-global-inventory.js) classes
// `copy` are copied: a primitive that runs code later goes through the
// document's task queue (docs/specifications/host-boundary.md, "Classic-script session").

// The task sources of the caller (Deno's timers) are not copied either: the
// document's window installs its own, and the release of the document puts
// back what was there before. A page's promise reaction that runs after the
// release (the body of a host Response that a page's fetch read) then finds
// timers that schedule nothing, as the timers of a document that is no
// longer fully active run no task (HTML, "timer initialization steps"). With
// the caller's timers, its task ran the released page's code, which had no
// window ("window is not defined" ended the process).
const RELEASED_TASK_SOURCES = new Map([
  ["setTimeout", () => 0],
  ["setInterval", () => 0],
  ["clearTimeout", () => {}],
  ["clearInterval", () => {}],
]);

function copiedDescriptor(name, globalObject) {
  if (RELEASED_TASK_SOURCES.has(name)) {
    return { value: RELEASED_TASK_SOURCES.get(name), writable: true, enumerable: false, configurable: true };
  }
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
  if ("value" in descriptor) {
    if (descriptor.value === globalThis) return null;
    return { value: descriptor.value, writable: true, enumerable: descriptor.enumerable, configurable: true };
  }
  const { get, set } = descriptor;
  if (get !== undefined && Reflect.apply(get, globalThis, []) === globalThis) return null;
  return {
    get: get === undefined ? undefined : () => Reflect.apply(get, globalThis, []),
    set: set === undefined ? undefined : (value) => {
      Object.defineProperty(globalObject, name, { value, writable: true, enumerable: descriptor.enumerable, configurable: true });
    },
    enumerable: descriptor.enumerable,
    configurable: true,
  };
}

// The interface objects of a document's window (HTMLElement, its prototype
// and the prototypes it inherits) belong to the caller's realm, and every
// document of the caller shares them. A page writes them as it writes its
// own window's: Testing Library's user-event and React Aria replace
// HTMLElement.prototype.focus with a function that calls the one it
// replaced. Without a restore, each document's function held the previous
// document's, so the process kept every document it had rendered, and a
// later document's focus() ran the code of a released one, which no
// longer had a window ("window is not defined" ended the process).
//
// The first evaluation of a document's context takes the own properties of
// the interface objects of its window bindings; its release gives back the
// taken property of each that holds a value, getter or setter of the
// document's realm, and deletes such a property that the page added. A
// property of another document's realm stays.
function isRealmObject(value, RealmObject) {
  return (typeof value === "function" || (typeof value === "object" && value !== null)) && value instanceof RealmObject;
}

// The value of the window binding `name` when it can name an interface
// object. Deno 2.9.8 exposes some interface objects (Storage, the GPU
// interfaces) as accessors that load the class; an interface's name starts
// with a capital letter, and the accessors of other bindings (localStorage,
// navigator) are not called.
function interfaceBinding(globalObject, name) {
  const descriptor = Object.getOwnPropertyDescriptor(globalObject, name);
  if (descriptor === undefined) return undefined;
  if ("value" in descriptor) return descriptor.value;
  if (descriptor.get === undefined || !/^[A-Z]/.test(name)) return undefined;
  return Reflect.apply(descriptor.get, globalObject, []);
}

function captureInterfaceProperties(globalObject, RealmObject) {
  const objects = new Set();
  for (const name of Object.getOwnPropertyNames(globalObject)) {
    const value = interfaceBinding(globalObject, name);
    if (typeof value !== "function" || isRealmObject(value, RealmObject)) continue;
    const prototype = Object.getOwnPropertyDescriptor(value, "prototype")?.value;
    if (typeof prototype !== "object" || prototype === null) continue;
    objects.add(value);
    for (let object = prototype; object !== null && !isRealmObject(object, RealmObject); object = Object.getPrototypeOf(object)) {
      if (object === Object.prototype) break;
      objects.add(object);
    }
  }
  return new Map([...objects].map((object) => [
    object,
    new Map(Reflect.ownKeys(object).map((key) => [key, Object.getOwnPropertyDescriptor(object, key)])),
  ]));
}

function restoreInterfaceProperties(interfaceProperties, RealmObject) {
  for (const [object, taken] of interfaceProperties) {
    for (const key of Reflect.ownKeys(object)) {
      const descriptor = Object.getOwnPropertyDescriptor(object, key);
      if (![descriptor.value, descriptor.get, descriptor.set].some((value) => isRealmObject(value, RealmObject))) continue;
      const previous = taken.get(key);
      if (previous === undefined) {
        if (!Reflect.deleteProperty(object, key)) {
          throw new TypeError(`A released document left the property ${String(key)} on an interface object, which does not delete; a document must not seal or freeze it`);
        }
      } else {
        Object.defineProperty(object, key, previous);
      }
    }
  }
}

// The functions of a context that define a property, compiled in the realm:
// a property that a page defines on an interface object is configurable
// always, so that the release of the document can take it away. A page
// leaves out `configurable` in the usual form of a polyfill
// (`Object.defineProperty(Element.prototype, "name", { value })`), and in a
// browser the property goes with the page. Here it would stay on the
// interface objects that all documents share, and a later document that
// defines it again would fail. `isShared(object)` tells an interface object.
const REMOVABLE_PROPERTIES = `(isShared) => {
  const { create, defineProperty, defineProperties, getOwnPropertyDescriptor } = Object;
  const { defineProperty: reflectDefineProperty, ownKeys } = Reflect;
  const FIELDS = ["enumerable", "configurable", "value", "writable", "get", "set"];
  const isObject = (value) => (typeof value === "object" && value !== null) || typeof value === "function";
  const removable = (target, name, descriptor) => {
    if (!isObject(descriptor) || getOwnPropertyDescriptor(target, name)?.configurable === false) return descriptor;
    const own = create(null);
    for (let index = 0; index < FIELDS.length; index++) {
      if (FIELDS[index] in descriptor) own[FIELDS[index]] = descriptor[FIELDS[index]];
    }
    own.configurable = true;
    return own;
  };
  const objectFunctions = {
    defineProperty(target, name, descriptor) {
      return defineProperty(target, name, isShared(target) ? removable(target, name, descriptor) : descriptor);
    },
    defineProperties(target, descriptors) {
      if (!isShared(target) || !isObject(descriptors)) return defineProperties(target, descriptors);
      const own = create(null);
      for (const name of ownKeys(descriptors)) {
        if (getOwnPropertyDescriptor(descriptors, name)?.enumerable) own[name] = removable(target, name, descriptors[name]);
      }
      return defineProperties(target, own);
    },
  };
  const reflectFunctions = {
    defineProperty(target, name, descriptor) {
      return reflectDefineProperty(target, name, isShared(target) ? removable(target, name, descriptor) : descriptor);
    },
  };
  for (const [object, functions] of [[Object, objectFunctions], [Reflect, reflectFunctions]]) {
    for (const name of ownKeys(functions)) {
      defineProperty(object, name, { value: functions[name], writable: true, enumerable: false, configurable: true });
    }
  }
}`;

// The intrinsics of a context whose results follow the host's timing
// (docs/specifications/host-boundary.md, "Classic-script session"): the collector decides
// when a FinalizationRegistry calls its cleanup callback and when a
// WeakRef's target goes, and a host thread settles Atomics.waitAsync. In a
// document's realm a FinalizationRegistry calls no cleanup callback and a
// WeakRef keeps its target, which ECMA-262 permits (§9.10, "Processing
// Model of WeakRef and FinalizationRegistry Targets"), and Atomics has no
// waitAsync.
const HOST_TIMED_INTRINSICS = `(() => {
  const canBeHeldWeakly = (value) =>
    (typeof value === "object" && value !== null) || typeof value === "function" ||
    (typeof value === "symbol" && Symbol.keyFor(value) === undefined);
  class WeakRef {
    #target;
    constructor(target) {
      if (new.target === undefined) throw new TypeError("Constructor WeakRef requires 'new'");
      if (!canBeHeldWeakly(target)) throw new TypeError("WeakRef: invalid target");
      this.#target = target;
    }
    deref() {
      return this.#target;
    }
  }
  Object.defineProperty(WeakRef.prototype, Symbol.toStringTag, { value: "WeakRef", configurable: true });
  class FinalizationRegistry {
    #tokens = new WeakMap();
    constructor(cleanup) {
      if (new.target === undefined) throw new TypeError("Constructor FinalizationRegistry requires 'new'");
      if (typeof cleanup !== "function") throw new TypeError("FinalizationRegistry: cleanup must be callable");
    }
    register(target, heldValue, unregisterToken = undefined) {
      if (!canBeHeldWeakly(target)) throw new TypeError("FinalizationRegistry.prototype.register: invalid target");
      if (Object.is(target, heldValue)) throw new TypeError("FinalizationRegistry.prototype.register: target and holdings must not be same");
      if (unregisterToken === undefined) return;
      if (!canBeHeldWeakly(unregisterToken)) throw new TypeError("FinalizationRegistry.prototype.register: invalid unregister token");
      this.#tokens.set(unregisterToken, (this.#tokens.get(unregisterToken) ?? 0) + 1);
    }
    unregister(unregisterToken) {
      if (!canBeHeldWeakly(unregisterToken)) throw new TypeError("FinalizationRegistry.prototype.unregister: invalid unregister token");
      return this.#tokens.delete(unregisterToken);
    }
  }
  Object.defineProperty(FinalizationRegistry.prototype, Symbol.toStringTag, { value: "FinalizationRegistry", configurable: true });
  for (const [name, value] of [["WeakRef", WeakRef], ["FinalizationRegistry", FinalizationRegistry]]) {
    Object.defineProperty(globalThis, name, { value, writable: true, enumerable: false, configurable: true });
  }
  delete Atomics.waitAsync;
})()`;

function determineHostTimedIntrinsics(vm, context) {
  vm.runInContext(HOST_TIMED_INTRINSICS, context);
}

// The contextified object of each context, held as long as the context's
// global proxy lives. Deno's `node:vm` (2.7.14) frees the context when the
// collector takes the object that `vm.createContext` contextified, also
// while the global proxy and the functions of the context stay reachable;
// the next use of either then ends the process with SIGBUS. A document's
// window, its listeners and its timers outlive the release of its session,
// so the global proxy keeps the object: the session's release stops
// evaluation, and the collector takes the context with its last function.
const contextifiedObjects = new WeakMap();

// The realm's structuredClone, compiled in the realm, around the host's: the
// host's builds its result from the host's intrinsics, so a page that clones
// an object got one whose prototype is not the realm's Object.prototype, and
// a library's check of a plain object or an array in the realm refused it.
// The realm's clone rebuilds the host's result with the realm's intrinsics:
// plain objects, arrays, Map, Set, Date, RegExp, boxed primitives, errors,
// ArrayBuffers and their views, keeping cycles and shared references. Any
// other object is the host's clone as it is; a DOMRect or a DOMMatrix is one that
// src/dom/structured-clone.js made.
const REALM_STRUCTURED_CLONE = `(hostClone) => {
  const tag = (value) => Object.prototype.toString.call(value).slice(8, -1);
  const hostObjectPrototype = Object.getPrototypeOf(hostClone({}));
  const hostArrayPrototype = Object.getPrototypeOf(hostClone([]));
  const errors = new Set(["Error", "EvalError", "RangeError", "ReferenceError", "SyntaxError", "TypeError", "URIError"]);
  const views = new Set(["Int8Array", "Uint8Array", "Uint8ClampedArray", "Int16Array", "Uint16Array", "Int32Array", "Uint32Array",
    "Float16Array", "Float32Array", "Float64Array", "BigInt64Array", "BigUint64Array", "DataView"]);
  const revive = (value, seen) => {
    if (value === null || (typeof value !== "object" && typeof value !== "function")) return value;
    if (seen.has(value)) return seen.get(value);
    const prototype = Object.getPrototypeOf(value);
    const kind = tag(value);
    let result;
    const fill = (target) => {
      seen.set(value, target);
      for (const key of Object.keys(value)) target[key] = revive(value[key], seen);
      return target;
    };
    if (prototype === hostArrayPrototype) return fill(new Array(value.length));
    if (prototype === hostObjectPrototype || prototype === null) return fill(prototype === null ? Object.create(null) : {});
    switch (kind) {
      case "Date": result = new Date(Date.prototype.getTime.call(value)); break;
      case "RegExp": result = new RegExp(value.source, value.flags); break;
      case "Boolean": result = Object(Boolean.prototype.valueOf.call(value)); break;
      case "Number": result = Object(Number.prototype.valueOf.call(value)); break;
      case "String": result = Object(String.prototype.valueOf.call(value)); break;
      case "BigInt": result = Object(BigInt.prototype.valueOf.call(value)); break;
      case "ArrayBuffer": {
        result = new ArrayBuffer(value.byteLength);
        new Uint8Array(result).set(new Uint8Array(value));
        break;
      }
      case "Map": {
        result = new Map();
        seen.set(value, result);
        for (const [key, entry] of Map.prototype.entries.call(value)) result.set(revive(key, seen), revive(entry, seen));
        return result;
      }
      case "Set": {
        result = new Set();
        seen.set(value, result);
        for (const entry of Set.prototype.values.call(value)) result.add(revive(entry, seen));
        return result;
      }
      default:
        if (views.has(kind)) {
          const buffer = revive(value.buffer, seen);
          result = kind === "DataView"
            ? new DataView(buffer, value.byteOffset, value.byteLength)
            : new globalThis[kind](buffer, value.byteOffset, value.length);
        } else if (kind === "Error" && errors.has(value.name)) {
          result = new globalThis[value.name](value.message);
          if ("stack" in value) result.stack = value.stack;
          if ("cause" in value) result.cause = revive(value.cause, seen);
        } else {
          return value;
        }
    }
    seen.set(value, result);
    return result;
  };
  return function structuredClone(value, options) {
    if (arguments.length < 1) return hostClone();
    return revive(hostClone(value, options), new Map());
  };
}`;

function createDocumentContextSession(vm) {
  let context = vm.createContext({});
  // The context's global proxy, not the object it was created from: a
  // value a host function returns (`document.defaultView`, an event's
  // `currentTarget`) is then the object that `globalThis` names inside.
  const globalObject = vm.runInContext("globalThis", context);
  contextifiedObjects.set(globalObject, context);
  for (const name of Reflect.ownKeys(globalThis)) {
    if (typeof name !== "string") continue;
    const kind = hostGlobalClass(name);
    if (kind !== "copy" && !RELEASED_TASK_SOURCES.has(name)) continue;
    if (Object.hasOwn(globalObject, name)) continue;
    const descriptor = copiedDescriptor(name, globalObject);
    if (descriptor !== null) Object.defineProperty(globalObject, name, descriptor);
  }
  Object.defineProperty(globalObject, "structuredClone", {
    value: vm.runInContext(REALM_STRUCTURED_CLONE, context)(structuredCloneWithGeometry),
    writable: true,
    enumerable: true,
    configurable: true,
  });
  determineHostTimedIntrinsics(vm, context);
  inheritHostGpu(globalObject);
  const RealmPromise = vm.runInContext("Promise", context);
  const RealmObject = vm.runInContext("Object", context);
  let interfaceProperties = null;
  vm.runInContext(REMOVABLE_PROPERTIES, context)((object) => interfaceProperties !== null && interfaceProperties.has(object));
  const stops = new Set();
  const tracked = (stop) => {
    stops.add(stop);
    return () => {
      stops.delete(stop);
      stop();
    };
  };
  return createSession(
    globalObject,
    (source, url, line, column) => {
      interfaceProperties ??= captureInterfaceProperties(globalObject, RealmObject);
      return vm.runInContext(source, context, { filename: url, lineOffset: line - 1, columnOffset: column });
    },
    {
      Promise: RealmPromise,
      trackUnhandledRejections: (report, owns) => tracked(addRejectionTracker({ Promise: RealmPromise, report, owns })),
      trackUncaughtExceptions: (report, owns) => tracked(addExceptionTracker({ report, owns })),
    },
    () => {
      for (const stop of stops) stop();
      stops.clear();
      if (interfaceProperties !== null) restoreInterfaceProperties(interfaceProperties, RealmObject);
      interfaceProperties = null;
      context = null;
    },
  );
}

function createCallerRealmSession() {
  const indirectEval = globalThis.eval;
  return createSession(
    globalThis,
    (source, url) => indirectEval(`${source}\n//# sourceURL=${url}`),
    { Promise },
    () => {},
  );
}

export function createDefaultClassicScriptSession() {
  const vm = globalThis.process?.getBuiltinModule?.("node:vm");
  if (typeof vm?.createContext === "function") return createDocumentContextSession(vm);
  return createCallerRealmSession();
}
