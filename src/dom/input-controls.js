import { createEvent, dispatchEvent } from "./events.js";
import { documentScripts } from "./scripts.js";
import { layoutConstant } from "../wasm/layout-table.js";
import { activationClock, emptyStepNumber, localNow, renderSurfaceOf } from "./local-time.js";
import { inputFiles, SDFileList, selectInputFiles } from "./file-list.js";

const SELECTION_FIELD_DIRECTION = layoutConstant("SELECTION_FIELD_DIRECTION");
const SELECTION_SET_NOT_APPLICABLE = layoutConstant("SELECTION_SET_NOT_APPLICABLE");
const RANGE_TEXT_INDEX_SIZE = layoutConstant("RANGE_TEXT_INDEX_SIZE");
const SELECTION_MODES = new Map(["select", "start", "end", "preserve"].map((name) =>
  [name, layoutConstant(`SELECTION_MODE_${name.toUpperCase()}`)]));
const NUMBER_STEP_CHANGED = layoutConstant("NUMBER_STEP_CHANGED");
const NUMBER_STEP_NOT_APPLICABLE = layoutConstant("NUMBER_STEP_NOT_APPLICABLE");
const NUMBER_STEP_ANY = layoutConstant("NUMBER_STEP_ANY");
const INPUT_SHOW_PICKER_IMMUTABLE = layoutConstant("INPUT_SHOW_PICKER_IMMUTABLE");
const INPUT_SHOW_PICKER_NO_ACTIVATION = layoutConstant("INPUT_SHOW_PICKER_NO_ACTIVATION");

