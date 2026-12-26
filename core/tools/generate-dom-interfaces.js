// The DOM interface description (core/dom/dom-interfaces.json) is the
// contract between the core and its hosts. This tool checks it, writes the
// core's WAT component from it, and gives the text of the JavaScript host
// bindings (generateDomInterfaces), which the host writes
// (tools/write-dom-bindings.js).
const SOURCE_URL = new URL("../dom/dom-interfaces.json", import.meta.url);
const COMPONENT_URL = new URL("../dom/interface.generated.watpart", import.meta.url);
// The classes of the native interface, in table order
// (plans/dom/PLAN-host-neutral-dom-authoring-abi.md, step 1).
const OPERATION_CLASSES = Object.freeze([
  "authoring",
  "query",
  "language-binding",
  "callback-effect",
  "resource",
  "frame",
  "internal",
]);

function requireDescription(condition, message) {
  if (!condition) {
    throw new Error(`Invalid DOM interface description: ${message}`);
  }
}

function fields(value, names, label) {
  requireDescription(
    value !== null && typeof value === "object" && !Array.isArray(value) &&
      Object.keys(value).length === names.length &&
      names.every((name) => Object.hasOwn(value, name)),
    `${label} must contain exactly ${names.join(", ")}`,
  );
}

function text(value, label) {
  requireDescription(
    typeof value === "string" && value.length > 0,
    `${label} must be nonempty text`,
  );
}

const RECORD_TYPES = Object.freeze({
  u8: { bytes: 1, read: "getUint8", write: "setUint8", zero: "0" },
  u16: { bytes: 2, read: "getUint16", write: "setUint16", zero: "0" },
  i32: { bytes: 4, read: "getInt32", write: "setInt32", zero: "0" },
  u32: { bytes: 4, read: "getUint32", write: "setUint32", zero: "0" },
  u64: { bytes: 8, read: "getBigUint64", write: "setBigUint64", zero: "0n" },
  f32: { bytes: 4, read: "getFloat32", write: "setFloat32", zero: "0" },
  f64: { bytes: 8, read: "getFloat64", write: "setFloat64", zero: "0" },
});

function assertRecord(record, label, lifetimeFields = false) {
  fields(
    record,
    lifetimeFields
      ? ["name", "size", "lifetime", "fields"]
      : ["name", "size", "fields"],
    label,
  );
  identifier(record.name, `${label} name`);
  requireDescription(
    Number.isInteger(record.size) && record.size > 0 &&
      record.size <= 0xffffffff,
    `${label} size`,
  );
  if (lifetimeFields) text(record.lifetime, `${label} lifetime`);
  requireDescription(
    record.fields !== null && typeof record.fields === "object" &&
      !Array.isArray(record.fields) && Object.keys(record.fields).length > 0,
    `${label} fields must be a nonempty object`,
  );
  const occupied = [];
  for (const [name, field] of Object.entries(record.fields)) {
    identifier(name, `${label} field name`);
    if (lifetimeFields) {
      fields(field, ["type", "offset", "lifetime"], `${label} ${name}`);
      text(field.lifetime, `${label} ${name} lifetime`);
    } else {
      requireDescription(
        Array.isArray(field) && field.length === 2,
        `${label} ${name} must contain type and offset`,
      );
    }
    const type = lifetimeFields ? field.type : field[0];
    const offset = lifetimeFields ? field.offset : field[1];
    const typeDescription = RECORD_TYPES[type];
    requireDescription(
      typeDescription !== undefined && Number.isInteger(offset) && offset >= 0 &&
        offset % typeDescription.bytes === 0 &&
        offset + typeDescription.bytes <= record.size,
      `${label} ${name} layout`,
    );
    requireDescription(
      occupied.every(([start, end]) =>
        offset + typeDescription.bytes <= start || offset >= end
      ),
      `${label} ${name} overlaps another field`,
    );
    occupied.push([offset, offset + typeDescription.bytes]);
  }
}

function recordFieldEntries(record) {
  return Object.entries(record.fields).map(([name, field]) => [
    name,
    Array.isArray(field) ? field[0] : field.type,
    Array.isArray(field) ? field[1] : field.offset,
  ]);
}

function assertCoreTransport(transport) {
  fields(transport, [
    "version",
    "maximumBytes",
    "flags",
    "ownedDomains",
    "pools",
    "diagnostics",
    "records",
  ], "ABI core transport");
  requireDescription(transport.version === 1, "unsupported core transport version");
  requireDescription(
    Number.isInteger(transport.maximumBytes) &&
      transport.maximumBytes > 0 && transport.maximumBytes <= 0xffffffff,
    "core transport maximumBytes",
  );
  requireDescription(
    transport.flags !== null && typeof transport.flags === "object" &&
      !Array.isArray(transport.flags) && Object.keys(transport.flags).length > 0,
    "core transport flags must be a nonempty object",
  );
  const flagValues = new Set();
  for (const [name, value] of Object.entries(transport.flags)) {
    requireDescription(/^[A-Z][A-Z0-9_]*$/.test(name), `invalid core transport flag ${name}`);
    requireDescription(
      Number.isInteger(value) && value > 0 && value <= 0x40000000 &&
        (value & (value - 1)) === 0 && !flagValues.has(value),
      `invalid or duplicate core transport flag ${name}`,
    );
    flagValues.add(value);
  }
  requireDescription(
    Array.isArray(transport.ownedDomains) &&
      new Set(transport.ownedDomains).size === transport.ownedDomains.length &&
      transport.ownedDomains.every((name) => Object.hasOwn(transport.flags, name)),
    "core transport ownedDomains must name unique flags",
  );
  fields(transport.diagnostics, ["allocation", "provenance"], "core transport diagnostics");
  for (const [name, diagnostic] of Object.entries(transport.diagnostics)) {
    fields(diagnostic, ["address", "message"], `core transport ${name} diagnostic`);
    requireDescription(
      Number.isInteger(diagnostic.address) && diagnostic.address >= 0,
      `core transport ${name} diagnostic address`,
    );
    text(diagnostic.message, `core transport ${name} diagnostic message`);
    requireDescription(
      !diagnostic.message.includes("\0"),
      `core transport ${name} diagnostic message contains NUL`,
    );
  }
  requireDescription(
    Array.isArray(transport.records) && transport.records.length > 0,
    "core transport records must be a nonempty array",
  );
  const records = new Map();
  for (const record of transport.records) {
    assertRecord(record, "core transport record", true);
    requireDescription(!records.has(record.name), `duplicate core transport record ${record.name}`);
    records.set(record.name, record);
  }
  for (const name of [
    "CoreTransportBlock",
    "CoreTransportCapture",
    "DirectSceneValue",
    "EngineFrameInput",
    "EngineFrameResolution",
    "EngineFrameFact",
    "EngineFrameFinishRow",
    "EngineFrameOutput",
  ]) {
    requireDescription(records.has(name), `missing core transport record ${name}`);
  }
  requireDescription(
    records.size === 8,
    "core transport records must contain exactly the native transport records",
  );
  const requiredRecordFields = {
    CoreTransportBlock: {
      poolKind: "u32", sourceBase: "u32", data: "u32", sourceLength: "u32",
      format: "u32", reserved: "u32",
    },
    CoreTransportCapture: {
      record: "u32", recordLength: "u32", blocks: "u32", blockCount: "u32",
      flags: "u32", boxFlags: "u32", stableId: "u64", sourceRevision: "u64",
    },
    DirectSceneValue: {
      keyHash: "u32", kind: "u32", payload: "u32", count: "u32",
      number: "f64", key: "u32", keyLength: "u32",
    },
    EngineFrameFinishRow: { index: "u32", flags: "u32" },
    EngineFrameInput: {
      count: "u32", imageCount: "u32", gridCursor: "u32", backgroundCursor: "u32",
      stopCursor: "u32", shadowCursor: "u32", geometryCursor: "u32", publication: "u32",
      flags: "u32", sceneGeneration: "u32",
      filterCursor: "u32", clipCursor: "u32", maskCursor: "u32",
      borderImageCursor: "u32",
    },
    EngineFrameResolution: {
      flags: "u32", fontIndex: "u32", imageIndex: "u32",
      backgroundImages: "u32", backgroundImageCount: "u32", reserved: "u32",
    },
    EngineFrameFact: { flags: "u32", poolDigest: "u32", previousGeneration: "u32", appliedScrollbars: "u32" },
    EngineFrameOutput: {
      count: "u32", records: "u32", facts: "u32", reserved: "u32",
      gridPool: "u32", gridPoolLength: "u32", backgroundPool: "u32",
      backgroundPoolLength: "u32", stopPool: "u32", stopPoolLength: "u32",
      shadowPool: "u32", shadowPoolLength: "u32", geometryPool: "u32",
      geometryPoolLength: "u32",
      filterPool: "u32", filterPoolLength: "u32",
      clipPool: "u32", clipPoolLength: "u32",
      maskPool: "u32", maskPoolLength: "u32",
      borderImagePool: "u32", borderImagePoolLength: "u32",
    },
  };
  for (const [recordName, expected] of Object.entries(requiredRecordFields)) {
    const record = records.get(recordName);
    fields(record.fields, Object.keys(expected), `${recordName} fields`);
    for (const [fieldName, type] of Object.entries(expected)) {
      requireDescription(
        record.fields[fieldName].type === type,
        `${recordName} ${fieldName} must use ${type}`,
      );
    }
  }
  const inputFields = records.get("EngineFrameInput").fields;
  const outputFields = records.get("EngineFrameOutput").fields;
  requireDescription(
    Array.isArray(transport.pools) && transport.pools.length > 0,
    "core transport pools must be a nonempty array",
  );
  const legacies = new Set();
  const kinds = new Set();
  const names = new Set();
  const cursors = new Set();
  for (const pool of transport.pools) {
    fields(pool, [
      "legacy",
      "name",
      "base",
      "kind",
      "format",
      "capacity",
      "stride",
      "cursor",
      "region",
    ], "core transport pool");
    requireDescription(
      Number.isInteger(pool.legacy) && pool.legacy > 0 && pool.legacy <= 31 &&
        !legacies.has(pool.legacy),
      "invalid or duplicate core transport legacy pool",
    );
    requireDescription(
      /^[A-Z][A-Z0-9_]*$/.test(pool.name) && !names.has(pool.name),
      "invalid or duplicate core transport pool name",
    );
    requireDescription(
      Number.isInteger(pool.kind) && pool.kind > 0 && pool.kind <= 0xffffffff &&
        !kinds.has(pool.kind),
      "invalid or duplicate core transport pool kind",
    );
    requireDescription(
      Number.isInteger(pool.format) && pool.format > 0 && pool.format <= 0xffffffff,
      "invalid core transport pool format",
    );
    identifier(pool.base, "core transport pool base");
    identifier(pool.capacity, "core transport pool capacity");
    identifier(pool.stride, "core transport pool stride");
    identifier(pool.cursor, "core transport pool cursor");
    identifier(pool.region, "core transport pool region");
    requireDescription(
      inputFields[pool.cursor]?.type === "u32",
      `core transport pool cursor ${pool.cursor} must be an EngineFrameInput u32 field`,
    );
    requireDescription(
      outputFields[pool.region]?.type === "u32" &&
        outputFields[`${pool.region}Length`]?.type === "u32" &&
        outputFields[`${pool.region}Length`].offset === outputFields[pool.region].offset + 4,
      `core transport pool region ${pool.region} must be an EngineFrameOutput u32 pair`,
    );
    requireDescription(
      !cursors.has(pool.cursor),
      `duplicate core transport pool cursor ${pool.cursor}`,
    );
    legacies.add(pool.legacy);
    kinds.add(pool.kind);
    names.add(pool.name);
    cursors.add(pool.cursor);
  }
  const requiredPools = new Map([
    ["GRID", 1],
    ["BACKGROUND", 2],
    ["GRADIENT_STOPS", 3],
    ["SHADOW", 4],
    ["SVG_GEOMETRY", 5],
    ["FILTER", 6],
    ["CLIP_PATH", 7],
    ["MASK", 8],
    ["BORDER_IMAGE", 9],
  ]);
  requireDescription(
    transport.pools.length === requiredPools.size &&
      transport.pools.every((pool) => requiredPools.get(pool.name) === pool.legacy),
    "core transport pools must contain the complete native pool set",
  );
}

const RESERVED_WORDS = new Set(
  ("await break case catch class const continue debugger default delete do else " +
    "enum export extends false finally for function if implements import in " +
    "instanceof interface let new null package private protected public return " +
    "static super switch this throw true try typeof var void while with yield " +
    "arguments eval").split(" "),
);
const SHELL_NAMES = new Set([
  "runtime",
  "instance",
  "prototype",
  "Object",
  "Symbol",
  "String",
  "Number",
  "Boolean",
  "Promise",
  "TypeError",
  "undefined",
  "callBindingFunction",
]);
const IDENTIFIER = /^[$_\p{ID_Start}][$\u200c\u200d\p{ID_Continue}]*$/u;

function identifier(value, label) {
  requireDescription(
    typeof value === "string" && IDENTIFIER.test(value) &&
      !RESERVED_WORDS.has(value),
    `${label} must be a nonreserved JavaScript identifier`,
  );
}

function variable(value, label) {
  identifier(value, label);
  requireDescription(!SHELL_NAMES.has(value), `${label} shadows a shell name`);
}

function optionalFields(value, required, optional, label) {
  requireDescription(
    value !== null && typeof value === "object" && !Array.isArray(value),
    `${label} must be an object`,
  );
  fields(
    value,
    [...required, ...optional.filter((name) => Object.hasOwn(value, name))],
    label,
  );
}

function assertLiteral(value, label, ancestors = new Set()) {
  if (
    value === null || typeof value === "string" || typeof value === "boolean"
  ) {
    return;
  }
  if (typeof value === "number") {
    requireDescription(
      Number.isFinite(value),
      `${label} must be a JSON literal`,
    );
    return;
  }
  requireDescription(
    typeof value === "object" && !ancestors.has(value) &&
      (Array.isArray(value) ||
        Object.getPrototypeOf(value) === Object.prototype ||
        Object.getPrototypeOf(value) === null),
    `${label} must be a JSON literal`,
  );
  ancestors.add(value);
  if (Array.isArray(value)) {
    requireDescription(
      Object.keys(value).length === value.length,
      `${label} must be a JSON array`,
    );
    for (let index = 0; index < value.length; index++) {
      requireDescription(
        Object.hasOwn(value, index),
        `${label} has an array hole`,
      );
      assertLiteral(value[index], label, ancestors);
    }
  } else {
    for (const entry of Object.values(value)) {
      assertLiteral(entry, label, ancestors);
    }
  }
  ancestors.delete(value);
}

