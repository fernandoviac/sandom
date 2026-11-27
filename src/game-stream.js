// Streams a Sandom document to Moonlight clients through a GameStream server
// (sandom-gamestream). Each session attaches the document as a texture target
// at the client's resolution,
// presents every frame into an OffscreenCanvas of the native GPU host, and
// encodes a VideoFrame of it with the host's H.264 encoder in realtime mode;
// over the native GPU host no pixel passes through the CPU. The client's
// mouse, wheel, keys, text, touch and pen reach the document as the input
// records that a browser page's binding delivers (src/dom/projected-surface.js).
//
//   const stream = streamDocument({
//     dom,                                     // createSandomDOM({ document })
//     startServer: (onEvent) => startGameStreamServer(config, onEvent),
//     webCodecs,                               // sandom-gpu-host bindings/webcodecs.js
//     deviceScale: 2,
//   });
//   ...
//   await stream.stop();
//
// The client's resolution in device pixels divided by `deviceScale` is the
// document's viewport in CSS pixels; it must be whole. The server's events
// run one at a time in order, so input that arrives while a session starts
// waits for it. A client that asks to pair reaches `onPinRequired(client)`;
// the program submits the PIN that Moonlight shows to the server's
// `POST /submit-pin`. A failure reaches `onError`, which by default throws
// it from a task of its own.

import { localDocumentPort } from "./dom/projected-surface.js";
import { createCanvasPresenter } from "./canvas-presentation.js";
import { createCursorOverlay } from "./game-stream-cursor.js";

// (level_idc, MaxMBPS, MaxFS, MaxBR in 1000 bit/s of the Baseline profile);
// the High profile allows 1.25 times that bit rate (H.264 Table A-1).
const H264_LEVELS = Object.freeze([
  [31, 108_000, 3_600, 14_000], [32, 216_000, 5_120, 20_000], [40, 245_760, 8_192, 20_000],
  [41, 245_760, 8_192, 50_000], [42, 522_240, 8_704, 50_000], [50, 589_824, 22_080, 135_000],
  [51, 983_040, 36_864, 240_000], [52, 2_073_600, 36_864, 240_000], [60, 4_177_920, 139_264, 240_000],
  [61, 8_355_840, 139_264, 480_000], [62, 16_711_680, 139_264, 800_000],
]);

// The smallest H.264 level whose frame size, macroblock rate and bit rate
// cover the session.
export function h264Level(width, height, fps, bitrate) {
  const frameSize = Math.ceil(width / 16) * Math.ceil(height / 16);
  const rate = frameSize * fps;
  const level = H264_LEVELS.find(([, maxRate, maxSize, maxBitrate]) =>
    rate <= maxRate && frameSize <= maxSize && bitrate <= maxBitrate * 1250);
  if (level === undefined) {
    throw new RangeError(`${width}x${height} at ${fps} fps and ${bitrate} bit/s exceeds H.264 level 6.2; ` +
      "lower the resolution or frame rate in Moonlight");
  }
  return level[0];
}

