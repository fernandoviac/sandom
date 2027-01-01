// The time zone of a document's realm: the local time of `Date`, and the zone
// that `Intl.DateTimeFormat`, the locale methods of `Date` and `Temporal.Now`
// take when the page gives none, are the ones of the document's `timeZone`
// (createSandomDOM), not of the host process (ECMA-262, section 21.4.1, "Time
// Values and Time Range": SystemTimeZoneIdentifier).
//
//   const useTimeZone = installRealmTimeZone(target, () => locale);
//   useTimeZone(timeZone);
//
// The zone can change while the page runs. It changes the realm's own intrinsics, and only on a document's realm
// (`target` is not the host's global object). It and the clock of the page
// (page-clock.js) wrap the constructor `Date` in each order. `locale` is the
// language of the zone's name in `Date.prototype.toString()`.

const DAY = 86_400_000;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const LOCAL_GETTERS = ["Date", "Day", "FullYear", "Hours", "Milliseconds", "Minutes", "Month", "Seconds"];
const LOCAL_SETTERS = ["Date", "FullYear", "Hours", "Milliseconds", "Minutes", "Month", "Seconds"];

// The offset of the zone from UTC, in milliseconds, at the time value `time`.
function zoneOffsets(timeZone) {
  const formatter = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "longOffset" });
  // The methods of one Date ask for the same time one after the other.
  let lastTime = NaN;
  let lastOffset = 0;
  return (time) => {
    if (time === lastTime) return lastOffset;
    // "GMT", "GMT+05:30" or, for a time before the standard zones, "GMT-00:01:15".
    const { value } = formatter.formatToParts(time).find(({ type }) => type === "timeZoneName");
    const [, sign, hours = "0", minutes = "0", seconds = "0"] = /^GMT(?:([+-])(\d+):(\d+)(?::(\d+))?)?$/.exec(value);
    lastTime = time;
    lastOffset = (sign === "-" ? -1000 : 1000) * (Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds));
    return lastOffset;
  };
}

// ToPrimitive with the hint default, for a value that is no Date.
function toPrimitive(value) {
  if ((typeof value !== "object" || value === null) && typeof value !== "function") return value;
  const isPrimitive = (result) => (typeof result !== "object" || result === null) && typeof result !== "function";
  const convert = value[Symbol.toPrimitive];
  if (convert !== undefined && convert !== null) {
    const result = Reflect.apply(convert, value, ["default"]);
    if (isPrimitive(result)) return result;
  } else {
    for (const name of ["valueOf", "toString"]) {
      const method = value[name];
      if (typeof method !== "function") continue;
      const result = Reflect.apply(method, value, []);
      if (isPrimitive(result)) return result;
    }
  }
  throw new TypeError("Cannot convert object to primitive value");
}

