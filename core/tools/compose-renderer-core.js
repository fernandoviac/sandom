// Composition changes identifiers and import declarations, never WAT algorithms.
// Token positions let every untouched byte (including strings and comments) survive.
function tokenize(source) {
  const tokens = [];
  let at = 0;
  while (at < source.length) {
    const start = at;
    if (/\s/.test(source[at])) {
      at += 1;
      continue;
    }
    if (source.startsWith(";;", at)) {
      const end = source.indexOf("\n", at + 2);
      at = end < 0 ? source.length : end + 1;
      continue;
    }
    if (source.startsWith("(;", at)) {
      let depth = 1;
      at += 2;
      while (at < source.length && depth) {
        if (source.startsWith("(;", at)) {
          depth += 1;
          at += 2;
        } else if (source.startsWith(";)", at)) {
          depth -= 1;
          at += 2;
        } else {
          at += 1;
        }
      }
      if (depth) throw new Error("Unterminated WAT block comment");
      continue;
    }
    if (source[at] === '"') {
      at += 1;
      while (at < source.length && source[at] !== '"') {
        at += source[at] === "\\" ? 2 : 1;
      }
      if (at >= source.length) throw new Error("Unterminated WAT string");
      at += 1;
    } else if (source[at] === "(" || source[at] === ")") {
      at += 1;
    } else {
      while (at < source.length && !/[\s()"]/.test(source[at]) &&
        !source.startsWith(";;", at)) at += 1;
    }
    tokens.push({ start, end: at, value: source.slice(start, at) });
  }
  return tokens;
}

function formEnd(tokens, start) {
  let depth = 0;
  for (let at = start; at < tokens.length; at += 1) {
    if (tokens[at].value === "(") depth += 1;
    if (tokens[at].value === ")" && --depth === 0) return at;
  }
  throw new Error("Unterminated WAT declaration");
}

function replaceRanges(source, replacements) {
  const chunks = [];
  let offset = 0;
  for (const { start, end, text } of replacements) {
    if (start < offset) throw new Error("Overlapping WAT composition edits");
    chunks.push(source.slice(offset, start), text);
    offset = end;
  }
  chunks.push(source.slice(offset));
  return chunks.join("");
}

// An import shares its line with other forms or comments: the removal takes
// only the import. The line holds only imports and whitespace: the removal
// takes the full line, its indentation and its line end included, so that the
// output has no whitespace-only line.
function removeImport(source, start, end, replacements) {
  const isBlank = (character) => character === " " || character === "\t";
  let lineStart = start;
  let kept = replacements.length;
  for (;;) {
    while (lineStart > 0 && isBlank(source[lineStart - 1])) lineStart -= 1;
    const previous = replacements[kept - 1];
    if (!previous?.import || previous.end !== lineStart) break;
    lineStart = previous.start;
    kept -= 1;
  }
  let lineEnd = end;
  while (lineEnd < source.length && isBlank(source[lineEnd])) lineEnd += 1;
  if (source.startsWith("\r\n", lineEnd)) lineEnd += 2;
  else if (source[lineEnd] === "\n") lineEnd += 1;
  else if (lineEnd !== source.length) lineEnd = -1;
  if ((lineStart === 0 || source[lineStart - 1] === "\n") && lineEnd !== -1) {
    replacements.splice(kept);
    replacements.push({ start: lineStart, end: lineEnd, text: "", import: true });
  } else {
    replacements.push({ start, end, text: "", import: true });
  }
}

function hbSignature(tokens, start, end) {
  const params = [];
  const results = [];
  for (let at = start; at < end;) {
    if (tokens[at].value !== "(") throw new Error("Invalid HarfBuzz signature");
    const close = formEnd(tokens, at);
    const kind = tokens[at + 1].value;
    if (kind !== "param" && kind !== "result") {
      throw new Error(`Unsupported HarfBuzz signature declaration: ${kind}`);
    }
    for (let index = at + 2; index < close; index += 1) {
      const value = tokens[index].value;
      if (kind === "param" && value.startsWith("$")) continue;
      if (value !== "i32") throw new Error(`Unsupported HarfBuzz ABI type: ${value}`);
      (kind === "param" ? params : results).push(value);
    }
    at = close + 1;
  }
  return { params, results };
}

function signatureText({ params, results }) {
  return (params.length ? ` (param ${params.join(" ")})` : "") +
    (results.length ? ` (result ${results.join(" ")})` : "");
}

function assertExportNamesDisjoint(records) {
  const owners = new Map();
  for (const { component, text } of records) {
    const tokens = tokenize(text);
    for (let at = 0; at + 2 < tokens.length; at += 1) {
      if (tokens[at].value !== "(" || tokens[at + 1].value !== "export") continue;
      const name = tokens[at + 2].value;
      if (owners.has(name)) {
        throw new Error(`Duplicate renderer export ${name}: ${owners.get(name)} and ${component}`);
      }
      owners.set(name, component);
    }
  }
}

export function composeRendererCore(
  domRecords,
  engineRecords,
  namespace,
  rendererRecords = [],
) {
  if (!/^[a-z][a-z0-9_]*_$/.test(namespace)) {
    throw new Error(`Invalid engine WAT namespace: ${namespace}`);
  }
  const hbImports = [];
  const bindings = [];
  // Engine names that resolve to a function outside the engine: the DOM
  // core's allocator, the grapheme segmentation that font fallback extends
  // a missing range with, the length expression and calc-size() evaluators,
  // two functions of angles, and the reset of the explicit frame stack that
  // core/tools/explicit-stack.js generates.
  const domTargets = new Map([
    ["$hb_malloc", "$tryAllocate"],
    ["$hb_free", "$free"],
    ["$graphemeByteBoundary", "$inputGraphemeByteBoundary"],
    ["$lengthExpressionUsed", "$lengthExpressionUsed"],
    ["$lengthCalcSizeUsed", "$lengthCalcSizeUsed"],
    ["$lengthCalcSizeLerp", "$lengthCalcSizeLerp"],
    ["$lengthCalcSizeBake", "$lengthCalcSizeBake"],
    ["$frameStackReset", "$frameStackReset"],
    // The cosine and the arc tangent of f64 radians.
    ["$interpolationCosine", "$interpolationCosine"],
    ["$atan2", "$atan2"],
    // The default anchor of an absolutely positioned box and its position
    // options (core/dom/anchor-position.watpart).
    ...["$anchorQuery", "$anchorQueryRow", "$anchorQueryCount", "$anchorQueryOrder", "$anchorQueryNormal",
      "$anchorQueryLast", "$anchorQueryTracks", "$anchorChoiceRecord", "$lengthAnchorPush", "$lengthAnchorPop",
      "$anchorPlacedRecord", "$anchorPlacedForget", "$anchorPlacedCountOf", "$anchorPlacedEntry"]
      .map((name) => [name, name]),
  ]);
  const identifier = (value) => domTargets.get(value) ?? `$${namespace}${value.slice(1)}`;
  const importsSeen = new Set();
  const components = engineRecords.map(({ component, text }) => {
    const tokens = tokenize(text);
    const replacements = [];
    let depth = 0;
    for (let at = 0; at < tokens.length; at += 1) {
      const token = tokens[at];
      if (depth === 0 && token.value === "(" && tokens[at + 1]?.value === "import") {
        const end = formEnd(tokens, at);
        const module = tokens[at + 2].value;
        const name = tokens[at + 3].value;
        const key = `${module}.${name}`;
        if (importsSeen.has(key)) throw new Error(`Duplicate engine import: ${key}`);
        importsSeen.add(key);
        if (module === '"env"' && name === '"memory"') {
          if (tokens[at + 5].value !== "memory") throw new Error("Invalid engine memory import");
        } else if (module === '"hb"' && tokens[at + 5].value === "func") {
          const symbol = tokens[at + 6].value;
          if (!symbol.startsWith("$")) throw new Error(`Unnamed engine import: ${key}`);
          const signature = hbSignature(tokens, at + 7, end - 1);
          if (name === '"malloc"' || name === '"free"') {
            const malloc = name === '"malloc"';
            if (symbol !== (malloc ? "$hb_malloc" : "$hb_free") ||
              signature.params.length !== 1 || signature.results.length !== (malloc ? 1 : 0)) {
              throw new Error(`Invalid engine allocator import: ${key}`);
            }
          } else {
            // These C-ABI names are ASCII identifiers, not arbitrary WAT strings.
            if (!/^"hb_[a-z0-9_]+"$/.test(name)) throw new Error(`Invalid HarfBuzz export: ${name}`);
            const index = hbImports.length;
            hbImports.push(name.slice(1, -1));
            const type = `$renderer_hb_type_${index}`;
            const signatureSource = signatureText(signature);
            bindings.push(`  (type ${type} (func${signatureSource}))`);
            bindings.push(`  (func ${identifier(symbol)}${signatureSource}\n` +
              `    (call_indirect (type ${type})${signature.params.map((_, index) => ` (local.get ${index})`).join("")} (i32.const ${index})))`);
          }
        } else {
          throw new Error(`Unsupported renderer engine import: ${key}`);
        }
        removeImport(text, token.start, tokens[end].end, replacements);
        at = end;
        continue;
      }
      if (token.value === "(") depth += 1;
      if (token.value === ")") depth -= 1;
      if (token.value.startsWith("$")) {
        replacements.push({ start: token.start, end: token.end, text: identifier(token.value) });
      }
    }
    if (depth !== 0) throw new Error(`Unbalanced engine WAT component: ${component}`);
    return { component, text: replaceRanges(text, replacements) };
  });
  for (const key of ['"env"."memory"', '"hb"."malloc"', '"hb"."free"']) {
    if (!importsSeen.has(key)) throw new Error(`Missing engine import: ${key}`);
  }
  if (hbImports.length === 0) throw new Error("Missing HarfBuzz imports");
  // The DOM contributes the sole memory import before any definitions. The table
  // has null entries until a host installs the hb.wasm function exports that
  // renderer_hb_names names, entry by entry.
  const hbNames = hbImports.join("\0");
  const hbBindings = {
    component: "renderer-hb.generated.watpart",
    text: "  ;; Generated by core/tools/compose-renderer-core.js from engine imports. Do not edit.\n" +
      `  (table $renderer_hb_table (export "renderer_hb_table") ${hbImports.length} ${hbImports.length} funcref)\n` +
      bindings.join("\n") + "\n" +
      "  ;; The hb.wasm export of each renderer_hb_table entry, NUL-separated, as\n" +
      "  ;; the output; returns the entry count.\n" +
      `  (data $renderer_hb_names "${hbNames.replaceAll("\0", "\\00")}")\n` +
      "  (global $rendererHbNames (mut i32) (i32.const 0))\n" +
      `  (func (export "renderer_hb_names") (result i32)\n` +
      "    (call $beginOperation)\n" +
      "    (if (i32.eqz (global.get $rendererHbNames))\n" +
      "      (then\n" +
      `        (global.set $rendererHbNames (call $allocate (i32.const ${hbNames.length})))\n` +
      `        (memory.init $renderer_hb_names (global.get $rendererHbNames) (i32.const 0) (i32.const ${hbNames.length}))))\n` +
      `    (call $setStringOutput (global.get $rendererHbNames) (i32.const ${hbNames.length}))\n` +
      `    (i32.const ${hbImports.length}))\n`,
  };
  // Internal publication has no host ABI beginOperation side effects: in
  // particular it must not release a caller's transient DOM input records.
  const nodeTablesBridge = {
    component: "renderer-node-tables-bridge",
    text: `  (func ${identifier("$syncDomNodeTables")}\n` +
      [
        "LAYOUT_BUFFER_BASE", "LAYOUT_BUFFER_SIZE",
        "COMPUTED_BOX_BUFFER_BASE", "COMPUTED_BOX_BUFFER_SIZE",
        "SCROLL_DATA_BUFFER_BASE", "TEXT_RUN_DIR_BASE",
        ...["GRID_TRACK", "BG_LAYER", "GRADIENT_STOP", "SHADOW", "SVG_GEOM", "FILTER", "CLIP_PATH", "MASK_LAYER", "BORDER_IMAGE"]
          .flatMap((pool) => [`${pool}_POOL_BASE`, `${pool}_POOL_SIZE`]),
      ].map((name) => `    (global.set $ENGINE_${name} (global.get ${identifier(`$${name}`)}))`).join("\n") +
      ")\n",
  };
  const records = [
    ...domRecords,
    hbBindings,
    nodeTablesBridge,
    ...components,
    ...rendererRecords,
  ];
  assertExportNamesDisjoint(records);
  return { records, hbBindings, hbImports };
}
