// The identity of an element's ::before, ::after or ::marker as the target
// of an animation: the key of its scene node in the render surface's maps
// (serialize.js pseudoIndexOf), beside the elements that key theirs. One
// object per element and pseudo-element, so the identity holds across
// serializations.
const targets = new WeakMap();
const created = new WeakSet();

// The pseudo-elements that Sandom animates by their core codes
// (selectorGeneratedPseudoKind): 1 ::before, 2 ::after, 7 ::marker.
export const PSEUDO_ELEMENT_NAMES = Object.freeze(["", "::before", "::after", null, null, null, null, "::marker"]);

// The core code of pseudoElement `pseudoElement` of Element.animate's
// options (animation_pseudo_element_code). A value that is no
// pseudo-element selector throws a SyntaxError (Web Animations 1, 6.6);
// another pseudo-element than ::before, ::after and ::marker throws a
// NotSupportedError.
export function pseudoElementCode(core, pseudoElement) {
  const text = String(pseudoElement);
  const code = core.exports.animation_pseudo_element_code(...core.input(text));
  if (code === -1) {
    throw new DOMException(`The pseudoElement ${JSON.stringify(text)} is no pseudo-element selector`, "SyntaxError");
  }
  if (!PSEUDO_ELEMENT_NAMES[code]) {
    throw new DOMException(`Sandom animates ::before, ::after and ::marker; the pseudoElement ${JSON.stringify(text)} is ` +
      "another pseudo-element", "NotSupportedError");
  }
  return code;
}

// The target of an animation of `element` with pseudoElement option
// `pseudoElement`: the element for null or undefined, else the identity of
// its pseudo-element (pseudoElementCode).
export function animationTargetOf(element, pseudoElement) {
  if (pseudoElement === null || pseudoElement === undefined) return element;
  return pseudoElementTarget(element, PSEUDO_ELEMENT_NAMES[pseudoElementCode(element._domCore, pseudoElement)]);
}

export function pseudoElementTarget(element, pseudoElement) {
  const kind = PSEUDO_ELEMENT_NAMES.indexOf(pseudoElement);
  if (kind < 1) {
    throw new TypeError(`An animation target pseudo-element is ::before, ::after or ::marker; got ${JSON.stringify(pseudoElement)}`);
  }
  let byKind = targets.get(element);
  if (byKind === undefined) targets.set(element, byKind = []);
  let target = byKind[kind];
  if (target === undefined) {
    target = byKind[kind] = Object.freeze({ element, pseudoElement, kind });
    created.add(target);
  }
  return target;
}

export function isPseudoElementTarget(value) {
  return created.has(value);
}
