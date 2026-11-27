import { updateGeneratedFile } from "./generate-dom-interfaces.js";

// The predefined counter styles of CSS Counter Styles 3 as counter style
// records (core/dom/counter-styles.watpart), from the specification's own
// @counter-style rules in core/data/w3c/css-counter-styles-3.css. The
// generator reads the rules with the tokenizer of CSS Syntax 3 and the
// descriptor grammars of CSS Counter Styles 3 § 3, resolves each
// `system: extends`, and encodes one record per style.
//
// Blob: u32 entry count, then the name index, then the records. A name
// index entry is 16 bytes, {u32 name offset, u32 name length, u32 record
// offset, u32 flags}, sorted by name bytes; flag 1 marks a name of CSS
// Counter Styles 3, which matches ASCII case-insensitively (§ 2.1). The
// offsets of the index are from the start of the blob.
//
// Record (COUNTER_STYLE_RECORD_* in counter-styles.watpart): a 96-byte
// header, then its tables and strings. Every offset in a record is from the
// start of the record, so a record that an author rule makes in the heap has
// the same layout.
//   0 u32 size of the record
//   4 u8 system: 1 cyclic, 2 fixed, 3 symbolic, 4 alphabetic, 5 numeric,
//        6 additive
//   5 u8 algorithm: 0 the system's
//   6 u8 symbolic glyph: 0 none, 1 disc, 2 circle, 3 square,
//        4 disclosure-closed, 5 disclosure-open
//   7 u8 reserved
//   8 i32 first symbol value (fixed)
//  12 u32 symbol count, or additive tuple count
//  16 u32 symbol table: {u32 offset, u32 length} per symbol, or
//        {i32 weight, u32 offset, u32 length} per additive tuple
//  20 u32 range count, 0 for auto
//  24 u32 range table: {i32 lower, i32 upper} per range
//  28 name, 36 prefix, 44 suffix, 52 negative before, 60 negative after:
//        each {u32 offset, u32 length}
//  68 i32 pad length, 72 pad symbol {u32 offset, u32 length}
//  80 fallback name, 88 speak-as: each {u32 offset, u32 length}
export const COUNTER_STYLE_HEADER_SIZE = 96;
export const COUNTER_STYLE_SYSTEMS = Object.freeze({
  cyclic: 1, fixed: 2, symbolic: 3, alphabetic: 4, numeric: 5, additive: 6,
});
// The predefined symbolic counter styles (<symbolic-glyph>, § 6.3) keep the
// geometric marker of the engine when list-style-type names them.
export const COUNTER_STYLE_GLYPHS = Object.freeze({
  "disc": 1, "circle": 2, "square": 3, "disclosure-closed": 4, "disclosure-open": 5,
});
// § 6.3 leaves the symbols of the disclosure styles to the user agent: a
// character suitable for the open and closed states of a disclosure widget,
// such as U+25B8 for disclosure-closed and U+25BE for disclosure-open.
const DISCLOSURE_SYMBOLS = Object.freeze({
  "disclosure-closed": "\u25B8",
  "disclosure-open": "\u25BE",
});
const INTEGER_MIN = -0x80000000;
const INTEGER_MAX = 0x7fffffff;
const CSS_WIDE_KEYWORDS = new Set(["initial", "inherit", "unset", "revert", "revert-layer", "default"]);

// ---- CSS Syntax 3 § 4 tokenizer, over code points.

const isDigit = (c) => c >= 0x30 && c <= 0x39;
const isHex = (c) => isDigit(c) || (c >= 0x41 && c <= 0x46) || (c >= 0x61 && c <= 0x66);
const isLetter = (c) => (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a);
const isIdentStart = (c) => isLetter(c) || c >= 0x80 || c === 0x5f;
const isIdent = (c) => isIdentStart(c) || isDigit(c) || c === 0x2d;
const isWhitespace = (c) => c === 0x0a || c === 0x09 || c === 0x20;
const isNonPrintable = (c) => (c >= 0 && c <= 8) || c === 0x0b || (c >= 0x0e && c <= 0x1f) || c === 0x7f;

