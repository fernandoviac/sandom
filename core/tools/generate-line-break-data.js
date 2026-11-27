import { updateGeneratedFile } from "./generate-dom-interfaces.js";

// Unicode 17.0.0 Line_Break classes (UAX #14) and the other properties the
// renderer engine's line breaker (core/engine/engine-line-break.watpart) reads:
// East_Asian_Width F, W, or H (LB19a, LB30), Extended_Pictographic of an
// unassigned code point (LB30b), and the General_Category groups that LB1,
// LB15a, LB15b, and Blink's word-break: keep-all test. The committed UCD
// inputs keep builds and checks deterministic and offline.
//
// Class numbers are the engine's $LB_* constants. OTHER, POX, and PRX are not
// Unicode classes: the ICU rule sets that tailor NS, EX, PO, and PR move some
// characters into them at run time.
export const LINE_BREAK_CLASS_NUMBERS = Object.freeze({
  BK: 0, CR: 1, LF: 2, CM: 3, NL: 4, SG: 5, WJ: 6, ZW: 7, GL: 8, SP: 9,
  ZWJ: 10, B2: 11, BA: 12, BB: 13, HY: 14, CB: 15, CL: 16, CP: 17, EX: 18,
  IN: 19, NS: 20, OP: 21, QU: 22, IS: 23, NU: 24, PO: 25, PR: 26, SY: 27,
  AI: 28, AK: 29, AL: 30, AP: 31, AS: 32, CJ: 33, EB: 34, EM: 35, H2: 36,
  H3: 37, HL: 38, HH: 39, ID: 40, JL: 41, JV: 42, JT: 43, RI: 44, SA: 45,
  VF: 46, VI: 47, XX: 48, OTHER: 49, POX: 50, PRX: 51,
});

// Bits 6-10 of a run: these flags shifted left by 6.
export const LINE_BREAK_FLAG_EAST_ASIAN = 0x01;
export const LINE_BREAK_FLAG_PICTOGRAPHIC_UNASSIGNED = 0x02;
// Bits 2-4 of the flags: the General_Category group.
export const LINE_BREAK_CATEGORY_SHIFT = 2;
export const LINE_BREAK_CATEGORY_NUMBERS = Object.freeze({
  OTHER: 0, LETTER_OR_NUMBER: 1, SPACING_OR_NONSPACING_MARK: 2, ENCLOSING_MARK: 3,
  INITIAL_PUNCTUATION: 4, FINAL_PUNCTUATION: 5,
});

const CODE_POINT_LIMIT = 0x110000;

function parseRange(text, line) {
  const [first, last = first] = text.trim().split("..");
  const start = parseInt(first, 16);
  const end = parseInt(last, 16);
  if (!(start >= 0 && end >= start && end < CODE_POINT_LIMIT)) {
    throw new Error(`Invalid code point range in: ${line}`);
  }
  return [start, end];
}

// Fills one value per code point from a UCD file of "range ; value" lines,
// with its "@missing" defaults first.
export function fillProperty(text, header, valueOf) {
  if (!text.startsWith(header)) throw new Error(`Line break input must be UCD ${header.slice(2)}`);
  const values = new Uint8Array(CODE_POINT_LIMIT);
  const missing = [];
  const assigned = [];
  for (const line of text.split("\n")) {
    const missingMatch = /^# @missing: ([0-9A-F.]+); (\w+)$/.exec(line.trim());
    if (missingMatch) {
      missing.push([...parseRange(missingMatch[1], line), valueOf(missingMatch[2], line)]);
      continue;
    }
    const source = line.split("#", 1)[0].trim();
    if (!source) continue;
    const [range, name] = source.split(";").map((field) => field.trim());
    const value = valueOf(name, line);
    if (value !== null) assigned.push([...parseRange(range, line), value]);
  }
  for (const [start, end, value] of [...missing, ...assigned]) values.fill(value, start, end + 1);
  return values;
}

