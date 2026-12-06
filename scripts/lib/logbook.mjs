/*
 * The sailing logbook: content/logbook.yml, one block per passage, drawn on the map at the points
 * of content/logbook-points.yml. A route of one point is a cruise, drawn as a disc on its home
 * port; a route of several points is a passage, routed by sea from each point to the next on the
 * land of site/js/basemap.js (scripts/sea-routes.mjs).
 *
 * Routing takes a few seconds per leg, so routes are kept in .cache/sea-routes.json between
 * builds, keyed by their points and the basemap they were found on.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { isMap, isSeq } from "yaml";
import { parseFile } from "./content.mjs";
import { checkTree, choice, list, number, record, required, string, withCheck } from "./schema.mjs";
import { landProblems, loadLand, routeLength, seaRoute } from "../sea-routes.mjs";

// "2024-10", or "2024-04 to 2024-10" for a season.
const DATES = /^(\d{4})-(\d{2})(?:\s+to\s+(\d{4})-(\d{2}))?$/;
// A route whose points all lie this close together is a cruise.
const MIN_PASSAGE_NM = 5;
// A passage logged this much shorter than its route by sea gets a note.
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

/** How many letters to add, drop or change to turn a into b. */
function editDistance(a, b) {
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    previous = current;
  }
  return previous[b.length];
}

/** The name of `names` that `name` is most likely a slip for, if any: a letter or two off, or another case. */
function likelyMeant(name, names) {
  let best = null;
  let bestDistance = Infinity;
  for (const candidate of names) {
    const distance = editDistance(name.toLowerCase(), candidate.toLowerCase());
    if (distance < bestDistance) [best, bestDistance] = [candidate, distance];
  }
  return bestDistance <= Math.max(1, Math.floor(name.length / 4)) ? best : null;
}

// A word of the logbook block of the sailing profile, which names it on the page in every language.
const word = (group) =>
  withCheck(required(string), (value, report, { labels }) => {
    const known = labels?.[group];
    if (known && !(value in known)) report(`"${value}" is not one of ${Object.keys(known).join(", ")}; a new one needs its texts under ${group} in the logbook block of content/sailing.yml`);
  });
const count = withCheck(number, (value, report) => value >= 0 || report("should not be negative"));

// The points of logbook-points.yml the passage went by: one for a cruise, its home port, or its
// departure, any waypoints and its arrival. A single point may be written without brackets.
const route = withCheck(
  required(choice((node) => (isSeq(node) ? list(string, { min: 1 }) : string))),
  (value, report, { points, pointsFile }) => {
    const stops = [value].flat();
    stops.forEach((stop, index) => {
      if (index > 0 && stop === stops[index - 1]) report(`names "${stop}" twice in a row: write it once`);
    });
    if (!points) return;
    for (const stop of stops.filter((stop) => !points.has(stop))) {
      const meant = likelyMeant(stop, points.keys());
      const where = `no point named "${stop}" in ${path.basename(pointsFile)}`;
      report(meant ? `${where}: did you mean "${meant}"? Otherwise add it there, with its [latitude, longitude]` : `${where}; add it there, with its [latitude, longitude]`);
    }
  }
);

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
  route,
  purpose: word("purposes"),
  rya: string,
});

const clean = (value) => (value || "").replace(/\s+/g, " ").trim();