function status(node, operation, ...args) {
  return node._domCore.status(`input_control_${operation}`, node._coreHandle, ...args);
}
function string(node, operation) {
  return node._domCore.string(`input_control_${operation}`, node._coreHandle);
}
// WebIDL unsigned long (no [EnforceRange] or [Clamp]): ToNumber, then
// modulo 2^32. Unary + is ToNumber; it rejects a BigInt as WebIDL does.
function unsignedLong(value) {
  const number = +value;
  return Number.isFinite(number) ? Math.trunc(number) >>> 0 : 0;
}
// HTML "set the selection range" ends: the core answers not applicable
// when the selection APIs do not apply, else whether the selection
// changed. A change queues one select event, as Chrome does. The setter
// can also have moved the document Selection to the control.
function selectionChanged(node, result) {
  documentSelectionChanged(node);
  if (result === SELECTION_SET_NOT_APPLICABLE) {
    throw new DOMException("The input element's type does not support selection.", "InvalidStateError");
  }
  if (!result) return;
  node._notifyMutation("selection");
  documentScripts(node.ownerDocument).queueTask(() => dispatchEvent(node, createEvent("select", { bubbles: true })));
}
// The core keeps a change of the document Selection that a control setter
// made (selection_change_take); the Selection reports it.
function documentSelectionChanged(node) {
  node.ownerDocument?.getSelection()?._takeChange();
}
export function controlSelectionQueued(node) {
  selectionChanged(node, true);
}
// The core set a text control's value as the user edits it, with its
// selection and direction none (input run state 6, the core invalidated a
// changed value's style).
export function controlValueEdited(node, valueChanged, selectionChanged) {
  if (valueChanged) node._notifyMutation("property");
  if (selectionChanged) node._notifyMutation("selection");
}
// The core set a text control's selection as setSelectionRange does (input
// run state 7): the select event follows when the core says it is due.
export function controlSelectionSet(node, selectDue) {
  if (selectDue) dispatchEvent(node, createEvent("select", { bubbles: true }));
  node._notifyMutation("selection");
}
// The result of a core number operation that sets the value as the value
// setter does: an InvalidStateError where it does not apply, else the
// setter's mutation steps for a changed value.
function numberValueSet(node, result, member) {
  if (result === NUMBER_STEP_NOT_APPLICABLE) {
    throw new DOMException(`Failed to execute '${member}' on 'HTMLInputElement': it does not apply to this input type.`, "InvalidStateError");
  }
  if (result === NUMBER_STEP_ANY) {
    throw new DOMException(`Failed to execute '${member}' on 'HTMLInputElement': the step attribute is 'any'.`, "InvalidStateError");
  }
  if (result === NUMBER_STEP_CHANGED) node._notifyMutation("property");
  documentSelectionChanged(node);
}
export const inputControlRuntime = {
  options(node) {
    return status(node, "is_select") ? node.querySelectorAll("option") : undefined;
  },
  selectedIndex(node) {
    return status(node, "selected_index");
  },
  setSelectedIndex(node, value) {
    if (!status(node, "is_select")) return;
    status(node, "selected_index_set", Number(value));
    node._deliverCoreTreeRecords();
    node._domCore.deliverSelectedContent();
  },
  value(node) {
    return string(node, "current_value");
  },
  setValue(node, value) {
    // input's and textarea's value are [LegacyNullToEmptyString] (HTML);
    // select's is a plain DOMString.
    const select = status(node, "is_select");
    const normalized = value === null && !select ? "" : String(value);
    status(node, "value_set", ...node._domCore.input(normalized));
    node._deliverCoreTreeRecords();
    if (select) node._domCore.deliverSelectedContent();
    else documentSelectionChanged(node);
  },
  defaultValue(node) {
    return status(node, "is_textarea") ? node.textContent : node.getAttribute("value") ?? "";
  },
  setDefaultValue(node, value) {
    if (status(node, "is_textarea")) node.textContent = String(value);
    else node.setAttribute("value", String(value));
  },
  disabled(node) { return Boolean(status(node, "disabled")); },
  setDisabled(node, value) { node.toggleAttribute("disabled", Boolean(value)); },
  checked(node) {
    return Boolean(status(node, "checked"));
  },
  // The core unchecks the other radio buttons of a checked radio button's
  // group (input-controls.watpart $inputControlCheckedSteps).
  setChecked(node, value) {
    status(node, "checked_set", Boolean(value));
    node._deliverCoreTreeRecords();
  },
  indeterminate(node) { return Boolean(status(node, "indeterminate")); },
  setIndeterminate(node, value) {
    status(node, "indeterminate_set", Boolean(value));
    node._deliverCoreTreeRecords();
  },
  // An option's selectedness depends on the other options of its select
  // (input-controls.watpart $inputControlSelected).
  selected(node) {
    return Boolean(status(node, "selected"));
  },
  setSelected(node, value) {
    status(node, "selected_set", value ? 1 : 0);
    node._deliverCoreTreeRecords();
    node._domCore.deliverSelectedContent();
  },
  form(node) { return node._domCore.wrapperFor(status(node, "form")); },
  tabIndex(node) { return status(node, "tab_index"); },
  setTabIndex(node, value) { node._domCore.status("element_set_tab_index", node._coreHandle, Number(value)); },
  type(node) { return string(node, "type"); },
  setType(node, value) { node.setAttribute("type", String(value)); },
  // valueAsNumber, valueAsDate, stepUp() and stepDown()
  // (core/dom/input-number.watpart, core/dom/input-date.watpart).
  valueAsNumber(node) { return status(node, "value_as_number"); },
  setValueAsNumber(node, value) {
    const number = +value;
    if (number === Infinity || number === -Infinity) {
      throw new TypeError(`Failed to set the 'valueAsNumber' property on 'HTMLInputElement': the value ${number} is not finite.`);
    }
    numberValueSet(node, status(node, "value_as_number_set", number), "valueAsNumber");
  },
  // valueAsDate gives a Date of the document's window, and takes a Date
  // of any realm (its [[DateValue]] slot, which Date.prototype.getTime
  // reads).
  valueAsDate(node) {
    const time = status(node, "value_as_date");
    if (Number.isNaN(time)) return null;
    const RealmDate = node.ownerDocument?.defaultView?.Date ?? Date;
    return new RealmDate(time);
  },
  setValueAsDate(node, value) {
    if (!status(node, "value_as_date_applies")) {
      throw new DOMException("Failed to set the 'valueAsDate' property on 'HTMLInputElement': This input element does not support Date values.", "InvalidStateError");
    }
    let time = NaN;
    if (value !== null) {
      try {
        time = Date.prototype.getTime.call(value);
      } catch {
        throw new TypeError("Failed to set the 'valueAsDate' property on 'HTMLInputElement': The provided value is not a Date.");
      }
    }
    numberValueSet(node, status(node, "value_as_date_set", time), "valueAsDate");
  },
  // files (src/dom/file-list.js): a file input's FileList, null for
  // another type. Setting takes a FileList; null, or another type, keeps
  // the files.
  files(node) { return inputFiles(node); },
  setFiles(node, value) {
    if (value === null) return;
    if (!(value instanceof SDFileList)) {
      throw new TypeError("Failed to set the 'files' property on 'HTMLInputElement': The provided value is not of type 'FileList'.");
    }
    if (node.type !== "file") return;
    selectInputFiles(node, value);
    // The label of the files changes with them.
    node._notifyMutation("property");
  },
  // An empty date or time input steps from today or now (local-time.js).
  stepUp(node, n = 1) { numberValueSet(node, status(node, "step", n | 0, 0, emptyStepNumber(node)), "stepUp"); },
  stepDown(node, n = 1) { numberValueSet(node, status(node, "step", n | 0, 1, emptyStepNumber(node)), "stepDown"); },
  // showPicker(): a date or time input opens its picker, a color input its
  // own (core/dom/date-picker.watpart), and a select its list, placed over
  // `geometry`, the live geometry of the current layout (node.js); the
  // picker shows today and now.
  showPicker(node, geometry = 0n) {
    const result = status(node, "show_picker", localNow(node.ownerDocument), activationClock(node), geometry);
    const name = node.localName === "select" ? "HTMLSelectElement" : "HTMLInputElement";
    if (result === INPUT_SHOW_PICKER_IMMUTABLE) {
      throw new DOMException(`Failed to execute 'showPicker' on '${name}': ${name}::showPicker() cannot be used on immutable controls.`, "InvalidStateError");
    }
    if (result === INPUT_SHOW_PICKER_NO_ACTIVATION) {
      throw new DOMException(`Failed to execute 'showPicker' on '${name}': ${name}::showPicker() requires a user gesture.`, "NotAllowedError");
    }
    // The picker, or the host's request for it, shows at the next frame.
    const surface = renderSurfaceOf(node);
    if (surface) {
      surface._dirty = true;
      surface._schedule();
    }
  },
  // selectionStart and selectionEnd: null when the selection APIs do not
  // apply to the control.
  selection(node, field) {
    return status(node, "selection_applies") ? status(node, "selection_get", field) : null;
  },
  // The setters take unsigned long? (null as 0).
  setSelection(node, field, value) {
    const offset = value === null || value === undefined ? 0 : unsignedLong(value);
    selectionChanged(node, status(node, "selection_field_set", field, offset, 0, 0));
  },
  direction(node) {
    if (!status(node, "selection_applies")) return null;
    return string(node, "direction");
  },
  setDirection(node, value) {
    const text = value === null ? "" : String(value);
    selectionChanged(node, status(node, "selection_field_set", SELECTION_FIELD_DIRECTION, 0, ...node._domCore.input(text)));
  },
  // setSelectionRange(unsigned long start, unsigned long end, optional
  // DOMString direction).
  setSelectionRange(node, start, end, direction = undefined) {
    const startOffset = unsignedLong(start);
    const endOffset = unsignedLong(end);
    const text = direction === undefined ? "" : String(direction);
    selectionChanged(node, status(node, "selection_range_set", startOffset, endOffset, ...node._domCore.input(text)));
  },
  // setRangeText(DOMString replacement) and setRangeText(DOMString
  // replacement, unsigned long start, unsigned long end, optional
  // SelectionMode selectMode = "preserve"): WebIDL overload resolution by
  // the argument count, then the conversions in argument order. The
  // binding passes the arguments after the replacement.
  setRangeText(node, replacement, rest) {
    if (rest.length === 1) throw new TypeError("setRangeText: 2 arguments match no overload.");
    const text = String(replacement);
    let start = 0;
    let end = 0;
    let mode = SELECTION_MODES.get("preserve");
    if (rest.length > 1) {
      start = unsignedLong(rest[0]);
      end = unsignedLong(rest[1]);
      if (rest[2] !== undefined) {
        const name = String(rest[2]);
        mode = SELECTION_MODES.get(name);
        if (mode === undefined) throw new TypeError(`setRangeText: "${name}" is not a SelectionMode.`);
      }
    }
    const result = status(node, "range_text_set", ...node._domCore.input(text), start, end, mode, rest.length > 1 ? 1 : 0);
    if (result === RANGE_TEXT_INDEX_SIZE) {
      throw new DOMException("setRangeText: the start is after the end.", "IndexSizeError");
    }
    if (result !== SELECTION_SET_NOT_APPLICABLE) node._notifyMutation("property");
    selectionChanged(node, result);
  },
};