function assertParameters(parameters, label) {
  requireDescription(Array.isArray(parameters), `${label} must be an array`);
  const variables = new Set();
  const names = new Set();
  for (const parameter of parameters) {
    optionalFields(parameter, ["name"], ["default", "optional", "rest", "destructure"], `${label} parameter`);
    variable(parameter.name, `${label} parameter name`);
    requireDescription(!names.has(parameter.name), `${label} duplicate parameter ${parameter.name}`);
    names.add(parameter.name);
    if (parameter.destructure !== undefined) {
      requireDescription(Array.isArray(parameter.destructure) && !parameter.rest,
        `${label} object binding requires properties and cannot be a rest parameter`);
      for (const property of parameter.destructure) {
        optionalFields(property, ["name"], ["default"], `${label} binding property`);
        variable(property.name, `${label} binding name`);
        requireDescription(!variables.has(property.name), `${label} duplicate binding ${property.name}`);
        variables.add(property.name);
        if (Object.hasOwn(property, "default")) assertLiteral(property.default, `${label} binding default`);
      }
    } else {
      requireDescription(!variables.has(parameter.name), `${label} duplicate binding ${parameter.name}`);
      variables.add(parameter.name);
    }
    if (Object.hasOwn(parameter, "rest")) {
      requireDescription(parameter.rest === true && parameter === parameters.at(-1) &&
        !Object.hasOwn(parameter, "default") && !parameter.optional,
        `${label} rest parameter must be last and cannot have a default`);
    }
    if (Object.hasOwn(parameter, "optional")) {
      requireDescription(parameter.optional === true && !Object.hasOwn(parameter, "default"),
        `${label} optional parameters require true and cannot also have a default`);
    }
    if (Object.hasOwn(parameter, "default")) assertLiteral(parameter.default, `${label} parameter default`);
  }
  return variables;
}

function assertValue(value, variables, label) {
  if (value !== null && typeof value === "object") {
    if (Object.hasOwn(value, "array")) {
      fields(value, ["array"], label);
      requireDescription(Array.isArray(value.array), `${label} array expression requires elements`);
      for (const element of value.array) assertValue(element, variables, label);
    } else if (Object.hasOwn(value, "index")) {
      fields(value, ["index"], label);
      requireDescription(Array.isArray(value.index) && value.index.length === 2,
        `${label} indexed access requires receiver and property`);
      for (const operand of value.index) assertValue(operand, variables, label);
    } else if (Object.hasOwn(value, "coalesce")) {
      fields(value, ["coalesce"], label);
      requireDescription(Array.isArray(value.coalesce) && value.coalesce.length === 2,
        `${label} nullish expression requires two operands`);
      for (const operand of value.coalesce) assertValue(operand, variables, label);
    } else if (Object.hasOwn(value, "constant")) {
      // A code that crosses into WAT: the name of the layout constant of
      // the component that interprets it (the host's layout section reader).
      fields(value, ["constant"], label);
      requireDescription(typeof value.constant === "string" && /^[A-Z][A-Z0-9_]*$/.test(value.constant),
        `${label} constant must be an upper-case layout constant name`);
    } else {
      fields(value, ["literal"], label);
      assertLiteral(value.literal, label);
    }
    return;
  }
  requireDescription(typeof value === "string", `${label} must be a value path`);
  const segments = value.split(/\?\.|\./);
  for (const segment of segments) {
    requireDescription(IDENTIFIER.test(segment), `${label} path segment`);
  }
  requireDescription(variables.has(segments[0]) || segments[0] === "runtime",
    `${label} has unknown root ${segments[0]}`);
}

function assertArguments(args, variables, label) {
  requireDescription(Array.isArray(args), `${label} must be an array`);
  for (const value of args) assertValue(value, variables, label);
}

function assertReceiver(receiver, instanceAllowed, label) {
  const segments = typeof receiver === "string" ? receiver.split(".") : [];
  requireDescription(
    (segments[0] === "runtime" || instanceAllowed && segments[0] === "instance") &&
      segments.every((segment) => IDENTIFIER.test(segment)),
    `${label} has an invalid receiver`,
  );
}

function assertSteps(steps, variables, instanceAllowed, constructor, label, generator = false) {
  requireDescription(Array.isArray(steps), `${label} steps must be an array`);
  for (const step of steps) {
    requireDescription(
      step !== null && typeof step === "object" && !Array.isArray(step),
      `${label} step must be an object`,
    );
    if (step.kind === "convert") {
      fields(
        step,
        step.conversion === "hook"
          ? ["kind", "name", "conversion", "arguments", "hook", "receiver"]
          : ["kind", "name", "conversion", "arguments"],
        `${label} conversion`,
      );
      variable(step.name, `${label} conversion name`);
      assertArguments(
        step.arguments,
        variables,
        `${label} conversion arguments`,
      );
      if (step.conversion === "hook") {
        identifier(step.hook, `${label} conversion hook`);
        assertReceiver(step.receiver, instanceAllowed && !constructor, label);
      } else {
        requireDescription(
          ["String", "DOMString", "OptionalDOMString", "NullableDOMString", "LegacyNullToEmptyDOMString", "Number",
            "Boolean", "Truthy", "Uint32", "Sequence"].includes(step.conversion) &&
            step.arguments.length === 1,
          `${label} conversion requires a supported conversion and one argument`,
        );
      }
      variables.add(step.name);
    } else if (step.kind === "read") {
      fields(step, ["kind", "name", "value"], label);
      variable(step.name, `${label} read name`);
      assertValue(step.value, variables, label);
      variables.add(step.name);
    } else if (step.kind === "write") {
      fields(step, ["kind", "target", "value"], label);
      assertValue(step.target, variables, label);
      requireDescription(typeof step.target === "string" &&
        step.target.includes(".") && !step.target.includes("?."),
        `${label} write target must be a nonoptional property path`);
      assertValue(step.value, variables, label);
    } else if (step.kind === "yield-range") {
      fields(step, ["kind", "index", "count", "receiver", "hook", "arguments"], label);
      requireDescription(generator && !constructor, `${label} yield requires a generator method`);
      variable(step.index, `${label} yield index`);
      requireDescription(!variables.has(step.index) && variables.has(step.count),
        `${label} yield index must be fresh and count must name a local value`);
      identifier(step.hook, `${label} yield hook`);
      assertReceiver(step.receiver, instanceAllowed, label);
      const loopVariables = new Set(variables);
      loopVariables.add(step.index);
      assertArguments(step.arguments, loopVariables, label);
    } else if (step.kind === "invoke" || step.kind === "construct") {
      const captured = Object.hasOwn(step, "callee");
      optionalFields(step, ["kind", "arguments",
        ...(captured ? ["callee", "thisArgument"] : ["hook", "receiver"])], ["name"], label);
      if (captured) {
        requireDescription(step.kind === "invoke", `${label} captured construction is unsupported`);
        assertValue(step.callee, variables, `${label} invocation callee`);
        assertValue(step.thisArgument, variables, `${label} invocation receiver`);
      } else {
        identifier(step.hook, `${label} invocation hook`);
        assertReceiver(step.receiver, instanceAllowed && !constructor, label);
      }
      assertArguments(step.arguments, variables, label);
      if (step.name !== undefined) {
        variable(step.name, `${label} invocation result`);
        variables.add(step.name);
      }
    } else if (
      ["return-if-nullish", "return-if-truthy", "return-if-falsy"].includes(step.kind)
    ) {
      optionalFields(step, ["kind", "value"], ["result"], `${label} return guard`);
      requireDescription(
        !constructor,
        "constructor cannot contain return guards",
      );
      assertValue(step.value, variables, `${label} return guard`);
      if (Object.hasOwn(step, "result")) assertValue(step.result, variables, `${label} return value`);
    } else if (step.kind === "require-type") {
      fields(step, ["kind", "value", "type", "message", "exception"], label);
      assertValue(step.value, variables, `${label} required value`);
      requireDescription(
        ["function", "object", "string"].includes(step.type) &&
          step.exception === "TypeError",
        `${label} requires a supported type and TypeError`,
      );
      text(step.message, `${label} type error message`);
    } else if (step.kind === "require-arguments") {
      // WebIDL overload resolution: fewer arguments than the required
      // count throw TypeError before any conversion.
      fields(step, ["kind", "count", "message"], label);
      requireDescription(Number.isInteger(step.count) && step.count > 0 && !generator,
        `${label} argument count must be a positive integer in an ordinary method`);
      text(step.message, `${label} argument count message`);
    } else {
      requireDescription(false, `${label} has an unsupported step kind`);
    }
  }
}

function assertElementFamily(binding) {
  fields(binding, ["kind", "factory", "namespaces", "fallback"], "element family");
  const constructor = (entry, named) => {
    fields(entry, named ? ["name", "interface"] : ["interface"], "element interface");
    identifier(entry.interface, "element constructor interface");
    if (named) text(entry.name, "element local name");
  };
  constructor(binding.fallback, false);
  requireDescription(Array.isArray(binding.namespaces), "element namespaces");
  const namespaces = new Set();
  for (const namespace of binding.namespaces) {
    fields(namespace, ["uri", "fallback", "elements"], "element namespace");
    text(namespace.uri, "element namespace URI");
    requireDescription(!namespaces.has(namespace.uri), "duplicate element namespace");
    namespaces.add(namespace.uri);
    constructor(namespace.fallback, false);
    requireDescription(Array.isArray(namespace.elements), "element constructors");
    const names = new Set();
    for (const entry of namespace.elements) {
      constructor(entry, true);
      requireDescription(!names.has(entry.name), "duplicate element local name");
      names.add(entry.name);
    }
  }
}

function assertGenericBinding(binding) {
  const isClass = binding.kind === "class";
  const isPrototype = binding.kind === "prototype";
  const isCollection = binding.kind === "collection";
  const isObject = binding.kind === "object";
  const hasInstance = isClass || isPrototype || isObject;
  optionalFields(binding, isClass
    ? ["kind", "factory", "members", "interface", "base", "constructor"]
    : isPrototype || isCollection || isObject ? ["kind", "factory", "members", "interface"]
    : ["kind", "factory", "members"], ["aliases", "staticConstants"], "binding");
  requireDescription(hasInstance || isCollection || binding.kind === "functions", "unsupported binding kind");
  if (hasInstance || isCollection) variable(binding.interface, "binding interface");
  if (binding.staticConstants !== undefined) {
    requireDescription((isClass || isPrototype) && binding.staticConstants !== null &&
      typeof binding.staticConstants === "object" && !Array.isArray(binding.staticConstants),
      "static constants require a class or prototype binding");
    for (const [name, value] of Object.entries(binding.staticConstants)) {
      identifier(name, "static constant name");
      requireDescription(value === null || ["string", "boolean"].includes(typeof value) ||
        typeof value === "number" && Number.isFinite(value), "static constant must be a JSON scalar");
    }
  }
  if (isClass) {
    identifier(binding.base, "class base");
    fields(binding.constructor, ["parameters", "steps", "arguments"], "constructor");
    const variables = assertParameters(binding.constructor.parameters, "constructor");
    assertSteps(binding.constructor.steps, variables, false, true, "constructor");
    assertArguments(binding.constructor.arguments, variables, "super arguments");
  }
  requireDescription(Array.isArray(binding.members), "binding members must be an array");
  const members = new Map();
  for (const member of binding.members) {
    optionalFields(member, ["name", "kind", "parameters", "steps", "return",
      ...(Object.hasOwn(member, "result") ? ["result"] : Object.hasOwn(member, "callee")
        ? ["callee", "thisArgument", "arguments"] : ["hook", "arguments", "receiver"])],
      ["descriptor", "semantics", "operations", "generator", "native"], "member");
    requireDescription(typeof member.name === "string" &&
      (IDENTIFIER.test(member.name) || member.name === "@@iterator"),
      "member name must be a JavaScript IdentifierName or @@iterator");
    requireDescription(["method", "get", "set"].includes(member.kind) &&
      (hasInstance || member.kind === "method") &&
      (!(isClass || isPrototype) || member.name !== "constructor"),
      "invalid member kind or constructor member");
    const kinds = members.get(member.name) ?? new Set();
    requireDescription(!kinds.has(member.kind) && !kinds.has("method") &&
      !(member.kind === "method" && kinds.size > 0),
      `duplicate or conflicting member ${member.name}`);
    kinds.add(member.kind);
    members.set(member.name, kinds);
    const variables = assertParameters(member.parameters, member.name);
    if (hasInstance) variables.add("instance");
    requireDescription((member.kind !== "get" || member.parameters.length === 0) &&
      (member.kind !== "set" || member.parameters.length === 1), `${member.name} accessor arity`);
    assertSteps(member.steps, variables, hasInstance, false, member.name, member.generator === true);
    if (Object.hasOwn(member, "result")) {
      assertValue(member.result, variables, `${member.name} result`);
    } else if (Object.hasOwn(member, "callee")) {
      assertValue(member.callee, variables, `${member.name} callee`);
      assertValue(member.thisArgument, variables, `${member.name} receiver`);
      assertArguments(member.arguments, variables, `${member.name} arguments`);
    } else {
      identifier(member.hook, `${member.name} hook`);
      assertReceiver(member.receiver, hasInstance, member.name);
      assertArguments(member.arguments, variables, `${member.name} arguments`);
    }
    requireDescription(["value", "void", "promise"].includes(member.return), `${member.name} return mode`);
    if (member.generator !== undefined) {
      requireDescription(member.generator === true && member.kind === "method" &&
        member.return !== "promise", `${member.name} generator contract`);
    }
    if (member.descriptor !== undefined) {
      optionalFields(member.descriptor, [], member.kind === "method"
        ? ["enumerable", "configurable", "writable"]
        : ["enumerable", "configurable"], `${member.name} descriptor`);
      requireDescription(Object.values(member.descriptor).every((value) =>
        typeof value === "boolean"), `${member.name} descriptor flags`);
    }
    if (member.semantics !== undefined) text(member.semantics, `${member.name} semantics`);
    if (member.operations !== undefined) {
      requireDescription(Array.isArray(member.operations) &&
        member.operations.every((name) => typeof name === "string" &&
          /^[a-z][a-z0-9_]*$/.test(name)), `${member.name} operations`);
    }
  }
  if (binding.aliases !== undefined) {
    requireDescription(Array.isArray(binding.aliases), "binding aliases");
    for (const alias of binding.aliases) {
      fields(alias, ["name", "target"], "binding alias");
      requireDescription(typeof alias.name === "string" &&
        (IDENTIFIER.test(alias.name) || alias.name === "@@iterator") &&
        !members.has(alias.name) && members.get(alias.target)?.has("method"),
        "alias must name an existing method and a fresh property");
      members.set(alias.name, new Set(["method"]));
    }
  }
}

