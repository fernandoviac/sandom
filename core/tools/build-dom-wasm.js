import {
  updateGeneratedFile,
  writeDomInterfaces,
} from "./generate-dom-interfaces.js";
import { writeBidiData } from "./generate-bidi-data.js";
import { writeLineBreakData } from "./generate-line-break-data.js";
import { writeHanKerningData } from "./generate-han-kerning-data.js";
import { writeJustificationData } from "./generate-justification-data.js";
import { writeUnicodePropertiesData } from "./generate-unicode-properties-data.js";
import { writeHtmlEntities } from "./generate-html-entities.js";
import { writeLatticeTables } from "./generate-lattice-tables.js";
import { writeDateLocales } from "./generate-date-locales.js";
import { writeUserAgentStylesheet } from "./generate-user-agent-stylesheet.js";
import { writeCounterStyles } from "./generate-counter-styles.js";
import { writeSceneUnicode } from "./generate-scene-unicode.js";
import { composeRendererCore } from "./compose-renderer-core.js";
import { applyExplicitStack } from "./explicit-stack.js";
import { assertGuardedCallsBranch } from "./guarded-calls.js";
import { assembleWat } from "./wat-assembler/assemble.js";
import { layoutRows as readLayoutRows, layoutSection, substituteNamedOffsets } from "./layout-section.js";

const SOURCE_DIRECTORY = new URL("../dom/", import.meta.url);
const MANIFEST_URL = new URL("dom-core.manifest.json", SOURCE_DIRECTORY);
const RENDERER_DIRECTORY = new URL("../engine/", import.meta.url);
const RENDERER_MANIFEST_URL = new URL("renderer-core.manifest.json", RENDERER_DIRECTORY);
const BUILD_DIRECTORY = new URL("../build/", import.meta.url);
const WASM_URL = new URL("renderer-core.wasm", BUILD_DIRECTORY);
const WAT_URL = new URL("renderer-core.wat", BUILD_DIRECTORY);
// The digests of the build, for the hosts that embed renderer-core.wasm.
const DIGESTS_URL = new URL("renderer-core.digests.json", BUILD_DIRECTORY);
// The URL parser the core imports as module "url" (core/dom/url.watpart);
// vendor/ada-url-wasm/build.sh writes it.
const URL_PARSER_URL = new URL("../../vendor/ada-url.wasm", import.meta.url);
// The colour kernel resolves through the programme-library prefix, like the
// OpenType reader below and the packages of core/tools/build-wasm.js.
const COLOR_PACKAGE_MANIFEST_URL = new URL(
  import.meta.resolve(
    "sandom-color/src/color.manifest.json",
  ),
);
const COLOR_EMBEDDABLE = "@sandom/color:embeddable";
// The OpenType reader the engine composes for MATH table reads. It resolves
// through the programme-library prefix, like the motion-capture packages.
const FONT_METRICS_MANIFEST_URL = new URL(
  import.meta.resolve(
    "sandom-font-metrics/src/font-metrics.manifest.json",
  ),
);
const FONT_METRICS_EMBEDDABLE = "@sandom/font-metrics:embeddable";
// The recursive call cycles that run on the explicit frame stack
// (core/tools/explicit-stack.js), each named by one of its functions, so that a
// deep element tree does not exceed the native stack. An allocator refusal
// of the frame stack fails named (engine trap site 39).
const EXPLICIT_STACK = Object.freeze({
  seeds: [
    // Layout: block, inline, flex, grid, table, multi-column, positioned,
    // MathML and paged layout, and intrinsic sizing.
    "$renderer_engine_layoutBlock",
    // Paint: the flow and stacking context walks and text emission.
    "$renderer_engine_paintFlow",
    // The tree walks of the layout and paint passes, one for each level.
    ...[
      "measureScrollableOverflow", "firstInFlowBaselineAbsolute", "computeSubtreeInfo",
      "restorePristineSubtree", "subtreeMaxChangedGenOf", "walkInlineSubtree", "shapeSegmentsCollect",
      "bidiCollectNode", "lineBreakCollectNode", "shiftSubtreeWalkInner", "intrinsicSpannerSizes",
      "mathCoreOperator", "mathIsSpaceLike", "svgChildrenBox",
      "multicolumnClearRecords", "multicolumnCollect", "multicolumnKeepStrip", "multicolumnHolds",
      "multicolumnUnbreakableHeight", "multicolumnFindSpanner", "multicolumnMarkOffPage",
      "multicolumnColumnsFinish", "multicolumnRestoreStrip",
      "pageMarkSubtree", "pageWholeWrite", "pageWholeCount",
      "shiftScrollableSubtree", "applyStickyOffsets", "applyScrollTranslation", "scrollOwnersWalk",
      "rebuildScrollTable", "damageMarkDescendants", "emitOutlineWalk", "zScan",
      "animationPropagateInherited", "retainedFrameStampedDescendants",
    ].map((name) => `$renderer_engine_${name}`),
    // The scene build of the DOM core: one element for each level.
    "$sceneFillElement",
    "$listCounterWalk",
  ],
  allocate: "$tryAllocate",
  free: "$free",
  refused: (bytes) =>
    `(global.set $renderer_engine_trapSite (i32.const 39)) (global.set $renderer_engine_trapValue ${bytes}) ` +
    "(global.set $renderer_engine_trapLimit (i32.const 0)) (unreachable)",
});

