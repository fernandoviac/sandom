// Reads WAT source as forms for the build tools: a list is
// { items, start, end, head } and an atom { atom: text, start, end }, where
// `start` and `end` are offsets in the source (`end` is the index after the
// form). Comments are skipped.

function tokenize(source) {
  const tokens = [];
  let at = 0;
  const length = source.length;
  while (at < length) {
    const character = source[at];
    if (character === " " || character === "\t" || character === "\n" || character === "\r") {
      at += 1;
    } else if (character === ";" && source[at + 1] === ";") {
      const end = source.indexOf("\n", at);
      at = end === -1 ? length : end + 1;
    } else if (character === "(" && source[at + 1] === ";") {
      let depth = 0;
      while (at < length) {
        if (source[at] === "(" && source[at + 1] === ";") {
          depth += 1;
          at += 2;
        } else if (source[at] === ";" && source[at + 1] === ")") {
          depth -= 1;
          at += 2;
          if (depth === 0) break;
        } else {
          at += 1;
        }
      }
    } else if (character === "(" || character === ")") {
      tokens.push({ text: character, start: at, end: at + 1 });
      at += 1;
    } else if (character === '"') {
      let end = at + 1;
      while (end < length && source[end] !== '"') end += source[end] === "\\" ? 2 : 1;
      tokens.push({ text: source.slice(at, end + 1), start: at, end: end + 1 });
      at = end + 1;
    } else {
      let end = at;
      while (end < length) {
        const next = source[end];
        if (
          next === " " || next === "\t" || next === "\n" || next === "\r" || next === "(" || next === ")" ||
          (next === ";" && source[end + 1] === ";")
        ) break;
        end += 1;
      }
      tokens.push({ text: source.slice(at, end), start: at, end });
      at = end;
    }
  }
  return tokens;
}

// The forms of a source as trees.
export function parseForms(source) {
  const tokens = tokenize(source);
  const root = { items: [] };
  const stack = [root];
  for (const token of tokens) {
    if (token.text === "(") {
      stack.push({ items: [], start: token.start, end: 0, head: null });
    } else if (token.text === ")") {
      const list = stack.pop();
      if (stack.length === 0) throw new Error("Unbalanced WAT: a closing parenthesis without an opening one");
      list.end = token.end;
      list.head = list.items[0]?.atom ?? null;
      stack[stack.length - 1].items.push(list);
    } else {
      stack[stack.length - 1].items.push({ atom: token.text, start: token.start, end: token.end });
    }
  }
  if (stack.length !== 1) throw new Error("Unbalanced WAT: an opening parenthesis without a closing one");
  return root.items;
}

// Calls `visit` with each list of `node`, the outer list first.
export function walk(node, visit) {
  if (node.atom !== undefined) return;
  visit(node);
  for (const item of node.items) walk(item, visit);
}

// The text of a form with its comments left out and each run of space
// written as one space, so that two forms compare by their text.
export function formText(node) {
  return node.atom !== undefined ? node.atom : `(${node.items.map(formText).join(" ")})`;
}