// The parser retains its specialized conversion and MIME dispatch contract.
function assertParserBinding(binding) {
  fields(binding, [
    "kind",
    "interface",
    "factory",
    "method",
    "arguments",
    "conversionOrder",
    "routes",
    "invalidMime",
  ], "binding");
  requireDescription(
    binding.interface === "DOMParser" &&
      binding.factory === "createDOMParserClass" &&
      binding.method === "parseFromString" &&
      binding.conversionOrder === "mimeType-before-dispatch",
    "unsupported binding or conversion order",
  );
  requireDescription(
    Array.isArray(binding.arguments) && binding.arguments.length === 2,
    "binding arguments",
  );
  for (
    const [index, [name, conversion]] of [["source", "parser-helper"], [
      "mimeType",
      "String",
    ]].entries()
  ) {
    const argument = binding.arguments[index];
    fields(argument, ["name", "conversion"], `binding argument ${index}`);
    requireDescription(
      argument.name === name && argument.conversion === conversion,
      `unsupported ${name} conversion`,
    );
  }
  requireDescription(
    Array.isArray(binding.routes) && binding.routes.length === 2,
    "exactly two parser routes required",
  );
  const helpers = new Set();
  const mimeTypes = new Set();
  for (const route of binding.routes) {
    fields(route, ["mimeTypes", "helper", "contentType"], "route");
    requireDescription(
      (route.helper === "parseHTMLDocument" &&
        route.contentType === "assign-result") ||
        (route.helper === "parseXMLDocument" &&
          route.contentType === "helper-argument"),
      "unsupported helper/contentType pairing",
    );
    requireDescription(!helpers.has(route.helper), "duplicate parser helper");
    helpers.add(route.helper);
    requireDescription(
      Array.isArray(route.mimeTypes) && route.mimeTypes.length > 0,
      "route MIME types",
    );
    for (const mimeType of route.mimeTypes) {
      requireDescription(
        typeof mimeType === "string" && /^[a-z]+\/[a-z0-9.+-]+$/.test(mimeType),
        "invalid MIME type",
      );
      requireDescription(
        !mimeTypes.has(mimeType),
        `duplicate MIME type ${mimeType}`,
      );
      mimeTypes.add(mimeType);
    }
  }
  fields(
    binding.invalidMime,
    ["exception", "conversion", "prefix", "suffix"],
    "invalidMime",
  );
  requireDescription(
    binding.invalidMime.exception === "TypeError" &&
      binding.invalidMime.conversion === "template-literal-original-mimeType",
    "unsupported invalid MIME conversion or exception",
  );
  text(binding.invalidMime.prefix, "invalid MIME prefix");
  text(binding.invalidMime.suffix, "invalid MIME suffix");
}

function textList(value, label) {
  requireDescription(Array.isArray(value), `${label} must be an array`);
  for (const entry of value) text(entry, label);
}

// Returns the class of every operation, keyed by export name. An export
// list names an operation's class; otherwise its longest matching prefix
// does. Every operation needs a class and every rule must select one.
export function classifyOperations(classification, operations) {
  fields(classification, ["rule", "classes"], "classification");
  text(classification.rule, "classification rule");
  requireDescription(
    Array.isArray(classification.classes) &&
      classification.classes.length === OPERATION_CLASSES.length &&
      classification.classes.every((entry, index) => entry?.name === OPERATION_CLASSES[index]),
    `classification classes must be ${OPERATION_CLASSES.join(", ")} in that order`,
  );
  const named = new Map();
  const prefixes = new Map();
  for (const entry of classification.classes) {
    fields(entry, ["name", "meaning", "prefixes", "exports"], `classification ${entry.name}`);
    text(entry.meaning, `classification ${entry.name} meaning`);
    textList(entry.prefixes, `classification ${entry.name} prefix`);
    textList(entry.exports, `classification ${entry.name} export`);
    for (const name of entry.exports) {
      requireDescription(
        !named.has(name),
        `classification lists ${name} in ${named.get(name)} and ${entry.name}`,
      );
      named.set(name, entry.name);
    }
    for (const prefix of entry.prefixes) {
      requireDescription(
        !prefixes.has(prefix),
        `classification prefix ${prefix} is in ${prefixes.get(prefix)} and ${entry.name}`,
      );
      prefixes.set(prefix, entry.name);
    }
  }
  const operationNames = new Set(operations.map((operation) => operation.export));
  for (const [name, className] of named) {
    requireDescription(
      operationNames.has(name),
      `classification ${className} names the unknown export ${name}`,
    );
  }
  const classes = new Map();
  const selectedPrefixes = new Set();
  for (const operation of operations) {
    let className = named.get(operation.export);
    if (className === undefined) {
      let selected = "";
      for (const prefix of prefixes.keys()) {
        if (operation.export.startsWith(prefix) && prefix.length > selected.length) {
          selected = prefix;
        }
      }
      requireDescription(
        selected !== "",
        `operation ${operation.export} has no class; add it to a classification export list or prefix`,
      );
      className = prefixes.get(selected);
      selectedPrefixes.add(selected);
    }
    classes.set(operation.export, className);
  }
  for (const [prefix, className] of prefixes) {
    requireDescription(
      selectedPrefixes.has(prefix),
      `classification ${className} prefix ${prefix} selects no operation`,
    );
  }
  return classes;
}