/** The points of logbook-points.yml, as a Map of name to [latitude, longitude]; null if it cannot be read. */
function readPoints(file, problems) {
  const parsed = parseFile(file, problems);
  if (!parsed) return null;
  const { doc, lineCounter } = parsed;
  if (!isMap(doc.contents)) {
    problems.error(file, undefined, "should list the points, one per line: a name, a colon, then [latitude, longitude]");
    return null;
  }
  const points = new Map();
  for (const pair of doc.contents.items) {
    const name = String(pair.key?.value);
    const position = pair.value?.toJSON?.();
    const ok = Array.isArray(position) && position.length === 2 && position.every((n) => typeof n === "number") && Math.abs(position[0]) <= 90 && Math.abs(position[1]) <= 180;
    // A point given wrong stays known, so that the routes naming it are not reported too.
    points.set(name, ok ? position : null);
    if (!ok) problems.error(file, lineCounter.linePos(pair.key.range[0]).line, `"${name}" should be followed by [latitude, longitude] in decimal degrees, such as [37.44, 24.955]`);
  }
  return points;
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
export function readLogbook({ logbookFile, pointsFile, basemapFile, cacheFile, labels, problems }) {
  const points = readPoints(pointsFile, problems);
  const parsed = parseFile(logbookFile, problems);
  if (!parsed) return null;
  const { doc, lineCounter } = parsed;
  const lineOf = (node) => (node?.range ? lineCounter.linePos(node.range[0]).line : undefined);
  const context = { languages: [], labels, points, pointsFile };
  const values = checkTree(list(PASSAGE, { min: 1 }), doc.contents, { file: logbookFile, lineCounter, problems, context });
  if (!values) return null;

  // The file runs newest first; the passages go to the page oldest first, as they were sailed.
  const passages = [];
  values.forEach((value, index) => {
    // A passage checkTree found wrong is left out; its errors stop the build.
    const dates = typeof value?.dates === "string" ? readDates(value.dates) : null;
    if (!dates || typeof dates === "string") return;
    const node = doc.contents.items[index];
    const line = lineOf(node);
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
      itinerary: clean(value.itinerary),
      purpose: value.purpose ?? "",
      rya: value.rya ?? "",
    };
    const above = passages.at(-1);
    if (above && monthIndex(passage.from) > monthIndex(above.passage.from)) {
      problems.note(logbookFile, line, `starts after the passage above it (line ${above.line}): the logbook runs newest first`);
    }
    const stops = value.route === undefined ? [] : [value.route].flat();
    passages.push({ passage, line, stops, routeLine: lineOf(isMap(node) ? node.get("route", true) : node) ?? line });
  });
  passages.reverse().sort((a, b) => monthIndex(a.passage.from) - monthIndex(b.passage.from));
  if (!points) return null;

  const land = loadLand(basemapFile);
  const basemapHash = createHash("sha1").update(readFileSync(basemapFile)).digest("hex");
  const cache = loadCache(cacheFile, basemapHash);
  const used = new Set();
  const tracks = new Map();

  /** The track of a route: { cruise: position } or { route: positions }, or null if it cannot be drawn. */
  function track(stops, line) {
    const key = JSON.stringify(stops);
    if (tracks.has(key)) return tracks.get(key);
    const positions = stops.map((stop) => points.get(stop));
    let result = null;
    if (positions.length === 0 || positions.some((position) => !position) || stops.some((stop, index) => index > 0 && stop === stops[index - 1])) {
      // Reported where the route is read: an unknown point, or one named twice in a row.
    } else if (positions.length === 1) {
      result = { cruise: round(positions[0]) };
    } else if (routeLength(positions) < MIN_PASSAGE_NM) {
      problems.error(logbookFile, line, `route: its points lie together, so it is a cruise: give it one point, its home port`);
    } else {
      const cacheKey = JSON.stringify(positions);
      let way = cache.routes[cacheKey];
      if (!way) {
        way = [positions[0]];
        for (let index = 1; index < positions.length; index += 1) {
          try {
            way = way.concat(seaRoute(positions[index - 1], positions[index], land).slice(1));
          } catch (error) {
            problems.error(logbookFile, line, `route, from "${stops[index - 1]}" to "${stops[index]}": ${error.message}`);
            way = null;
            break;
          }
        }
        if (way) {
          way = way.map(round);
          const touches = landProblems(way, way.map((_, index) => `point ${index}`), land);
          if (touches.length) {
            problems.error(logbookFile, line, `route: the way by sea touches land: ${touches.join("; ")}`);
            way = null;
          }
        }
      }
      if (way) {
        cache.routes[cacheKey] = way;
        used.add(cacheKey);
        result = { route: way };
      }
    }
    tracks.set(key, result);
    return result;
  }

  for (const { passage, stops, routeLine } of passages) {
    passage.track = track(stops, routeLine);
    const shortest = passage.track?.route && routeLength(passage.track.route);
    if (shortest && passage.miles && passage.miles < shortest * SHORT_LOG_RATIO) {
      problems.note(logbookFile, routeLine, `"${passage.itinerary}": ${passage.miles} nm logged, ${Math.round(shortest)} nm by sea along its route; check its points`);
    }
  }

  // Keep only the routes still in use, so the cache does not grow for ever.
  cache.routes = Object.fromEntries(Object.entries(cache.routes).filter(([key]) => used.has(key)));
  mkdirSync(path.dirname(cacheFile), { recursive: true });
  writeFileSync(cacheFile, JSON.stringify(cache), "utf-8");

  return { passages: passages.map(({ passage }) => passage) };
}
