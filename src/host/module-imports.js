// The module lexer of the host (es-module-lexer, vendored:
// docs/legal/es-module-lexer.md; a browser worker has no import map to
// resolve a package name), and the static imports of a module text.
//
//   await loadModuleLexer()                    the initialized lexer
//   await staticImportSpecifiers(text, url)    the specifier of each static
//                                              import, in source order
//
// The lexer loads on first use, so a realm that reads no module needs none.
import { SandomHostError } from "./contract.js";

let moduleLexer = null;
export async function loadModuleLexer() {
  moduleLexer ??= import("../../vendor/es-module-lexer-1.7.0.mjs").then(async (lexer) => {
    await lexer.init;
    return lexer;
  });
  try {
    return await moduleLexer;
  } catch (cause) {
    moduleLexer = null;
    throw new SandomHostError(
      "module-resolution-failure",
      `The module session's es-module-lexer did not load: ${cause?.message ?? String(cause)}`,
      { cause },
    );
  }
}

// The specifier of each static import and re-export of the module text
// `text` (an `import … from` or `export … from` with a string specifier), in
// source order. A text that is no module throws the lexer's error, which
// names `url`.
export async function staticImportSpecifiers(text, url) {
  const lexer = await loadModuleLexer();
  const [imports] = lexer.parse(text, url);
  return imports.filter((record) => record.d === -1 && record.n !== undefined).map((record) => record.n);
}
