# JS SPEC // TELEMETRY: the backend interface and the HTTP API

TELEMETRY watches War Thunder's replay folder (read-only), reads each finished replay with the
shared parser (`lib/wrpl.js`, an unchanged copy of js-spec-convert's `public/convert/wrpl.js`),
keeps the results in a local SQLite database (`data/telemetry.db`, `node:sqlite`), and shows
your statistics. Post-match only, offline: it never touches the game, its process or the network.

Three layers, each with its own tests:

1. **`lib/backend.mjs`**: `createBackend(options)` returns the object below. It owns the
   database, the importer, the watcher and the statistics. No HTTP in it.
2. **`server.mjs`**: the HTTP server. It checks who's asking (the family's host gate), parses
   query strings, calls the backend and sends JSON. No SQL and no statistics in it.
3. **`public/`**: the page. It only talks to the HTTP API below.

## Ground rules for every number

- **Only verified fields.** Everything comes from fields `docs/wrpl-format.md` (in
  js-spec-convert) marks verified. Nothing is inferred: no accuracy, no missed shots, no
  rewards, no "nuke" eligibility, and no per-vehicle kills (the event stream isn't decoded, so
  which vehicle got which kill is unknown).
- **The result is the replay's own `status`**: `success`, `fail`, or `null` when the replay
  doesn't record one (38 of 101 real replays). Its exact meaning isn't confirmed, so the page
  always labels it "as the replay records it" and counts `null` as "not recorded", never as a loss.
