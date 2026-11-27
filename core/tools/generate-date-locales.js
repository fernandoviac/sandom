import { updateGeneratedFile } from "./generate-dom-interfaces.js";

// The date and time conventions of each language that the input fields of
// a date or time input follow (core/dom/input-date-fields.watpart). The
// committed input, core/data/cldr/date-locales.json, keeps builds
// deterministic and offline; `deno run --allow-read --allow-write
// core/tools/generate-date-locales.js --refresh` rewrites it from the ICU
// data of the running Intl.
//
// Facts, packed in 25 bits: bits 0-1 the order of the date's parts (0
// month-day-year, 1 day-month-year, 2 year-month-day); bit 2 a 12-hour
// clock; bits 3-5 the first day of the week (0 Monday to 6 Sunday); bit 6
// whether the locale numbers its weeks (ISO weeks: Monday first and four
// days in the first week); bits 8-23 the code point of the separator
// between the date's parts; bit 24 a space after it.
//
// Encoding: nine-byte entries {3 bytes language, zero-padded; 2 bytes
// region, zero for the language's own facts; 4 bytes facts, little
// endian}. A language-region entry exists only where its facts differ
// from the language's.

const DATA_URL = new URL("../data/cldr/date-locales.json", import.meta.url);
const WATPART_URL = new URL("../dom/date-locales.generated.watpart", import.meta.url);

// Three-letter languages with their own date data in ICU; every
// two-letter language is probed.
const THREE_LETTER_LANGUAGES = [
  "ast", "brx", "ceb", "chr", "ckb", "doi", "dsb", "fil", "fur", "gsw", "haw", "hsb", "jgo", "kea", "kgp", "kok",
  "ksh", "lij", "mai", "mni", "nds", "nnh", "nso", "pcm", "sah", "sat", "smn", "yrl", "yue",
];

function letters(from, to) {
  const result = [];
  for (let code = from.charCodeAt(0); code <= to.charCodeAt(0); code++) result.push(String.fromCharCode(code));
  return result;
}

// Intl's week info no longer reports the days of the first week. The
// regions whose first week holds four days (CLDR supplemental weekData,
// minDays 4), the ISO 8601 rule.
const FOUR_DAY_FIRST_WEEK_REGIONS = new Set([
  "AD", "AN", "AT", "AX", "BE", "BG", "CH", "CZ", "DE", "DK", "EE", "ES", "FI", "FJ", "FO", "FR", "GB", "GF", "GG",
  "GI", "GP", "GR", "HU", "IE", "IM", "IS", "IT", "JE", "LI", "LT", "LU", "MC", "MQ", "NL", "NO", "PL", "PT", "RE",
  "RU", "SE", "SJ", "SK", "SM", "VA",
]);

function factsOf(locale) {
  const parts = new Intl.DateTimeFormat(locale, { year: "numeric", month: "2-digit", day: "2-digit", timeZone: "UTC" })
    .formatToParts(new Date(Date.UTC(2026, 10, 14)));
  const fields = parts.filter((part) => part.type === "year" || part.type === "month" || part.type === "day")
    .map((part) => part.type[0]).join("");
  const order = fields === "mdy" ? 0 : fields[0] === "y" ? 2 : 1;
  const literal = parts.find((part) => part.type === "literal")?.value ?? "/";
  // Bidirectional marks around the separator are not the separator.
  const separator = literal.replace(/[\u200e\u200f\u061c]/g, "").trim()[0] ?? "/";
  if (separator.codePointAt(0) > 0xffff) throw new Error(`${locale}: the date separator ${separator} is outside the BMP`);
  const hourCycle = new Intl.DateTimeFormat(locale, { hour: "numeric" }).resolvedOptions().hourCycle;
  // A language's weeks are those of its likely region.
  const maximized = new Intl.Locale(locale).maximize();
  const week = maximized.getWeekInfo();
  const firstDay = (week.firstDay + 6) % 7;
  const numbered = week.firstDay === 1 && FOUR_DAY_FIRST_WEEK_REGIONS.has(maximized.region);
  return order | (hourCycle === "h11" || hourCycle === "h12" ? 4 : 0) | (firstDay << 3) | (numbered ? 64 : 0) |
    (separator.codePointAt(0) << 8) | (literal.endsWith(" ") ? 0x1000000 : 0);
}