export function tokenizeCss(text) {
  const points = [...text.replace(/\r\n|\r|\f/g, "\n").replace(/\0/g, "\uFFFD")].map((c) => c.codePointAt(0));
  const at = (index) => (index < points.length ? points[index] : -1);
  const tokens = [];
  let position = 0;
  const validEscape = (first, second) => first === 0x5c && second !== 0x0a;
  const startsIdent = (index) => {
    const first = at(index);
    if (first === 0x2d) return isIdentStart(at(index + 1)) || at(index + 1) === 0x2d || validEscape(at(index + 1), at(index + 2));
    if (isIdentStart(first)) return true;
    return validEscape(first, at(index + 1));
  };
  const startsNumber = (index) => {
    const first = at(index);
    if (first === 0x2b || first === 0x2d) {
      return isDigit(at(index + 1)) || (at(index + 1) === 0x2e && isDigit(at(index + 2)));
    }
    if (first === 0x2e) return isDigit(at(index + 1));
    return isDigit(first);
  };
  const consumeEscape = () => {
    const c = at(position++);
    if (c === -1) return 0xfffd;
    if (!isHex(c)) return c;
    let digits = String.fromCodePoint(c);
    while (digits.length < 6 && isHex(at(position))) digits += String.fromCodePoint(at(position++));
    if (isWhitespace(at(position))) position++;
    const value = parseInt(digits, 16);
    return value === 0 || (value >= 0xd800 && value <= 0xdfff) || value > 0x10ffff ? 0xfffd : value;
  };
  const consumeName = () => {
    let name = "";
    for (;;) {
      const c = at(position);
      if (isIdent(c)) {
        name += String.fromCodePoint(c);
        position++;
      } else if (validEscape(c, at(position + 1))) {
        position++;
        name += String.fromCodePoint(consumeEscape());
      } else return name;
    }
  };
  const consumeNumber = () => {
    let repr = "";
    let integer = true;
    if (at(position) === 0x2b || at(position) === 0x2d) repr += String.fromCodePoint(at(position++));
    while (isDigit(at(position))) repr += String.fromCodePoint(at(position++));
    if (at(position) === 0x2e && isDigit(at(position + 1))) {
      integer = false;
      repr += "." + String.fromCodePoint(at(position + 1));
      position += 2;
      while (isDigit(at(position))) repr += String.fromCodePoint(at(position++));
    }
    const e = at(position);
    if ((e === 0x45 || e === 0x65) &&
      (isDigit(at(position + 1)) || ((at(position + 1) === 0x2b || at(position + 1) === 0x2d) && isDigit(at(position + 2))))) {
      integer = false;
      repr += "e";
      position++;
      if (!isDigit(at(position))) repr += String.fromCodePoint(at(position++));
      while (isDigit(at(position))) repr += String.fromCodePoint(at(position++));
    }
    return { value: Number(repr), integer };
  };
  const consumeString = (ending) => {
    let value = "";
    for (;;) {
      const c = at(position++);
      if (c === ending || c === -1) return { type: "string", value };
      if (c === 0x0a) {
        position--;
        return { type: "bad-string" };
      }
      if (c === 0x5c) {
        if (at(position) === -1) continue;
        if (at(position) === 0x0a) {
          position++;
          continue;
        }
        value += String.fromCodePoint(consumeEscape());
        continue;
      }
      value += String.fromCodePoint(c);
    }
  };
  const consumeUrl = () => {
    let value = "";
    while (isWhitespace(at(position))) position++;
    for (;;) {
      const c = at(position++);
      if (c === 0x29 || c === -1) return { type: "url", value };
      if (isWhitespace(c)) {
        while (isWhitespace(at(position))) position++;
        if (at(position) === 0x29 || at(position) === -1) {
          position++;
          return { type: "url", value };
        }
        return consumeBadUrl();
      }
      if (c === 0x22 || c === 0x27 || c === 0x28 || isNonPrintable(c)) return consumeBadUrl();
      if (c === 0x5c) {
        if (validEscape(c, at(position))) value += String.fromCodePoint(consumeEscape());
        else return consumeBadUrl();
        continue;
      }
      value += String.fromCodePoint(c);
    }
  };
  const consumeBadUrl = () => {
    for (;;) {
      const c = at(position++);
      if (c === 0x29 || c === -1) return { type: "bad-url" };
      if (validEscape(c, at(position))) consumeEscape();
    }
  };
  const consumeIdentLike = () => {
    const name = consumeName();
    if (name.toLowerCase() === "url" && at(position) === 0x28) {
      position++;
      let look = position;
      while (isWhitespace(at(look)) && isWhitespace(at(look + 1))) look++;
      const next = isWhitespace(at(look)) ? at(look + 1) : at(look);
      if (next === 0x22 || next === 0x27) return { type: "function", value: name };
      return consumeUrl();
    }
    if (at(position) === 0x28) {
      position++;
      return { type: "function", value: name };
    }
    return { type: "ident", value: name };
  };
  const consumeNumeric = () => {
    const number = consumeNumber();
    if (startsIdent(position)) return { type: "dimension", ...number, unit: consumeName() };
    if (at(position) === 0x25) {
      position++;
      return { type: "percentage", ...number };
    }
    return { type: "number", ...number };
  };
  while (position < points.length) {
    const c = at(position);
    if (c === 0x2f && at(position + 1) === 0x2a) {
      const end = points.indexOf(0x2a, position + 2);
      let close = end;
      while (close !== -1 && at(close + 1) !== 0x2f) close = points.indexOf(0x2a, close + 1);
      position = close === -1 ? points.length : close + 2;
      continue;
    }
    if (isWhitespace(c)) {
      while (isWhitespace(at(position))) position++;
      tokens.push({ type: "whitespace" });
      continue;
    }
    if (c === 0x22 || c === 0x27) {
      position++;
      tokens.push(consumeString(c));
      continue;
    }
    if (isDigit(c) || ((c === 0x2b || c === 0x2d || c === 0x2e) && startsNumber(position))) {
      tokens.push(consumeNumeric());
      continue;
    }
    if (c === 0x2d && at(position + 1) === 0x2d && at(position + 2) === 0x3e) {
      position += 3;
      tokens.push({ type: "cdc" });
      continue;
    }
    if (startsIdent(position)) {
      tokens.push(consumeIdentLike());
      continue;
    }
    if (c === 0x40 && startsIdent(position + 1)) {
      position++;
      tokens.push({ type: "at-keyword", value: consumeName() });
      continue;
    }
    if (c === 0x23 && (isIdent(at(position + 1)) || validEscape(at(position + 1), at(position + 2)))) {
      position++;
      tokens.push({ type: "hash", value: consumeName() });
      continue;
    }
    position++;
    const single = { 0x3a: ":", 0x3b: ";", 0x2c: ",", 0x5b: "[", 0x5d: "]", 0x28: "(", 0x29: ")", 0x7b: "{", 0x7d: "}" }[c];
    tokens.push(single ? { type: single } : { type: "delim", value: String.fromCodePoint(c) });
  }
  return tokens;
}

