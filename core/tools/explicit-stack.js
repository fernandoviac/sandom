// The explicit frame stack of the renderer core's recursive call cycles.
//
// A recursive call cycle of the WAT source (a strongly connected component of
// the call graph, for example the layout functions) uses one native frame per
// call. The native stack of a WebAssembly host is small (about 1 MB in V8), so
// a deep element tree exceeded it. This transform bounds the native stack and
// keeps the algorithms: the functions of a selected cycle run as written until
// a call of the cycle would nest past FRAME_STACK_LIMIT native frames. Then:
//
// 1. Unwind. The call site stores the callee and its arguments, sets the sign
//    bit of $frameStackMode and does not call. Each function of the cycle on
//    the native stack stores its locals and the number of its call site (its
//    resume point) in a frame on the frame stack, a growable block of linear
//    memory, and returns. The driver ($frameStackRun) gets control back with
//    an empty native stack, pushes a segment marker (the function at the base
//    of the stored frames and their count) and calls the deferred callee as
//    the base of a new segment.
// 2. Resume. When a segment's base returns and a marker is below it, the
//    driver sets the sign bit of $frameStackMode and calls the marker's base
//    function. Each function loads its frame, skips its statements up to its
//    resume point and calls the next function again, until the frame that
//    deferred the call takes the result of the deferred call and continues as
//    normal.
//
// The transform changes only the functions of a selected cycle and the calls
// into the cycle from other functions (they call the cycle's entry, which
// starts the driver). The rest of the source is byte for byte the same.
//
// The source of a cycle function obeys three rules, which the transform
// checks; a violation stops the build with the function's name:
// - each call of the cycle is folded, `(call $f arg ...)`, with one operand
//   per parameter, and no operand holds another call of the cycle;
// - an operand evaluated before a call of the cycle in the same statement
//   reads only locals, constants and immutable globals (a resumed frame
//   evaluates it again, after the call's effects on memory);
// - control flow is folded (`block`, `loop` and `if` forms, not `end`).

const SEQUENCE_HEADS = new Set(["block", "loop", "then", "else"]);
const HEADER_HEADS = new Set(["export", "import", "type", "param", "result", "local"]);
const VALUE_TYPES = new Set(["i32", "i64", "f32", "f64", "v128"]);
const SLOT_BYTES = { i32: 8, i64: 8, f32: 8, f64: 8, v128: 16 };
const PURE_OPERATION = new RegExp(
  "^(local\\.get|select|(i32|i64|f32|f64)\\.(const|add|sub|mul|div|div_s|div_u|rem_s|rem_u|and|or|xor|shl|" +
    "shr_s|shr_u|rotl|rotr|eq|ne|eqz|lt|lt_s|lt_u|gt|gt_s|gt_u|le|le_s|le_u|ge|ge_s|ge_u|clz|ctz|popcnt|abs|" +
    "neg|ceil|floor|trunc|nearest|sqrt|min|max|copysign|wrap_i64|extend_i32_s|extend_i32_u|extend8_s|" +
    "extend16_s|extend32_s|trunc_f32_s|trunc_f32_u|trunc_f64_s|trunc_f64_u|trunc_sat_f32_s|trunc_sat_f32_u|" +
    "trunc_sat_f64_s|trunc_sat_f64_u|convert_i32_s|convert_i32_u|convert_i64_s|convert_i64_u|demote_f64|" +
    "promote_f32|reinterpret_f32|reinterpret_f64|reinterpret_i32|reinterpret_i64))$",
);

export const FRAME_STACK_LIMIT = 128;

// ---- Reading WAT ----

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