function resolves(tag) {
  return new Intl.DateTimeFormat(tag).resolvedOptions().locale === tag;
}

export function collectDateLocales() {
  const languages = [];
  for (const first of letters("a", "z")) {
    for (const second of letters("a", "z")) languages.push(first + second);
  }
  languages.push(...THREE_LETTER_LANGUAGES);
  const regions = [];
  for (const first of letters("A", "Z")) {
    for (const second of letters("A", "Z")) regions.push(first + second);
  }
  const entries = [];
  for (const language of languages) {
    if (!resolves(language)) continue;
    const facts = factsOf(language);
    entries.push([language, facts]);
    for (const region of regions) {
      const tag = `${language}-${region}`;
      if (!resolves(tag)) continue;
      const regional = factsOf(tag);
      if (regional !== facts) entries.push([tag, regional]);
    }
  }
  if (!entries.some(([tag]) => tag === "en")) throw new Error("Intl reports no date data for en");
  return { source: `Intl, ICU ${Deno.version.v8}`, entries };
}

export function generateDateLocales(json) {
  const { entries } = JSON.parse(json);
  const bytes = new Uint8Array(entries.length * 9);
  const view = new DataView(bytes.buffer);
  entries.forEach(([tag, facts], index) => {
    const [language, region = ""] = tag.split("-");
    if (!/^[a-z]{2,3}$/.test(language) || !/^([A-Z]{2})?$/.test(region)) throw new Error(`Unexpected language tag ${tag}`);
    const at = index * 9;
    for (let i = 0; i < language.length; i++) bytes[at + i] = language.charCodeAt(i);
    for (let i = 0; i < region.length; i++) bytes[at + 3 + i] = region.charCodeAt(i);
    view.setUint32(at + 5, facts, true);
  });
  const rows = [];
  for (let at = 0; at < bytes.length; at += 64) {
    rows.push(`    "${Array.from(bytes.subarray(at, at + 64), (byte) => `\\${byte.toString(16).padStart(2, "0")}`).join("")}"`);
  }
  return `  ;; Generated by core/tools/generate-date-locales.js from core/data/cldr/date-locales.json.
  ;; ${entries.length} entries of {3 bytes language, 2 bytes region, 4 bytes
  ;; facts}; ${bytes.length} bytes; passive, loaded on first use.
  (global $dateLocaleBase (mut i32) (i32.const 0))
  (global $DATE_LOCALE_COUNT i32 (i32.const ${entries.length}))
  (data $dateLocaleData
${rows.join("\n")})
  (func $dateLocaleEnsure
    (if (i32.eqz (global.get $dateLocaleBase))
      (then
        (global.set $dateLocaleBase (call $allocate (i32.const ${bytes.length})))
        (memory.init $dateLocaleData (global.get $dateLocaleBase) (i32.const 0) (i32.const ${bytes.length}))
        (data.drop $dateLocaleData))))
`;
}

export async function writeDateLocales(check = false) {
  await updateGeneratedFile(WATPART_URL, generateDateLocales(await Deno.readTextFile(DATA_URL)), check);
}

if (import.meta.main) {
  if (Deno.args.includes("--refresh")) {
    const collected = collectDateLocales();
    await Deno.mkdir(new URL(".", DATA_URL), { recursive: true });
    await Deno.writeTextFile(DATA_URL, `{\n  "source": ${JSON.stringify(collected.source)},\n  "entries": [\n${collected.entries.map((entry) => `    ${JSON.stringify(entry)}`).join(",\n")}\n  ]\n}\n`);
  }
  await writeDateLocales();
}
