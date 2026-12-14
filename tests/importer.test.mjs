// The importer (lib/importer.mjs) on made-up replays in a temp folder: finished files only,
// retries, give-up, duplicates, parser upgrades, limits, and read-only access to the folder.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { openStore } from '../lib/store.mjs';
import { scanFolder, normalize, MAX_BYTES, SETTLE_MS, GIVE_UP_MS } from '../lib/importer.mjs';
import { PARSER_VERSION, parseReplay } from '../lib/wrpl.js';
import { makeReplay, defaultPlayers, tempDir, fakeClock, quietLog, START, AUTHOR_ID } from './fixtures.mjs';

/** A store and a scan function over `dir` with a hand-moved clock. */
function setup(t, dir, extra = {}) {
  const store = openStore(':memory:');
  t.after(() => store.close());
  const clock = fakeClock();
  const scan = () => scanFolder({ store, dir, nowMs: clock.now, log: quietLog, ...extra });
  return { store, clock, scan };
}

/** Two scans far enough apart for a finished file to be read. */
async function settle(clock, scan) {
  await scan();
  clock.advance(SETTLE_MS + 1);
  return scan();
}

/** Sets a file's modification time (so a rewrite always looks like a change). */
async function touch(file, ms) {
  const d = new Date(ms);
  await fs.utimes(file, d, d);
}

test('the limits are the documented ones', () => {
  assert.equal(MAX_BYTES, 64 * 1024 * 1024);
  assert.equal(SETTLE_MS, 10_000);
  assert.equal(GIVE_UP_MS, 24 * 60 * 60 * 1000);
});

test('normalize keeps only what the shapes need: me, line-up, roster without user ids', async () => {
  const parsed = await parseReplay(makeReplay());
  const rec = normalize(parsed, { file: 'made-up.wrpl', sha256: 'x'.repeat(64), importedAt: 1 });
  assert.equal(rec.startTime, START);
  assert.equal(rec.authorUserId, AUTHOR_ID);
  assert.equal(rec.map, 'Test Valley');
  assert.equal(rec.mode, 'air_ground_Dom');
  assert.equal(rec.result, 'success');
  assert.equal(rec.team, 1);
  assert.equal(rec.inSquad, true, 'a teammate shares the squad id');
  assert.equal(rec.players, 4);
  assert.equal(rec.gameVersion, 101000);
  assert.equal(rec.parserVersion, PARSER_VERSION);
  assert.equal(rec.me.raw.groundKills, 4);
  assert.deepEqual(rec.lineup, [{ vehicle: 'test_tank_a', type: 'tank', rank: 7 }, { vehicle: 'test_tank_b', type: 'tank', rank: 7 }, { vehicle: 'test_spaa_c', type: 'SPAA', rank: 6 }]);
  assert.equal(rec.roster.length, 4);
  assert.equal(JSON.stringify(rec.roster).includes('10000002'), false, 'other players\' user ids are not kept');
  assert.deepEqual(Object.keys(rec.roster[0]).sort(), ['clanTag', 'country', 'isMe', 'name', 'rank', 'raw', 'squadId', 'team']);
  assert.equal(rec.roster[3].country, null);

  const solo = defaultPlayers();
  solo[1].squad = 1002;
  const r2 = normalize(await parseReplay(makeReplay({ players: solo, status: null, timePlayed: null })), { file: 'x', sha256: 'y', importedAt: 1 });
  assert.equal(r2.inSquad, false);
  assert.equal(r2.result, null);
  assert.equal(r2.timePlayed, null);
  const r3 = normalize(await parseReplay(makeReplay({ authorUserId: '99999999' })), { file: 'x', sha256: 'y', importedAt: 1 });
  assert.equal(r3.me, null);
  assert.equal(r3.team, null);
  assert.deepEqual(r3.lineup, []);
  const r4 = normalize(await parseReplay(makeReplay({ status: 'draw-ish' })), { file: 'x', sha256: 'y', importedAt: 1 });
  assert.equal(r4.result, null, 'only success and fail are results');
});