function generateClassificationTable(description) {
  const { classification, operations } = description.abi;
  const classes = classifyOperations(classification, operations);
  const lines = [
    "<!-- Generated by core/tools/generate-dom-interfaces.js from core/dom/dom-interfaces.json. Do not edit. -->",
    "",
    "# Native DOM interface classes",
    "",
    `Each native operation of \`core/dom/dom-interfaces.json\` has one class. ${classification.rule}`,
    "",
    "| Class | Operations | Meaning |",
    "|---|---:|---|",
  ];
  const members = new Map(OPERATION_CLASSES.map((name) => [name, []]));
  for (const operation of operations) members.get(classes.get(operation.export)).push(operation.export);
  for (const entry of classification.classes) {
    lines.push(`| ${entry.name} | ${members.get(entry.name).length} | ${entry.meaning} |`);
  }
  for (const entry of classification.classes) {
    lines.push(
      "",
      `## ${entry.name}`,
      "",
      members.get(entry.name).map((name) => `\`${name}\``).join(", "),
    );
  }
  const batch = description.abi.authoringBatch;
  lines.push(
    "",
    "## Authoring bytecode opcodes",
    "",
    `Version ${batch.version} of the bytecode in \`${batch.specification}\`. Each authoring opcode runs the shared helper that its scalar export also runs. A \`reactions\` barrier suspends the batch after the operation when the core holds a custom element definition.`,
    "",
    "| Code | Opcode | Operands | Bytes | Scalar export | Shared helper | Barrier | Font catalog |",
    "|---:|---|---|---:|---|---|---|---|",
  );
  for (const opcode of batch.opcodes) {
    lines.push(`| ${opcode.code} | ${opcode.name} | ${
      opcode.operands.map((operand) => `${operand.name}: ${operand.kind}`).join(", ")
    } | ${batchRecordBytes(opcode)} | ${opcode.scalar === null ? "none" : `\`${opcode.scalar}\``} | ${
      opcode.helper === null ? "none" : `\`${opcode.helper}\``
    } | ${opcode.barrier} | ${opcode.catalog ? "yes" : "no"} |`);
  }
  lines.push("");
  return lines.join("\n");
}

// Operand kinds of the authoring bytecode and their 3-bit descriptor codes
// (docs/specifications/dom-authoring-bytecode.md).
const BATCH_OPERAND_KINDS = Object.freeze({
  items: 0,
  local: 1,
  node: 2,
  "optional-node": 3,
  string: 4,
  "returned-local": 5,
  "index-path": 6,
  word: 7,
});
// Operand kinds that are a u32 offset and a u32 count in the string arena.
const BATCH_ARENA_OPERAND_KINDS = Object.freeze(["string", "index-path", "items"]);
const BATCH_MAXIMUM_OPERANDS = 5;
const BATCH_BARRIERS = Object.freeze(["none", "reactions"]);
const BATCH_HEADER_FIELDS = Object.freeze([
  "magic",
  "version",
  "headerBytes",
  "flags",
  "handleCount",
  "localCount",
  "operationCount",
  "operationBytes",
  "stringBytes",
  "fontCatalog",
]);

function batchRecordBytes(opcode) {
  return 4 + opcode.operands.reduce((bytes, operand) => bytes + (BATCH_ARENA_OPERAND_KINDS.includes(operand.kind) ? 8 : 4), 0);
}

// Packed per-opcode descriptor read by the native validator: operand count
// in bits 0-3, 3-bit operand kinds from bit 4, the reactions barrier in bit
// 20, the font catalog requirement in bit 21 and the record bytes from bit 24.
function batchDescriptor(opcode) {
  let descriptor = opcode.operands.length;
  opcode.operands.forEach((operand, index) => {
    descriptor |= BATCH_OPERAND_KINDS[operand.kind] << (4 + 3 * index);
  });
  if (opcode.barrier === "reactions") descriptor |= 1 << 20;
  if (opcode.catalog) descriptor |= 1 << 21;
  return (descriptor | (batchRecordBytes(opcode) << 24)) >>> 0;
}

function batchMagic(batch) {
  return [...batch.magic].reduce((value, character, index) => value + character.charCodeAt(0) * 2 ** (8 * index), 0);
}

function assertAuthoringBatch(batch, classes) {
  fields(batch, ["specification", "magic", "version", "flags", "limits", "header", "opcodes"], "authoring batch");
  requireDescription(typeof batch.flags === "object" && batch.flags !== null && !Array.isArray(batch.flags), "authoring batch flags must be an object");
  const flagBits = Object.values(batch.flags);
  requireDescription(
    Object.keys(batch.flags).every((name) => /^[a-z][A-Za-z]*$/.test(name)) &&
      flagBits.every((bit) => Number.isInteger(bit) && bit > 0 && bit <= 0x40000000 && (bit & (bit - 1)) === 0) &&
      new Set(flagBits).size === flagBits.length,
    "authoring batch flags must map camelCase names to distinct single bits",
  );
  text(batch.specification, "authoring batch specification");
  requireDescription(
    typeof batch.magic === "string" && /^[\x21-\x7e]{4}$/.test(batch.magic),
    "authoring batch magic must be four printable ASCII characters",
  );
  requireDescription(
    Number.isInteger(batch.version) && batch.version > 0 && batch.version <= 0xffff,
    "authoring batch version must be a u16 above zero",
  );
  fields(batch.limits, ["bytes", "operations", "handles", "locals"], "authoring batch limits");
  for (const [name, value] of Object.entries(batch.limits)) {
    requireDescription(
      Number.isInteger(value) && value > 0 && value <= 0x7fffffff,
      `authoring batch ${name} limit must be a positive i32`,
    );
  }
  assertRecord(batch.header, "authoring batch header");
  requireDescription(
    batch.header.name === "DomBatchHeader" &&
      Object.keys(batch.header.fields).join() === BATCH_HEADER_FIELDS.join() &&
      batch.header.size % 8 === 0,
    `authoring batch header must be DomBatchHeader with fields ${BATCH_HEADER_FIELDS.join(", ")} and an 8-byte multiple size`,
  );
  requireDescription(Array.isArray(batch.opcodes) && batch.opcodes.length > 0, "authoring batch opcodes must be a nonempty array");
  const names = new Set();
  const codes = new Set();
  for (const opcode of batch.opcodes) {
    fields(opcode, ["name", "code", "operands", "scalar", "helper", "barrier", "catalog", "semantics"], "authoring batch opcode");
    requireDescription(
      /^[A-Z][A-Z0-9_]*$/.test(opcode.name) && !names.has(opcode.name),
      `invalid or duplicate authoring batch opcode ${opcode.name}`,
    );
    names.add(opcode.name);
    requireDescription(
      Number.isInteger(opcode.code) && opcode.code > 0 && opcode.code <= 0xffff && !codes.has(opcode.code),
      `${opcode.name} code must be a unique u16 above zero`,
    );
    codes.add(opcode.code);
    requireDescription(
      Array.isArray(opcode.operands) && opcode.operands.length <= BATCH_MAXIMUM_OPERANDS,
      `${opcode.name} operands must be an array of at most ${BATCH_MAXIMUM_OPERANDS}`,
    );
    for (const operand of opcode.operands) {
      fields(operand, ["name", "kind"], `${opcode.name} operand`);
      identifier(operand.name, `${opcode.name} operand name`);
      requireDescription(
        Object.hasOwn(BATCH_OPERAND_KINDS, operand.kind),
        `${opcode.name} operand ${operand.name} kind ${operand.kind} is not one of ${Object.keys(BATCH_OPERAND_KINDS).join(", ")}`,
      );
    }
    requireDescription(
      opcode.scalar === null ? opcode.helper === null : classes.get(opcode.scalar) === "authoring",
      `${opcode.name} scalar export must be an authoring operation, or null with a null helper`,
    );
    requireDescription(
      opcode.helper === null || /^\$[A-Za-z][A-Za-z0-9]*$/.test(opcode.helper),
      `${opcode.name} helper must be a WAT function name`,
    );
    requireDescription(BATCH_BARRIERS.includes(opcode.barrier), `${opcode.name} barrier must be ${BATCH_BARRIERS.join(" or ")}`);
    requireDescription(typeof opcode.catalog === "boolean", `${opcode.name} catalog must be a boolean`);
    text(opcode.semantics, `${opcode.name} semantics`);
  }
}

function generateAuthoringBatchSources(batch) {
  const wat = [
    `  (global $DOM_BATCH_MAGIC i32 (i32.const ${batchMagic(batch) | 0}))`,
    `  (global $DOM_BATCH_VERSION i32 (i32.const ${batch.version}))`,
    `  (global $DOM_BATCH_HEADER_BYTES i32 (i32.const ${batch.header.size}))`,
    `  (global $DOM_BATCH_MAXIMUM_BYTES i32 (i32.const ${batch.limits.bytes}))`,
    `  (global $DOM_BATCH_MAXIMUM_OPERATIONS i32 (i32.const ${batch.limits.operations}))`,
    `  (global $DOM_BATCH_MAXIMUM_HANDLES i32 (i32.const ${batch.limits.handles}))`,
    `  (global $DOM_BATCH_MAXIMUM_LOCALS i32 (i32.const ${batch.limits.locals}))`,
    ...Object.entries(batch.flags).map(([name, bit]) =>
      `  (global $DOM_BATCH_FLAG_${name.replace(/[A-Z]/g, (letter) => `_${letter}`).toUpperCase()} i32 (i32.const ${bit}))`
    ),
    `  (global $DOM_BATCH_FLAGS i32 (i32.const ${Object.values(batch.flags).reduce((all, bit) => all | bit, 0)}))`,
    ...batch.opcodes.map((opcode) => `  (global $DOM_BATCH_${opcode.name} i32 (i32.const ${opcode.code}))`),
    "  (func $domBatchOpcodeDescriptor (param $code i32) (result i32)",
    ...batch.opcodes.map((opcode) =>
      `    (if (i32.eq (local.get $code) (i32.const ${opcode.code})) (then (return (i32.const ${batchDescriptor(opcode) | 0}))))`
    ),
    "    (i32.const 0))",
    `  (func (export "dom_batch_version") (result i32) (i32.const ${batch.version}))`,
  ];
  const layout = {
    magic: batchMagic(batch),
    version: batch.version,
    headerBytes: batch.header.size,
    flags: batch.flags,
    limits: batch.limits,
    operandKinds: BATCH_OPERAND_KINDS,
    opcodes: Object.fromEntries(batch.opcodes.map((opcode) => [opcode.name, {
      code: opcode.code,
      bytes: batchRecordBytes(opcode),
      operands: opcode.operands.map((operand) => operand.kind),
      names: opcode.operands.map((operand) => operand.name),
    }])),
  };
  // The same layout as JSON from the core, for hosts that encode batches
  // without this generator's JavaScript (the Rust binding).
  const json = new TextEncoder().encode(JSON.stringify(layout));
  const watString = [...json].map((byte) =>
    byte === 0x22 || byte === 0x5c || byte < 0x20 || byte > 0x7e
      ? `\\${byte.toString(16).padStart(2, "0")}`
      : String.fromCharCode(byte)
  ).join("");
  wat.push(
    `  (data $domBatchLayoutJson "${watString}")`,
    "  (global $domBatchLayoutCopy (mut i32) (i32.const 0))",
    "  ;; The batch layout as UTF-8 JSON in the standard output: magic, version,",
    "  ;; headerBytes, flags, limits, operandKinds and per opcode its code, record",
    "  ;; bytes, operand kinds and operand names. Returns the byte length.",
    `  (func (export "dom_batch_layout") (result i32)`,
    "    (call $beginOperation)",
    "    (if (i32.eqz (global.get $domBatchLayoutCopy))",
    "      (then",
    `        (global.set $domBatchLayoutCopy (call $allocate (i32.const ${json.length})))`,
    `        (memory.init $domBatchLayoutJson (global.get $domBatchLayoutCopy) (i32.const 0) (i32.const ${json.length}))))`,
    `    (call $setStringOutput (global.get $domBatchLayoutCopy) (i32.const ${json.length}))`,
    `    (i32.const ${json.length}))`,
  );
  const js = `export const domBatchLayout = Object.freeze(${JSON.stringify(layout)});`;
  return { wat, js };
}

export function assertDomInterfaces(description) {
  fields(description, [
    "kind",
    "version",
    "abiVersion",
    "scope",
    "bindings",
    "abi",
  ], "description");
  requireDescription(
    description.kind === "sandom/dom-interface-description" &&
      description.version === 2 &&
      description.abiVersion === 1,
    "unsupported kind, schema version or ABI version",
  );
  text(description.scope, "scope");
  requireDescription(
    Array.isArray(description.bindings),
    "bindings must be an array",
  );
  const factories = new Set();
  let parserCount = 0;
  let reflectionCount = 0;
  for (const binding of description.bindings) {
    requireDescription(
      binding !== null && typeof binding === "object" &&
        !Array.isArray(binding),
      "binding must be an object",
    );
    // A catalog lists the members of an interface whose JavaScript class is
    // written by hand: it generates no code, and only its natives matter.
    if (binding.kind === "catalog") {
      assertCatalogBinding(binding);
      continue;
    }
    variable(binding.factory, "binding factory");
    requireDescription(
      !factories.has(binding.factory),
      "duplicate binding factory",
    );
    factories.add(binding.factory);
    if (binding.kind === "parser") {
      assertParserBinding(binding);
      parserCount++;
    } else if (binding.kind === "element-family") {
      assertElementFamily(binding);
    } else if (binding.kind === "reflections") {
      assertReflections(binding);
      reflectionCount++;
    } else {
      assertGenericBinding(binding);
    }
  }
  requireDescription(parserCount === 1, "exactly one parser binding required");
  requireDescription(reflectionCount === 1, "exactly one reflections binding required");

  const abi = description.abi;
  fields(abi, ["coreTransport", "encoding", "output", "error", "classification", "authoringBatch", "operations"], "abi");
  assertCoreTransport(abi.coreTransport);
  requireDescription(abi.encoding === "UTF-8", "unsupported ABI encoding");
  fields(abi.output, ["pointer", "length", "lifetime"], "ABI output");
  fields(abi.error, ["kind", "pointer", "length", "lifetime"], "ABI error");
  requireDescription(
    abi.output.pointer === "abi_output_pointer" &&
      abi.output.length === "abi_output_length" &&
      abi.error.kind === "abi_error_kind" &&
      abi.error.pointer === "abi_error_pointer" &&
      abi.error.length === "abi_error_length",
    "unsupported ABI readers",
  );
  text(abi.output.lifetime, "output lifetime");
  text(abi.error.lifetime, "error lifetime");
  const signatures = new Map([
    ["xml_parse_document", [["i64", "i32", "i32"], "beginOperation", "none", [
      "0",
      "1",
      "2",
    ]]],
    ["xml_parse_fragment", [
      ["i64", "i64", "i32", "i32"],
      "beginOperation",
      "none",
      ["0", "1"],
    ]],
    ["xml_serialize_node", [["i64"], "beginOperation", "standard", ["0", "1"]]],
    ["xml_serialize_children", [["i64"], "beginOperation", "standard", [
      "0",
      "1",
    ]]],
    ["xml_parse_error_line", [[], "reader", "none", null]],
    ["xml_parse_error_column", [[], "reader", "none", null]],
    ["xml_parse_error_pointer", [[], "reader", "none", null]],
    ["xml_parse_error_length", [[], "reader", "none", null]],
  ]);
  requireDescription(
    Array.isArray(abi.operations),
    "ABI operations must be an array",
  );
  const exports = new Set();
  const scalarTypes = new Set(["i32", "i64", "f32", "f64"]);
  const recordNames = new Set(abi.coreTransport.records.map((record) => record.name));
  requireDescription(!recordNames.has("DomBatchHeader"), "duplicate ABI record DomBatchHeader");
  recordNames.add("DomBatchHeader");
  for (const operation of abi.operations) {
    optionalFields(operation, [
      "export",
      "arguments",
      "result",
      "entry",
      "output",
      "semantics",
    ], ["errors", "resultRecord"], "ABI operation");
    requireDescription(
      typeof operation.export === "string" &&
        /^[a-z][a-z0-9_]*$/.test(operation.export) &&
        !exports.has(operation.export),
      `invalid or duplicate export ${operation.export}`,
    );
    exports.add(operation.export);
    if (operation.resultRecord) {
      const record = operation.resultRecord;
      assertRecord(record, "result record");
      requireDescription(
        !recordNames.has(record.name),
        `duplicate ABI record ${record.name}`,
      );
      recordNames.add(record.name);
    }
    const signature = signatures.get(operation.export);
    signatures.delete(operation.export);
    requireDescription(
      ["beginOperation", "clearTransientState", "reader"].includes(operation.entry) &&
        ["standard", "none"].includes(operation.output),
      `${operation.export} lifetime/output contract`,
    );
    requireDescription(
      Array.isArray(operation.arguments),
      `${operation.export} arguments must be an array`,
    );
    if (signature) {
      requireDescription(
        operation.entry === signature[1] && operation.output === signature[2],
        `${operation.export} lifetime/output contract`,
      );
      requireDescription(
        operation.arguments.length === signature[0].length,
        `${operation.export} arity`,
      );
    }
    const names = new Set();
    operation.arguments.forEach((argument, index) => {
      fields(
        argument,
        ["name", "type", "meaning"],
        `${operation.export} argument`,
      );
      requireDescription(
        typeof argument.name === "string" &&
          /^[a-zA-Z][a-zA-Z0-9]*$/.test(argument.name) &&
          !names.has(argument.name),
        "invalid or duplicate argument name",
      );
      names.add(argument.name);
      requireDescription(
        scalarTypes.has(argument.type) &&
          (!signature || argument.type === signature[0][index]),
        `${operation.export} argument type`,
      );
      text(argument.meaning, `${operation.export} argument meaning`);
    });
    const hasValues = operation.result !== null &&
      typeof operation.result === "object" &&
      Object.hasOwn(operation.result, "values");
    fields(
      operation.result,
      hasValues ? ["type", "values"] : ["type", "meaning"],
      `${operation.export} result`,
    );
    requireDescription(
      (scalarTypes.has(operation.result.type) ||
        operation.result.type === "void" && !hasValues) &&
        (!signature || operation.result.type === "i32"),
      `${operation.export} result type`,
    );
    if (signature) {
      requireDescription(
        hasValues === (signature[3] !== null),
        `${operation.export} result contract`,
      );
    }
    if (hasValues) {
      requireDescription(
        operation.result.values !== null &&
          typeof operation.result.values === "object" &&
          !Array.isArray(operation.result.values),
        `${operation.export} result values must be an object`,
      );
      const values = Object.keys(operation.result.values);
      requireDescription(
        values.length > 0 &&
          values.every((value) =>
            /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(value)
          ),
        `${operation.export} result values must be numeric`,
      );
      if (signature) {
        fields(
          operation.result.values,
          signature[3],
          `${operation.export} result values`,
        );
      }
      for (const meaning of Object.values(operation.result.values)) {
        text(meaning, "result meaning");
      }
    } else {
      text(operation.result.meaning, "result meaning");
    }
    text(operation.semantics, `${operation.export} semantics`);
    if (operation.errors !== undefined) {
      requireDescription(Array.isArray(operation.errors), `${operation.export} errors`);
      for (const error of operation.errors) text(error, `${operation.export} error`);
    }
  }
  requireDescription(
    signatures.size === 0,
    `missing exports: ${[...signatures.keys()].join(", ")}`,
  );
  assertAuthoringBatch(abi.authoringBatch, classifyOperations(abi.classification, abi.operations));
  const reflections = reflectionMembers(description.bindings.find((binding) => binding.kind === "reflections"));
  assertNativeMembers([...description.bindings, ...[...reflections].map(([interfaceName, members]) =>
    ({ interface: interfaceName, members }))], abi.operations, abi.authoringBatch);
}

// The values that a native argument { host } takes from the host: its
// conversion is the host value's own.
export const HOST_ARGUMENTS = Object.freeze(["local-now", "activation-clock", "animation-surface", "animation-clock",
  "animation-rows-owned", "font-catalog"]);

// The core value type that each conversion of a native argument passes:
// a string passes a pointer and a length.
export const NATIVE_ARGUMENT_TYPES = Object.freeze({
  "node": ["i64"],
  "nullable-node": ["i64"],
  "string": ["i32", "i32"],
  "nullable-string": ["i32", "i32"],
  "null-empty-string": ["i32", "i32"],
  "i32": ["i32"],
  "f64": ["f64"],
  // WebIDL unsigned long: ToUint32 of the value, as an f64 (the offsets of
  // CharacterData's methods).
  "uint32": ["f64"],
  "boolean": ["f64"],
  // undefined as TOKEN_FORCE_OMITTED (-1), another value as ToBoolean, 1
  // or 0.
  "optional-boolean": ["i32"],
  // The values of a rest parameter or of a sequence member of a dictionary
  // as strings, each followed by byte FF, and their count
  // (token_list_update); a null or undefined member has none.
  "tokens": ["i32", "i32", "i32"],
  // 1 for a value, 0 for null or undefined (custom_internals_set's type).
  "presence": ["i32"],
  // ToBoolean as 1 or 0 (stylesheet_set_disabled).
  "truth": ["i32"],
  // 1 when the call passed the argument, even undefined, else 0: WebIDL's
  // overload resolution by the argument count (setRangeText).
  "present": ["i32"],
  // undefined as no string (pointer 0, length 0), another value as its
  // string: an optional DOMString or enumeration (setRangeText's mode).
  "optional-string": ["i32", "i32"],
  // The host's clocks, which an argument { host } passes: the document's
  // local date and time as milliseconds read as UTC, and its activation
  // clock, the render surface time that transient activation lasts on.
  "local-now": ["f64"],
  "activation-clock": ["f64"],
  // A value that may be a Date (WebIDL object?): its time value and its
  // kind, 0 null or undefined, 1 a Date, 2 another value (valueAsDate).
  "date": ["f64", "i32"],
  // A Range or Selection record (a resource "range" or "selection" of the
  // module), which crosses as its page's number for the record handle; the
  // argument "receiver-record" passes the receiver this way.
  "record": ["i64"],
  // An array of element handles as u64 handles, their byte length, and 1;
  // null or undefined as 0, 0, 0 (custom_internals_elements_set).
  "node-list": ["i32", "i32", "i32"],
  // An array of style sheet handles as u32 identifiers and their count
  // (scope_adopted_stylesheets_set).
  "sheet-list": ["i32", "i32"],
  // The page's animation host values, which an argument { host } passes:
  // its frame surface handle (frame_animations_create), its document
  // timeline's current time in milliseconds, and 1 when the engine's rows
  // fill its buffer (0 for the host's rows).
  "animation-surface": ["i64"],
  "animation-clock": ["f64"],
  "animation-rows-owned": ["i32"],
  // A WebIDL nullable double: null and undefined as NaN, another value as
  // its number (Animation.currentTime and startTime).
  "nullable-f64": ["f64"],
  // A literal i64 (a record handle; 0 for none).
  "i64": ["i64"],
  // The keyframes argument of Element.animate, encoded as
  // frame_script_animation_create reads it (a list of keyframes, or a
  // property-indexed object): its pointer and length.
  "animation-keyframes": ["i32", "i32"],
  // The options argument of Element.animate (a duration, or an
  // object with the effect timing and the timeline and its range), with
  // the defaults of KeyframeAnimationOptions: the duration and whether it
  // is auto, the delay, iterations, iteration start and end delay, then the
  // direction, fill, composite, easing, timeline, range start and range end
  // texts (pointer and length each, empty for the default).
  "animation-options": ["f64", "i32", "f64", "f64", "f64", "f64", "i32", "i32", "i32", "i32", "i32", "i32", "i32", "i32",
    "i32", "i32", "i32", "i32", "i32", "i32"],
  // The pseudoElement option of Element.animate: 1 ::before, 2 ::after,
  // 0 for none; another value fails.
  "animation-pseudo": ["i32"],
  // The page's font catalog handle, which an argument { host } passes.
  "font-catalog": ["i64"],
  // The timeline option of Element.animate's options: the module passes
  // -1 without one, 0 for null, else the page's number of a timeline host
  // resource; the page writes it as the timeline text of the
  // animation-options that follows ("none", "auto"), and passes nothing
  // itself.
  "animation-timeline": [],
  // NodeFilter's whatToShow (createTreeWalker): undefined as 0xFFFFFFFF,
  // its default, another value as ToUint32, as an i32 of the same bits.
  "node-filter-what-to-show": ["i32"],
  // The node of an argument that may be a node or another value
  // (HTMLOptionsCollection.add's before): 0 for another value, without an
  // error.
  "optional-node": ["i64"],
  // Whether the argument is an index (a value that is not null, undefined
  // or an object) and its ToInt32 (add's before).
  "optional-index": ["i32", "i32"],
  // 1 unless the value is undefined: an optional argument that null and
  // the empty string pass (createHTMLDocument's title).
  "defined": ["i32"],
  // A timeline (Animation.timeline's setter): the module passes the
  // page's number of a timeline host resource, 0 for null; the page passes
  // its FRAME_TIMELINE_* code.
  "timeline": ["i32"],
});
// A result "nodes" is an array of nodes: the operation's standard output of
// u64 node handles, or, for an operation without output, the count of the
// handles that selector_result_handle reads; "nodes-or-null" is null for
// a negative result, else the nodes of the standard output. "this" answers the
// receiver's own handle; "frozen-nodes-or-null" (a FrozenArray attribute)
// answers the same array while its nodes stay. The standard output of
// "words", "word-pairs", "for-each-word" and "word-list" holds words, each
// followed by one space: the member answers an iterator of them, an
// iterator of [word, word] pairs (setlike values and entries), an array of
// them (word-list, a sequence<DOMString>), or calls
// its parameter 0 (callback) with (word, word, the receiver) and its
// parameter 1 (thisArgument) as `this` for each (setlike forEach). "sheet"
// answers the style sheet of a u32 result (null for 0), "sheets" the style
// sheets of the u32 identifiers of the standard output, "rules" the CSS
// rules of its u64 handles, and "rule" the CSS rule of a u64 handle (null
// for 0). "container-conditions" answers an array of CSSContainerCondition
// dictionaries { name, query } from the standard output's strings, each
// followed by a 0 byte, a name then a query. "void-or-not-allowed" and
// "this-or-not-allowed" answer undefined or the receiver for a result 1,
// and throw NotAllowedError for a result 0 (a replace of a sheet that
// `new CSSStyleSheet()` did not make). "host" is the result of a native
// { host }: the page collaborator's answer (page.hostMember). "layout" is
// the result of a native { layout }: the page lays its document out and
// answers the read (page.layout). "range" answers the Range of an i64 Range
// record that the caller then owns, "selection" the document's Selection of
// an i64 Selection record (null for 0); the page answers its number for the
// record. "range-mutation" (range_mutation_begin) runs the mutation: the
// module steps it (range_mutation_next, range_mutation_resume) and drives
// the input run of each step, then answers the fragment of an extraction
// (range_mutation_result) or undefined. "observing" (MutationObserver.observe)
// answers undefined and keeps the receiver alive while it observes;
// "unobserving" (disconnect) answers undefined and stops keeping it.
// "mutation-records" (takeRecords) answers the MutationRecords of an owned
// record continuation as host resources of the page. "numbers" answers the
// f64 values of the standard output as an array (thresholds).
// "effect-timing" answers the EffectTiming dictionary of
// frame_animation_timing's output (an auto duration NaN as "auto"),
// "computed-effect-timing" the ComputedEffectTiming dictionary of
// frame_animation_computed_timing's (NaN as null), "keyframes" the
// keyframe objects of frame_animation_keyframes's (a null offset NaN as
// null), "animations" the Animation objects of the u64 animation
// records of frame_animations_report's, and "keyframe-effect" the
// KeyframeEffect of an animation record (frame_animation_effect), and
// "animation" the Animation of a new record (Element.animate), each a
// resource of the page. "timeline" answers the timeline of a
// FRAME_TIMELINE_* code (frame_animation_timeline,
// frame_document_timeline): the page's timeline host resource, null for
// none, as page.hostMember answers a host resource.
export const NATIVE_RESULTS = Object.freeze(["void", "node", "string", "string-or-null", "number", "boolean", "nodes", "this",
  "nodes-or-null", "words", "word-pairs", "for-each-word", "sheet", "sheets", "rules", "void-or-not-allowed",
  "this-or-not-allowed", "host", "frozen-nodes-or-null", "layout", "word-list", "number-or-null", "date-or-null", "range",
  "selection", "range-mutation", "observing", "unobserving", "mutation-records", "numbers", "effect-timing",
  "computed-effect-timing", "keyframes", "animations", "keyframe-effect", "animation", "timeline", "rule",
  "container-conditions", "tree-walker", "tree-walk"]);
// A `native` of the form { resource } answers a resource of the receiver: a
// getter's (an element's inline style declaration, its class list, its
// dataset, the custom state set of its internals, a style rule's
// declarations, a listed element's ValidityState), or a
// method's after its operation ({ resource, operation, arguments }:
// attachInternals). A style sheet and a CSS rule are resources too, which
// the results "sheet", "sheets" and "rules" answer.
export const NATIVE_RESOURCES = Object.freeze(["style", "token-list", "internals", "custom-state-set", "style-sheet",
  "css-rule", "rule-style", "dataset", "validity-state", "named-node-map", "implementation"]);
// The attribute of a token list resource ({ resource: "token-list", attribute }):
// classList, part, relList and htmlFor. A token list member's argument
// "receiver-attribute" passes its receiver's attribute as a string.
export const TOKEN_LIST_ATTRIBUTES = Object.freeze(["class", "part", "rel", "for"]);

// A catalog: { kind, interface, semantics, members }, each member { name,
// kind, parameters, native? }.
function assertCatalogBinding(binding) {
  fields(binding, ["kind", "interface", "semantics", "members"], "catalog binding");
  identifier(binding.interface, "catalog interface");
  requireDescription(Array.isArray(binding.members), `${binding.interface}: members must be an array`);
  for (const member of binding.members) {
    optionalFields(member, ["name", "kind", "parameters"], ["native"], `${binding.interface} catalog member`);
    requireDescription(["get", "set", "method"].includes(member.kind), `${binding.interface}.${member.name}: kind ${member.kind}`);
    requireDescription(Array.isArray(member.parameters), `${binding.interface}.${member.name}: parameters must be an array`);
    for (const parameter of member.parameters) {
      optionalFields(parameter, ["name"], ["rest", "optional"], `${binding.interface}.${member.name} parameter`);
    }
  }
}

// A `native` description of the form { batch, arguments, result: "void" }
// runs one authoring batch operation: the receiver's node is a node
// operand, a constant or literal number a word, and the member's rest
// parameter (nodes and strings) an items operand.
function assertBatchNative(member, native, authoringBatch, where) {
  optionalFields(native, ["batch", "arguments", "result"], ["blur"], where);
  const opcode = authoringBatch.opcodes.find((entry) => entry.name === native.batch);
  requireDescription(opcode !== undefined, `${where}: unknown batch opcode ${native.batch}`);
  requireDescription(native.result === "void", `${where}: a batch operation answers void`);
  const kinds = native.arguments.map((argument) => {
    if (argument === "receiver") return "node";
    if (argument?.as === "items") {
      const parameter = member.parameters.find(({ name }) => name === argument.parameter);
      requireDescription(Object.keys(argument).length === 2 &&
        (parameter?.rest === true || (Array.isArray(argument.literal) && argument.literal.length === 0)),
        `${where}: items come from the member's rest parameter, or are the literal []`);
      return "items";
    }
    // A string operand: a parameter as a string, or as the empty string
    // when it is null or undefined.
    if (argument?.as === "string" || argument?.as === "null-empty-string") {
      requireDescription(Object.keys(argument).length === 2 &&
        member.parameters.some(({ name }) => name === argument.parameter),
        `${where}: a string operand is a parameter of the member`);
      return "string";
    }
    requireDescription(argument?.as === "i32" && (Object.hasOwn(argument, "constant") || typeof argument.literal === "number"),
      `${where}: a word operand is a constant or a literal number as i32`);
    return "word";
  });
  const expected = opcode.operands.map(({ kind }) => kind);
  requireDescription(kinds.join(",") === expected.join(","),
    `${where}: the arguments pass ${kinds.join(",")}; ${opcode.name} takes ${expected.join(",")}`);
}

