// The function names of a WAT source and the `name` custom section that
// gives them to its module. The vendored WAT assembler removes the `name`
// section (docs/legal/wat-assembler.md); a host or a test adds it again so
// that the stack of a trap names the WAT functions.

const encoder = new TextEncoder();
const decoder = new TextDecoder();

// The parser reads the UTF-8 bytes of the source. Every character that
// shapes WAT is ASCII, and no byte of a multi-byte UTF-8 sequence is ASCII.
const QUOTE = 0x22;
const DOLLAR = 0x24;
const OPEN = 0x28;
const CLOSE = 0x29;
const SEMICOLON = 0x3b;
const BACKSLASH = 0x5c;
const NEWLINE = 0x0a;
const FUNC = encoder.encode("func");
const IMPORT = encoder.encode("import");
const EXPORT = encoder.encode("export");
// The bytes at which the parser's state can change.
const STRUCTURAL = new Uint8Array(256);
for (const code of [QUOTE, OPEN, CLOSE, SEMICOLON]) STRUCTURAL[code] = 1;

function isSpace(code) {
  return code === 0x20 || code === 0x09 || code === NEWLINE || code === 0x0d;
}

// The index after the string that starts at `index` (its opening quote).
function skipString(source, index) {
  let at = index + 1;
  while (at < source.length) {
    const code = source[at];
    if (code === BACKSLASH) at += 2;
    else if (code === QUOTE) return at + 1;
    else at += 1;
  }
  throw new SyntaxError(`unterminated WAT string at byte ${index}`);
}

// The index after the line comment that starts at `index` (its `;;`).
function skipLineComment(source, index) {
  const end = source.indexOf(NEWLINE, index);
  return end === -1 ? source.length : end + 1;
}

// The index after the block comment that starts at `index` (its `(;`).
// Block comments nest.
function skipBlockComment(source, index) {
  let depth = 0;
  let at = index;
  while (at < source.length) {
    if (source[at] === OPEN && source[at + 1] === SEMICOLON) {
      depth += 1;
      at += 2;
    } else if (source[at] === SEMICOLON && source[at + 1] === CLOSE) {
      depth -= 1;
      at += 2;
      if (depth === 0) return at;
    } else {
      at += 1;
    }
  }
  throw new SyntaxError(`unterminated WAT block comment at byte ${index}`);
}

// The index of the next token at or after `index`: whitespace and comments
// skipped.
function skipTrivia(source, index) {
  let at = index;
  while (at < source.length) {
    const code = source[at];
    if (isSpace(code)) at += 1;
    else if (code === SEMICOLON && source[at + 1] === SEMICOLON) at = skipLineComment(source, at);
    else if (code === OPEN && source[at + 1] === SEMICOLON) at = skipBlockComment(source, at);
    else return at;
  }
  return at;
}

// The index after the keyword or identifier that starts at `index`.
function tokenEnd(source, index) {
  let at = index;
  while (at < source.length) {
    const code = source[at];
    if (isSpace(code) || code === OPEN || code === CLOSE || code === QUOTE || code === SEMICOLON) break;
    at += 1;
  }
  return at;
}

function tokenIs(source, start, end, keyword) {
  if (end - start !== keyword.length) return false;
  for (let offset = 0; offset < keyword.length; offset += 1) {
    if (source[start + offset] !== keyword[offset]) return false;
  }
  return true;
}

// The name of the function whose field continues after its `func` keyword
// at `index`: its identifier without the `$`, else its first inline export
// name, else null.
function functionName(source, index) {
  const at = skipTrivia(source, index);
  if (source[at] === DOLLAR) return decoder.decode(source.subarray(at + 1, tokenEnd(source, at)));
  if (source[at] !== OPEN) return null;
  const keyword = skipTrivia(source, at + 1);
  const keywordEnd = tokenEnd(source, keyword);
  if (!tokenIs(source, keyword, keywordEnd, EXPORT)) return null;
  const name = skipTrivia(source, keywordEnd);
  if (source[name] !== QUOTE) return null;
  const text = source.subarray(name + 1, skipString(source, name) - 1);
  return text.includes(BACKSLASH) ? null : decoder.decode(text);
}