// The forms of a source as trees. A list is { items, start, end, head }, an
// atom { atom: text, start, end }; `end` is the index after the form.
function parseForms(source) {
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

function walk(node, visit) {
  if (node.atom !== undefined) return;
  visit(node);
  for (const item of node.items) walk(item, visit);
}

function typesOf(list) {
  // (param $name type) or (param type ...); the same for result and local.
  const named = list.items[1]?.atom?.startsWith("$");
  if (named) return [{ name: list.items[1].atom, type: list.items[2].atom }];
  return list.items.slice(1).map((item) => ({ name: null, type: item.atom }));
}

function functionInfo(node, record) {
  const name = node.items[1]?.atom?.startsWith("$") ? node.items[1].atom : null;
  const params = [];
  const results = [];
  const locals = [];
  let exported = false;
  let first = name === null ? 1 : 2;
  let lastHeader = null;
  for (; first < node.items.length; first += 1) {
    const item = node.items[first];
    if (item.atom !== undefined || !HEADER_HEADS.has(item.head)) break;
    lastHeader = item;
    if (item.head === "export") exported = true;
    if (item.head === "param") params.push(...typesOf(item));
    if (item.head === "result") results.push(...item.items.slice(1).map((type) => type.atom));
    if (item.head === "local") locals.push(...typesOf(item));
  }
  return { name, node, record, params, results, locals, exported, first, lastHeader };
}

// ---- The call graph ----

function calleesOf(node) {
  const callees = [];
  walk(node, (list) => {
    list.items.forEach((item, index) => {
      if ((item.atom === "call" || item.atom === "return_call") && list.items[index + 1]?.atom?.startsWith("$")) {
        callees.push({ name: list.items[index + 1].atom, kind: item.atom, list, index });
      }
    });
  });
  return callees;
}

// Tarjan's strongly connected components, without recursion.
function stronglyConnected(names, edges) {
  const index = new Map();
  const low = new Map();
  const onStack = new Set();
  const stack = [];
  const components = [];
  let counter = 0;
  for (const root of names) {
    if (index.has(root)) continue;
    const work = [{ name: root, next: 0 }];
    index.set(root, counter);
    low.set(root, counter);
    counter += 1;
    stack.push(root);
    onStack.add(root);
    while (work.length > 0) {
      const frame = work[work.length - 1];
      const targets = edges.get(frame.name);
      if (frame.next < targets.length) {
        const target = targets[frame.next];
        frame.next += 1;
        if (!index.has(target)) {
          index.set(target, counter);
          low.set(target, counter);
          counter += 1;
          stack.push(target);
          onStack.add(target);
          work.push({ name: target, next: 0 });
        } else if (onStack.has(target)) {
          low.set(frame.name, Math.min(low.get(frame.name), index.get(target)));
        }
        continue;
      }
      work.pop();
      if (work.length > 0) {
        const parent = work[work.length - 1].name;
        low.set(parent, Math.min(low.get(parent), low.get(frame.name)));
      }
      if (low.get(frame.name) === index.get(frame.name)) {
        const component = [];
        let member;
        do {
          member = stack.pop();
          onStack.delete(member);
          component.push(member);
        } while (member !== frame.name);
        components.push(component);
      }
    }
  }
  return components;
}

// ---- Generated WAT pieces ----

function zero(type) {
  return type === "v128" ? "(v128.const i64x2 0 0)" : `(${type}.const 0)`;
}

function encode(type, value) {
  if (type === "i32") return `(i64.extend_i32_u ${value})`;
  if (type === "f32") return `(i64.extend_i32_u (i32.reinterpret_f32 ${value}))`;
  if (type === "f64") return `(i64.reinterpret_f64 ${value})`;
  return value;
}

function decode(type, value) {
  if (type === "i32") return `(i32.wrap_i64 ${value})`;
  if (type === "f32") return `(f32.reinterpret_i32 (i32.wrap_i64 ${value}))`;
  if (type === "f64") return `(f64.reinterpret_i64 ${value})`;
  return value;
}

function capitalized(type) {
  return type[0].toUpperCase() + type.slice(1);
}

function resumeIn(low, high) {
  if (low === high) return `(i32.eq (local.get $frameStackResume) (i32.const ${low}))`;
  return `(i32.lt_u (i32.sub (local.get $frameStackResume) (i32.const ${low})) (i32.const ${high - low + 1}))`;
}

// One global, $frameStackMode, holds the room left before the segment limit
// (the limit less the native depth of the cycle in the segment). Its sign
// bit marks rewinding at a statement or a call site, and unwinding after a
// call returns; the two never hold at once.
const MODE_SIGN = 0x80000000;
const REWINDING = "(i32.lt_s (global.get $frameStackMode) (i32.const 0))";
const NOT_REWINDING = "(i32.ge_s (global.get $frameStackMode) (i32.const 0))";
const ROOM_DOWN = "(global.set $frameStackMode (i32.sub (global.get $frameStackMode) (i32.const 1)))";
const ROOM_UP = "(global.set $frameStackMode (i32.add (global.get $frameStackMode) (i32.const 1)))";

// ---- Transforming one function of a cycle ----

class CycleFunction {
  constructor(info, source, members, functions, immutableGlobals, limit) {
    this.info = info;
    this.source = source;
    this.members = members;
    this.functions = functions;
    this.immutableGlobals = immutableGlobals;
    this.limit = limit;
    this.sites = [];
    this.argumentTemps = new Map();
  }

  // The number of values that a folded operand pushes: a call of a
  // function with several results pushes them all.
  arity(node) {
    if (node.head === "call") return this.functions.get(node.items[1]?.atom)?.results.length ?? 1;
    if (node.head === "block" || node.head === "if") {
      return node.items.filter((item) => item.head === "result").reduce((sum, item) => sum + item.items.length - 1, 0);
    }
    return 1;
  }

  fail(message, node) {
    const line = this.source.slice(0, node?.start ?? this.info.node.start).split("\n").length;
    throw new Error(`Explicit frame stack: ${this.info.name} (component ${this.info.record.component}, line ${line}): ${message}`);
  }

  isSite(node) {
    return node.atom === undefined && node.head === "call" && this.members.has(node.items[1]?.atom);
  }

  // Numbers the call sites in source order and records the range of site
  // numbers that each list holds.
  number(node) {
    if (node.atom !== undefined) return;
    if (this.isSite(node)) {
      const callee = this.members.get(node.items[1].atom);
      const operands = node.items.slice(2);
      if (
        operands.some((item) => item.atom !== undefined) ||
        operands.reduce((sum, item) => sum + this.arity(item), 0) !== callee.params.length
      ) {
        this.fail(`the call of ${callee.name} is not folded with one operand value per parameter`, node);
      }
      for (const operand of operands) {
        walk(operand, (list) => {
          if (this.isSite(list)) this.fail(`an operand of the call of ${callee.name} calls the cycle`, list);
        });
      }
      this.sites.push({ node, callee });
      node.siteLow = node.siteHigh = this.sites.length;
      return;
    }
    node.items.forEach((item, index) => {
      if (index > 0 && ["end", "else", "then", "block", "loop", "if"].includes(item.atom)) {
        this.fail(`unfolded control flow (${item.atom})`, item);
      }
      if (item.atom === "return_call" && this.members.has(node.items[index + 1]?.atom)) {
        this.fail("a tail call of the cycle", node);
      }
      this.number(item);
      if (item.siteLow !== undefined) {
        node.siteLow ??= item.siteLow;
        node.siteHigh = item.siteHigh;
      }
    });
  }

  isPure(node) {
    if (node.atom !== undefined) return true;
    if (node.head === "global.get") return this.immutableGlobals.has(node.items[1]?.atom);
    if (!PURE_OPERATION.test(node.head ?? "")) return false;
    return node.items.slice(1).every((item) => this.isPure(item));
  }

  // The operands that an expression evaluates before its call of the cycle.
  checkOperands(node) {
    if (node.atom !== undefined || node.siteLow === undefined || this.isSite(node)) return;
    if (SEQUENCE_HEADS.has(node.head)) {
      for (const item of node.items) this.checkOperands(item);
      return;
    }
    if (node.head === "if") {
      for (const item of node.items) this.checkOperands(item);
      return;
    }
    const index = node.items.findIndex((item) => item.siteLow !== undefined);
    if (node.items.slice(index + 1).some((item) => item.siteLow !== undefined)) {
      this.fail(`one ${node.head} expression holds two calls of the cycle`, node);
    }
    for (const operand of node.items.slice(1, index)) {
      if (!this.isPure(operand)) {
        this.fail(`an operand before the call of the cycle in ${node.head} reads more than locals and constants`, operand);
      }
    }
    this.checkOperands(node.items[index]);
  }

  temp(map, prefix, type, ordinal) {
    const key = `${type}:${ordinal}`;
    if (!map.has(key)) map.set(key, { name: `$frameStack${prefix}${capitalized(type)}${ordinal}`, type });
    return map.get(key).name;
  }

  emit(node) {
    if (node.atom !== undefined || node.siteLow === undefined) return this.source.slice(node.start, node.end);
    if (this.isSite(node)) return this.emitSite(node);
    if (node.head === "block" || node.head === "loop") {
      return this.emitSequence(node, firstInstruction(node), resultArity(node));
    }
    if (node.head === "if") return this.emitIf(node);
    let text = "";
    let at = node.start;
    for (const item of node.items) {
      text += this.source.slice(at, item.start) + this.emit(item);
      at = item.end;
    }
    return text + this.source.slice(at, node.end);
  }

  // The instructions of a sequence. While resuming, a statement before the
  // resume point is skipped: a run of statements without a call of the cycle
  // is skipped as one, and a statement with calls runs only if it holds the
  // resume point. The instructions that push the `results` values of a
  // sequence with a result are never skipped: they follow the resume point.
  emitInstructions(items, results) {
    let tailStart = items.length;
    for (let needed = results; needed > 0 && tailStart > 0;) {
      tailStart -= 1;
      if (items[tailStart].siteLow !== undefined) break;
      needed -= this.arity(items[tailStart]);
    }
    let text = "";
    for (let index = 0; index < items.length; index += 1) {
      const item = items[index];
      if (index > 0) text += this.source.slice(items[index - 1].end, item.start);
      if (index >= tailStart) {
        text += this.emit(item);
      } else if (item.siteLow === undefined) {
        let last = index;
        while (last + 1 < tailStart && items[last + 1].siteLow === undefined) last += 1;
        text += `(if ${NOT_REWINDING} (then ${this.source.slice(item.start, items[last].end)}))`;
        index = last;
      } else {
        // A call with several results can be followed by operand-free
        // `local.set`s that store them; they belong to its statement.
        let last = index;
        while (last + 1 < tailStart && isStackConsumer(items[last + 1])) last += 1;
        const consumers = this.source.slice(item.end, items[last].end);
        text += `(if (i32.or ${NOT_REWINDING} ${resumeIn(item.siteLow, item.siteHigh)}) (then ${this.emit(item)}${consumers}))`;
        index = last;
      }
    }
    return text;
  }

  emitSequence(node, first, results) {
    const items = node.items.slice(first);
    return this.source.slice(node.start, items[0].start) + this.emitInstructions(items, results) +
      this.source.slice(items[items.length - 1].end, node.end);
  }

  // While resuming, an `if` takes the branch that holds the resume point
  // without evaluating its condition, unless the condition holds it.
  emitIf(node) {
    const results = resultArity(node);
    const conditions = node.items.filter((item, index) =>
      index > 0 && item.atom === undefined && !["then", "else", "result", "param", "type"].includes(item.head)
    );
    if (conditions.length !== 1) this.fail("an if without one folded condition", node);
    const [condition] = conditions;
    const thenBranch = node.items.find((item) => item.head === "then");
    const branch = thenBranch?.siteLow === undefined
      ? "(i32.const 0)"
      : resumeIn(thenBranch.siteLow, thenBranch.siteHigh);
    let text = "";
    let at = node.start;
    for (const item of node.items) {
      text += this.source.slice(at, item.start);
      if (item === condition) {
        const resuming = condition.siteLow === undefined
          ? REWINDING
          : `(i32.and ${REWINDING} (i32.ne (local.get $frameStackResume) (i32.const ${condition.siteLow})))`;
        text += `(if (result i32) ${resuming} (then ${branch}) (else ${this.emit(condition)}))`;
      } else if ((item.head === "then" || item.head === "else") && item.siteLow !== undefined) {
        text += this.emitSequence(item, 1, results);
      } else {
        text += this.source.slice(item.start, item.end);
      }
      at = item.end;
    }
    return text + this.source.slice(at, node.end);
  }

  // Stores the operand values of a deferred call in the argument globals,
  // in order. An operand with several values goes through temporaries,
  // which take its values last to first.
  operandStores(operands, callee) {
    let text = "";
    let next = 0;
    const counts = {};
    for (const operand of operands) {
      const count = this.arity(operand);
      const source = this.source.slice(operand.start, operand.end);
      if (count === 1) {
        text += ` (global.set $frameStackArgument${next} ${encode(callee.params[next].type, source)})`;
      } else {
        const names = callee.params.slice(next, next + count).map(({ type }) => {
          counts[type] = (counts[type] ?? 0) + 1;
          return this.temp(this.argumentTemps, "Argument", type, counts[type] - 1);
        });
        text += ` ${source}${[...names].reverse().map((name) => ` (local.set ${name})`).join("")}` +
          names.map((name, index) =>
            ` (global.set $frameStackArgument${next + index} ${encode(callee.params[next + index].type, `(local.get ${name})`)})`
          ).join("");
      }
      next += count;
    }
    return text;
  }

  // A call of the cycle. While rewinding, it calls its callee again with
  // zero operands (the callee loads its frame), or, in the frame that
  // deferred the call, clears the sign bit and takes the stored results.
  // Otherwise, with room left, it calls with its operands in place; at
  // room 0 it stores the callee and its operands and starts an unwind.
  // After it, an unwind stores this frame.
  emitSite(node) {
    const site = this.sites.findIndex((entry) => entry.node === node) + 1;
    const { callee } = this.sites[site - 1];
    if (callee.params.some(({ type }) => type === "v128")) {
      this.fail(`the call of ${callee.name} passes a v128 operand`, node);
    }
    const operands = node.items.slice(2);
    const operandText = operands.map((operand) => ` ${this.source.slice(operand.start, operand.end)}`).join("");
    const zeros = callee.params.map(({ type }) => ` ${zero(type)}`).join("");
    const resultZeros = callee.results.map((type) => ` ${zero(type)}`).join("");
    const storedResults = callee.results.map((type, index) =>
      ` ${decode(type, `(global.get $frameStackResult${index})`)}`
    ).join("");
    const resultType = callee.results.length === 0 ? "" : ` (result ${callee.results.join(" ")})`;
    return `(block${resultType}\n` +
      `      (if${resultType} ${REWINDING}\n` +
      `        (then\n` +
      `          (if${resultType} (global.get $frameStackFramesLeft)\n` +
      `            (then ${ROOM_DOWN} (call ${callee.name}${zeros}) ${ROOM_UP})\n` +
      `            (else (global.set $frameStackMode (i32.and (global.get $frameStackMode) (i32.const ${MODE_SIGN - 1})))` +
      `${storedResults})))\n` +
      `        (else\n` +
      `          (if${resultType} (global.get $frameStackMode)\n` +
      `            (then ${ROOM_DOWN} (call ${callee.name}${operandText}) ${ROOM_UP})\n` +
      `            (else${this.operandStores(operands, callee)}` +
      ` (global.set $frameStackCallee (i32.const ${callee.id}))` +
      ` (global.set $frameStackMode (i32.const ${MODE_SIGN}))${resultZeros}))))\n` +
      `      (if ${REWINDING}\n` +
      `        (then (local.set $frameStackResume (i32.const ${site})) (br $frameStackSave))))`;
  }

  transform() {
    const { node, first, lastHeader, results } = this.info;
    const items = node.items.slice(first);
    if (items.length === 0) this.fail("a cycle function without instructions");
    for (const item of items) this.number(item);
    for (const item of items) this.checkOperands(item);
    const body = this.emitInstructions(items, results.length);
    const slots = [...this.info.params, ...this.info.locals];
    for (const { type } of slots) {
      if (!VALUE_TYPES.has(type)) this.fail(`a local of type ${type}`);
    }
    let offset = 0;
    const offsets = slots.map(({ type }) => {
      const at = offset;
      offset += SLOT_BYTES[type];
      return at;
    });
    const resumeOffset = offset;
    const frameBytes = (offset + 4 + 7) & ~7;
    this.frameBytes = frameBytes;
    const temps = [...this.argumentTemps.values()];
    const locals = `\n    (local $frameStackResume i32) (local $frameStackFrame i32)` +
      temps.map(({ name, type }) => ` (local ${name} ${type})`).join("");
    const load = slots.map(({ type }, index) =>
      `\n        (local.set ${index} (${type}.load offset=${offsets[index]} (local.get $frameStackFrame)))`
    ).join("");
    const save = slots.map(({ type }, index) =>
      `\n    (${type}.store offset=${offsets[index]} (local.get $frameStackFrame) (local.get ${index}))`
    ).join("");
    const headerEnd = lastHeader ? lastHeader.end : node.items[first - 1].end;
    const resultType = results.length === 0 ? "" : ` (result ${results.join(" ")})`;
    return this.source.slice(node.start, headerEnd) + locals +
      this.source.slice(headerEnd, items[0].start) +
      `;; Explicit frame stack (core/tools/explicit-stack.js): a resumed call loads its frame.\n` +
      `    (if ${REWINDING}\n` +
      `      (then\n` +
      `        (local.set $frameStackFrame (call $frameStackPop (i32.const ${frameBytes})))` + load +
      `\n        (local.set $frameStackResume (i32.load offset=${resumeOffset} (local.get $frameStackFrame)))))\n` +
      `    (block $frameStackSave\n` +
      (results.length === 0
        ? `    ${body}\n    (return))\n`
        : `    (return (block${resultType}\n    ${body})))\n`) +
      `    ;; The cycle unwinds: this call stores its frame and returns.\n` +
      `    (local.set $frameStackFrame (call $frameStackPush (i32.const ${frameBytes})))` + save +
      `\n    (i32.store offset=${resumeOffset} (local.get $frameStackFrame) (local.get $frameStackResume))` +
      `\n    (global.set $frameStackFrames (i32.add (global.get $frameStackFrames) (i32.const 1)))` +
      results.map((type) => ` ${zero(type)}`).join("") +
      this.source.slice(items[items.length - 1].end, node.end);
  }
}

// An instruction without operands that takes a value from the stack.
function isStackConsumer(node) {
  return node.atom === undefined && node.items.length === 2 &&
    ["local.set", "global.set", "drop"].includes(node.head);
}

function firstInstruction(node) {
  let index = 1;
  while (index < node.items.length) {
    const item = node.items[index];
    if (item.atom !== undefined ? item.atom.startsWith("$") : ["result", "param", "type"].includes(item.head)) {
      index += 1;
    } else {
      break;
    }
  }
  return index;
}

function resultArity(node) {
  return node.items.filter((item) => item.atom === undefined && item.head === "result")
    .reduce((sum, item) => sum + item.items.length - 1, 0);
}

// ---- The runtime ----

function runtimeText(cycleFunctions, { limit, allocate, free, refused, argumentCount, resultCount }) {
  const lines = [];
  lines.push(
    "  ;; Generated by core/tools/explicit-stack.js: the explicit frame stack of the",
    "  ;; recursive call cycles. Edit the tool, not this text.",
    `  (global $frameStackLimit i32 (i32.const ${limit}))`,
    "  ;; The room left before the segment limit; the sign bit marks rewinding",
    "  ;; at a statement or a call site, and unwinding after a call returns.",
    "  (global $frameStackMode (mut i32) (i32.const 0))",
    "  (global $frameStackFrames (mut i32) (i32.const 0))",
    "  (global $frameStackFramesLeft (mut i32) (i32.const 0))",
    "  (global $frameStackCallee (mut i32) (i32.const 0))",
    "  (global $frameStackBase (mut i32) (i32.const 0))",
    "  (global $frameStackCapacity (mut i32) (i32.const 0))",
    "  (global $frameStackTop (mut i32) (i32.const 0))",
  );
  for (let index = 0; index < argumentCount; index += 1) {
    lines.push(`  (global $frameStackArgument${index} (mut i64) (i64.const 0))`);
  }
  for (let index = 0; index < resultCount; index += 1) {
    lines.push(`  (global $frameStackResult${index} (mut i64) (i64.const 0))`);
  }
  lines.push(
    "  ;; Clears the frame stack at the start of a host operation: a trap can",
    "  ;; leave frames of the interrupted call.",
    "  (func $frameStackReset",
    "    (global.set $frameStackMode (i32.const 0))",
    "    (global.set $frameStackFrames (i32.const 0))",
    "    (global.set $frameStackFramesLeft (i32.const 0))",
    "    (global.set $frameStackTop (i32.const 0)))",
    "  ;; The address of $bytes new bytes on top of the frame stack. The stack",
    "  ;; grows to twice its capacity when it is full; no frame address is",
    "  ;; held across a push.",
    "  (func $frameStackPush (param $bytes i32) (result i32)",
    "    (local $need i32) (local $capacity i32) (local $block i32) (local $address i32)",
    "    (local.set $need (i32.add (global.get $frameStackTop) (local.get $bytes)))",
    "    (if (i32.gt_u (local.get $need) (global.get $frameStackCapacity))",
    "      (then",
    "        (local.set $capacity (select (i32.const 65536) (global.get $frameStackCapacity)",
    "          (i32.eqz (global.get $frameStackCapacity))))",
    "        (block $sized (loop $grow",
    "          (br_if $sized (i32.ge_u (local.get $capacity) (local.get $need)))",
    "          (local.set $capacity (i32.shl (local.get $capacity) (i32.const 1)))",
    "          (br $grow)))",
    `        (local.set $block (call ${allocate} (local.get $capacity)))`,
    `        (if (i32.eqz (local.get $block)) (then ${refused("(local.get $capacity)")}))`,
    "        (if (global.get $frameStackBase)",
    "          (then",
    "            (memory.copy (local.get $block) (global.get $frameStackBase) (global.get $frameStackTop))",
    `            (call ${free} (global.get $frameStackBase))))`,
    "        (global.set $frameStackBase (local.get $block))",
    "        (global.set $frameStackCapacity (local.get $capacity))))",
    "    (local.set $address (i32.add (global.get $frameStackBase) (global.get $frameStackTop)))",
    "    (global.set $frameStackTop (local.get $need))",
    "    (local.get $address))",
    "  ;; The address of the top frame of $bytes bytes, which a resumed call",
    "  ;; removes and reads.",
    "  (func $frameStackPop (param $bytes i32) (result i32)",
    "    (global.set $frameStackTop (i32.sub (global.get $frameStackTop) (local.get $bytes)))",
    "    (global.set $frameStackFramesLeft (i32.sub (global.get $frameStackFramesLeft) (i32.const 1)))",
    "    (i32.add (global.get $frameStackBase) (global.get $frameStackTop)))",
  );
  // The dispatch: one case per cycle function, which calls it with the
  // stored arguments and stores its results.
  const temps = new Map();
  const cases = cycleFunctions.map((fn) => {
    const counts = {};
    const names = fn.results.map((type) => {
      counts[type] = (counts[type] ?? 0) + 1;
      const name = `$${type}Result${counts[type] - 1}`;
      temps.set(name, type);
      return name;
    });
    const call = `(call ${fn.name}${
      fn.params.map(({ type }, index) => ` ${decode(type, `(global.get $frameStackArgument${index})`)}`).join("")
    })`;
    const stores = [...names].reverse().map((name) => ` (local.set ${name})`).join("") +
      names.map((name, index) =>
        ` (global.set $frameStackResult${index} ${encode(fn.results[index], `(local.get ${name})`)})`
      ).join("");
    return `    ${call}${stores}\n    (return))`;
  });
  lines.push(
    "  ;; Calls cycle function $callee with the stored arguments and stores its",
    "  ;; results. While resuming, the function reads its frame instead.",
    "  (func $frameStackInvoke (param $callee i32)",
    [...temps].map(([name, type]) => `    (local ${name} ${type})`).join("\n"),
  );
  let open = "    (block $invalid\n";
  for (let index = cycleFunctions.length - 1; index >= 0; index -= 1) open += `    (block $case${index}\n`;
  lines.push(
    open.trimEnd(),
    `    (br_table ${cycleFunctions.map((_, index) => `$case${index}`).join(" ")} $invalid (local.get $callee)))`,
    ...cases,
    "    (unreachable))",
  );
  lines.push(
    "  ;; Runs cycle function $callee with the stored arguments on a bounded",
    "  ;; native stack. A call that unwinds leaves its frames and a segment",
    "  ;; marker (the base function and the frame count) on the frame stack,",
    "  ;; and the deferred call runs as the base of a new segment; when a",
    "  ;; segment returns, the segment under it resumes with the result.",
    "  (func $frameStackRun (param $callee i32)",
    "    (local $entryTop i32) (local $savedMode i32) (local $marker i32)",
    "    (local.set $savedMode (global.get $frameStackMode))",
    "    (local.set $entryTop (global.get $frameStackTop))",
    `    (global.set $frameStackMode (i32.const ${limit}))`,
    "    (call $frameStackInvoke (local.get $callee))",
    "    (block $done (loop $segments",
    "      (if (i32.lt_s (global.get $frameStackMode) (i32.const 0))",
    "        (then",
    "          (local.set $marker (call $frameStackPush (i32.const 8)))",
    "          (i32.store (local.get $marker) (local.get $callee))",
    "          (i32.store offset=4 (local.get $marker) (global.get $frameStackFrames))",
    "          (global.set $frameStackFrames (i32.const 0))",
    "          (local.set $callee (global.get $frameStackCallee))",
    `          (global.set $frameStackMode (i32.const ${limit}))`,
    "          (call $frameStackInvoke (local.get $callee))",
    "          (br $segments)))",
    "      (br_if $done (i32.le_u (global.get $frameStackTop) (local.get $entryTop)))",
    "      (global.set $frameStackTop (i32.sub (global.get $frameStackTop) (i32.const 8)))",
    "      (local.set $marker (i32.add (global.get $frameStackBase) (global.get $frameStackTop)))",
    "      (local.set $callee (i32.load (local.get $marker)))",
    "      (global.set $frameStackFramesLeft (i32.load offset=4 (local.get $marker)))",
    `      (global.set $frameStackMode (i32.const ${(limit | MODE_SIGN) >>> 0}))`,
    "      (call $frameStackInvoke (local.get $callee))",
    "      (br $segments)))",
    "    (global.set $frameStackMode (local.get $savedMode)))",
  );
  for (const fn of cycleFunctions.filter(({ entered }) => entered)) {
    const params = fn.params.map(({ type }) => ` (param ${type})`).join("");
    const results = fn.results.length === 0 ? "" : ` (result ${fn.results.join(" ")})`;
    lines.push(
      `  ;; The entry of ${fn.name} for a caller outside its cycle.`,
      `  (func ${fn.entryName}${params}${results}`,
      ...fn.params.map(({ type }, index) =>
        `    (global.set $frameStackArgument${index} ${encode(type, `(local.get ${index})`)})`
      ),
      `    (call $frameStackRun (i32.const ${fn.id}))` +
        fn.results.map((type, index) => ` ${decode(type, `(global.get $frameStackResult${index})`)}`).join("") +
        ")",
    );
  }
  return lines.filter((line) => line.length > 0).join("\n") + "\n";
}

// ---- The transform ----

function scan(records) {
  const functions = new Map();
  const order = [];
  const immutableGlobals = new Set();
  const referenced = new Set();
  for (const record of records) {
    for (const form of parseForms(record.text)) {
      if (form.atom !== undefined) continue;
      if (form.head === "func") {
        const info = functionInfo(form, record);
        // An unnamed function (an export) is a caller only; its key is no
        // WAT identifier.
        const key = info.name ?? `unnamed function ${order.length}`;
        functions.set(key, info);
        order.push(key);
      } else if (form.head === "global" && form.items[2]?.atom !== undefined) {
        immutableGlobals.add(form.items[1].atom);
      } else if (form.head === "elem" || form.head === "export" || form.head === "start") {
        walk(form, (list) => list.items.forEach((item) => item.atom?.startsWith("$") && referenced.add(item.atom)));
        if (form.head === "start") referenced.add(form.items[1].atom);
      }
      walk(form, (list) => {
        list.items.forEach((item, index) => {
          if (item.atom === "ref.func") referenced.add(list.items[index + 1]?.atom);
        });
      });
    }
  }
  const edges = new Map();
  const callSites = new Map();
  for (const name of order) {
    const callees = calleesOf(functions.get(name).node);
    callSites.set(name, callees);
    edges.set(name, [...new Set(callees.map(({ name: callee }) => callee).filter((callee) => functions.has(callee)))]);
  }
  return { functions, order, immutableGlobals, referenced, callSites, edges };
}

function replaceInRecords(records, replacements) {
  return records.map((record) => {
    const list = (replacements.get(record) ?? []).sort((a, b) => a.start - b.start);
    if (list.length === 0) return record;
    let text = "";
    let at = 0;
    for (const { start, end, text: replacement } of list) {
      if (start < at) throw new Error("Explicit frame stack: overlapping replacements");
      text += record.text.slice(at, start) + replacement;
      at = end;
    }
    return { ...record, text: text + record.text.slice(at) };
  });
}

/**
 * Gives the recursive call cycles that hold a seed function an explicit
 * frame stack.
 *
 * @param {{component: string, text: string}[]} records The module's fields,
 *   in order, as composed.
 * @param {object} options
 * @param {string[]} options.seeds One function of each cycle to transform.
 * @param {string} options.allocate A function (param i32) (result i32) that
 *   returns a block of linear memory or 0.
 * @param {string} options.free A function (param i32) that frees a block.
 * @param {(bytes: string) => string} options.refused WAT statements that
 *   stop the program when the allocator refuses `bytes` bytes.
 * @param {number} [options.limit] The native frames of a cycle per segment.
 * @returns {{records: {component: string, text: string}[], cycles: string[][]}}
 */
export function applyExplicitStack(records, options) {
  const limit = options.limit ?? FRAME_STACK_LIMIT;
  const { functions, order, referenced, callSites, edges } = scan(records);
  const components = stronglyConnected(order, edges);
  const componentOf = new Map();
  for (const component of components) for (const name of component) componentOf.set(name, component);
  const cycles = [];
  for (const seed of options.seeds) {
    const component = componentOf.get(seed);
    if (!component) throw new Error(`Explicit frame stack: no function ${seed}`);
    if (component.length === 1 && !edges.get(seed).includes(seed)) {
      throw new Error(`Explicit frame stack: ${seed} is in no recursive call cycle`);
    }
    if (!cycles.includes(component)) cycles.push(component);
  }
  // The functions of the cycles, numbered for the dispatch.
  const members = new Map();
  for (const component of cycles) {
    for (const name of order.filter((candidate) => component.includes(candidate))) {
      const info = functions.get(name);
      if (info.exported || referenced.has(name)) {
        throw new Error(`Explicit frame stack: ${name} is exported or referenced; give the cycle one internal entry`);
      }
      members.set(name, { id: members.size, entryName: `${name}_frameStackEntry`, cycle: component, entered: false });
    }
  }
  // First pass: calls of a cycle from outside it go through the cycle's
  // entry, also from a function of another cycle.
  const renames = new Map();
  for (const name of order) {
    const caller = functions.get(name);
    for (const { name: callee, kind, list, index } of callSites.get(name)) {
      const target = members.get(callee);
      if (target === undefined || target.cycle.includes(name)) continue;
      if (kind !== "call") throw new Error(`Explicit frame stack: ${name} tail-calls ${callee}`);
      target.entered = true;
      const atom = list.items[index + 1];
      if (!renames.has(caller.record)) renames.set(caller.record, []);
      renames.get(caller.record).push({ start: atom.start, end: atom.end, text: target.entryName });
    }
  }
  const renamed = replaceInRecords(records, renames);
  // Second pass: transform each function of a cycle.
  const second = scan(renamed);
  const cycleFunctions = [...members].map(([name, member]) => Object.assign(second.functions.get(name), member));
  const replacements = new Map();
  for (const info of cycleFunctions) {
    const cycleMembers = new Map(info.cycle.map((name) => [name, second.functions.get(name)]));
    const transformed = new CycleFunction(
      info, info.record.text, cycleMembers, second.functions, second.immutableGlobals, limit,
    ).transform();
    if (!replacements.has(info.record)) replacements.set(info.record, []);
    replacements.get(info.record).push({ start: info.node.start, end: info.node.end, text: transformed });
  }
  const output = replaceInRecords(renamed, replacements);
  const argumentCount = Math.max(0, ...cycleFunctions.map(({ params }) => params.length));
  const resultCount = Math.max(0, ...cycleFunctions.map(({ results }) => results.length));
  output.push({
    component: "frame-stack (generated by core/tools/explicit-stack.js)",
    text: runtimeText(cycleFunctions, { ...options, limit, argumentCount, resultCount }),
  });
  return { records: output, cycles: cycles.map((component) => order.filter((name) => component.includes(name))) };
}
