// The entry `sandom/host/parts`: the parts of Sandom's own hosts, for a
// product that writes a host of its own
// (docs/specifications/host-boundary.md, "A host of your own").
//
//   dataURLResponse(url)                 the resource response of a data: URL
//   createModuleGraphSession(context)    the module session of the local and
//                                        supplied-resource hosts
//   createDefaultClassicScriptSession()  the classic-script session of each
//                                        host of Sandom
//
// `sandom/host` is the contract alone, and a browser page loads it. This
// entry loads the renderer core, the module lexer and, on a server runtime,
// a script realm. `sandom/host/module-imports` reads the imports of a
// module text without them.
export { dataURLResponse } from "./data-url.js";
export { createModuleGraphSession } from "./module-graph-session.js";
export { createDefaultClassicScriptSession } from "./default-classic-scripts.js";