// ---- CSS Syntax 3 § 5: component values, rules and declarations.

const MIRROR = { "{": "}", "[": "]", "(": ")" };

function componentValues(tokens) {
  let index = 0;
  const consume = (ending) => {
    const values = [];
    while (index < tokens.length) {
      const token = tokens[index++];
      if (token.type === ending) return values;
      if (token.type in MIRROR) values.push({ type: "block", open: token.type, values: consume(MIRROR[token.type]) });
      else if (token.type === "function") values.push({ type: "function", name: token.value, values: consume(")") });
      else values.push(token);
    }
    return values;
  };
  return consume(null);
}

function declarations(values) {
  const result = [];
  let index = 0;
  while (index < values.length) {
    const value = values[index];
    if (value.type === "whitespace" || value.type === ";") {
      index++;
      continue;
    }
    const start = index;
    while (index < values.length && values[index].type !== ";") index++;
    if (value.type !== "ident") continue;
    const parts = values.slice(start + 1, index).filter((part) => part.type !== "whitespace");
    if (parts[0]?.type !== ":") continue;
    let body = parts.slice(1);
    const last = body.length - 1;
    if (last >= 1 && body[last].type === "ident" && body[last].value.toLowerCase() === "important" &&
      body[last - 1].type === "delim" && body[last - 1].value === "!") {
      body = body.slice(0, last - 1);
    }
    result.push({ name: value.value.toLowerCase(), values: body });
  }
  return result;
}

