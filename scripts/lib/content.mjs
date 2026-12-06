/*
 * The texts of the site, read from the YAML files of content/ and checked against the shape the
 * page expects. README.md describes the same shape for the person who edits them.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { LineCounter, isMap, parseDocument } from "yaml";
import { blocks, boolean, checkTree, choice, dictionary, list, number, record, required, string, text, url, withCheck } from "./schema.mjs";

const r = required;

// The fields of a logbook passage that a count can total.
const COUNTABLE = ["miles", "days", "nightHours", "crew", "maxGust"];

const plural = record({ one: r(text), other: r(text) });

const logbookCount = {
  logbook: r(withCheck(string, (value, report) => COUNTABLE.includes(value) || report(`counts one of ${COUNTABLE.join(", ")}`))),
  where: dictionary(string),
  per: number,
  roundTo: number,
};
const isCount = (node) => isMap(node) && node.has("logbook");

// A figure's value, or a row's duration: a text, or a count of the logbook.
const figureValue = choice((node) => (isCount(node) ? record(logbookCount) : r(text)));
const duration = choice((node) => (isCount(node) ? record({ ...logbookCount, unit: r(plural) }) : text));

const link = record(
  { label: r(text), detail: text, href: url, links: list(record({ name: r(text), href: r(url) }), { min: 1 }) },
  { check: (value, report) => (value.href || value.links) || report('needs an "href", or "links" for a work on several platforms') }
);

// A hoist spells its word with the signal flags of the letters A to Z.
const hoist = withCheck(text, (value, report) => {
  const words = typeof value === "string" ? [value] : Object.values(value);
  if (words.some((word) => !/^[A-Z]+$/.test(word))) report("a hoist spells its word with the capital letters A to Z only");
});

const BLOCK_TYPES = {
  log: {
    title: r(text),
    placeOnOwnLine: boolean,
    rows: r(list(record({ when: text, title: r(text), org: text, href: url, orgInTitle: boolean, place: text, detail: text, points: list(text), duration }))),
  },
  list: { title: r(text), items: r(list(text)) },
  text: { title: r(text), text: r(text) },
  note: { title: r(text), text: r(text) },
  links: { title: r(text), items: r(list(link)) },
  references: { title: r(text), people: r(list(text)), note: r(text) },
  reviews: {
    title: r(text),
    intro: r(text),
    items: r(
      list(
        record(
          { originalLanguage: r(string), quote: r(text), source: r(text), href: url },
          {
            check: (value, report, context) =>
              context.sourceLanguages?.[value.originalLanguage] ||
              report(`is written in "${value.originalLanguage}", which ui.sourceLanguages in content/site.yml does not name`),
          }
        )
      )
    ),
  },
  logbook: {
    title: r(text),
    intro: r(text),
    passageCount: r(plural),
    dayCount: r(plural),
    crewCount: r(plural),
    yearTotal: r(text),
    map: r(
      record({
        label: r(text),
        colourBy: r(text),
        axes: r(record({ role: r(text), purpose: r(text) })),
        viewGroup: r(text),
        views: r(record({ all: r(text), greece: r(text) })),
        cruise: r(text),
        discMiles: r(text),
        passage: r(text),
        departure: r(text),
        arrival: r(text),
        routes: r(text),
        failed: r(text),
      })
    ),
    table: r(text),
    columns: r(
      record({ when: r(text), boat: r(text), role: r(text), route: r(text), miles: r(text), nightHours: r(text), maxGust: r(text), seaState: r(text) })
    ),
    roles: r(dictionary(text)),
    purposes: r(dictionary(text)),
    purposeGroups: r(dictionary(record({ label: r(text), purposes: r(list(string)) }))),
    rigs: r(dictionary(text)),
    seaStates: r(dictionary(text)),
  },
};

const block = blocks(BLOCK_TYPES);

const PROFILE = record({
  label: r(text),
  signal: r(hoist),
  headline: r(text),
  standfirst: text,
  seeking: text,
  figures: list(record({ value: r(figureValue), label: r(text) })),
  main: r(list(block, { min: 1 })),
  aside: list(block),
  wide: list(block),
});

const UI_TEXTS = [
  "languageGroup",
  "profilesNav",
  "saveAsPdf",
  "saveAsPdfShort",
  "saveAsPdfHint",
  "email",
  "phone",
  "location",
  "languages",
  "notProvided",
  "lookingFor",
  "colon",
  "translatedFrom",
  "hoistLabel",
  "detailsLabel",
  "documentTitle",
];

const SITE = record({
  description: r(string),
  profiles: r(list(string, { min: 1 })),
  languages: r(list(record({ code: r(string), label: r(string), name: r(string), flag: r(string) }), { min: 1 })),
  person: r(
    record({
      name: r(string),
      tagline: r(text),
      contact: r(record({ email: string, phone: string, location: text })),
      languages: r(list(record({ level: r(text), names: r(text) }))),
      approach: r(record({ title: r(text), text: r(text) })),
      offWatch: r(record({ title: r(text), text: r(text), links: list(link) })),
    })
  ),
  ui: r(record({ ...Object.fromEntries(UI_TEXTS.map((name) => [name, r(text)])), sourceLanguages: r(dictionary(text)) })),
});

/** Parses a YAML file of content/, reporting its syntax errors; null if it cannot be read. */
export function parseFile(file, problems) {
  if (!existsSync(file)) {
    problems.error(file, undefined, "is missing");
    return null;
  }
  const lineCounter = new LineCounter();
  const doc = parseDocument(readFileSync(file, "utf-8"), { lineCounter, prettyErrors: true });
  // The first syntax error only: the ones after it mostly follow from it.
  const [error] = doc.errors;
  if (error) {
    const message = error.message.split("\n")[0].replace(/ at line \d+, column \d+:?$/, "");
    problems.error(
      file,
      error.linePos?.[0]?.line,
      `${message}. Check the indentation (two spaces per level, never tabs), and put in double quotes a text that holds ": " or " #", or starts with *`
    );
    return null;
  }
  return { file, doc, lineCounter };
}

/**
 * Reads content/site.yml and the profile files it lists, and returns { site, profiles } in the
 * shape js/content.js gives the page, or null where a file cannot be read at all.
 */
export function readContent(directory, problems) {
  const siteFile = parseFile(path.join(directory, "site.yml"), problems);
  if (!siteFile) return null;

  // The language codes come first: every text of every file is checked against them.
  const languages = (siteFile.doc.toJS()?.languages || []).map((language) => language?.code).filter(Boolean);
  if (languages.length === 0) {
    problems.error(siteFile.file, undefined, "languages: needs at least one language, each with a code");
    return null;
  }
  const context = { languages };
  const site = checkTree(SITE, siteFile.doc.contents, { ...siteFile, problems, context });
  if (!site) return null;
  context.sourceLanguages = site.ui?.sourceLanguages;

  const profiles = [];
  for (const id of site.profiles || []) {
    const file = parseFile(path.join(directory, `${id}.yml`), problems);
    if (!file) continue;
    const profile = checkTree(PROFILE, file.doc.contents, { ...file, problems, context });
    if (profile) profiles.push({ id, ...profile });
  }
  return { site, profiles };
}
