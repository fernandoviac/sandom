// A browser-compatible ECMAScript module session for hosts whose modules do
// not live in the runtime's own module loader: supplied resources, browser
// documents, and network documents.
//
// The session resolves each specifier with the document import maps and the
// URL Standard, requests each module through the host resource session,
// parses static and dynamic imports, and links the graph through object
// URLs. Each module evaluates once in one session; a new session evaluates a
// new instance. `import.meta.url` is the final locator of the module, and a
// dynamic import returns to the same session. A graph that a request names
// a script realm for evaluates in that realm instead, each module as a
// script function.
import { SandomHostError } from "./contract.js";
import { loadModuleLexer } from "./module-imports.js";
import { moduleScriptFunction } from "./module-script-function.js";

// The lexer's parse and the script plan of a module text, by its text: a
// process that records case after case loads the same modules in each case's
// realm, and lexed each text two or three times per case. Up to
// LEXED_TEXT_LIMIT texts; a full cache starts again.
const LEXED_TEXT_LIMIT = 4096;
const lexedByText = new Map();
function lexedModule(lexer, text, finalURL) {
  let lexed = lexedByText.get(text);
  if (lexed === undefined) {
    // A parse failure throws and is not kept.
    const [imports, exports] = lexer.parse(text, finalURL);
    if (lexedByText.size === LEXED_TEXT_LIMIT) lexedByText.clear();
    lexed = { imports, exports, plan: null };
    lexedByText.set(text, lexed);
  }
  return lexed;
}

const JAVASCRIPT_MEDIA_TYPES = new Set([
  "text/javascript",
  "application/javascript",
  "application/x-javascript",
  "text/ecmascript",
  "application/ecmascript",
  "module",
]);
const JSON_MEDIA_TYPES = new Set(["application/json", "text/json"]);

let nextSessionIdentifier = 1;

function resolutionFailure(message, cause, details = {}) {
  return new SandomHostError("module-resolution-failure", message, {
    cause,
    details,
  });
}

// Parses one import map text as the HTML Standard defines it for the
// fields Sandom hosts support: `imports` and `scopes`.
function parseImportMap(text, baseURL) {
  let value;
  try {
    value = JSON.parse(text);
  } catch (cause) {
    throw resolutionFailure(`Import map of ${baseURL} is not valid JSON: ${cause.message}`, cause);
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw resolutionFailure(`Import map of ${baseURL} must be a JSON object`);
  }
  const normalizeSpecifierMap = (map, label) => {
    if (map === undefined) return [];
    if (map === null || typeof map !== "object" || Array.isArray(map)) {
      throw resolutionFailure(`Import map ${label} of ${baseURL} must be an object`);
    }
    const entries = [];
    for (const [key, address] of Object.entries(map)) {
      if (typeof address !== "string") continue;
      const normalizedKey = urlLikeSpecifier(key, baseURL) ?? key;
      let addressURL;
      try {
        addressURL = new URL(address, baseURL).href;
      } catch {
        continue;
      }
      if (normalizedKey.endsWith("/") && !addressURL.endsWith("/")) continue;
      entries.push([normalizedKey, addressURL]);
    }
    // The longest key wins, as the HTML Standard sorts specifier maps.
    return entries.sort((left, right) => right[0].length - left[0].length);
  };
  const scopes = [];
  if (value.scopes !== undefined) {
    if (value.scopes === null || typeof value.scopes !== "object" || Array.isArray(value.scopes)) {
      throw resolutionFailure(`Import map scopes of ${baseURL} must be an object`);
    }
    for (const [scope, map] of Object.entries(value.scopes)) {
      let scopeURL;
      try {
        scopeURL = new URL(scope, baseURL).href;
      } catch {
        continue;
      }
      scopes.push([scopeURL, normalizeSpecifierMap(map, `scope ${scope}`)]);
    }
    scopes.sort((left, right) => right[0].length - left[0].length);
  }
  return { imports: normalizeSpecifierMap(value.imports, "imports"), scopes };
}

function urlLikeSpecifier(specifier, baseURL) {
  if (
    specifier.startsWith("/") || specifier.startsWith("./") ||
    specifier.startsWith("../")
  ) {
    try {
      return new URL(specifier, baseURL).href;
    } catch {
      return null;
    }
  }
  try {
    return new URL(specifier).href;
  } catch {
    return null;
  }
}

