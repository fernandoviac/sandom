import { updateGeneratedFile } from "./generate-dom-interfaces.js";

// Unicode 17.0.0 Bidi_Class and paired brackets (UAX #9) for the renderer
// engine's inline bidirectional resolution (core/engine/engine-bidi.watpart).
// The committed UCD inputs keep builds and checks deterministic and offline.
//
// Class numbers are the engine's $BIDI_CLASS_* constants.
export const BIDI_CLASS_NUMBERS = Object.freeze({
  L: 0, R: 1, AL: 2, EN: 3, ES: 4, ET: 5, AN: 6, CS: 7, NSM: 8, BN: 9, B: 10,
  S: 11, WS: 12, ON: 13, LRE: 14, LRO: 15, RLE: 16, RLO: 17, PDF: 18, LRI: 19,
  RLI: 20, FSI: 21, PDI: 22,
});

const LONG_CLASS_NAMES = Object.freeze({
  Left_To_Right: "L", Right_To_Left: "R", Arabic_Letter: "AL",
  European_Number: "EN", European_Separator: "ES", European_Terminator: "ET",
  Arabic_Number: "AN", Common_Separator: "CS", Nonspacing_Mark: "NSM",
  Boundary_Neutral: "BN", Paragraph_Separator: "B", Segment_Separator: "S",
  White_Space: "WS", Other_Neutral: "ON", Left_To_Right_Embedding: "LRE",
  Left_To_Right_Override: "LRO", Right_To_Left_Embedding: "RLE",
  Right_To_Left_Override: "RLO", Pop_Directional_Format: "PDF",
  Left_To_Right_Isolate: "LRI", Right_To_Left_Isolate: "RLI",
  First_Strong_Isolate: "FSI", Pop_Directional_Isolate: "PDI",
});

const CODE_POINT_LIMIT = 0x110000;

function classNumber(name, line) {
  const number = BIDI_CLASS_NUMBERS[LONG_CLASS_NAMES[name] ?? name];
  if (number === undefined) throw new Error(`Unknown Bidi_Class ${name} in: ${line}`);
  return number;
}

function parseRange(text, line) {
  const [first, last = first] = text.trim().split("..");
  const start = parseInt(first, 16);
  const end = parseInt(last, 16);
  if (!(start >= 0 && end >= start && end < CODE_POINT_LIMIT)) {
    throw new Error(`Invalid code point range in: ${line}`);
  }
  return [start, end];
}

// Returns [start, class] runs covering every code point, in order.
export function bidiClassRuns(derivedBidiClass) {
  if (!derivedBidiClass.startsWith("# DerivedBidiClass-17.0.0.txt")) {
    throw new Error("Bidi class input must be UCD 17.0.0 DerivedBidiClass.txt");
  }
  const classes = new Uint8Array(CODE_POINT_LIMIT);
  const missing = [];
  const assigned = [];
  for (const line of derivedBidiClass.split("\n")) {
    const missingMatch = /^# @missing: ([0-9A-F.]+); (\w+)$/.exec(line.trim());
    if (missingMatch) {
      missing.push([...parseRange(missingMatch[1], line), classNumber(missingMatch[2], line)]);
      continue;
    }
    const source = line.split("#", 1)[0].trim();
    if (!source) continue;
    const [range, name] = source.split(";").map((field) => field.trim());
    assigned.push([...parseRange(range, line), classNumber(name, line)]);
  }
  // Defaults apply in file order (the whole range first, then the blocks
  // that default to R, AL, or ET); listed values override every default.
  for (const [start, end, number] of [...missing, ...assigned]) classes.fill(number, start, end + 1);
  const runs = [];
  for (let codePoint = 0; codePoint < CODE_POINT_LIMIT; codePoint++) {
    if (codePoint === 0 || classes[codePoint] !== classes[codePoint - 1]) {
      runs.push([codePoint, classes[codePoint]]);
    }
  }
  return runs;
}

