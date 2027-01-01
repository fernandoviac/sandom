// SVGGraphicsElement getBBox, getCTM and getScreenCTM, SVGGeometryElement
// getTotalLength, getPointAtLength, isPointInFill and isPointInStroke, and
// the SVGMatrix, SVGRect and SVGPoint objects they return. The core computes every value
// (core/dom/svg-graphics.watpart); these bindings convert WebIDL
// arguments and carry the values.
import { sharedDomCore } from "../dom-wasm/core.js";
import { withLiveGeometry } from "./live-geometry.js";
import { layoutConstant } from "../wasm/layout-table.js";

// The SVGMatrix operations of svg_matrix_operation, by the names of their
// WAT globals.
const SVG_MATRIX_MULTIPLY = layoutConstant("SVG_MATRIX_MULTIPLY");
const SVG_MATRIX_INVERSE = layoutConstant("SVG_MATRIX_INVERSE");
const SVG_MATRIX_TRANSLATE = layoutConstant("SVG_MATRIX_TRANSLATE");
const SVG_MATRIX_SCALE = layoutConstant("SVG_MATRIX_SCALE");
const SVG_MATRIX_SCALE_NON_UNIFORM = layoutConstant("SVG_MATRIX_SCALE_NON_UNIFORM");
const SVG_MATRIX_ROTATE = layoutConstant("SVG_MATRIX_ROTATE");
const SVG_MATRIX_ROTATE_FROM_VECTOR = layoutConstant("SVG_MATRIX_ROTATE_FROM_VECTOR");
const SVG_MATRIX_FLIP_X = layoutConstant("SVG_MATRIX_FLIP_X");
const SVG_MATRIX_FLIP_Y = layoutConstant("SVG_MATRIX_FLIP_Y");
const SVG_MATRIX_SKEW_X = layoutConstant("SVG_MATRIX_SKEW_X");
const SVG_MATRIX_SKEW_Y = layoutConstant("SVG_MATRIX_SKEW_Y");

const SVG_GEOMETRY_TOTAL_LENGTH = layoutConstant("SVG_GEOMETRY_TOTAL_LENGTH");
const SVG_GEOMETRY_POINT_AT_LENGTH = layoutConstant("SVG_GEOMETRY_POINT_AT_LENGTH");
const SVG_GEOMETRY_POINT_IN_FILL = layoutConstant("SVG_GEOMETRY_POINT_IN_FILL");
const SVG_GEOMETRY_POINT_IN_STROKE = layoutConstant("SVG_GEOMETRY_POINT_IN_STROKE");

function outputValues(core, operation, count) {
  const view = core.output(operation);
  return Array.from({ length: count }, (_, index) => view.getFloat64(index * Float64Array.BYTES_PER_ELEMENT, true));
}

function illegalInvocation() {
  return new TypeError("Illegal invocation");
}

// WebIDL float: a finite number rounded to single precision.
function webIDLFloat(value, name) {
  const number = +value;
  if (!Number.isFinite(number)) {
    throw new TypeError(`Failed to execute '${name}' on 'SVGMatrix': The provided float value is non-finite.`);
  }
  return Math.fround(number);
}

function requireArguments(count, required, name) {
  if (count < required) {
    throw new TypeError(`Failed to execute '${name}' on 'SVGMatrix': ${required} argument${required === 1 ? "" : "s"} required, but only ${count} present.`);
  }
}

const matrixValues = new WeakMap();

class SDSVGMatrix {
  constructor() {
    throw new TypeError("Illegal constructor");
  }
}

function createSVGMatrix(values) {
  const matrix = Object.create(SDSVGMatrix.prototype);
  matrixValues.set(matrix, values);
  return matrix;
}

function valuesOf(matrix) {
  const values = matrixValues.get(matrix);
  if (values === undefined) throw illegalInvocation();
  return values;
}

function matrixOperation(matrix, operation, ...parameters) {
  const values = valuesOf(matrix);
  const core = sharedDomCore;
  core.status("svg_matrix_operation", operation, ...values,
    ...[0, 1, 2, 3, 4, 5].map((index) => parameters[index] ?? 0));
  return createSVGMatrix(outputValues(core, "svg_matrix_operation", 6));
}