// The function names of a WAT module given as UTF-8 bytes, in function
// index order (null for a function without a name). Every import precedes
// every definition in the text format, so the order of the `func` fields,
// imported or defined, is the order of the function index space.
export function watFunctionNames(source) {
  const names = [];
  let depth = 0;
  let inImport = false;
  let index = 0;
  while (index < source.length) {
    while (index < source.length && !STRUCTURAL[source[index]]) index += 1;
    if (index === source.length) break;
    const code = source[index];
    if (code === QUOTE) {
      index = skipString(source, index);
    } else if (code === SEMICOLON && source[index + 1] === SEMICOLON) {
      index = skipLineComment(source, index);
    } else if (code === OPEN && source[index + 1] === SEMICOLON) {
      index = skipBlockComment(source, index);
    } else if (code === OPEN) {
      depth += 1;
      index += 1;
      if (depth === 2 || (depth === 3 && inImport)) {
        const keywordEnd = tokenEnd(source, index);
        if (tokenIs(source, index, keywordEnd, FUNC)) names.push(functionName(source, keywordEnd));
        else if (depth === 2 && tokenIs(source, index, keywordEnd, IMPORT)) inImport = true;
        index = keywordEnd;
      }
    } else if (code === CLOSE) {
      if (depth === 2) inImport = false;
      depth -= 1;
      index += 1;
    } else {
      index += 1;
    }
  }
  if (depth !== 0) throw new SyntaxError("unbalanced parentheses in the WAT module");
  return names;
}

function pushUnsigned(bytes, value) {
  let rest = value >>> 0;
  do {
    let byte = rest & 0x7f;
    rest >>>= 7;
    if (rest !== 0) byte |= 0x80;
    bytes.push(byte);
  } while (rest !== 0);
}

function pushName(bytes, text) {
  const encoded = encoder.encode(text);
  pushUnsigned(bytes, encoded.length);
  for (const byte of encoded) bytes.push(byte);
}

// A `name` custom section (WebAssembly Core 3, appendix "Name Section"):
// the module name subsection, then the function names subsection.
export function nameSection(moduleName, functionNames) {
  const moduleSubsection = [];
  pushName(moduleSubsection, moduleName);
  const named = [];
  functionNames.forEach((name, functionIndex) => {
    if (name !== null) named.push([functionIndex, name]);
  });
  const functionSubsection = [];
  pushUnsigned(functionSubsection, named.length);
  for (const [functionIndex, name] of named) {
    pushUnsigned(functionSubsection, functionIndex);
    pushName(functionSubsection, name);
  }
  const payload = [];
  pushName(payload, "name");
  payload.push(0);
  pushUnsigned(payload, moduleSubsection.length);
  payload.push(...moduleSubsection);
  payload.push(1);
  pushUnsigned(payload, functionSubsection.length);
  for (const byte of functionSubsection) payload.push(byte);
  const section = [0];
  pushUnsigned(section, payload.length);
  for (const byte of payload) section.push(byte);
  return Uint8Array.from(section);
}

function readUnsigned(bytes, offset) {
  let value = 0;
  let shift = 0;
  let at = offset;
  for (;;) {
    const byte = bytes[at];
    at += 1;
    value += (byte & 0x7f) * 2 ** shift;
    if ((byte & 0x80) === 0) return [value, at];
    shift += 7;
  }
}

function skipLimits(bytes, offset) {
  const flags = bytes[offset];
  let [, at] = readUnsigned(bytes, offset + 1);
  if (flags & 1) [, at] = readUnsigned(bytes, at);
  return at;
}

// The size of a module's function index space: its imported functions and
// the entries of its function section.
export function moduleFunctionCount(bytes) {
  let imported = 0;
  let defined = 0;
  let offset = 8;
  while (offset < bytes.length) {
    const id = bytes[offset];
    const [size, start] = readUnsigned(bytes, offset + 1);
    if (id === 2) {
      let [count, at] = readUnsigned(bytes, start);
      for (; count > 0; count -= 1) {
        for (let field = 0; field < 2; field += 1) {
          const [length, text] = readUnsigned(bytes, at);
          at = text + length;
        }
        const kind = bytes[at];
        at += 1;
        if (kind === 0) {
          imported += 1;
          [, at] = readUnsigned(bytes, at);
        } else if (kind === 1) {
          at = skipLimits(bytes, at + 1);
        } else if (kind === 2) {
          at = skipLimits(bytes, at);
        } else {
          throw new Error(`renderer core import of kind ${kind}: the function count reader reads function, table and memory imports`);
        }
      }
    } else if (id === 3) {
      [defined] = readUnsigned(bytes, start);
    }
    offset = start + size;
  }
  return imported + defined;
}