// The keys of a Moonlight client by Windows virtual-key code: the UI Events
// `code`, the `key` without and with Shift on a US layout, and the
// `location` (0 standard, 1 left, 2 right, 3 numpad). Codes without a UI
// Events key (the kana and hangul keys, Clear, Select, Sleep) have none.
const MOONLIGHT_KEYS = (() => {
  const keys = new Map();
  const key = (virtualKey, code, plain, shifted = plain, location = 0) =>
    keys.set(virtualKey, Object.freeze({ code, key: plain, shiftedKey: shifted, location }));
  for (const [virtualKey, name] of [
    [0x08, "Backspace"], [0x09, "Tab"], [0x0D, "Enter"], [0x13, "Pause"], [0x14, "CapsLock"], [0x1B, "Escape"],
    [0x21, "PageUp"], [0x22, "PageDown"], [0x23, "End"], [0x24, "Home"], [0x25, "ArrowLeft"], [0x26, "ArrowUp"],
    [0x27, "ArrowRight"], [0x28, "ArrowDown"], [0x2C, "PrintScreen"], [0x2D, "Insert"], [0x2E, "Delete"],
    [0x2F, "Help"], [0x90, "NumLock"], [0x91, "ScrollLock"],
  ]) key(virtualKey, name, name);
  key(0x10, "ShiftLeft", "Shift", "Shift", 1);
  key(0xA0, "ShiftLeft", "Shift", "Shift", 1);
  key(0xA1, "ShiftRight", "Shift", "Shift", 2);
  key(0x11, "ControlLeft", "Control", "Control", 1);
  key(0xA2, "ControlLeft", "Control", "Control", 1);
  key(0xA3, "ControlRight", "Control", "Control", 2);
  key(0x12, "AltLeft", "Alt", "Alt", 1);
  key(0xA4, "AltLeft", "Alt", "Alt", 1);
  key(0xA5, "AltRight", "Alt", "Alt", 2);
  key(0x5B, "MetaLeft", "Meta", "Meta", 1);
  key(0x5C, "MetaRight", "Meta", "Meta", 2);
  key(0x20, "Space", " ");
  ")!@#$%^&*(".split("").forEach((shifted, digit) => key(0x30 + digit, `Digit${digit}`, String(digit), shifted));
  for (let letter = 0; letter < 26; letter += 1) {
    const upper = String.fromCharCode(0x41 + letter);
    key(0x41 + letter, `Key${upper}`, upper.toLowerCase(), upper);
  }
  for (let digit = 0; digit < 10; digit += 1) key(0x60 + digit, `Numpad${digit}`, String(digit), String(digit), 3);
  key(0x6A, "NumpadMultiply", "*", "*", 3);
  key(0x6B, "NumpadAdd", "+", "+", 3);
  key(0x6C, "NumpadComma", ",", ",", 3);
  key(0x6D, "NumpadSubtract", "-", "-", 3);
  key(0x6E, "NumpadDecimal", ".", ".", 3);
  key(0x6F, "NumpadDivide", "/", "/", 3);
  for (let number = 1; number <= 24; number += 1) key(0x6F + number, `F${number}`, `F${number}`);
  for (const [virtualKey, code, plain, shifted] of [
    [0xBA, "Semicolon", ";", ":"], [0xBB, "Equal", "=", "+"], [0xBC, "Comma", ",", "<"], [0xBD, "Minus", "-", "_"],
    [0xBE, "Period", ".", ">"], [0xBF, "Slash", "/", "?"], [0xC0, "Backquote", "`", "~"], [0xDB, "BracketLeft", "[", "{"],
    [0xDC, "Backslash", "\\", "|"], [0xDD, "BracketRight", "]", "}"], [0xDE, "Quote", "'", "\""],
    [0xE2, "IntlBackslash", "\\", "|"],
  ]) key(virtualKey, code, plain, shifted);
  return keys;
})();

// The UI Events key of Moonlight virtual-key code `virtualKey`, or null.
export function moonlightKey(virtualKey) {
  return MOONLIGHT_KEYS.get(virtualKey) ?? null;
}

// Moonlight's mouse buttons: the UI Events `button` and its `buttons` bit.
const MOUSE_BUTTONS = Object.freeze({
  left: [0, 1], middle: [1, 4], right: [2, 2], side: [3, 8], extra: [4, 16],
});
// The pen's barrel buttons in Moonlight (LI_PEN_BUTTON_*), and the eraser's
// `button` and `buttons` bit in Pointer Events. The primary button is the
// pen's contact.
const PEN_SECONDARY = 2;
const PEN_TERTIARY = 4;
const ERASER_BUTTON = 5;
const ERASER_BUTTONS = 32;
const MOUSE_POINTER = 1;
// Pointer ids of the client's touches start here; the pen has its own.
const TOUCH_POINTER_BASE = 2;
const PEN_POINTER = 0x7fff_fffe;
// Moonlight's "unknown" rotation and tilt.
const UNKNOWN_ROTATION = 0xffff;
const UNKNOWN_TILT = 0xff;

const defaultOnError = (error) => queueMicrotask(() => {
  throw error;
});

