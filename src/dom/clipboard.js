// The asynchronous clipboard (Clipboard API and events, §4 and §5):
// navigator.clipboard and ClipboardItem.
//
// The system clipboard is host state. The host supplies it as the component
// environment's `clipboard`: { read() → Promise<ClipboardItem[]>,
// write(items) → Promise<void> }. Without one, each environment keeps its
// own clipboard in memory, which starts empty (memoryClipboard). A host
// clipboard that refuses an operation rejects, and the page's promise
// rejects with that error.
import { SDEventTarget } from "./events.js";

const constructorToken = Symbol("Clipboard");

// The types that every user agent supports (§5.3, "mandatory data types").
const MANDATORY_TYPES = new Set(["text/plain", "text/html", "image/png"]);

export class ClipboardItem {
  #representations;
  #presentationStyle;

  // `items`: type → a Blob, a string, or a promise of one.
  constructor(items, options = {}) {
    if (items === null || typeof items !== "object") {
      throw new TypeError("ClipboardItem takes a record of types to data");
    }
    const entries = Object.entries(items);
    if (entries.length === 0) throw new TypeError("ClipboardItem takes at least one representation");
    const style = options?.presentationStyle ?? "unspecified";
    if (!["unspecified", "inline", "attachment"].includes(style)) {
      throw new TypeError(`ClipboardItem presentationStyle is unspecified, inline or attachment; it received ${style}`);
    }
    this.#representations = new Map(entries.map(([type, data]) => [type, Promise.resolve(data)]));
    this.#presentationStyle = style;
  }

  get types() {
    return Object.freeze([...this.#representations.keys()]);
  }

  get presentationStyle() {
    return this.#presentationStyle;
  }

  // The representation of `type` as a Blob of that type.
  async getType(type) {
    const representation = this.#representations.get(String(type));
    if (representation === undefined) {
      throw new DOMException(`The ClipboardItem has no ${type} representation; it has ${this.types.join(", ")}`, "NotFoundError");
    }
    const data = await representation;
    return data instanceof Blob ? data : new Blob([String(data)], { type: String(type) });
  }

  static supports(type) {
    return MANDATORY_TYPES.has(String(type)) || String(type).startsWith("web ");
  }
}

// A clipboard that holds the last written items in memory.
export function memoryClipboard() {
  let items = [];
  return Object.freeze({
    read: () => Promise.resolve(items),
    write: (written) => {
      items = written;
      return Promise.resolve();
    },
  });
}

const clipboardHosts = new WeakMap();

export class Clipboard extends SDEventTarget {
  constructor(token, host) {
    if (token !== constructorToken) throw new TypeError("Illegal constructor");
    super();
    clipboardHosts.set(this, host);
  }

  async read() {
    return [...await clipboardHosts.get(this).read()];
  }

  // The text/plain representation of the first item that has one, or "".
  async readText() {
    for (const item of await clipboardHosts.get(this).read()) {
      if (item.types.includes("text/plain")) return await (await item.getType("text/plain")).text();
    }
    return "";
  }

  async write(items) {
    const written = [...items];
    for (const item of written) {
      if (!(item instanceof ClipboardItem)) throw new TypeError("Clipboard.write takes ClipboardItem objects");
    }
    await clipboardHosts.get(this).write(written);
  }

  async writeText(data) {
    await clipboardHosts.get(this).write([new ClipboardItem({ "text/plain": String(data) })]);
  }
}

// Each prototype's class string is its interface's name (Web IDL §3.7.3).
for (const [name, interfaceObject] of [["Clipboard", Clipboard], ["ClipboardItem", ClipboardItem]]) {
  Object.defineProperty(interfaceObject.prototype, Symbol.toStringTag, { value: name, configurable: true });
}

export function createClipboard(host) {
  if (host === null || typeof host?.read !== "function" || typeof host?.write !== "function") {
    throw new TypeError("environment.clipboard must have read() and write(items) functions");
  }
  return new Clipboard(constructorToken, host);
}
