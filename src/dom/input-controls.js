import { createEvent, dispatchEvent } from "./events.js";
import { documentScripts } from "./scripts.js";
import { layoutConstant } from "../wasm/layout-table.js";
import { activationClock, localNow, renderSurfaceOf } from "./local-time.js";
import { inputFiles, SDFileList, selectInputFiles } from "./file-list.js";
import { withCustomElementReactions } from "./custom-elements.js";

const SELECTION_FIELD_DIRECTION = layoutConstant("SELECTION_FIELD_DIRECTION");
const SELECTION_FIELD_START = layoutConstant("SELECTION_FIELD_START");
const SELECTION_FIELD_END = layoutConstant("SELECTION_FIELD_END");
const NUMBER_STEP_CHANGED = layoutConstant("NUMBER_STEP_CHANGED");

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
// HTML "set the selection range" ends: the core throws when the selection
// APIs do not apply, else answers whether the selection changed. A change
// queues one select event in the core (select_event_take), which fires on
// the document's task queue, as Chrome does. The setter can also have
// moved the document Selection to the control.
function selectionChanged(node, changed) {
  documentSelectionChanged(node);
  if (!changed) return;
  node._notifyMutation("selection");
  scheduleSelectionChange(node);
  queueSelectEvents(node._domCore);
}
// The controls whose "has scheduled selectionchange event" is true.
const scheduledSelectionChanges = new WeakSet();
// Selection API, "schedule a selectionchange event" on a text control: one
// event for the changes before the task, which bubbles.
function scheduleSelectionChange(node) {
  if (scheduledSelectionChanges.has(node)) return;
  scheduledSelectionChanges.add(node);
  documentScripts(node.ownerDocument).queueTask(() => {
    scheduledSelectionChanges.delete(node);
    dispatchEvent(node, createEvent("selectionchange", { bubbles: true }));
  });
}
// Fires each select event that the core's selection setters queued, on its
// control's document's task queue.
export function queueSelectEvents(core) {
  const count = core.status("select_event_take");
  if (count === 0) return;
  const view = core.output("select_event_take");
  for (let index = 0; index < count; index++) {
    const control = core.wrapperFor(view.getBigUint64(index * 8, true));
    documentScripts(control.ownerDocument).queueTask(() => dispatchEvent(control, createEvent("select", { bubbles: true })));
  }
}
// The core keeps a change of the document Selection that a control setter
// made (selection_change_take); the Selection reports it.
function documentSelectionChanged(node) {
  node.ownerDocument?.getSelection()?._takeChange();
}
export function controlSelectionQueued(node) {
  documentSelectionChanged(node);
  node._notifyMutation("selection");
  scheduleSelectionChange(node);
  documentScripts(node.ownerDocument).queueTask(() => dispatchEvent(node, createEvent("select", { bubbles: true })));
}
// The core set a text control's value as the user edits it, with its
// selection and direction none (input run state 6, the core invalidated a
// changed value's style).
export function controlValueEdited(node, valueChanged, selectionChanged) {
  if (valueChanged) node._notifyMutation("property");
  if (!selectionChanged) return;
  node._notifyMutation("selection");
  scheduleSelectionChange(node);
}
// The core set a text control's selection as setSelectionRange does (input
// run state 7): the select and the selectionchange events follow when the
// core says that they are due.
export function controlSelectionSet(node, selectDue, changed) {
  if (selectDue) dispatchEvent(node, createEvent("select", { bubbles: true }));
  node._notifyMutation("selection");
  if (changed) scheduleSelectionChange(node);
}
function stepBy(node, n, down) {
  const changed = status(node, "step", Number(n), n === null || n === undefined ? 0 : 1, down, localNow(node.ownerDocument));
  if (changed) node._notifyMutation("property");
  documentSelectionChanged(node);
}
// The end of a core number operation that sets the value as the value
// setter does: the setter's mutation steps for a changed value.
function numberValueSet(node, result) {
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
    const offsets = () => `${status(node, "selection_offset", SELECTION_FIELD_START)},${status(node, "selection_offset", SELECTION_FIELD_END)}`;
    const previous = select ? null : offsets();
    status(node, "value_set", ...node._domCore.input(normalized));
    node._deliverCoreTreeRecords();
    if (select) {
      node._domCore.deliverSelectedContent();
      return;
    }
    documentSelectionChanged(node);
    // A new value moves the text entry cursor to its end.
    if (offsets() !== previous) scheduleSelectionChange(node);
  },
  // defaultValue: a textarea's text content, else the value attribute
  // (input_control_default_value); the setter changes the tree, so its
  // records reach the facade.
  defaultValue(node) {
    return string(node, "default_value");
  },
  setDefaultValue(node, value) {
    withCustomElementReactions(() => {
      status(node, "default_value_set", ...node._domCore.input(String(value)));
      node._deliverCoreTreeRecords();
    }, node._domCore);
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
  // The core throws for an infinite value and for an input that
  // valueAsNumber does not apply to (input_control_value_as_number_set).
  setValueAsNumber(node, value) {
    numberValueSet(node, status(node, "value_as_number_set", +value));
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
  // The core checks that the value is a Date, then that valueAsDate
  // applies, as Chrome does: the value's kind 0 null, 1 a Date (of any
  // realm: its [[DateValue]] slot, which Date.prototype.getTime reads), 2
  // another value (input_control_value_as_date_set).
  setValueAsDate(node, value) {
    let time = NaN;
    let kind = value === null || value === undefined ? 0 : 1;
    if (kind === 1) {
      try {
        time = Date.prototype.getTime.call(value);
      } catch {
        kind = 2;
      }
    }
    numberValueSet(node, status(node, "value_as_date_set", time, kind));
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
  // stepUp(n) and stepDown(n): the core takes Number(n) and whether n is a
  // value (an omitted n steps by 1), steps an empty date or time input
  // from the document's local date and time, and throws its
  // InvalidStateError (input_control_step).
  stepUp(node, n) { stepBy(node, n, 0); },
  stepDown(node, n) { stepBy(node, n, 1); },
  // showPicker(): a date or time input opens its picker, a color input its
  // own (core/dom/date-picker.watpart), and a select its list, placed over
  // `geometry`, the live geometry of the current layout (node.js); the
  // picker shows today and now.
  showPicker(node, geometry = 0n) {
    status(node, "show_picker", localNow(node.ownerDocument), activationClock(node), geometry);
    // The picker, or the host's request for it, shows at the next frame.
    const surface = renderSurfaceOf(node);
    if (surface) {
      surface._dirty = true;
      surface._schedule();
    }
  },
  // selectionStart and selectionEnd: null when the selection APIs do not
  // apply to the control (input_control_selection_offset answers NaN).
  selection(node, field) {
    const offset = status(node, "selection_offset", field);
    return Number.isNaN(offset) ? null : offset;
  },
  // The setters take unsigned long? (null as 0).
  setSelection(node, field, value) {
    const offset = value === null || value === undefined ? 0 : unsignedLong(value);
    selectionChanged(node, status(node, "selection_field_set", field, offset, 0, 0));
  },
  direction(node) {
    if (!status(node, "selection_direction")) return null;
    return node._domCore.outputString("input_control_selection_direction");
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
  // SelectionMode selectMode = "preserve"): the core resolves the overload
  // by the passed arguments and checks the mode
  // (input_control_range_text_set). The binding passes the arguments after
  // the replacement.
  setRangeText(node, replacement, rest) {
    const core = node._domCore;
    const text = String(replacement);
    const start = unsignedLong(rest[0]);
    const end = unsignedLong(rest[1]);
    const mode = rest[2] === undefined ? null : String(rest[2]);
    const changed = status(node, "range_text_set", ...core.input(text), start, end, rest.length > 0 ? 1 : 0,
      rest.length > 1 ? 1 : 0, ...(mode === null ? [0, 0] : core.input(mode)));
    node._notifyMutation("property");
    selectionChanged(node, changed);
  },
};
