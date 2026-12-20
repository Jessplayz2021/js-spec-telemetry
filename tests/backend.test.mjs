// The backend object (lib/backend.mjs) end to end on made-up replays: the docs/api.md methods,
// watching, a missing folder, the database file, and a clean stop.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createBackend } from '../lib/backend.mjs';
import { openStore } from '../lib/store.mjs';
import { PARSER_VERSION } from '../lib/wrpl.js';
import { makeReplay, defaultPlayers, tempDir, fakeClock, quietLog, jsonSafe, START } from './fixtures.mjs';

const H = 3600;

/** A backend over `dir` with a hand-moved clock and no timers firing during the test. */
async function backendFor(t, dir, extra = {}) {
  const clock = extra.clock ?? fakeClock();
  const be = await createBackend({ dbFile: ':memory:', replaysDir: dir, now: clock.now, log: quietLog, watch: false, scanIntervalMs: 3_600_000, settleMs: 10_000, ...extra, clock: undefined });
  t.after(() => be.stop());
  await be.start();
  return { be, clock };
}

/** Rescans twice, 11 s apart: enough for finished files to be read. */
async function settle(be, clock) {
  await be.rescan();
  clock.advance(11_000);
  return be.rescan();
}

/** Writes a few made-up battles: two sessions, mixed modes, maps and results. */
async function writeBattles(dir) {
  const players = (score, gk, k = 0, d = 2) => {
    const p = defaultPlayers();
    p[0].stats = { kills: k, groundKills: gk, deaths: d, assists: 1, captureZone: 1, score };
    return p;
  };
  const list = [
    ['m1.wrpl', { startTime: START, players: players(1500, 3) }],
    ['m2.wrpl', { startTime: START + 900, players: players(3700, 9, 2, 3), status: 'fail', level: 'levels/avg_golden_quarry.bin', locName: 'missions/_Dom;golden_quarry/name' }],
    ['m3.wrpl', { startTime: START + 1800, players: players(800, 0, 4, 1), status: null, battleClass: 'ground_strike', level: 'levels/air_ladoga.bin', locName: 'missions/_GS;location/air_ladoga' }],
    ['m4.wrpl', { startTime: START + 30 * H, players: players(1200, 2), battleClass: 'air_ground_Conq', missionName: 'test_valley_Conq1' }],
  ];
  for (const [name, opts] of list) await fs.writeFile(path.join(dir, name), makeReplay(opts));
}

test('the backend answers every docs/api.md method with JSON-safe values', async (t) => {
  const dir = await tempDir(t);
  await writeBattles(dir);
  const { be, clock } = await backendFor(t, dir);
  assert.deepEqual(await be.rescan(), { imported: 0, skipped: 0, pending: 4, unchanged: 0 });
  clock.advance(11_000);
  assert.deepEqual(await be.rescan(), { imported: 4, skipped: 0, pending: 0, unchanged: 0 });
  clock.advance(H);

  const st = be.status();
  assert.deepEqual(Object.keys(st).sort(), ['battles', 'demo', 'firstBattle', 'folder', 'folderFound', 'lastBattle', 'lastScan', 'parserVersion', 'pending', 'skipped', 'watching'].sort());
  assert.equal(st.demo, false);
  assert.equal(st.folder, path.resolve(dir));
  assert.equal(st.folderFound, true);
  assert.equal(st.watching, true);
  assert.equal(st.battles, 4);
  assert.equal(st.pending, 0);
  assert.equal(st.parserVersion, PARSER_VERSION);
  assert.equal(st.firstBattle, START);
  assert.equal(st.lastBattle, START + 30 * H);

  const everything = {
    status: st,
    overviews: ['session', 'today', '7d', '30d', 'all'].map((range) => be.overview({ range })),
    matches: be.matches({}),
    detail: be.match(1),
    vehicles: be.vehicles({ range: 'all' }),
    exportRows: be.exportRows({ range: 'all' }),
    summary: be.summary(),
  };
  assert.deepEqual(jsonSafe(everything), []);
  assert.deepEqual(JSON.parse(JSON.stringify(everything)), everything);

  const all = be.overview({ range: 'all' });
  assert.equal(all.battles, 4);
  assert.equal(all.sessions.length, 2);
  assert.deepEqual(all.totals.kills, { air: 6, ground: 14, naval: 0, total: 20 });
  assert.equal(be.overview({ range: 'session' }).battles, 1);
  assert.equal(be.overview({}).range, '7d');
  assert.equal(be.overview({ range: 'nonsense' }).range, 'all');
  const rec = Object.fromEntries(all.records.map((r) => [r.key, r]));
  assert.equal(rec.kills.value, 11);
  assert.equal(rec.kills.map, 'Golden Quarry');
});