// A native's `blur` names the nodes that the member takes out of their
// parents: "receiver", the receiver's "children", { parameter } (parameter
// 0 or 1, a node) and { rest } (the rest parameter 0, its nodes). Before
// the operation, the module blurs the focused element that such a removal
// takes out of its document, as Chrome does (input_focus_removal).
function assertBlurNative(member, native, where) {
  if (!Object.hasOwn(native, "blur")) return;
  requireDescription(Array.isArray(native.blur) && native.blur.length > 0, `${where}: blur is a non-empty array`);
  for (const entry of native.blur) {
    if (entry === "receiver" || entry === "children") continue;
    const index = member.parameters.findIndex(({ name }) => name === (entry?.parameter ?? entry?.rest));
    requireDescription(entry !== null && typeof entry === "object" && Object.keys(entry).length === 1,
      `${where}: a blur entry is "receiver", "children", { parameter } or { rest }`);
    if (Object.hasOwn(entry, "parameter")) {
      requireDescription(index === 0 || index === 1, `${where}: a blur parameter is parameter 0 or 1`);
    } else {
      requireDescription(Object.hasOwn(entry, "rest") && index === 0 && member.parameters[0].rest === true,
        `${where}: a blur rest is the member's rest parameter 0`);
    }
  }
}

// A member's `native` description names the core operation that does the
// whole member, the source of each argument (the receiver's node, a
// parameter, a literal, or a layout constant) with its conversion, and the
// conversion of the result; the module of sandom-mothership-capability serves the
// member from it. Each argument's core types follow the operation's.
function assertNativeMembers(bindings, operations, authoringBatch) {
  const operationByExport = new Map(operations.map((operation) => [operation.export, operation]));
  for (const binding of bindings) {
    for (const member of binding.members ?? []) {
      const native = memberNative(binding.interface, member);
      if (native === undefined) continue;
      const where = `${binding.interface}.${member.name} (${member.kind}) native`;
      if (Object.hasOwn(native, "resource")) {
        optionalFields(native, ["resource"], ["operation", "arguments", "attribute"], where);
        requireDescription(NATIVE_RESOURCES.includes(native.resource), `${where}: a resource is one of ${NATIVE_RESOURCES.join(", ")}`);
        requireDescription(native.resource === "token-list"
          ? TOKEN_LIST_ATTRIBUTES.includes(native.attribute)
          : !Object.hasOwn(native, "attribute"),
          `${where}: a token list names its attribute, one of ${TOKEN_LIST_ATTRIBUTES.join(", ")}; another resource has none`);
        // A getter answers the resource; a method runs its operation first.
        requireDescription(Object.hasOwn(native, "operation")
          ? member.kind === "method" && Object.hasOwn(native, "arguments")
          : member.kind === "get" && member.parameters.length === 0,
          `${where}: a resource getter has no operation, and a resource method has an operation and its arguments`);
        if (!Object.hasOwn(native, "operation")) continue;
        assertOperationNative(member, { ...native, result: "void" }, operationByExport, where);
        continue;
      }
      // { eventHandler }: the event handler of a type (listener_handler_set,
      // listener_handler_get), a getter and a setter.
      if (Object.hasOwn(native, "eventHandler")) {
        optionalFields(native, ["eventHandler"], [], where);
        requireDescription(typeof native.eventHandler === "string" && native.eventHandler !== "" &&
          (member.kind === "get" || member.kind === "set"), `${where}: an event handler names its type and is a getter or setter`);
        continue;
      }
      // { host }: the host serves the member from its own state (a file
      // input's files, which only the host holds): the module asks its
      // page collaborator (page.hostMember).
      if (Object.hasOwn(native, "host")) {
        optionalFields(native, ["host"], [], where);
        requireDescription(native.host === true, `${where}: host is true`);
        continue;
      }
      // { layout }: a member of the page's layout (CSSOM View geometry, hit
      // tests, computed style, and the scroll positions that it reads and
      // writes). The module asks its page collaborator (page.layout), which
      // lays the document out and reads, writes or calls the member,
      // whether the page presents its frames or not. A Range's members
      // (getClientRects, getBoundingClientRect) go to page.hostMember of
      // its record.
      // { constant }: a constant of the interface (the Node type and
      // document position numbers), which the module answers itself.
      if (Object.hasOwn(native, "constant")) {
        optionalFields(native, ["constant"], [], where);
        requireDescription(Number.isInteger(native.constant) && native.constant >= 0 && native.constant <= 255 &&
          member.kind === "get" && member.parameters.length === 0,
          `${where}: a constant is a getter without parameters and an integer from 0 to 255; observed ${native.constant}`);
        continue;
      }
      if (Object.hasOwn(native, "layout")) {
        optionalFields(native, ["layout"], [], where);
        requireDescription(native.layout === true, `${where}: layout is true`);
        continue;
      }
      if (Object.hasOwn(native, "batch")) {
        assertBatchNative(member, native, authoringBatch, where);
        assertBlurNative(member, native, where);
        continue;
      }
      optionalFields(native, ["operation", "arguments", "result"], ["blur"], where);
      assertBlurNative(member, native, where);
      assertOperationNative(member, native, operationByExport, where);
    }
  }
}

// A native of the form { operation, arguments, result }.
function assertOperationNative(member, native, operationByExport, where) {
  const operation = operationByExport.get(native.operation);
  requireDescription(operation !== undefined, `${where}: unknown operation ${native.operation}`);
  const parameters = new Set(member.parameters.map((parameter) => parameter.name));
  const restParameters = new Set(member.parameters.filter((parameter) => parameter.rest).map((parameter) => parameter.name));
  const types = [];
  for (const argument of native.arguments) {
    // A sheet's receiver is its u32 identifier.
    if (argument === "receiver" || argument === "receiver-i32" || argument === "receiver-record") {
      types.push(argument === "receiver-i32" ? "i32" : "i64");
      continue;
    }
    if (argument === "receiver-attribute") {
      types.push("i32", "i32");
      continue;
    }
    // A host argument: a clock that the page reads when it calls the
    // operation (HOST_ARGUMENTS).
    if (argument !== null && typeof argument === "object" && Object.hasOwn(argument, "host")) {
      requireDescription(Object.keys(argument).length === 1 && HOST_ARGUMENTS.includes(argument.host),
        `${where}: a host argument is one of ${HOST_ARGUMENTS.join(", ")}`);
      types.push(...NATIVE_ARGUMENT_TYPES[argument.host]);
      continue;
    }
    requireDescription(argument !== null && typeof argument === "object" &&
      Object.hasOwn(NATIVE_ARGUMENT_TYPES, argument.as), `${where}: argument conversion ${argument?.as}`);
    // A parameter argument may name a member of the parameter, a
    // dictionary: the module passes that member's value; or an item of a
    // rest parameter: the module passes the call's argument at that
    // position of the rest.
    const sources = ["parameter", "literal", "constant"].filter((source) => Object.hasOwn(argument, source));
    const dictionaryMember = sources[0] === "parameter" && Object.hasOwn(argument, "member");
    const restItem = sources[0] === "parameter" && Object.hasOwn(argument, "item");
    requireDescription(sources.length === 1 && !(dictionaryMember && restItem) &&
      Object.keys(argument).length === (dictionaryMember || restItem ? 3 : 2),
      `${where}: an argument has exactly one of parameter, literal and constant, and as (a parameter may add member or item)`);
    if (restItem) {
      requireDescription(restParameters.has(argument.parameter) && Number.isInteger(argument.item) && argument.item >= 0,
        `${where}: an item is a non-negative index into the member's rest parameter`);
    }
    if (sources[0] === "parameter") {
      requireDescription(parameters.has(argument.parameter), `${where}: unknown parameter ${argument.parameter}`);
    }
    // The tokens of the member's rest parameter, or of a sequence member of
    // a dictionary parameter (none for null or undefined).
    if (argument.as === "tokens") {
      requireDescription(sources[0] === "parameter" && !restItem &&
        (restParameters.has(argument.parameter) || Object.hasOwn(argument, "member")),
        `${where}: tokens come from the member's rest parameter or a dictionary member`);
    }
    if (argument.as === "present") {
      requireDescription(sources[0] === "parameter", `${where}: present tells whether the call passed a parameter`);
    }
    if (dictionaryMember) {
      requireDescription(typeof argument.member === "string" && argument.member !== "",
        `${where}: a member is a dictionary member name`);
    }
    if (sources[0] === "constant") identifier(argument.constant, `${where} constant`);
    if (sources[0] === "literal") {
      requireDescription(argument.literal === null || ["string", "number"].includes(typeof argument.literal),
        `${where}: a literal is null, a string or a number`);
    }
    types.push(...NATIVE_ARGUMENT_TYPES[argument.as]);
  }
  const expected = operation.arguments.map((argument) => argument.type);
  requireDescription(types.join(",") === expected.join(","),
    `${where}: the arguments pass ${types.join(",")}; ${operation.export} takes ${expected.join(",")}`);
  const result = native.result;
  requireDescription(NATIVE_RESULTS.includes(result) ||
    (result !== null && typeof result === "object" && Object.keys(result).length === 1 &&
      parameters.has(result.parameter)), `${where}: result ${JSON.stringify(result)}`);
  requireDescription(!["string", "string-or-null", "nodes-or-null", "frozen-nodes-or-null", "words", "word-pairs", "for-each-word", "word-list",
    "sheets", "rules", "container-conditions"].includes(result) ||
    operation.output === "standard", `${where}: a string or list result needs an operation with the standard output`);
  requireDescription(result !== "for-each-word" ||
    (member.parameters[0]?.name === "callback" && member.parameters[1]?.name === "thisArgument"),
    `${where}: for-each-word calls parameter 0 (callback) with parameter 1 (thisArgument) as the receiver`);
}

