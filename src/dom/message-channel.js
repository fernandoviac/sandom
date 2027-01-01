// MessageChannel, MessagePort and MessageEvent of a document's window, on
// the document's task queue (HTML §9.4.4 "Message channels";
// docs/specifications/host-boundary.md, "Classic-script session"): a message that a port posts arrives in a task
// of the document's task queue (src/dom/scripts.js), the posted message task
// source. The page's tasks thus keep one order in every run on a virtual
// clock: the host's own MessageChannel delivers its messages in host tasks,
// which Deno orders with the document's tasks as it likes.
//
//   const { MessageChannel, MessagePort, MessageEvent } = messageChannelInterfaces(document);
//
// A port delivers its messages after start(), or after a function is set as
// its onmessage (which starts it). close() disentangles both ports: the
// messages that have not arrived do not arrive. A transfer list is not
// supported: postMessage() with one throws a DataCloneError.
import { runAsDocumentCode } from "./component-code.js";
import { createEventUsing, dispatchEvent, SDEvent, SDEventTarget } from "./events.js";
import { documentScripts } from "./scripts.js";
import { structuredCloneWithGeometry } from "./structured-clone.js";

const HostDOMException = globalThis.DOMException;

export const SDMessageEvent = class MessageEvent extends SDEvent {
  #data;
  #origin;
  #lastEventId;
  #source;
  #ports;
  constructor(type, eventInitDict = undefined) {
    if (arguments.length < 1) {
      throw new TypeError("Failed to construct 'MessageEvent': 1 argument required, but only 0 present.");
    }
    if (eventInitDict !== undefined && eventInitDict !== null && typeof eventInitDict !== "object") {
      throw new TypeError("Failed to construct 'MessageEvent': The provided value is not of type 'MessageEventInit'.");
    }
    const init = eventInitDict ?? {};
    super(type, init);
    this.#data = init.data === undefined ? null : init.data;
    this.#origin = init.origin === undefined ? "" : String(init.origin);
    this.#lastEventId = init.lastEventId === undefined ? "" : String(init.lastEventId);
    this.#source = init.source ?? null;
    this.#ports = Object.freeze([...(init.ports ?? [])]);
  }
  get data() {
    return this.#data;
  }
  get origin() {
    return this.#origin;
  }
  get lastEventId() {
    return this.#lastEventId;
  }
  get source() {
    return this.#source;
  }
  get ports() {
    return this.#ports;
  }
};
Object.defineProperty(SDMessageEvent.prototype, Symbol.toStringTag, { value: "MessageEvent", configurable: true });

// The interfaces of `document`'s window.
export function messageChannelInterfaces(document) {
  // A port's state: its entangled port, whether it started, the messages
  // that wait for its start, its onmessage and onmessageerror handlers and
  // the listeners that run them, and whether it closed.
  const states = new WeakMap();
  let constructing = false;

  const requirePort = (port, operation) => {
    const state = states.get(port);
    if (state === undefined) throw new TypeError(`Failed to execute '${operation}' on 'MessagePort': Illegal invocation`);
    return state;
  };

  // Delivers a message to `port` in a task of the document's task queue.
  const queueMessage = (port, data) => {
    const scripts = documentScripts(document);
    scripts.queueTask(() => {
      const state = states.get(port);
      if (state.closed) return;
      // A listener's exception is reported as the document's (HTML §8.1.4.6,
      // "report an exception"), as a timer's is, and so is the one of a
      // listener of another target that this listener reaches.
      runAsDocumentCode(document, () => dispatchEvent(port, createEventUsing(SDMessageEvent, "message", { data }), {
        reportException: (error) => scripts.reportException(error, document.URL),
      }));
    });
  };

  const start = (state, port) => {
    if (state.started) return;
    state.started = true;
    for (const data of state.waiting.splice(0)) queueMessage(port, data);
  };

  // An event handler IDL attribute (HTML §8.1.8.1): one listener, added
  // when a handler is first set, runs the current handler.
  const handlerAttribute = (name, type, starts) => ({
    configurable: true,
    enumerable: true,
    get() {
      return requirePort(this, name).handlers[type] ?? null;
    },
    set(value) {
      const state = requirePort(this, name);
      // A value that is not callable is null (HTML §8.1.8.1).
      const handler = typeof value === "function" ? value : null;
      state.handlers[type] = handler;
      if (handler !== null && !state.handlerListeners[type]) {
        state.handlerListeners[type] = (event) => {
          const current = state.handlers[type];
          if (current !== null) return Reflect.apply(current, this, [event]);
        };
        SDEventTarget.prototype.addEventListener.call(this, type, state.handlerListeners[type]);
      }
      if (handler !== null && starts) start(state, this);
    },
  });

  const MessagePort = class MessagePort extends SDEventTarget {
    constructor() {
      if (!constructing) throw new TypeError("Failed to construct 'MessagePort': Illegal constructor");
      super();
      states.set(this, { entangled: null, started: false, waiting: [], handlers: {}, handlerListeners: {}, closed: false });
    }
    postMessage(message, transfer = undefined) {
      const state = requirePort(this, "postMessage");
      if (arguments.length < 1) {
        throw new TypeError("Failed to execute 'postMessage' on 'MessagePort': 1 argument required, but only 0 present.");
      }
      const transferList = Array.isArray(transfer) ? transfer : transfer?.transfer ?? [];
      if (transferList.length > 0) {
        throw new HostDOMException("A MessagePort of a document's window cannot transfer objects", "DataCloneError");
      }
      const data = structuredCloneWithGeometry(message);
      const target = state.entangled;
      if (state.closed || target === null) return;
      const targetState = states.get(target);
      if (targetState.closed) return;
      if (targetState.started) queueMessage(target, data);
      else targetState.waiting.push(data);
    }
    start() {
      start(requirePort(this, "start"), this);
    }
    close() {
      const state = requirePort(this, "close");
      for (const port of [this, state.entangled]) {
        if (port === null) continue;
        const portState = states.get(port);
        portState.closed = true;
        portState.waiting.length = 0;
      }
    }
  };
  Object.defineProperties(MessagePort.prototype, {
    onmessage: handlerAttribute("onmessage", "message", true),
    onmessageerror: handlerAttribute("onmessageerror", "messageerror", false),
    [Symbol.toStringTag]: { value: "MessagePort", configurable: true },
  });

  const MessageChannel = class MessageChannel {
    #port1;
    #port2;
    constructor() {
      if (new.target === undefined) throw new TypeError("Failed to construct 'MessageChannel': Please use the 'new' operator");
      constructing = true;
      try {
        this.#port1 = new MessagePort();
        this.#port2 = new MessagePort();
      } finally {
        constructing = false;
      }
      states.get(this.#port1).entangled = this.#port2;
      states.get(this.#port2).entangled = this.#port1;
    }
    get port1() {
      return this.#port1;
    }
    get port2() {
      return this.#port2;
    }
  };
  Object.defineProperty(MessageChannel.prototype, Symbol.toStringTag, { value: "MessageChannel", configurable: true });

  return Object.freeze({ MessageChannel, MessagePort, MessageEvent: SDMessageEvent });
}