function lineBreakClasses(lineBreak) {
  return fillProperty(lineBreak, "# LineBreak-17.0.0.txt", (name, line) => {
    const number = LINE_BREAK_CLASS_NUMBERS[name];
    if (number === undefined || number > LINE_BREAK_CLASS_NUMBERS.XX) {
      throw new Error(`Unknown Line_Break class ${name} in: ${line}`);
    }
    return number;
  });
}

function eastAsian(eastAsianWidth) {
  return fillProperty(eastAsianWidth, "# EastAsianWidth-17.0.0.txt", (name, line) => {
    if (!["A", "F", "H", "N", "Na", "W"].includes(name)) {
      throw new Error(`Unknown East_Asian_Width ${name} in: ${line}`);
    }
    return name === "F" || name === "W" || name === "H" ? 1 : 0;
  });
}

function pictographic(emojiData) {
  return fillProperty(emojiData, "# emoji-data.txt", (name) => name === "Extended_Pictographic" ? 1 : null);
}

// General_Category per code point: unlisted code points are Cn.
export function generalCategories(unicodeData) {
  const categories = new Array(CODE_POINT_LIMIT).fill("Cn");
  let rangeStart = null;
  for (const line of unicodeData.split("\n")) {
    if (!line) continue;
    const fields = line.split(";");
    const codePoint = parseInt(fields[0], 16);
    if (fields[1].endsWith(", First>")) {
      rangeStart = codePoint;
      continue;
    }
    if (fields[1].endsWith(", Last>")) {
      if (rangeStart === null) throw new Error(`Range end without start in: ${line}`);
      categories.fill(fields[2], rangeStart, codePoint + 1);
      rangeStart = null;
      continue;
    }
    categories[codePoint] = fields[2];
  }
  return categories;
}

function categoryGroup(category) {
  if (category[0] === "L" || category[0] === "N") return LINE_BREAK_CATEGORY_NUMBERS.LETTER_OR_NUMBER;
  if (category === "Mn" || category === "Mc") return LINE_BREAK_CATEGORY_NUMBERS.SPACING_OR_NONSPACING_MARK;
  if (category === "Me") return LINE_BREAK_CATEGORY_NUMBERS.ENCLOSING_MARK;
  if (category === "Pi") return LINE_BREAK_CATEGORY_NUMBERS.INITIAL_PUNCTUATION;
  if (category === "Pf") return LINE_BREAK_CATEGORY_NUMBERS.FINAL_PUNCTUATION;
  return LINE_BREAK_CATEGORY_NUMBERS.OTHER;
}

// Returns [start, class, flags] runs covering every code point, in order.
export function lineBreakRuns({ lineBreak, eastAsianWidth, emojiData, unicodeData }) {
  const classes = lineBreakClasses(lineBreak);
  const wide = eastAsian(eastAsianWidth);
  const extended = pictographic(emojiData);
  const categories = generalCategories(unicodeData);
  const runs = [];
  let previous = -1;
  for (let codePoint = 0; codePoint < CODE_POINT_LIMIT; codePoint++) {
    let flags = wide[codePoint] ? LINE_BREAK_FLAG_EAST_ASIAN : 0;
    if (extended[codePoint] && categories[codePoint] === "Cn") flags |= LINE_BREAK_FLAG_PICTOGRAPHIC_UNASSIGNED;
    flags |= categoryGroup(categories[codePoint]) << LINE_BREAK_CATEGORY_SHIFT;
    const value = (flags << 6) | classes[codePoint];
    if (value !== previous) runs.push([codePoint, classes[codePoint], flags]);
    previous = value;
  }
  return runs;
}

