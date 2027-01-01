// The interfaces of Geometry Interfaces Level 1: DOMPoint (§2), DOMRect
// (§3), DOMRectList (§4), DOMQuad (§5), DOMMatrix (§6) and their read-only
// forms. These classes hold the values of each object and convert the Web
// IDL arguments. The core computes with matrices
// (core/dom/geometry-matrix.watpart).
//
// left, top, right and bottom of a rectangle are the minimum and maximum of
// x and x + width (y and y + height), so a negative width or height still
// gives left <= right.
import { sharedDomCore } from "../dom-wasm/core.js";
import { layoutConstant } from "../wasm/layout-table.js";
import { liveCollection, stateOf } from "./form-dom.js";

// The members of an interface are enumerable (Web IDL §3.7.6, §3.7.7), and
// its prototype has its class string.
function exposeInterface(constructor) {
  const { prototype } = constructor;
  for (const name of Object.getOwnPropertyNames(prototype)) {
    if (name !== "constructor") Object.defineProperty(prototype, name, { enumerable: true });
  }
  for (const [name, { value }] of Object.entries(Object.getOwnPropertyDescriptors(constructor))) {
    if (typeof value === "function") Object.defineProperty(constructor, name, { enumerable: true });
  }
  Object.defineProperty(prototype, Symbol.toStringTag, { value: constructor.name, configurable: true });
}

// `value` as the dictionary `type`: undefined and null are an empty one.
function dictionaryOf(value, type) {
  if (value === undefined || value === null) return {};
  if (typeof value !== "object" && typeof value !== "function") throw new TypeError(`The provided value is not of type '${type}'.`);
  return value;
}

// Member `name` of a dictionary as an unrestricted double, or its default.
function memberOf(dictionary, name, initial) {
  const value = dictionary[name];
  return value === undefined ? initial : +value;
}

// -------------------------------------------------------------- DOMPoint

// Web IDL reads the members of a dictionary in the order of their names.
function pointValues(init) {
  const dictionary = dictionaryOf(init, "DOMPointInit");
  const w = memberOf(dictionary, "w", 1);
  return [memberOf(dictionary, "x", 0), memberOf(dictionary, "y", 0), memberOf(dictionary, "z", 0), w];
}

// The x, y, z and w of a point, and whether a value is a point;
// DOMPointReadOnly's static block sets both, as only that class reaches its
// private field.
let coordinatesOf;
let isPoint;

export class DOMPointReadOnly {
  #coordinates;

  constructor(x = 0, y = 0, z = 0, w = 1) {
    this.#coordinates = [+x, +y, +z, +w];
  }

  static fromPoint(other = {}) {
    return new DOMPointReadOnly(...pointValues(other));
  }