// The native of a member: its `native`, or the one that its hook implies.
// The ARIA reflections of ElementInternals (hooks _reflectionGet,
// _reflectionSet and their element forms, whose literal argument is the
// content attribute's name) read and write the element's default ARIA
// semantics (custom_internals_*): a null value stores none.
export function memberNative(interfaceName, member) {
  // An event handler IDL attribute serves the handler of its type.
  if (member.native === undefined && (member.hook === "getEventHandler" || member.hook === "setEventHandler") &&
    typeof member.arguments?.[1]?.literal === "string") {
    return { eventHandler: member.arguments[1].literal };
  }
  if (member.native !== undefined || interfaceName !== "ElementInternals") return member.native;
  const key = member.arguments?.[0]?.literal;
  if (member.hook === "_reflectionGet" && typeof key === "string") {
    return { operation: "custom_internals_get", arguments: ["receiver", { literal: key, as: "string" }], result: "string-or-null" };
  }
  if (member.hook === "_reflectionSet" && typeof key === "string") {
    return {
      operation: "custom_internals_set",
      arguments: ["receiver", { literal: key, as: "string" }, { parameter: "value", as: "null-empty-string" },
        { parameter: "value", as: "presence" }],
      result: "void",
    };
  }
  // The element reflections: an element or none, and a list of elements
  // or null, each as the host's element references see them.
  if (member.hook === "_reflectionElementGet" && typeof key === "string") {
    return { operation: "custom_internals_element_get", arguments: ["receiver", { literal: key, as: "string" }], result: "node" };
  }
  if (member.hook === "_reflectionElementSet" && typeof key === "string") {
    return {
      operation: "custom_internals_element_set",
      arguments: ["receiver", { literal: key, as: "string" }, { parameter: "value", as: "nullable-node" }],
      result: "void",
    };
  }
  if (member.hook === "_reflectionElementsGet" && typeof key === "string") {
    return { operation: "custom_internals_elements_get", arguments: ["receiver", { literal: key, as: "string" }], result: "frozen-nodes-or-null" };
  }
  if (member.hook === "_reflectionElementsSet" && typeof key === "string") {
    return {
      operation: "custom_internals_elements_set",
      arguments: ["receiver", { literal: key, as: "string" }, { parameter: "value", as: "node-list" }],
      result: "void",
    };
  }
  return undefined;
}

function literalSource(value) {
  if (Array.isArray(value)) {
    return `[${value.map(literalSource).join(", ")}]`;
  }
  if (value !== null && typeof value === "object") {
    return `{${
      Object.entries(value).map(([key, entry]) =>
        `${
          key === "__proto__" ? `[${JSON.stringify(key)}]` : JSON.stringify(key)
        }: ${literalSource(entry)}`
      ).join(", ")
    }}`;
  }
  return Object.is(value, -0) ? "-0" : JSON.stringify(value);
}

function parametersSource(parameters) {
  return parameters.map((parameter) => {
    const name = parameter.destructure === undefined ? parameter.name :
      `{ ${parameter.destructure.map((property) => Object.hasOwn(property, "default")
        ? `${property.name} = ${literalSource(property.default)}` : property.name).join(", ")} }`;
    return parameter.rest ? `...${name}` :
      Object.hasOwn(parameter, "default") ? `${name} = ${literalSource(parameter.default)}` :
      parameter.optional ? `${name} = undefined` : name;
  }).join(", ");
}

// The layout constants that the generated bindings read, by name.
let bindingConstants = new Set();

function valueSource(value) {
  if (typeof value === "string") return value.replace(/^instance(?=\.|\?\.|$)/, "this");
  if (Object.hasOwn(value, "array")) return `[${value.array.map(valueSource).join(", ")}]`;
  if (Object.hasOwn(value, "index")) return `(${valueSource(value.index[0])})[${valueSource(value.index[1])}]`;
  if (Object.hasOwn(value, "coalesce")) {
    return `(${valueSource(value.coalesce[0])} ?? ${valueSource(value.coalesce[1])})`;
  }
  if (Object.hasOwn(value, "constant")) {
    bindingConstants.add(value.constant);
    return value.constant;
  }
  return literalSource(value.literal);
}

function hookSource(receiver, hook, args) {
  return `${valueSource(receiver)}[${JSON.stringify(hook)}](${args.map(valueSource).join(", ")})`;
}

function capturedCallSource(callee, thisArgument, args) {
  return `callBindingFunction(${[callee, thisArgument, ...args].map(valueSource).join(", ")})`;
}

function stepsSource(steps, parameters, indent) {
  const variables = new Set(parameters.flatMap((parameter) =>
    parameter.destructure?.map((property) => property.name) ?? [parameter.name]));
  const lines = [];
  for (const step of steps) {
    if (step.kind === "convert" || step.kind === "read") {
      const expression = step.kind === "read" ? valueSource(step.value) :
        step.conversion === "hook" ? hookSource(step.receiver, step.hook, step.arguments) :
        step.conversion === "Uint32" ? `(Number(${valueSource(step.arguments[0])}) >>> 0)` :
        step.conversion === "Sequence" ? `[...${valueSource(step.arguments[0])}]` :
        step.conversion === "Truthy" ? `!!(${valueSource(step.arguments[0])})` :
        // WebIDL DOMString: ToString, which throws TypeError for a Symbol.
        step.conversion === "DOMString" ? `\`\${${valueSource(step.arguments[0])}}\`` :
        // An optional DOMString without a default stays undefined.
        step.conversion === "OptionalDOMString"
          ? `(${valueSource(step.arguments[0])} === undefined ? undefined : \`\${${valueSource(step.arguments[0])}}\`)` :
        // DOMString?: undefined and null convert to null.
        step.conversion === "NullableDOMString"
          ? `(${valueSource(step.arguments[0])} == null ? null : \`\${${valueSource(step.arguments[0])}}\`)` :
        // [LegacyNullToEmptyString] DOMString: null converts to "".
        step.conversion === "LegacyNullToEmptyDOMString"
          ? `(${valueSource(step.arguments[0])} === null ? "" : \`\${${valueSource(step.arguments[0])}}\`)` :
        `${step.conversion}(${step.arguments.map(valueSource).join(", ")})`;
      lines.push(`${indent}${variables.has(step.name) ? "" : "let "}${step.name} = ${expression};`);
      variables.add(step.name);
    } else if (step.kind === "write") {
      lines.push(`${indent}${valueSource(step.target)} = ${valueSource(step.value)};`);
    } else if (step.kind === "invoke" || step.kind === "construct") {
      const expression = Object.hasOwn(step, "callee")
        ? capturedCallSource(step.callee, step.thisArgument, step.arguments)
        : hookSource(step.receiver, step.hook, step.arguments);
      lines.push(`${indent}${step.name === undefined ? "" : `${variables.has(step.name) ? "" : "let "}${step.name} = `}${step.kind === "construct" ? "new " : ""}${expression};`);
      if (step.name !== undefined) variables.add(step.name);
    } else if (step.kind === "yield-range") {
      lines.push(`${indent}for (let ${step.index} = 0; ${step.index} < ${step.count}; ${step.index}++) {`,
        `${indent}  yield ${hookSource(step.receiver, step.hook, step.arguments)};`,
        `${indent}}`);
    } else if (["return-if-nullish", "return-if-truthy", "return-if-falsy"].includes(step.kind)) {
      const value = valueSource(step.value);
      const condition = step.kind === "return-if-nullish" ? `(${value} ?? undefined) === undefined` :
        step.kind === "return-if-falsy" ? `!(${value})` : value;
      lines.push(`${indent}if (${condition}) return${Object.hasOwn(step, "result") ? ` ${valueSource(step.result)}` : ""};`);
    } else if (step.kind === "require-arguments") {
      lines.push(`${indent}if (arguments.length < ${step.count}) {`,
        `${indent}  throw new TypeError(${JSON.stringify(`${step.message}: ${step.count} arguments required, but only `)} + arguments.length + " present.");`,
        `${indent}}`);
    } else {
      const condition = `typeof ${valueSource(step.value)} !== ${JSON.stringify(step.type)}` +
        (step.type === "object" ? ` || ${valueSource(step.value)} === null` : "");
      lines.push(`${indent}if (${condition}) {`,
        `${indent}  throw new TypeError(${JSON.stringify(step.message)});`, `${indent}}`);
    }
  }
  return lines;
}

// The interface of an element is an index into elementInterfaces(binding)
// that the core answers (element_interface, nodes.watpart): the binding's
// fallback, then each namespace's fallback and elements, each name once,
// then the interface of an HTMLUnknownElement-named element that is a
// custom element (SDHTMLElement).
export const CUSTOM_ELEMENT_INTERFACE = "SDHTMLElement";
const UNKNOWN_ELEMENT_INTERFACE = "HTMLUnknownElement";
export function elementInterfaces(binding) {
  const names = [binding.fallback.interface];
  const add = (name) => { if (!names.includes(name)) names.push(name); };
  for (const namespace of binding.namespaces) {
    add(namespace.fallback.interface);
    for (const entry of namespace.elements) add(entry.interface);
  }
  add(CUSTOM_ELEMENT_INTERFACE);
  requireDescription(names.includes(UNKNOWN_ELEMENT_INTERFACE), `the element family has no ${UNKNOWN_ELEMENT_INTERFACE}`);
  requireDescription(names.length < 0x10000, "the element family has more than 65535 interfaces");
  return names;
}

// The element interface table of the core (nodes.watpart, element_interface):
// for each namespace, u8 length and the namespace, u16 fallback index, u16
// element count, and for each element u8 length, the local name and u16
// index; then u8 0, the u16 index of the binding's fallback, of
// HTMLUnknownElement and of the custom element interface. Indexes are
// little-endian.
const ELEMENT_INTERFACE_TABLE_ADDRESS = 0x03694800;
const ELEMENT_INTERFACE_TABLE_LIMIT = 0x3800;
function elementInterfaceTableBytes(binding) {
  const names = elementInterfaces(binding);
  const bytes = [];
  const string = (value) => {
    const encoded = new TextEncoder().encode(value);
    requireDescription(encoded.length > 0 && encoded.length < 256, `element family name ${value} has no u8 length`);
    bytes.push(encoded.length, ...encoded);
  };
  const index = (name) => {
    const position = names.indexOf(name);
    bytes.push(position & 0xff, position >> 8);
  };
  for (const namespace of binding.namespaces) {
    string(namespace.uri);
    index(namespace.fallback.interface);
    bytes.push(namespace.elements.length & 0xff, namespace.elements.length >> 8);
    for (const entry of namespace.elements) {
      string(entry.name);
      index(entry.interface);
    }
  }
  bytes.push(0);
  index(binding.fallback.interface);
  index(UNKNOWN_ELEMENT_INTERFACE);
  index(CUSTOM_ELEMENT_INTERFACE);
  requireDescription(bytes.length <= ELEMENT_INTERFACE_TABLE_LIMIT, "the element interface table exceeds its static data region");
  return bytes;
}

function elementFamilySource(binding) {
  return [
    `export const ELEMENT_INTERFACES = Object.freeze(${JSON.stringify(elementInterfaces(binding))});`,
    `export function ${binding.factory}(runtime) {`, "  return {",
    "    // The prototype of element interface `index` (element_interface).",
    "    prototypeAt(index) {",
    "      const name = ELEMENT_INTERFACES[index];",
    "      if (name === undefined) throw new RangeError(`element interface ${index} is outside the ${ELEMENT_INTERFACES.length} interfaces`);",
    "      return runtime[name].prototype;",
    "    },", "  };", "}", "",
  ];
}

// The "reflections" binding: IDL attributes that reflect content
// attributes (HTML "Reflecting content attributes in IDL attributes").
// Each accessor calls the core, which reads the reflection table that the
// generator writes into it (reflection.watpart describes the table).
const REFLECTION_TABLE_ADDRESS = 0x036d0000;
// The table ends before 0x036d3a40, where the frame surface's strings
// begin (frame-transitions.watpart and the other frame-*.watpart files).
const REFLECTION_TABLE_LIMIT = 0x3a40;
const REFLECTION_FIELDS = Object.freeze({
  DOMString: ["url", "emptyIsDocumentURL", "legacyNullToEmptyString", "nullable"],
  USVString: ["url", "emptyIsDocumentURL"],
  boolean: [],
  enumerated: ["keywords", "missing", "invalid", "nullable", "emptyIsMissing", "formOwner"],
  "unsigned long": ["default", "positive", "fallback", "range"],
  long: ["default", "nonNegative"],
  state: ["true", "false", "invalid", "default", "result"],
});
const REFLECTION_STATE_INVALID = Object.freeze({ default: 0, true: 1, false: 2 });
const REFLECTION_STATE_DEFAULT = Object.freeze({ parent: 0, draggable: 1 });

function reflectionKeyword(value, label) {
  requireDescription(typeof value === "string" && value.length < 256 && /^[\x20-\x7e]*$/.test(value) &&
    value === value.toLowerCase(), `${label} must be lowercase printable ASCII`);
}

function reflectionInteger(value, label) {
  requireDescription(Number.isInteger(value) && value >= -2147483648 && value <= 2147483647, `${label} must be a long`);
}

// The table kind of a reflection (assertReflections admits only these types).
function reflectionKind(attribute) {
  switch (attribute.type) {
    case "enumerated": return attribute.nullable ? 2 : 1;
    case "unsigned long": return attribute.range ? 8 : attribute.positive ? attribute.fallback ? 4 : 5 : 3;
    case "long": return attribute.nonNegative ? 7 : 6;
    case "state": return 9;
    case "DOMString":
    case "USVString":
      if (attribute.nullable) return 14;
      return attribute.url ? attribute.emptyIsDocumentURL ? 13 : 12 : 10;
    case "boolean": return 11;
  }
}

function reflectionContentAttribute(attribute) {
  return attribute.attribute ?? attribute.name.toLowerCase();
}

