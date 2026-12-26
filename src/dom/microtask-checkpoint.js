// The realm's MessageChannel, taken before a component session can replace
// the global one: the document's task queue is not component code, and its
// ports do not close with the component's (component-globals.js).
const RealmMessageChannel = globalThis.MessageChannel;

// The host's setImmediate under Deno and Node, taken as the realm's
// MessageChannel is.
const hostSetImmediate = typeof globalThis.setImmediate === "function" ? globalThis.setImmediate : null;

// One macrotask hop: every microtask queued so far, and every microtask
// they queue, runs before it ("perform a microtask checkpoint" after a
// script runs with an empty execution context stack). Under Deno and Node
// the hop is a setImmediate task, which runs in the order of the other
// setImmediate tasks of the host (a virtual-clock host's page tasks): Deno
// orders a MessageChannel message with them as it likes, so a timer's
// nesting level ended before or after the page code that a host task ran,
// and a play function's timeouts were clamped in one run and not in the
// next.
export function microtaskCheckpoint() {
  if (hostSetImmediate !== null) return new Promise((resolve) => hostSetImmediate(resolve));
  return new Promise((resolve) => {
    const channel = new RealmMessageChannel();
    channel.port1.onmessage = () => {
      channel.port1.close();
      channel.port2.close();
      resolve();
    };
    channel.port2.postMessage(null);
  });
}
