// The layout constants of a WebAssembly module and its custom section
// "sandom.layout" (docs/specifications/logic-placement.md, "One source for
// each format constant"). A host reads the section by name.

// A layout constant that a host reads carries the marker `(; host ;)` right
// after its global: `(global $NAME i32 (i32.const 4)) (; host ;)`.
const LAYOUT_GLOBAL =
  /\(global \$([A-Z][A-Za-z0-9_]*)\s+(?:\(mut i32\)|i32)\s+\(i32\.const (-?(?:0x[0-9A-Fa-f]+|\d+))\)\)([ \t]*\(; host ;\))?/g;

// Each i32 global with a constant initializer and a name that starts
// upper-case in the components `records` ({ component, text }), by name:
// `rows` holds every one, which WAT names in offsets and other constants;
// `hostRows` holds those with the host marker, which the section carries. A
// name that two components define fails the build.
export function layoutRows(records) {
  const rows = new Map();
  const hostRows = new Map();
  const owners = new Map();
  for (const { component, text } of records) {
    for (const match of text.matchAll(LAYOUT_GLOBAL)) {
      if (owners.has(match[1])) {
        throw new Error(`The layout constant ${match[1]} is defined in ${owners.get(match[1])} and ${component}; keep one`);
      }
      owners.set(match[1], component);
      rows.set(match[1], Number(match[2]));
      if (match[3] !== undefined) hostRows.set(match[1], Number(match[2]));
    }
  }
  return { rows, hostRows };
}

// A load or store may name its static offset with a layout constant,
// `offset=$CMD_RECT_OFFSET_W`, so that the record's single global is also
// the immediate the instruction carries, and a global may take another
// component's constant, `(i32.const $NODE_WIDTH)`. The build writes the
// constant's value in its place; an unknown name fails.
export function substituteNamedOffsets(component, text, rows) {
  return text.replace(/offset=\$([A-Za-z][A-Za-z0-9_]*)/g, (_, name) => {
    const value = rows.get(name);
    if (!Number.isInteger(value) || value < 0) {
      throw new Error(`${component}: offset=$${name} names no nonnegative layout constant (found ${value}); define it as an i32 global`);
    }
    return `offset=${value}`;
  }).replace(/\(i32\.const \$([A-Z][A-Za-z0-9_]*)\)/g, (_, name) => {
    const value = rows.get(name);
    if (!Number.isInteger(value)) {
      throw new Error(`${component}: (i32.const $${name}) names no layout constant (found ${value}); define it as an i32 global`);
    }
    return `(i32.const ${value})`;
  });
}

// The custom section "sandom.layout": u32 row count, then for each row u16
// name length, the UTF-8 name and its f64 value.
export function layoutSection(rows) {
  const encoder = new TextEncoder();
  const names = [...rows.keys()].map((name) => encoder.encode(name));
  const payload = new Uint8Array(4 + names.reduce((total, name) => total + 2 + name.length + 8, 0));
  const view = new DataView(payload.buffer);
  view.setUint32(0, rows.size, true);
  let at = 4;
  let index = 0;
  for (const value of rows.values()) {
    const name = names[index++];
    view.setUint16(at, name.length, true);
    payload.set(name, at + 2);
    view.setFloat64(at + 2 + name.length, value, true);
    at += 2 + name.length + 8;
  }
  const sectionName = encoder.encode("sandom.layout");
  const leb = (value) => {
    const bytes = [];
    do {
      let byte = value & 0x7f;
      value >>>= 7;
      if (value !== 0) byte |= 0x80;
      bytes.push(byte);
    } while (value !== 0);
    return bytes;
  };
  const content = [...leb(sectionName.length), ...sectionName];
  return new Uint8Array([0, ...leb(content.length + payload.length), ...content, ...payload]);
}