// Streams the document of `dom` to the server that `startServer(onEvent)`
// starts. Returns { server, stop() }.
export function streamDocument({
  dom,
  startServer,
  webCodecs,
  deviceScale = 1,
  onPinRequired = null,
  onError = defaultOnError,
  log = () => {},
}) {
  if (typeof dom?.attach !== "function") throw new TypeError("streamDocument takes the SandomDOM of the document as dom");
  if (typeof startServer !== "function") throw new TypeError("streamDocument takes startServer(onEvent), which starts the GameStream server");
  for (const name of ["OffscreenCanvas", "VideoFrame", "VideoEncoder"]) {
    if (typeof webCodecs?.[name] !== "function") {
      throw new TypeError(`streamDocument takes the WebCodecs of sandom-gpu-host (bindings/webcodecs.js); webCodecs has no ${name}`);
    }
  }
  if (!(deviceScale > 0)) throw new RangeError(`streamDocument deviceScale must be positive; it is ${deviceScale}`);

  let session = null;
  let queue = Promise.resolve();
  let stopped = false;
  // The stream's clipboard: GameStream carries none, so copied text stays
  // here for the next paste, across sessions.
  const clipboard = { text: null };
  const server = startServer((event) => {
    queue = queue.then(() => handle(event)).catch(onError);
  });

  async function handle(event) {
    if (stopped) return;
    switch (event.kind) {
      case "pinRequired":
        if (onPinRequired === null) log(`client ${event.client} asks to pair; submit the PIN that Moonlight shows`);
        else onPinRequired(event.client);
        return;
      case "sessionStarted":
        await endSession();
        session = await startSession(event);
        return;
      case "keyFrameRequested":
        if (session === null) return;
        session.keyFrame = true;
        await session.view.render();
        return;
      case "input":
        if (session !== null) deliverInput(session, event.input);
        return;
      case "sessionEnded":
        await endSession();
        return;
      default:
        throw new Error(`The GameStream server sent an event of unknown kind ${JSON.stringify(event.kind)}`);
    }
  }

  async function startSession({ width, height, fps, codec, bitrate }) {
    if (codec !== "h264") throw new Error(`The client asked for ${codec}; the stream encodes H.264 only`);
    const viewportWidth = width / deviceScale;
    const viewportHeight = height / deviceScale;
    if (!Number.isInteger(viewportWidth) || !Number.isInteger(viewportHeight)) {
      throw new RangeError(`The client's ${width}x${height} at device scale ${deviceScale} is ${viewportWidth}x${viewportHeight} ` +
        "CSS pixels; choose a resolution in Moonlight or a deviceScale that divides it");
    }
    const level = h264Level(width, height, fps, bitrate);
    const canvas = new webCodecs.OffscreenCanvas(width, height);
    const started = performance.now();
    const state = {
      viewport: { width: viewportWidth, height: viewportHeight },
      view: null,
      encoder: null,
      presenter: null,
      keyFrame: true,
      ended: false,
      lastEncode: -Infinity,
      encodeTimer: null,
      cursor: { x: viewportWidth / 2, y: viewportHeight / 2 },
      buttons: 0,
      keysDown: new Map(),
      modifiers: { shiftKey: false, ctrlKey: false, altKey: false, metaKey: false },
      touches: new Set(),
      penDown: false,
      penSeen: false,
      // The cursor: drawn once the client's mouse moves, with the keyword
      // of the document's point under it.
      pointerSeen: false,
      cursorKeyword: "default",
      overlay: null,
      lastFrame: null,
      clipboard,
    };
    state.encoder = new webCodecs.VideoEncoder({
      output(chunk) {
        if (state.ended) return;
        const bytes = new Uint8Array(chunk.byteLength);
        chunk.copyTo(bytes);
        server.sendAccessUnit(bytes, { key: chunk.type === "key", timestamp: chunk.timestamp });
      },
      error: onError,
    });
    state.encoder.configure({
      codec: `avc1.6400${level.toString(16).padStart(2, "0")}`,
      width,
      height,
      bitrate,
      framerate: fps,
      latencyMode: "realtime",
      bitrateMode: "constant",
      avc: { format: "annexb" },
    });
    const frameMilliseconds = 1000 / fps;
    // A new frame of the document or a move of the pointer asks for an
    // encode. An encode a frame period after the last one runs at once; an
    // earlier one waits for the period's end. Each encode presents the
    // latest frame and draws the cursor over it once, so the client
    // receives at most the session's frame rate, always the latest state,
    // and the GPU composes each streamed frame once however many pointer
    // events the client sends in between.
    const encodeCanvas = () => {
      state.encodeTimer = null;
      if (state.ended || state.lastFrame === null) return;
      state.presenter.present(state.lastFrame.textureImage);
      if (state.pointerSeen) {
        state.cursorKeyword = state.port.cursorAt(state.cursor.x, state.cursor.y) ?? "default";
        state.overlay ??= createCursorOverlay(state.lastFrame.device, state.presenter.format, deviceScale);
        state.overlay.draw(canvas.getContext("webgpu").getCurrentTexture(), state.cursorKeyword,
          [state.cursor.x * deviceScale, state.cursor.y * deviceScale]);
      }
      const now = performance.now();
      const videoFrame = new webCodecs.VideoFrame(canvas, {
        timestamp: Math.round((now - started) * 1000),
        duration: Math.round(frameMilliseconds * 1000),
      });
      state.encoder.encode(videoFrame, { keyFrame: state.keyFrame });
      state.keyFrame = false;
      state.lastEncode = now;
      videoFrame.close();
    };
    state.requestEncode = () => {
      if (state.ended || state.lastFrame === null || state.encodeTimer !== null) return;
      const wait = state.lastEncode + frameMilliseconds - performance.now();
      if (wait <= 0) encodeCanvas();
      else state.encodeTimer = setTimeout(encodeCanvas, wait);
    };
    const present = (frame) => {
      if (state.ended) return;
      if (frame.width !== width || frame.height !== height) {
        throw new Error(`The document rendered a ${frame.width}x${frame.height} frame; the session streams ${width}x${height}`);
      }
      state.presenter ??= createCanvasPresenter({ canvas, device: frame.device });
      state.lastFrame = frame;
      state.requestEncode();
    };
    try {
      state.view = await dom.attach({ texture: present, width: viewportWidth, height: viewportHeight },
        { input: false, deviceScale });
    } catch (error) {
      state.ended = true;
      state.encoder.close();
      state.presenter?.destroy();
      throw error;
    }
    state.port = localDocumentPort(dom, state.view.root);
    state.port.deliver("systemFocus", true);
    log(`session started: ${width}x${height} at ${fps} fps, ${bitrate} bit/s, H.264 level ${level / 10}, ` +
      `CSS viewport ${viewportWidth}x${viewportHeight}`);
    return state;
  }

  async function endSession() {
    if (session === null) return;
    const ending = session;
    session = null;
    ending.ended = true;
    clearTimeout(ending.encodeTimer);
    try {
      await ending.view.detach();
    } finally {
      ending.encoder.close();
      ending.presenter?.destroy();
      ending.overlay?.destroy();
    }
    log("session ended");
  }

  return Object.freeze({
    server,
    // Ends the session, then stops the server.
    async stop() {
      if (stopped) return;
      queue = queue.then(endSession);
      await queue;
      stopped = true;
      await server.stop();
    },
  });
}

