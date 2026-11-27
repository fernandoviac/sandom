// The GameStream helper's cursor (src/game-stream.js): the document's cursor
// keyword, drawn over each streamed frame at the client's pointer position.
// A window host passes the keyword to the operating system, which draws the
// pointer; a GameStream client receives only the frame, so the stream draws
// the pointer itself, as a desktop compositor would. Each shape is a white
// figure with a black outline, rasterized once per keyword at the device
// scale. Keywords that a desktop theme draws with an extra badge (help,
// wait, copy, zoom-in and others) use the shape of their base cursor. The
// figures are those of the Rust host's stream cursor
// (hosts/native/src/stream/cursor.rs).

// The width of the black outline, in CSS pixels.
const OUTLINE = 1;
// WebGPU's texture usage bits.
const COPY_DST = 0x02;
const TEXTURE_BINDING = 0x04;
// WebGPU's buffer usage bits.
const UNIFORM = 0x40;
const BUFFER_COPY_DST = 0x08;

const polygon = (points) => ({ kind: "polygon", points });
const segment = (from, to, width) => ({ kind: "segment", from, to, width });
const ring = (center, radius, width) => ({ kind: "ring", center, radius, width });

function segmentDistance([fromX, fromY], [toX, toY], [x, y]) {
  const dx = toX - fromX;
  const dy = toY - fromY;
  const length = dx * dx + dy * dy;
  const along = length === 0 ? 0 : Math.min(Math.max(((x - fromX) * dx + (y - fromY) * dy) / length, 0), 1);
  return Math.hypot(x - fromX - dx * along, y - fromY - dy * along);
}

function polygonDistance(points, point) {
  let distance = Infinity;
  let inside = false;
  for (let index = 0; index < points.length; index += 1) {
    const from = points[index];
    const to = points[(index + 1) % points.length];
    distance = Math.min(distance, segmentDistance(from, to, point));
    if ((from[1] > point[1]) !== (to[1] > point[1]) &&
      point[0] < from[0] + (point[1] - from[1]) / (to[1] - from[1]) * (to[0] - from[0])) {
      inside = !inside;
    }
  }
  return inside ? -distance : distance;
}

// The signed distance from `point` to `part`: negative inside.
function partDistance(part, point) {
  switch (part.kind) {
    case "polygon":
      return polygonDistance(part.points, point);
    case "segment":
      return segmentDistance(part.from, part.to, point) - part.width / 2;
    case "ring":
      return Math.abs(Math.hypot(point[0] - part.center[0], point[1] - part.center[1]) - part.radius) - part.width / 2;
  }
  throw new Error(`a cursor figure has a part of unknown kind ${part.kind}`);
}

// The part's bounds: [minimum x, minimum y, maximum x, maximum y].
function partBounds(part) {
  const around = (points, margin) => [
    Math.min(...points.map(([x]) => x - margin)), Math.min(...points.map(([, y]) => y - margin)),
    Math.max(...points.map(([x]) => x + margin)), Math.max(...points.map(([, y]) => y + margin)),
  ];
  switch (part.kind) {
    case "polygon":
      return around(part.points, 0);
    case "segment":
      return around([part.from, part.to], part.width / 2);
    case "ring":
      return around([part.center], part.radius + part.width / 2);
  }
  throw new Error(`a cursor figure has a part of unknown kind ${part.kind}`);
}

const arrow = () => ({
  parts: [polygon([[0, 0], [0, 17], [4, 13], [7, 20], [9.5, 19], [6.6, 12.2], [12, 12]])],
  hotspot: [0, 0],
});

const hand = () => ({
  parts: [
    segment([6, 2], [6, 11], 4),
    segment([9.5, 9], [9.5, 11.5], 3.5),
    segment([12.5, 9.5], [12.5, 12], 3.5),
    segment([15, 10.5], [15, 13], 3),
    polygon([[4, 10], [16.5, 10.5], [16.5, 16], [14, 21], [6.5, 21], [2, 15], [2, 12]]),
  ],
  hotspot: [6, 0],
});

const iBeam = () => ({
  parts: [segment([4, 1], [4, 17], 2), segment([1, 1], [7, 1], 2), segment([1, 17], [7, 17], 2)],
  hotspot: [4, 9],
});

