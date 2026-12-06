#!/usr/bin/env node
/*
 * Shows the site on this computer, at http://127.0.0.1:8765/, as GitHub will publish it:
 *
 *   npm start
 *
 * It builds dist/ first, then builds it again whenever a file of content/ or site/ changes: save a
 * file, then reload the page. A problem in content/ is printed here, and the page keeps the last
 * build that worked. Stop it with Ctrl+C.
 */
import { createReadStream, existsSync, statSync, watch } from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DIST, ROOT, build } from "./build.mjs";

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};

/** Serves `directory` on 127.0.0.1 at `port` (0 for any free one); resolves to the server once it listens. */
export function serve(directory, port) {
  const server = http.createServer((request, response) => {
    const urlPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
    let file = path.join(directory, urlPath);
    if (!file.startsWith(directory)) {
      response.writeHead(403).end();
      return;
    }
    if (existsSync(file) && statSync(file).isDirectory()) file = path.join(file, "index.html");
    if (!existsSync(file)) {
      response.writeHead(404, { "content-type": "text/plain; charset=utf-8" }).end("Not found");
      return;
    }
    // Never cached, so that a reload always shows the last build.
    response.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream", "cache-control": "no-store" });
    createReadStream(file).pipe(response);
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve(server));
  });
}

async function main() {
  const port = Number(process.env.PORT) || 8765;
  if (!build() && !existsSync(path.join(DIST, "index.html"))) {
    console.error("serve: fix the problems above, then run npm start again");
    process.exit(1);
  }
  await serve(DIST, port);
  console.log(`serve: the site is at http://127.0.0.1:${port}/ ; it is built again when content/ or site/ changes; Ctrl+C stops it`);

  let timer = null;
  const rebuild = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      console.log("serve: a file changed, building again");
      build();
    }, 300);
  };
  for (const folder of ["content", "site"]) watch(path.join(ROOT, folder), { recursive: true }, rebuild);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`serve: ${error.code === "EADDRINUSE" ? "port already in use: is npm start already running in another window?" : error.message}`);
    process.exit(1);
  });
}