function applySpecifierMap(entries, normalizedSpecifier) {
  for (const [key, address] of entries) {
    if (key === normalizedSpecifier) return address;
    if (key.endsWith("/") && normalizedSpecifier.startsWith(key)) {
      return new URL(normalizedSpecifier.slice(key.length), address).href;
    }
  }
  return null;
}

function moduleSourceText(bytes) {
  return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
}

function javascriptStringLiteral(value) {
  return JSON.stringify(value);
}

const PARSE_ONLY_PREFIX = "throw 0;";

// Deno reports a module that does not compile as a TypeError whose message
// is "SyntaxError: <description>", the source line with a marker, and
// "    at <url>:<line>:<column>". A
// browser throws a SyntaxError at the module's final locator; this returns
// that SyntaxError, its stack in the engine's compile-error form (locator
// and line, the source line, a caret under the column), or null for any
// other failure. `sourceOf(url)` names the module an object URL holds, as
// { finalURL, code }, or null; `firstLineShift` is what precedes that code
// on its first line.
function engineSyntaxError(cause, sourceOf, firstLineShift = 0) {
  if (!(cause instanceof Error)) return null;
  const prefix = "SyntaxError: ";
  const message = String(cause.message);
  if (!message.startsWith(prefix)) return null;
  const located = /^\s+at (\S+):(\d+):(\d+)$/m.exec(message);
  const source = located === null ? null : sourceOf(located[1]);
  if (source === null) return null;
  const line = Number(located[2]);
  const column = Number(located[3]) - (line === 1 ? firstLineShift : 0);
  const description = message.slice(prefix.length).split("\n")[0];
  const error = new SyntaxError(description);
  const sourceLine = source.code.split(/\r\n?|\n/)[line - 1] ?? "";
  Object.defineProperty(error, "stack", {
    value: `${source.finalURL}:${line}\n${sourceLine}\n${" ".repeat(Math.max(0, column - 1))}^\n\nSyntaxError: ${description}`,
    writable: true,
    configurable: true,
  });
  return error;
}

// The failure of module `text`, which does not compile, as its evaluation
// would fail: with a SyntaxError. A lexer's or a script compiler's position
// is not the module compiler's, so the engine compiles the unlinked source
// to name where it fails. The leading throw, on the first line so no line
// moves, means that source the engine does parse still evaluates nothing;
// the SyntaxError of `cause` then stands.
async function parseFailure(finalURL, text, cause) {
  let syntaxError = cause?.name === "SyntaxError" ? cause : new SyntaxError(cause?.message ?? String(cause));
  const objectURL = URL.createObjectURL(
    new Blob([PARSE_ONLY_PREFIX, text], { type: "text/javascript" }),
  );
  try {
    await import(objectURL);
  } catch (engineCause) {
    syntaxError = engineSyntaxError(
      engineCause,
      (url) => url === objectURL ? { finalURL, code: text } : null,
      PARSE_ONLY_PREFIX.length,
    ) ?? syntaxError;
  } finally {
    URL.revokeObjectURL(objectURL);
  }
  return new SandomHostError(
    "module-evaluation-failure",
    `Module ${finalURL} does not parse: ${syntaxError.message}`,
    { cause: syntaxError },
  );
}