// The modifier fields of the session's keyboard state.
function modifierOptions(state) {
  return { ...state.modifiers };
}

function setModifier(state, key, down) {
  if (key === "Shift") state.modifiers.shiftKey = down;
  else if (key === "Control") state.modifiers.ctrlKey = down;
  else if (key === "Alt") state.modifiers.altKey = down;
  else if (key === "Meta") state.modifiers.metaKey = down;
}

function mousePointer(state, button) {
  return {
    ...modifierOptions(state),
    pointerId: MOUSE_POINTER,
    pointerType: "mouse",
    isPrimary: true,
    button,
    buttons: state.buttons,
    pressure: state.buttons === 0 ? 0 : 0.5,
    timeMilliseconds: performance.now(),
  };
}

// A pen's tilt in Pointer Events from Moonlight's rotation (degrees
// clockwise from up) and tilt (degrees from perpendicular).
function penTilt(rotation, tilt) {
  if (rotation === UNKNOWN_ROTATION || tilt === UNKNOWN_TILT) return { tiltX: 0, tiltY: 0 };
  const azimuth = (rotation - 90) * Math.PI / 180;
  const altitude = (90 - tilt) * Math.PI / 180;
  if (altitude === 0) return { tiltX: Math.cos(azimuth) >= 0 ? 90 : -90, tiltY: 0 };
  const tanAltitude = Math.tan(altitude);
  const degrees = (radians) => Math.round(radians * 180 / Math.PI);
  return {
    tiltX: degrees(Math.atan(Math.cos(azimuth) / tanAltitude)),
    tiltY: degrees(Math.atan(Math.sin(azimuth) / tanAltitude)),
  };
}