function assertReflections(binding) {
  fields(binding, ["kind", "factory", "interfaces"], "reflections binding");
  requireDescription(Array.isArray(binding.interfaces) && binding.interfaces.length > 0, "reflections need interfaces");
  const seen = new Set();
  for (const entry of binding.interfaces) {
    fields(entry, ["interface", "attributes"], "reflection interface");
    identifier(entry.interface, "reflection interface name");
    requireDescription(!seen.has(entry.interface), `duplicate reflection interface ${entry.interface}`);
    seen.add(entry.interface);
    requireDescription(Array.isArray(entry.attributes) && entry.attributes.length > 0, `${entry.interface} needs attributes`);
    const names = new Set();
    for (const attribute of entry.attributes) {
      const label = `${entry.interface}.${attribute?.name}`;
      const optional = REFLECTION_FIELDS[attribute?.type];
      requireDescription(optional !== undefined, `${label} has an unsupported reflection type`);
      optionalFields(attribute, ["name", "type"], ["attribute", ...optional], label);
      requireDescription(/^[A-Za-z][A-Za-z0-9]*$/.test(attribute.name), `${label} name must be an IDL attribute name`);
      requireDescription(!names.has(attribute.name), `duplicate reflection ${label}`);
      names.add(attribute.name);
      reflectionKeyword(reflectionContentAttribute(attribute), `${label} content attribute`);
      for (const flag of ["url", "emptyIsDocumentURL", "legacyNullToEmptyString", "nullable", "emptyIsMissing", "formOwner", "positive", "fallback", "nonNegative"]) {
        requireDescription(!Object.hasOwn(attribute, flag) || attribute[flag] === true, `${label} ${flag} must be true when present`);
      }
      requireDescription(attribute.fallback !== true || attribute.positive === true, `${label} fallback needs positive`);
      requireDescription(attribute.emptyIsDocumentURL !== true || attribute.url === true, `${label} emptyIsDocumentURL needs url`);
      requireDescription(attribute.type !== "DOMString" || attribute.nullable !== true ||
        (attribute.url !== true && attribute.legacyNullToEmptyString !== true), `${label} nullable is a plain string`);
      if (attribute.type === "enumerated") {
        requireDescription(Array.isArray(attribute.keywords) && attribute.keywords.length > 0 && attribute.keywords.length < 256,
          `${label} needs keywords`);
        for (const keyword of attribute.keywords) {
          const pair = Array.isArray(keyword) ? keyword : [keyword, keyword];
          requireDescription(pair.length === 2, `${label} keyword pairs are [value, result]`);
          pair.forEach((value) => reflectionKeyword(value, `${label} keyword`));
        }
        requireDescription(attribute.nullable === true ? !Object.hasOwn(attribute, "missing") : Object.hasOwn(attribute, "missing"),
          `${label} has a missing-value default exactly when it is not nullable`);
        if (Object.hasOwn(attribute, "missing")) reflectionKeyword(attribute.missing, `${label} missing-value default`);
        reflectionKeyword(attribute.invalid, `${label} invalid-value default`);
      } else if (attribute.type === "unsigned long" || attribute.type === "long") {
        reflectionInteger(attribute.default ?? 0, `${label} default`);
        requireDescription(attribute.nonNegative !== true || Object.hasOwn(attribute, "default"), `${label} needs a default`);
        if (Object.hasOwn(attribute, "range")) {
          requireDescription(Array.isArray(attribute.range) && attribute.range.length === 2 && attribute.positive !== true,
            `${label} range is [minimum, maximum]`);
          attribute.range.forEach((value) => reflectionInteger(value, `${label} range`));
        }
      } else if (attribute.type === "state") {
        for (const state of ["true", "false"]) {
          requireDescription(Array.isArray(attribute[state]) && attribute[state].length > 0, `${label} needs ${state} values`);
          attribute[state].forEach((value) => reflectionKeyword(value, `${label} ${state} value`));
        }
        requireDescription(Object.hasOwn(REFLECTION_STATE_INVALID, attribute.invalid), `${label} invalid is default, true or false`);
        requireDescription(Object.hasOwn(REFLECTION_STATE_DEFAULT, attribute.default), `${label} default is parent or draggable`);
        requireDescription(attribute.result === "boolean" || attribute.result === "DOMString", `${label} result is boolean or DOMString`);
      }
    }
  }
}

// The reflection table bytes (reflection.watpart) for the table kinds, in
// binding order; an entry's id is its position.
function reflectionTableBytes(binding) {
  const bytes = [];
  const string = (value) => bytes.push(value.length, ...Array.from(value, (character) => character.charCodeAt(0)));
  const integer = (value) => bytes.push(value & 0xff, (value >> 8) & 0xff, (value >> 16) & 0xff, (value >>> 24) & 0xff);
  for (const entry of binding.interfaces) {
    for (const attribute of entry.attributes) {
      const kind = reflectionKind(attribute);
      bytes.push(kind);
      string(reflectionContentAttribute(attribute));
      if (kind <= 2) {
        bytes.push((attribute.emptyIsMissing ? 1 : 0) | (attribute.formOwner ? 2 : 0), attribute.keywords.length);
        for (const keyword of attribute.keywords) (Array.isArray(keyword) ? keyword : [keyword, keyword]).forEach(string);
        string(attribute.missing ?? "");
        string(attribute.invalid);
      } else if (kind === 8) {
        attribute.range.forEach(integer);
        integer(attribute.default ?? 0);
      } else if (kind === 9) {
        for (const state of ["true", "false"]) {
          bytes.push(attribute[state].length);
          attribute[state].forEach(string);
        }
        bytes.push(REFLECTION_STATE_INVALID[attribute.invalid], REFLECTION_STATE_DEFAULT[attribute.default]);
      } else if (kind < 10) {
        integer(attribute.default ?? 0);
      }
    }
  }
  bytes.push(0);
  requireDescription(bytes.length <= REFLECTION_TABLE_LIMIT, "the reflection table exceeds its static data region");
  return bytes;
}

// The accessor source of one reflection; `id` is its table id.
function reflectionAccessorSource(attribute, id) {
  const name = attribute.name;
  const content = JSON.stringify(reflectionContentAttribute(attribute));
  const core = "this._domCore";
  let get;
  let set;
  switch (attribute.type) {
    case "DOMString":
    case "USVString":
      if (attribute.nullable) {
        get = `return ${core}.getAttribute(this._coreHandle, ${content});`;
        set = `this._reflectSet(${id}, 0, value === null ? null : \`\${value}\`);`;
        break;
      }
      get = `return ${core}.string(${JSON.stringify(attribute.url ? "element_reflect_url" : "element_reflect_string")}, this._coreHandle, ${id});`;
      set = `this.setAttribute(${content}, ${attribute.legacyNullToEmptyString ? 'value === null ? "" : ' : ""}\`\${value}\`${
        attribute.type === "USVString" ? ".toWellFormed()" : ""});`;
      break;
    case "boolean":
      get = `return ${core}.status("element_reflect_boolean", this._coreHandle, ${id}) === 1;`;
      set = `this._reflectSet(${id}, value ? 1 : 0);`;
      break;
    case "enumerated":
      get = `return ${core}.string("element_reflect_keyword", this._coreHandle, ${id});`;
      set = attribute.nullable
        ? `this._reflectSet(${id}, 0, value === null ? null : \`\${value}\`);`
        : `this.setAttribute(${content}, \`\${value}\`);`;
      break;
    case "unsigned long":
    case "long":
      get = `return ${core}.status("element_reflect_number", this._coreHandle, ${id});`;
      set = `this._reflectSet(${id}, +value);`;
      break;
    case "state":
      get = attribute.result === "boolean"
        ? `return ${core}.status("element_reflect_state", this._coreHandle, ${id}) === 1;`
        : `return ${core}.status("element_reflect_state", this._coreHandle, ${id}) === 1 ? "true" : "false";`;
      set = attribute.result === "boolean"
        ? `this._reflectSet(${id}, value ? 1 : 0);`
        : `this.setAttribute(${content}, \`\${value}\`);`;
      break;
  }
  return [`    get ${name}() { ${get} },`, `    set ${name}(value) { ${set} },`];
}

// The members of the reflections binding as prototype members, by
// interface, with the `native` description of each accessor that is one
// core operation, as reflectionAccessorSource's accessors call it: the
// getter of every type but a state that answers a string, and the setter
// of every type but a state that answers a string (element_reflect_set
// does the setters that do more than set the value they get).
export function reflectionMembers(binding) {
  const members = new Map();
  let id = 0;
  for (const entry of binding.interfaces) {
    const list = members.get(entry.interface) ?? [];
    for (const attribute of entry.attributes) {
      const reflection = { literal: id, as: "i32" };
      const content = { literal: reflectionContentAttribute(attribute), as: "string" };
      const setNative = (as) => ({
        operation: "attribute_set",
        arguments: ["receiver", { literal: null, as: "nullable-string" }, content, { parameter: "value", as }],
        result: "void",
      });
      const reflectSet = (number, value) => ({
        operation: "element_reflect_set",
        arguments: ["receiver", reflection, number, value],
        result: "void",
      });
      const noValue = { literal: null, as: "nullable-string" };
      let get;
      let set;
      switch (attribute.type) {
        case "DOMString":
        case "USVString":
          if (attribute.nullable) {
            get = { operation: "attribute_get", arguments: ["receiver", content], result: "string-or-null" };
            set = reflectSet({ literal: 0, as: "f64" }, { parameter: "value", as: "nullable-string" });
            break;
          }
          get = { operation: attribute.url ? "element_reflect_url" : "element_reflect_string",
            arguments: ["receiver", reflection], result: "string" };
          set = setNative(attribute.legacyNullToEmptyString ? "null-empty-string" : "string");
          break;
        case "boolean":
          get = { operation: "element_reflect_boolean", arguments: ["receiver", reflection], result: "boolean" };
          set = reflectSet({ parameter: "value", as: "boolean" }, noValue);
          break;
        case "enumerated":
          get = { operation: "element_reflect_keyword", arguments: ["receiver", reflection], result: "string" };
          set = attribute.nullable
            ? reflectSet({ literal: 0, as: "f64" }, { parameter: "value", as: "nullable-string" })
            : setNative("string");
          break;
        case "unsigned long":
        case "long":
          get = { operation: "element_reflect_number", arguments: ["receiver", reflection], result: "number" };
          set = reflectSet({ parameter: "value", as: "f64" }, noValue);
          break;
        case "state":
          if (attribute.result === "boolean") {
            get = { operation: "element_reflect_state", arguments: ["receiver", reflection], result: "boolean" };
            set = reflectSet({ parameter: "value", as: "boolean" }, noValue);
          } else {
            // A DOMString state (writingSuggestions): its state's word; the
            // setter writes the value's string.
            get = { operation: "element_reflect_state_keyword", arguments: ["receiver", reflection], result: "string" };
            set = setNative("string");
          }
          break;
      }
      list.push({ name: attribute.name, kind: "get", parameters: [], native: get });
      list.push({ name: attribute.name, kind: "set", parameters: [{ name: "value" }], native: set });
      id++;
    }
    members.set(entry.interface, list);
  }
  return members;
}

function reflectionsSource(binding) {
  const lines = [
    `export function ${binding.factory}(interfaces) {`,
    "  const define = (name, accessors) => {",
    "    const prototype = interfaces[name].prototype;",
    "    for (const [key, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(accessors))) {",
    "      if (Object.hasOwn(prototype, key)) throw new Error(`${name}.${key} is already defined`);",
    "      Object.defineProperty(prototype, key, { ...descriptor, enumerable: true, configurable: true });",
    "    }",
    "    recordInstalledBinding(prototype, name);",
    "  };",
  ];
  let id = 0;
  for (const entry of binding.interfaces) {
    lines.push(`  define(${JSON.stringify(entry.interface)}, {`);
    for (const attribute of entry.attributes) {
      lines.push(...reflectionAccessorSource(attribute, id));
      id++;
    }
    lines.push("  });");
  }
  lines.push("}", "");
  return lines;
}