const crosshair = () => ({
  parts: [segment([10, 0], [10, 20], 2), segment([0, 10], [20, 10], 2)],
  hotspot: [10, 10],
});

// A two-headed horizontal arrow centred on its hot spot.
const doubleArrow = () => ({
  parts: [
    segment([4, 6], [18, 6], 2),
    polygon([[0, 6], [5.5, 1.5], [5.5, 10.5]]),
    polygon([[22, 6], [16.5, 1.5], [16.5, 10.5]]),
  ],
  hotspot: [11, 6],
});

const fourWayArrow = () => ({
  parts: [
    segment([11, 4], [11, 18], 2),
    segment([4, 11], [18, 11], 2),
    polygon([[11, 0], [7, 4.5], [15, 4.5]]),
    polygon([[11, 22], [7, 17.5], [15, 17.5]]),
    polygon([[0, 11], [4.5, 7], [4.5, 15]]),
    polygon([[22, 11], [17.5, 7], [17.5, 15]]),
  ],
  hotspot: [11, 11],
});

const notAllowed = () => ({
  parts: [ring([9, 9], 7, 2.5), segment([4, 4], [14, 14], 2.5)],
  hotspot: [9, 9],
});

// `figure` turned by `degrees` around its hot spot.
function turned(figure, degrees) {
  const radians = degrees * Math.PI / 180;
  const sine = Math.sin(radians);
  const cosine = Math.cos(radians);
  const [x0, y0] = figure.hotspot;
  const map = ([x, y]) => [x0 + (x - x0) * cosine - (y - y0) * sine, y0 + (x - x0) * sine + (y - y0) * cosine];
  return {
    parts: figure.parts.map((part) => part.kind === "polygon" ? polygon(part.points.map(map))
      : part.kind === "segment" ? segment(map(part.from), map(part.to), part.width)
      : ring(map(part.center), part.radius, part.width)),
    hotspot: figure.hotspot,
  };
}

// The figure of a cursor keyword of the renderer core's host cursor table,
// or null for `none`.
export function cursorFigure(keyword) {
  switch (keyword) {
    case "none":
      return null;
    case "default": case "context-menu": case "help": case "progress": case "wait": case "alias": case "copy":
    case "zoom-in": case "zoom-out":
      return arrow();
    case "pointer": case "grab": case "grabbing":
      return hand();
    case "text":
      return iBeam();
    case "vertical-text":
      return turned(iBeam(), 90);
    case "crosshair": case "cell":
      return crosshair();
    case "move": case "all-scroll":
      return fourWayArrow();
    case "no-drop": case "not-allowed":
      return notAllowed();
    case "col-resize": case "e-resize": case "w-resize": case "ew-resize":
      return doubleArrow();
    case "row-resize": case "n-resize": case "s-resize": case "ns-resize":
      return turned(doubleArrow(), 90);
    case "ne-resize": case "sw-resize": case "nesw-resize":
      return turned(doubleArrow(), -45);
    case "nw-resize": case "se-resize": case "nwse-resize":
      return turned(doubleArrow(), 45);
  }
  throw new Error(`cursor keyword ${JSON.stringify(keyword)} is not in the renderer core's host cursor table`);
}

// A figure rasterized at `scale`: premultiplied RGBA8 pixels and the hot
// spot's offset from the image's top-left corner, in device pixels.
export function rasterizeCursor(figure, scale) {
  const bounds = figure.parts.map(partBounds).reduce((a, b) => [
    Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3]),
  ]);
  const margin = OUTLINE + 1;
  const originX = bounds[0] - margin;
  const originY = bounds[1] - margin;
  const width = Math.ceil((bounds[2] - bounds[0] + 2 * margin) * scale);
  const height = Math.ceil((bounds[3] - bounds[1] + 2 * margin) * scale);
  const pixels = new Uint8Array(width * height * 4);
  for (let row = 0; row < height; row += 1) {
    for (let column = 0; column < width; column += 1) {
      const point = [originX + (column + 0.5) / scale, originY + (row + 0.5) / scale];
      // Device pixels from the figure's edge: negative inside.
      const distance = Math.min(...figure.parts.map((part) => partDistance(part, point))) * scale;
      const alpha = Math.min(Math.max(OUTLINE * scale + 0.5 - distance, 0), 1);
      const white = Math.round(Math.min(Math.max(0.5 - distance, 0), 1) * 255);
      pixels.set([white, white, white, Math.round(alpha * 255)], (row * width + column) * 4);
    }
  }
  return {
    width,
    height,
    pixels,
    hotspot: [(figure.hotspot[0] - originX) * scale, (figure.hotspot[1] - originY) * scale],
  };
}