// Blink's pair table for two characters in U+0021..U+007F
// (LineBreakData::FillAscii in Chromium's
// character_property_data_generator.cc): true where a break is allowed
// between the first character and the second.
export function blinkAsciiPairs() {
  const FIRST = 0x21;
  const LAST = 0x7F;
  const pairs = Array.from({ length: LAST - FIRST + 1 }, () => new Array(LAST - FIRST + 1).fill(false));
  const code = (value) => typeof value === "string" ? value.charCodeAt(0) : value;
  const set = (firstMin, firstMax, secondMin, secondMax, value) => {
    for (let first = code(firstMin); first <= code(firstMax); first++) {
      for (let second = code(secondMin); second <= code(secondMax); second++) pairs[first - FIRST][second - FIRST] = value;
    }
  };
  set(FIRST, LAST, FIRST, LAST, false);
  set(FIRST, LAST, "(", "(", true);
  set(FIRST, LAST, "<", "<", true);
  set(FIRST, LAST, "[", "[", true);
  set(FIRST, LAST, "{", "{", true);
  set("-", "-", FIRST, LAST, true);
  set("?", "?", FIRST, LAST, true);
  set("-", "-", "$", "$", false);
  set(FIRST, LAST, "!", "!", false);
  set("?", "?", '"', '"', false);
  set("?", "?", "'", "'", false);
  set(FIRST, LAST, ")", ")", false);
  set(FIRST, LAST, ",", ",", false);
  set(FIRST, LAST, ".", ".", false);
  set(FIRST, LAST, "/", "/", false);
  set("-", "-", "0", "9", false);
  set(FIRST, LAST, ":", ":", false);
  set(FIRST, LAST, ";", ";", false);
  set(FIRST, LAST, "?", "?", false);
  set(FIRST, LAST, "]", "]", false);
  set(FIRST, LAST, "}", "}", false);
  set("$", "$", FIRST, LAST, false);
  set("'", "'", FIRST, LAST, false);
  set("(", "(", FIRST, LAST, false);
  set("/", "/", FIRST, LAST, false);
  set("0", "9", FIRST, LAST, false);
  set("<", "<", FIRST, LAST, false);
  set("@", "@", FIRST, LAST, false);
  set("A", "Z", FIRST, LAST, false);
  set("[", "[", FIRST, LAST, false);
  set("^", "`", FIRST, LAST, false);
  set("a", "z", FIRST, LAST, false);
  set("{", "{", FIRST, LAST, false);
  set(LAST, LAST, FIRST, LAST, false);
  return pairs;
}

// Blink's kBreakAllLineBreakClassTable (text_break_iterator.cc): for
// word-break: break-all, the classes after which a break is allowed before
// each listed class. The table holds the ICU classes; ICU's NU row is
// "NUx".
export const BLINK_BREAK_ALL_PAIRS = Object.freeze({
  AI: ["AI", "AL", "BA", "HY", "NU", "OP", "PR", "SA", "HL"],
  AL: ["AI", "AL", "BA", "HY", "NU", "OP", "PR", "SA", "HL"],
  BA: ["AI", "AL", "BA", "HY", "NU", "OP", "PR", "SA", "HL"],
  CL: ["AI", "AL", "BA", "HY", "NU", "PR", "HL"],
  EX: ["AI", "AL", "BA", "HY", "NU", "PO", "PR", "HL"],
  HY: ["NU"],
  IS: ["AI", "AL", "BA", "HY", "NU", "HL"],
  NU: ["AI", "AL", "BA", "HY", "NU", "OP", "PR", "SA", "HL"],
  PO: ["AI", "AL", "BA", "HY", "NU", "PO", "PR", "HL"],
  PR: ["PO"],
  SA: ["AI", "AL", "BA", "HY", "NU", "OP", "PR", "SA", "HL"],
  SY: ["AI", "AL", "BA", "HY", "NU", "OP", "PR", "SA", "HL"],
  CP: ["AI", "AL", "BA", "HY", "NU", "PR", "SA", "HL"],
  HL: ["AI", "AL", "BA", "HY", "NU", "OP", "PR", "SA", "HL"],
});

