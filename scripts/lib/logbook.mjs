/*
 * The sailing logbook: content/logbook.csv, one passage per line, placed on the map by
 * content/logbook-places.yml. Every passage between two ports is routed by sea on the land of
 * site/js/basemap.js (scripts/sea-routes.mjs); a cruise is drawn as a disc on its home port.
 *
 * Routing takes a few seconds per passage, so routes are kept in .cache/sea-routes.json between
 * builds, keyed by their points and the basemap they were found on.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { isMap, isScalar, isSeq } from "yaml";
import { parseFile } from "./content.mjs";
import { landProblems, loadLand, routeLength, seaRoute } from "../sea-routes.mjs";

const COLUMNS = ["from", "to", "boat", "model", "rig", "role", "crew", "miles", "days", "night_hours", "max_gust", "sea_state", "itinerary", "purpose", "rya"];
const REQUIRED = ["from", "boat", "rig", "role", "sea_state", "itinerary", "purpose"];
const NUMBERS = { crew: "crew", miles: "miles", days: "days", night_hours: "nightHours", max_gust: "maxGust" };
// The columns whose words are keys of the logbook block of the sailing profile, which names them on the page.
const CODES = { rig: "rigs", role: "roles", sea_state: "seaStates", purpose: "purposes" };
// A passage shorter than this from start to end is a cruise.
const MIN_PASSAGE_NM = 5;
// A passage logged this much shorter than the way by sea between its ports gets a note.
const SHORT_LOG_RATIO = 0.85;

/** RFC 4180 CSV: quoted fields may hold commas, line breaks and doubled quotes. Lines are 1-based. */
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  let line = 1;
  let rowLine = 1;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        if (char === "\n") line += 1;
        field += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[index + 1] === "\n") index += 1;
      row.push(field);
      rows.push({ line: rowLine, cells: row });
      line += 1;
      rowLine = line;
      row = [];
      field = "";
    } else {
      field += char;
    }
  }
  if (field || row.length) rows.push({ line: rowLine, cells: [...row, field] });
  return rows;
}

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
  if (!isMap(itinerariesNode)) problems.error(file, undefined, "needs an `itineraries` map: an itinerary of logbook.csv, a colon, then its places");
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
 * Reads the logbook and returns { passages } for js/logbook.js, routes found; labels holds the
 * logbook block of the profiles (roles, purposes, rigs, seaStates), whose keys are the words the
 * columns may use.
 */
export function readLogbook({ csvFile, placesFile, basemapFile, cacheFile, labels, problems }) {
  if (!existsSync(csvFile)) {
    problems.error(csvFile, undefined, "is missing");
    return null;
  }
  const places = readPlaces(placesFile, problems);
  const rows = parseCsv(readFileSync(csvFile, "utf-8").replace(/^﻿/, ""));
  if (rows.length === 0) {
    problems.error(csvFile, undefined, "is empty: its first line names the columns");
    return null;
  }
  const header = rows[0].cells.map((cell) => clean(cell).toLowerCase());
  const at = {};
  for (const column of COLUMNS) {
    const index = header.indexOf(column);
    if (index < 0) problems.error(csvFile, 1, `no "${column}" column; the columns are ${COLUMNS.join(", ")}`);
    at[column] = index;
  }
  for (const name of header) if (name && !COLUMNS.includes(name)) problems.error(csvFile, 1, `unknown column "${name}"; the columns are ${COLUMNS.join(", ")}`);
  if (Object.values(at).some((index) => index < 0)) return null;

  const passages = [];
  for (const { line, cells } of rows.slice(1)) {
    if (cells.every((cell) => clean(cell) === "")) continue;
    const get = (column) => clean(cells[at[column]]);
    const fail = (message) => problems.error(csvFile, line, message);

    for (const column of REQUIRED) if (!get(column)) fail(`no ${column}`);
    const month = (column) => {
      const value = get(column);
      const match = /^(\d{4})-(\d{2})$/.exec(value);
      if (!match || Number(match[2]) < 1 || Number(match[2]) > 12) {
        if (value) fail(`${column} "${value}" should be a year and a month, such as 2024-10`);
        return null;
      }
      return [Number(match[1]), Number(match[2])];
    };
    const from = month("from");
    const to = get("to") ? month("to") : from;
    if (from && to && to[0] * 12 + to[1] < from[0] * 12 + from[1]) fail(`ends (${get("to")}) before it starts (${get("from")})`);

    const passage = { boat: get("boat"), model: get("model"), rig: get("rig"), role: get("role") };
    for (const [column, field] of Object.entries(NUMBERS)) {
      const value = get(column);
      if (value && !/^\d+(\.\d+)?$/.test(value)) fail(`${column} "${value}" is not a number`);
      passage[field] = value && /^\d+(\.\d+)?$/.test(value) ? Number(value) : null;
    }
    passage.seaState = get("sea_state");
    passage.from = from;
    passage.to = to;
    passage.route = get("itinerary");
    passage.purpose = get("purpose");
    passage.rya = get("rya");

    for (const [column, group] of Object.entries(CODES)) {
      const value = get(column);
      const known = labels?.[group];
      if (value && known && !(value in known)) {
        fail(`${column} "${value}" is not one of ${Object.keys(known).join(", ")}; a new one needs its name under ${group} in the logbook block of content/sailing.yml`);
      }
    }
    passages.push({ passage, line });
  }
  if (passages.length === 0) problems.error(csvFile, undefined, "has no passage");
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
        csvFile,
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

  for (const { passage, line } of passages) {
    if (!passage.route) continue;
    passage.track = track(passage.route, line);
    const shortest = passage.track?.route && routeLength(passage.track.route);
    if (shortest && passage.miles && passage.miles < shortest * SHORT_LOG_RATIO) {
      problems.note(csvFile, line, `"${passage.route}": ${passage.miles} nm logged, ${Math.round(shortest)} nm by the shortest way between its ports in ${path.basename(placesFile)}; check them`);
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