// ---- CSS Counter Styles 3 descriptor grammars (§ 3).

const isCustomIdent = (value) => value.type === "ident" && !CSS_WIDE_KEYWORDS.has(value.value.toLowerCase());
const isImage = (value) =>
  value.type === "url" ||
  (value.type === "function" &&
    /^(url|src|image|image-set|cross-fade|element|(repeating-)?(linear|radial|conic)-gradient)$/i.test(value.name));

// <counter-style-name>: a <custom-ident> other than none; a name of this
// specification is ASCII lowercased (§ 2.1).
function counterStyleName(value, specificationNames) {
  if (!isCustomIdent(value) || value.value.toLowerCase() === "none") return null;
  const lower = value.value.toLowerCase();
  return specificationNames.has(lower) ? lower : value.value;
}

// <symbol> = <string> | <image> | <custom-ident>.
function symbol(value) {
  if (value.type === "string") return { text: value.value };
  if (isCustomIdent(value)) return { text: value.value };
  if (isImage(value)) return { image: true };
  return null;
}

const integerOf = (value) => (value.type === "number" && value.integer ? value.value : null);
const clampInteger = (value) => Math.min(INTEGER_MAX, Math.max(INTEGER_MIN, value));

const DESCRIPTORS = {
  system(values, names) {
    if (values.length === 0 || values[0].type !== "ident") return null;
    const keyword = values[0].value.toLowerCase();
    if (keyword in COUNTER_STYLE_SYSTEMS && keyword !== "fixed") return values.length === 1 ? { system: keyword } : null;
    if (keyword === "fixed") {
      if (values.length === 1) return { system: "fixed", first: 1 };
      const first = values.length === 2 ? integerOf(values[1]) : null;
      return first === null ? null : { system: "fixed", first: clampInteger(first) };
    }
    if (keyword === "extends" && values.length === 2) {
      const name = counterStyleName(values[1], names);
      return name === null ? null : { system: "extends", extends: name };
    }
    return null;
  },
  symbols(values) {
    if (values.length === 0) return null;
    const symbols = values.map(symbol);
    return symbols.includes(null) ? null : symbols;
  },
  "additive-symbols"(values) {
    const tuples = [];
    let tuple = [];
    for (const value of [...values, { type: "," }]) {
      if (value.type !== ",") {
        tuple.push(value);
        continue;
      }
      if (tuple.length !== 2) return null;
      const weightFirst = integerOf(tuple[0]) !== null;
      const weight = integerOf(weightFirst ? tuple[0] : tuple[1]);
      const tupleSymbol = symbol(weightFirst ? tuple[1] : tuple[0]);
      if (weight === null || weight < 0 || tupleSymbol === null) return null;
      if (tuples.length && weight >= tuples[tuples.length - 1].weight) return null;
      tuples.push({ weight: clampInteger(weight), symbol: tupleSymbol });
      tuple = [];
    }
    return tuples;
  },
  negative(values) {
    if (values.length < 1 || values.length > 2) return null;
    const symbols = values.map(symbol);
    return symbols.includes(null) ? null : symbols;
  },
  prefix: (values) => (values.length === 1 ? symbol(values[0]) : null),
  suffix: (values) => (values.length === 1 ? symbol(values[0]) : null),
  range(values) {
    if (values.length === 1 && values[0].type === "ident" && values[0].value.toLowerCase() === "auto") return "auto";
    const ranges = [];
    let bounds = [];
    for (const value of [...values, { type: "," }]) {
      if (value.type !== ",") {
        bounds.push(value);
        continue;
      }
      if (bounds.length !== 2) return null;
      const infinite = (bound) => bound.type === "ident" && bound.value.toLowerCase() === "infinite";
      const lower = infinite(bounds[0]) ? -Infinity : integerOf(bounds[0]);
      const upper = infinite(bounds[1]) ? Infinity : integerOf(bounds[1]);
      if (lower === null || upper === null || lower > upper) return null;
      ranges.push([clampInteger(lower), clampInteger(upper)]);
      bounds = [];
    }
    return ranges;
  },
  pad(values) {
    if (values.length !== 2) return null;
    const lengthFirst = integerOf(values[0]) !== null;
    const length = integerOf(lengthFirst ? values[0] : values[1]);
    const padSymbol = symbol(lengthFirst ? values[1] : values[0]);
    if (length === null || length < 0 || padSymbol === null) return null;
    return { length: clampInteger(length), symbol: padSymbol };
  },
  fallback: (values, names) => (values.length === 1 ? counterStyleName(values[0], names) : null),
  "speak-as"(values, names) {
    if (values.length !== 1 || values[0].type !== "ident") return null;
    const keyword = values[0].value.toLowerCase();
    if (["auto", "bullets", "numbers", "words", "spell-out"].includes(keyword)) return keyword;
    return counterStyleName(values[0], names);
  },
};