export function generateLineBreakData(inputs) {
  const runs = lineBreakRuns(inputs);
  const ascii = blinkAsciiPairs();
  const classCount = LINE_BREAK_CLASS_NUMBERS.XX + 1;
  const asciiOffset = runs.length * 4;
  const asciiRowBytes = 12;
  const breakAllOffset = asciiOffset + ascii.length * asciiRowBytes;
  const bytes = new Uint8Array(breakAllOffset + classCount * 8);
  const view = new DataView(bytes.buffer);
  // One u32 per run: the first code point in bits 11-31, the flags in bits
  // 6-10, the class in bits 0-5.
  runs.forEach(([start, number, flags], index) => view.setUint32(index * 4, ((start << 11) | (flags << 6) | number) >>> 0, true));
  // The ASCII pair table: one 12-byte row per first character from U+0021,
  // bit (second - 0x21) of the row set where a break is allowed.
  ascii.forEach((row, first) => {
    row.forEach((allowed, second) => {
      if (allowed) bytes[asciiOffset + first * asciiRowBytes + (second >> 3)] |= 1 << (second & 7);
    });
  });
  // The break-all table: one u64 per class before the position, bit n set
  // where class n after the position adds a break.
  for (const [before, afters] of Object.entries(BLINK_BREAK_ALL_PAIRS)) {
    let mask = 0n;
    for (const after of afters) mask |= 1n << BigInt(LINE_BREAK_CLASS_NUMBERS[after]);
    view.setBigUint64(breakAllOffset + LINE_BREAK_CLASS_NUMBERS[before] * 8, mask, true);
  }
  const rows = [];
  for (let offset = 0; offset < bytes.length; offset += 64) {
    rows.push('    "' + [...bytes.subarray(offset, offset + 64)].map((byte) => "\\" + byte.toString(16).padStart(2, "0")).join("") + '"');
  }
  return `  ;; Generated by core/tools/generate-line-break-data.js from Unicode 17.0.0
  ;; LineBreak.txt, EastAsianWidth.txt, emoji-data.txt, and UnicodeData.txt,
  ;; and from Blink's line break pair tables; passive, lazy, instance-owned.
  ;; Each u32 class run holds its first code point in bits 11-31, its
  ;; $LB_FLAG_* bits in bits 6-10, and its $LB_* class in bits 0-5. The
  ;; ASCII pair table at $LINE_BREAK_ASCII_OFFSET has one 12-byte row per
  ;; character from U+0021 to U+007F, with bit (second - 0x21) set where
  ;; Blink allows a break between the two characters. The break-all table at
  ;; $LINE_BREAK_BREAK_ALL_OFFSET has one u64 per class before a position,
  ;; with bit n set where class n after it adds a break.
  (global $lineBreakDataBase (mut i32) (i32.const 0))
  (global $LINE_BREAK_RUN_COUNT i32 (i32.const ${runs.length}))
  (global $LINE_BREAK_ASCII_OFFSET i32 (i32.const ${asciiOffset}))
  (global $LINE_BREAK_BREAK_ALL_OFFSET i32 (i32.const ${breakAllOffset}))
  (data $lineBreakData
${rows.join("\n")})
  (func $lineBreakDataEnsure
    (if (i32.eqz (global.get $lineBreakDataBase))
      (then
        (global.set $lineBreakDataBase (call $hb_malloc (i32.const ${bytes.length})))
        ;; The allocator reports exhaustion with a null pointer.
        (if (i32.eqz (global.get $lineBreakDataBase)) (then (unreachable)))
        (memory.init $lineBreakData (global.get $lineBreakDataBase) (i32.const 0) (i32.const ${bytes.length}))
        (data.drop $lineBreakData))))
`;
}

export async function readLineBreakInputs() {
  const read = (name) => Deno.readTextFile(new URL(`../data/unicode/17.0.0/${name}`, import.meta.url));
  const [lineBreak, eastAsianWidth, emojiData, unicodeData] = await Promise.all([
    read("LineBreak.txt"), read("EastAsianWidth.txt"), read("emoji-data.txt"), read("UnicodeData.txt"),
  ]);
  return { lineBreak, eastAsianWidth, emojiData, unicodeData };
}

export async function writeLineBreakData(check = false) {
  await updateGeneratedFile(
    new URL("../engine/engine-line-break-data.watpart", import.meta.url),
    generateLineBreakData(await readLineBreakInputs()),
    check,
  );
}