async function readFontMetricsComponents() {
  const fontMetricsPackageURL = new URL("../package.json", FONT_METRICS_MANIFEST_URL);
  const fontMetricsPackage = JSON.parse(await Deno.readTextFile(fontMetricsPackageURL));
  if (fontMetricsPackage.version !== "0.2.1") {
    throw new Error(
      `Renderer core requires @sandom/font-metrics 0.2.1; found ${fontMetricsPackage.version} at ${fontMetricsPackageURL}. ` +
      "Update the sandom-font-metrics sibling to main commit f31d435 before rebuilding.",
    );
  }
  const manifest = JSON.parse(await Deno.readTextFile(FONT_METRICS_MANIFEST_URL));
  const embeddable = manifest?.embeddable;
  if (
    manifest?.kind !== "sandom/webassembly-source-manifest" ||
    manifest.version !== 1 ||
    manifest.module !== "font-metrics" ||
    !Array.isArray(embeddable?.components) ||
    !embeddable.components.includes("font-metrics-math.watpart") ||
    embeddable.scratchBytes !== 0 ||
    JSON.stringify(embeddable.requires) !== JSON.stringify(["memory"])
  ) {
    throw new Error("Invalid @sandom/font-metrics embeddable manifest");
  }
  return await Promise.all(embeddable.components.map(async (name) => {
    if (!/^[a-z][a-z0-9-]*\.watpart$/.test(name)) {
      throw new Error(`Unsafe @sandom/font-metrics component path: ${name}`);
    }
    return {
      component: `@sandom/font-metrics/watpart/${name}`,
      text: await Deno.readTextFile(new URL(name, FONT_METRICS_MANIFEST_URL)),
    };
  }));
}

function assertManifest(manifest) {
  if (
    manifest?.kind !== "sandom/dom-webassembly-source-manifest" ||
    manifest.version !== 1 ||
    manifest.module !== "dom-core" ||
    !Array.isArray(manifest.components) ||
    manifest.components.length === 0
  ) {
    throw new Error("Invalid DOM WebAssembly source manifest");
  }
  const names = new Set();
  for (const component of manifest.components) {
    if (
      typeof component !== "string" ||
      (component !== COLOR_EMBEDDABLE &&
        !/^[a-z][a-z0-9-]*(?:\.generated)?\.watpart$/.test(component))
    ) {
      throw new Error(`Unsafe DOM WebAssembly component path: ${component}`);
    }
    if (names.has(component)) {
      throw new Error(`Duplicate DOM WebAssembly component: ${component}`);
    }
    names.add(component);
  }
}
async function readComponents(components) {
  const records = [];
  for (const component of components) {
    if (component !== COLOR_EMBEDDABLE) {
      records.push({
        component,
        text: await Deno.readTextFile(new URL(component, SOURCE_DIRECTORY)),
      });
      continue;
    }
    const colorPackageURL = new URL("../package.json", COLOR_PACKAGE_MANIFEST_URL);
    const colorPackage = JSON.parse(await Deno.readTextFile(colorPackageURL));
    if (colorPackage.version !== "0.5.1") {
      throw new Error(
        `Renderer core requires @sandom/color 0.5.1; found ${colorPackage.version} at ${colorPackageURL}. ` +
        "Update the sandom-color sibling to main commit acb6bdf before rebuilding.",
      );
    }
    const colorManifest = JSON.parse(
      await Deno.readTextFile(COLOR_PACKAGE_MANIFEST_URL),
    );
    const embeddable = colorManifest?.embeddable;
    if (
      colorManifest.kind !== "sandom/webassembly-source-manifest" ||
      colorManifest.module !== "color" ||
      !Array.isArray(embeddable?.components) ||
      !Number.isSafeInteger(embeddable.scratchBytes) ||
      embeddable.scratchBytes <= 0 ||
      !Array.isArray(embeddable.requires) ||
      !embeddable.requires.includes("memory") ||
      !embeddable.requires.includes("$COLOR_BASE")
    ) {
      throw new Error("Invalid @sandom/color embeddable manifest");
    }
    for (const name of embeddable.components) {
      if (!/^[a-z][a-z0-9-]*\.watpart$/.test(name)) {
        throw new Error(`Unsafe @sandom/color component path: ${name}`);
      }
      records.push({
        component: `@sandom/color/watpart/${name}`,
        text: await Deno.readTextFile(new URL(name, COLOR_PACKAGE_MANIFEST_URL)),
      });
    }
  }
  return records;
}


