// The address of a hyperlink (HTML §4.6.3, HTMLHyperlinkElementUtils) of a
// and area elements, and of base (HTML §4.2.3). The attribute `href` holds
// it: each member parses the attribute against the base URL of the document
// when a script reads it, so it follows a change of the attribute and of the
// base.

// The parts of a URL that a script reads and writes.
const COMPONENTS = Object.freeze(["protocol", "username", "password", "host", "hostname", "port", "pathname", "search", "hash"]);

const urlOf = (element) => {
  const value = element.getAttribute("href");
  return value === null ? null : URL.parse(value, element.baseURI);
};

function define(prototype, members) {
  const descriptors = Object.getOwnPropertyDescriptors(members);
  for (const descriptor of Object.values(descriptors)) descriptor.enumerable = true;
  Object.defineProperties(prototype, descriptors);
}

// href, origin, the components and toString() on `prototype`.
export function installHyperlinkMembers(prototype) {
  define(prototype, {
    get href() {
      return urlOf(this)?.href ?? this.getAttribute("href") ?? "";
    },
    set href(value) {
      this.setAttribute("href", `${value}`.toWellFormed());
    },
    get origin() {
      return urlOf(this)?.origin ?? "";
    },
    toString() {
      return this.href;
    },
  });
  for (const name of COMPONENTS) {
    define(prototype, {
      get [name]() {
        return urlOf(this)?.[name] ?? (name === "protocol" ? ":" : "");
      },
      // A link without an address that parses keeps its attribute.
      set [name](value) {
        const text = `${value}`;
        const url = urlOf(this);
        if (url === null) return;
        url[name] = text;
        this.setAttribute("href", url.href);
      },
    });
  }
}

// The text of an a element: its descendant text content.
export function installAnchorText(prototype) {
  define(prototype, {
    get text() {
      return this.textContent;
    },
    set text(value) {
      this.textContent = `${value}`;
    },
  });
}

// base.href: the address against the document's own, which no base changes.
export function installBaseAddress(prototype) {
  define(prototype, {
    get href() {
      const value = this.getAttribute("href") ?? "";
      return URL.parse(value, this.ownerDocument.URL)?.href ?? value;
    },
    set href(value) {
      this.setAttribute("href", `${value}`.toWellFormed());
    },
  });
}