// The @counter-style rules of a style sheet: for each, its name and the last
// valid value of each descriptor (§ 3).
export function parseCounterStyleRules(text, specificationNames) {
  const rules = [];
  const values = componentValues(tokenizeCss(text));
  let index = 0;
  while (index < values.length) {
    const value = values[index++];
    if (value.type !== "at-keyword" || value.value.toLowerCase() !== "counter-style") continue;
    const prelude = [];
    while (index < values.length && !(values[index].type === "block" && values[index].open === "{")) {
      prelude.push(values[index++]);
    }
    const block = values[index++];
    const nameParts = prelude.filter((part) => part.type !== "whitespace");
    if (!block || nameParts.length !== 1) continue;
    const name = counterStyleName(nameParts[0], specificationNames);
    if (name === null) continue;
    const descriptors = {};
    for (const declaration of declarations(block.values)) {
      const parse = DESCRIPTORS[declaration.name];
      if (!parse) continue;
      const parsed = parse(declaration.values, specificationNames);
      if (parsed !== null) descriptors[declaration.name] = parsed;
    }
    rules.push({ name, descriptors });
  }
  return rules;
}

// The counter style of each rule (§ 3.1-3.9): the initial value of each
// omitted descriptor, or the extended style's for `system: extends`. A rule
// whose symbols do not meet its system's minimum, or with an image symbol,
// defines no counter style; the generator fails, as for every other input
// that the records cannot hold.
export function resolveCounterStyles(rules) {
  const byName = new Map(rules.map((rule) => [rule.name, rule]));
  const resolved = new Map();
  const resolve = (name, visiting) => {
    if (resolved.has(name)) return resolved.get(name);
    const rule = byName.get(name);
    if (!rule) throw new Error(`Counter style ${name} has no rule`);
    if (visiting.has(name)) throw new Error(`Counter style ${name} extends itself`);
    const descriptors = { ...rule.descriptors };
    if (descriptors.system === undefined) descriptors.system = { system: "symbolic" };
    if (descriptors.system.system === "extends") {
      if (descriptors.symbols || descriptors["additive-symbols"]) {
        throw new Error(`Counter style ${name} extends ${descriptors.system.extends} and gives symbols`);
      }
      const base = resolve(descriptors.system.extends, new Set([...visiting, name]));
      const style = { ...base, name };
      for (const key of ["negative", "prefix", "suffix", "range", "pad", "fallback", "speak-as"]) {
        if (descriptors[key] !== undefined) style[key] = descriptors[key];
      }
      resolved.set(name, style);
      return style;
    }
    const system = descriptors.system.system;
    const symbols = descriptors.symbols ?? (DISCLOSURE_SYMBOLS[name] ? [{ text: DISCLOSURE_SYMBOLS[name] }] : undefined);
    const additive = descriptors["additive-symbols"];
    const minimum = system === "alphabetic" || system === "numeric" ? 2 : 1;
    if (system === "additive" ? !(additive?.length >= 1) : !(symbols?.length >= minimum)) {
      throw new Error(`Counter style ${name} gives fewer symbols than the ${system} system requires`);
    }
    if ([...(symbols ?? []), ...(additive ?? []).map((tuple) => tuple.symbol)].some((entry) => entry.image)) {
      throw new Error(`Counter style ${name} has an image symbol`);
    }
    const style = {
      name,
      system,
      first: descriptors.system.first ?? 1,
      symbols: system === "additive" ? undefined : symbols,
      additive: system === "additive" ? additive : undefined,
      negative: descriptors.negative ?? [{ text: "-" }],
      prefix: descriptors.prefix ?? { text: "" },
      suffix: descriptors.suffix ?? { text: ". " },
      range: descriptors.range ?? "auto",
      pad: descriptors.pad ?? { length: 0, symbol: { text: "" } },
      fallback: descriptors.fallback ?? "decimal",
      "speak-as": descriptors["speak-as"] ?? "auto",
    };
    resolved.set(name, style);
    return style;
  };
  return rules.map((rule) => resolve(rule.name, new Set()));
}