- **"Me"** is the player whose `isAuthor` is true (the replay's recorder, matched by `meta.authorUserId`).
- **Kills.** The results give separate counters. The backend exposes the raw counters plus
  `kills.air`, `kills.ground`, `kills.naval` and `kills.total`. Which raw counters make up
  each is decided by the backend author **after checking real replays** (see "Kill counters"),
  and documented there. Until then the page shows the raw counters by their game names.
- **Time** is stored as Unix seconds (UTC). "Today" and day boundaries use the UK's time zone
  (`Europe/London`). Durations are seconds.
- **A session** is a run of battles where each starts within **45 minutes** of the previous
  one ending (start + timePlayed). "Last session" is the most recent such run.

## Kill counters

| Kills field | Raw counters | |
|---|---|---|
| `kills.air` | `kills` | aircraft flown by players |
| `kills.ground` | `groundKills` | ground vehicles driven by players |
| `kills.naval` | `navalKills` | ships sailed by players (0 in every replay checked) |
| `kills.total` | `kills + groundKills + navalKills` | used for K/D, records, trends and the summary |

Not counted, but kept in `raw` under the game's names: `aiKills`, `aiGroundKills`,
`aiNavalKills` (AI-controlled targets), `humanKills` (0 for all 3,520 player entries checked, so
its meaning is unknown) and `teamKills` (friendly fire). The code is `killsOf` in `lib/stats.mjs`.

**How it was checked** (December 2026, the owner's 101 replays, 3,520 player entries; counters
and counts only, nothing personal):

- **Player kills balance player deaths.** Summed over everyone in a battle,
  `kills + groundKills + navalKills` divided by `deaths` was 0.97 to 1.24 in the 87 tank
  battles (median 1.03) and 0.50 to 1.04 in the 13 air battles (median 0.86: in the air a crash
  is a death nobody gets a kill for). So those three count player vehicles destroyed and nothing
  else.
- **`kills` is air, `groundKills` is ground.** In tank battles nearly every kill is in
  `groundKills`, with a few in `kills` (aircraft shot down by tanks, anti-aircraft vehicles and
  players who spawned planes); in air battles `groundKills` was always 0.
- **The AI counters are separate, not part of the others.** `aiGroundKills` was larger than
  `groundKills` for 15 players and `aiKills` larger than `kills` for 3, so they aren't subsets;
  and AI targets have no `deaths` to balance them. They only appear in air modes with AI
  targets (`ground_strike`, `air_conq`, at most a few per battle for the owner). Leaving them
  out keeps K/D honest (player kills over player deaths). If they should count, they can be
  added in `killsOf` without re-reading any replay.
- **The remembered 11-kill Golden Quarry battle isn't in the folder.** None of the 101 replays
  is on Golden Quarry (`replays.wdb` lists one more replay whose file is gone; it may have been
  that one). Two replays give exactly 11 with this mapping: a Northern Valley ground domination
  (0 air + 11 ground) and a Soviet Range ground domination (2 air + 9 ground). Their AI counters
  are 0, so any reading that includes the AI counters gives 11 too; the fixture can't tell those
  readings apart. **When a Golden Quarry replay turns up, check it against this table.**

The optional real-folder test (`TELEMETRY_REAL_REPLAYS=<folder>`, `tests/importer-real.test.mjs`)
re-checks the balance (median of `kills.total` over `deaths` per battle between 0.9 and 1.15)
and prints only counts.

## Ranges

`range` is one of `session` (last session), `today`, `7d`, `30d`, `all`. Anything else is a 400.

## The backend object

```js
const backend = await createBackend({
  dbFile,        // path to the SQLite file ('data/telemetry.db'); ':memory:' in tests
  replaysDir,    // the replay folder; null = don't watch (demo, tests)
  demo = false,  // true: fill an in-memory database with made-up battles (lib/demo.mjs)
  now = () => Date.now(),
  log = console,
});
await backend.start();     // opens the database, scans once, starts watching (if replaysDir)
await backend.stop();      // stops watching, closes the database

backend.status()                      // -> Status
backend.overview({ range })           // -> Overview
backend.matches({ q, mode, map, result, limit, offset })  // -> MatchList (result: '' | 'success' | 'fail' | 'none'; strings already trimmed)
backend.match(id)                     // -> MatchDetail | null
backend.vehicles({ range })           // -> Vehicles
backend.exportRows({ range })         // -> [ExportRow] (for CSV and JSON downloads)
backend.summary()                     // -> Summary (the hub's widget)
await backend.rescan()                // -> { imported, skipped, pending, unchanged }
```

Every method returns plain JSON-safe values (no `undefined`, no `NaN`: use `null`).

## HTTP API

All on `127.0.0.1:4195` (demo `4205`). Everything under `/api/` except `/api/summary` needs
the header `x-telemetry: 1` and no cross-site `Sec-Fetch-Site`; everything except
`/api/summary` and `/api/session` also needs the session token from `GET /api/session` in
`x-telemetry-token` (a 403 with `code: 'session'` means TELEMETRY restarted: reload). The one
write, `POST /api/rescan`, also needs a JSON `Content-Type` (body `{}`), the page's own `Origin`
and `Sec-Fetch-Site: same-origin`. The phone (over Tailscale) is read-only: a 403 with
`code: 'read-only'`. Errors are `{ error, code? }`.

| Method and path | Returns |
|---|---|
| `GET /health` | `{ ok: true, app, version, demo }` |
| `GET /api/summary` | Summary |
| `GET /api/session` | `{ app, version, demo, token, from: 'pc' \| 'phone', canWrite }` |
| `GET /api/status` | Status |
| `GET /api/overview?range=` | Overview (`range` default `7d`) |
| `GET /api/matches?q=&mode=&map=&result=&limit=&offset=` | MatchList, newest first. `q` searches map, mission and file; `mode` and `map` match exactly; `result` is `success`, `fail` or `none` (not recorded); `limit` 1-200, default 50 |
| `GET /api/matches/<id>` | MatchDetail, or 404 |
| `GET /api/vehicles?range=` | Vehicles (`range` default `all`) |
| `GET /api/export?format=csv\|json&range=` | A download (`Content-Disposition: attachment`), `range` default `all`. The server writes the CSV from `exportRows` |
| `POST /api/rescan` | `{ imported, skipped, pending, unchanged }`; 409 `code: 'demo'` in the demo |

## Shapes

```ts
type Kills = { air: number, ground: number, naval: number, total: number }

// Your numbers in one battle. `raw` is the game's own 16 counters, by their game names.
type MyStats = {
  score: number, kills: Kills, assists: number, deaths: number,
  captures: number,            // captureZone
  raw: { [gameName: string]: number },
}

type MatchRow = {
  id: number,                  // database id
  startTime: number,           // Unix seconds
  file: string,                // the replay's file name (no folder)
  map: string,                 // a readable map name (locName if it's readable text, else from level)
  level: string,               // meta.level
  mode: string,                // meta.battleClass, e.g. 'air_ground_Dom'
  modeLabel: string,           // readable: 'Ground domination' etc.; unknown keys are tidied, never guessed
  mission: string,             // meta.missionName
  timePlayed: number | null,   // seconds
  result: 'success' | 'fail' | null,
  team: number | null,
  inSquad: boolean,
  players: number,             // how many player blocks
  me: MyStats | null,          // null if no author entry (shouldn't happen)
  lineup: Array<{ vehicle: string, label: string, type: string | null, rank: number | null }>,
}

type Overview = {
  range: string, label: string,              // 'Last session', 'Today', 'Last 7 days', ...
  from: number | null, to: number | null,    // Unix seconds of the first and last battle in range
  battles: number, timePlayed: number,
  totals: { score: number, kills: Kills, assists: number, deaths: number, captures: number },
  perBattle: { score: number | null, kills: number | null, deaths: number | null, assists: number | null },
  kd: number | null,                          // kills.total / deaths; null when deaths is 0
  results: { success: number, fail: number, notRecorded: number },
  recordsSkipped: number,                     // battles left out of records: more than 32 players (the 64-player
                                              // night battles, whose scores run far higher). They count everywhere else
  // Record labels say 'in one battle' (e.g. 'Best score in one battle'); 'Longest battle' needs no help.
  records: Array<{ key: string, label: string, unit: 'count' | 'seconds', value: number, matchId: number, startTime: number, map: string,
                   inRange?: { value: number, matchId: number, startTime: number, map: string } }>,
                                              // always over ALL battles, whatever the range: best score, most
                                              // kills, most ground kills, most air kills, most assists, most
                                              // captures, longest battle. inRange: only when range isn't 'all'
                                              // and the best inside the range is a smaller one. When most kills
                                              // and most air (or ground) kills are the same battle and number,
                                              // only 'kills' is sent, labelled 'Most kills in one battle, all air' (or ground)
  trend: Array<{ matchId: number, startTime: number, map: string, score: number, kills: number, deaths: number }>,
                                              // chronological, at most the last 200 in range
  byMode: Array<{ mode: string, label: string, battles: number, kills: number, deaths: number, score: number }>,
  byMap: Array<{ map: string, battles: number, kills: number, deaths: number, score: number }>,
  sessions: Array<{ from: number, to: number, battles: number, kills: number, deaths: number, score: number,
                    bestScore: number | null, avgScore: number | null, report: SessionReport }>,
                                              // kills, deaths, score: totals for the session; bestScore: your
                                              // best single battle; avgScore: score / your battles, rounded
                                              // most recent first, at most 10, whatever the range
  empty: boolean,                             // true when no battles in range
}

// Totals in this report are null if any battle lacks a required field.
// Rates are rounded to 2 decimal places. K/D is null at zero deaths.
// Results count every battle and describe only the replay's recorded status.
type SessionReport = {
  settled: boolean | null, // > 45 minutes since the last end, null if duration unknown
  played: number | null,   // sum of battle durations in seconds
  results: { success: number, fail: number, notRecorded: number },
  kills: number | null, deaths: number | null, assists: number | null, captures: number | null,
  kd: number | null, killsPerBattle: number | null, scorePerBattle: number | null, assistsPerBattle: number | null,
}

type MatchList = { total: number, limit: number, offset: number, items: MatchRow[] }

type MatchDetail = {
  match: MatchRow & { timeLimit: number | null /* minutes */, scoreLimit: number | null, environment: string | null, weather: string | null, gameVersion: number | null },
  teams: Array<{ team: number | null, players: Array<{
    name: string, clanTag: string, isMe: boolean, squadId: number | null,
    country: string | null, rank: number | null,
    score: number, kills: Kills, assists: number, deaths: number, captures: number,
  }> }>,                                       // your team first; players by score, highest first
  parserVersion: string,
  unknownParts: number,                        // how many parts of the file the parser didn't understand
}

type Vehicles = {
  range: string, label: string,
  note: string,   // always: "Battles where this vehicle was in your line-up. The replay doesn't say which vehicle made each kill."
  items: Array<{ vehicle: string, label: string, type: string | null, battles: number,
                 lastSeen: number, score: number, kills: number, deaths: number }>,   // by battles, most first
}

type Status = {
  demo: boolean,
  folder: string | null, folderFound: boolean, watching: boolean,
  lastScan: number | null,                     // Unix seconds
  battles: number,                             // imported
  pending: number,                             // seen but not finished being written yet
  skipped: Array<{ file: string, reason: string, at: number }>,   // couldn't be read, newest first, at most 50
  parserVersion: string,
  firstBattle: number | null, lastBattle: number | null,
}

type ExportRow = { // flat, stable column order
  startTime: string,   // ISO 8601
  file, map, mode, mission, result, timePlayed, team, inSquad,
  score, killsTotal, killsAir, killsGround, killsNaval, assists, deaths, captures,
  lineup: string,      // vehicle ids joined with ' | '
}

type Summary = {      // for the hub; nothing about other players
  app: 'JS SPEC // TELEMETRY',
  headline: string,   // e.g. 'Last battle: 6 kills, 1 death on Golden Quarry' or 'No battles yet'
  items: Array<{ label: string, value: string }>,   // e.g. Today: '5 battles', K/D (7 days): '1.4', Battles: '101'
}
```

## Importing, safely

- **Read-only.** The replay folder is only ever listed, stat'ed and read (`fs.readFile`).
  Nothing is written, renamed or locked there.
- **Only finished files.** A replay is read once its size and modification time haven't
  changed between two scans at least 10 seconds apart; until then it's `pending`. A file the
  parser refuses as `truncated` or `no-results` stays pending (it may still be being written)
  and is retried when it changes; after 24 hours unchanged it's moved to `skipped`.
- **No duplicates.** A replay is stored once per `(meta.startTime, meta.authorUserId)` and
  per file content (SHA-256): a copy or a renamed file isn't imported twice.
- **Parser upgrades.** The parser version is stored with every battle. When `lib/wrpl.js`
  changes version, battles whose file is still there are re-read; ones whose file is gone are kept.
- **Limits.** Files over 64 MB are skipped with a reason. One scan reads files one at a time.