const SHADER = `
@group(0) @binding(0) var cursor_image: texture_2d<f32>;
@group(0) @binding(1) var<uniform> origin: vec4<i32>;

@vertex
fn vertex_main(@builtin(vertex_index) index: u32) -> @builtin(position) vec4<f32> {
  let corner = vec2<f32>(f32((index << 1u) & 2u), f32(index & 2u));
  return vec4<f32>(corner * 2.0 - 1.0, 0.0, 1.0);
}

@fragment
fn fragment_main(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
  return textureLoad(cursor_image, vec2<i32>(position.xy) - origin.xy, 0);
}
`;

// Draws cursors over the textures of `format` on `device`, rasterized at
// `scale` device pixels per CSS pixel.
export function createCursorOverlay(device, format, scale) {
  const module = device.createShaderModule({ label: "Sandom stream cursor", code: SHADER });
  const pipeline = device.createRenderPipeline({
    label: "Sandom stream cursor",
    layout: "auto",
    vertex: { module, entryPoint: "vertex_main" },
    fragment: {
      module,
      entryPoint: "fragment_main",
      targets: [{
        format,
        // The image is premultiplied: the cursor over the frame.
        blend: {
          color: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" },
          alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" },
        },
      }],
    },
    primitive: { topology: "triangle-strip" },
  });
  const origin = device.createBuffer({ label: "Sandom stream cursor origin", size: 16, usage: UNIFORM | BUFFER_COPY_DST });
  // The uploaded image of each keyword; null for `none`.
  const images = new Map();

  function uploaded(keyword) {
    if (images.has(keyword)) return images.get(keyword);
    const figure = cursorFigure(keyword);
    let entry = null;
    if (figure !== null) {
      const image = rasterizeCursor(figure, scale);
      const texture = device.createTexture({
        label: `Sandom stream cursor ${keyword}`,
        size: [image.width, image.height],
        format: "rgba8unorm",
        usage: TEXTURE_BINDING | COPY_DST,
      });
      device.queue.writeTexture({ texture }, image.pixels, { bytesPerRow: image.width * 4 }, [image.width, image.height]);
      const bindGroup = device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [{ binding: 0, resource: texture.createView() }, { binding: 1, resource: { buffer: origin } }],
      });
      entry = { image, texture, bindGroup };
    }
    images.set(keyword, entry);
    return entry;
  }

  return Object.freeze({
    // Draws the cursor of `keyword` with its hot spot at `point` (device
    // pixels) over `target`, a texture of the overlay's format.
    draw(target, keyword, [x, y]) {
      const entry = uploaded(keyword);
      if (entry === null) return;
      const { image } = entry;
      const left = Math.round(x - image.hotspot[0]);
      const top = Math.round(y - image.hotspot[1]);
      const scissorLeft = Math.max(left, 0);
      const scissorTop = Math.max(top, 0);
      const scissorRight = Math.min(left + image.width, target.width);
      const scissorBottom = Math.min(top + image.height, target.height);
      if (scissorRight <= scissorLeft || scissorBottom <= scissorTop) return;
      device.queue.writeBuffer(origin, 0, new Int32Array([left, top, 0, 0]));
      const encoder = device.createCommandEncoder({ label: "Sandom stream cursor" });
      const pass = encoder.beginRenderPass({
        colorAttachments: [{ view: target.createView(), loadOp: "load", storeOp: "store" }],
      });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, entry.bindGroup);
      pass.setScissorRect(scissorLeft, scissorTop, scissorRight - scissorLeft, scissorBottom - scissorTop);
      pass.draw(4);
      pass.end();
      device.queue.submit([encoder.finish()]);
    },
    destroy() {
      for (const entry of images.values()) entry?.texture.destroy();
      images.clear();
      origin.destroy();
    },
  });
}