const MATRIX_FIELDS = ["a", "b", "c", "d", "e", "f"];
for (const [index, name] of MATRIX_FIELDS.entries()) {
  Object.defineProperty(SDSVGMatrix.prototype, name, {
    get() { return valuesOf(this)[index]; },
    set(value) { valuesOf(this)[index] = +value; },
    enumerable: true,
    configurable: true,
  });
}

const matrixMethods = {
  multiply(secondMatrix) {
    requireArguments(arguments.length, 1, "multiply");
    if (!matrixValues.has(secondMatrix)) {
      throw new TypeError("Failed to execute 'multiply' on 'SVGMatrix': parameter 1 is not of type 'SVGMatrix'.");
    }
    return matrixOperation(this, SVG_MATRIX_MULTIPLY, ...matrixValues.get(secondMatrix));
  },
  inverse() { return matrixOperation(this, SVG_MATRIX_INVERSE); },
  translate(x, y) {
    requireArguments(arguments.length, 2, "translate");
    return matrixOperation(this, SVG_MATRIX_TRANSLATE, webIDLFloat(x, "translate"), webIDLFloat(y, "translate"));
  },
  scale(scaleFactor) {
    requireArguments(arguments.length, 1, "scale");
    return matrixOperation(this, SVG_MATRIX_SCALE, webIDLFloat(scaleFactor, "scale"));
  },
  scaleNonUniform(scaleFactorX, scaleFactorY) {
    requireArguments(arguments.length, 2, "scaleNonUniform");
    return matrixOperation(this, SVG_MATRIX_SCALE_NON_UNIFORM, webIDLFloat(scaleFactorX, "scaleNonUniform"),
      webIDLFloat(scaleFactorY, "scaleNonUniform"));
  },
  rotate(angle) {
    requireArguments(arguments.length, 1, "rotate");
    return matrixOperation(this, SVG_MATRIX_ROTATE, webIDLFloat(angle, "rotate"));
  },
  rotateFromVector(x, y) {
    requireArguments(arguments.length, 2, "rotateFromVector");
    return matrixOperation(this, SVG_MATRIX_ROTATE_FROM_VECTOR, webIDLFloat(x, "rotateFromVector"), webIDLFloat(y, "rotateFromVector"));
  },
  flipX() { return matrixOperation(this, SVG_MATRIX_FLIP_X); },
  flipY() { return matrixOperation(this, SVG_MATRIX_FLIP_Y); },
  skewX(angle) {
    requireArguments(arguments.length, 1, "skewX");
    return matrixOperation(this, SVG_MATRIX_SKEW_X, webIDLFloat(angle, "skewX"));
  },
  skewY(angle) {
    requireArguments(arguments.length, 1, "skewY");
    return matrixOperation(this, SVG_MATRIX_SKEW_Y, webIDLFloat(angle, "skewY"));
  },
};
// Chrome's generated binding installs the operations in name order.
for (const name of Object.keys(matrixMethods).sort()) {
  Object.defineProperty(SDSVGMatrix.prototype, name, {
    value: matrixMethods[name], writable: true, enumerable: true, configurable: true,
  });
}

const rectValues = new WeakMap();

class SDSVGRect {
  constructor() {
    throw new TypeError("Illegal constructor");
  }
}

function createSVGRect(values) {
  const rect = Object.create(SDSVGRect.prototype);
  rectValues.set(rect, values);
  return rect;
}

for (const [index, name] of ["x", "y", "width", "height"].entries()) {
  Object.defineProperty(SDSVGRect.prototype, name, {
    get() {
      const values = rectValues.get(this);
      if (values === undefined) throw illegalInvocation();
      return values[index];
    },
    set(value) {
      const values = rectValues.get(this);
      if (values === undefined) throw illegalInvocation();
      values[index] = Math.fround(+value);
    },
    enumerable: true,
    configurable: true,
  });
}

for (const [interfaceObject, name] of [[SDSVGMatrix, "SVGMatrix"], [SDSVGRect, "SVGRect"]]) {
  Object.defineProperty(interfaceObject, "name", { value: name, configurable: true });
  // WebIDL defines the operations and attributes before constructor.
  delete interfaceObject.prototype.constructor;
  Object.defineProperty(interfaceObject.prototype, "constructor", { value: interfaceObject, writable: true, configurable: true });
  Object.defineProperty(interfaceObject.prototype, Symbol.toStringTag, { value: name, configurable: true });
}

const pointValues = new WeakMap();