function hexadecimal(bytes) {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function sha256(text) {
  const bytes = new TextEncoder().encode(text);
  return hexadecimal(
    new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
  );
}

// Every `(data (i32.const A) "…")` occupies [A, A + bytes); two segments
// that overlap silently clobber each other at instantiation. The
// allocator's free lists and heap (memory.watpart) are written at run time,
// so a segment inside them is overwritten as silently, and so is a segment
// inside the first node table (nodes.watpart $slotTableBase) or inside a
// fixed runtime buffer. A fixed runtime buffer declares its region
// as a pair of globals: `(global $NAME_BUFFER i32 (i32.const A))` and
// `(global $NAME_CAPACITY i32 (i32.const BYTES))`. A `_BUFFER` global
// without a capacity is a record field offset, not a region.
function assertDataSegmentsDisjoint(source) {
  const segments = [];
  const pattern =
    /\(data \(i32\.const (0x[0-9a-fA-F]+|\d+)\)((?:\s*"(?:[^"\\]|\\.)*")+)\s*\)/g;
  for (const match of source.matchAll(pattern)) {
    const start = Number(match[1]);
    let length = 0;
    for (const literal of match[2].matchAll(/"((?:[^"\\]|\\.)*)"/g)) {
      length += literal[1].replace(/\\[0-9a-fA-F]{2}|\\./g, "x").length;
    }
    segments.push({ start, end: start + length });
  }
  const constant = (name) => {
    const match = new RegExp(`\\(global \\$${name} (?:i32|\\(mut i32\\)) \\(i32\\.const (0x[0-9a-fA-F]+|\\d+)\\)\\)`).exec(source);
    if (match === null) {
      throw new Error(`Allocator global $${name} is missing from the core source; the data-segment check reads the reserved regions from it`);
    }
    return Number(match[1]);
  };
  const freeListBase = constant("freeListBase");
  const slotTableBase = constant("slotTableBase");
  const reserved = [
    { name: "allocator free lists", start: freeListBase, end: freeListBase + constant("freeListClassCount") * 4 },
    { name: "allocator heap", start: constant("heapBase"), end: constant("heapLimit") },
    { name: "node table", start: slotTableBase, end: slotTableBase + (constant("maximumNodeCount") + 1) * constant("slotSize") },
  ];
  const bufferPattern = /\(global \$([A-Z0-9_]+)_BUFFER i32 \(i32\.const (0x[0-9a-fA-F]+|\d+)\)\)/g;
  for (const [, stem, start] of source.matchAll(bufferPattern)) {
    const capacity = new RegExp(`\\(global \\$${stem}_CAPACITY i32 \\(i32\\.const (0x[0-9a-fA-F]+|\\d+)\\)\\)`).exec(source);
    if (capacity === null) continue;
    reserved.push({ name: `runtime buffer $${stem}_BUFFER`, start: Number(start), end: Number(start) + Number(capacity[1]) });
  }
  for (const segment of segments) {
    for (const region of reserved) {
      if (segment.start < region.end && region.start < segment.end) {
        throw new Error(
          `Data segment 0x${segment.start.toString(16)}-0x${segment.end.toString(16)} overlaps the ${region.name} ` +
            `0x${region.start.toString(16)}-0x${region.end.toString(16)}; place it outside that region`,
        );
      }
    }
  }
  segments.sort((left, right) => left.start - right.start);
  for (let index = 1; index < segments.length; index += 1) {
    if (segments[index].start < segments[index - 1].end) {
      throw new Error(
        `Overlapping data segments: 0x${
          segments[index - 1].start.toString(16)
        }-0x${segments[index - 1].end.toString(16)} and 0x${
          segments[index].start.toString(16)
        }`,
      );
    }
  }
}

