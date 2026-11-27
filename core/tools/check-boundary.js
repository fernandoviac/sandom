// The core's boundary: a core file reads and imports only core files, the
// third-party modules in vendor/ and remote packages. A host depends on the
// core; the core depends on no host. This check reads every module
// specifier, dynamic import and `new URL(…, import.meta.url)` of the core's
// JavaScript files, and every relative path of its manifests, and fails for
// one that resolves to another part of the repository.
//
// Usage:
//   deno run --allow-read core/tools/check-boundary.js

const CORE = new URL("../", import.meta.url);
const REPOSITORY = new URL("../", CORE);
const ALLOWED = [CORE.href, new URL("vendor/", REPOSITORY).href];

const SPECIFIERS = [
  /\bfrom\s+["']([^"']+)["']/g,
  /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g,
  /\bimport\s+["']([^"']+)["']/g,
  /new URL\(\s*[`"']([^`"'$]+)[`"']\s*,\s*import\.meta\.url\s*\)/g,
];

async function* files(directory) {
  for await (const entry of Deno.readDir(directory)) {
    const url = new URL(entry.name + (entry.isDirectory ? "/" : ""), directory);
    if (entry.isDirectory && entry.name !== "build" && entry.name !== "data") yield* files(url);
    else if (entry.isFile) yield url;
  }
}

function outside(target) {
  return target.startsWith(REPOSITORY.href) && !ALLOWED.some((prefix) => target.startsWith(prefix));
}

export async function boundaryViolations() {
  const violations = [];
  for await (const url of files(CORE)) {
    const path = url.href.slice(REPOSITORY.href.length);
    if (url.pathname.endsWith(".js")) {
      const text = await Deno.readTextFile(url);
      for (const pattern of SPECIFIERS) {
        for (const [, specifier] of text.matchAll(pattern)) {
          if (!specifier.startsWith(".")) continue;
          const target = new URL(specifier, url).href;
          if (outside(target)) violations.push(`${path}: ${specifier}`);
        }
      }
    } else if (url.pathname.endsWith(".manifest.json")) {
      const text = await Deno.readTextFile(url);
      for (const [, specifier] of text.matchAll(/"(\.\.\/[^"]+)"/g)) {
        if (outside(new URL(specifier, url).href)) violations.push(`${path}: ${specifier}`);
      }
    }
  }
  return violations;
}

if (import.meta.main) {
  const violations = await boundaryViolations();
  if (violations.length > 0) {
    throw new Error(
      `${violations.length} core references leave the core; move the target into core/ or ` +
        `invert the dependency so that the host reads the core:\n  ${violations.join("\n  ")}`,
    );
  }
  console.log("The core references only core files, vendor/ and remote packages.");
}
