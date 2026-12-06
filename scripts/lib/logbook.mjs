/*
 * The sailing logbook: content/logbook.yml, one block per passage, placed on the map by
 * content/logbook-places.yml. Every passage between two ports is routed by sea on the land of
 * site/js/basemap.js (scripts/sea-routes.mjs); a cruise is drawn as a disc on its home port.
 *
 * Routing takes a few seconds per passage, so routes are kept in .cache/sea-routes.json between
 * builds, keyed by their points and the basemap they were found on.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { isMap, isScalar, isSeq } from "yaml";
import { parseFile } from "./content.mjs";
import { checkTree, list, number, record, required, string, withCheck } from "./schema.mjs";
import { landProblems, loadLand, routeLength, seaRoute } from "../sea-routes.mjs";

// "2024-10", or "2024-04 to 2024-10" for a season.
const DATES = /^(\d{4})-(\d{2})(?:\s+to\s+(\d{4})-(\d{2}))?$/;
// A passage shorter than this from start to end is a cruise.
const MIN_PASSAGE_NM = 5;
// A passage logged this much shorter than the way by sea between its ports gets a note.
const SHORT_LOG_RATIO = 0.85;

const monthIndex = ([year, month]) => year * 12 + month;

/** The first and last month of a dates field, as [year, month] pairs, or a message saying what is wrong. */
function readDates(value) {
  const match = DATES.exec(value.trim());
  if (!match) return `"${value}" should be a month, such as 2024-10, or the first and last month of a season, such as 2024-04 to 2024-10`;
  const from = [Number(match[1]), Number(match[2])];
  const to = match[3] ? [Number(match[3]), Number(match[4])] : from;
  if ([from, to].some(([, month]) => month < 1 || month > 12)) return `"${value}": a month runs from 01 to 12`;
  if (monthIndex(to) < monthIndex(from)) return `"${value}" ends before it starts`;
  return { from, to };
}

// A word of the logbook block of the sailing profile, which names it on the page in every language.
const word = (group) =>
  withCheck(required(string), (value, report, { labels }) => {
    const known = labels?.[group];
    if (known && !(value in known)) report(`"${value}" is not one of ${Object.keys(known).join(", ")}; a new one needs its texts under ${group} in the logbook block of content/sailing.yml`);
  });
const count = withCheck(number, (value, report) => value >= 0 || report("should not be negative"));

const PASSAGE = record({
  dates: required(
    withCheck(string, (value, report) => {
      const dates = readDates(value);
      if (typeof dates === "string") report(dates);
    })
  ),
  boat: required(string),
  model: string,
  rig: word("rigs"),
  role: word("roles"),
  crew: count,
  miles: count,
  days: count,
  nightHours: count,
  maxGust: count,
  seaState: word("seaStates"),
  itinerary: required(string),
  purpose: word("purposes"),
  rya: string,
});

const clean = (value) => (value || "").replace(/\s+/g, " ").trim();
const itineraryKey = (value) => clean(value).toLowerCase();

/** The points and itineraries of logbook-places.yml, with the line of each. */
function readPlaces(file, problems) {
  const parsed = parseFile(file, problems);
  if (!parsed) return null;
  const { doc, lineCounter } = parsed;
  const lineOf = (node) => (node?.range ? lineCounter.linePos(node.range[0]).line : undefined);
  const points = new Map();
  const itineraries = new Map();

  const pointsNode = doc.get("points", true);
  const itinerariesNode = doc.get("itineraries", true);
  if (!isMap(pointsNode)) problems.error(file, undefined, "needs a `points` map: a name, a colon, then [latitude, longitude]");
  if (!isMap(itinerariesNode)) problems.error(file, undefined, "needs an `itineraries` map: an itinerary of logbook.yml, a colon, then its places");
  if (!isMap(pointsNode) || !isMap(itinerariesNode)) return null;

  for (const pair of pointsNode.items) {
    const name = String(pair.key?.value);
    const value = pair.value?.toJSON?.();
    const ok = Array.isArray(value) && value.length === 2 && value.every((n) => typeof n === "number") && Math.abs(value[0]) <= 90 && Math.abs(value[1]) <= 180;
    if (!ok) problems.error(file, lineOf(pair.key), `point "${name}" should be [latitude, longitude] in decimal degrees, such as [37.44, 24.955]`);
    else points.set(name, { position: value, line: lineOf(pair.key) });
  }
  for (const pair of itinerariesNode.items) {
    const name = clean(String(pair.key?.value));
    const line = lineOf(pair.key);
    let stops;
    if (isScalar(pair.value) && typeof pair.value.value === "string") stops = [pair.value.value];
    else if (isSeq(pair.value) && pair.value.items.length >= 2 && pair.value.items.every((item) => isScalar(item))) stops = pair.value.items.map((item) => String(item.value));
    else {
      problems.error(file, line, `itinerary "${name}" should be one point (a cruise) or a list of at least two points (a passage)`);
      continue;
    }
    for (const stop of stops) {
      if (!points.has(stop)) problems.error(file, line, `itinerary "${name}": no point named "${stop}" under points; add it there with its [latitude, longitude]`);
    }
    if (itineraries.has(itineraryKey(name))) problems.error(file, line, `itinerary "${name}" is given twice`);
    itineraries.set(itineraryKey(name), { name, stops, line });
  }
  return { points, itineraries };
}

function loadCache(file, basemapHash) {
  try {
    const cache = JSON.parse(readFileSync(file, "utf-8"));
    if (cache.basemap === basemapHash) return cache;
  } catch {
    // No cache yet, or one from an older format: start afresh.
  }
  return { basemap: basemapHash, routes: {} };
}

