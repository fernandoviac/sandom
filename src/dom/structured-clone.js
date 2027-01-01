// structuredClone for the code of a document. The points, rectangles,
// quadrilaterals and matrices of Geometry Interfaces Level 1 are
// serializable (§7), and the host's structuredClone gives an empty object
// for one, because it copies own properties only. This function puts a new
// object of the interface at each place where the value that it cloned has
// one: in objects, arrays, Map and Set, with cycles and shared references
// kept. A subclass of a page clones as the interface.
import { cloneGeometry } from "./geometry-interfaces.js";

// The arguments are those of the host's structuredClone, which rejects none.
export function structuredCloneWithGeometry(...cloneArguments) {
  return restoreGeometry(cloneArguments[0], globalThis.structuredClone(...cloneArguments), new Map());
}

// `copy`, the host's clone of `source`, with its geometry objects. The
// intrinsics of `source` can be those of another realm; those of `copy` are
// the host's.
function restoreGeometry(source, copy, restored) {
  if (source === null || typeof source !== "object") return copy;
  if (restored.has(source)) return restored.get(source);
  const geometry = cloneGeometry(source);
  if (geometry !== undefined) {
    restored.set(source, geometry);
    return geometry;
  }
  restored.set(source, copy);
  if (copy instanceof Map) {
    const copies = [...copy];
    copy.clear();
    let index = 0;
    for (const [key, value] of Map.prototype.entries.call(source)) {
      const [keyCopy, valueCopy] = copies[index++];
      copy.set(restoreGeometry(key, keyCopy, restored), restoreGeometry(value, valueCopy, restored));
    }
  } else if (copy instanceof Set) {
    const copies = [...copy];
    copy.clear();
    let index = 0;
    for (const value of Set.prototype.values.call(source)) copy.add(restoreGeometry(value, copies[index++], restored));
  } else if (Array.isArray(copy) || Object.getPrototypeOf(copy) === Object.prototype) {
    for (const key of Object.keys(copy)) {
      const value = copy[key];
      if (value !== null && typeof value === "object") copy[key] = restoreGeometry(source[key], value, restored);
    }
  }
  return copy;
}