// Returns [codePoint, pairedBracket, opening] for every Bidi_Paired_Bracket
// entry, in code point order.
export function bidiBracketPairs(bidiBrackets) {
  if (!bidiBrackets.startsWith("# BidiBrackets-17.0.0.txt")) {
    throw new Error("Bracket input must be UCD 17.0.0 BidiBrackets.txt");
  }
  const pairs = [];
  for (const line of bidiBrackets.split("\n")) {
    const source = line.split("#", 1)[0].trim();
    if (!source) continue;
    const [codePoint, paired, type] = source.split(";").map((field) => field.trim());
    if (type !== "o" && type !== "c") throw new Error(`Unknown Bidi_Paired_Bracket_Type in: ${line}`);
    pairs.push([parseInt(codePoint, 16), parseInt(paired, 16), type === "o"]);
  }
  pairs.sort((left, right) => left[0] - right[0]);
  return pairs;
}

export function generateBidiData(derivedBidiClass, bidiBrackets) {
  const runs = bidiClassRuns(derivedBidiClass);
  const pairs = bidiBracketPairs(bidiBrackets);
  const bytes = new Uint8Array(runs.length * 4 + pairs.length * 8);
  const view = new DataView(bytes.buffer);
  // One u32 per run: the first code point in bits 5-25, the class below.
  runs.forEach(([start, number], index) => view.setUint32(index * 4, (start << 5) | number, true));
  // Two u32 per bracket: its code point, then its paired bracket shifted
  // left by one with bit 0 set for an opening bracket.
  const bracketOffset = runs.length * 4;
  pairs.forEach(([codePoint, paired, opening], index) => {
    view.setUint32(bracketOffset + index * 8, codePoint, true);
    view.setUint32(bracketOffset + index * 8 + 4, (paired << 1) | (opening ? 1 : 0), true);
  });
  const rows = [];
  for (let offset = 0; offset < bytes.length; offset += 64) {
    rows.push('    "' + [...bytes.subarray(offset, offset + 64)].map((byte) => "\\" + byte.toString(16).padStart(2, "0")).join("") + '"');
  }
  return `  ;; Generated by core/tools/generate-bidi-data.js from Unicode 17.0.0
  ;; DerivedBidiClass.txt and BidiBrackets.txt; passive, lazy,
  ;; instance-owned. Each u32 class run holds its first code point in bits
  ;; 5-25 and its $BIDI_CLASS_* number below. Each bracket entry at
  ;; $BIDI_BRACKET_OFFSET is its code point, then its paired bracket shifted
  ;; left by one with bit 0 set for an opening bracket, in code point order.
  (global $bidiDataBase (mut i32) (i32.const 0))
  (global $BIDI_CLASS_RUN_COUNT i32 (i32.const ${runs.length}))
  (global $BIDI_BRACKET_OFFSET i32 (i32.const ${bracketOffset}))
  (global $BIDI_BRACKET_COUNT i32 (i32.const ${pairs.length}))
  (data $bidiData
${rows.join("\n")})
  (func $bidiDataEnsure
    (if (i32.eqz (global.get $bidiDataBase))
      (then
        (global.set $bidiDataBase (call $hb_malloc (i32.const ${bytes.length})))
        ;; The allocator reports exhaustion with a null pointer.
        (if (i32.eqz (global.get $bidiDataBase)) (then (unreachable)))
        (memory.init $bidiData (global.get $bidiDataBase) (i32.const 0) (i32.const ${bytes.length}))
        (data.drop $bidiData))))
`;
}

export async function writeBidiData(check = false) {
  const [derivedBidiClass, bidiBrackets] = await Promise.all([
    Deno.readTextFile(new URL("../data/unicode/17.0.0/DerivedBidiClass.txt", import.meta.url)),
    Deno.readTextFile(new URL("../data/unicode/17.0.0/BidiBrackets.txt", import.meta.url)),
  ]);
  await updateGeneratedFile(
    new URL("../engine/engine-bidi-data.watpart", import.meta.url),
    generateBidiData(derivedBidiClass, bidiBrackets),
    check,
  );
}