// ---- encoding

const encoder = new TextEncoder();

function encodeRecord(style) {
  const strings = [];
  let tail = COUNTER_STYLE_HEADER_SIZE;
  const tables = [];
  const reserve = (bytes) => {
    const offset = tail;
    tail += bytes;
    return offset;
  };
  const symbols = style.additive ?? style.symbols;
  const entrySize = style.additive ? 12 : 8;
  const symbolTable = reserve(symbols.length * entrySize);
  const ranges = style.range === "auto" ? [] : style.range;
  const rangeTable = reserve(ranges.length * 8);
  const text = (value) => {
    const bytes = encoder.encode(value);
    const offset = tail;
    tail += bytes.length;
    strings.push({ offset, bytes });
    return [offset, bytes.length];
  };
  const fields = {
    name: text(style.name),
    prefix: text(style.prefix.text),
    suffix: text(style.suffix.text),
    negativeBefore: text(style.negative[0].text),
    negativeAfter: text(style.negative[1]?.text ?? ""),
    pad: text(style.pad.symbol.text),
    fallback: text(style.fallback),
    speakAs: text(style["speak-as"] === "auto" ? "" : style["speak-as"]),
  };
  for (const entry of symbols) {
    tables.push(style.additive ? [entry.weight, ...text(entry.symbol.text)] : text(entry.text));
  }
  const size = (tail + 3) & ~3;
  const bytes = new Uint8Array(size);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, size, true);
  view.setUint8(4, COUNTER_STYLE_SYSTEMS[style.system]);
  view.setUint8(5, style.algorithm ?? 0);
  view.setUint8(6, COUNTER_STYLE_GLYPHS[style.name] ?? 0);
  view.setInt32(8, style.first, true);
  view.setUint32(12, symbols.length, true);
  view.setUint32(16, symbolTable, true);
  view.setUint32(20, ranges.length, true);
  view.setUint32(24, rangeTable, true);
  const pair = (at, [offset, length]) => {
    view.setUint32(at, offset, true);
    view.setUint32(at + 4, length, true);
  };
  pair(28, fields.name);
  pair(36, fields.prefix);
  pair(44, fields.suffix);
  pair(52, fields.negativeBefore);
  pair(60, fields.negativeAfter);
  view.setInt32(68, style.pad.length, true);
  pair(72, fields.pad);
  pair(80, fields.fallback);
  pair(88, fields.speakAs);
  tables.forEach((entry, index) => {
    if (style.additive) {
      view.setInt32(symbolTable + index * 12, entry[0], true);
      pair(symbolTable + index * 12 + 4, [entry[1], entry[2]]);
    } else pair(symbolTable + index * 8, entry);
  });
  ranges.forEach(([lower, upper], index) => {
    view.setInt32(rangeTable + index * 8, lower, true);
    view.setInt32(rangeTable + index * 8 + 4, upper, true);
  });
  for (const { offset, bytes: stringBytes } of strings) bytes.set(stringBytes, offset);
  return bytes;
}

const compareBytes = (left, right) => {
  for (let index = 0; index < Math.min(left.length, right.length); index++) {
    if (left[index] !== right[index]) return left[index] - right[index];
  }
  return left.length - right.length;
};

