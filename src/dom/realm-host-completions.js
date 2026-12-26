// The host primitives of a document's window that settle when a host
// operation completes (docs/specifications/host-boundary.md,
// "Classic-script session"): each settles its Promise in a task of the document's task queue
// (src/dom/scripts.js), and the operation counts as the document's page work
// while it runs (document-resources.js, trackHostWork), so a host on a
// virtual clock waits for it at the page time at which the page started it.
//
//   installRealmHostCompletions(target, document);
//
// It installs on `target`, a document's realm that is not the host's own
// global object:
// - `crypto`: getRandomValues() and randomUUID() read the document's random
//   source (createSandomDOM's `random`; the host's random numbers without
//   one), and the Promise of each `subtle` operation settles in a task.
// - `AbortSignal`: the host's, whose timeout() aborts on the document's
//   timers (the host's timeout() runs a host timer).
// - The asynchronous functions of the realm's own `WebAssembly`: compile(),
//   instantiate(), compileStreaming() and instantiateStreaming().
import { documentScripts } from "./scripts.js";

const HostDOMException = globalThis.DOMException;

// The Promise of `operation` (a host Promise), settled in a task of
// `document`'s task queue after the operation completes; a task queued
// after the document's release never runs, so it then never settles. The
// Promise is one of the realm that the document's scripts run in (the
// session's `Promise`), so a rejection that the page leaves unhandled is
// the document's whenever it happens, as a browser reports it; a document
// without a realm of its own runs its scripts in the caller's realm. The
// caller counts the operation as page work where Sandom does not already
// (the document's own fetch does: document-resources.js).
export function settleInDocumentTask(document, operation) {
  const scripts = documentScripts(document);
  const PagePromise = document._realm ? document._realm.session.Promise : Promise;
  return new PagePromise((resolve, reject) => {
    operation.then(
      (value) => scripts.queueTask(() => resolve(value)),
      (error) => scripts.queueTask(() => reject(error)),
    );
  });
}

// `operation` counted as the document's page work, settled in a task.
export function trackedInDocumentTask(document, operation) {
  document._resources.trackHostWork(operation);
  return settleInDocumentTask(document, operation);
}

// The realm's crypto: the host's Crypto, with the document's randomness and
// its subtle operations settled in tasks.
function realmCrypto(document, hostCrypto) {
  const random = document._randomSource ?? null;
  const subtle = new Proxy(hostCrypto.subtle, {
    get(subtleTarget, key) {
      const value = Reflect.get(subtleTarget, key, subtleTarget);
      if (typeof value !== "function") return value;
      return function (...argumentsList) {
        return trackedInDocumentTask(document, Reflect.apply(value, subtleTarget, argumentsList));
      };
    },
  });
  const getRandomValues = (array) => {
    if (random === null) return hostCrypto.getRandomValues(array);
    if (!ArrayBuffer.isView(array) || array instanceof Float32Array || array instanceof Float64Array || array instanceof DataView) {
      throw new HostDOMException("The provided ArrayBufferView is not an integer array type", "TypeMismatchError");
    }
    if (array.byteLength > 65536) {
      throw new HostDOMException(`The ArrayBufferView's byte length (${array.byteLength}) exceeds 65536`, "QuotaExceededError");
    }
    const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
    for (let index = 0; index < bytes.length; index++) bytes[index] = Math.floor(random() * 256);
    return array;
  };
  return new Proxy(hostCrypto, {
    get(cryptoTarget, key) {
      if (key === "subtle") return subtle;
      if (key === "getRandomValues") return getRandomValues;
      if (key === "randomUUID") {
        return () => {
          if (random === null) return hostCrypto.randomUUID();
          const bytes = getRandomValues(new Uint8Array(16));
          bytes[6] = (bytes[6] & 0x0f) | 0x40;
          bytes[8] = (bytes[8] & 0x3f) | 0x80;
          const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
          return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
        };
      }
      const value = Reflect.get(cryptoTarget, key, cryptoTarget);
      return typeof value === "function" ? value.bind(cryptoTarget) : value;
    },
  });
}

export function installRealmHostCompletions(target, document) {
  if (target === globalThis) return;
  Object.defineProperty(target, "crypto", {
    configurable: true,
    enumerable: true,
    get: (() => {
      const value = realmCrypto(document, globalThis.crypto);
      return () => value;
    })(),
  });
  const HostAbortSignal = globalThis.AbortSignal;
  // AbortSignal.timeout(milliseconds) (DOM §3.1.3): a signal that aborts
  // with a TimeoutError after `milliseconds`, on the document's timers.
  const timeout = {
    timeout(milliseconds) {
      if (arguments.length < 1) {
        throw new TypeError("Failed to execute 'timeout' on 'AbortSignal': 1 argument required, but only 0 present.");
      }
      const delay = Math.trunc(Number(milliseconds));
      if (!Number.isFinite(delay) || delay < 0 || delay > Number.MAX_SAFE_INTEGER) {
        throw new TypeError(`Failed to execute 'timeout' on 'AbortSignal': Value is outside the 'unsigned long long' value range.`);
      }
      const controller = new AbortController();
      target.setTimeout(() => controller.abort(new HostDOMException("signal timed out", "TimeoutError")), delay);
      return controller.signal;
    },
  }.timeout;
  Object.defineProperty(target, "AbortSignal", {
    configurable: true,
    writable: true,
    value: new Proxy(HostAbortSignal, {
      get: (signalTarget, key, receiver) => key === "timeout" ? timeout : Reflect.get(signalTarget, key, receiver),
    }),
  });
  const realmWebAssembly = target.WebAssembly;
  if (realmWebAssembly !== undefined && realmWebAssembly !== globalThis.WebAssembly) {
    for (const name of ["compile", "instantiate", "compileStreaming", "instantiateStreaming"]) {
      const original = realmWebAssembly[name];
      if (typeof original !== "function") continue;
      Object.defineProperty(realmWebAssembly, name, {
        configurable: true,
        writable: true,
        value: {
          [name](...argumentsList) {
            return trackedInDocumentTask(document, Reflect.apply(original, realmWebAssembly, argumentsList));
          },
        }[name],
      });
    }
  }
}