test('matches: newest first, searched and filtered, paged', async (t) => {
  const dir = await tempDir(t);
  await writeBattles(dir);
  const { be, clock } = await backendFor(t, dir);
  await settle(be, clock);
  const all = be.matches({});
  assert.equal(all.total, 4);
  assert.equal(all.limit, 50);
  assert.equal(all.offset, 0);
  assert.deepEqual(all.items.map((m) => m.file), ['m4.wrpl', 'm3.wrpl', 'm2.wrpl', 'm1.wrpl']);
  const row = all.items[2];
  assert.deepEqual(Object.keys(row).sort(), ['file', 'id', 'inSquad', 'level', 'lineup', 'map', 'me', 'mission', 'mode', 'modeLabel', 'players', 'result', 'startTime', 'team', 'timePlayed'].sort());
  assert.equal(row.map, 'Golden Quarry');
  assert.equal(row.me.kills.total, 11);

  assert.deepEqual(be.matches({ q: 'golden' }).items.map((m) => m.file), ['m2.wrpl']);
  assert.deepEqual(be.matches({ q: 'conq1' }).items.map((m) => m.file), ['m4.wrpl'], 'searches the mission');
  assert.deepEqual(be.matches({ q: 'm1.wrpl' }).items.map((m) => m.file), ['m1.wrpl'], 'searches the file name');
  assert.equal(be.matches({ q: '%' }).total, 0, 'LIKE wildcards are matched literally');
  assert.equal(be.matches({ q: 'm_.wrpl' }).total, 0, 'an underscore is an underscore');
  assert.deepEqual(be.matches({ mode: 'ground_strike' }).items.map((m) => m.file), ['m3.wrpl']);
  assert.deepEqual(be.matches({ map: 'Ladoga' }).items.map((m) => m.file), ['m3.wrpl']);
  assert.equal(be.matches({ map: 'ladoga' }).total, 0, 'map matches exactly');
  assert.deepEqual(be.matches({ result: 'fail' }).items.map((m) => m.file), ['m2.wrpl']);
  assert.deepEqual(be.matches({ result: 'none' }).items.map((m) => m.file), ['m3.wrpl']);
  assert.equal(be.matches({ result: 'success' }).total, 2);
  const page = be.matches({ limit: 2, offset: 1 });
  assert.deepEqual([page.total, page.limit, page.offset, page.items.map((m) => m.file)], [4, 2, 1, ['m3.wrpl', 'm2.wrpl']]);
  assert.equal(be.matches({ limit: 9999 }).limit, 200);
  assert.equal(be.matches({ limit: 0 }).limit, 1);
  assert.equal(be.matches({ q: "x' OR 1=1 --" }).total, 0);
});