// The algorithm byte of the styles that CSS Counter Styles 3 § 7 defines in
// prose (counter-styles.watpart, $counterStyleComplex).
export const COUNTER_STYLE_ALGORITHMS = Object.freeze({
  simpChinese: 1, simpChineseFormal: 2, tradChinese: 3, tradChineseFormal: 4, ethiopicNumeric: 5, nkoOrdinal: 6,
});
const symbolList = (text) => [...text].map((character) => ({ text: character }));
const complexStyle = (name, algorithm, symbols, descriptors) => ({
  name,
  system: "numeric",
  algorithm,
  first: 1,
  symbols: symbolList(symbols),
  negative: [{ text: "-" }],
  prefix: { text: "" },
  suffix: { text: ". " },
  range: "auto",
  pad: { length: 0, symbol: { text: "" } },
  fallback: "decimal",
  "speak-as": "numbers",
  ...descriptors,
});
// § 7.1.1.3: the Chinese longhand styles, their digits 0-9 then the tens,
// hundreds and thousands digit markers; suffix U+3001, fallback
// cjk-decimal, range -9999 9999 and the negative sign of the table. § 7.2:
// ethiopic-numeric, its units 1-9, its tens 10-90, then U+137B and U+137C;
// range 1 infinite and suffix "/ ".
const chinese = (name, algorithm, symbols, negative) =>
  complexStyle(name, algorithm, symbols, {
    negative: [{ text: negative }],
    suffix: { text: "\u3001" },
    range: [[-9999, 9999]],
    fallback: "cjk-decimal",
  });
const COMPLEX_STYLES = [
  chinese("simp-chinese", COUNTER_STYLE_ALGORITHMS.simpChinese, "零一二三四五六七八九十百千", "负"),
  chinese("simp-chinese-formal", COUNTER_STYLE_ALGORITHMS.simpChineseFormal, "零壹贰叁肆伍陆柒捌玖拾佰仟", "负"),
  chinese("trad-chinese", COUNTER_STYLE_ALGORITHMS.tradChinese, "零一二三四五六七八九十百千", "負"),
  chinese("trad-chinese-formal", COUNTER_STYLE_ALGORITHMS.tradChineseFormal, "零壹貳參肆伍陸柒捌玖拾佰仟", "負"),
  complexStyle("ethiopic-numeric", COUNTER_STYLE_ALGORITHMS.ethiopicNumeric,
    "\u1369\u136A\u136B\u136C\u136D\u136E\u136F\u1370\u1371\u1372\u1373\u1374\u1375\u1376\u1377\u1378\u1379\u137A\u137B\u137C", {
      range: [[1, INTEGER_MAX]],
      suffix: { text: "/ " },
    }),
];

// § 7.1: the legacy value aliases of the longhand East Asian styles, which
// parse as the style they name (CSS Cascade 5 § 4.1.1). The specification
// spells the Korean one korean-hangul-format; the name of the style is
// korean-hangul-formal.
export const COUNTER_STYLE_ALIASES = Object.freeze({
  "japanese-informal": "japanese",
  "korean-hangul-formal": "korean-hangul",
  "korean-hanja-informal": "korean-hanja",
  "simp-chinese-informal": "simp-chinese",
  "trad-chinese-informal": "trad-chinese",
  "cjk-ideographic": "trad-chinese",
});