function generateBindingsWrapper(bindings) {
  bindingConstants = new Set();
  const lines = [
    "// Generated by core/tools/generate-dom-interfaces.js from core/dom/dom-interfaces.json. Do not edit.",
    "// Capture callees before conversions without reading authored function.call or allocating argument arrays.",
    "const callBindingFunction = Function.prototype.call.bind(Function.prototype.call);",
    "// The interfaces whose prototype or reflections binding each prototype",
    "// took, in install order: a later one's members replace an earlier one's.",
    "// tools/write-dom-module-interface.js reads each node's interfaces from them.",
    "const installedBindingsByPrototype = new WeakMap();",
    "export function recordInstalledBinding(prototype, name) {",
    "  const names = installedBindingsByPrototype.get(prototype) ?? [];",
    "  names.push(name);",
    "  installedBindingsByPrototype.set(prototype, names);",
    "}",
    "export function installedBindings(prototype) {",
    "  return installedBindingsByPrototype.get(prototype) ?? [];",
    "}",
  ];
  for (const binding of bindings) {
    if (binding.kind === "parser" || binding.kind === "catalog") continue;
    if (binding.kind === "element-family") {
      lines.push(...elementFamilySource(binding));
      continue;
    }
    if (binding.kind === "reflections") {
      lines.push(...reflectionsSource(binding));
      continue;
    }
    const isClass = binding.kind === "class";
    const isPrototype = binding.kind === "prototype";
    const isCollection = binding.kind === "collection";
    lines.push(`export function ${binding.factory}(runtime${isPrototype ? ", prototype" : ""}) {`);
    if (isClass) {
      lines.push(
        `  const binding = class ${binding.interface} extends runtime[${JSON.stringify(binding.base)}] {`,
        `    constructor(${parametersSource(binding.constructor.parameters)}) {`,
        ...stepsSource(binding.constructor.steps, binding.constructor.parameters, "      "),
        `      super(${binding.constructor.arguments.map(valueSource).join(", ")});`, "    }",
      );
    } else {
      lines.push("  const binding = {");
    }
    for (const member of binding.members) {
      const prefix = member.kind === "method" ? member.generator ? "*" : "" : `${member.kind} `;
      const expression = Object.hasOwn(member, "result") ? valueSource(member.result) :
        Object.hasOwn(member, "callee")
          ? capturedCallSource(member.callee, member.thisArgument, member.arguments)
          : hookSource(member.receiver, member.hook, member.arguments);
      const call = member.generator && !member.steps.some((step) => step.kind === "yield-range")
        ? `yield* ${expression}` : expression;
      lines.push(`    ${prefix}${member.name === "@@iterator" ? "[Symbol.iterator]" : member.name}(${parametersSource(member.parameters)}) {`,
        ...stepsSource(member.steps, member.parameters, "      "),
        `      ${member.return === "promise" ? `return Promise.resolve(${call});` :
          member.return === "value" ? `return ${call};` : `${call};`}`,
        isClass ? "    }" : "    },");
    }
    lines.push("  };");
    if (isClass) lines.push(`  recordInstalledBinding(binding.prototype, ${JSON.stringify(binding.interface)});`);
    // WebIDL constants are read-only properties of both the interface object
    // and its prototype.
    for (const [name, value] of Object.entries(binding.staticConstants ?? {})) {
      for (const holder of isPrototype ? ["prototype.constructor", "prototype"] : ["binding", "binding.prototype"]) {
        lines.push(`  Object.defineProperty(${holder}, ${JSON.stringify(name)}, { value: ${literalSource(value)}, writable: false, enumerable: true, configurable: false });`);
      }
    }
    const target = isClass ? "binding.prototype" : "binding";
    const names = new Set(binding.members.map((member) => member.name));
    for (const name of names) {
      const members = binding.members.filter((member) => member.name === name);
      const flags = Object.assign(isPrototype ? { enumerable: false } : {},
        ...members.map((member) => member.descriptor ?? {}));
      if (Object.keys(flags).length) {
        lines.push(`  Object.defineProperty(${target}, ${name === "@@iterator" ? "Symbol.iterator" : JSON.stringify(name)}, ${literalSource(flags)});`);
      }
    }
    for (const alias of binding.aliases ?? []) {
      lines.push(`  Object.defineProperty(${target}, ${alias.name === "@@iterator" ? "Symbol.iterator" : JSON.stringify(alias.name)}, { value: ${target}[${JSON.stringify(alias.target)}], writable: true, configurable: true });`);
    }
    if (isPrototype) {
      lines.push("  const descriptors = Object.getOwnPropertyDescriptors(binding);");
      for (const name of names) {
        const kinds = new Set(binding.members.filter((member) => member.name === name).map((member) => member.kind));
        if (kinds.has("method")) continue;
        const key = name === "@@iterator" ? "Symbol.iterator" : JSON.stringify(name);
        // An installer owns the explicitly inventoried accessor halves only.
        // Defining an absent half as undefined would erase another installer's
        // setter/getter when independently owned feature surfaces compose.
        if (!kinds.has("get")) lines.push(`  delete descriptors[${key}].get;`);
        if (!kinds.has("set")) lines.push(`  delete descriptors[${key}].set;`);
      }
      lines.push("  Object.defineProperties(prototype, descriptors);", `  recordInstalledBinding(prototype, ${JSON.stringify(binding.interface)});`,
        "  return prototype;");
    } else if (isCollection) {
      lines.push(
        "  return new Proxy(binding, {",
        "    get(target, property, receiver) {",
        '      if (property === "length") return runtime.count();',
        '      if (typeof property === "string" && /^(0|[1-9][0-9]*)$/.test(property)) return runtime.at(Number(property));',
        "      return Reflect.get(target, property, receiver);",
        "    },",
        "    ownKeys(target) {",
        "      return Array.from({ length: runtime.count() }, (_, index) => String(index)).concat(Reflect.ownKeys(target));",
        "    },",
        "    getOwnPropertyDescriptor(target, property) {",
        '      if (typeof property === "string" && /^(0|[1-9][0-9]*)$/.test(property) && Number(property) < runtime.count()) {',
        "        return { configurable: true, enumerable: true, value: runtime.at(Number(property)) };",
        "      }",
        "      return Reflect.getOwnPropertyDescriptor(target, property);",
        "    },",
        "  });",
      );
    } else {
      lines.push("  return binding;");
    }
    lines.push("}", "");
  }
  if (lines.length === 1) lines.push("");
  if (bindingConstants.size > 0) {
    lines.splice(
      1,
      0,
      'import { layoutConstant } from "../wasm/layout-table.js";',
      "// The codes that the bindings pass to WAT, by the names of their WAT globals.",
      ...[...bindingConstants].sort().map((name) => `const ${name} = layoutConstant(${JSON.stringify(name)});`),
    );
  }
  return lines.join("\n");
}

function generateCoreTransportSources(transport) {
  const records = new Map(transport.records.map((record) => [record.name, record]));
  const rowSize = records.get("EngineFrameResolution").size;
  const maximumEntries = Math.floor(transport.maximumBytes / rowSize);
  const ownedFlags = transport.ownedDomains.reduce(
    (value, name) => value | transport.flags[name],
    0,
  );
  const wat = [
    `  (global $coreTransportOwnedFlags i32 (i32.const ${ownedFlags}))`,
  ];
  const diagnostic = (name, functionName, parameters, details) => {
    const { address, message } = transport.diagnostics[name];
    const encoded = Array.from(
      new TextEncoder().encode(message),
      (byte) => `\\${byte.toString(16).padStart(2, "0")}`,
    ).join("");
    wat.push(
      `  (data (i32.const ${address}) "${encoded}")`,
      `  (func $${functionName}${parameters}`,
      `    (call $setError (i32.const 14) (i32.const ${address})`,
      `      (i32.const ${new TextEncoder().encode(message).byteLength}) ${details}))`,
    );
  };
  diagnostic(
    "allocation",
    "coreTransportAllocationError",
    " (param $bytes i32)",
    "(local.get $bytes) (i32.shl (memory.size) (i32.const 16))",
  );
  diagnostic(
    "provenance",
    "sceneCaptureProvenanceError",
    "",
    "(i32.const 0) (i32.const 0)",
  );
  wat.push(
    `  (global $coreTransportMaximumEntries i32 (i32.const ${maximumEntries}))`,
    `  (global $coreTransportMaximumBytes i32 (i32.const ${transport.maximumBytes}))`,
    `  (global $coreTransportPoolCount i32 (i32.const ${transport.pools.length}))`,
    ...transport.pools.map((pool) => `  (global $CORE_POOL_KIND_${pool.name} i32 (i32.const ${pool.kind})) (; host ;)`),
  );
  const poolFunction = (name, value) => {
    wat.push(`  (func $${name} (param $pool i32) (result i32)`);
    for (const pool of transport.pools) {
      wat.push(
        `    (if (i32.eq (local.get $pool) (i32.const ${pool.legacy})) ` +
          `(then (return ${value(pool)})))`,
      );
    }
    wat.push("    (i32.const 0))");
  };
  poolFunction("corePoolKind", (pool) => `(global.get $CORE_POOL_KIND_${pool.name})`);
  wat.push("  (func $corePoolLegacy (param $pool i32) (result i32)");
  for (const pool of transport.pools) {
    wat.push(
      `    (if (i32.eq (local.get $pool) (global.get $CORE_POOL_KIND_${pool.name})) ` +
        `(then (return (i32.const ${pool.legacy}))))`,
    );
  }
  wat.push("    (i32.const 0))");
  poolFunction("corePoolFormat", (pool) => `(i32.const ${pool.format})`);
  poolFunction("corePoolBase", (pool) => `(global.get $${pool.base})`);
  poolFunction("corePoolCapacity", (pool) => `(global.get $${pool.capacity})`);
  poolFunction("corePoolStride", (pool) => `(global.get $${pool.stride})`);
  poolFunction(
    "corePoolCursorOffset",
    (pool) => `(global.get $EngineFrameInput_${pool.cursor})`,
  );
  poolFunction(
    "corePoolRegionOffset",
    (pool) => `(global.get $EngineFrameOutput_${pool.region})`,
  );
  const js = [
    `export const coreTransportPoolKinds = Object.freeze({ ${
      transport.pools.map((pool) => `${pool.name}: layoutConstant("CORE_POOL_KIND_${pool.name}")`).join(", ")
    } });`,
  ];
  return { wat, js };
}

export function generateDomInterfaces(description) {
  assertDomInterfaces(description);
  const binding = description.bindings.find((entry) => entry.kind === "parser");
  const quote = JSON.stringify;
  const lines = [
    "// Generated by core/tools/generate-dom-interfaces.js from core/dom/dom-interfaces.json. Do not edit.",
    `export function ${binding.factory}({ createDocument, ${
      binding.routes.map((route) => route.helper).join(", ")
    } }) {`,
    `  return class ${binding.interface} {`,
    `    ${binding.method}(${
      binding.arguments.map((argument) => argument.name).join(", ")
    }) {`,
    `      const normalizedType = ${
      binding.arguments[1].conversion
    }(mimeType);`,
  ];
  for (const route of binding.routes) {
    lines.push(
      `      if (${
        route.mimeTypes.map((mimeType) =>
          `normalizedType === ${quote(mimeType)}`
        ).join(" || ")
      }) {`,
    );
    if (route.contentType === "assign-result") {
      lines.push(
        `        const document = ${route.helper}(source, createDocument);`,
        "        document.contentType = normalizedType;",
        "        return document;",
      );
    } else {
      lines.push(
        `        return ${route.helper}(source, normalizedType, createDocument);`,
      );
    }
    lines.push("      }");
  }
  lines.push(
    `      throw new ${binding.invalidMime.exception}(${
      quote(binding.invalidMime.prefix)
    } + \`\${mimeType}\` + ${quote(binding.invalidMime.suffix)});`,
    "    }",
    "  };",
    "}",
    "",
  );
  const records = [
    ...description.abi.operations.flatMap((operation) =>
      operation.resultRecord ? [operation.resultRecord] : []
    ),
    ...description.abi.coreTransport.records,
    description.abi.authoringBatch.header,
  ];
  const recordGlobals = [];
  // The readers take each size and offset from the layout section of the
  // renderer core by the name of its WAT global.
  let recordReaders = "// Generated from dom-interfaces.json; do not edit.\n" +
    'import { layoutConstant } from "../wasm/layout-table.js";\n';
  for (const record of records) {
    recordGlobals.push(`  (global $${record.name}_SIZE i32 (i32.const ${record.size})) (; host ;)`);
    recordReaders += `export const ${record.name}Size = layoutConstant("${record.name}_SIZE");\n`;
    for (const [name, , offset] of recordFieldEntries(record)) {
      recordGlobals.push(`  (global $${record.name}_${name} i32 (i32.const ${offset})) (; host ;)`);
      recordReaders += `const ${record.name}_${name} = layoutConstant("${record.name}_${name}");\n`;
    }
    recordReaders += `export function read${record.name}(view, pointer) { return {\n`;
    for (const [name, type] of recordFieldEntries(record)) {
      const typeDescription = RECORD_TYPES[type];
      recordReaders +=
        `  ${name}: view.${typeDescription.read}(pointer + ${record.name}_${name}, true),\n`;
    }
    recordReaders += "}; }\n";
    recordReaders += `export function write${record.name}(view, pointer, value) {\n`;
    for (const [name, type] of recordFieldEntries(record)) {
      const typeDescription = RECORD_TYPES[type];
      recordReaders +=
        `  view.${typeDescription.write}(pointer + ${record.name}_${name}, value.${name} ?? ${typeDescription.zero}, true);\n`;
    }
    recordReaders += "}\n";
    recordReaders += `export const ${record.name}Fields = Object.freeze({ ${
      recordFieldEntries(record).map(([name]) => `${name}: ${record.name}_${name}`).join(", ")
    } });\n`;
  }
  const coreTransport = generateCoreTransportSources(description.abi.coreTransport);
  const authoringBatch = generateAuthoringBatchSources(description.abi.authoringBatch);
  recordReaders += `${coreTransport.js.join("\n")}\n`;
  recordReaders += `${authoringBatch.js}\n`;
  const component = [
    "  ;; Generated by core/tools/generate-dom-interfaces.js from core/dom/dom-interfaces.json. Do not edit.",
    ...recordGlobals,
    ...coreTransport.wat,
    ...authoringBatch.wat,
    "  ;; The element interface table (nodes.watpart, element_interface).",
    `  (global $elementInterfaceTable i32 (i32.const ${ELEMENT_INTERFACE_TABLE_ADDRESS}))`,
    `  (data (i32.const ${ELEMENT_INTERFACE_TABLE_ADDRESS}) "${
      elementInterfaceTableBytes(description.bindings.find((entry) => entry.kind === "element-family"))
        .map((byte) => `\\${byte.toString(16).padStart(2, "0")}`).join("")
    }")`,
    "  ;; The reflection table (reflection.watpart).",
    `  (global $reflectionTable i32 (i32.const ${REFLECTION_TABLE_ADDRESS}))`,
    `  (data (i32.const ${REFLECTION_TABLE_ADDRESS}) "${
      reflectionTableBytes(description.bindings.find((entry) => entry.kind === "reflections"))
        .map((byte) => `\\${byte.toString(16).padStart(2, "0")}`).join("")
    }")`,
    "",
  ].join("\n");
  return {
    wrapper: lines.join("\n"),
    bindingsWrapper: generateBindingsWrapper(description.bindings),
    component,
    recordReaders,
    classificationTable: generateClassificationTable(description),
  };
}

export async function updateGeneratedFile(url, content, check = false) {
  let current;
  try {
    current = await Deno.readTextFile(url);
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
  }
  if (current === content) return;
  if (check) throw new Error(`Stale generated file: ${url.pathname}`);
  await Deno.writeTextFile(url, content);
}

// The scalar export of each authoring opcode and the batch executor
// (authoring-batch.watpart) must both call the opcode's shared helper, so
// the scalar and batch routes run one mutation algorithm. `watSources` maps
// each core/dom WAT source name to its text.
export function assertBatchHelpers(batch, watSources) {
  const executor = watSources.get("authoring-batch.watpart");
  requireDescription(executor !== undefined, "the batch executor authoring-batch.watpart is missing");
  const exported = new Map();
  const defined = new Set();
  for (const text of watSources.values()) {
    for (const body of text.split(/\n(?= {2}\(func )/)) {
      const head = body.match(/^\s*\(func(?:\s+(\$[A-Za-z0-9_]+))?(?:\s+\(export "([^"]+)"\))?/);
      if (head?.[1]) defined.add(head[1]);
      if (head?.[2]) exported.set(head[2], body);
    }
  }
  for (const opcode of batch.opcodes) {
    if (opcode.helper === null) continue;
    requireDescription(defined.has(opcode.helper), `${opcode.name} helper ${opcode.helper} is not a WAT function`);
    const body = exported.get(opcode.scalar);
    requireDescription(body !== undefined, `${opcode.name} scalar export ${opcode.scalar} has no WAT function`);
    for (const [label, text] of [[opcode.scalar, body], ["the batch executor", executor]]) {
      requireDescription(
        new RegExp(`\\(call \\${opcode.helper}[\\s)]`).test(text),
        `${label} does not call ${opcode.helper}, the shared helper of ${opcode.name}`,
      );
    }
  }
}

async function readWatSources() {
  const directory = new URL("../dom/", import.meta.url);
  const sources = new Map();
  for await (const entry of Deno.readDir(directory)) {
    if (entry.isFile && entry.name.endsWith(".watpart")) {
      sources.set(entry.name, await Deno.readTextFile(new URL(entry.name, directory)));
    }
  }
  return sources;
}

// The checked description, its source text and the generated sources.
export async function readDomInterfaces() {
  const source = await Deno.readTextFile(SOURCE_URL);
  const description = JSON.parse(source);
  const generated = generateDomInterfaces(description);
  assertBatchHelpers(description.abi.authoringBatch, await readWatSources());
  return { description, source, generated };
}

export async function writeDomInterfaces({ check = false } = {}) {
  const interfaces = await readDomInterfaces();
  await updateGeneratedFile(COMPONENT_URL, interfaces.generated.component, check);
  return interfaces;
}
