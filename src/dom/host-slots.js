// A platform object has no own properties beyond those its interface
// defines (Web IDL puts its members on its interface prototype). Page
// libraries walk them: Storybook's telejson serializes an action's event
// through Object.getOwnPropertyNames of each class instance to depth 10,
// and from an element it reached the renderer core's typed arrays (50 MB
// of JSON for one click). So a wrapper keeps its host state in one record
// under a symbol, which property-name walks do not see, and its family's
// root prototype gets an accessor for each host slot name: host code reads
// and assigns `this._name` as before, and an assignment through the
// accessor stays in the record.
const HOST_STATE = Symbol("Sandom host state");

function rootPrototype(object) {
  let prototype = Object.getPrototypeOf(object);
  for (;;) {
    const next = Object.getPrototypeOf(prototype);
    if (next === null || next === Object.prototype) return prototype;
    prototype = next;
  }
}

function hostState(object) {
  let state = object[HOST_STATE];
  if (state === undefined) {
    state = Object.create(null);
    Object.defineProperty(object, HOST_STATE, { value: state, writable: false, configurable: false, enumerable: false });
  }
  return state;
}

// An accessor on the root prototype of $object's family for slot $name,
// unless a prototype of the chain already has a property of that name (an
// interface's own accessor of host state, such as an element's scroll
// offsets, stays in charge).
// A plain object (whose prototype is Object.prototype) is no platform
// object and keeps its slots as own properties.
function declareSlot(object, name) {
  if (name in object) return;
  const root = rootPrototype(object);
  if (root === Object.prototype) return;
  Object.defineProperty(root, name, {
    get() { return this[HOST_STATE]?.[name]; },
    set(value) { hostState(this)[name] = value; },
    configurable: true,
    enumerable: false,
  });
}

export function defineHostSlots(object, slots) {
  for (const name in slots) {
    declareSlot(object, name);
    object[name] = slots[name];
  }
}

// Moves the host state that a constructor assigned as own properties
// (names that start with "_") into the record.
export function concealHostState(object) {
  for (const name of Object.getOwnPropertyNames(object)) {
    if (!name.startsWith("_")) continue;
    const value = object[name];
    delete object[name];
    declareSlot(object, name);
    object[name] = value;
  }
}

// Whether $object has host state (a wrapper, not a plain page object).
export function hasHostState(object) {
  return object[HOST_STATE] !== undefined;
}