// The predefined counter styles: the rules of CSS Counter Styles 3, then the
// rules of Ready-made Counter Styles (§ 8) of a name that CSS Counter
// Styles 3 does not define, with the specification's aliases. The names of
// CSS Counter Styles 3 match ASCII case-insensitively (§ 2.1).
export function generateCounterStyles(specificationText, readyMadeText) {
  const specificationNames = new Set(
    [...specificationText.matchAll(/@counter-style\s+([a-z][a-z0-9-]*)/g)].map((match) => match[1]),
  );
  for (const alias of Object.keys(COUNTER_STYLE_ALIASES)) specificationNames.add(alias);
  const readyMade = parseCounterStyleRules(readyMadeText, specificationNames)
    .filter((rule) => !specificationNames.has(rule.name));
  const styles = [
    ...resolveCounterStyles([...parseCounterStyleRules(specificationText, specificationNames), ...readyMade]),
    ...COMPLEX_STYLES,
  ];
  const nko = styles.find((style) => style.name === "nko-ordinal");
  nko.algorithm = COUNTER_STYLE_ALGORITHMS.nkoOrdinal;
  nko.symbols = [...nko.symbols, { text: "\u0307" }, { text: "\u0323" }];
  for (const style of COMPLEX_STYLES) specificationNames.add(style.name);
  const records = styles.map(encodeRecord);
  const recordOf = new Map(styles.map((style, index) => [style.name, index]));
  const entries = styles.map((style, index) => ({
    name: encoder.encode(style.name),
    record: index,
    flags: specificationNames.has(style.name) ? 1 : 0,
  }));
  for (const [alias, target] of Object.entries(COUNTER_STYLE_ALIASES)) {
    if (recordOf.has(target)) entries.push({ name: encoder.encode(alias), record: recordOf.get(target), flags: 1 });
  }
  for (const entry of entries) {
    if (!/^[a-z0-9-]+$/.test(new TextDecoder().decode(entry.name))) {
      throw new Error(`Counter style name outside lowercase ASCII: ${new TextDecoder().decode(entry.name)}`);
    }
  }
  entries.sort((left, right) => compareBytes(left.name, right.name));
  const indexSize = 4 + entries.length * 16;
  const nameBytes = [];
  const recordOffsets = [];
  let offset = indexSize;
  for (const entry of entries) {
    entry.nameOffset = offset + nameBytes.length;
    nameBytes.push(...entry.name);
  }
  offset += (nameBytes.length + 3) & ~3;
  for (const record of records) {
    recordOffsets.push(offset);
    offset += record.length;
  }
  const bytes = new Uint8Array(offset);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, entries.length, true);
  entries.forEach((entry, index) => {
    view.setUint32(4 + index * 16, entry.nameOffset, true);
    view.setUint32(8 + index * 16, entry.name.length, true);
    view.setUint32(12 + index * 16, recordOffsets[entry.record], true);
    view.setUint32(16 + index * 16, entry.flags, true);
  });
  bytes.set(nameBytes, indexSize);
  records.forEach((record, index) => bytes.set(record, recordOffsets[index]));
  const rows = [];
  for (let start = 0; start < bytes.length; start += 64) {
    rows.push('    "' + [...bytes.subarray(start, start + 64)].map((byte) => "\\" + byte.toString(16).padStart(2, "0")).join("") + '"');
  }
  const decimal = styles.findIndex((style) => style.name === "decimal");
  if (decimal < 0) throw new Error("The counter style rules define no decimal");
  return `  ;; Generated by core/tools/generate-counter-styles.js from
  ;; core/data/w3c/css-counter-styles-3.css and ready-made-counter-styles.css:
  ;; ${entries.length} names and ${records.length} counter style records, ${bytes.length} bytes; passive,
  ;; lazy, instance-owned.
  (global $counterStyleBase (mut i32) (i32.const 0))
  (global $counterStyleNameCount i32 (i32.const ${entries.length}))
  (global $counterStyleDecimalOffset i32 (i32.const ${recordOffsets[decimal]}))
  (data $counterStyleData
${rows.join("\n")})
  (func $counterStyleEnsure
    (if (i32.eqz (global.get $counterStyleBase))
      (then
        (global.set $counterStyleBase (call $allocate (i32.const ${bytes.length})))
        (memory.init $counterStyleData (global.get $counterStyleBase) (i32.const 0) (i32.const ${bytes.length}))
        (data.drop $counterStyleData))))
`;
}

export async function writeCounterStyles(check = false) {
  const read = (name) => Deno.readTextFile(new URL(`../data/w3c/${name}`, import.meta.url));
  await updateGeneratedFile(
    new URL("../dom/counter-styles.generated.watpart", import.meta.url),
    generateCounterStyles(await read("css-counter-styles-3.css"), await read("ready-made-counter-styles.css")),
    check,
  );
}
