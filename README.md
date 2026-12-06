# Periklis DAZY: CV site

A one-page CV with three profiles (sailing, music, engineering) in five languages (English, French,
Greek, Spanish, German), published at <https://periklisdazy.github.io/cv/>.

Everything the page says lives in `content/`, in plain text files: you change the CV by editing
them, without touching any code. GitHub checks every change and publishes the site on its own.

| Folder | What it holds | Edit it? |
| --- | --- | --- |
| `content/` | The texts (`.yml` files), the logbook (`logbook.yml`) and the points of its map (`logbook-points.yml`) | Yes: this is the CV |
| `site/` | The page itself: `index.html`, the style (`css/site.css`), the code (`js/`), the fonts | Only to change the design |
| `scripts/` | The build, the checks, the local server | No |
| `dist/` | The site as built, made by `npm run build` | Never: it is rebuilt each time, and git ignores it |

## Two ways to make a change

### 1. On GitHub, with nothing to install

Good for a few words or a new link.

1. On <https://github.com/periklisdazy/cv>, open the file in `content/`, for instance
   `content/music.yml`.
2. Click the pencil (*Edit this file*), make the change, then *Commit changes*.
3. Open the *Actions* tab. After two or three minutes the run shows a green tick: the site is
   published. Reload it with Ctrl+F5 (Cmd+Shift+R on a Mac) to skip the browser's cache.

If the run shows a red cross, nothing was published and the site stays as it was. Click the run,
then the failed step: each problem is given as `file:line: what is wrong`. Fix it the same way.

### 2. On your computer, seeing the site as you edit

Better for anything longer: you see the page change as you save, before anyone else does.

#### Once: set up the computer

1. **Git.** You already have it if you cloned the repository; otherwise install it from
   <https://git-scm.com>.
2. **Node.js**, which brings `npm`. Install the *LTS* version from <https://nodejs.org>, with the
   installer's default options. Open a new terminal, and check that both answer with a version
   number (Node 20 or later):

   ```bash
   node --version
   npm --version
   ```

3. **The project's tools.** In a terminal, in the folder of the repository:

   ```bash
   npm install
   npx playwright install chromium
   ```

   The first installs the tools listed in `package.json` into `node_modules/` (git ignores it).
   The second downloads the browser that the print check drives.