// Delivers one input record of the GameStream server (src/native.rs of
// sandom-gamestream) to the session's document.
function deliverInput(state, input) {
  const { port, viewport, cursor } = state;
  switch (input.type) {
    case "mouseMoveAbsolute": {
      if (!(input.screenWidth > 0 && input.screenHeight > 0)) {
        throw new Error(`An absolute mouse position has no reference size: ${JSON.stringify(input)}`);
      }
      cursor.x = input.x / input.screenWidth * viewport.width;
      cursor.y = input.y / input.screenHeight * viewport.height;
      state.pointerSeen = true;
      port.deliver("pointerMove", cursor.x, cursor.y, mousePointer(state, -1));
      state.requestEncode();
      return;
    }
    case "mouseMoveRelative": {
      // Each step moves the cursor one CSS pixel: Moonlight on a high-density
      // display reports its window's points, which are the document's CSS
      // pixels when the stream fills the window at the stream's device
      // scale.
      cursor.x = Math.min(Math.max(cursor.x + input.x, 0), viewport.width);
      cursor.y = Math.min(Math.max(cursor.y + input.y, 0), viewport.height);
      state.pointerSeen = true;
      port.deliver("pointerMove", cursor.x, cursor.y, mousePointer(state, -1));
      state.requestEncode();
      return;
    }
    case "mouseButtonDown": {
      const [button, bit] = MOUSE_BUTTONS[input.button];
      const first = state.buttons === 0;
      state.buttons |= bit;
      port.deliver(first ? "pointerDown" : "pointerMove", cursor.x, cursor.y, mousePointer(state, button));
      state.requestEncode();
      return;
    }
    case "mouseButtonUp": {
      const [button, bit] = MOUSE_BUTTONS[input.button];
      state.buttons &= ~bit;
      port.deliver(state.buttons === 0 ? "pointerUp" : "pointerMove", cursor.x, cursor.y, mousePointer(state, button));
      state.requestEncode();
      return;
    }
    // Moonlight sends wheel amounts in units of 120 per notch, positive
    // upward and rightward; a wheel event's deltas grow downward and
    // rightward, in lines here.
    case "scrollVertical":
      port.deliver("wheel", cursor.x, cursor.y, 0, -input.amount / 120, 1, modifierOptions(state));
      return;
    case "scrollHorizontal":
      port.deliver("wheel", cursor.x, cursor.y, input.amount / 120, 0, 1, modifierOptions(state));
      return;
    case "keyDown": {
      const names = moonlightKey(input.key);
      if (names === null) return;
      setModifier(state, names.key, true);
      const repeat = state.keysDown.has(names.code);
      const key = state.modifiers.shiftKey ? names.shiftedKey : names.key;
      state.keysDown.set(names.code, key);
      port.deliver("keydown", key, { ...modifierOptions(state), code: names.code, location: names.location, repeat });
      // The clipboard chords: GameStream carries no clipboard, so the
      // stream's own takes the copied text and gives it to a paste.
      if ((state.modifiers.ctrlKey || state.modifiers.metaKey) && !repeat) {
        if (names.code === "KeyC" || names.code === "KeyX") {
          const text = names.code === "KeyC" ? port.copy() : port.cut();
          if (text !== null) state.clipboard.text = text;
        } else if (names.code === "KeyV" && state.clipboard.text !== null) {
          port.deliver("paste", state.clipboard.text);
        }
      }
      return;
    }
    case "keyUp": {
      const names = moonlightKey(input.key);
      if (names === null) return;
      setModifier(state, names.key, false);
      // A key whose press the document did not see sends no release.
      const key = state.keysDown.get(names.code);
      if (key === undefined) return;
      state.keysDown.delete(names.code);
      port.deliver("keyup", key, { ...modifierOptions(state), code: names.code, location: names.location });
      return;
    }
    case "text":
      port.deliver("insertText", input.text, { inputType: "insertText" });
      return;
    case "touch":
      deliverTouch(state, input);
      return;
    case "pen":
      deliverPen(state, input);
      return;
    default:
      throw new Error(`The GameStream server sent input of unknown type ${JSON.stringify(input.type)}`);
  }
}

