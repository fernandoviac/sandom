import { updateGeneratedFile } from "./generate-dom-interfaces.js";
import { fillProperty, generalCategories } from "./generate-line-break-data.js";

// The character classes of Blink's justification opportunities
// (JustificationContext::CheckOpportunity in Chromium's
// justification_opportunity.cc) from Unicode 17.0.0 Scripts.txt,
// PropList.txt, UnicodeData.txt and emoji-data.txt. The renderer engine's
// text-align: justify (core/engine/engine-justify.watpart) reads them.
//
// Class numbers are the engine's $JUSTIFY_CLASS_* constants:
// IGNORABLE is Default_Ignorable_Code_Point (no opportunity, and the
// character does not change the state of the next one); CJK is Blink's
// IsCjkIdeographOrSymbol (an opportunity before and after it for
// text-justify: auto); CURSIVE is a character of a cursive script
// (IsCursiveScript), which text-justify: inter-character does not
// separate from its neighbor of the same kind.
export const JUSTIFICATION_CLASS_NUMBERS = Object.freeze({ OTHER: 0, CJK: 1, CURSIVE: 2, IGNORABLE: 3 });

const LIMIT = 0x110000;

// kIsCjkIdeographOrSymbolArray and kIsCjkIdeographOrSymbolRanges of
// Chromium's character_property_data.h. Blink also marks every
// Emoji_Presentation code point, and the Extended_Pictographic code points
// of RGI emoji ZWJ and modifier sequences, which this table leaves out.
const CJK_CODE_POINTS = Object.freeze([
  0x2C7, 0x2CA, 0x2CB, 0x2D9, 0x2020, 0x2021, 0x2030, 0x203B, 0x203C, 0x2042, 0x2047, 0x2048,
  0x2049, 0x2051, 0x20DD, 0x20DE, 0x2100, 0x2103, 0x2105, 0x2109, 0x210A,
  0x2113, 0x2116, 0x2121, 0x212B, 0x213B, 0x2150, 0x2151, 0x2152, 0x217F,
  0x2189, 0x2307, 0x2312, 0x23CE, 0x2423, 0x25A0, 0x25A1, 0x25A2, 0x25AA,
  0x25AB, 0x25B1, 0x25B2, 0x25B3, 0x25B6, 0x25B7, 0x25BC, 0x25BD, 0x25C0,
  0x25C1, 0x25C6, 0x25C7, 0x25C9, 0x25CB, 0x25CC, 0x25EF, 0x2605, 0x2606,
  0x260E, 0x2616, 0x2617, 0x26A0, 0x2713, 0x271A, 0x273F, 0x2740, 0x2756,
  0x2763, 0x2B1A, 0xFE10, 0xFE11, 0xFE12, 0xFE19, 0xFF1D,
  0x1F100, 0x1F200, 0x1F237, 0x1F32C, 0x1F336, 0x1F37D, 0x1F43F, 0x1F54F,
  0x1F93B, 0x1F946,
]);
const CJK_RANGES = Object.freeze([
  0x2E80, 0x2FDF, 0x31C0, 0x31EF, 0x3400, 0x4DBF, 0x4E00, 0x9FFF, 0xF900, 0xFAFF, 0x20000, 0x2FFFF,
  0x2156, 0x215A, 0x2160, 0x216B, 0x2170, 0x217B, 0x23BE, 0x23CC,
  0x2460, 0x2492, 0x249C, 0x24FF, 0x25CE, 0x25D3, 0x25E2, 0x25E6,
  0x2600, 0x2603, 0x2660, 0x266F,
  0x2672, 0x267D, 0x2776, 0x277F,
  0x2FF0, 0x302D, 0x3031, 0x312F,
  0x3190, 0x31BF,
  0x3200, 0x33FF,
  0x4DC0, 0x4DFF,
  0xF860, 0xF862,
  0xFE30, 0xFE6F,
  0xFF00, 0xFF0C, 0xFF0E, 0xFF1A, 0xFF1F, 0xFFEF,
  0x16FE0, 0x16FFF,
  0x17000, 0x187FF,
  0x18800, 0x18AFF,
  0x1B000, 0x1B0FF,
  0x1B100, 0x1B12F,
  0x1B170, 0x1B2FF,
  0x1F110, 0x1F129, 0x1F130, 0x1F149, 0x1F150, 0x1F169, 0x1F170, 0x1F189,
  0x1F202, 0x1F219, 0x1F21B, 0x1F22E, 0x1F230, 0x1F231, 0x1F23B, 0x1F24F,
  0x1F252, 0x1F2FF, 0x1F321, 0x1F32A, 0x1F394, 0x1F39F, 0x1F3CD, 0x1F3CE,
  0x1F3D4, 0x1F3DF, 0x1F3F1, 0x1F3F2, 0x1F3F5, 0x1F3F7, 0x1F4FD, 0x1F4FE,
  0x1F53E, 0x1F54A, 0x1F568, 0x1F573, 0x1F576, 0x1F579, 0x1F57B, 0x1F58F,
  0x1F591, 0x1F594, 0x1F597, 0x1F5A3, 0x1F5A5, 0x1F5E7, 0x1F5E9, 0x1F5FA,
  0x1F650, 0x1F67F, 0x1F6C6, 0x1F6CB, 0x1F6CD, 0x1F6CF, 0x1F6D3, 0x1F6D4,
  0x1F6D9, 0x1F6DB, 0x1F6E0, 0x1F6EA, 0x1F6ED, 0x1F6F3, 0x1F6FD, 0x1F6FF,
  0x1F900, 0x1F90B, 0x1FAC9, 0x1FACC,
]);
// The scripts of Blink's IsCursiveScript.
const CURSIVE_SCRIPTS = new Set(["Arabic", "Hanifi_Rohingya", "Mandaic", "Mongolian", "Nko", "Phags_Pa", "Syriac"]);

