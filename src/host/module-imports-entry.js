// The entry `sandom/host/module-imports`: the static imports of a module
// text, for a process that reads module texts and draws nothing
// (docs/specifications/host-boundary.md, "A host of your own").
//
//   staticImportSpecifiers(text, url)    the specifier of each static import
//                                        and re-export, in source order
//
// The entry loads the module lexer with the first call. It loads no
// renderer core, no DOM core and no script realm.
export { staticImportSpecifiers } from "./module-imports.js";