test('match detail: your team first, players by score, other players\' names but no user ids', async (t) => {
  const dir = await tempDir(t);
  await fs.writeFile(path.join(dir, 'one.wrpl'), makeReplay());
  const { be, clock } = await backendFor(t, dir);
  await settle(be, clock);
  const id = be.matches({}).items[0].id;
  const d = be.match(id);
  assert.equal(d.match.id, id);
  assert.equal(d.match.timeLimit, 25);
  assert.equal(d.match.scoreLimit, 16000);
  assert.equal(d.match.environment, 'noon');
  assert.equal(d.match.weather, 'cloudy');
  assert.equal(d.match.gameVersion, 101000);
  assert.equal(d.match.inSquad, true);
  assert.equal(d.parserVersion, PARSER_VERSION);
  assert.equal(d.unknownParts, 14);
  assert.deepEqual(d.teams.map((x) => x.team), [1, 2]);
  assert.deepEqual(d.teams[0].players.map((p) => [p.name, p.isMe]), [['Test Pilot', true], ['Sample Mate', false]]);
  assert.deepEqual(d.teams[1].players.map((p) => p.name), ['Fake Rival', '=Formula Rival']);
  assert.deepEqual(Object.keys(d.teams[0].players[0]).sort(), ['assists', 'captures', 'clanTag', 'country', 'deaths', 'isMe', 'kills', 'name', 'rank', 'score', 'squadId'].sort());
  assert.equal(JSON.stringify(d).includes('10000003'), false, 'no user ids');
  assert.equal(d.teams[1].players[1].country, null);
  assert.deepEqual(jsonSafe(d), []);
  assert.equal(be.match(9999), null);
  assert.equal(be.match(0), null);
  assert.equal(be.match(-1), null);
  assert.equal(be.match(1.5), null);
  assert.equal(be.match('1'), null);
});

test('summary says nothing about other players', async (t) => {
  const dir = await tempDir(t);
  await fs.writeFile(path.join(dir, 'one.wrpl'), makeReplay());
  const { be, clock } = await backendFor(t, dir);
  assert.deepEqual(be.summary(), { app: 'JS SPEC // TELEMETRY', headline: 'No battles yet', items: [] });
  await settle(be, clock);
  const s = be.summary();
  assert.equal(s.app, 'JS SPEC // TELEMETRY');
  assert.equal(s.headline, 'Last battle: 5 kills, 2 deaths on Test Valley');
  const text = JSON.stringify(s);
  for (const p of defaultPlayers()) {
    assert.equal(text.includes(p.name), false);
    assert.equal(text.includes(p.id), false);
    if (p.clan) assert.equal(text.includes(p.clan), false);
  }
});

test('status lists skipped files newest first, at most 50', async (t) => {
  const dir = await tempDir(t);
  for (let k = 0; k < 55; k++) await fs.writeFile(path.join(dir, `bad-${String(k).padStart(2, '0')}.wrpl`), `made-up junk ${k}`);
  const { be, clock } = await backendFor(t, dir);
  await settle(be, clock);
  const st = be.status();
  assert.equal(st.skipped.length, 50);
  assert.deepEqual(Object.keys(st.skipped[0]).sort(), ['at', 'file', 'reason']);
  assert.ok(st.skipped.every((s, k) => k === 0 || st.skipped[k - 1].at >= s.at));
  assert.deepEqual(await be.rescan(), { imported: 0, skipped: 55, pending: 0, unchanged: 0 });
});

test('a missing folder is not an error: it starts working when the folder appears', async (t) => {
  const base = await tempDir(t);
  const dir = path.join(base, 'Replays');
  const { be, clock } = await backendFor(t, dir);
  let st = be.status();
  assert.equal(st.folderFound, false);
  assert.equal(st.watching, false);
  assert.equal(st.battles, 0);
  await fs.mkdir(dir);
  await fs.writeFile(path.join(dir, 'one.wrpl'), makeReplay());
  await settle(be, clock);
  st = be.status();
  assert.equal(st.folderFound, true);
  assert.equal(st.battles, 1);
});

test('the store reports its lifetime and closes the SQLite connection exactly once', () => {
  const store = openStore(':memory:');
  try {
    assert.equal(store.isOpen, true);
    assert.equal(store.counts().battles, 0);
  } finally {
    store.close();
  }
  assert.equal(store.isOpen, false);
  assert.throws(() => store.db.prepare('SELECT 1'), { code: 'ERR_INVALID_STATE' });
  store.close();
});

test('status works immediately after start without a replay folder', async (t) => {
  const be = await createBackend({ dbFile: ':memory:', replaysDir: null, watch: false });
  t.after(() => be.stop());
  assert.throws(() => be.status(), /not running/);
  await be.start();
  assert.equal(be.status().battles, 0);
  await be.stop();
  assert.throws(() => be.status(), /not running/);
});