// `$imageJoinInfo` writes the head of each ImageRequest row, so each
// ImageJoinInfo field has the same offset in ImageRequest.
function assertImageRequestPrefix(rows) {
  for (const [name, value] of rows) {
    if (!name.startsWith("ImageJoinInfo_") || name === "ImageJoinInfo_SIZE") continue;
    const requestName = `ImageRequest_${name.slice("ImageJoinInfo_".length)}`;
    if (rows.get(requestName) !== value) {
      throw new Error(`${name} is ${value} and ${requestName} is ${rows.get(requestName)}; ImageRequest must start with the ImageJoinInfo fields`);
    }
  }
}

// The engine's memory map: every per-node table holds the layout-node
// capacity, the collapsed-border storage stays inside its arena, and no two
// fixed regions of FIXED_REGIONS overlap or pass
// FIXED_REGIONS_END.
function assertMemoryMap(layout) {
  const hex = (value) => "0x" + value.toString(16).padStart(8, "0");
  const nodeCapacity = Math.floor(layout.LAYOUT_BUFFER_SIZE / layout.NODE_SIZE);
  const nodeRegions = [
    ["computed boxes", layout.COMPUTED_BOX_BUFFER_SIZE, layout.BOX_SIZE],
    ["table-grid boxes", layout.TABLE_GRID_BOX_SIZE, layout.TABLE_GRID_BOX_ENTRY_SIZE],
    ["pristine boxes", layout.PRISTINE_BOX_BUFFER_SIZE, layout.BOX_SIZE],
    ["pristine table-grid boxes", layout.PRISTINE_TABLE_GRID_BOX_SIZE, layout.TABLE_GRID_BOX_ENTRY_SIZE],
    ["subtree info", layout.SUBTREE_INFO_SIZE, layout.SUBTREE_INFO_ENTRY_SIZE],
    ["math boxes", layout.MATH_BOX_SIZE, layout.MATH_BOX_ENTRY_SIZE],
    ["layout cache", layout.LAYOUT_CACHE_SIZE, layout.LAYOUT_CACHE_ENTRY_SIZE],
    ["previous painted boxes", layout.PREV_PAINTED_BOX_SIZE, layout.BOX_SIZE],
    ["scroll data", layout.SCROLL_DATA_BUFFER_SIZE, layout.SCROLL_DATA_ENTRY_SIZE],
    ["text run directory", layout.TEXT_RUN_DIR_SIZE, layout.TEXT_RUN_ENTRY_SIZE],
    ["scroll table", layout.SCROLL_TABLE_SIZE - layout.SCROLL_TABLE_ENTRY_SIZE, layout.SCROLL_TABLE_ENTRY_SIZE * 2],
    ["scroll emission history", layout.SCROLL_LAST_EMITTED_SIZE, layout.SCROLL_TABLE_ENTRY_SIZE],
    ["scroll scope flags", layout.SCROLL_SCOPE_FLAGS_SIZE, 1],
    ["collapsed metadata", layout.COLLAPSED_META_SIZE, 16],
    ["collapsed border originals", layout.COLLAPSED_ORIGINAL_SIZE, layout.COLLAPSED_ORIGINAL_STRIDE],
  ];
  for (const [name, size, stride] of nodeRegions) {
    if (Math.floor(size / stride) < nodeCapacity) {
      throw new Error(`The ${name} hold ${Math.floor(size / stride)} entries, fewer than the ${nodeCapacity} layout nodes`);
    }
  }
  if (
    layout.COLLAPSED_ORIGINAL_BASE < layout.COLLAPSED_META_SIZE ||
    layout.COLLAPSED_EDGE_START < layout.COLLAPSED_ORIGINAL_BASE + layout.COLLAPSED_ORIGINAL_SIZE ||
    layout.COLLAPSED_ARENA_BASE + layout.COLLAPSED_EDGE_START > layout.LAYOUT_RESERVATION_END
  ) {
    throw new Error("Collapsed-border storage overlaps its metadata or the HarfBuzz reservation");
  }
  const regions = FIXED_REGIONS
    .map((key) => ({ key, base: layout[`${key}_BASE`], end: layout[`${key}_BASE`] + layout[`${key}_SIZE`] }))
    .sort((a, b) => a.base - b.base);
  const overlaps = [];
  for (let index = 1; index < regions.length; index++) {
    const previous = regions[index - 1];
    const current = regions[index];
    if (current.base < previous.end) {
      overlaps.push(`${previous.key} [${hex(previous.base)}, ${hex(previous.end)}) overlaps ${current.key} [${hex(current.base)}, ${hex(current.end)})`);
    }
  }
  if (overlaps.length > 0) throw new Error(`Overlapping engine memory regions:\n  ${overlaps.join("\n  ")}`);
  const last = regions.filter(({ base }) => base < layout.FIXED_REGIONS_END).at(-1);
  if (last && last.end > layout.FIXED_REGIONS_END) {
    throw new Error(`Region ${last.key} ends at ${hex(last.end)}, past FIXED_REGIONS_END ${hex(layout.FIXED_REGIONS_END)}; grow FIXED_REGIONS_END and ACTUAL_INITIAL_PAGES together`);
  }
}