// About 100 m: finer than the map shows, and a short line in js/logbook.js.
const round = (position) => position.map((value) => Math.round(value * 1000) / 1000);

/**
 * Reads the logbook and returns { passages } for js/logbook.js, oldest first and routes found;
 * labels holds the logbook block of the profiles (roles, purposes, rigs, seaStates), whose keys
 * are the words the passages may use.
 */
export function readLogbook({ logbookFile, placesFile, basemapFile, cacheFile, labels, problems }) {
  const places = readPlaces(placesFile, problems);
  const parsed = parseFile(logbookFile, problems);
  if (!parsed) return null;
  const { doc, lineCounter } = parsed;
  const lineOf = (node) => (node?.range ? lineCounter.linePos(node.range[0]).line : undefined);
  const values = checkTree(list(PASSAGE, { min: 1 }), doc.contents, { file: logbookFile, lineCounter, problems, context: { languages: [], labels } });
  if (!values) return null;

  // The file runs newest first; the passages go to the page oldest first, as they were sailed.
  const passages = [];
  values.forEach((value, index) => {
    const node = doc.contents.items[index];
    const line = lineOf(node);
    // A passage checkTree found wrong is left out; its errors stop the build.
    const dates = typeof value?.dates === "string" ? readDates(value.dates) : null;
    if (!dates || typeof dates === "string") return;
    const passage = {
      boat: value.boat ?? "",
      model: value.model ?? "",
      rig: value.rig ?? "",
      role: value.role ?? "",
      crew: value.crew ?? null,
      miles: value.miles ?? null,
      days: value.days ?? null,
      nightHours: value.nightHours ?? null,
      maxGust: value.maxGust ?? null,
      seaState: value.seaState ?? "",
      from: dates.from,
      to: dates.to,
      route: clean(value.itinerary),
      purpose: value.purpose ?? "",
      rya: value.rya ?? "",
    };
    const above = passages.at(-1);
    if (above && monthIndex(passage.from) > monthIndex(above.passage.from)) {
      problems.note(logbookFile, line, `starts after the passage above it (line ${above.line}): the logbook runs newest first`);
    }
    passages.push({ passage, line, itineraryLine: lineOf(isMap(node) ? node.get("itinerary", true) : node) ?? line });
  });
  passages.reverse().sort((a, b) => monthIndex(a.passage.from) - monthIndex(b.passage.from));
  if (!places) return null;

  const land = loadLand(basemapFile);
  const basemapHash = createHash("sha1").update(readFileSync(basemapFile)).digest("hex");
  const cache = loadCache(cacheFile, basemapHash);
  const tracks = new Map();

  function track(name, line) {
    const key = itineraryKey(name);
    if (tracks.has(key)) return tracks.get(key);
    const place = places.itineraries.get(key);
    if (!place) {
      problems.error(
        logbookFile,
        line,
        `the itinerary "${name}" is not in ${path.basename(placesFile)}; add it under itineraries, as "${name}: <home port>" for a cruise or "${name}: [<from>, <to>]" for a passage`
      );
      tracks.set(key, null);
      return null;
    }
    const stops = place.stops.map((stop) => places.points.get(stop)?.position);
    if (stops.some((stop) => !stop)) return null;
    let result;
    if (stops.length === 1) {
      result = { cruise: round(stops[0]) };
    } else if (routeLength([stops[0], stops.at(-1)]) < MIN_PASSAGE_NM) {
      problems.error(placesFile, place.line, `"${place.name}" starts and ends in the same place, so it is a cruise: give it one point, its home port`);
      result = null;
    } else {
      const cacheKey = JSON.stringify(stops);
      let route = cache.routes[cacheKey];
      if (!route) {
        route = [stops[0]];
        for (let index = 1; index < stops.length; index += 1) {
          try {
            route = route.concat(seaRoute(stops[index - 1], stops[index], land).slice(1));
          } catch (error) {
            problems.error(placesFile, place.line, `"${place.name}", from "${place.stops[index - 1]}" to "${place.stops[index]}": ${error.message}`);
            route = null;
            break;
          }
        }
        if (route) {
          route = route.map(round);
          const touches = landProblems(route, route.map((_, index) => `point ${index}`), land);
          if (touches.length) {
            problems.error(placesFile, place.line, `the route of "${place.name}" touches land: ${touches.join("; ")}`);
            route = null;
          } else {
            cache.routes[cacheKey] = route;
          }
        }
      }
      result = route ? { route } : null;
    }
    tracks.set(key, result);
    return result;
  }

  for (const { passage, itineraryLine } of passages) {
    if (!passage.route) continue;
    passage.track = track(passage.route, itineraryLine);
    const shortest = passage.track?.route && routeLength(passage.track.route);
    if (shortest && passage.miles && passage.miles < shortest * SHORT_LOG_RATIO) {
      problems.note(logbookFile, itineraryLine, `"${passage.route}": ${passage.miles} nm logged, ${Math.round(shortest)} nm by the shortest way between its ports in ${path.basename(placesFile)}; check them`);
    }
  }

  // Keep only the routes still in use, so the cache does not grow for ever.
  const used = new Set(
    [...places.itineraries.values()].filter((place) => place.stops.length > 1).map((place) => JSON.stringify(place.stops.map((stop) => places.points.get(stop)?.position)))
  );
  cache.routes = Object.fromEntries(Object.entries(cache.routes).filter(([key]) => used.has(key)));
  mkdirSync(path.dirname(cacheFile), { recursive: true });
  writeFileSync(cacheFile, JSON.stringify(cache), "utf-8");

  return { passages: passages.map(({ passage }) => passage) };
}