function deliverTouch(state, { event, pointerId: clientId, x, y }) {
  const { port, viewport } = state;
  const pointerId = TOUCH_POINTER_BASE + clientId;
  const point = [x * viewport.width, y * viewport.height];
  const options = (buttons, button) => ({
    ...modifierOptions(state),
    pointerId,
    pointerType: "touch",
    isPrimary: state.touches.size === 0 || [...state.touches][0] === pointerId,
    button,
    buttons,
    pressure: buttons === 0 ? 0 : 0.5,
    timeMilliseconds: performance.now(),
  });
  switch (event) {
    case "down":
      port.deliver("pointerDown", ...point, options(1, 0));
      state.touches.add(pointerId);
      return;
    case "move":
      if (!state.touches.has(pointerId)) return;
      port.deliver("pointerMove", ...point, options(1, -1));
      return;
    case "up":
      if (!state.touches.has(pointerId)) return;
      port.deliver("pointerUp", ...point, options(0, 0));
      state.touches.delete(pointerId);
      return;
    case "cancel":
      if (!state.touches.delete(pointerId)) return;
      port.deliver("pointerCancel", pointerId);
      return;
    case "cancelAll":
      for (const active of state.touches) port.deliver("pointerCancel", active);
      state.touches.clear();
      return;
    // A touch screen reports no hover; Moonlight sends these for pens.
    case "hover":
    case "hoverLeave":
    case "buttonOnly":
      return;
    default:
      throw new Error(`The GameStream server sent a touch event of unknown kind ${JSON.stringify(event)}`);
  }
}

function deliverPen(state, { event, tool, buttons: clientButtons, x, y, pressureOrDistance, rotation, tilt }) {
  const { port, viewport } = state;
  const eraser = tool === "eraser";
  const point = [x * viewport.width, y * viewport.height];
  // In contact the primary button (or the eraser) is down; the barrel
  // buttons add theirs.
  const contactButtons = (contact) => (contact ? (eraser ? ERASER_BUTTONS : 1) : 0) |
    (clientButtons & PEN_SECONDARY ? 2 : 0) | (clientButtons & PEN_TERTIARY ? 4 : 0);
  const options = (contact, button) => ({
    ...modifierOptions(state),
    pointerId: PEN_POINTER,
    pointerType: "pen",
    isPrimary: true,
    button,
    buttons: contactButtons(contact),
    pressure: contact ? pressureOrDistance : 0,
    ...penTilt(rotation, tilt),
    timeMilliseconds: performance.now(),
  });
  const contactButton = eraser ? ERASER_BUTTON : 0;
  switch (event) {
    case "hover":
    case "move":
    case "buttonOnly":
      if (event === "move" && !state.penDown) return;
      state.penSeen = true;
      port.deliver("pointerMove", ...point, options(state.penDown, -1));
      return;
    case "down":
      state.penDown = true;
      state.penSeen = true;
      port.deliver("pointerDown", ...point, options(true, contactButton));
      return;
    case "up":
      if (!state.penDown) return;
      state.penDown = false;
      port.deliver("pointerUp", ...point, options(false, contactButton));
      return;
    case "cancel":
    case "cancelAll":
      if (!state.penDown) return;
      state.penDown = false;
      port.deliver("pointerCancel", PEN_POINTER);
      return;
    case "hoverLeave":
      if (!state.penSeen) return;
      state.penSeen = false;
      port.deliver("pointerLeave", PEN_POINTER);
      return;
    default:
      throw new Error(`The GameStream server sent a pen event of unknown kind ${JSON.stringify(event)}`);
  }
}
