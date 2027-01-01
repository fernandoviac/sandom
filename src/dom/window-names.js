// Named access on the Window object (HTML 7.2.2.3): the object on the
// window's prototype chain whose properties are the elements that an ID or
// a name gives to the window. The core decides which names exist and which
// elements each one has (core/dom/window-names.watpart); this object holds
// one accessor for each name.
//
// The object is an ordinary one. A proxy on the prototype chain of a
// `node:vm` global makes each undeclared identifier read `undefined`
// without a ReferenceError and each strict assignment to one succeed.
//
// The object goes between the global object and its prototype, so an own
// global, a lexical declaration and a script's assignment come before it,
// and a name that the prototypes under it have stays theirs, as Web IDL's
// named property visibility algorithm orders them.
import { HTMLCollection, liveCollection } from "./form-dom.js";

// Installs the named properties of `document` on `globalObject`. The
// result removes them. A global object with an immutable prototype, a
// browser's own Window, keeps the named properties of its own document
// (design/classic-scripts.md, "Known limits").
export function installWindowNames(globalObject, document) {
  const prototype = Object.getPrototypeOf(globalObject);
  const names = Object.create(prototype);
  if (!Reflect.setPrototypeOf(globalObject, names)) return () => {};
  const core = document._domCore;
  const collections = new Map();
  const items = (name) => core.statusNodes("window_named_item", document._coreHandle, ...core.input(name));
  const collection = (name) => {
    if (!collections.has(name)) {
      collections.set(name, liveCollection(HTMLCollection.prototype, {
        items: () => items(name),
        named: (key) => items(name).find((element) =>
          element.getAttribute("id") === key || element.getAttribute("name") === key) ?? null,
      }));
    }
    return collections.get(name);
  };
  core.trackWindowNames(document._coreHandle, (name, present) => {
    if (!present) {
      delete names[name];
      collections.delete(name);
      return;
    }
    if (name in prototype) return;
    Object.defineProperty(names, name, {
      configurable: true,
      enumerable: false,
      get: () => {
        const elements = items(name);
        return elements.length > 1 ? collection(name) : elements[0];
      },
      // An assignment makes an own property of the window.
      set(value) {
        Object.defineProperty(globalObject, name, { value, writable: true, enumerable: true, configurable: true });
      },
    });
  });
  return () => {
    core.releaseWindowNames(document._coreHandle);
    if (Object.getPrototypeOf(globalObject) === names) Object.setPrototypeOf(globalObject, prototype);
  };
}