class SDSVGPoint {
  constructor() {
    throw new TypeError("Illegal constructor");
  }
}

function createSVGPoint(values) {
  const point = Object.create(SDSVGPoint.prototype);
  pointValues.set(point, values);
  return point;
}

function coordinatesOf(point) {
  const values = pointValues.get(point);
  if (values === undefined) throw illegalInvocation();
  return values;
}

for (const [index, name] of ["x", "y"].entries()) {
  Object.defineProperty(SDSVGPoint.prototype, name, {
    get() { return coordinatesOf(this)[index]; },
    set(value) { coordinatesOf(this)[index] = Math.fround(+value); },
    enumerable: true,
    configurable: true,
  });
}
Object.defineProperty(SDSVGPoint.prototype, "matrixTransform", {
  value: function matrixTransform(matrix) {
    const [x, y] = coordinatesOf(this);
    if (!matrixValues.has(matrix)) {
      throw new TypeError("Failed to execute 'matrixTransform' on 'SVGPoint': parameter 1 is not of type 'SVGMatrix'.");
    }
    // The matrix after a translation to the point maps the origin to it.
    const { e, f } = matrixOperation(matrix, SVG_MATRIX_TRANSLATE, x, y);
    return createSVGPoint([Math.fround(e), Math.fround(f)]);
  },
  writable: true, enumerable: true, configurable: true,
});
Object.defineProperty(SDSVGPoint.prototype, Symbol.toStringTag, { value: "SVGPoint", configurable: true });

export const SVGMatrix = SDSVGMatrix;
export const SVGRect = SDSVGRect;

function graphicsMatrix(node, options, screen) {
  return withLiveGeometry(node, options, ({ core, handle }) =>
    core.status("svg_graphics_matrix", handle, node._coreHandle, screen)
      ? createSVGMatrix(outputValues(core, "svg_graphics_matrix", 6))
      : null);
}

export const svgGraphicsRuntime = {
  getBBox(node, options) {
    return withLiveGeometry(node, options, ({ core, handle }) => {
      core.status("svg_graphics_bbox", handle, node._coreHandle);
      return createSVGRect(outputValues(core, "svg_graphics_bbox", 4).map(Math.fround));
    });
  },
  getCTM(node, options) {
    return graphicsMatrix(node, options, false);
  },
  getScreenCTM(node, options) {
    return graphicsMatrix(node, options, true);
  },
};

function geometryQuery(node, options, query, x = 0, y = 0) {
  return withLiveGeometry(node, options, ({ core, handle }) => {
    const answer = core.status("svg_geometry_query", handle, node._coreHandle, query, x, y);
    return query === SVG_GEOMETRY_TOTAL_LENGTH ? Math.fround(outputValues(core, "svg_geometry_query", 1)[0])
      : query === SVG_GEOMETRY_POINT_AT_LENGTH ? createSVGPoint(outputValues(core, "svg_geometry_query", 2).map(Math.fround))
      : answer !== 0;
  });
}

// WebIDL DOMPointInit, of which a plane has x and y.
function pointInit(value, name) {
  if (value === undefined || value === null) return [0, 0];
  if (typeof value !== "object" && typeof value !== "function") {
    throw new TypeError(`Failed to execute '${name}' on 'SVGGeometryElement': The provided value is not of type 'DOMPointInit'.`);
  }
  const { x = 0, y = 0 } = value;
  return [+x, +y];
}

export const svgGeometryRuntime = {
  getTotalLength(node, options) {
    return geometryQuery(node, options, SVG_GEOMETRY_TOTAL_LENGTH);
  },
  getPointAtLength(node, distance, options) {
    const value = +distance;
    if (!Number.isFinite(value)) {
      throw new TypeError("Failed to execute 'getPointAtLength' on 'SVGGeometryElement': The provided float value is non-finite.");
    }
    return geometryQuery(node, options, SVG_GEOMETRY_POINT_AT_LENGTH, value);
  },
  isPointInFill(node, point, options) {
    return geometryQuery(node, options, SVG_GEOMETRY_POINT_IN_FILL, ...pointInit(point, "isPointInFill"));
  },
  isPointInStroke(node, point, options) {
    return geometryQuery(node, options, SVG_GEOMETRY_POINT_IN_STROKE, ...pointInit(point, "isPointInStroke"));
  },
};