export function installRealmTimeZone(target, locale) {
  if (target === globalThis) return () => {};
  let timeZone;
  let offsetAt;
  const RealmDate = target.Date;
  const prototype = RealmDate.prototype;
  const originals = Object.fromEntries(Reflect.ownKeys(prototype).filter((name) => typeof name === "string").map((name) => [name, prototype[name]]));
  const timeOf = (date) => Reflect.apply(originals.getTime, date, []);
  const define = (object, name, value) => Object.defineProperty(object, name, { value, writable: true, enumerable: false, configurable: true });

  // The local time of `date`, as a Date whose UTC fields have it.
  const localOf = (date) => {
    const time = timeOf(date);
    return new RealmDate(Number.isNaN(time) ? NaN : time + offsetAt(time));
  };
  // UTC(t) of ECMA-262: a local time that a transition skips takes the
  // offset from before it, and one that comes twice is the first of the two.
  const timeOfLocal = (local) => {
    if (!Number.isFinite(local)) return NaN;
    const clamped = (time) => Math.min(Math.max(time, -8.64e15), 8.64e15);
    const before = offsetAt(clamped(local - DAY));
    const after = offsetAt(clamped(local + DAY));
    for (const offset of [before, after]) {
      if (offsetAt(clamped(local - offset)) === offset) return local - offset;
    }
    return local - before;
  };

  for (const field of LOCAL_GETTERS) {
    const read = originals[`getUTC${field}`];
    const name = `get${field}`;
    define(prototype, name, { [name]() { return Reflect.apply(read, localOf(this), []); } }[name]);
  }
  for (const field of LOCAL_SETTERS) {
    const write = originals[`setUTC${field}`];
    const name = `set${field}`;
    const setter = { [name](...values) {
      const local = localOf(this);
      Reflect.apply(write, local, values);
      return Reflect.apply(originals.setTime, this, [timeOfLocal(timeOf(local))]);
    } }[name];
    Object.defineProperty(setter, "length", { value: originals[name].length, configurable: true });
    define(prototype, name, setter);
  }
  define(prototype, "getYear", { getYear() { return this.getFullYear() - 1900; } }.getYear);
  define(prototype, "setYear", { setYear(year) {
    const local = localOf(this);
    const number = Number(year);
    const whole = Math.trunc(number);
    Reflect.apply(originals.setUTCFullYear, local, [whole >= 0 && whole <= 99 ? 1900 + whole : number]);
    return Reflect.apply(originals.setTime, this, [timeOfLocal(timeOf(local))]);
  } }.setYear);
  define(prototype, "getTimezoneOffset", { getTimezoneOffset() {
    const time = timeOf(this);
    return Number.isNaN(time) ? NaN : -offsetAt(time) / 60_000 + 0;
  } }.getTimezoneOffset);

  const readName = (time) => new Intl.DateTimeFormat(locale(), { timeZone, timeZoneName: "long" }).formatToParts(time).find(({ type }) => type === "timeZoneName").value;
  // Intl has only the offset for a time before the zone had its name: the
  // text then gives the name of the standard time.
  const nameAt = (time) => {
    const name = readName(time);
    if (!/^(?:GMT|UTC)[+-]?\d/.test(name.replace("−", "-"))) return name;
    const [winter, summer] = [Date.UTC(2024, 0, 1), Date.UTC(2024, 6, 1)];
    return readName(offsetAt(winter) <= offsetAt(summer) ? winter : summer);
  };
  const digits = (value, length = 2) => String(value).padStart(length, "0");
  const dateText = (local) => {
    const year = local.getUTCFullYear();
    return `${WEEKDAYS[local.getUTCDay()]} ${MONTHS[local.getUTCMonth()]} ${digits(local.getUTCDate())} ${year < 0 ? "-" : ""}${digits(Math.abs(year), 4)}`;
  };
  const timeText = (local, time) => {
    const minutes = Math.trunc(Math.abs(offsetAt(time)) / 60_000);
    return `${digits(local.getUTCHours())}:${digits(local.getUTCMinutes())}:${digits(local.getUTCSeconds())} ` +
      `GMT${offsetAt(time) < 0 ? "-" : "+"}${digits(Math.trunc(minutes / 60))}${digits(minutes % 60)} (${nameAt(time)})`;
  };
  const textOf = (date, write) => {
    const time = timeOf(date);
    return Number.isNaN(time) ? "Invalid Date" : write(localOf(date), time);
  };
  define(prototype, "toString", { toString() { return textOf(this, (local, time) => `${dateText(local)} ${timeText(local, time)}`); } }.toString);
  define(prototype, "toDateString", { toDateString() { return textOf(this, dateText); } }.toDateString);
  define(prototype, "toTimeString", { toTimeString() { return textOf(this, timeText); } }.toTimeString);

  // The options of the page, with the zone where they give none.
  const withZone = (options) => {
    if (options === undefined) return { timeZone };
    if (options === null) return options;
    return options.timeZone === undefined ? Object.create(Object(options), { timeZone: { value: timeZone } }) : options;
  };
  for (const name of ["toLocaleString", "toLocaleDateString", "toLocaleTimeString"]) {
    const original = originals[name];
    define(prototype, name, { [name](locales, options) { return Reflect.apply(original, this, [locales, withZone(options)]); } }[name]);
    Object.defineProperty(prototype[name], "length", { value: 0, configurable: true });
  }
  const { DateTimeFormat } = target.Intl;
  const ZonedFormat = new Proxy(DateTimeFormat, {
    construct: (service, [locales, options], newTarget) =>
      Reflect.construct(service, [locales, withZone(options)], newTarget === ZonedFormat ? service : newTarget),
    apply: (service, thisArgument, [locales, options]) => Reflect.apply(service, thisArgument, [locales, withZone(options)]),
  });
  define(target.Intl, "DateTimeFormat", ZonedFormat);

  // The time value of a text. The realm reads a text without a zone in the
  // zone of the host, so such a text gets the zone UTC first.
  const parseText = (text) => {
    const time = RealmDate.parse(text);
    const isDateOnly = /^(?:[+-]\d{2})?\d{4}(?:-\d{2}(?:-\d{2})?)?$/.test(text);
    if (Number.isNaN(time) || isDateOnly) return time;
    const plain = text.replace(/\([^)]*\)/g, " ").trim();
    const hasZone = /\d\s*Z$|\b(?:UTC?|GMT|[ECMP][SD]T)\b/i.test(plain) || /\d:\d{2}.*[+-]\s*\d/.test(plain);
    if (hasZone) return time;
    const isISO = /^(?:[+-]\d{2})?\d{4}-\d{2}-\d{2}T/i.test(plain);
    const local = RealmDate.parse(isISO ? `${plain}Z` : `${plain} UTC`);
    if (!Number.isNaN(local)) return timeOfLocal(local);
    const host = new RealmDate(time);
    const read = (field) => Reflect.apply(originals[`get${field}`], host, []);
    const fields = new RealmDate(0);
    fields.setUTCFullYear(read("FullYear"), read("Month"), read("Date"));
    fields.setUTCHours(read("Hours"), read("Minutes"), read("Seconds"), read("Milliseconds"));
    return timeOfLocal(timeOf(fields));
  };
  const isDate = (value) => {
    try {
      timeOf(value);
      return true;
    } catch {
      return false;
    }
  };
  const parse = { parse(text) { return parseText(String(text)); } }.parse;
  const ZonedDate = new Proxy(RealmDate, {
    apply: () => new RealmDate().toString(),
    construct(_target, values, newTarget) {
      let taken = values;
      if (values.length === 1 && !isDate(values[0])) {
        const value = toPrimitive(values[0]);
        taken = [typeof value === "string" ? parseText(value) : value];
      } else if (values.length > 1) {
        taken = [timeOfLocal(RealmDate.UTC(...values))];
      }
      return Reflect.construct(RealmDate, taken, newTarget === ZonedDate ? RealmDate : newTarget);
    },
    get: (_target, key) => key === "parse" ? parse : Reflect.get(RealmDate, key),
  });
  define(target, "Date", ZonedDate);
  define(prototype, "constructor", ZonedDate);

  const now = target.Temporal?.Now;
  if (now !== undefined) {
    define(now, "timeZoneId", { timeZoneId() { return timeZone; } }.timeZoneId);
    for (const name of ["zonedDateTimeISO", "plainDateTimeISO", "plainDateISO", "plainTimeISO"]) {
      const original = now[name];
      define(now, name, { [name](zone = timeZone) { return Reflect.apply(original, now, [zone]); } }[name]);
    }
  }
  return (name) => {
    timeZone = name;
    offsetAt = zoneOffsets(name);
  };
}