// The engine's fixed memory regions, each an X_BASE and an X_SIZE of
// layout.js.
const FIXED_REGIONS = Object.freeze([
  "TILE_CONFIG", "LAYOUT_BUFFER", "GLYPH_BUFFER", "FLEX_SCRATCH", "GRID_SCRATCH", "TABLE_SCRATCH", "MATH_BOX",
  "SHELF_GEOM", "DEBUG_TRACE", "TEXT_RUN_DIR", "TEXT_SOURCE", "FONT_TABLE", "LANGUAGE_TABLE", "LANGUAGE_TABLE_FEATURES",
  "FONT_STACK_TABLE", "IMAGE_TABLE", "BG_LAYER_POOL", "SVG_GEOM_POOL", "SHADOW_POOL", "CLIP_ARENA", "FILTER_POOL",
  "KEYFRAME_POOL", "BORDER_IMAGE_POOL",
]);

// The manifest of a core that another repository composes from Sandom's
// sources and components of its own (kind
// "sandom/renderer-core-extension-manifest"): its `module` names the build,
// and its `components`, beside the manifest, follow the components of
// renderer-core.manifest.json in the module. The build writes
// build/<module>.wasm and build/<module>.digests.json beside the manifest.
// It writes no file of Sandom: a stale generated file of Sandom fails the
// build, as --check fails.
async function readExtension(extensionURL) {
  const extension = JSON.parse(await Deno.readTextFile(extensionURL));
  if (
    extension?.kind !== "sandom/renderer-core-extension-manifest" ||
    extension.version !== 1 ||
    !/^[a-z][a-z0-9-]*$/.test(extension.module ?? "") || extension.module === "renderer-core" ||
    !Array.isArray(extension.components) || extension.components.length === 0
  ) {
    throw new Error(`Invalid renderer core extension manifest: ${extensionURL.pathname ?? extensionURL}`);
  }
  return {
    manifest: extension,
    components: await Promise.all(extension.components.map(async (component) => {
      if (!/^[a-z][a-z0-9-]*\.watpart$/.test(component)) {
        throw new Error(`Unsafe renderer core extension component: ${component}`);
      }
      return { component, text: await Deno.readTextFile(new URL(component, extensionURL)) };
    })),
    wasm: new URL(`build/${extension.module}.wasm`, extensionURL),
    digests: new URL(`build/${extension.module}.digests.json`, extensionURL),
    constants: new URL(`build/${extension.module}.constants.js`, extensionURL),
  };
}

// The module of the host constants of an extension's components: the
// product reads its own constants from it, and Sandom's layout table
// (src/wasm/layout-table.js) stays Sandom's.
function extensionConstantsModule(module, hostRows) {
  const rows = [...hostRows].map(([name, value]) => `  ${name}: ${value},\n`).join("");
  return `// Generated by Sandom's core build (core/tools/build-dom-wasm.js) from the\n` +
    `// components of the extension ${module}: each constant that a component\n` +
    `// marks (; host ;). Do not edit.\n` +
    `export const constants = Object.freeze({\n${rows}});\n`;
}