  get x() { return this.#coordinates[0]; }
  get y() { return this.#coordinates[1]; }
  get z() { return this.#coordinates[2]; }
  get w() { return this.#coordinates[3]; }

  matrixTransform(matrix = {}) {
    return transformedPoint(this.#coordinates, matrixFromInit(matrix));
  }

  toJSON() {
    const [x, y, z, w] = this.#coordinates;
    return { x, y, z, w };
  }

  static {
    coordinatesOf = (point) => point.#coordinates;
    isPoint = (value) => #coordinates in value;
  }
}

export class DOMPoint extends DOMPointReadOnly {
  get x() { return super.x; }
  set x(value) { coordinatesOf(this)[0] = +value; }
  get y() { return super.y; }
  set y(value) { coordinatesOf(this)[1] = +value; }
  get z() { return super.z; }
  set z(value) { coordinatesOf(this)[2] = +value; }
  get w() { return super.w; }
  set w(value) { coordinatesOf(this)[3] = +value; }

  static fromPoint(other = {}) {
    return new DOMPoint(...pointValues(other));
  }
}

// --------------------------------------------------------------- DOMRect

// The x, y, width and height of a DOMRectInit.
function rectangleValues(init) {
  const dictionary = dictionaryOf(init, "DOMRectInit");
  const height = memberOf(dictionary, "height", 0);
  const width = memberOf(dictionary, "width", 0);
  return [memberOf(dictionary, "x", 0), memberOf(dictionary, "y", 0), width, height];
}

// The x, y, width and height of a rectangle, and whether a value is one;
// DOMRectReadOnly's static block sets both.
let extentOf;
let isRectangle;

export class DOMRectReadOnly {
  #extent;

  constructor(x = 0, y = 0, width = 0, height = 0) {
    this.#extent = [+x, +y, +width, +height];
  }

  static fromRect(other = {}) {
    return new DOMRectReadOnly(...rectangleValues(other));
  }

  get x() { return this.#extent[0]; }
  get y() { return this.#extent[1]; }
  get width() { return this.#extent[2]; }
  get height() { return this.#extent[3]; }
  get top() { return Math.min(this.#extent[1], this.#extent[1] + this.#extent[3]); }
  get right() { return Math.max(this.#extent[0], this.#extent[0] + this.#extent[2]); }
  get bottom() { return Math.max(this.#extent[1], this.#extent[1] + this.#extent[3]); }
  get left() { return Math.min(this.#extent[0], this.#extent[0] + this.#extent[2]); }

  toJSON() {
    const { x, y, width, height, top, right, bottom, left } = this;
    return { x, y, width, height, top, right, bottom, left };
  }

  static {
    extentOf = (rectangle) => rectangle.#extent;
    isRectangle = (value) => #extent in value;
  }
}

export class DOMRect extends DOMRectReadOnly {
  get x() { return super.x; }
  set x(value) { extentOf(this)[0] = +value; }
  get y() { return super.y; }
  set y(value) { extentOf(this)[1] = +value; }
  get width() { return super.width; }
  set width(value) { extentOf(this)[2] = +value; }
  get height() { return super.height; }
  set height(value) { extentOf(this)[3] = +value; }

  static fromRect(other = {}) {
    return new DOMRect(...rectangleValues(other));
  }
}

export class DOMRectList {
  constructor() {
    throw new TypeError("Illegal constructor");
  }
  get length() {
    return stateOf(this).items().length;
  }
  item(index) {
    return stateOf(this).items()[index >>> 0] ?? null;
  }
  static {
    // The indexed getter's @@iterator: %Array.prototype.values% (Web IDL).
    Object.defineProperty(this.prototype, Symbol.iterator, {
      value: Array.prototype.values, writable: true, enumerable: false, configurable: true,
    });
  }
}

// The DOMRectList of `rectangles`, an array that the list then owns.
export function rectangleList(rectangles) {
  return liveCollection(DOMRectList.prototype, { items: () => rectangles });
}

// --------------------------------------------------------------- DOMQuad

// The four points of a quadrilateral, and whether a value is one; DOMQuad's
// static block sets both.
let pointsOf;
let isQuadrilateral;

export class DOMQuad {
  #points;

  constructor(p1 = {}, p2 = {}, p3 = {}, p4 = {}) {
    this.#points = [p1, p2, p3, p4].map((point) => new DOMPoint(...pointValues(point)));
  }

  static fromRect(other = {}) {
    const [x, y, width, height] = rectangleValues(other);
    return new DOMQuad({ x, y }, { x: x + width, y }, { x: x + width, y: y + height }, { x, y: y + height });
  }

  static fromQuad(other = {}) {
    const { p1, p2, p3, p4 } = dictionaryOf(other, "DOMQuadInit");
    return new DOMQuad(p1, p2, p3, p4);
  }

  get p1() { return this.#points[0]; }
  get p2() { return this.#points[1]; }
  get p3() { return this.#points[2]; }
  get p4() { return this.#points[3]; }

  // Math.min and Math.max give NaN for a NaN, as the NaN-safe minimum and
  // maximum do.
  getBounds() {
    const coordinates = this.#points.map(coordinatesOf);
    const xs = coordinates.map(([x]) => x);
    const ys = coordinates.map(([, y]) => y);
    const left = Math.min(...xs);
    const top = Math.min(...ys);
    return new DOMRect(left, top, Math.max(...xs) - left, Math.max(...ys) - top);
  }

  toJSON() {
    const [p1, p2, p3, p4] = this.#points;
    return { p1, p2, p3, p4 };
  }

  static {
    pointsOf = (quadrilateral) => quadrilateral.#points;
    isQuadrilateral = (value) => #points in value;
  }
}

// ------------------------------------------------------------- DOMMatrix

const MULTIPLY = layoutConstant("GEOMETRY_MATRIX_MULTIPLY");
const PREMULTIPLY = layoutConstant("GEOMETRY_MATRIX_PREMULTIPLY");
const TRANSLATE = layoutConstant("GEOMETRY_MATRIX_TRANSLATE");
const SCALE = layoutConstant("GEOMETRY_MATRIX_SCALE");
const SCALE_3D = layoutConstant("GEOMETRY_MATRIX_SCALE_3D");
const ROTATE = layoutConstant("GEOMETRY_MATRIX_ROTATE");
const ROTATE_FROM_VECTOR = layoutConstant("GEOMETRY_MATRIX_ROTATE_FROM_VECTOR");
const ROTATE_AXIS_ANGLE = layoutConstant("GEOMETRY_MATRIX_ROTATE_AXIS_ANGLE");
const SKEW_X = layoutConstant("GEOMETRY_MATRIX_SKEW_X");
const SKEW_Y = layoutConstant("GEOMETRY_MATRIX_SKEW_Y");
const FLIP_X = layoutConstant("GEOMETRY_MATRIX_FLIP_X");
const FLIP_Y = layoutConstant("GEOMETRY_MATRIX_FLIP_Y");
const INVERT = layoutConstant("GEOMETRY_MATRIX_INVERT");
const INIT_HAS_2D = layoutConstant("GEOMETRY_MATRIX_INIT_HAS_2D");
const INIT_IS_2D = layoutConstant("GEOMETRY_MATRIX_INIT_IS_2D");

// A matrix as the core has it: m11 to m44, then is2D (1 or 0).
const MATRIX_ELEMENTS = layoutConstant("GEOMETRY_MATRIX_ELEMENTS");
const IS_2D = MATRIX_ELEMENTS - 1;

// The attributes, and the element that each one is.
const ELEMENTS = Object.freeze({
  a: 0, b: 1, c: 4, d: 5, e: 12, f: 13,
  m11: 0, m12: 1, m13: 2, m14: 3, m21: 4, m22: 5, m23: 6, m24: 7,
  m31: 8, m32: 9, m33: 10, m34: 11, m41: 12, m42: 13, m43: 14, m44: 15,
});

// The number members of a DOMMatrixInit in the order of geometry_matrix_init:
// those of its base DOMMatrix2DInit, then its own.
const PLANE_MEMBERS = ["a", "b", "c", "d", "e", "f", "m11", "m12", "m21", "m22", "m41", "m42"];
const SPACE_MEMBERS = ["m13", "m14", "m23", "m24", "m31", "m32", "m33", "m34", "m43", "m44"];

// The [[TypedArrayName]] of a typed array of any realm: a page script's
// array belongs to the document's realm, not to Sandom's.
const typedArrayName = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Uint8Array.prototype), Symbol.toStringTag).get;

function inputPointer(numbers) {
  return sharedDomCore.byteInput(new Uint8Array(numbers.buffer))[0];
}

function outputNumbers(operation) {
  return new Float64Array(sharedDomCore.outputBytes(operation).buffer);
}

// The matrix of 6 or 16 numbers, or null for another count.
function matrixFromSequence(numbers) {
  if (numbers.length !== 6 && numbers.length !== 16) return null;
  const matrix = new Float64Array(MATRIX_ELEMENTS);
  if (numbers.length === 16) {
    matrix.set(numbers);
    return matrix;
  }
  matrix[ELEMENTS.m33] = matrix[ELEMENTS.m44] = matrix[IS_2D] = 1;
  for (let index = 0; index < 6; index += 1) matrix[ELEMENTS[PLANE_MEMBERS[index]]] = numbers[index];
  return matrix;
}

function matrixFromInit(init) {
  const dictionary = dictionaryOf(init, "DOMMatrixInit");
  const numbers = new Float64Array(PLANE_MEMBERS.length + SPACE_MEMBERS.length);
  let present = 0;
  let index = 0;
  const read = (name) => {
    const value = dictionary[name];
    if (value !== undefined) {
      numbers[index] = +value;
      present |= 1 << index;
    }
    index += 1;
  };
  PLANE_MEMBERS.forEach(read);
  const { is2D } = dictionary;
  if (is2D !== undefined) present |= INIT_HAS_2D | (is2D ? INIT_IS_2D : 0);
  SPACE_MEMBERS.forEach(read);
  sharedDomCore.status("geometry_matrix_init", inputPointer(numbers), present);
  return outputNumbers("geometry_matrix_init");
}

function matrixFromText(text) {
  sharedDomCore.status("geometry_matrix_parse", ...sharedDomCore.input(text));
  return outputNumbers("geometry_matrix_parse");
}

function matrixFromTypedArray(array, name) {
  const actual = ArrayBuffer.isView(array) ? typedArrayName.call(array) : undefined;
  if (actual !== name) throw new TypeError(`Failed to execute 'from${name}': parameter 1 is not of type '${name}'.`);
  const matrix = matrixFromSequence(array);
  if (matrix === null) throw new TypeError(`Failed to execute 'from${name}': the array has ${array.length} elements; a matrix has 6 or 16.`);
  return matrix;
}

// The matrix of a constructor's argument: (DOMString or sequence<unrestricted
// double>).
function matrixFromArgument(init) {
  if (init === undefined) return matrixFromSequence([1, 0, 0, 1, 0, 0]);
  if ((typeof init !== "object" || init === null) && typeof init !== "function") return matrixFromText(`${init}`);
  const iterator = init[Symbol.iterator];
  if (iterator === undefined || iterator === null) return matrixFromText(`${init}`);
  const numbers = Array.from(init, (value) => +value);
  const matrix = matrixFromSequence(numbers);
  if (matrix === null) throw new TypeError(`The sequence has ${numbers.length} elements; a matrix has 6 or 16.`);
  return matrix;
}

// Applies `operation` with `operand` (a matrix, or its arguments, which
// convert here) to `matrix`.
function applyOperation(matrix, operation, operand = []) {
  const numbers = new Float64Array(2 * MATRIX_ELEMENTS);
  numbers.set(matrix);
  for (let index = 0; index < operand.length; index += 1) numbers[MATRIX_ELEMENTS + index] = +operand[index];
  sharedDomCore.status("geometry_matrix_operation", operation, inputPointer(numbers));
  matrix.set(outputNumbers("geometry_matrix_operation"));
}

function transformedPoint([x, y, z, w], matrix) {
  sharedDomCore.status("geometry_matrix_point", inputPointer(matrix), x, y, z, w);
  return new DOMPoint(...outputNumbers("geometry_matrix_point"));
}

// The elements of a matrix object, and whether a value is one;
// DOMMatrixReadOnly's static block sets both.
let elementsOf;
let isMatrix;

// A new object of `Interface` with the elements `matrix`.
function matrixObject(Interface, matrix) {
  const object = new Interface();
  elementsOf(object).set(matrix);
  return object;
}

// The result of a transform method that leaves `object` as it is.
function transformed(object, operation, operand) {
  const result = matrixObject(DOMMatrix, elementsOf(object));
  applyOperation(elementsOf(result), operation, operand);
  return result;
}

// The operands of scale() and rotate(), whose core operations take the
// presence of an optional argument without a default after the numbers.
function scaleOperand(scaleX, scaleY, scaleZ, originX, originY, originZ) {
  return [scaleX, scaleY ?? 0, scaleZ, originX, originY, originZ, scaleY !== undefined];
}
function rotateOperand(rotX, rotY, rotZ) {
  return [rotX, rotY ?? 0, rotZ ?? 0, rotY !== undefined, rotZ !== undefined];
}

export class DOMMatrixReadOnly {
  #elements;

  constructor(init = undefined) {
    this.#elements = matrixFromArgument(init);
  }

  static fromMatrix(other = {}) {
    return matrixObject(DOMMatrixReadOnly, matrixFromInit(other));
  }
  static fromFloat32Array(array32) {
    return matrixObject(DOMMatrixReadOnly, matrixFromTypedArray(array32, "Float32Array"));
  }
  static fromFloat64Array(array64) {
    return matrixObject(DOMMatrixReadOnly, matrixFromTypedArray(array64, "Float64Array"));
  }

  static {
    elementsOf = (matrix) => matrix.#elements;
    isMatrix = (value) => #elements in value;
    for (const [name, index] of Object.entries(ELEMENTS)) {
      Object.defineProperty(this.prototype, name, {
        ...Object.getOwnPropertyDescriptor({ get [name]() { return elementsOf(this)[index]; } }, name),
      });
    }
  }

  get is2D() { return this.#elements[IS_2D] === 1; }
  get isIdentity() {
    return sharedDomCore.status("geometry_matrix_is_identity", inputPointer(this.#elements)) !== 0;
  }

  translate(tx = 0, ty = 0, tz = 0) {
    return transformed(this, TRANSLATE, [tx, ty, tz]);
  }
  scale(scaleX = 1, scaleY = undefined, scaleZ = 1, originX = 0, originY = 0, originZ = 0) {
    return transformed(this, SCALE, scaleOperand(scaleX, scaleY, scaleZ, originX, originY, originZ));
  }
  scaleNonUniform(scaleX = 1, scaleY = 1) {
    return transformed(this, SCALE, scaleOperand(scaleX, scaleY, 1, 0, 0, 0));
  }
  scale3d(scale = 1, originX = 0, originY = 0, originZ = 0) {
    return transformed(this, SCALE_3D, [scale, originX, originY, originZ]);
  }
  rotate(rotX = 0, rotY = undefined, rotZ = undefined) {
    return transformed(this, ROTATE, rotateOperand(rotX, rotY, rotZ));
  }
  rotateFromVector(x = 0, y = 0) {
    return transformed(this, ROTATE_FROM_VECTOR, [x, y]);
  }
  rotateAxisAngle(x = 0, y = 0, z = 0, angle = 0) {
    return transformed(this, ROTATE_AXIS_ANGLE, [x, y, z, angle]);
  }
  skewX(sx = 0) {
    return transformed(this, SKEW_X, [sx]);
  }
  skewY(sy = 0) {
    return transformed(this, SKEW_Y, [sy]);
  }
  multiply(other = {}) {
    return transformed(this, MULTIPLY, matrixFromInit(other));
  }
  flipX() {
    return transformed(this, FLIP_X);
  }
  flipY() {
    return transformed(this, FLIP_Y);
  }
  inverse() {
    return transformed(this, INVERT);
  }

  transformPoint(point = {}) {
    return transformedPoint(pointValues(point), this.#elements);
  }

  toFloat32Array() {
    return new Float32Array(this.#elements.subarray(0, IS_2D));
  }
  toFloat64Array() {
    return this.#elements.slice(0, IS_2D);
  }

  toString() {
    return sharedDomCore.string("geometry_matrix_text", inputPointer(this.#elements));
  }

  toJSON() {
    const elements = this.#elements;
    return {
      ...Object.fromEntries(Object.entries(ELEMENTS).map(([name, index]) => [name, elements[index]])),
      is2D: this.is2D,
      isIdentity: this.isIdentity,
    };
  }
}

export class DOMMatrix extends DOMMatrixReadOnly {
  static fromMatrix(other = {}) {
    return matrixObject(DOMMatrix, matrixFromInit(other));
  }
  static fromFloat32Array(array32) {
    return matrixObject(DOMMatrix, matrixFromTypedArray(array32, "Float32Array"));
  }
  static fromFloat64Array(array64) {
    return matrixObject(DOMMatrix, matrixFromTypedArray(array64, "Float64Array"));
  }

  static {
    for (const [name, index] of Object.entries(ELEMENTS)) {
      const accessors = {
        get [name]() { return elementsOf(this)[index]; },
        set [name](value) {
          const elements = elementsOf(this);
          const number = +value;
          elements[index] = number;
          if (sharedDomCore.exports.geometry_matrix_element_keeps_2d(index, number) === 0) elements[IS_2D] = 0;
        },
      };
      Object.defineProperty(this.prototype, name, Object.getOwnPropertyDescriptor(accessors, name));
    }
  }

  // Applies `operation` to this matrix, and returns it.
  #apply(operation, operand) {
    applyOperation(elementsOf(this), operation, operand);
    return this;
  }

  multiplySelf(other = {}) {
    return this.#apply(MULTIPLY, matrixFromInit(other));
  }
  preMultiplySelf(other = {}) {
    return this.#apply(PREMULTIPLY, matrixFromInit(other));
  }
  translateSelf(tx = 0, ty = 0, tz = 0) {
    return this.#apply(TRANSLATE, [tx, ty, tz]);
  }
  scaleSelf(scaleX = 1, scaleY = undefined, scaleZ = 1, originX = 0, originY = 0, originZ = 0) {
    return this.#apply(SCALE, scaleOperand(scaleX, scaleY, scaleZ, originX, originY, originZ));
  }
  scale3dSelf(scale = 1, originX = 0, originY = 0, originZ = 0) {
    return this.#apply(SCALE_3D, [scale, originX, originY, originZ]);
  }
  rotateSelf(rotX = 0, rotY = undefined, rotZ = undefined) {
    return this.#apply(ROTATE, rotateOperand(rotX, rotY, rotZ));
  }
  rotateFromVectorSelf(x = 0, y = 0) {
    return this.#apply(ROTATE_FROM_VECTOR, [x, y]);
  }
  rotateAxisAngleSelf(x = 0, y = 0, z = 0, angle = 0) {
    return this.#apply(ROTATE_AXIS_ANGLE, [x, y, z, angle]);
  }
  skewXSelf(sx = 0) {
    return this.#apply(SKEW_X, [sx]);
  }
  skewYSelf(sy = 0) {
    return this.#apply(SKEW_Y, [sy]);
  }
  invertSelf() {
    return this.#apply(INVERT);
  }
  setMatrixValue(transformList) {
    if (arguments.length === 0) throw new TypeError("Failed to execute 'setMatrixValue' on 'DOMMatrix': 1 argument required, but only 0 present.");
    elementsOf(this).set(matrixFromText(`${transformList}`));
    return this;
  }
}

[DOMPointReadOnly, DOMPoint, DOMRectReadOnly, DOMRect, DOMRectList, DOMQuad, DOMMatrixReadOnly, DOMMatrix].forEach(exposeInterface);

// The deserialization of the serialization of `value` (§7), a new object of
// its interface; undefined for a value that is no object of a serializable
// interface of this module.
export function cloneGeometry(value) {
  if (isPoint(value)) return new (value instanceof DOMPoint ? DOMPoint : DOMPointReadOnly)(...coordinatesOf(value));
  if (isRectangle(value)) return new (value instanceof DOMRect ? DOMRect : DOMRectReadOnly)(...extentOf(value));
  if (isQuadrilateral(value)) {
    return new DOMQuad(...pointsOf(value).map((point) => {
      const [x, y, z, w] = coordinatesOf(point);
      return { x, y, z, w };
    }));
  }
  if (!isMatrix(value)) return undefined;
  // Of a 2D matrix the serialization keeps the six elements of the plane.
  const elements = elementsOf(value);
  return new (value instanceof DOMMatrix ? DOMMatrix : DOMMatrixReadOnly)(
    elements[IS_2D] === 1 ? PLANE_MEMBERS.slice(0, 6).map((name) => elements[ELEMENTS[name]]) : elements.subarray(0, IS_2D),
  );
}