test('a replay is pending until its size and time stay the same across two scans 10 s apart', async (t) => {
  const dir = await tempDir(t);
  const { store, clock, scan } = setup(t, dir);
  await fs.writeFile(path.join(dir, 'one.wrpl'), makeReplay());
  assert.deepEqual(await scan(), { folderFound: true, imported: 0, skipped: 0, pending: 1, unchanged: 0, waiting: true });
  clock.advance(5000);
  assert.equal((await scan()).pending, 1, 'not yet 10 seconds');
  clock.advance(5001);
  const r = await scan();
  assert.equal(r.imported, 1);
  assert.equal(r.pending, 0);
  assert.equal(store.counts().battles, 1);
  clock.advance(60_000);
  assert.deepEqual(await scan(), { folderFound: true, imported: 0, skipped: 0, pending: 0, unchanged: 1, waiting: false });
  assert.equal(Number(store.getMeta('lastScan')), Math.floor(clock.now() / 1000));
});

test('a file that changes between scans starts waiting again', async (t) => {
  const dir = await tempDir(t);
  const { store, clock, scan } = setup(t, dir);
  const file = path.join(dir, 'growing.wrpl');
  const full = makeReplay();
  await fs.writeFile(file, full.subarray(0, 2000));
  await scan();
  clock.advance(SETTLE_MS + 1);
  await fs.writeFile(file, full.subarray(0, 4000));
  assert.equal((await scan()).pending, 1);
  clock.advance(SETTLE_MS + 1);
  await fs.writeFile(file, full);
  await touch(file, Date.now() + 5000);
  assert.equal((await scan()).pending, 1);
  clock.advance(SETTLE_MS + 1);
  assert.equal((await scan()).imported, 1);
  assert.equal(store.counts().battles, 1);
});

test('unfinished replays (truncated, no results) stay pending, are not re-read until they change, and are skipped after 24 hours', async (t) => {
  const dir = await tempDir(t);
  let reads = 0;
  const spy = { ...fs, readFile: (...a) => { reads++; return fs.readFile(...a); } };
  const { store, clock, scan } = setup(t, dir, { fs: spy });
  const cut = path.join(dir, 'cut.wrpl');
  const open = path.join(dir, 'open.wrpl');
  await fs.writeFile(cut, makeReplay().subarray(0, 1000)); // header cut short
  await fs.writeFile(open, makeReplay({ noResults: true, startTime: START + 5000 }));
  const r = await settle(clock, scan);
  assert.equal(r.pending, 2);
  assert.equal(reads, 2);
  clock.advance(60 * 60 * 1000);
  assert.equal((await scan()).pending, 2);
  assert.equal(reads, 2, 'unchanged unfinished files are not read again');

  // The game finishes writing one of them: it's read again and imported.
  await fs.writeFile(open, makeReplay({ startTime: START + 5000 }));
  await touch(open, Date.now() + 10_000);
  const r2 = await settle(clock, scan);
  assert.equal(r2.imported, 1);

  clock.advance(GIVE_UP_MS);
  const r3 = await scan();
  assert.equal(r3.skipped, 1);
  assert.equal(r3.pending, 0);
  const [sk] = store.skipped();
  assert.equal(sk.file, 'cut.wrpl');
  assert.match(sk.reason, /^Still unfinished after 24 hours/);
  assert.equal(sk.at, Math.floor(clock.now() / 1000));
});

