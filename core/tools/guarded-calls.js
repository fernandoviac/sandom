// A call that needs a value to be nonzero is a branch on that value.
//
// WebAssembly evaluates both operands of i32.and and i32.or. In
//
//   (i32.or (i32.eqz (local.get $face)) (call $fontFaceRangeContains (local.get $face) ...))
//
// the call runs also when $face is 0: it reads through the null pointer,
// and its answer depends on the static data at the low addresses. Such a
// call is a branch:
//
//   (if (result i32) (i32.eqz G) (then (i32.const 1)) (else X))
//   (if (result i32) (i32.ne G (i32.const 0)) (then X) (else (i32.const 0)))
//
// The build refuses each i32.or whose first operand is (i32.eqz G), and
// each i32.and whose first operand is (i32.ne G (i32.const 0)), a
// local.get or a load G, when its second operand holds a call with the
// argument G.
import { formText, parseForms, walk } from "./wat-forms.js";

function guardOf(node) {
  if (node.items.length !== 3) return null;
  const [, first] = node.items;
  if (node.head === "i32.or") {
    return first.head === "i32.eqz" && first.items.length === 2 ? formText(first.items[1]) : null;
  }
  if (node.head !== "i32.and" || first.atom !== undefined) return null;
  if (first.head === "i32.ne" && first.items.length === 3 && formText(first.items[2]) === "(i32.const 0)") {
    return formText(first.items[1]);
  }
  if (first.head === "local.get" || first.head === "global.get" || first.head?.endsWith(".load")) return formText(first);
  return null;
}

function callsWith(node, guard) {
  if (node.atom !== undefined) return false;
  if (node.head === "call" && node.items.slice(2).some((argument) => formText(argument) === guard)) return true;
  return node.items.some((item) => callsWith(item, guard));
}

// Each i32.and and i32.or form of `source` whose second operand calls a
// function with the value that its first operand tests for zero, as
// { node, function }: `function` names the enclosing function.
export function guardedCallSites(source) {
  const sites = [];
  const visitFunction = (functionNode) => {
    const name = functionNode.items[1]?.atom ?? formText(functionNode.items[1] ?? { atom: "(anonymous)" });
    walk(functionNode, (node) => {
      const guard = guardOf(node);
      if (guard !== null && callsWith(node.items[2], guard)) sites.push({ node, function: name });
    });
  };
  const visitForms = (forms) => {
    for (const form of forms) {
      if (form.atom !== undefined) continue;
      if (form.head === "func") visitFunction(form);
      else if (form.head === "module") visitForms(form.items);
    }
  };
  visitForms(parseForms(source));
  return sites;
}

export function assertGuardedCallsBranch(source, label) {
  const sites = guardedCallSites(source);
  if (sites.length === 0) return;
  const lineOf = (offset) => source.slice(0, offset).split("\n").length;
  const listed = sites.map(({ node, function: name }) =>
    `  ${label}:${lineOf(node.start)} ${name}: ${formText(node).slice(0, 160)}`
  );
  throw new Error(
    `${sites.length} i32.and or i32.or form(s) of ${label} call a function with the value that their first ` +
      "operand tests for zero. WebAssembly evaluates both operands, so the call also runs when the test " +
      "fails. Write each as an if form with a result (core/tools/guarded-calls.js):\n" + listed.join("\n"),
  );
}
