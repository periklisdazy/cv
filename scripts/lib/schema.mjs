/*
 * A small schema language for the YAML files of content/, and the walk that checks a file against
 * it. The walk reads the YAML syntax tree rather than the parsed values, so that every problem
 * carries the line it is on, and returns the parsed value the site uses.
 *
 * Kinds:
 *   text       a text: the same in every language (a plain value), or one per language (a map of
 *              every language code to its text); French texts get their no-break spaces here
 *   url        a link: https://, mailto: or tel:, the same in every language or one per language
 *   string     a value that is never translated, such as a code; numbers are read as text
 *   number, boolean
 *   list(item)            a YAML list
 *   record(fields)        a map with known fields; required(kind) marks a field that must be there
 *   dictionary(value)     a map of free keys, each holding a value of one kind
 *   choice(pick)          one of several kinds, chosen by pick(node)
 *   blocks(types)         a map whose `type` field names one of several records
 * A kind may carry check(value, report, context), run once its value is read, for what the shape
 * alone does not say.
 */
import { isMap, isScalar, isSeq } from "yaml";

export const text = { kind: "text" };
export const url = { kind: "url" };
export const string = { kind: "string" };
export const number = { kind: "number" };
export const boolean = { kind: "boolean" };
export const list = (item, options = {}) => ({ kind: "list", item, ...options });
export const record = (fields, options = {}) => ({ kind: "record", fields, ...options });
export const dictionary = (value, options = {}) => ({ kind: "dictionary", value, ...options });
export const choice = (pick) => ({ kind: "choice", pick });
export const blocks = (types) => ({ kind: "blocks", types });
export const required = (kind) => ({ ...kind, required: true });
export const withCheck = (kind, check) => ({ ...kind, check });

const URL_PATTERN = /^(https:\/\/\S+|mailto:\S+|tel:\S+)$/;

/** French puts a no-break space before : ; ! ? and » and after «, so that none starts a line. */
function frenchSpacing(value) {
  return value.replace(/[  ]+([:;!?»])/g, " $1").replace(/«[  ]+/g, "« ");
}

const describe = (path) => path.reduce((out, part) => (typeof part === "number" ? `${out}[${part + 1}]` : out ? `${out}.${part}` : part), "");

/**
 * Checks the syntax tree `node` of `file` against `kind`, reporting each problem to `problems`
 * with its line, and returns the value. `context` holds what checks need beyond the file, starting
 * with `languages`, the language codes of the site.
 */
export function checkTree(kind, node, { file, lineCounter, problems, context }) {
  const lineOf = (at) => (at && at.range ? lineCounter.linePos(at.range[0]).line : undefined);
  const fail = (at, path, message) => problems.error(file, lineOf(at), path.length ? `${describe(path)}: ${message}` : message);
  const languages = context.languages;

  function scalarText(at, path, { link }) {
    if (!isScalar(at) || at.value === null || at.value === "") {
      fail(at, path, isMap(at) || isSeq(at) ? "should be a single text here" : "is empty");
      return undefined;
    }
    if (typeof at.value === "boolean") {
      fail(at, path, `reads as ${at.value}, not as a text: put it in quotes`);
      return undefined;
    }
    // Kept as written: a quoted text may hold the spaces it is set between, such as ": ".
    const value = String(at.value);
    if (!value.trim()) {
      fail(at, path, "is empty");
      return undefined;
    }
    if (link && !URL_PATTERN.test(value)) fail(at, path, `"${value}" is not a link: it should start with https://, mailto: or tel:`);
    return value;
  }

  function translatable(at, path, { link }) {
    if (!isMap(at)) return scalarText(at, path, { link });
    const value = {};
    for (const pair of at.items) {
      const code = isScalar(pair.key) ? String(pair.key.value) : "";
      if (!languages.includes(code)) {
        fail(pair.key, path, `"${code}" is not a language of the site (${languages.join(", ")})`);
        continue;
      }
      const item = scalarText(pair.value ?? pair.key, [...path, code], { link });
      if (item !== undefined) value[code] = !link && code === "fr" ? frenchSpacing(item) : item;
    }
    const missing = languages.filter((code) => !(code in value) && !at.items.some((pair) => isScalar(pair.key) && pair.key.value === code));
    if (missing.length) fail(at, path, `no ${missing.join(", ")} text: write it in every language, or once for all`);
    return value;
  }

  function walk(kind, at, path) {
    let value;
    switch (kind.kind) {
      case "text":
        value = translatable(at, path, { link: false });
        break;
      case "url":
        value = translatable(at, path, { link: true });
        break;
      case "string":
        value = scalarText(at, path, { link: false });
        break;
      case "number":
        if (!isScalar(at) || typeof at.value !== "number") fail(at, path, "should be a number");
        else value = at.value;
        break;
      case "boolean":
        if (!isScalar(at) || typeof at.value !== "boolean") fail(at, path, "should be true or false");
        else value = at.value;
        break;
      case "list":
        if (!isSeq(at)) {
          fail(at, path, "should be a list, one item per line starting with -");
          break;
        }
        value = at.items.map((item, index) => walk(kind.item, item, [...path, index]));
        if (kind.min && value.length < kind.min) fail(at, path, `needs at least ${kind.min} item${kind.min > 1 ? "s" : ""}`);
        break;
      case "record":
        value = walkRecord(kind.fields, at, path);
        break;
      case "dictionary":
        if (!isMap(at)) {
          fail(at, path, "should be a list of names, each followed by a colon");
          break;
        }
        value = {};
        for (const pair of at.items) value[String(pair.key?.value)] = walk(kind.value, pair.value, [...path, String(pair.key?.value)]);
        break;
      case "choice":
        value = walk(kind.pick(at), at, path);
        break;
      case "blocks": {
        const typeNode = isMap(at) ? at.get("type", true) : undefined;
        const type = typeNode?.value;
        if (!type) {
          fail(at, path, `needs a type: ${Object.keys(kind.types).join(", ")}`);
          break;
        }
        if (!kind.types[type]) {
          fail(typeNode, path, `unknown block type "${type}"; the types are ${Object.keys(kind.types).join(", ")}`);
          break;
        }
        value = walkRecord({ type: required(string), ...kind.types[type] }, at, path);
        break;
      }
      default:
        throw new Error(`unknown kind ${kind.kind}`);
    }
    if (value !== undefined && kind.check) kind.check(value, (message) => fail(at, path, message), context);
    return value;
  }

  function walkRecord(fields, at, path) {
    if (!isMap(at)) {
      fail(at, path, "should be a list of fields, each a name followed by a colon");
      return undefined;
    }
    const value = {};
    for (const pair of at.items) {
      const name = isScalar(pair.key) ? String(pair.key.value) : "";
      if (!fields[name]) {
        fail(pair.key, path, `unknown field "${name}"; the fields here are ${Object.keys(fields).join(", ")}`);
        continue;
      }
      if (pair.value === null || (isScalar(pair.value) && pair.value.value === null)) {
        if (fields[name].required || fields[name].kind !== "string") fail(pair.key, [...path, name], "is empty");
        else value[name] = null;
        continue;
      }
      const item = walk(fields[name], pair.value, [...path, name]);
      if (item !== undefined) value[name] = item;
    }
    for (const [name, kind] of Object.entries(fields)) {
      if (kind.required && !at.items.some((pair) => isScalar(pair.key) && pair.key.value === name)) fail(at, path, `needs a "${name}" field`);
    }
    return value;
  }

  return walk(kind, node, []);
}