test('damaged files are skipped with a reason; one bad file never stops the scan', async (t) => {
  const dir = await tempDir(t);
  const failing = { ...fs, readFile: (p, ...a) => (path.basename(p) === 'locked.wrpl' ? Promise.reject(Object.assign(new Error('nope'), { code: 'EIO' })) : fs.readFile(p, ...a)) };
  const { store, clock, scan } = setup(t, dir, { fs: failing });
  await fs.writeFile(path.join(dir, 'a-good.wrpl'), makeReplay());
  await fs.writeFile(path.join(dir, 'b-not-a-replay.wrpl'), 'hello, this is text');
  const bad = makeReplay({ startTime: START + 100 });
  bad[0x2ec] ^= 0x7f; // settings size wrong
  await fs.writeFile(path.join(dir, 'c-damaged.wrpl'), bad);
  await fs.writeFile(path.join(dir, 'locked.wrpl'), makeReplay({ startTime: START + 200 }));
  await fs.writeFile(path.join(dir, 'z-good.wrpl'), makeReplay({ startTime: START + 9000 }));
  await fs.writeFile(path.join(dir, 'empty.wrpl'), '');
  const r = await settle(clock, scan);
  assert.equal(r.imported, 2);
  assert.equal(r.skipped, 3);
  assert.equal(r.pending, 1, 'an empty file may still be being written');
  const reasons = Object.fromEntries(store.skipped().map((s) => [s.file, s.reason]));
  assert.match(reasons['b-not-a-replay.wrpl'], /isn't a War Thunder replay/);
  assert.match(reasons['c-damaged.wrpl'], /damaged|cut short/);
  assert.match(reasons['locked.wrpl'], /Couldn't be read \(EIO\)/);
  for (const s of store.skipped()) assert.ok(s.reason.length < 200);
});

test('a file the game still has open (EBUSY) is tried again on the next scan', async (t) => {
  const dir = await tempDir(t);
  let busy = true;
  const flaky = { ...fs, readFile: (...a) => (busy ? Promise.reject(Object.assign(new Error('busy'), { code: 'EBUSY' })) : fs.readFile(...a)) };
  const { clock, scan } = setup(t, dir, { fs: flaky });
  await fs.writeFile(path.join(dir, 'one.wrpl'), makeReplay());
  assert.equal((await settle(clock, scan)).pending, 1);
  busy = false;
  assert.equal((await scan()).imported, 1);
});

test('only *.wrpl files directly in the folder; the index, other files and subfolders are ignored', async (t) => {
  const dir = await tempDir(t);
  const { store, clock, scan } = setup(t, dir);
  await fs.writeFile(path.join(dir, 'replays.wdb'), Buffer.from([1, 0, 0, 0, 0, 0]));
  await fs.writeFile(path.join(dir, 'notes.txt'), 'made-up notes');
  await fs.writeFile(path.join(dir, 'one.WRPL'), makeReplay());
  await fs.mkdir(path.join(dir, 'old'));
  await fs.writeFile(path.join(dir, 'old', 'two.wrpl'), makeReplay({ startTime: START + 7000 }));
  await fs.mkdir(path.join(dir, 'folder.wrpl'));
  const r = await settle(clock, scan);
  assert.deepEqual([r.imported, r.skipped, r.pending, r.unchanged], [1, 0, 0, 0]);
  assert.deepEqual(store.files().map((f) => f.name), ['one.WRPL']);
});

test('files over the size limit are skipped with a reason, without being read', async (t) => {
  const dir = await tempDir(t);
  let reads = 0;
  const spy = { ...fs, readFile: (...a) => { reads++; return fs.readFile(...a); } };
  const { store, clock, scan } = setup(t, dir, { fs: spy, maxBytes: 1024 * 1024 });
  await fs.writeFile(path.join(dir, 'huge.wrpl'), Buffer.alloc(1024 * 1024 + 1));
  const r = await settle(clock, scan);
  assert.equal(r.skipped, 1);
  assert.equal(reads, 0);
  assert.match(store.skipped()[0].reason, /Bigger than 1 MB/);
});

test('no duplicates: a copy is skipped, a renamed file keeps its battle, the same battle from other bytes is skipped', async (t) => {
  const dir = await tempDir(t);
  const { store, clock, scan } = setup(t, dir);
  const bytes = makeReplay();
  await fs.writeFile(path.join(dir, 'a.wrpl'), bytes);
  await settle(clock, scan);
  const [first] = store.allBattles();

  await fs.writeFile(path.join(dir, 'a-copy.wrpl'), bytes);
  const r = await settle(clock, scan);
  assert.equal(r.skipped, 1);
  assert.equal(store.counts().battles, 1);
  assert.match(store.skipped()[0].reason, /copy of a battle/);

  // Same start time and recorder, different bytes (another copy of the same battle).
  await fs.writeFile(path.join(dir, 'a-again.wrpl'), makeReplay({ pad: 7 }));
  const r2 = await settle(clock, scan);
  assert.equal(r2.skipped, 2);
  assert.equal(store.counts().battles, 1);
  assert.ok(store.skipped().some((s) => /same battle/.test(s.reason)));

  // Renamed: the old name is gone, the content is the same: the battle follows the new name.
  await fs.rm(path.join(dir, 'a-copy.wrpl'));
  await fs.rm(path.join(dir, 'a-again.wrpl'));
  await fs.rename(path.join(dir, 'a.wrpl'), path.join(dir, 'b-renamed.wrpl'));
  const r3 = await settle(clock, scan);
  assert.deepEqual([r3.imported, r3.skipped, r3.unchanged], [0, 0, 1]);
  const [after] = store.allBattles();
  assert.equal(after.id, first.id);
  assert.equal(after.file, 'b-renamed.wrpl');
});

test('parser upgrades: battles whose file is still there are re-read in place; ones whose file is gone are kept', async (t) => {
  const dir = await tempDir(t);
  const { store, clock, scan } = setup(t, dir);
  await fs.writeFile(path.join(dir, 'kept.wrpl'), makeReplay());
  await fs.writeFile(path.join(dir, 'gone.wrpl'), makeReplay({ startTime: START + 4000 }));
  await settle(clock, scan);
  assert.equal(store.counts().battles, 2);
  const ids = Object.fromEntries(store.allBattles().map((b) => [b.file, b.id]));
  store.db.prepare('UPDATE battles SET parserVersion = ?, map = ?').run('0.0.1', 'Old Name');
  await fs.rm(path.join(dir, 'gone.wrpl'));
  const r = await scan();
  assert.equal(r.imported, 1, 'the one still there is read again');
  const rows = store.db.prepare('SELECT id, file, parserVersion, map FROM battles ORDER BY file').all();
  assert.deepEqual(rows.map((x) => [x.id, x.file, x.parserVersion, x.map]), [[ids['gone.wrpl'], 'gone.wrpl', '0.0.1', 'Old Name'], [ids['kept.wrpl'], 'kept.wrpl', PARSER_VERSION, 'Test Valley']]);
  assert.equal((await scan()).unchanged, 1);
});

test('read-only: scanning only lists, stats and reads, and leaves the folder exactly as it was', async (t) => {
  const dir = await tempDir(t);
  const calls = new Set();
  const spy = new Proxy(fs, { get(target, prop) { const v = target[prop]; if (typeof v === 'function') return (...a) => { calls.add(prop); return v.apply(target, a); }; return v; } });
  const { clock, scan } = setup(t, dir, { fs: spy });
  await fs.writeFile(path.join(dir, 'a.wrpl'), makeReplay());
  await fs.writeFile(path.join(dir, 'b.wrpl'), 'not a replay');
  await fs.writeFile(path.join(dir, 'c.wrpl'), makeReplay({ noResults: true, startTime: START + 50 }));
  await fs.writeFile(path.join(dir, 'replays.wdb'), Buffer.from([1, 2, 3]));
  const snapshot = async () => {
    const out = [];
    for (const name of (await fs.readdir(dir)).sort()) {
      const st = await fs.stat(path.join(dir, name));
      out.push([name, st.size, st.mtimeMs, (await fs.readFile(path.join(dir, name))).toString('base64')]);
    }
    return out;
  };
  const before = await snapshot();
  await settle(clock, scan);
  clock.advance(GIVE_UP_MS + 1);
  await scan();
  assert.deepEqual(await snapshot(), before);
  assert.deepEqual([...calls].sort(), ['readFile', 'readdir', 'stat']);
});

test('a missing folder is not an error', async (t) => {
  const dir = await tempDir(t);
  const { scan } = setup(t, path.join(dir, 'not-there'));
  assert.deepEqual(await scan(), { folderFound: false, imported: 0, skipped: 0, pending: 0, unchanged: 0, waiting: false });
});