// `trackLoad(promise)` holds each load of the session, a module graph's
// fetch and link or a dynamic import's, as the document's host work until
// it settles, so a host that settles the page waits for it.
// `settleLoad(promise)` gives the promise of a dynamic import that the page
// receives: one of the page's realm, which settles in a task of the
// document's task queue, so the page code after the import runs in the same
// order with the document's other tasks in every run, and which never
// settles after the document's release (docs/specifications/host-boundary.md).
export function createModuleGraphSession({ requestModule, trackLoad, settleLoad, documentURL, signal }) {
  if (typeof requestModule !== "function") {
    throw new TypeError("createModuleGraphSession requires a requestModule function");
  }
  if (typeof trackLoad !== "function") {
    throw new TypeError("createModuleGraphSession requires a trackLoad function");
  }
  if (typeof settleLoad !== "function") {
    throw new TypeError("createModuleGraphSession requires a settleLoad function");
  }
  const sessionIdentifier = nextSessionIdentifier++;
  const dynamicImportKey = Symbol.for(`sandom.moduleSession.${sessionIdentifier}.import`);
  const importMaps = [];
  // Final module locator -> Promise of { objectURL, finalURL }.
  const linkedModules = new Map();
  // Module locator -> Promise of its source (loadModuleSource): the check
  // for an import cycle and the link read each module once.
  const sources = new Map();
  // Linked object URL -> the final locator of the module it holds.
  const objectURLs = new Map();
  let released = false;

  const resolveSpecifier = (specifier, parentURL) => {
    const asURL = urlLikeSpecifier(specifier, parentURL);
    const normalized = asURL ?? specifier;
    for (const map of importMaps) {
      for (const [scopePrefix, entries] of map.scopes) {
        if (parentURL === scopePrefix || (scopePrefix.endsWith("/") && parentURL.startsWith(scopePrefix))) {
          const mapped = applySpecifierMap(entries, normalized);
          if (mapped !== null) return mapped;
        }
      }
      const mapped = applySpecifierMap(map.imports, normalized);
      if (mapped !== null) return mapped;
    }
    if (asURL !== null) return asURL;
    throw resolutionFailure(
      `Module specifier ${JSON.stringify(specifier)} imported from ${parentURL} is a bare specifier that no import map resolves`,
      undefined,
      { specifier, parentURL },
    );
  };

  // `mediaType` is the object URL's type: a JSON module stays a JSON module,
  // so the importer's `with { type: "json" }` matches it and an import
  // without that attribute fails, as in a browser (HTML §8.1.5.5).
  const objectURLFor = (code, finalURL, mediaType = "text/javascript") => {
    const objectURL = URL.createObjectURL(new Blob([code], { type: mediaType }));
    objectURLs.set(objectURL, { finalURL, code });
    return objectURL;
  };

  // A module's exception names the module by its final locator, as in
  // Chrome, not by the object URL this session evaluated it from.
  const nameFinalURLs = (cause) => {
    if (cause === null || (typeof cause !== "object" && typeof cause !== "function")) return;
    let stack;
    try {
      stack = cause.stack;
    } catch {
      return;
    }
    if (typeof stack !== "string" || !stack.includes("blob:")) return;
    const named = stack.replace(
      /blob:[^\s()]*?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g,
      (objectURL) => objectURLs.get(objectURL)?.finalURL ?? objectURL,
    );
    try {
      Object.defineProperty(cause, "stack", { value: named, writable: true, configurable: true });
    } catch {
      // A frozen or exotic exception keeps its stack.
    }
  };

  // Rewrites one module so its static imports name linked object URLs, its
  // dynamic imports return to this session, and import.meta names its final
  // locator.
  const linkSource = async (finalURL, text, ancestors) => {
    const lexer = await loadModuleLexer();
    let imports;
    try {
      ({ imports } = lexedModule(lexer, text, finalURL));
    } catch (cause) {
      throw await parseFailure(finalURL, text, cause);
    }
    const replacements = [];
    for (const record of imports) {
      if (record.d === -1) {
        const specifier = record.n;
        if (specifier === undefined) {
          throw resolutionFailure(`Module ${finalURL} has a static import without a string specifier`);
        }
        const dependencyURL = resolveSpecifier(specifier, finalURL);
        const dependency = await linkModule(dependencyURL, null, [...ancestors, finalURL]);
        replacements.push([record.s, record.e, dependency.objectURL]);
      } else if (record.d === -2) {
        const meta = `({ url: ${javascriptStringLiteral(finalURL)}, resolve: (specifier) => globalThis[Symbol.for(${
          javascriptStringLiteral(`sandom.moduleSession.${sessionIdentifier}.resolve`)
        })](String(specifier), ${javascriptStringLiteral(finalURL)}) })`;
        replacements.push([record.s, record.e, meta, true]);
      } else if (record.d >= 0) {
        replacements.push([
          record.ss,
          record.d + 1,
          `globalThis[Symbol.for(${javascriptStringLiteral(dynamicImportKey.description)})](${
            javascriptStringLiteral(finalURL)
          }, `,
          true,
        ]);
      }
    }
    replacements.sort((left, right) => left[0] - right[0]);
    let code = "";
    let offset = 0;
    for (const [start, end, value, verbatim] of replacements) {
      code += text.slice(offset, start);
      code += verbatim ? value : value.replaceAll("\\", "\\\\").replaceAll('"', '\\"');
      offset = end;
    }
    code += text.slice(offset);
    return code;
  };

  const loadModuleBytes = async (reference, baseURL, signalForDemand) => {
    let resource;
    try {
      resource = await requestModule({ reference, baseURL, signal: signalForDemand });
    } catch (cause) {
      if (cause instanceof SandomHostError) throw cause;
      const moduleURL = new URL(reference, baseURL).href;
      throw resolutionFailure(`Module ${moduleURL} could not be obtained: ${cause?.message ?? String(cause)}`, cause);
    }
    return resource;
  };

  // One module's source: { finalURL, text }, with `json` the value of a
  // JSON module. `entry` is the entry's request, { reference, baseURL,
  // source }, or null for a dependency: an entry is demanded by its authored
  // reference, so the host sees a root-relative reference as authored, and
  // its supplied source needs no demand.
  const loadModuleSource = (moduleURL, entry, signalForDemand) =>
    memoize(sources, moduleURL, () => fetchModuleSource(moduleURL, entry, signalForDemand));
  const fetchModuleSource = async (moduleURL, entry, signalForDemand) => {
    let finalURL = moduleURL;
    let bytes = entry?.source ?? null;
    let mediaType = null;
    if (bytes === null) {
      const resource = await loadModuleBytes(entry?.reference ?? moduleURL, entry?.baseURL ?? moduleURL, signalForDemand);
      finalURL = resource.finalURL;
      bytes = resource.bytes;
      mediaType = resource.mediaType;
    }
    const text = moduleSourceText(bytes);
    if (mediaType !== null && JSON_MEDIA_TYPES.has(mediaType)) {
      try {
        return { finalURL, text, json: JSON.parse(text) };
      } catch (cause) {
        throw resolutionFailure(`JSON module ${finalURL} is not valid JSON: ${cause.message}`, cause);
      }
    }
    if (mediaType !== null && !JAVASCRIPT_MEDIA_TYPES.has(mediaType)) {
      throw new SandomHostError(
        "response-media-type",
        `Module ${finalURL} has media type ${JSON.stringify(mediaType)}; a module script needs a JavaScript media type`,
        { details: { mediaType } },
      );
    }
    return { finalURL, text };
  };

  const cycleFailure = (moduleURL, ancestors) =>
    resolutionFailure(
      `Module ${moduleURL} is part of an import cycle (${[...ancestors, moduleURL].join(" -> ")}); this module session links acyclic graphs only`,
      undefined,
      { cycle: [...ancestors, moduleURL] },
    );

  // `modules` maps a module URL to the promise of its record; a record
  // that fails to arrive leaves the map, so a later import tries again.
  const memoize = (modules, moduleURL, make) => {
    let record = modules.get(moduleURL);
    if (record) return record;
    record = make();
    modules.set(moduleURL, record);
    record.catch(() => {
      if (modules.get(moduleURL) === record) modules.delete(moduleURL);
    });
    return record;
  };

  const linkModule = (moduleURL, entry, ancestors, signalForDemand) => {
    if (ancestors.includes(moduleURL)) return Promise.reject(cycleFailure(moduleURL, ancestors));
    return memoize(linkedModules, moduleURL, async () => {
      const { finalURL, text, json } = await loadModuleSource(moduleURL, entry, signalForDemand);
      if (json !== undefined) {
        return { finalURL, objectURL: objectURLFor(text, finalURL, "application/json") };
      }
      const code = await linkSource(finalURL, text, ancestors);
      return { finalURL, objectURL: objectURLFor(code, finalURL) };
    });
  };

  const requireOpen = (moduleURL) => {
    if (released) {
      throw new SandomHostError(
        "stale-resource-generation",
        `The module session of ${documentURL} has been released; ${moduleURL} cannot load`,
      );
    }
  };

  // Fetches the module graph of `moduleURL` before it links, as a browser
  // fetches the descendants of a module script (HTML, "fetch the descendants
  // of and link a module script"): each module's static imports are
  // requested at once as soon as the module arrives, so the requests of a
  // graph go out level by level and not one after another. It waits until
  // every request settles, so a module that fails does not hide the requests
  // of the others, and then throws the failure of the first failed module in
  // source order. The sources stay memoized for the linking that follows.
  const fetchGraph = async (moduleURL, entry, signalForDemand) => {
    // module URL → promise of { imports: [module URL] } or { failure }; the
    // promise never rejects. A module's outcome settles once the module
    // arrived and its imports are requested, without waiting for them, so a
    // cycle does not wait on itself.
    const outcomes = new Map();
    const visit = (url, request) => {
      let outcome = outcomes.get(url);
      if (outcome !== undefined) return outcome;
      outcome = (async () => {
        try {
          const { finalURL, text, json } = await loadModuleSource(url, request, signalForDemand);
          if (json !== undefined) return { imports: [] };
          const lexer = await loadModuleLexer();
          let imports;
          try {
            ({ imports } = lexedModule(lexer, text, finalURL));
          } catch (cause) {
            return { failure: await parseFailure(finalURL, text, cause) };
          }
          const urls = imports
            .filter((record) => record.d === -1 && record.n !== undefined)
            .map((record) => resolveSpecifier(record.n, finalURL));
          for (const dependencyURL of urls) visit(dependencyURL, null);
          return { imports: urls };
        } catch (failure) {
          return { failure };
        }
      })();
      outcomes.set(url, outcome);
      return outcome;
    };
    visit(moduleURL, entry);
    // Each settled outcome has requested its imports: the graph is fetched
    // when the outcomes settle and none was added.
    for (let count = -1; count !== outcomes.size;) {
      count = outcomes.size;
      await Promise.all(outcomes.values());
    }
    const seen = new Set();
    const firstFailure = async (url) => {
      if (seen.has(url)) return null;
      seen.add(url);
      const outcome = await outcomes.get(url);
      if (outcome.failure !== undefined) return outcome.failure;
      for (const dependencyURL of outcome.imports) {
        const failure = await firstFailure(dependencyURL);
        if (failure !== null) return failure;
      }
      return null;
    };
    const failure = await firstFailure(moduleURL);
    if (failure !== null) throw failure;
  };

  // Whether the static imports below `moduleURL` form a cycle.
  const graphHasCycle = async (moduleURL, entry, signalForDemand, ancestors = [], done = new Set()) => {
    if (ancestors.includes(moduleURL)) return true;
    if (done.has(moduleURL)) return false;
    const { finalURL, text, json } = await loadModuleSource(moduleURL, entry, signalForDemand);
    if (json !== undefined) return false;
    const lexer = await loadModuleLexer();
    let imports;
    try {
      ({ imports } = lexedModule(lexer, text, finalURL));
    } catch (cause) {
      throw await parseFailure(finalURL, text, cause);
    }
    for (const record of imports) {
      if (record.d !== -1 || record.n === undefined) continue;
      if (await graphHasCycle(resolveSpecifier(record.n, finalURL), null, signalForDemand, [...ancestors, moduleURL], done)) return true;
    }
    done.add(moduleURL);
    return false;
  };

  // The caller's own realm as a script realm: a module graph with an import
  // cycle evaluates there through the script-realm linker, since a graph of
  // object URLs cannot name a module before its object URL exists.
  const callerRealm = Object.freeze({
    evaluateScript({ source, url }) {
      try {
        return { type: "normal", value: (0, eval)(`${source}\n//# sourceURL=${url}`) };
      } catch (error) {
        return { type: "throw", value: error };
      }
    },
  });

  const importLinked = async (moduleURL, entry, signalForDemand, options) => {
    requireOpen(moduleURL);
    await trackLoad(fetchGraph(moduleURL, entry, signalForDemand));
    if (options?.with?.type === undefined && await trackLoad(graphHasCycle(moduleURL, entry, signalForDemand))) {
      return await importInRealm(callerRealm, moduleURL, entry, signalForDemand);
    }
    const linked = await trackLoad((async () => {
      await loadModuleLexer();
      return await linkModule(moduleURL, entry, [], signalForDemand);
    })());
    try {
      return await (options === undefined ? import(linked.objectURL) : import(linked.objectURL, options));
    } catch (thrown) {
      // A linked module that the engine cannot compile throws a SyntaxError
      // naming it; rewriting keeps every line where the source has it.
      const cause = engineSyntaxError(thrown, (url) => objectURLs.get(url) ?? null) ?? thrown;
      nameFinalURLs(cause);
      throw new SandomHostError(
        "module-evaluation-failure",
        `Module ${linked.finalURL} failed to evaluate: ${cause?.message ?? String(cause)}`,
        { cause },
      );
    }
  };

  // A module graph in a script realm: the realm of a document whose scripts
  // run in a realm of their own (a classic-script session's), which the
  // runtime's module loader does not evaluate in. Each module evaluates
  // there as a script function (src/host/module-script-function.js), once
  // in each realm, in the phases of ECMA-262 §16.2.1.5: the graph loads,
  // then links (each import resolves through ResolveExport, also through
  // `export *` and import cycles), then each module is instantiated (its
  // export getters exist and its function declarations are initialized),
  // then the graph evaluates in post-order (InnerModuleEvaluation). A
  // module of a cycle reads the bindings of the others as they are when
  // its code reads them, as in a browser.
  //
  // A record is { finalURL, requests: [{ specifier, dependency, bindings,
  // reexports, star }], localExports: Map exported → true, getters,
  // dependencies, instantiate, run, linked, instantiated, evaluation }.
  const realmModules = new WeakMap();
  // The records whose load is in progress in each realm, by final locator:
  // a module of a cycle takes the record of the module above it as it is.
  const loadingInRealm = new WeakMap();
  // The namespace object of each record (GetModuleNamespace).
  const namespaces = new WeakMap();

  const missingExport = (specifier, name) =>
    new SyntaxError(`The requested module '${specifier}' does not provide an export named '${name}'`);
  const ambiguousExport = (specifier, name) =>
    new SyntaxError(`The requested module '${specifier}' contains conflicting star exports for name '${name}'`);

  // ResolveExport: { record, name } of the local binding that `name` of
  // `record` is, { namespaceOf } for an `export * as`, null without one,
  // or "ambiguous" for a name that two star exports give differently.
  const resolveExport = (record, name, resolveSet = []) => {
    if (resolveSet.some((entry) => entry.record === record && entry.name === name)) return null;
    resolveSet.push({ record, name });
    if (record.localExports.has(name)) return { record, name };
    for (const request of record.requests) {
      for (const [exported, imported] of request.reexports ?? []) {
        if (exported !== name) continue;
        return imported === "*" ? { namespaceOf: request.dependency } : resolveExport(request.dependency, imported, resolveSet);
      }
    }
    if (name === "default") return null;
    let resolution = null;
    for (const request of record.requests) {
      if (!request.star) continue;
      const found = resolveExport(request.dependency, name, resolveSet);
      if (found === "ambiguous") return "ambiguous";
      if (found === null) continue;
      if (resolution === null) {
        resolution = found;
        continue;
      }
      const same = found.namespaceOf !== undefined
        ? resolution.namespaceOf === found.namespaceOf
        : resolution.record === found.record && resolution.name === found.name;
      if (!same) return "ambiguous";
    }
    return resolution;
  };

  // GetExportedNames.
  const exportedNames = (record, exportStarSet = new Set()) => {
    if (exportStarSet.has(record)) return [];
    exportStarSet.add(record);
    const names = [...record.localExports.keys()];
    for (const request of record.requests) {
      for (const [exported] of request.reexports ?? []) names.push(exported);
    }
    for (const request of record.requests) {
      if (!request.star) continue;
      for (const name of exportedNames(request.dependency, exportStarSet)) {
        if (name !== "default" && !names.includes(name)) names.push(name);
      }
    }
    return names;
  };

  // The getter of a resolved binding: the module's own binding, read when
  // the code reads it, or a namespace object.
  const bindingGetter = (resolution) =>
    resolution.namespaceOf !== undefined
      ? () => namespaceOf(resolution.namespaceOf)
      : () => {
        const { record, name } = resolution;
        if (record.getters === null) throw new ReferenceError(`Cannot access '${name}' of ${record.finalURL} before its module is instantiated`);
        return record.getters[name]();
      };

  const namespaceOf = (record) => {
    let namespace = namespaces.get(record);
    if (namespace !== undefined) return namespace;
    namespace = Object.create(null);
    for (const name of exportedNames(record).sort()) {
      const resolution = resolveExport(record, name);
      if (resolution === null || resolution === "ambiguous") continue;
      Object.defineProperty(namespace, name, { enumerable: true, get: bindingGetter(resolution) });
    }
    Object.defineProperty(namespace, Symbol.toStringTag, { value: "Module" });
    Object.preventExtensions(namespace);
    namespaces.set(record, namespace);
    return namespace;
  };

  // Loads `moduleURL` and the modules it imports, statically.
  const loadInRealm = (realm, moduleURL, entry, ancestors, signalForDemand) => {
    if (!realmModules.has(realm)) {
      realmModules.set(realm, new Map());
      loadingInRealm.set(realm, new Map());
    }
    const loading = loadingInRealm.get(realm);
    if (ancestors.includes(moduleURL)) {
      const inProgress = loading.get(moduleURL);
      if (inProgress === undefined) return Promise.reject(cycleFailure(moduleURL, ancestors));
      return Promise.resolve(inProgress);
    }
    return memoize(realmModules.get(realm), moduleURL, async () => {
      const { finalURL, text, json } = await loadModuleSource(moduleURL, entry, signalForDemand);
      const record = {
        finalURL,
        requests: [],
        localExports: new Map(),
        getters: null,
        dependencies: [],
        imports: Object.create(null),
        instantiate: null,
        run: null,
        linked: false,
        instantiated: false,
        evaluation: null,
      };
      if (json !== undefined) {
        record.localExports.set("default", true);
        record.instantiate = () => {
          record.getters = { default: () => json };
        };
        record.run = () => undefined;
        return record;
      }
      const lexer = await loadModuleLexer();
      let plan;
      try {
        const lexed = lexedModule(lexer, text, finalURL);
        lexed.plan ??= moduleScriptFunction(text, lexed.imports, lexed.exports);
        plan = lexed.plan;
      } catch (cause) {
        throw await parseFailure(finalURL, text, cause);
      }
      for (const [exported] of plan.localExports) record.localExports.set(exported, true);
      const completion = realm.evaluateScript({ source: plan.source, url: finalURL, line: 1, column: -plan.columnShift });
      if (completion.type === "throw") throw await parseFailure(finalURL, text, completion.value);
      const moduleFunction = completion.value;
      loading.set(finalURL, record);
      try {
        for (const request of plan.requests) {
          const dependency = await loadInRealm(realm, resolveSpecifier(request.specifier, finalURL), null, [...ancestors, finalURL], signalForDemand);
          record.requests.push({ ...request, dependency });
          record.dependencies.push(dependency);
        }
      } finally {
        loading.delete(finalURL);
      }
      // The module's body: its first step gives its export getters, with
      // its function declarations initialized; its second step runs it.
      let body = null;
      record.instantiate = () => {
        body = moduleFunction(Object.freeze({
          imports: record.imports,
          exports(moduleGetters) {
            record.getters = moduleGetters;
          },
          meta: {
            url: finalURL,
            resolve: (specifier) => resolveSpecifier(String(specifier), finalURL),
          },
          import: (specifier) =>
            settleLoad(importInRealm(realm, resolveSpecifier(String(specifier), finalURL), null, signalForDemand).catch((error) => {
              throw error?.code === "module-evaluation-failure" ? error.cause : error;
            })),
        }))();
        body.next();
      };
      record.run = () => body.next();
      return record;
    });
  };

  // Links each record of the graph below `record` that is not linked yet:
  // each import binding resolves, or the link fails as in a browser.
  const linkInRealm = (record, seen = new Set()) => {
    if (record.linked || seen.has(record)) return;
    seen.add(record);
    for (const dependency of record.dependencies) linkInRealm(dependency, seen);
    for (const request of record.requests) {
      for (const [local, imported] of request.bindings ?? []) {
        let get;
        if (imported === "*") {
          get = () => namespaceOf(request.dependency);
        } else {
          const resolution = resolveExport(request.dependency, imported);
          if (resolution === null || resolution === "ambiguous") {
            const cause = resolution === null ? missingExport(request.specifier, imported) : ambiguousExport(request.specifier, imported);
            throw new SandomHostError("module-evaluation-failure", `Module ${record.finalURL} does not link: ${cause.message}`, { cause });
          }
          get = bindingGetter(resolution);
        }
        Object.defineProperty(record.imports, local, { enumerable: true, get });
      }
      for (const [exported, imported] of request.reexports ?? []) {
        if (imported === "*") continue;
        const resolution = resolveExport(request.dependency, imported);
        if (resolution === null || resolution === "ambiguous") {
          const cause = resolution === null ? missingExport(request.specifier, imported) : ambiguousExport(request.specifier, imported);
          throw new SandomHostError("module-evaluation-failure", `Module ${record.finalURL} does not link: its export ${exported}: ${cause.message}`, { cause });
        }
      }
    }
    record.linked = true;
  };

  // Instantiates each record of the graph that is not instantiated yet, so
  // a module of a cycle that evaluates first finds the others' function
  // declarations.
  const instantiateGraph = (record) => {
    if (record.instantiated) return;
    record.instantiated = true;
    record.instantiate();
    for (const dependency of record.dependencies) instantiateGraph(dependency);
  };

  // Evaluates a record after its dependencies, in the order the module
  // imports them. A dependency that evaluates above it in the same walk
  // (`evaluating`) is a module of its cycle: it runs after this one.
  const evaluateInRealm = (record, evaluating = new Set()) => {
    if (evaluating.has(record)) return undefined;
    return record.evaluation ??= (async () => {
      const inner = new Set(evaluating).add(record);
      for (const dependency of record.dependencies) await evaluateInRealm(dependency, inner);
      await record.run();
    })();
  };

  const importInRealm = async (realm, moduleURL, entry, signalForDemand) => {
    requireOpen(moduleURL);
    await trackLoad(fetchGraph(moduleURL, entry, signalForDemand));
    const record = await trackLoad(loadInRealm(realm, moduleURL, entry, [], signalForDemand));
    linkInRealm(record);
    try {
      instantiateGraph(record);
      await evaluateInRealm(record);
    } catch (cause) {
      throw new SandomHostError(
        "module-evaluation-failure",
        `Module ${record.finalURL} failed to evaluate: ${cause?.message ?? String(cause)}`,
        { cause },
      );
    }
    return namespaceOf(record);
  };

  // A dynamic import keeps its options, so `with: { type: "json" }` reaches
  // the engine with the JSON module's object URL.
  globalThis[dynamicImportKey] = (parentURL, specifier, options) =>
    settleLoad(importLinked(resolveSpecifier(String(specifier), parentURL), null, signal, options));
  globalThis[Symbol.for(`sandom.moduleSession.${sessionIdentifier}.resolve`)] = resolveSpecifier;

  return Object.freeze({
    // `scriptRealm`, when present, is the classic-script session of the
    // document's realm: the graph evaluates in that realm.
    async execute({
      reference,
      baseURL,
      source,
      preprocessor,
      importMaps: documentImportMaps = [],
      signal: executeSignal,
      scriptRealm = null,
    }) {
      if (preprocessor !== "javascript") {
        throw resolutionFailure(
          `Module ${reference} uses preprocessor ${JSON.stringify(preprocessor)}; this module session evaluates JavaScript modules only`,
          undefined,
          { preprocessor },
        );
      }
      for (const { text, baseURL: mapBaseURL } of documentImportMaps) {
        if (!importMaps.some((map) => map.text === text && map.baseURL === mapBaseURL)) {
          importMaps.push({ text, baseURL: mapBaseURL, ...parseImportMap(text, mapBaseURL) });
        }
      }
      // A module script `src` and an inline identity are URLs, not module
      // specifiers: the URL Standard resolves them against the base.
      let entryURL;
      try {
        entryURL = new URL(reference, baseURL).href;
      } catch (cause) {
        throw resolutionFailure(`Module entry ${JSON.stringify(reference)} does not resolve against ${baseURL}`, cause);
      }
      const entry = { reference, baseURL, source: source ?? null };
      if (scriptRealm !== null) return await importInRealm(scriptRealm, entryURL, entry, executeSignal ?? signal);
      return await importLinked(entryURL, entry, executeSignal ?? signal);
    },
    release() {
      if (released) return;
      released = true;
      delete globalThis[dynamicImportKey];
      delete globalThis[Symbol.for(`sandom.moduleSession.${sessionIdentifier}.resolve`)];
      for (const objectURL of objectURLs.keys()) URL.revokeObjectURL(objectURL);
      objectURLs.clear();
      linkedModules.clear();
      sources.clear();
    },
  });
}