test('the database keeps battles across restarts and does not read finished files again', async (t) => {
  const dir = await tempDir(t);
  const dbDir = await tempDir(t, 'telemetry-db-');
  const dbFile = path.join(dbDir, 'telemetry.db');
  await fs.writeFile(path.join(dir, 'one.wrpl'), makeReplay());
  const clock = fakeClock();
  const a = await createBackend({ dbFile, replaysDir: dir, now: clock.now, log: quietLog, watch: false });
  await a.start();
  clock.advance(11_000);
  await a.rescan();
  assert.equal(a.status().battles, 1);
  await a.stop();

  let reads = 0;
  const spy = { ...fs, readFile: (...x) => { reads++; return fs.readFile(...x); } };
  const b = await createBackend({ dbFile, replaysDir: dir, now: clock.now, log: quietLog, watch: false, fs: spy });
  await b.start();
  assert.equal(b.status().battles, 1);
  assert.deepEqual(await b.rescan(), { imported: 0, skipped: 0, pending: 0, unchanged: 1 });
  assert.equal(reads, 0);
  await b.stop();
});

test('a database from a newer TELEMETRY is refused rather than damaged', async (t) => {
  const dbDir = await tempDir(t, 'telemetry-db-');
  const dbFile = path.join(dbDir, 'telemetry.db');
  const a = await createBackend({ dbFile, log: quietLog });
  await a.start();
  await a.stop();
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(dbFile);
  db.prepare('UPDATE meta SET value = ? WHERE key = ?').run('999', 'schemaVersion');
  db.close();
  const b = await createBackend({ dbFile, log: quietLog });
  await assert.rejects(b.start(), /newer TELEMETRY/);
});

test('watching: a new replay is picked up without a manual rescan', async (t) => {
  const dir = await tempDir(t);
  const be = await createBackend({ dbFile: ':memory:', replaysDir: dir, log: quietLog, settleMs: 200, debounceMs: 50, scanIntervalMs: 3_600_000 });
  t.after(() => be.stop());
  await be.start();
  assert.equal(be.status().watching, true);
  await fs.writeFile(path.join(dir, 'new.wrpl'), makeReplay());
  const deadline = Date.now() + 10_000;
  while (be.status().battles < 1 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
  assert.equal(be.status().battles, 1);
});

test('the periodic scan is the safety net when watching is off', async (t) => {
  const dir = await tempDir(t);
  const be = await createBackend({ dbFile: ':memory:', replaysDir: dir, log: quietLog, watch: false, settleMs: 100, scanIntervalMs: 60 });
  t.after(() => be.stop());
  await be.start();
  await fs.writeFile(path.join(dir, 'new.wrpl'), makeReplay());
  const deadline = Date.now() + 10_000;
  while (be.status().battles < 1 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
  assert.equal(be.status().battles, 1);
});

test('stop() clears every timer and watcher and closes the database', async (t) => {
  const dir = await tempDir(t);
  await fs.writeFile(path.join(dir, 'one.wrpl'), makeReplay());
  const count = () => {
    const r = process.getActiveResourcesInfo();
    return { timers: r.filter((x) => x === 'Timeout').length, watchers: r.filter((x) => x === 'FSEventWrap').length };
  };
  const before = count();
  const be = await createBackend({ dbFile: ':memory:', replaysDir: dir, log: quietLog });
  await be.start();
  const during = count();
  assert.ok(during.timers > before.timers, 'a scan timer is running');
  assert.ok(during.watchers > before.watchers, 'the folder is watched');
  await be.stop();
  assert.deepEqual(count(), before);
  assert.throws(() => be.status(), /not running/);
  await be.stop(); // twice is fine
});

test('one battle per start time and recorder, even across two folders\' worth of copies', async (t) => {
  const dir = await tempDir(t);
  const bytes = makeReplay();
  await fs.writeFile(path.join(dir, 'a.wrpl'), bytes);
  await fs.writeFile(path.join(dir, 'b.wrpl'), bytes);
  await fs.writeFile(path.join(dir, 'c.wrpl'), makeReplay({ pad: 3 }));
  const { be, clock } = await backendFor(t, dir);
  const r = await settle(be, clock);
  assert.deepEqual(r, { imported: 1, skipped: 2, pending: 0, unchanged: 0 });
  assert.equal(be.status().battles, 1);
});
