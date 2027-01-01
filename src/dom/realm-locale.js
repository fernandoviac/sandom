// The default locale of a document's realm: the locale that `Intl` and the
// locale-sensitive methods of the ECMAScript intrinsics take when the page
// gives none is the document's language (navigator.language), not the
// host process's locale, which follows the host's environment (`LANG`) and
// so changes from machine to machine (docs/specifications/host-boundary.md,
// "Classic-script session").
//
//   installRealmDefaultLocale(target, () => locale);
//
// It changes the realm's own intrinsics, and only on a document's realm
// (`target` is not the host's global object): each `Intl` service
// constructor and each locale-sensitive method passes `locale` where the
// page's `locales` argument is undefined.

const INTL_SERVICES = [
  "Collator", "DateTimeFormat", "DisplayNames", "DurationFormat", "ListFormat", "NumberFormat", "PluralRules",
  "RelativeTimeFormat", "Segmenter",
];

// [constructor name, method names]: each method's first argument is
// `locales`.
const LOCALE_METHODS = [
  ["Number", ["toLocaleString"]],
  ["BigInt", ["toLocaleString"]],
  ["Date", ["toLocaleString", "toLocaleDateString", "toLocaleTimeString"]],
  ["String", ["toLocaleLowerCase", "toLocaleUpperCase"]],
];

export function installRealmDefaultLocale(target, locale) {
  if (target === globalThis) return;
  const intl = target.Intl;
  if (intl === undefined) return;
  const withLocale = (argumentsList) =>
    argumentsList[0] === undefined ? [locale(), ...argumentsList.slice(1)] : argumentsList;
  for (const name of INTL_SERVICES) {
    const Service = intl[name];
    if (typeof Service !== "function") continue;
    const Wrapped = new Proxy(Service, {
      construct: (service, argumentsList, newTarget) =>
        Reflect.construct(service, withLocale(argumentsList), newTarget === Wrapped ? service : newTarget),
      apply: (service, thisArgument, argumentsList) => Reflect.apply(service, thisArgument, withLocale(argumentsList)),
    });
    Object.defineProperty(intl, name, { value: Wrapped, writable: true, enumerable: false, configurable: true });
  }
  for (const [constructorName, methods] of LOCALE_METHODS) {
    const prototype = target[constructorName]?.prototype;
    if (prototype === undefined) continue;
    for (const method of methods) {
      const original = prototype[method];
      if (typeof original !== "function") continue;
      Object.defineProperty(prototype, method, {
        value: {
          [method](...argumentsList) {
            return Reflect.apply(original, this, withLocale(argumentsList));
          },
        }[method],
        writable: true,
        enumerable: false,
        configurable: true,
      });
    }
  }
  // localeCompare(that, locales, options): `locales` is the second argument.
  const stringPrototype = target.String?.prototype;
  const localeCompare = stringPrototype?.localeCompare;
  if (typeof localeCompare === "function") {
    Object.defineProperty(stringPrototype, "localeCompare", {
      value: {
        localeCompare(that, locales = locale(), ...rest) {
          return Reflect.apply(localeCompare, this, [that, locales, ...rest]);
        },
      }.localeCompare,
      writable: true,
      enumerable: false,
      configurable: true,
    });
  }
}