// Returns [start, class] runs covering U+0000..U+10FFFF, in order.
export function justificationRuns({ emojiData, propList, scripts, unicodeData }) {
  const classes = new Uint8Array(LIMIT);
  const cursive = fillProperty(scripts, "# Scripts-17.0.0.txt", (name) => CURSIVE_SCRIPTS.has(name) ? 1 : null);
  for (let codePoint = 0; codePoint < LIMIT; codePoint++) {
    if (cursive[codePoint]) classes[codePoint] = JUSTIFICATION_CLASS_NUMBERS.CURSIVE;
  }
  const presentation = fillProperty(emojiData, "# emoji-data.txt", (name) => name === "Emoji_Presentation" ? 1 : null);
  for (let codePoint = 0; codePoint < LIMIT; codePoint++) {
    if (presentation[codePoint]) classes[codePoint] = JUSTIFICATION_CLASS_NUMBERS.CJK;
  }
  for (let index = 0; index < CJK_RANGES.length; index += 2) {
    classes.fill(JUSTIFICATION_CLASS_NUMBERS.CJK, CJK_RANGES[index], CJK_RANGES[index + 1] + 1);
  }
  for (const codePoint of CJK_CODE_POINTS) classes[codePoint] = JUSTIFICATION_CLASS_NUMBERS.CJK;
  // DerivedCoreProperties.txt: Default_Ignorable_Code_Point is
  // Other_Default_Ignorable_Code_Point + Cf + Variation_Selector
  // - White_Space - FFF9..FFFB - 13430..1343F - Prepended_Concatenation_Mark.
  const property = (name) => fillProperty(propList, "# PropList-17.0.0.txt", (value) => value === name ? 1 : null);
  const otherIgnorable = property("Other_Default_Ignorable_Code_Point");
  const variationSelector = property("Variation_Selector");
  const whiteSpace = property("White_Space");
  const prepended = property("Prepended_Concatenation_Mark");
  const categories = generalCategories(unicodeData);
  for (let codePoint = 0; codePoint < LIMIT; codePoint++) {
    const ignorable = (otherIgnorable[codePoint] || categories[codePoint] === "Cf" || variationSelector[codePoint]) &&
      !whiteSpace[codePoint] && !prepended[codePoint] &&
      !(codePoint >= 0xFFF9 && codePoint <= 0xFFFB) && !(codePoint >= 0x13430 && codePoint <= 0x1343F);
    if (ignorable) classes[codePoint] = JUSTIFICATION_CLASS_NUMBERS.IGNORABLE;
  }
  const runs = [];
  for (let codePoint = 0; codePoint < LIMIT; codePoint++) {
    if (codePoint === 0 || classes[codePoint] !== classes[codePoint - 1]) runs.push([codePoint, classes[codePoint]]);
  }
  return runs;
}

export function generateJustificationData(inputs) {
  const runs = justificationRuns(inputs);
  const bytes = new Uint8Array(runs.length * 4);
  const view = new DataView(bytes.buffer);
  // One u32 per run: the first code point in bits 2-22, the class in bits 0-1.
  runs.forEach(([start, number], index) => view.setUint32(index * 4, (start << 2) | number, true));
  const rows = [];
  for (let offset = 0; offset < bytes.length; offset += 64) {
    rows.push('    "' + [...bytes.subarray(offset, offset + 64)].map((byte) => "\\" + byte.toString(16).padStart(2, "0")).join("") + '"');
  }
  return `  ;; Generated by core/tools/generate-justification-data.js from Unicode 17.0.0
  ;; Scripts.txt, PropList.txt, UnicodeData.txt and emoji-data.txt, after
  ;; Blink's JustificationContext; passive, lazy, instance-owned. Each u32
  ;; run holds its first code point (U+0000..U+10FFFF) in bits 2-22 and its
  ;; $JUSTIFY_CLASS_* class in bits 0-1.
  (global $justificationDataBase (mut i32) (i32.const 0))
  (global $JUSTIFICATION_RUN_COUNT i32 (i32.const ${runs.length}))
  (data $justificationData
${rows.join("\n")})
  (func $justificationDataEnsure
    (if (i32.eqz (global.get $justificationDataBase))
      (then
        (global.set $justificationDataBase (call $hb_malloc (i32.const ${bytes.length})))
        ;; The allocator reports exhaustion with a null pointer.
        (if (i32.eqz (global.get $justificationDataBase)) (then (unreachable)))
        (memory.init $justificationData (global.get $justificationDataBase) (i32.const 0) (i32.const ${bytes.length}))
        (data.drop $justificationData))))
`;
}

export async function readJustificationInputs() {
  const read = (name) => Deno.readTextFile(new URL(`../data/unicode/17.0.0/${name}`, import.meta.url));
  const [emojiData, propList, scripts, unicodeData] = await Promise.all(
    ["emoji-data.txt", "PropList.txt", "Scripts.txt", "UnicodeData.txt"].map(read),
  );
  return { emojiData, propList, scripts, unicodeData };
}

export async function writeJustificationData(check = false) {
  await updateGeneratedFile(
    new URL("../engine/engine-justification-data.watpart", import.meta.url),
    generateJustificationData(await readJustificationInputs()),
    check,
  );
}
