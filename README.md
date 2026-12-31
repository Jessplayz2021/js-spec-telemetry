# JS SPEC // TELEMETRY

> After the battle, never during.

Your War Thunder numbers, read from the game's own replay files once each battle is over: kills
(air, ground, naval), deaths, K/D, score, sessions, records, maps, modes and the vehicles you
took. Local and offline: TELEMETRY only ever **reads** the replay folder. It never touches the
game, its process, its memory or the network, and nothing leaves this PC.

Part of the JS Spec family. No npm packages: plain Node with its built-in SQLite (`node:sqlite`).

## Run it

Needs [Node.js](https://nodejs.org/) 22.13 or newer.

- Double-click `START-TELEMETRY.bat`, or `npm start`, then open http://127.0.0.1:4195.
- `npm run demo`: made-up battles on http://127.0.0.1:4205, nothing real is read.

Leave the window open while you play. Each replay is read once the game has finished writing it
(its size and time haven't changed for 10 seconds), so a battle shows up a few seconds after you
leave it.

TELEMETRY can only read battles the game saved, so keep the game's automatic replay saving on.

## Settings

| Setting | Default | |
|---|---|---|
| `TELEMETRY_REPLAYS` | `%LOCALAPPDATA%\WarThunder\Replays` | the replay folder (read-only) |
| `TELEMETRY_DB` | `data\telemetry.db` in this folder | your battles; `data/` is never committed |
| `PORT` | 4195 (demo 4205) | always on 127.0.0.1 only |
| `TELEMETRY_DEMO=1` | off | same as `--demo` |

**[Back up and restore your battles](docs/recovery.md)** before changing PCs or updating.
SQLite can keep recent battles in a separate log. Copying just the open database can
miss those battles, and the game may already have removed the original replays.

## What it shows

| View | |
|---|---|
| **Overview** | Last session, today, 7 days, 30 days or all: battles, time played, K/D, kills and score per battle, results as the replay records them, a trend of every battle, records, recent sessions, by mode and by map |
| **Battles** | Every battle, newest first, with search and filters (mode, map, result) |
| **Battle** | Your numbers (kills split air/ground/naval, assists, deaths, captures, score, and every raw counter by its game name), your line-up and both teams |
| **Vehicles** | Battles each vehicle was in your line-up, with the totals from those battles |
| **Status** | The folder, what's been read, anything waiting or skipped and why, Rescan, and CSV/JSON export |

### The look

Gun camera film: a frame for each battle, a soundtrack for your scores, and a red pencil ring on the
ones to keep. **The pictures are drawings chosen to suit each battle (its mode, map and kills), not
footage**, and vehicle silhouettes show the kind of vehicle, not that exact one. Everything on the
film is also there in words, and as tables.

- `public/film.js` bends the film, `scenes.js` draws the frames, `silhouettes.js` the spotter cards
  and `soundtrack.js` the score chart. Nothing is loaded from another site.
- The fonts are in `public/fonts/` with their licences in `LICENCES.txt`: Antonio, Karla and Patrick
  Hand (SIL Open Font License), Permanent Marker (Apache 2.0).

### Session reports

Open **Overview** for an automatic report on the latest session. The selector can revisit the last ten sessions independently of the date range. Each report compares your score, kills and assists per battle and your K/D with the session immediately before it in that list. Changes are differences between the displayed figures. A dash means the replays lack a required counter, or you had zero deaths for K/D. Sessions include every battle size, so large games may skew a comparison.

A session stays provisional until more than 45 minutes have passed since the last recorded end. Unknown play time leaves completion unknown. A later import can change the grouping. The visible Overview checks once a minute and also refreshes when you return to it. **Download report (.txt)** saves the selected summary locally with UK times, without player names, replay filenames or IDs. Demo exports are labelled. No reports are sent or saved automatically.

### Honest numbers

- Everything comes from fields the shared parser has verified (`docs/api.md`, "Ground rules").
- **Nothing is guessed:** no accuracy, no shots, no rewards, and **no kills per vehicle**. The
  replay's event stream isn't decoded, so which vehicle made each kill is unknown; the Vehicles
  view says "battles it was in your line-up" for that reason.
- **Win/Lost is the replay's own `status`.** Its exact meaning isn't confirmed, so it's always
  shown "as the replay records it"; a battle with no status counts as "not recorded", never as
  a loss.
- **Kills** are `kills` (air) + `groundKills` + `navalKills`; the AI counters are kept but not
  counted. How that was checked: `docs/api.md`, "Kill counters".

## How it's kept safe

- **Read-only replays.** The importer only lists, checks and reads files in the replay folder
  (a test fails if it ever writes, renames or deletes there). Files over 64 MB, damaged or cut-off
  files are skipped with a reason; one bad file never stops a scan.
- **No duplicates:** a battle is stored once per replay content (SHA-256) and per
  (start time, recorder), so copies and renamed files aren't counted twice.
- **127.0.0.1 only**, with the family's host gate: the right `Host`, a loopback connection, no
  proxy headers. From the phone: Tailscale Serve with an allowed login (`lib/remote.mjs`); the
  phone is read-only.
- **Every API read** needs the app header and this run's session token; the one write
  (Rescan) also needs JSON, the page's own `Origin` and `Sec-Fetch-Site: same-origin`.
- Strict CSP (scripts, styles and requests only from TELEMETRY itself), no `innerHTML`, every
  SQL value is a parameter, and the CSV export defuses spreadsheet formulas.
- **Other players.** Replays include everyone's names; they're shown only on this PC, on a
  battle's page. Their user ids aren't stored, and the hub's widget never mentions anyone else.

## One parser, shared with CONVERT

`lib/wrpl.js` is an unchanged copy of js-spec-convert's `public/convert/wrpl.js` (IDM #180: one
parser, not two implementations). A test checks its hash. To update it, fix the parser in
CONVERT, then run `npm run sync-parser` and change `WRPL_SHA256` in `tests/parser.test.mjs`.
When the parser's version changes, battles whose replay is still there are re-read.

## Hub

Add to the hub's `apps.json`:

```json
{
  "id": "telemetry",
  "name": "JS SPEC // TELEMETRY",
  "short": "Telemetry",
  "tag": "War Thunder stats",
  "description": "Your War Thunder battles, read from the game's replays after each match.",
  "about": "K/D, kills, sessions, records, maps and vehicles from your own replays. Read-only and offline: it never touches the game.",
  "icon": "app",
  "accent": "#fb923c",
  "folder": "../js-spec-telemetry",
  "start": "node server.mjs",
  "requires": "server.mjs",
  "launcher": "START-TELEMETRY.bat",
  "url": "http://127.0.0.1:4195/",
  "health": "/health",
  "summary": { "path": "/api/summary", "kind": "generic" },
  "widget": { "path": "/api/summary", "kind": "generic" }
}
```

`GET /api/summary` gives the headline (your last battle) and Today, Last session, K/D (7 days)
and Battles, with nothing about other players.

## Developing

- `npm test` runs every test (no real replays needed: fixtures are synthetic).
- When changing SQLite handling, run `node --test tests/backend.test.mjs` with Node 22.13
  and a current release. Node 22.13 and 22.14 lack `DatabaseSync.isOpen`, so the store
  tracks when it closes the connection. Use `store.close()` to release it.
- `TELEMETRY_REAL_REPLAYS=<folder> npm test` also imports a real folder into memory and checks
  only aggregates (it prints counts, never names).
- `docs/api.md` is the contract between the backend (`lib/backend.mjs`), the server
  (`server.mjs`) and the page (`public/`).
- Never commit replays (`*.wrpl`, `*.wdb`) or `data/`: `.gitignore` refuses them, and replays
  hold other players' names and chat.

## Licence

MIT.
