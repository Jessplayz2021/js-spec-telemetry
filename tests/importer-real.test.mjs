// Optional: the backend on a real replay folder. Runs only when TELEMETRY_REAL_REPLAYS points at
// a folder. It imports into ':memory:', changes nothing in the folder (checked), and asserts only
// aggregate things. It prints nothing from the files: no names, ids, file names or times.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createBackend } from '../lib/backend.mjs';
import { quietLog, jsonSafe } from './fixtures.mjs';

const DIR = process.env.TELEMETRY_REAL_REPLAYS;

async function snapshot(dir) {
  const out = [];
  for (const e of await fs.readdir(dir, { withFileTypes: true })) {
    const st = await fs.stat(path.join(dir, e.name));
    out.push(`${e.name}\0${e.isDirectory()}\0${st.size}\0${st.mtimeMs}`);
  }
  return out.sort();
}

test('a real replay folder imports cleanly and is left untouched', { skip: DIR ? false : 'TELEMETRY_REAL_REPLAYS is not set' }, async (t) => {
  const before = await snapshot(DIR);
  const wrpl = (await fs.readdir(DIR, { withFileTypes: true })).filter((e) => e.isFile() && /\.wrpl$/i.test(e.name)).length;
  let clock = Date.now();
  const be = await createBackend({ dbFile: ':memory:', replaysDir: DIR, now: () => clock, log: quietLog, watch: false, scanIntervalMs: 3_600_000 });
  t.after(() => be.stop());
  await be.start();
  clock += 11_000;
  const r = await be.rescan();
  const st = be.status();

  // Every replay is imported, or skipped with a reason; none left waiting.
  assert.equal(r.pending, 0);
  assert.equal(r.imported + r.skipped + r.unchanged, wrpl);
  assert.equal(st.battles + st.skipped.length, wrpl);
  for (const s of st.skipped) assert.ok(typeof s.reason === 'string' && s.reason.length > 5);

  // Everything the page can ask for is JSON-safe.
  const out = [st, be.summary(), be.vehicles({ range: 'all' }), be.exportRows({ range: 'all' })];
  for (const range of ['session', 'today', '7d', '30d', 'all']) out.push(be.overview({ range }));
  const ids = [];
  for (let offset = 0; ; offset += 200) {
    const page = be.matches({ limit: 200, offset });
    out.push(page);
    ids.push(...page.items.map((m) => m.id));
    if (page.items.length < 200) break;
  }
  assert.equal(ids.length, st.battles);

  // Kill counters: per battle, everyone's kills.total should roughly balance everyone's deaths.
  const ratios = [];
  const others = new Set();
  for (const id of ids) {
    const d = be.match(id);
    assert.ok(d);
    out.push(d);
    let kills = 0;
    let deaths = 0;
    for (const team of d.teams) {
      for (const p of team.players) {
        kills += p.kills.total;
        deaths += p.deaths;
        if (!p.isMe && p.name.length >= 3) others.add(p.name);
      }
    }
    if (deaths >= 10) ratios.push(kills / deaths);
  }
  for (const o of out) assert.equal(jsonSafe(o).length, 0, 'an output has undefined or NaN in it');
  ratios.sort((a, b) => a - b);
  if (ratios.length) {
    const median = ratios[Math.floor(ratios.length / 2)];
    assert.ok(median > 0.9 && median < 1.15, 'kills.total balances deaths across real battles');
  }

  // The hub's summary never names another player.
  const summary = JSON.stringify(be.summary());
  assert.equal([...others].filter((n) => summary.includes(n)).length, 0, 'the summary names another player');

  // Nothing in the folder changed.
  // (compared as one yes/no, so a failure prints no file names)
  assert.ok(JSON.stringify(await snapshot(DIR)) === JSON.stringify(before), 'the replay folder changed');
  t.diagnostic(`${wrpl} replays: ${st.battles} imported, ${st.skipped.length} skipped`);
});