// Builds renderer-core.wasm, or with `extension` (the URL of an extension
// manifest) the core of that manifest.
export async function buildRendererCore({ check = false, extension: extensionURL = null } = {}) {
  const extension = extensionURL === null ? null : await readExtension(new URL(extensionURL));
  // An extension build checks Sandom's generated files and writes none.
  const checkSandom = check || extension !== null;
  const rendererManifest = JSON.parse(await Deno.readTextFile(RENDERER_MANIFEST_URL));
  if (
    rendererManifest?.kind !== "sandom/renderer-webassembly-source-manifest" ||
    rendererManifest.version !== 1 || rendererManifest.module !== "renderer-core" ||
    rendererManifest.dom !== "../dom/dom-core.manifest.json" ||
    rendererManifest.engine !== "engine.manifest.json" ||
    !Array.isArray(rendererManifest.components)
  ) {
    throw new Error("Invalid renderer WebAssembly source manifest");
  }
  const manifestText = await Deno.readTextFile(MANIFEST_URL);
  const manifest = JSON.parse(manifestText);
  assertManifest(manifest);
  if (!manifest.components.includes("interface.generated.watpart")) {
    throw new Error("DOM manifest must include interface.generated.watpart");
  }
  const interfaces = await writeDomInterfaces({ check: checkSandom });
  await writeSceneUnicode(checkSandom);
  await writeHtmlEntities(checkSandom);
  await writeLatticeTables(checkSandom);
  await writeDateLocales(checkSandom);
  await writeUserAgentStylesheet(checkSandom);
  await writeCounterStyles(checkSandom);
  await writeBidiData(checkSandom);
  await writeLineBreakData(checkSandom);
  await writeHanKerningData(checkSandom);
  await writeJustificationData(checkSandom);
  await writeUnicodePropertiesData(checkSandom);

  const componentRecords = await readComponents(manifest.components);
  const engineManifestURL = new URL(rendererManifest.engine, RENDERER_DIRECTORY);
  const engineManifest = JSON.parse(await Deno.readTextFile(engineManifestURL));
  if (
    engineManifest?.kind !== "sandom/webassembly-source-manifest" ||
    engineManifest.version !== 1 || engineManifest.module !== "engine" ||
    !Array.isArray(engineManifest.components) || engineManifest.components.length === 0
  ) {
    throw new Error("Invalid engine WebAssembly source manifest");
  }
  const engineRecords = [];
  const engineNames = new Set();
  for (const component of engineManifest.components) {
    if (component === FONT_METRICS_EMBEDDABLE && !engineNames.has(component)) {
      engineNames.add(component);
      engineRecords.push(...await readFontMetricsComponents());
      continue;
    }
    if (!/^[a-z][a-z0-9-]*\.watpart$/.test(component) || engineNames.has(component)) {
      throw new Error(`Unsafe or duplicate engine component: ${component}`);
    }
    engineNames.add(component);
    engineRecords.push({
      component,
      text: await Deno.readTextFile(new URL(component, engineManifestURL)),
    });
  }
  const rendererRecords = [];
  const rendererNames = new Set();
  for (const component of rendererManifest.components) {
    if (!/^[a-z][a-z0-9-]*\.watpart$/.test(component) ||
      rendererNames.has(component)) {
      throw new Error(`Unsafe or duplicate renderer component: ${component}`);
    }
    rendererNames.add(component);
    rendererRecords.push({
      component,
      text: await Deno.readTextFile(new URL(component, RENDERER_MANIFEST_URL)),
    });
  }
  for (const record of extension?.components ?? []) {
    if (rendererNames.has(record.component)) {
      throw new Error(`Renderer core extension component ${record.component} is also a Sandom component`);
    }
    rendererNames.add(record.component);
    rendererRecords.push(record);
  }
  // Every component of renderer-core: the engine, the renderer and the DOM
  // core; the section carries those with the host marker, which a host
  // reads by name. The DOM core's engine-names.watpart names engine rows
  // and defines none.
  const { rows: layoutRows, hostRows } = readLayoutRows([
    ...engineRecords,
    ...rendererRecords,
    ...componentRecords,
  ]);
  // The host constants that the extension's own components define, for the
  // module of constants that the extension build writes.
  const extensionHostRows = extension === null ? null : readLayoutRows(extension.components).hostRows;
  assertImageRequestPrefix(layoutRows);
  for (const record of [...engineRecords, ...rendererRecords, ...componentRecords]) {
    record.text = substituteNamedOffsets(record.component, record.text, layoutRows);
  }
  assertMemoryMap(Object.fromEntries(layoutRows));
  for (
    const { component, text } of [
      ...componentRecords,
      ...engineRecords,
      ...rendererRecords,
    ]
  ) {
    if (text.trim().length === 0) {
      throw new Error(`Empty renderer WebAssembly component: ${component}`);
    }
  }

  const urlParserBytes = await Deno.readFile(URL_PARSER_URL);
  const sourceDigestInput = JSON.stringify({
    manifest: JSON.parse(manifestText),
    rendererManifest,
    ...(extension === null ? {} : { extensionManifest: extension.manifest }),
    engineManifest,
    engineComponents: engineRecords,
    rendererComponents: rendererRecords,
    interfaces: interfaces.source,
    components: componentRecords,
    urlParser: hexadecimal(new Uint8Array(await crypto.subtle.digest("SHA-256", urlParserBytes))),
  });
  const sourceDigest = await sha256(sourceDigestInput);
  const { records: composed, hbBindings } = composeRendererCore(
    componentRecords,
    engineRecords,
    rendererManifest.engineNamespace,
    rendererRecords,
  );
  const { records } = applyExplicitStack(composed, EXPLICIT_STACK);
  await updateGeneratedFile(
    new URL(hbBindings.component, RENDERER_DIRECTORY), hbBindings.text, checkSandom,
  );
  const aggregate = `;; Generated from renderer-core.manifest.json. Edit the maintained components, not this file.\n(module\n${
    records.map(({ component, text }) =>
      `  ;; component: ${component}\n${text.trimEnd()}\n`
    ).join("\n")
  })\n`;
  const aggregateDigest = await sha256(aggregate);
  assertDataSegmentsDisjoint(aggregate);
  assertGuardedCallsBranch(aggregate, extension === null ? "the renderer core" : extension.manifest.module);
  // The assembled text of renderer-core.wasm; an extension build keeps
  // none.
  if (extension === null) await updateGeneratedFile(WAT_URL, aggregate, check);

  const assembled = await assembleWat(aggregate, extension === null ? "the renderer core" : extension.manifest.module);
  const section = layoutSection(hostRows);
  const bytes = new Uint8Array(assembled.length + section.length);
  bytes.set(assembled);
  bytes.set(section, assembled.length);
  const wasmURL = extension?.wasm ?? WASM_URL;
  if (check) {
    const current = await Deno.readFile(wasmURL);
    if (
      current.length !== bytes.length ||
      current.some((byte, index) => byte !== bytes[index])
    ) {
      throw new Error(`Stale generated file: ${wasmURL.pathname}`);
    }
  } else {
    if (extension !== null) await Deno.mkdir(new URL(".", wasmURL), { recursive: true });
    await Deno.writeFile(wasmURL, bytes);
  }
  await updateGeneratedFile(
    extension?.digests ?? DIGESTS_URL,
    JSON.stringify({ kind: "sandom/renderer-core-digests", version: 1, sourceDigest, aggregateDigest }, null, 2) + "\n",
    check,
  );
  if (extension !== null) {
    await updateGeneratedFile(extension.constants, extensionConstantsModule(extension.manifest.module, extensionHostRows), check);
  }
  console.log(JSON.stringify({
    kind: check
      ? "sandom/renderer-webassembly-check"
      : "sandom/renderer-webassembly-build",
    version: 1,
    sourceDigest,
    aggregateDigest,
    byteLength: bytes.byteLength,
  }));
}

if (import.meta.main) {
  const usage = "Usage: deno run -A core/tools/build-dom-wasm.js [--check] [--extension <manifest path or URL>]";
  let check = false;
  let extension = null;
  for (let index = 0; index < Deno.args.length; index++) {
    const argument = Deno.args[index];
    if (argument === "--check" && !check) check = true;
    else if (argument === "--extension" && extension === null && index + 1 < Deno.args.length) {
      extension = new URL(Deno.args[++index], `file://${Deno.cwd()}/`);
    } else throw new Error(usage);
  }
  await buildRendererCore({ check, extension });
}
