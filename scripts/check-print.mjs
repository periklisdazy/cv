#!/usr/bin/env node
/*
 * Checks the built site as a reader and a printer see it: every profile, in every language, loads
 * without a warning or an error in the browser's console, and prints on at most two A4 pages.
 *
 *   npm run build
 *   npm run check
 *
 * It drives a browser with Playwright; install that browser once with npx playwright install
 * chromium. GitHub runs the same check before it publishes the site.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { chromium } from "@playwright/test";
import { DIST } from "./build.mjs";
import { serve } from "./serve.mjs";

const MAX_PAGES = 2;

/** The languages and profiles of the last build. */
function builtContent() {
  const context = { window: {} };
  vm.runInNewContext(readFileSync(path.join(DIST, "js", "content.js"), "utf-8"), context);
  const data = context.window.CV_DATA;
  return { languages: data.languages.map((language) => language.code), profiles: data.profiles.map((profile) => profile.id) };
}

/** The bundled Chromium, or else the Chrome installed on this computer. */
async function launch() {
  try {
    return await chromium.launch();
  } catch {
    return chromium.launch({ channel: "chrome" });
  }
}

async function main() {
  const { languages, profiles } = builtContent();
  const server = await serve(DIST, 0);
  const base = `http://127.0.0.1:${server.address().port}/`;
  const browser = await launch();
  let failures = 0;
  try {
    for (const language of languages) {
      for (const profile of profiles) {
        const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
        const messages = [];
        page.on("console", (message) => ["warning", "error"].includes(message.type()) && messages.push(`${message.type()}: ${message.text()}`));
        page.on("pageerror", (error) => messages.push(`error: ${error.message}`));
        await page.goto(`${base}?lang=${language}#${profile}`, { waitUntil: "networkidle" });
        await page.emulateMedia({ media: "print" });
        const pdf = await page.pdf({ format: "A4", printBackground: true, preferCSSPageSize: true });
        const pages = (pdf.toString("latin1").match(/\/Type\s*\/Page[^s]/g) || []).length;
        await page.close();
        const problems = [...(pages > MAX_PAGES ? [`prints on ${pages} pages, more than ${MAX_PAGES}: shorten a text of this profile`] : []), ...messages];
        if (problems.length) failures += 1;
        console.log(`${problems.length ? "FAIL" : "ok  "} ${language} ${profile.padEnd(12)} ${pages} page${pages === 1 ? "" : "s"}${problems.length ? `\n       ${problems.join("\n       ")}` : ""}`);
      }
    }
  } finally {
    await browser.close();
    server.close();
  }
  console.log(failures ? `check: ${failures} profile${failures === 1 ? "" : "s"} to fix` : `check: every profile loads cleanly and prints on at most ${MAX_PAGES} A4 pages`);
  process.exit(failures ? 1 : 0);
}

main().catch((error) => {
  console.error(`check: ${error.message}`);
  process.exit(1);
});