Any text editor works for the files of `content/`. [VS Code](https://code.visualstudio.com) is a
good one: it colours YAML, shows the indentation, and has a terminal (*Terminal* menu, *New
Terminal*).

#### Each time

```bash
git pull          # take the latest version, which may hold changes made on GitHub
npm start         # build the site and show it at http://127.0.0.1:8765/
```

Open <http://127.0.0.1:8765/>. Edit a file of `content/` and save it: the terminal builds the site
again, and you reload the page to see the change. If a file has a problem, the terminal says which
file, which line, and what is wrong; the page keeps the last version that worked until it is
fixed. Ctrl+C in the terminal stops `npm start`.

Before you publish, check the printed CV in every language, in a second terminal:

```bash
npm run check     # every profile, in every language: no error, and at most two A4 pages
```

Then publish:

```bash
git add content
git commit -m "Add the 2027 summer tour"
git push
```

GitHub builds and checks the site again, then publishes it, as in the first way.

## Editing the texts

### The YAML files

`content/site.yml` holds what every profile shares: the languages, the words of the interface
(buttons, labels), and who Periklis is (name, tagline, contact, languages spoken, the *How I work*
and *Off watch* texts). Each profile has its own file: `sailing.yml`, `music.yml`,
`engineering.yml`, listed under `profiles` in `site.yml` in the order of the tabs.

YAML is a list of `name: value` lines, nested by indentation:

- Indent with **two spaces** per level, never with tabs.
- A line starting with `- ` is one item of a list.
- A line starting with `#` is a comment: the site ignores it.
- Put a text in **double quotes** when it holds `: ` (a colon then a space, as French writes
  `Grèce : mer Ionienne`) or ` #`, or when it starts with `*`, `"`, `'`, `[` or `{`. Inside double
  quotes, write a straight double quote as `\"`; typographic quotes (“ ” « ») need nothing.

A text in the five languages is written with one line per language, and a text that reads the same
in every language (a name, a date, a link) is written once:

```yaml
title:
  en: Flotilla skipper
  fr: Skipper de flottille
  el: Σκίπερ φλοτίλας
  es: Patrón de flotilla
  de: Flottillenskipper
org: Seafarer
```

A text in five languages must have all five: the build stops on a missing one, so that nothing is
published half translated.

French spacing is done for you: the build puts a no-break space before `:` `;` `!` `?` `»` and after
`«`, so none of them ever starts a line. Type an ordinary space.

### A profile

```yaml
label: …        # the name of its tab
signal: …       # the word its signal flags spell: capital letters A to Z only
headline: …
standfirst: …   # the paragraph under the headline (optional)
seeking: …      # what he is looking for (optional)
figures:        # the large numbers under the headline
  - value: "20+"
    label: …
main: …         # the blocks of the wide column
aside: …        # the blocks of the narrow column
wide: …         # blocks across both columns, under them (optional)
```

`main`, `aside` and `wide` are lists of blocks. Every block has a `type` and a `title`:

| `type` | What it shows | Its fields |
| --- | --- | --- |
| `log` | Dated rows, such as a career | `rows` (below); `placeOnOwnLine: true` puts the place of each row on a line of its own (on paper, after the `org` and a middle dot, to save room) |
| `list` | A list of short items | `items`: a list of texts |
| `text` | A paragraph | `text` |
| `note` | A paragraph set apart | `text` |
| `links` | Pages to listen to or watch | `items` (below) |
| `references` | People to ask about him | `people`: a list of texts; `note`: how to reach them |
| `reviews` | Quotes from crews and clients | `intro`; `items` of `originalLanguage` (`en`, `fr`, `es`…), `quote`, `source`, `href` |
| `logbook` | The map and table of `logbook.yml` | The words around them (see *The logbook*) |

A row of a `log`; only `title` is required:

| Field | What it is |
| --- | --- |
| `when` | The date, as it should read: `"2025"`, `2019–2021`, or one per language |
| `title` | In bold |
| `org` | The company, band or school, in blue under the title |
| `href` | A link: the `org` opens it |
| `orgInTitle` | `true` sets the `org` after the title, on its line: *Skipper, Seaclown Sailing Circus* |
| `place` | Where, after the `org` |
| `detail` | A line of explanation, in grey |
| `points` | A list of texts, as bullet points |
| `duration` | On the right, in large blue type: a text, such as `3 weeks`, or a count of the logbook |

An item of a `links` block opens one page:

```yaml
- label: Slow J, *Biza*
  detail: YouTube
  href: https://www.youtube.com/watch?v=YC1NLKTb6H8
```

or, for a work found on several platforms, lists them all:

```yaml
- label: Cesar B., *The Queen of Bithynia*
  links:
    - name: YouTube
      href: https://www.youtube.com/watch?v=oC4n3jdDhMg
    - name: Deezer
      href: https://www.deezer.com/artist/6955245
```

Words between asterisks in a label are set in italics, for the title of a work. A label that starts
with an asterisk goes in quotes: `label: "*Ballade pour violonicelle*"`.

Links start with `https://`, `mailto:` or `tel:`. Links to other sites open in a new tab.

### Numbers that follow the logbook

A figure's `value`, or a row's `duration`, can be counted from the logbook rather than written, so
that it stays right as passages are added:

```yaml
value:
  logbook: miles      # the field to add up: miles, days, nightHours, crew or maxGust
  roundTo: 100        # optional: round to the nearest 100
duration:
  logbook: days
  where: { role: skipper, purpose: charter }   # only the passages whose fields read so
  per: 7              # divided by 7: weeks
  unit:
    one: { en: "{count} week", fr: "{count} semaine", el: "{count} εβδομάδα", es: "{count} semana", de: "{count} Woche" }
    other: { en: "{count} weeks", fr: "{count} semaines", el: "{count} εβδομάδες", es: "{count} semanas", de: "{count} Wochen" }
```

## The logbook

### Adding a passage

1. In `content/logbook.yml`, copy the first block, from its `- dates:` line to the blank line
   under it, paste it on top, and change it.
2. If its `route` names a port that is new, add that port to `content/logbook-points.yml`
   (below).
3. Commit and push, or watch it with `npm start`.

There is no script to run for the map: the build reads the logbook every time, finds the way by
sea along each route, and the page counts the passages, miles, days and night hours itself. If a
route names a point missing from `logbook-points.yml`, the build says so, with the line, and
suggests the name it probably meant.

### `content/logbook.yml`

One block per passage, the newest first:

```yaml
- dates: 2024-10
  boat: Reverence
  model: JPK39
  rig: sloop
  role: crew
  crew: 5
  miles: 45
  days: 1
  nightHours: 2
  maxGust: 45
  seaState: moderate
  itinerary: Finikas Syros - Lavrio
  route: [Finikas, between Kea and Kythnos, Lavrio]
  purpose: delivery
```

| Field | What it holds |
| --- | --- |
| `dates` | Year and month: `2024-10`; for a season, its first and last month: `2024-04 to 2024-10` |
| `boat`, `model` | `Tsiki Tsiki`, `Gin Fizz 40` |
| `rig` | `sloop`, `ketch` or `catamaran` |
| `role` | `skipper`, `firstMate` or `crew` |
| `crew` | How many on board, him included |
| `miles`, `days`, `nightHours`, `maxGust` | Numbers: nautical miles, days, hours sailed at night, strongest gust in knots |
| `seaState` | `calm`, `smooth`, `slight`, `moderate`, `rough`, `very rough` or `high` |
| `itinerary` | The text the page shows, in English: `Syros - Aigina`, `Paros weekly cruises` |
| `route` | Where the map draws it: points of `logbook-points.yml`, in square brackets (below) |
| `purpose` | `charter`, `circusTour`, `delivery`, `flotilla`, `bandTour`, `learning`, `regatta`, `teaching` or `travelling` |
| `rya` | The RYA exam or course the passage counted for, if any |

`dates`, `boat`, `rig`, `role`, `seaState`, `itinerary`, `route` and `purpose` are needed;
leave out the lines you have nothing for. The page sorts the passages by date, but the file reads
best kept newest first, and the build notes a passage out of order.

A new rig, role, sea state or purpose needs its name in the five languages first, under `rigs`,
`roles`, `seaStates` or `purposes` in the `logbook` block of `content/sailing.yml`.

### The route of a passage

`route` lists points of `content/logbook-points.yml`, written exactly as they are named there:

```yaml
  route: [Paros]                           # a cruise: one point, its home port, where the map draws a disc
  route: [Lavrio, Agia Anna]               # a passage: its departure and its arrival
  route: [Syros, south of Syros, Aegina]   # with a waypoint between them
```

The build finds the way by sea from each point to the next, round the capes and through the
straits. When the usual track is not the shortest one, put a waypoint between the ports, such as
`south of Syros` above. A round trip with stops, such as `[Syros, Naxos, Amorgos, Syros]`, is
drawn as a loop. Finding a new route takes a moment; the build keeps it in `.cache/` for the next
time.

If a passage's logged miles are well short of its route by sea, the build prints a note: a point
is probably wrong. A note does not stop the build.

### `content/logbook-points.yml`

The ports, cruising grounds and waypoints of the map, each named once with its latitude and
longitude in decimal degrees:

```yaml
Syros: [37.44, 24.955]
south of Syros: [37.345, 24.88]
```

To find them, right-click the water just off the harbour in Google Maps: the first line of the menu
is the latitude and longitude; click it to copy it. The name is free; the routes of the logbook use
it as it is written here.

## What GitHub does with a change

Every push to `master` runs `.github/workflows/publish.yml`:

1. `npm run build` checks every file of `content/` and builds the site into `dist/`.
2. `npm run check` opens each profile in each language: no error in the browser's console, and no
   more than two A4 pages in print.
3. If both pass, `dist/` is published. Otherwise nothing is, and the site stays as it was.

"Run workflow" on the *Actions* tab publishes `master` again by hand.

**Once, on GitHub:** *Settings*, *Pages*, *Build and deployment*, *Source*: choose
**GitHub Actions**. Only the owner of the repository can change it.

## Changing the design

The page is `site/index.html`, styled by `site/css/site.css` and drawn by `site/js/app.js` from
the texts of `content/`. `npm start` rebuilds on every saved change in `site/` as well.

Before you push a change of design, check it at the widths of a phone and of a laptop, and run
`npm run check`: every profile must still print on two A4 pages, in every language.

The land of the map, `site/js/basemap.js`, comes from Natural Earth: `npm run basemap` makes it
again, should the map need to cover new seas.
